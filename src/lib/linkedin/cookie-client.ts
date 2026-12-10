import type { DiscoveredItem } from "../sources/types";
import { LinkedInError } from "./client";
import { parseDetails, parsePosts, parseProfileItems, profileIdIn, profileIdOf, type LinkedInDetails } from "./voyager";

/**
 * Minimal LinkedIn web client for an imported browser session.
 *
 * LinkedIn's public API does not let self-serve apps read a member's profile or
 * posts. The member's own session cookies can call the same internal endpoints
 * the website uses. Those change without notice, so there is a second way to
 * read each thing, and every failure reaches the member instead of looking like
 * an empty profile. A normal read is two or three requests.
 */

export type LinkedInCookieCredentials = {
  cookieHeader: string;
  csrfToken: string;
  profileUrn: string | null;
  memberId: string | null;
  publicId: string | null;
};

export type LinkedInCookieProfile = {
  displayName: string | null;
  publicId: string | null;
  profileUrn: string | null;
  memberId: string | null;
};

const VOYAGER = "https://www.linkedin.com/voyager/api";

/** Versions of "the whole profile" LinkedIn's website has asked for, most recently seen working first. */
const FULL_PROFILE = [101, 107, 96, 93].map(
  (version) => `com.linkedin.voyager.dash.deco.identity.profile.FullProfileWithEntities-${version}`
);
/** The only version that spells out the place name. */
const TOP_CARD = "com.linkedin.voyager.dash.deco.identity.profile.WebTopCardCore-16";
const PROFILE_SECTIONS = ["Positions", "Certifications", "Educations", "Projects", "Honors", "Publications"];
const POSTS_QUERY = "voyagerFeedDashProfileUpdates.20c70fe0314184158516a7ec004c0408";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function voyagerHeaders(credentials: LinkedInCookieCredentials): HeadersInit {
  return {
    accept: "application/vnd.linkedin.normalized+json+2.1",
    "accept-language": "en-US,en;q=0.9",
    "csrf-token": credentials.csrfToken,
    cookie: credentials.cookieHeader,
    referer: "https://www.linkedin.com/feed/",
    "user-agent": USER_AGENT,
    "x-li-lang": "en_US",
    "x-li-track": JSON.stringify({
      clientVersion: "1.13.3804",
      mpVersion: "1.13.3804",
      osName: "web",
      timezoneOffset: 0,
      timezone: "UTC",
      deviceFormFactor: "DESKTOP",
      mpName: "voyager-web",
      displayDensity: 1,
      displayWidth: 1920,
      displayHeight: 1080,
    }),
    "x-restli-protocol-version": "2.0.0",
  };
}

function statusError(status: number, action: string) {
  if (status === 401 || status === 403 || status === 999) {
    return new LinkedInError(
      "LinkedIn rejected this browser session. Export fresh cookies while signed in to LinkedIn.",
      status,
      true
    );
  }
  if (status === 429) {
    return new LinkedInError("LinkedIn rate-limited the request. Wait a minute and try again.", status);
  }
  return new LinkedInError(`LinkedIn ${action} failed (${status}).`, status);
}

/** One read. A signed-out session is answered with a redirect to the sign-in page, not an error. */
async function read(credentials: LinkedInCookieCredentials, path: string, action: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${VOYAGER}${path}`, {
      headers: voyagerHeaders(credentials),
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
      redirect: "manual",
    });
  } catch {
    throw new LinkedInError("LinkedIn didn’t answer. Try again in a few minutes.", 504);
  }
  if (response.status >= 300 && response.status < 400) throw statusError(401, action);
  if (!response.ok) throw statusError(response.status, action);
  return response.json().catch(() => {
    throw new LinkedInError(`LinkedIn ${action} returned something unreadable.`, 502);
  });
}

/** Signed out, blocked or told to slow down: asking another way would only make it worse. */
const isFinal = (error: unknown) => !(error instanceof LinkedInError) || [401, 403, 429, 999].includes(error.status);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringValue(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function numberValue(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Breadth-first search for the member object inside normalized JSON. */
function findProfile(root: unknown): Record<string, unknown> | null {
  const queue: unknown[] = [root];
  let visited = 0;
  while (queue.length && visited < 500) {
    const node = queue.shift();
    visited += 1;
    if (Array.isArray(node)) {
      queue.push(...node);
      continue;
    }
    const record = asRecord(node);
    if (!record) continue;
    if (typeof record.publicIdentifier === "string" || typeof record.firstName === "string") {
      return record;
    }
    for (const value of Object.values(record)) {
      if (value && typeof value === "object") queue.push(value);
    }
  }
  return null;
}

export async function fetchCookieProfile(
  credentials: LinkedInCookieCredentials
): Promise<LinkedInCookieProfile> {
  const body = await read(credentials, "/me", "session check");
  const profile = findProfile(body);
  if (!profile) {
    throw new LinkedInError("LinkedIn did not return your profile for this session.", 502);
  }

  const firstName = stringValue(profile.firstName);
  const lastName = stringValue(profile.lastName);
  const displayName = [firstName, lastName].filter(Boolean).join(" ") || null;
  const publicId = stringValue(profile.publicIdentifier);
  const entityUrn = stringValue(profile.dashEntityUrn) ?? stringValue(profile.entityUrn);
  const plainId = numberValue(profile.plainId) ?? numberValue(profile.memberId) ?? numberValue(profile.id);
  const memberId = plainId === null ? null : String(plainId);
  const profileUrn = entityUrn ?? (memberId ? `urn:li:member:${memberId}` : null);

  if (!profileUrn && !publicId) {
    throw new LinkedInError("LinkedIn did not return your member identity for this session.", 502);
  }

  return { displayName, publicId, profileUrn, memberId };
}

export type LinkedInReading = {
  items: DiscoveredItem[];
  details: LinkedInDetails;
  /** What couldn't be read although the rest could. */
  problem: string | null;
};

const profilePath = (publicId: string, decoration: string) =>
  `/identity/dash/profiles?q=memberIdentity&memberIdentity=${encodeURIComponent(publicId)}&decorationId=${decoration}`;

async function readProfile(credentials: LinkedInCookieCredentials, publicId: string, profileId: string | null) {
  let failure: unknown = new LinkedInError("LinkedIn returned an empty profile.", 502);
  for (const decoration of FULL_PROFILE) {
    try {
      const body = await read(credentials, profilePath(publicId, decoration), "profile read");
      const id = profileIdIn(body);
      if (id && (!profileId || id === profileId)) return { bodies: [body], profileId: id };
    } catch (error) {
      if (isFinal(error)) throw error;
      failure = error;
    }
  }
  if (!profileId) throw failure;

  // Every known version is retired: ask section by section, which has no version.
  const bodies: unknown[] = [];
  for (const section of PROFILE_SECTIONS) {
    const urn = encodeURIComponent(`urn:li:fsd_profile:${profileId}`);
    try {
      bodies.push(await read(credentials, `/identity/dash/profile${section}?q=viewee&profileUrn=${urn}&start=0&count=50`, "profile read"));
    } catch (error) {
      if (isFinal(error)) throw error;
      failure = error;
    }
  }
  if (!bodies.length) throw failure;
  return { bodies, profileId };
}

async function readPosts(credentials: LinkedInCookieCredentials, profileId: string): Promise<DiscoveredItem[]> {
  const urn = encodeURIComponent(`urn:li:fsd_profile:${profileId}`);
  const paths = [
    `/graphql?includeWebMetadata=true&variables=(count:20,start:0,profileUrn:${urn})&queryId=${POSTS_QUERY}`,
    `/identity/profileUpdatesV2?count=20&start=0&q=memberShareFeed&moduleKey=member-shares%3Aphone&includeLongTermHistory=true&profileUrn=${urn}`,
  ];
  let failure: unknown;
  for (const path of paths) {
    try {
      return parsePosts(await read(credentials, path, "post read"), profileId);
    } catch (error) {
      if (isFinal(error)) throw error;
      failure ??= error;
    }
  }
  throw failure;
}

/** Reads the member's own profile and public posts. Throws only when nothing at all could be read. */
export async function readLinkedIn(
  credentials: LinkedInCookieCredentials,
  { wantLocation = false } = {}
): Promise<LinkedInReading> {
  let { publicId } = credentials;
  let profileId = profileIdOf(credentials.profileUrn);
  if (!publicId) {
    const me = await fetchCookieProfile(credentials);
    publicId = me.publicId;
    profileId = profileIdOf(me.profileUrn) ?? profileId;
  }

  let bodies: unknown[] = [];
  let profileFailure: unknown = null;
  if (publicId) {
    try {
      ({ bodies, profileId } = await readProfile(credentials, publicId, profileId));
      if (wantLocation) {
        bodies.push(await read(credentials, profilePath(publicId, TOP_CARD), "profile read").catch((error) => {
          if (isFinal(error)) throw error;
          return null;
        }));
      }
    } catch (error) {
      if (isFinal(error)) throw error;
      profileFailure = error;
    }
  }
  if (!profileId) throw profileFailure ?? new LinkedInError("LinkedIn didn’t say whose session this is. Export again from your LinkedIn feed.", 502);

  let posts: DiscoveredItem[] = [];
  let postsFailure: unknown = null;
  try {
    posts = await readPosts(credentials, profileId);
  } catch (error) {
    if (isFinal(error)) throw error;
    postsFailure = error;
  }
  if (profileFailure && postsFailure) throw profileFailure;

  const profileUrl = publicId ? `https://www.linkedin.com/in/${encodeURIComponent(publicId)}/` : "https://www.linkedin.com/";
  return {
    items: [...parseProfileItems(bodies, profileId, profileUrl), ...posts],
    details: parseDetails(bodies, profileId),
    problem: profileFailure
      ? "Your posts were read, but LinkedIn didn’t share your profile this time."
      : postsFailure
        ? "Your profile was read, but LinkedIn didn’t share your posts this time."
        : null,
  };
}
