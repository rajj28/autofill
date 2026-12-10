import { sha256 } from "../crypto";
import type { DiscoveredItem, EvidenceKind } from "../sources/types";
import { LinkedInError } from "./client";

/**
 * Turns the JSON LinkedIn's own website loads into items, without any network.
 *
 * Responses are a flat list of entities ("included") that point at each other
 * by URN. They also hold other people's entities, so everything here is kept
 * only when its URN or its author is the member's.
 */

type Entity = Record<string, unknown>;

export type LinkedInDetails = { headline: string | null; about: string | null; location: string | null };

const record = (value: unknown): Entity | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Entity) : null;
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
const typeOf = (entity: Entity) => text(entity.$type)?.split(".").at(-1) ?? "";

function included(body: unknown): Entity[] {
  const list = record(body)?.included;
  return Array.isArray(list) ? list.map(record).filter((entry) => entry !== null) : [];
}

/** LinkedIn names one member several ways (fs_miniProfile, fsd_profile); the last part is the same in all. */
export function profileIdOf(urn: unknown): string | null {
  return /^urn:li:(?:fsd_profile|fs_profile|fs_miniProfile):([\w-]+)$/.exec(text(urn) ?? "")?.[1] ?? null;
}

/** Whose profile a profile response is about. */
export function profileIdIn(body: unknown): string | null {
  const refs = record(record(body)?.data)?.["*elements"];
  return Array.isArray(refs) ? profileIdOf(refs[0]) : null;
}

export function parseDetails(bodies: unknown[], profileId: string): LinkedInDetails {
  const entities = bodies.flatMap(included);
  const profiles = entities.filter((entity) => typeOf(entity) === "Profile" && profileIdOf(entity.entityUrn) === profileId);
  const first = (read: (profile: Entity) => string | null) => profiles.map(read).find(Boolean) ?? null;
  const geo = first((profile) => text(record(profile.geoLocation)?.["*geo"]));
  return {
    headline: first((profile) => text(profile.headline)),
    about: first((profile) => text(profile.summary)),
    location: entities.filter((entity) => geo && entity.entityUrn === geo).map((entity) => text(entity.defaultLocalizedName)).find(Boolean) ?? null,
  };
}

function day(value: unknown): Date | undefined {
  const { year, month } = record(value) ?? {};
  if (typeof year !== "number" || year < 1900 || year > 2200) return undefined;
  return new Date(Date.UTC(year, typeof month === "number" ? month - 1 : 0, 1));
}

function webLink(value: unknown): string | null {
  const url = text(value);
  return url && /^https?:\/\//i.test(url) && URL.canParse(url) ? url : null;
}

type Entry = {
  kind: EvidenceKind;
  title: string | null;
  issuer?: string | null;
  summary?: string | null;
  occurredAt?: Date;
  extra?: Record<string, unknown>;
};

const SECTIONS: Record<string, (entity: Entity, start?: Date, end?: Date) => Entry | null> = {
  Position: (entity, start, end) => ({
    kind: "role",
    title: text(entity.title),
    issuer: text(entity.companyName),
    summary: text(entity.description),
    occurredAt: start,
    extra: { current: !end },
  }),
  Certification: (entity, start, end) =>
    // LinkedIn keeps listing a certificate after it runs out.
    end && end.valueOf() < Date.now() ? null : { kind: "certification", title: text(entity.name), issuer: text(entity.authority), occurredAt: start },
  Education: (entity, start, end) => ({
    kind: "certification",
    title: [text(entity.degreeName), text(entity.fieldOfStudy)].filter(Boolean).join(", ") || text(entity.schoolName),
    issuer: text(entity.schoolName),
    // An end date that is still ahead is a plan, not something that happened.
    occurredAt: end && end.valueOf() <= Date.now() ? end : start,
    extra: { education: true, degree: text(entity.degreeName) },
  }),
  Project: (entity, start) => ({ kind: "project", title: text(entity.title), summary: text(entity.description), occurredAt: start }),
  Honor: (entity) => ({
    kind: "achievement",
    title: text(entity.title),
    issuer: text(entity.issuer),
    summary: text(entity.description),
    occurredAt: day(entity.issuedOn),
  }),
  Publication: (entity) => ({
    kind: "publication",
    title: text(entity.name),
    issuer: text(entity.publisher),
    summary: text(entity.description),
    occurredAt: day(entity.publishedOn),
  }),
};

/** Roles, certificates, education, projects, awards and publications listed on the member's profile. */
export function parseProfileItems(bodies: unknown[], profileId: string, profileUrl: string): DiscoveredItem[] {
  const items = new Map<string, DiscoveredItem>();
  for (const entity of bodies.flatMap(included)) {
    const urn = text(entity.entityUrn);
    const type = typeOf(entity);
    if (!urn?.includes(`:(${profileId},`) || !Object.hasOwn(SECTIONS, type) || items.has(urn)) continue;
    const range = record(entity.dateRange);
    const [start, end] = [day(range?.start), day(range?.end)];
    const entry = SECTIONS[type](entity, start, end);
    if (!entry?.title) continue;
    items.set(urn, {
      sourceType: "linkedin",
      kind: entry.kind,
      externalId: urn,
      url: webLink(entity.url) ?? profileUrl,
      title: entry.title.slice(0, 200),
      summary: entry.summary?.slice(0, 3000),
      occurredAt: entry.occurredAt,
      payload: {
        onProfile: true,
        ...(entry.issuer ? { issuer: entry.issuer } : {}),
        ...(entry.summary ? { description: entry.summary.slice(0, 3000) } : {}),
        ...(start ? { start: start.toISOString().slice(0, 7) } : {}),
        ...(end ? { end: end.toISOString().slice(0, 7) } : {}),
        ...entry.extra,
      },
    });
  }
  return [...items.values()];
}

/** The list of posts itself, which says what is the member's feed and what is only mentioned in it. */
function feedOf(root: unknown, depth = 0): unknown[] | null {
  const node = record(root);
  if (!node || depth > 4) return null;
  for (const key of ["*elements", "elements"]) if (Array.isArray(node[key])) return node[key];
  for (const [key, value] of Object.entries(node)) {
    const found = key === "included" ? null : feedOf(value, depth + 1);
    if (found) return found;
  }
  return null;
}

/** Activity numbers start with the time they were made. */
function activityDate(id: string): Date | undefined {
  const date = new Date(Number(BigInt(id) / BigInt(2 ** 22)));
  return date.getUTCFullYear() >= 2005 && date.valueOf() < Date.now() + 86_400_000 ? date : undefined;
}

/** The member's own public posts. Reposts of other people and anything limited to connections are left out. */
export function parsePosts(body: unknown, profileId: string): DiscoveredItem[] {
  const feed = feedOf(record(body)?.data ?? body);
  const errors = record(record(body)?.data)?.errors;
  if (!feed || (Array.isArray(errors) && errors.length)) {
    throw new LinkedInError("LinkedIn changed how it lists posts, so they couldn’t be read.", 502);
  }

  const byUrn = new Map(included(body).map((entity) => [entity.entityUrn, entity]));
  const posts = new Map<string, DiscoveredItem>();
  for (const element of feed) {
    const update = typeof element === "string" ? byUrn.get(element) : record(element);
    const id = /urn:li:activity:(\d{1,20})\b/.exec(text(update?.entityUrn) ?? "")?.[1];
    if (!update || !id) continue;
    const metadata = record(update.metadata) ?? record(update.updateMetadata);
    const words = text(record(record(update.commentary)?.text)?.text);
    const mine = JSON.stringify(update.actor ?? null).includes(profileId);
    if (!words || !mine || metadata?.shareAudience !== "PUBLIC") continue;
    const urn = `urn:li:activity:${id}`;
    posts.set(urn, {
      sourceType: "linkedin",
      kind: "article",
      externalId: urn,
      url: `https://www.linkedin.com/feed/update/${urn}/`,
      title: words.split("\n", 1)[0].slice(0, 120),
      summary: words.slice(0, 3000),
      occurredAt: activityDate(id),
      // The hash makes an edited post count as changed.
      payload: { publicPost: true, textHash: sha256(words) },
    });
  }
  return [...posts.values()];
}
