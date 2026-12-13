import { prisma } from "../db";
import { addStrongest } from "../portfolio/autopilot";
import { ingestItem } from "../sync/engine";
import { refreshPortfolioStudy } from "../site/study-repository";
import { fetchMemberPosts } from "./read";
import { getPostReadCredentials } from "./account";

/** For apps LinkedIn has approved to read posts through its official API. */
export async function syncLinkedInPosts(userId: string) {
  const [credentials, user, target] = await Promise.all([
    getPostReadCredentials(userId),
    prisma.user.findUnique({ where: { id: userId } }),
    prisma.siteTarget.findUnique({ where: { userId } }),
  ]);
  if (!user || !target) throw new Error("Connect your website first, then scan your posts.");
  if (!credentials) throw new Error("Connect LinkedIn first.");

  const study = target.strategy === "study" ? await refreshPortfolioStudy(userId, target) : undefined;
  const posts = await fetchMemberPosts(credentials.accessToken, credentials.authorUrn);

  const found: string[] = [];
  for (const post of posts) {
    const id = await ingestItem(userId, null, post, user.targetRole, user, study);
    if (id) found.push(id);
  }
  const published = await addStrongest(userId, study, found);
  if (published > 0 || (study && user.autopilotMode === "auto")) {
    const { enqueueSitePublish } = await import("../queue");
    await enqueueSitePublish(userId, "autopilot:linkedin");
  }
  return { found: posts.length, published };
}
