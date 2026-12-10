import { z } from "zod";
import { env } from "../env";

const API_KEY_NAME = /(?:api[-_ ]?key|subscription[-_ ]?key)$/i;
const KEY_HEADER = /^(?:authorization|(?:x-)?[a-z0-9-]*(?:api-key|subscription-key))$/i;

export function externalSyncConfig() {
  const raw = env.WORKSPACE_SYNC_BASE_URL;
  if (!raw || !env.ENCRYPTION_SECRET) return null;
  const base = new URL(raw);
  const primaryHeader = env.WORKSPACE_SYNC_PRIMARY_HEADER;
  const secondaryHeader = env.WORKSPACE_SYNC_SECONDARY_HEADER;
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash ||
      /(?:^|\.)(?:linkedin\.com|licdn\.com)$/.test(base.hostname) ||
      !KEY_HEADER.test(primaryHeader) || !KEY_HEADER.test(secondaryHeader) ||
      primaryHeader.toLowerCase() === secondaryHeader.toLowerCase() ||
      !API_KEY_NAME.test(env.PRIMARY_TOKEN_KEY) || !API_KEY_NAME.test(env.SECONDARY_TOKEN_KEY) ||
      env.PRIMARY_TOKEN_KEY === env.SECONDARY_TOKEN_KEY) return null;
  return { base: base.href.replace(/\/+$/, ""), provider: base.href.replace(/\/+$/, ""), primaryHeader, secondaryHeader, secret: env.ENCRYPTION_SECRET };
}

export const issuedApiKey = /^[A-Za-z0-9._~+/-]{8,4096}={0,2}$/;

const profileSchema = z.object({
  id: z.string().trim().min(1).max(250),
  name: z.string().trim().min(1).max(250),
  headline: z.string().max(500).optional(),
  summary: z.string().max(8000).optional(),
  experience: z.array(z.object({ title: z.string().max(300), organization: z.string().max(300).optional() })).max(70).optional(),
  certifications: z.array(z.object({ title: z.string().max(300), organization: z.string().max(300).optional() })).max(70).optional(),
});
const postSchema = z.object({
  id: z.string().trim().min(1).max(250),
  title: z.string().max(300).optional(),
  text: z.string().trim().min(1).max(12000),
  url: z.url().refine((input) => {
    const parsed = new URL(input);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  }).optional(),
  publishedAt: z.iso.datetime({ offset: true }).optional(),
});

export type ExternalProfile = z.infer<typeof profileSchema>;
export type ExternalPost = z.infer<typeof postSchema>;
export interface ExternalSyncClient {
  fetchProfileData(): Promise<ExternalProfile>;
  fetchRecentPosts(): Promise<ExternalPost[]>;
}

export class ExternalSyncError extends Error {
  constructor(readonly status: number) {
    super("Provider API returned HTTP " + status + ".");
  }
}

export async function readBoundedJson(source: Request | Response, maxBytes: number): Promise<unknown> {
  const reader = source.body?.getReader();
  if (!reader || Number(source.headers.get("content-length")) > maxBytes) throw new Error("Invalid payload size.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let data = "";
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(data + decoder.decode());
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error("Invalid payload size.");
      data += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export function makeExternalSyncClient(
  config: NonNullable<ReturnType<typeof externalSyncConfig>>,
  keys: { primary: string; secondary?: string },
): ExternalSyncClient {
  const headers = new Headers({ Accept: "application/json" });
  const setApiKey = (header: string, value: string) => headers.set(header, header.toLowerCase() === "authorization" ? "Bearer " + value : value);
  setApiKey(config.primaryHeader, keys.primary);
  if (keys.secondary) setApiKey(config.secondaryHeader, keys.secondary);

  async function get(path: "profile" | "posts") {
    const response = await fetch(config.base + "/" + path, {
      headers,
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new ExternalSyncError(response.status);
    return readBoundedJson(response, 1_500_000);
  }

  return {
    fetchProfileData: async () => profileSchema.parse(await get("profile")),
    fetchRecentPosts: async () => z.object({ posts: z.array(postSchema).max(100) }).parse(await get("posts")).posts,
  };
}
