import { prisma } from "../db";
import { resolveRepoToken } from "./github-app";
import { sha256 } from "../crypto";
import { logger } from "../logger";
import { env, inlineSync, siteDeliveryLive } from "../env";
import { currentDeadline } from "../deadline";
import { loadPayloadByUserId, stableContent } from "../portfolio/payload";
import { writePortfolioFile, readRepoFile, RepoWriteError, type RepoTarget } from "./github-repo";
import { locateJsonArray, appendToJson, AppendError } from "./append";
import { locateTsArray, appendToTsArray, isSourceModule } from "./ts-append";
import { inferSchema, isUsableSchema, mapItemToRow } from "./schema-infer";
import { selectNewItems } from "./content-source";
import { deliveryEnabled, settingsOf } from "../portfolio/autopilot";
import { withDatabaseEntries } from "./site-database";
import { commitStudiedChanges, planRepositoryChanges, refreshPortfolioStudy } from "./study-repository";
import { PLACEHOLDER, sectionsToScout } from "./site-agents";

export type PublishOutcome =
  | { status: "skipped"; reason: string }
  | { status: "preview"; message: string }
  | { status: "appended"; url: string; sha: string; added: number }
  | { status: "unchanged" }
  | { status: "committed"; url: string; sha: string }
  | { status: "pull_request"; url: string; number: number };

/**
 * Push the current portfolio into the member's own site repository.
 *
 * Called from the queue after an approval or edit, and directly from the
 * "Publish now" button. Safe to call repeatedly: an unchanged payload is
 * detected by hash and produces no commit.
 */
/** Time for the agents when publishing inside a web request, and on the background worker. */
const INLINE_PUBLISH_MS = 50_000;
const WORKER_PUBLISH_MS = 8 * 60_000;
const COMMIT_RESERVE_MS = 8_000;

export async function publishToSite(userId: string, reason: string): Promise<PublishOutcome> {
  const started = Date.now();
  // One update per member at a time; a lease that outlived a crashed run simply expires.
  const until = new Date(started + (inlineSync ? INLINE_PUBLISH_MS + 20_000 : WORKER_PUBLISH_MS + 60_000));
  const lease = await prisma.siteTarget.updateMany({
    where: { userId, OR: [{ publishingUntil: null }, { publishingUntil: { lt: new Date(started) } }] },
    data: { publishingUntil: until },
  });
  if (lease.count === 0) {
    const connected = await prisma.siteTarget.count({ where: { userId } });
    return { status: "skipped", reason: connected ? "Another update to your website is still running; this one follows on the next run." : "No website connected." };
  }
  try {
    return await publishUnlocked(userId, reason, started);
  } finally {
    await prisma.siteTarget.updateMany({ where: { userId, publishingUntil: until }, data: { publishingUntil: null } }).catch(() => undefined);
  }
}

async function publishUnlocked(userId: string, reason: string, started: number): Promise<PublishOutcome> {
  const automatic = reason.startsWith("autopilot:");
  const target = await prisma.siteTarget.findUnique({ where: { userId } });
  if (!target) return { status: "skipped", reason: "No website connected." };

  // Draft mode means "never change my live website". Enforced here rather than
  // at each call site so no future caller can route around it.
  const owner = await prisma.user.findUnique({
    where: { id: userId },
    select: { autopilotMode: true, autopilotMinSignificance: true, autopilotMinConfidence: true },
  });
  if (owner && !deliveryEnabled(settingsOf(owner).mode)) {
    return { status: "skipped", reason: "Autopilot is set to draft only, so your website was not changed." };
  }
  if (automatic && owner?.autopilotMode !== "auto") {
    return { status: "skipped", reason: "Automatic delivery is paused." };
  }

  const payload = await loadPayloadByUserId(userId, env.APP_URL);
  if (!payload) return { status: "skipped", reason: "User not found." };

  const repoTarget: RepoTarget = {
    owner: target.owner,
    repo: target.repo,
    branch: target.branch,
    filePath: target.filePath,
    mode: target.mode === "commit" ? "commit" : "pr",
  };

  if (target.strategy === "append") {
    return appendToExistingContent(userId, target, repoTarget, payload, reason);
  }
  if (target.strategy === "study") {
    try {
      // Projects the site keeps in the member's database count as on the site too.
      // The scout settles where the waiting entries' sections go before anything is written there.
      const waiting = payload.sections.flatMap((section) => section.items.map((item) => ({ title: item.title, url: item.url, section: section.id })));
      const study = await withDatabaseEntries(userId, await refreshPortfolioStudy(userId, target, (found) => sectionsToScout(found, waiting)));
      const token = await resolveRepoToken(userId, target);
      // The agents finish in time to commit before the request's own limit.
      const deadline = (currentDeadline() ?? started + (inlineSync ? INLINE_PUBLISH_MS : WORKER_PUBLISH_MS)) - COMMIT_RESERVE_MS;
      const { changes, addedItems, additions, skipped, redirect, stopped, log, deferred } = await planRepositoryChanges(token, target, study, payload, undefined, deadline);
      logger.info("site_agents", { userId, log, deferred });
      if (stopped) {
        await recordFailure(userId, target.mode, 0, `The safeguard stopped this change: ${stopped}`.slice(0, 500));
        return { status: "skipped", reason: stopped };
      }
      // The safeguard can send a direct commit to a pull request instead, never the other way.
      const mode = redirect === "pull_request" ? "pr" : target.mode;
      if (changes.size === 0) {
        // Ran out of time or hit the per-run cap: not a failure, the next run carries on.
        if (skipped.length === 0 && deferred.length) return { status: "skipped", reason: `${deferred.length} project${deferred.length === 1 ? "" : "s"} will be added on the next run.` };
        if (skipped.length === 0) return { status: "unchanged" };
        await recordFailure(userId, target.mode, 0, skipped.join("; ").slice(0, 500));
        return { status: "skipped", reason: skipped[0] };
      }
      if (!siteDeliveryLive) return recordPreview(userId, target, addedItems, [...changes.keys()], additions, skipped);
      // If settings changed during analysis, let the next sync plan against the new target.
      const active = await prisma.siteTarget.findFirst({
        where: {
          id: target.id, owner: target.owner, repo: target.repo, branch: target.branch, strategy: "study",
          mode: target.mode, updatedAt: { gte: target.updatedAt },
          user: { autopilotMode: automatic ? "auto" : { not: "draft" } },
        },
      });
      if (!active) return { status: "skipped", reason: "Portfolio delivery settings changed during the scan." };
      const result = await commitStudiedChanges(token, { ...target, mode }, study.revision, changes, `chore(portfolio): add ${addedItems.length} item(s)`);
      await prisma.$transaction([
        prisma.siteTarget.updateMany({ where: { id: target.id, owner: target.owner, repo: target.repo, branch: target.branch }, data: {
          lastCommitSha: result.sha,
          lastCommitUrl: result.url,
          lastPublishedAt: new Date(),
          lastError: skipped.length ? skipped.join("; ").slice(0, 500) : null,
        } }),
        prisma.sitePublish.upsert({
          where: { id: sha256(`${userId}:${target.owner}:${target.repo}:${result.sha}`) },
          create: {
            id: sha256(`${userId}:${target.owner}:${target.repo}:${result.sha}`),
            userId, status: result.status, mode, itemCount: addedItems.length,
            commitSha: result.sha, url: result.url,
            changes: { repo: `${target.owner}/${target.repo}`, items: additions },
            message: `Added ${addedItems.join(", ")}${toFill(additions)}${skipped.length ? `. Couldn’t place ${skipped.join("; ")}.` : ""}${deferred.length ? ` ${deferred.length} more on the next run.` : ""}`.slice(0, 500),
          },
          update: {},
        }),
      ]);
      return result;
    } catch (error) {
      await recordFailure(userId, target.mode, 0, error instanceof Error ? error.message : "Website delivery failed.");
      throw error;
    }
  }

  const content = stableContent(payload);
  const hash = sha256(content);

  // Nothing changed since the last successful write, so writing again would
  // only add an empty commit to someone's repository history.
  if (target.lastContentHash === hash) {
    logger.info("site_publish_unchanged", { userId, reason });
    return { status: "unchanged" };
  }

  if (!siteDeliveryLive) return recordPreview(userId, target, payload.items.map(({ title }) => title), [target.filePath]);

  const message = `chore(portfolio): sync ${payload.counts.items} item${payload.counts.items === 1 ? "" : "s"}`;

  try {
    // The committed file carries generatedAt for humans reading the repo, even
    // though the change check deliberately ignores it.
    const fileBody = `${JSON.stringify(payload, null, 2)}\n`;
    const result = await writePortfolioFile(await resolveRepoToken(userId, target), repoTarget, fileBody, message);

    if (result.status === "unchanged") {
      await prisma.siteTarget.update({ where: { userId }, data: { lastContentHash: hash, lastError: null } });
      return { status: "unchanged" };
    }

    await prisma.siteTarget.update({
      where: { userId },
      data: {
        lastContentHash: hash,
        lastCommitSha: result.sha,
        lastCommitUrl: result.url,
        lastPublishedAt: new Date(),
        lastError: null,
      },
    });
    await prisma.sitePublish.create({
      data: {
        userId,
        status: "ok",
        mode: repoTarget.mode,
        itemCount: payload.counts.items,
        commitSha: result.sha,
        url: result.url,
        message: reason,
      },
    });

    logger.info("site_publish_ok", { userId, mode: repoTarget.mode, items: payload.counts.items, reason });

    return result.status === "pull_request"
      ? { status: "pull_request", url: result.url, number: result.number }
      : { status: "committed", url: result.url, sha: result.sha };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Site publish failed.";
    await prisma.siteTarget.update({ where: { userId }, data: { lastError: message.slice(0, 500) } });
    await prisma.sitePublish.create({
      data: { userId, status: "error", mode: repoTarget.mode, itemCount: payload.counts.items, message },
    });
    logger.error("site_publish_failed", {
      userId,
      status: error instanceof RepoWriteError ? error.status : undefined,
      message,
    });
    throw error;
  }
}


/**
 * Append strategy: add rows to the content file the member's site already
 * renders, in that file's own shape.
 *
 * Everything here is bounded by the append-only invariant in ./append.ts. If
 * anything about the file is surprising — unparseable, ambiguous, no inferable
 * schema — we decline and say why instead of writing.
 */
async function appendToExistingContent(
  userId: string,
  target: { encryptedToken: string | null; filePath: string },
  repoTarget: RepoTarget,
  payload: Awaited<ReturnType<typeof loadPayloadByUserId>>,
  reason: string
): Promise<PublishOutcome> {
  if (!payload) return { status: "skipped", reason: "User not found." };
  const token = await resolveRepoToken(userId, target);

  let source: string;
  try {
    const file = await readRepoFile(token, repoTarget.owner, repoTarget.repo, target.filePath, repoTarget.branch);
    if (file === null) {
      return { status: "skipped", reason: `${target.filePath} no longer exists in the repository.` };
    }
    source = file;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read the content file.";
    await recordFailure(userId, repoTarget.mode, 0, message);
    throw error;
  }

  try {
    const isModule = isSourceModule(target.filePath);

    // Both readers expose the same thing: the rows already in the file. The
    // module reader uses a real TypeScript parser; neither one guesses.
    const existingRows = isModule
      ? locateTsArray(source, target.filePath).elements.map((el) => el.value)
      : locateJsonArray(source).rows;

    const schema = inferSchema(existingRows);
    if (!isUsableSchema(schema)) {
      return { status: "skipped", reason: `Could not infer the field names used in ${target.filePath}.` };
    }

    // Only items not already in the file, judged from the file itself.
    const fresh = selectNewItems(payload.items, existingRows, schema);
    if (fresh.length === 0) {
      await prisma.siteTarget.update({ where: { userId }, data: { lastError: null } });
      return { status: "unchanged" };
    }

    const rows = fresh.map((item) => mapItemToRow(item, schema, existingRows).row);
    // Both appenders verify their append-only invariant and throw on violation:
    // appendToJson re-serialises and diffs; appendToTsArray inserts text at one
    // offset and re-parses the result.
    const updated = isModule
      ? appendToTsArray(source, target.filePath, rows)
      : appendToJson(source, rows);

    if (!siteDeliveryLive) return recordPreview(userId, repoTarget, fresh.map(({ title }) => title), [target.filePath]);

    const message = `chore(portfolio): add ${rows.length} item${rows.length === 1 ? "" : "s"}`;
    const result = await writePortfolioFile(token, repoTarget, updated, message);
    if (result.status === "unchanged") return { status: "unchanged" };

    await prisma.siteTarget.update({
      where: { userId },
      data: {
        lastCommitSha: result.sha,
        lastCommitUrl: result.url,
        lastPublishedAt: new Date(),
        lastError: null,
      },
    });
    await prisma.sitePublish.create({
      data: {
        userId,
        status: "ok",
        mode: repoTarget.mode,
        itemCount: rows.length,
        commitSha: result.sha,
        url: result.url,
        message: `append:${reason}`,
      },
    });

    logger.info("site_append_ok", { userId, added: rows.length, path: target.filePath, mode: repoTarget.mode });
    return { status: "appended", url: result.url, sha: result.sha, added: rows.length };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Append failed.";
    await recordFailure(userId, repoTarget.mode, 0, message);
    if (error instanceof AppendError) {
      // A refused append is a safety stop, not a crash: report it and leave the
      // member's file exactly as it was.
      logger.warn("site_append_refused", { userId, path: target.filePath, message });
      return { status: "skipped", reason: message };
    }
    throw error;
  }
}

type Additions = Awaited<ReturnType<typeof planRepositoryChanges>>["additions"];

/** Names the details the owner still has to fill in, if any. */
function toFill(additions: Additions) {
  const gaps = additions.filter((addition) => addition.missing?.length).map((addition) => `${addition.title} (${addition.missing!.join(", ")})`);
  return gaps.length ? `. Missing details, marked “${PLACEHOLDER.trim()} …”: ${gaps.join("; ")}` : "";
}

/** Test mode: keep what would have been sent, so it can be shown instead. */
async function recordPreview(
  userId: string,
  target: { owner: string; repo: string; mode: string },
  titles: string[],
  paths: string[],
  additions: Additions = [],
  skipped: string[] = []
): Promise<PublishOutcome> {
  const shown = titles.slice(0, 3).join(", ") + (titles.length > 3 ? ` and ${titles.length - 3} more` : "");
  const message = `Test mode: this would add ${shown} to ${paths.join(", ")} in ${target.owner}/${target.repo}. Nothing was sent.${toFill(additions)}${
    skipped.length ? ` Couldn’t place ${skipped.join("; ")}.`.slice(0, 500) : ""
  }${additions.length === 1 && additions[0].text ? `\n\n${additions[0].text.replace(/^[\s,]+|[\s,]+$/g, "").slice(0, 900)}` : ""}`;
  const changes = { repo: `${target.owner}/${target.repo}`, items: additions };
  const id = sha256(`preview:${userId}:${message}`);
  await prisma.$transaction([
    prisma.siteTarget.update({ where: { userId }, data: { lastError: null } }),
    prisma.sitePublish.upsert({
      where: { id },
      create: { id, userId, status: "preview", mode: target.mode, itemCount: titles.length, message, changes },
      update: { createdAt: new Date(), changes },
    }),
  ]);
  return { status: "preview", message };
}

async function recordFailure(userId: string, mode: string, itemCount: number, message: string) {
  await prisma.siteTarget.update({ where: { userId }, data: { lastError: message.slice(0, 500) } }).catch(() => undefined);
  await prisma.sitePublish
    .create({ data: { userId, status: "error", mode, itemCount, message } })
    .catch(() => undefined);
}
