import { randomUUID } from "node:crypto";
import { after, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { encryptSecret } from "@/lib/crypto";
import { optionalUser } from "@/lib/session";
import { rateLimit } from "@/lib/ratelimit";
import { enqueueWorkspaceSync } from "@/lib/queue";
import { logger } from "@/lib/logger";
import { parseIntegrationEntries } from "@/lib/integrations/key-import";
import { externalSyncConfig, issuedApiKey, readBoundedJson } from "@/lib/integrations/external-client";

export const maxDuration = 60;

function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET() {
  const user = await optionalUser();
  if (!user) return json({ error: "Sign in to see your integrations." }, 401);
  const integration = await prisma.workspaceIntegration.findUnique({
    where: { userId: user.id },
    select: { status: true, lastSyncedAt: true, lastError: true },
  });
  return json(integration ?? { status: "DISCONNECTED", lastSyncedAt: null, lastError: null });
}

export async function POST(request: Request) {
  const user = await optionalUser();
  if (!user) return json({ error: "Sign in to connect your workspace." }, 401);
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(env.APP_URL).origin) return json({ error: "Open Autofill to import your configuration." }, 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return json({ error: "Send the workspace configuration as JSON." }, 415);
  }
  const config = externalSyncConfig();
  if (!config) return json({ error: "The workspace provider API is not configured." }, 503);

  const limit = await rateLimit("workspace:connect", user.id, 10, 600);
  if (!limit.ok) return json({ error: "Too many connection attempts. Try again in a few minutes." }, 429);
  const input = await readBoundedJson(request, 262_144).catch(() => null);
  const entries = parseIntegrationEntries(input);
  if (!entries) return json({ error: "Enter a JSON array of name and value entries." }, 400);
  const primary = entries.find(({ name, value }) => name === env.PRIMARY_TOKEN_KEY && value);
  const secondary = entries.find(({ name, value }) => name === env.SECONDARY_TOKEN_KEY && value);
  if (!primary?.value) return json({ error: "Missing required provider API key " + env.PRIMARY_TOKEN_KEY + "." }, 400);
  if (!issuedApiKey.test(primary.value) || (secondary?.value && !issuedApiKey.test(secondary.value))) {
    return json({ error: "Use API keys issued by your workspace provider." }, 400);
  }

  const revision = randomUUID();
  const integration = {
    provider: config.provider,
    revision,
    status: "ACTIVE",
    encryptedPrimary: encryptSecret(primary.value, config.secret),
    encryptedSecondary: secondary?.value ? encryptSecret(secondary.value, config.secret) : null,
    leaseUntil: null,
    nextSyncAt: new Date(),
    lastSyncedAt: null,
    lastError: null,
  };
  await prisma.workspaceIntegration.upsert({
    where: { userId: user.id },
    create: { userId: user.id, ...integration },
    update: integration,
  });
  after(async () => {
    try {
      await enqueueWorkspaceSync(user.id, revision);
    } catch {
      logger.warn("workspace_sync_enqueue_failed", { userId: user.id });
    }
  });
  return json({ status: "ACTIVE", lastSyncedAt: null, lastError: null }, 202);
}
