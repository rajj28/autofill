import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { decryptSecret, encryptSecret } from "../crypto";
import { logger } from "../logger";
import { parseDatabaseUrl, readDatabase, readableError, type DatabaseView } from "./database";
import type { PortfolioStudy } from "./study";

/**
 * The member's own database, connected with their permission and only ever read:
 * Provenance learns which projects the site already shows from it, and never writes to it.
 */

const Entries = (value: unknown) =>
  Array.isArray(value) ? value.filter((entry): entry is { title: string; url: string | null } => typeof entry?.title === "string") : [];

/** Reads the database once, and keeps the encrypted connection string and what was found. */
export async function connectSiteDatabase(userId: string, raw: string, hint: string | null): Promise<{ ok: true; view: DatabaseView } | { error: string }> {
  const parsed = parseDatabaseUrl(raw);
  if ("error" in parsed) return parsed;
  let view: DatabaseView;
  try {
    view = await readDatabase(parsed, hint);
  } catch (error) {
    logger.warn("site_database_unreadable", { userId, kind: parsed.kind });
    return { error: readableError(error, raw) };
  }
  if (!view.table) {
    const tables = view.tables.slice(0, 8).join(", ");
    return { error: tables ? `I could read it, but none of its tables (${tables}) looks like it holds projects.` : "I could read it, but it has no tables I can see." };
  }
  const data = {
    kind: parsed.kind,
    host: parsed.hosts.join(",").slice(0, 300),
    encryptedUrl: encryptSecret(raw),
    allowedAt: new Date(),
    table: view.table,
    fields: view.fields as Prisma.InputJsonValue,
    entries: view.entries as Prisma.InputJsonValue,
    checkedAt: new Date(),
    lastError: null,
  };
  await prisma.siteDatabase.upsert({ where: { userId }, create: { userId, ...data }, update: data });
  return { ok: true, view };
}

/**
 * Adds the projects in the member's database to what the agents know is on the site, reading it again first.
 * If it can't be read now, the entries from the last read are used and the problem is kept to show the member.
 */
export async function withDatabaseEntries(userId: string, study: PortfolioStudy): Promise<PortfolioStudy> {
  const stored = await prisma.siteDatabase.findUnique({ where: { userId } });
  if (!stored) return study;
  let entries = Entries(stored.entries);
  let raw = "";
  try {
    raw = decryptSecret(stored.encryptedUrl);
    const parsed = parseDatabaseUrl(raw);
    if ("error" in parsed) throw new Error(parsed.error);
    const view = await readDatabase(parsed, stored.table);
    if (view.table === stored.table) {
      entries = view.entries;
      await prisma.siteDatabase.update({ where: { userId }, data: { entries: entries as Prisma.InputJsonValue, fields: view.fields as Prisma.InputJsonValue, checkedAt: new Date(), lastError: null } });
    } else {
      await prisma.siteDatabase.update({ where: { userId }, data: { lastError: `The ${stored.table} table is gone.` } });
    }
  } catch (error) {
    // Masked: never the connection string or its password.
    const problem = raw ? readableError(error, raw) : "The saved connection couldn’t be opened. Connect the database again.";
    logger.warn("site_database_refresh_failed", { userId });
    await prisma.siteDatabase.update({ where: { userId }, data: { lastError: problem.slice(0, 300) } }).catch(() => undefined);
  }
  if (!entries.length) return study;
  const found = {
    label: `${stored.kind} table ${stored.table}`,
    path: `database:${stored.table}`,
    entries: entries.map(({ title }) => title).slice(0, 200),
    links: entries.flatMap(({ url }) => (url ? [url] : [])).slice(0, 200),
  };
  return { ...study, inventory: [...(study.inventory ?? []).filter(({ path }) => path !== found.path), found] };
}

export async function disconnectSiteDatabase(userId: string) {
  await prisma.siteDatabase.deleteMany({ where: { userId } });
}
