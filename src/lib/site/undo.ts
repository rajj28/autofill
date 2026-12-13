import { Octokit } from "octokit";
import { z } from "zod";
import { isMarkup, unbalancedBy } from "./markup";
import { prisma } from "../db";
import { siteDeliveryLive } from "../env";
import { logger } from "../logger";
import { AppendError, locateJsonArray } from "./append";
import { resolveRepoToken } from "./github-app";
import { readRepoFile } from "./github-repo";
import { commitStudiedChanges } from "./study-repository";
import { isSourceModule, locateTsArray, syntaxErrors } from "./ts-append";

/** What one publish added to the website, entry by entry. */
export const SiteChangesSchema = z.object({
  repo: z.string(),
  items: z.array(
    z.object({
      id: z.string(), title: z.string(), path: z.string(), binding: z.string().nullable(), text: z.string().nullable(),
      /** Written straight into a page beside cards like it, rather than into a list. */
      kind: z.literal("cards").optional(),
      /** Fields the owner still has to fill in. */
      missing: z.array(z.string()).optional(),
    })
  ),
});
type Change = z.infer<typeof SiteChangesSchema>["items"][number];

/** An entry that is a file of its own, such as content/projects/kiln.md. */
const ownFile = ({ path, binding }: Pick<Change, "path" | "binding">) => binding === null && /\.mdx?$/i.test(path);
const sameText = (a: string, b: string) => a.replace(/\r\n/g, "\n").trim() === b.replace(/\r\n/g, "\n").trim();

const rowsOf = (source: string, { path, binding }: Pick<Change, "path" | "binding">) =>
  (isSourceModule(path) ? locateTsArray(source, path, binding ?? undefined).elements.map(({ value }) => value) : locateJsonArray(source).rows).map(
    (row) => JSON.stringify(row)
  );

const isListed = (source: string, change: Change) => ownFile(change) ||
  Boolean(change.text && source.includes(change.text)) || (change.kind !== "cards" && rowsOf(source, change).some((row) => row.includes(JSON.stringify(change.title))));

/** Takes one added entry out again. Refuses unless every other entry stays exactly as it is. */
export function removeAddition(source: string, change: Change): string | null {
  const { text, title } = change;
  if (ownFile(change)) {
    if (!text || !sameText(source, text)) throw new AppendError(`The entry for ${title} was edited after I added it, so I’ve left your website alone.`);
    return null;
  }
  const at = text ? source.indexOf(text) : -1;
  if (!text || at < 0 || source.indexOf(text, at + 1) >= 0) {
    throw new AppendError(`The entry for ${title} was edited after I added it, so I’ve left your website alone.`);
  }
  const after = source.slice(0, at) + source.slice(at + text.length);
  if (change.kind === "cards") {
    // A component is both: its tags must balance and its script must parse.
    const tagsOff = isMarkup(change.path) && unbalancedBy(source, after).length > 0;
    const codeOff = isSourceModule(change.path) && syntaxErrors(after, change.path).length > syntaxErrors(source, change.path).length;
    if (tagsOff || codeOff) {
      throw new AppendError(`Taking out ${title} would break the page, so I’ve left your website alone.`);
    }
    return after;
  }
  const before = rowsOf(source, change);
  const left = rowsOf(after, change);
  const gap = left.findIndex((row, index) => row !== before[index]);
  const removed = gap < 0 ? before.length - 1 : gap;
  if (left.length !== before.length - 1 || before.filter((_, index) => index !== removed).some((row, index) => row !== left[index])) {
    throw new AppendError(`Taking out ${title} would change other entries, so I’ve left your website alone.`);
  }
  return after;
}

/**
 * Undo one addition everywhere: the website first, then the portfolio. If the
 * website can't be changed back, nothing is, so the two never disagree.
 * `id` is the portfolio item's or its evidence's.
 */
export async function undoAddition(userId: string, id: string): Promise<{ text: string; error?: true }> {
  const [item, target, publishes] = await Promise.all([
    prisma.portfolioItem.findFirst({
      where: { userId, OR: [{ id }, { evidenceId: id }] },
      select: { id: true, title: true, evidenceId: true, createdAt: true },
    }),
    prisma.siteTarget.findUnique({ where: { userId } }),
    prisma.sitePublish.findMany({
      where: { userId, status: { in: ["committed", "pull_request"] } },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { url: true, status: true, changes: true },
    }),
  ]);
  if (!item) return { error: true, text: "That’s already gone." };

  const sent = publishes.flatMap(({ url, status, changes }) => {
    const parsed = SiteChangesSchema.safeParse(changes);
    if (!parsed.success || !target || parsed.data.repo !== `${target.owner}/${target.repo}`) return [];
    const change = parsed.data.items.find((entry) => entry.id === item.id);
    return change ? [{ url, status, change }] : [];
  });

  let where = "";
  if (sent.length && target) {
    if (!siteDeliveryLive) return { error: true, text: "Test mode is on, so I can’t change your website back. Nothing was undone." };
    try {
      const token = await resolveRepoToken(userId, target);
      for (const { url, status } of sent) {
        if (status === "pull_request" && (await closePullRequest(token, target, url))) where = " I’ve closed its pull request.";
      }
      const github = new Octokit({ auth: token });
      const { data: head } = await github.rest.repos.getBranch({ owner: target.owner, repo: target.repo, branch: target.branch });
      const { change } = sent[0];
      const source = await readRepoFile(token, target.owner, target.repo, change.path, head.commit.sha);
      // Otherwise it was never merged, or was taken out by hand: only the portfolio is left to update.
      if (source && isListed(source, change)) {
        const changes = new Map([[change.path, removeAddition(source, change)]]);
        const result = await commitStudiedChanges(token, target, head.commit.sha, changes, `chore(portfolio): remove ${item.title}`);
        where = result.status === "committed" ? " It’s off your website too." : " I’ve opened a pull request that takes it off your website.";
        await prisma.siteTarget.updateMany({
          where: { id: target.id },
          data: { lastCommitSha: result.sha, lastCommitUrl: result.url, lastPublishedAt: new Date() },
        });
      }
    } catch (error) {
      logger.warn("site_undo_failed", { userId, message: error instanceof Error ? error.message : "unknown" });
      return {
        error: true,
        text: error instanceof AppendError ? error.message : `I couldn’t change your website back, so ${item.title} is still there. Try again in a minute.`,
      };
    }
  } else if (target && siteDeliveryLive && target.strategy !== "file" && target.lastPublishedAt && target.lastPublishedAt > item.createdAt) {
    where = " If it’s on your website, you’ll need to remove it there: I have no record of the exact change.";
  }

  // "rejected" also keeps automatic mode from ever adding it again.
  await prisma.$transaction([
    prisma.evidence.update({ where: { id: item.evidenceId }, data: { status: "rejected" } }),
    prisma.portfolioItem.delete({ where: { id: item.id } }),
    // A preview that still lists this item is out of date.
    prisma.sitePublish.deleteMany({ where: { userId, status: "preview" } }),
  ]);
  logger.info("addition_undone", { userId, evidenceId: item.evidenceId });
  return { text: `Done. I’ve taken ${item.title} off your portfolio.${where} I won’t add it again.` };
}

/** True when the change was still waiting in a pull request, so closing that is the whole undo. */
async function closePullRequest(token: string, { owner, repo }: { owner: string; repo: string }, url: string | null) {
  const number = Number(url?.match(/\/pull\/(\d+)/)?.[1]);
  if (!number) return false;
  const github = new Octokit({ auth: token });
  const { data } = await github.rest.pulls.get({ owner, repo, pull_number: number });
  if (data.merged) return false;
  if (data.state === "open") await github.rest.pulls.update({ owner, repo, pull_number: number, state: "closed" });
  return true;
}
