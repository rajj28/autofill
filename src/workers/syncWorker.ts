import { Prisma } from "@prisma/client";
import { prisma } from "../lib/db";
import { decryptSecret, sha256 } from "../lib/crypto";
import { ingestItem } from "../lib/sync/engine";
import { env } from "../lib/env";
import {
  ExternalSyncError,
  externalSyncConfig,
  makeExternalSyncClient,
  type ExternalProfile,
  type ExternalPost,
  type ExternalSyncClient,
} from "../lib/integrations/external-client";

export const WORKSPACE_SYNC_INTERVAL_MS = 6 * 60 * 60_000;
const LEASE_MS = 5 * 60_000;
const RETRY_MS = 15 * 60_000;
const POST_BATCH = 20;

function workspaceDocuments(profile: ExternalProfile, posts: ExternalPost[]) {
  return [
    {
      kind: "profile",
      externalId: profile.id,
      title: profile.name,
      body: [
        profile.headline, profile.summary,
        ...[...(profile.experience ?? []), ...(profile.certifications ?? [])].map(({ title, organization }) =>
          [title, organization].filter(Boolean).join(" · ")),
      ].filter(Boolean).join("\n"),
      url: null,
      occurredAt: null,
      source: profile,
    },
    ...posts.map((post) => ({
      kind: "post",
      externalId: post.id,
      title: post.title?.trim() || post.text.split("\n", 1)[0].slice(0, 140),
      body: post.text,
      url: post.url ?? null,
      occurredAt: post.publishedAt ? new Date(post.publishedAt) : null,
      source: post,
    })),
  ];
}

export async function syncUserWorkspace(
  userId: string,
  revision?: string,
  makeClient: typeof makeExternalSyncClient = makeExternalSyncClient,
) {
  const config = externalSyncConfig();
  if (!config) return { status: "unconfigured" as const };
  const account = await prisma.workspaceIntegration.findUnique({
    where: { userId }, include: { user: { select: { targetRole: true } } },
  });
  if (!account || account.status !== "ACTIVE" || account.provider !== config.provider || (revision && revision !== account.revision)) {
    return { status: "skipped" as const };
  }
  const now = new Date();
  if (revision && account.nextSyncAt > now) return { status: "skipped" as const };
  const leaseUntil = new Date(now.valueOf() + LEASE_MS);
  const identity = { userId, revision: account.revision, status: "ACTIVE" };
  const lease = { ...identity, leaseUntil };
  const acquired = await prisma.workspaceIntegration.updateMany({
    where: { ...identity, OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] },
    data: { leaseUntil },
  });
  if (acquired.count !== 1) return { status: "busy" as const };

  try {
    const client: ExternalSyncClient = makeClient(config, {
      primary: decryptSecret(account.encryptedPrimary, config.secret),
      secondary: account.encryptedSecondary ? decryptSecret(account.encryptedSecondary, config.secret) : undefined,
    });
    const [profile, posts] = await Promise.all([client.fetchProfileData(), client.fetchRecentPosts()]);
    const documents = workspaceDocuments(profile, posts);
    const indexed = await prisma.$transaction(async (tx) => {
      const current = await tx.workspaceIntegration.updateMany({ where: lease, data: { lastError: null } });
      if (!current.count) return null;
      let total = 0;
      for (const item of documents) {
        const identity = { userId, provider: account.provider, kind: item.kind, externalId: item.externalId };
        const where = { userId_provider_kind_externalId: identity };
        const contentHash = sha256(JSON.stringify([item.title, item.body, item.url, item.occurredAt]));
        const existing = await tx.workspaceDocument.findUnique({ where, select: { contentHash: true } });
        if (existing?.contentHash === contentHash) continue;
        if (!existing && item.kind === "post" && await tx.workspaceDocument.findFirst({
          where: { userId, provider: account.provider, kind: "post", contentHash },
          select: { externalId: true },
        })) continue;
        const { source, title, body, url, occurredAt } = item;
        const data = { contentHash, source, title, body, url, occurredAt };
        await tx.workspaceDocument.upsert({ where, create: { ...identity, ...data }, update: data });
        total++;
      }
      return total;
    }, { timeout: 25_000 });
    if (indexed === null) return { status: "skipped" as const };

    const backlog = await prisma.workspaceDocument.findMany({
      where: { userId, provider: account.provider, kind: "post", passedToAgent: false },
      orderBy: [{ updatedAt: "asc" }, { externalId: "asc" }], take: POST_BATCH + 1,
    });
    let curated = 0;
    for (const post of backlog.slice(0, POST_BATCH)) {
      if (Date.now() >= leaseUntil.valueOf() - 30_000 || !await prisma.workspaceIntegration.findFirst({ where: lease, select: { userId: true } })) break;
      await ingestItem(userId, null, {
        sourceType: "workspace",
        kind: "article",
        externalId: sha256(account.provider + "\n" + post.externalId),
        title: post.title,
        summary: post.body,
        url: post.url ?? undefined,
        occurredAt: post.occurredAt ?? undefined,
        payload: { contentHash: post.contentHash, provider: new URL(account.provider).hostname },
      }, account.user.targetRole);
      await prisma.workspaceDocument.updateMany({
        where: { userId, provider: post.provider, kind: post.kind, externalId: post.externalId, contentHash: post.contentHash },
        data: { passedToAgent: true },
      });
      curated++;
    }
    await prisma.workspaceIntegration.updateMany({
      where: lease,
      data: { leaseUntil: null, lastSyncedAt: new Date(), lastError: null,
        nextSyncAt: new Date(Date.now() + (backlog.length > curated ? 60_000 : WORKSPACE_SYNC_INTERVAL_MS)) },
    });
    return { status: "synced" as const, indexed, curated };
  } catch (error) {
    const expired = error instanceof ExternalSyncError && [401, 403].includes(error.status);
    await prisma.workspaceIntegration.updateMany({
      where: lease,
      data: {
        status: expired ? "EXPIRED" : "ACTIVE",
        leaseUntil: null,
        nextSyncAt: new Date(Date.now() + RETRY_MS),
        lastError: expired ? "Your provider rejected the API keys. Re-import your workspace JSON to reconnect."
          : "The workspace sync failed. Autofill will retry.",
      },
    });
    return { status: expired ? "expired" as const : "retry" as const };
  }
}

export async function dueWorkspaceSyncs() {
  const config = externalSyncConfig();
  if (!config) return [];
  const now = new Date();
  return prisma.workspaceIntegration.findMany({
    where: {
      provider: config.provider, status: "ACTIVE", nextSyncAt: { lte: now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
    },
    orderBy: { nextSyncAt: "asc" },
    select: { userId: true, revision: true },
    take: env.CRON_BATCH_SIZE,
  });
}

export function searchWorkspaceKnowledge(userId: string, query: string) {
  const config = externalSyncConfig();
  const term = query.trim().slice(0, 200);
  if (!config || !term) return Promise.resolve([]);
  return prisma.$queryRaw<Array<{ title: string; snippet: string; kind: string }>>(Prisma.sql`
    SELECT "title", left("body", 240) AS "snippet", "kind"
    FROM "WorkspaceDocument"
    WHERE "userId" = ${userId} AND "provider" = ${config.provider}
      AND to_tsvector('simple', "title" || ' ' || "body") @@ websearch_to_tsquery('simple', ${term})
    ORDER BY "updatedAt" DESC
    LIMIT 5
  `);
}
