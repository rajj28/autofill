import { prisma } from "./db";

/** A sync that has shown no progress for this long has died, not slowed down. */
const STALLED_MS = 15 * 60_000;

export async function loadWorkspaceStatus(userId: string) {
  const [site, connections] = await Promise.all([
    prisma.siteTarget.findUnique({
      where: { userId },
      select: { owner: true, repo: true, updatedAt: true, lastCommitUrl: true, lastPublishedAt: true, lastError: true },
    }),
    prisma.sourceConnection.findMany({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      select: { id: true, sourceType: true, displayName: true, status: true, lastSyncedAt: true, updatedAt: true },
    }),
  ]);

  const recent = (connection: (typeof connections)[number]) =>
    Date.now() - Math.max(connection.updatedAt.valueOf(), site?.updatedAt.valueOf() ?? 0) < STALLED_MS;
  // GitHub waits for a website before its first scan, so it is not "about to start" without one.
  const starting = (connection: (typeof connections)[number]) =>
    connection.status === "connected" && !connection.lastSyncedAt && (site !== null || connection.sourceType !== "github");

  const scanning = connections.filter((c) => (c.status === "syncing" || starting(c)) && recent(c));
  const failing = connections.filter(
    (c) => c.status === "error" || c.status === "reconnect_required" || ((c.status === "syncing" || starting(c)) && !recent(c))
  );
  const lastChecked = connections.reduce<Date | null>(
    (latest, { lastSyncedAt }) => (lastSyncedAt && (!latest || lastSyncedAt > latest) ? lastSyncedAt : latest),
    null
  );

  return { site, connections, scanning, failing, lastChecked, ready: site !== null && connections.length > 0 };
}
