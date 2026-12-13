import { NextRequest, NextResponse } from "next/server";
import { withDeadline } from "@/lib/deadline";
import { prisma } from "@/lib/db";
import { enqueueManySourceSyncs } from "@/lib/queue";
import { env, inlineSync } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
/** Leave headroom under maxDuration for the response and the last sync's tail. */
const INLINE_BUDGET_MS = 45_000;

export async function GET(request: NextRequest) {
  const header = request.headers.get("authorization") || "";
  if (!safeEqual(header, `Bearer ${env.CRON_SECRET}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const staleBefore = new Date(Date.now() - 15 * 60 * 1000);
  const connections = await prisma.sourceConnection.findMany({
    where: {
      status: { in: ["connected", "error"] },
      OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: staleBefore } }],
      AND: [{
        // Someone's own LinkedIn session is read once a day at most.
        OR: [
          { sourceType: { not: "linkedin" } },
          { lastSyncedAt: null },
          { lastSyncedAt: { lt: new Date(Date.now() - 20 * 3_600_000) } },
        ],
      }, {
        OR: [
          { sourceType: { not: "github" } },
          { lastSyncedAt: { not: null } },
          { user: { siteTarget: { isNot: null } } },
        ],
      }],
    },
    select: { id: true },
    orderBy: { lastSyncedAt: { sort: "asc", nulls: "first" } },
    take: env.CRON_BATCH_SIZE,
  });

  if (connections.length === 0) return NextResponse.json({ queued: 0, skipped: 0 });

  // Serverless (SYNC_MODE=inline): no queue exists, so sync here, oldest
  // first, and stop before the function's time limit. Whatever is left is
  // still the stalest set on the next tick, so nothing is starved.
  if (inlineSync) {
    const { runConnectionSync } = await import("@/lib/sync/engine");
    const deadline = Date.now() + INLINE_BUDGET_MS;
    // Work inside a sync (such as writing to a website) must end before the function does.
    const hardStop = Date.now() + maxDuration * 1000 - 5_000;
    let synced = 0;
    let failed = 0;
    for (const { id } of connections) {
      if (Date.now() > deadline) break;
      try {
        await withDeadline(hardStop, () => runConnectionSync(id, "cron"));
        synced += 1;
      } catch {
        failed += 1; // recorded on the connection by runConnectionSync
      }
    }
    return NextResponse.json({ synced, failed, remaining: connections.length - synced - failed });
  }

  // Deliberately NOT enqueueSourceSync: that helper falls back to running the
  // sync inline when Redis is down, which is right for a single user action but
  // catastrophic here — a whole batch would run serially inside one HTTP
  // request and blow the gateway timeout. Cron only enqueues; if the queue is
  // unreachable it reports that and the next tick retries.
  try {
    const queued = await enqueueManySourceSyncs(
      connections.map((c) => c.id),
      "cron"
    );
    return NextResponse.json({ queued });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown";
    logger.error("cron_enqueue_failed", { message, candidates: connections.length });
    return NextResponse.json(
      { error: "Queue unavailable", candidates: connections.length, detail: message },
      { status: 503 }
    );
  }
}
