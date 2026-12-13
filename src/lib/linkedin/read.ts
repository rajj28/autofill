import { z } from "zod";
import { env } from "../env";
import type { DiscoveredItem } from "../sources/types";
import { LinkedInError } from "./client";

export function canReadLinkedInPosts(scope: string) {
  return env.LINKEDIN_MEMBER_READ === "true" && scope.split(/[\s,]+/).includes("r_member_social");
}

const Posts = z.object({
  elements: z.array(z.object({
    id: z.string(),
    author: z.string(),
    visibility: z.string(),
    lifecycleState: z.string(),
    commentary: z.string().optional(),
    publishedAt: z.number().optional(),
    createdAt: z.number().optional(),
  })),
});

export async function fetchMemberPosts(accessToken: string, author: string): Promise<DiscoveredItem[]> {
  if (!/^urn:li:person:[\w-]+$/.test(author)) throw new LinkedInError("Missing LinkedIn member identity.", 400);
  const url = new URL("https://api.linkedin.com/rest/posts");
  url.search = new URLSearchParams({ q: "author", author, count: "50", viewContext: "READER", sortBy: "CREATED" }).toString();
  const response = await fetch(url, {
    signal: AbortSignal.timeout(15_000),
    headers: {
      Authorization: "Bearer " + accessToken,
      "X-Restli-Protocol-Version": "2.0.0",
      "X-RestLi-Method": "FINDER",
      "LinkedIn-Version": env.LINKEDIN_API_VERSION,
    },
  });
  if (!response.ok) {
    throw new LinkedInError(
      response.status === 403 ? "LinkedIn post access requires an app approved for r_member_social." : "LinkedIn post read failed (" + response.status + ").",
      response.status, response.status === 401,
    );
  }
  return Posts.parse(await response.json()).elements.flatMap((post): DiscoveredItem[] => {
    const commentary = post.commentary?.trim();
    if (post.author !== author || post.visibility !== "PUBLIC" || post.lifecycleState !== "PUBLISHED" ||
        !commentary || !/^urn:li:(?:share|ugcPost):\d+$/.test(post.id)) return [];
    const timestamp = post.publishedAt || post.createdAt;
    const occurredAt = timestamp ? new Date(timestamp) : undefined;
    return [{
      sourceType: "linkedin",
      kind: "article",
      externalId: post.id,
      url: "https://www.linkedin.com/feed/update/" + post.id + "/",
      title: commentary.split("\n", 1)[0].slice(0, 120),
      summary: commentary.slice(0, 3000),
      occurredAt: occurredAt && Number.isFinite(occurredAt.valueOf()) ? occurredAt : undefined,
      payload: { publicPost: true, source: "linkedin-posts-api" },
    }];
  });
}
