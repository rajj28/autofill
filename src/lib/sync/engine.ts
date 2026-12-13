import { prisma } from "../db";
import { decryptSecret, encryptSecret, sha256 } from "../crypto";
import { logger } from "../logger";
import { fingerprintOf, type ConnectionCredentials, type DiscoveredItem, type SourceType } from "../sources/types";
import { getAdapter } from "../sources/registry";
import { judgePortfolioItem } from "../agent/judge";
import { runPortfolioWorkflow } from "../agent/workflow";
import { shouldReopenRejected } from "./policy";
import { addStrongest, settingsOf, deliveryEnabled } from "../portfolio/autopilot";
import type { PortfolioStudy } from "../site/study";
import { refreshPortfolioStudy } from "../site/study-repository";
import type { CurationResult } from "../curation/heuristic";
import { getPostReadCredentials } from "../linkedin/account";
import { fetchMemberPosts } from "../linkedin/read";
import { readLinkedInSession } from "../linkedin/session";
import { env } from "../env";

const LINKEDIN_REST_MS = 10 * 60_000;

export async function runConnectionSync(connectionId: string, reason: string) {
  const connection = await prisma.sourceConnection.findUnique({
    where: { id: connectionId },
    include: { user: true },
  });
  // Disconnecting a source is a normal user action, and jobs for it may already
  // be queued. Throwing here would make BullMQ retry a job that can never
  // succeed, so a vanished connection is a quiet no-op instead.
  if (!connection) {
    logger.info("sync_skipped_connection_gone", { connectionId, reason });
    return;
  }

  const target = await prisma.siteTarget.findUnique({ where: { userId: connection.userId } });
  const isGitHub = connection.sourceType === "github";
  const isLinkedIn = connection.sourceType === "linkedin";
  // A person's own session: read it rarely, however often something asks.
  if (isLinkedIn && connection.lastSyncedAt && Date.now() - connection.lastSyncedAt.valueOf() < LINKEDIN_REST_MS) {
    // The agent has already marked it as being checked.
    await prisma.sourceConnection.updateMany({ where: { id: connectionId, status: "syncing" }, data: { status: "connected" } });
    return;
  }
  if (isGitHub && target === null && connection.lastSyncedAt === null && ["github-oauth", "manual-connect", "cron"].includes(reason)) return;
  const log = await prisma.syncLog.create({
    data: {
      userId: connection.userId,
      connectionId,
      sourceType: connection.sourceType,
      status: "running",
      message: isGitHub ? "Checking your portfolio structure." : reason,
    },
  });

  await prisma.sourceConnection.update({
    where: { id: connectionId },
    data: { status: "syncing", lastError: null },
  });

  try {
    const collect = async () => target?.strategy === "study" ? refreshPortfolioStudy(connection.userId, target) : undefined;
    const adapter = isLinkedIn ? null : getAdapter(connection.sourceType as SourceType);
    let credentials = connection.encryptedCredentials
      ? (JSON.parse(decryptSecret(connection.encryptedCredentials)) as ConnectionCredentials)
      : {};
    // Expiring OAuth tokens (GitLab) are refreshed up front. Rotated refresh
    // tokens are persisted immediately: losing one would strand the connection.
    const refreshed = adapter?.refresh ? await adapter.refresh(credentials) : null;
    if (refreshed) {
      credentials = refreshed;
      await prisma.sourceConnection.update({
        where: { id: connectionId },
        data: { encryptedCredentials: encryptSecret(JSON.stringify(refreshed)) },
      });
    }
    const sourceScan: { linkedin: "available" | "skipped" | "failed" } = { linkedin: "skipped" };
    const fetchLinkedIn = async () => {
      if (!isGitHub || !target) return [];
      try {
        if (env.LINKEDIN_MEMBER_READ !== "true") return [];
        const reader = await getPostReadCredentials(connection.userId);
        if (!reader) return [];
        const posts = await fetchMemberPosts(reader.accessToken, reader.authorUrn);
        sourceScan.linkedin = "available";
        return posts;
      } catch (error) {
        sourceScan.linkedin = "failed";
        logger.warn("linkedin_parallel_scan_failed", { error: error instanceof Error ? error.message : "Post discovery failed." });
        return [];
      }
    };
    let problem: string | null = null;
    const inspect = async () => {
      if (!adapter) {
        const reading = await readLinkedInSession(connection.userId);
        problem = reading.problem;
        return reading.items;
      }
      const [projects, posts] = await Promise.all([
        adapter.fetch({ credentials, displayName: connection.displayName }),
        fetchLinkedIn(),
      ]);
      const items = [...projects, ...posts];
      if (!target || !isGitHub) return items;
      const portfolioUrl = `https://github.com/${target.owner}/${target.repo}`.toLowerCase();
      return items.filter((item) => item.kind !== "project" || item.url?.toLowerCase().replace(/\/$/, "") !== portfolioUrl);
    };
    const messages = {
      collector: "Knowledge Collector checks how your portfolio is built.",
      code: env.LINKEDIN_MEMBER_READ === "true"
        ? "Code Master reads GitHub implementation while the LinkedIn connector checks your posts."
        : "Code Master reads project source, documentation, tests, and releases.",
      judge: "Judge ranks the evidence and checks what belongs on your portfolio.",
    };
    const workflow = isGitHub ? await runPortfolioWorkflow({
      collect,
      inspect,
      settings: settingsOf(connection.user),
      judge: (item, study) => judgePortfolioItem(item, study, connection.user.targetRole ?? undefined),
      progress: (step) => prisma.syncLog.update({ where: { id: log.id }, data: { message: messages[step] } }),
    }) : null;
    const study = workflow ? workflow.study : await collect();
    const records = workflow?.decisions ?? (await inspect()).map((item) => ({ item, curation: undefined }));
    const found: string[] = [];

    for (const { item, curation } of records) {
      const sourceId = item.sourceType === connection.sourceType ? connection.id : null;
      const id = await ingestItem(connection.userId, sourceId, item, connection.user.targetRole, connection.user, study, curation);
      if (id) found.push(id);
    }

    // One delivery for the whole sync, not one per item.
    const settings = settingsOf(connection.user);
    const autoPublished = await addStrongest(connection.userId, study, found);
    if ((autoPublished > 0 || (study && settings.mode === "auto")) && deliveryEnabled(settings.mode)) {
      const { enqueueSitePublish } = await import("../queue");
      await enqueueSitePublish(connection.userId, `autopilot:${autoPublished}`);
    }

    await prisma.sourceConnection.update({
      where: { id: connectionId },
      data: { status: "connected", lastSyncedAt: new Date(), lastError: problem },
    });
    await prisma.syncLog.update({
      where: { id: log.id },
      data: {
        status: "ok",
        itemsFound: found.length,
        finishedAt: new Date(),
        message: !isGitHub ? reason : sourceScan.linkedin === "failed" ? "GitHub completed. LinkedIn posts could not be read."
          : sourceScan.linkedin === "available" ? "GitHub and LinkedIn scans complete."
          : "GitHub scan complete.",
      },
    });
    logger.info("sync_complete", {
      connectionId,
      sourceType: connection.sourceType,
      fetched: records.length,
      upserts: found.length,
      autoPublished,
      reason,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sync failed";
    const reconnect = /401|403|rejected|expired|invalid token|unauthorized/i.test(message);
    await prisma.sourceConnection.update({
      where: { id: connectionId },
      data: {
        status: reconnect ? "reconnect_required" : "error",
        lastError: message.slice(0, 500),
      },
    });
    await prisma.syncLog.update({
      where: { id: log.id },
      data: { status: "error", message, finishedAt: new Date() },
    });
    logger.error("sync_failed", { connectionId, message });
    throw error;
  }
}


export async function ingestItem(
  userId: string,
  connectionId: string | null,
  item: DiscoveredItem,
  targetRole?: string | null,
  /**
   * Whose automatic mode applies. Saving never publishes; the caller passes
   * what was saved to addStrongest, so the best goes first.
   */
  autopilotUser?: { autopilotMode: string; autopilotMinSignificance: number; autopilotMinConfidence: number },
  study?: PortfolioStudy,
  decision?: CurationResult
): Promise<string | null> {
  const fingerprint = fingerprintOf(item);
  const payloadHash = sha256(JSON.stringify(item.payload));
  const existing = await prisma.evidence.findUnique({
    where: { userId_fingerprint: { userId, fingerprint } },
    include: { curation: true },
  });

  // A change at the source can bring a skipped item back for a person to look at, but never past one.
  if (existing?.status === "rejected" && autopilotUser && settingsOf(autopilotUser).mode === "auto") {
    return null;
  }
  if (!shouldReopenRejected(existing?.status, existing?.curation?.payloadHash, payloadHash)) {
    return null;
  }

  const evidence = await prisma.evidence.upsert({
    where: { userId_fingerprint: { userId, fingerprint } },
    create: {
      userId,
      connectionId,
      sourceType: item.sourceType,
      kind: item.kind,
      externalId: item.externalId,
      fingerprint,
      url: item.url,
      title: item.title,
      summary: item.summary,
      occurredAt: item.occurredAt,
      payload: item.payload as object,
      status: "pending",
    },
    update: {
      connectionId,
      url: item.url,
      title: item.title,
      summary: item.summary,
      occurredAt: item.occurredAt,
      payload: item.payload as object,
      status: existing?.status === "rejected" ? "pending" : existing?.status || "pending",
    },
  });

  if (evidence.status === "approved") return evidence.id;
  if (existing?.curation?.payloadHash === payloadHash && evidence.status !== "pending") {
    return evidence.id;
  }

  const curation = decision ?? await judgePortfolioItem(item, study, targetRole || undefined);
  await prisma.curation.upsert({
    where: { evidenceId: evidence.id },
    create: {
      evidenceId: evidence.id,
      recommendation: curation.recommendation,
      confidence: curation.confidence,
      significance: curation.significance,
      roleRelevance: curation.roleRelevance,
      whyItMatters: curation.whyItMatters,
      skills: curation.skills,
      potentialImpact: curation.potentialImpact,
      suggestedTitle: curation.suggestedTitle,
      suggestedDescription: curation.suggestedDescription,
      evidenceNotes: curation.evidenceNotes,
      uncertainFields: curation.uncertainFields,
      model: curation.model,
      payloadHash,
    },
    update: {
      recommendation: curation.recommendation,
      confidence: curation.confidence,
      significance: curation.significance,
      roleRelevance: curation.roleRelevance,
      whyItMatters: curation.whyItMatters,
      skills: curation.skills,
      potentialImpact: curation.potentialImpact,
      suggestedTitle: curation.suggestedTitle,
      suggestedDescription: curation.suggestedDescription,
      evidenceNotes: curation.evidenceNotes,
      uncertainFields: curation.uncertainFields,
      model: curation.model,
      payloadHash,
    },
  });

  return evidence.id;
}

export function sealCredentials(creds: ConnectionCredentials) {
  return encryptSecret(JSON.stringify(creds));
}
