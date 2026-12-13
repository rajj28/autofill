import { NextResponse } from "next/server";
import { env, inlineSync } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { enqueueWorkspaceSync } from "@/lib/queue";
import { dueWorkspaceSyncs } from "@/workers/syncWorker";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!safeEqual(request.headers.get("authorization") ?? "", "Bearer " + env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const due = await dueWorkspaceSyncs();
  const batch = inlineSync ? due.slice(0, 1) : due;
  const results = await Promise.allSettled(batch.map(({ userId, revision }) => enqueueWorkspaceSync(userId, revision)));
  const failed = results.filter((result) => result.status === "rejected").length;
  return NextResponse.json({ handled: batch.length - failed, remaining: due.length - batch.length, failed }, { status: failed ? 503 : 200 });
}
