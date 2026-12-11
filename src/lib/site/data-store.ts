import { z } from "zod";

/** A database or content service the website reads its projects from, as seen in its code. */
export const DataStoreSchema = z.object({
  kind: z.enum(["postgres", "mongodb", "mysql", "sqlite", "firebase", "cms"]),
  /** What the member would call it, such as "PostgreSQL (Supabase)". */
  name: z.string(),
  /** The table or collection that seems to hold projects. */
  table: z.string().nullable(),
  /** Where it was seen: files and packages. */
  evidence: z.array(z.string()),
});
export type DataStore = z.infer<typeof DataStoreSchema>;

/** The kinds the app can connect to. */
export const CONNECTABLE = new Set<DataStore["kind"]>(["postgres", "mongodb"]);

const PACKAGES: [RegExp, DataStore["kind"], string][] = [
  [/^@supabase\/supabase-js$/, "postgres", "PostgreSQL (Supabase)"],
  [/^(?:@neondatabase\/serverless)$/, "postgres", "PostgreSQL (Neon)"],
  [/^(?:pg|postgres|@vercel\/postgres)$/, "postgres", "PostgreSQL"],
  [/^(?:mongoose|mongodb)$/, "mongodb", "MongoDB"],
  [/^(?:mysql2?|@planetscale\/database)$/, "mysql", "MySQL"],
  [/^(?:better-sqlite3|sqlite3|@libsql\/client)$/, "sqlite", "SQLite"],
  [/^(?:firebase|firebase-admin)$/, "firebase", "Firebase"],
  [/^(?:@sanity\/client|next-sanity|sanity)$/, "cms", "Sanity"],
  [/^contentful$/, "cms", "Contentful"],
  [/^@notionhq\/client$/, "cms", "Notion"],
  [/^airtable$/, "cms", "Airtable"],
  [/^@strapi\//, "cms", "Strapi"],
];

const PRISMA: Record<string, [DataStore["kind"], string]> = {
  postgresql: ["postgres", "PostgreSQL"], postgres: ["postgres", "PostgreSQL"], cockroachdb: ["postgres", "CockroachDB"],
  mongodb: ["mongodb", "MongoDB"], mysql: ["mysql", "MySQL"], sqlite: ["sqlite", "SQLite"],
};

/** Names a table or collection is given in code: models, SQL, query builders and CMS queries. */
const TABLE_NAMES = [
  /\bmodel\s+(\w+)\s*\{/g,
  /\bmodel\s*(?:<[^>]*>)?\(\s*["'`](\w+)["'`]/g,
  /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(?:\w+\.)?["`]?(\w+)/gi,
  /\b(?:pg|mysql|sqlite)Table\(\s*["'`](\w+)["'`]/g,
  /\.from\(\s*["'`](\w+)["'`]\s*\)/g,
  /\bcollection\(\s*(?:\w+\s*,\s*)?["'`](\w+)["'`]/g,
  /_type\s*==\s*["'`](\w+)["'`]/g,
  /\bcontent_type\s*:\s*["'`](\w+)["'`]/g,
];

const projectish = (name: string) => /project|portfolio|work(?!er|flow|space)/i.test(name);

/** Finds where the site keeps its projects if that is a database or content service, from the code alone. */
export function detectDataStore(files: { path: string; source: string }[], dependencies: string[]): DataStore | null {
  const evidence: string[] = [];
  let found: [DataStore["kind"], string] | null = null;

  for (const schema of files.filter(({ path }) => path.endsWith(".prisma"))) {
    const provider = schema.source.match(/datasource\s+\w+\s*\{[^}]*?provider\s*=\s*"(\w+)"/)?.[1]?.toLowerCase();
    if (provider && PRISMA[provider]) {
      found = PRISMA[provider];
      evidence.push(schema.path);
      break;
    }
  }
  for (const dependency of dependencies) {
    const match = PACKAGES.find(([pattern]) => pattern.test(dependency));
    if (!match) continue;
    found ??= [match[1], match[2]];
    if (match[1] === found[0]) evidence.push(`package ${dependency}`);
  }
  if (!found) return null;

  const tables: { name: string; path: string }[] = [];
  for (const { path, source } of files) {
    if (/(?:^|\/)(?:package(?:-lock)?\.json|tsconfig\.json)$/.test(path)) continue;
    for (const pattern of TABLE_NAMES) {
      for (const match of source.matchAll(pattern)) if (projectish(match[1])) tables.push({ name: match[1], path });
    }
  }
  const table = tables.find(({ name }) => /project/i.test(name)) ?? tables[0] ?? null;
  if (table && !evidence.includes(table.path)) evidence.push(table.path);
  return { kind: found[0], name: found[1], table: table?.name ?? null, evidence: evidence.slice(0, 6) };
}
