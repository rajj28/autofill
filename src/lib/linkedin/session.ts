import { z } from "zod";
import { prisma } from "../db";
import { decryptSecret, encryptSecret } from "../crypto";
import { logger } from "../logger";
import { parseLinkedInCookieExport } from "./cookies";
import {
  fetchCookieProfile,
  readLinkedIn,
  type LinkedInCookieCredentials,
} from "./cookie-client";
import { LinkedInError } from "./client";
import { profileIdOf } from "./voyager";

/**
 * Persistence for the Cookie-Editor session used to read a member's profile and posts.
 *
 * Only the cookie header and CSRF token are stored, encrypted with
 * APP_ENCRYPTION_KEY. The raw export never leaves the request, is never logged,
 * and is never returned to a page payload.
 */

const StoredCookies = z.object({
  cookieHeader: z.string().min(1).max(256_000),
  csrfToken: z.string().min(1).max(512),
});

export type LinkedInSessionView = {
  displayName: string | null;
  publicId: string | null;
  expiresAt: Date;
  expired: boolean;
  verified: boolean;
};

export type ImportLinkedInCookiesResult =
  | { ok: true; displayName: string | null; cookieCount: number; connectionId: string }
  | { ok: false; error: string };

export async function getLinkedInSession(userId: string): Promise<LinkedInSessionView | null> {
  const session = await prisma.linkedinSession.findUnique({ where: { userId } });
  if (!session) return null;
  return {
    displayName: session.displayName,
    publicId: session.publicId,
    expiresAt: session.expiresAt,
    expired: session.expiresAt.getTime() <= Date.now(),
    verified: Boolean(session.verifiedAt),
  };
}

export async function importLinkedInCookies(
  userId: string,
  rawExport: string
): Promise<ImportLinkedInCookiesResult> {
  const parsed = parseLinkedInCookieExport(rawExport);
  if (!parsed.ok) return parsed;

  let profile;
  try {
    profile = await fetchCookieProfile({
      cookieHeader: parsed.cookies.cookieHeader,
      csrfToken: parsed.cookies.csrfToken,
      profileUrn: null,
      memberId: null,
      publicId: null,
    });
  } catch (error) {
    const message =
      error instanceof LinkedInError
        ? error.message
        : "LinkedIn could not verify this browser session. Try again.";
    return { ok: false, error: message };
  }

  const profileId = profileIdOf(profile.profileUrn);
  if (!profileId) {
    return {
      ok: false,
      error: "LinkedIn did not return your member identity. Export again from your LinkedIn feed.",
    };
  }

  const encryptedCookies = encryptSecret(
    JSON.stringify({
      cookieHeader: parsed.cookies.cookieHeader,
      csrfToken: parsed.cookies.csrfToken,
    })
  );

  const data = {
    displayName: profile.displayName,
    publicId: profile.publicId,
    profileUrn: profile.profileUrn,
    memberId: profile.memberId,
    encryptedCookies,
    expiresAt: parsed.cookies.expiresAt,
    verifiedAt: new Date(),
    lastError: null,
  };

  // The connection is what the agent, the daily check and the Sources page see; the cookies stay out of it.
  const connection = {
    displayName: profile.displayName ?? profile.publicId ?? "LinkedIn",
    profileUrl: profile.publicId ? `https://www.linkedin.com/in/${encodeURIComponent(profile.publicId)}/` : null,
    status: "connected",
    lastSyncedAt: null,
    lastError: null,
  };
  let connectionId: string;
  try {
    const [, , saved] = await prisma.$transaction([
      prisma.linkedinSession.upsert({
        where: { userId },
        create: { userId, ...data },
        update: data,
      }),
      // One session, so one LinkedIn account at a time.
      prisma.sourceConnection.deleteMany({ where: { userId, sourceType: "linkedin", externalUserId: { not: profileId } } }),
      prisma.sourceConnection.upsert({
        where: { userId_sourceType_externalUserId: { userId, sourceType: "linkedin", externalUserId: profileId } },
        create: { userId, sourceType: "linkedin", externalUserId: profileId, ...connection },
        update: connection,
      }),
    ]);
    connectionId = saved.id;
  } catch (error) {
    logger.error("linkedin_session_save_failed", {
      userId,
      message: error instanceof Error ? error.message : "unknown",
    });
    return { ok: false, error: "Could not save the LinkedIn session. Try again." };
  }

  return { ok: true, displayName: profile.displayName, cookieCount: parsed.cookies.cookieCount, connectionId };
}

/**
 * Return the decrypted cookie header for a scan, or null when the member must
 * paste a fresh export. Kept separate from the view so cookies never leak into
 * a page payload.
 */
export async function getLinkedInCookieCredentials(
  userId: string
): Promise<LinkedInCookieCredentials | null> {
  const session = await prisma.linkedinSession.findUnique({ where: { userId } });
  if (!session || session.expiresAt.getTime() <= Date.now()) return null;

  try {
    const stored = StoredCookies.parse(JSON.parse(decryptSecret(session.encryptedCookies)));
    return {
      cookieHeader: stored.cookieHeader,
      csrfToken: stored.csrfToken,
      profileUrn: session.profileUrn,
      memberId: session.memberId,
      publicId: session.publicId,
    };
  } catch {
    // A rotated encryption key or corrupt row must fail closed.
    return null;
  }
}

const plain = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Reads the member's LinkedIn with the session they pasted. Their headline,
 * summary and place fill in what they left blank here and never replace what
 * they wrote.
 */
export async function readLinkedInSession(userId: string) {
  const [credentials, user, projects] = await Promise.all([
    getLinkedInCookieCredentials(userId),
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { headline: true, bio: true, location: true } }),
    prisma.evidence.findMany({ where: { userId, kind: "project", sourceType: { not: "linkedin" } }, select: { title: true } }),
  ]);
  if (!credentials) throw new Error("Your LinkedIn session has expired. Paste a new one.");

  const { items, details, problem } = await readLinkedIn(credentials, { wantLocation: !user.location?.trim() });
  const blanks = {
    ...(!user.headline?.trim() && details.headline ? { headline: details.headline.slice(0, 200) } : {}),
    ...(!user.bio?.trim() && details.about ? { bio: details.about.slice(0, 2000) } : {}),
    ...(!user.location?.trim() && details.location ? { location: details.location.slice(0, 120) } : {}),
  };
  if (Object.keys(blanks).length) await prisma.user.update({ where: { id: userId }, data: blanks });

  // The same project read from its code is the better record of it.
  const known = new Set(projects.map(({ title }) => plain(title.split("/").at(-1)!)));
  return { problem, items: items.filter((item) => item.kind !== "project" || !known.has(plain(item.title))) };
}

export async function disconnectLinkedInSession(userId: string) {
  await prisma.$transaction([
    prisma.linkedinSession.deleteMany({ where: { userId } }),
    prisma.sourceConnection.deleteMany({ where: { userId, sourceType: "linkedin" } }),
  ]);
}
