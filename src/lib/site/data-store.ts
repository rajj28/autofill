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

/** Python packages, from requirements.txt, Pipfile or pyproject.toml. */
const PY_PACKAGES: [RegExp, DataStore["kind"], string][] = [
  [/^supabase$/, "postgres", "PostgreSQL (Supabase)"],
  [/^(?:psycopg2(?:-binary)?|psycopg|asyncpg|pg8000)$/, "postgres", "PostgreSQL"],
  [/^(?:pymongo|mongoengine|motor|djongo|flask-pymongo|beanie|odmantic)$/, "mongodb", "MongoDB"],
  [/^(?:mysqlclient|pymysql|mysql-connector-python)$/, "mysql", "MySQL"],
  [/^firebase-admin$/, "firebase", "Firebase"],
];

/** A client loaded without a package: a CDN script tag or URL import, or the global it sets up. */
const IN_CODE: [RegExp, DataStore["kind"], string][] = [
  [/@supabase\/supabase-js|\bsupabase\.createClient\(|\.supabase\.co\b/, "postgres", "PostgreSQL (Supabase)"],
  [/gstatic\.com\/firebasejs\/|\bfirebase\.initializeApp\(|\bfirebase\.firestore\(/, "firebase", "Firebase"],
];

/** The database a Django or SQLAlchemy app names in its settings or connection string. */
const PY_DATABASES: [RegExp, DataStore["kind"], string][] = [
  [/django\.db\.backends\.postgresql|["']postgres(?:ql)?(?:\+\w+)?:\/\//, "postgres", "PostgreSQL"],
  [/django\.db\.backends\.mysql|["']mysql(?:\+\w+)?:\/\//, "mysql", "MySQL"],
  [/["']mongodb(?:\+srv)?:\/\//, "mongodb", "MongoDB"],
  [/django\.db\.backends\.sqlite3|["']sqlite:\/\//, "sqlite", "SQLite"],
];

const PY_MANIFEST = /(?:^|\/)(?:requirements[\w.-]*\.txt|Pipfile|pyproject\.toml)$/i;

/** Package names a Python manifest lists, lower-cased. */
function pythonPackages(source: string) {
  return [...source.matchAll(/^\s*["']?([A-Za-z][\w.-]*)(?:\[[^\]]*\])?\s*(?:[=<>~!]=?|["',]|\s*=|$)/gm)].map((match) => match[1].toLowerCase());
}

const snake = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

/** Tables Python models create: Django's `app_model` (or `db_table`), SQLAlchemy's `__tablename__`, MongoEngine's collection. */
function pythonTables(path: string, source: string) {
  const tables: string[] = [];
  const app = /(?:^|\/)([\w-]+)\/models(?:\/[\w-]+)?\.py$/.exec(path)?.[1].replace(/-/g, "_");
  const classes = [...source.matchAll(/^class\s+(\w+)\(([^)]*)\)\s*:/gm)];
  classes.forEach((match, i) => {
    const body = source.slice(match.index + match[0].length, classes[i + 1]?.index ?? source.length);
    const [name, bases] = [match[1], match[2]];
    if (/\bmodels\.Model\b/.test(bases)) {
      tables.push(/\bdb_table\s*=\s*["'](\w+)["']/.exec(body)?.[1] ?? (app ? `${app}_${name.toLowerCase()}` : name.toLowerCase()));
    } else if (/\b(?:db\.Model|Base|SQLModel)\b/.test(bases)) {
      tables.push(/__tablename__\s*=\s*["'](\w+)["']/.exec(body)?.[1] ?? snake(name));
    } else if (/\b(?:Document|DynamicDocument)\b/.test(bases)) {
      tables.push(/["']collection["']\s*:\s*["'](\w+)["']/.exec(body)?.[1] ?? snake(name));
    }
  });
  return tables;
}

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
  for (const manifest of files.filter(({ path }) => PY_MANIFEST.test(path))) {
    for (const name of pythonPackages(manifest.source)) {
      const match = PY_PACKAGES.find(([pattern]) => pattern.test(name));
      if (!match) continue;
      found ??= [match[1], match[2]];
      if (match[1] === found[0]) evidence.push(`package ${name} (${manifest.path})`);
    }
  }
  for (const { path, source } of files) {
    const rules = path.endsWith(".py") ? PY_DATABASES : /\.(?:html?|[cm]?[jt]sx?|vue|svelte|astro)$/i.test(path) ? IN_CODE : [];
    const match = rules.find(([pattern]) => pattern.test(source));
    if (!match) continue;
    found ??= [match[1], match[2]];
    if (match[1] === found[0] && !evidence.includes(path)) evidence.push(path);
  }
  if (!found) return null;

  const tables: { name: string; path: string }[] = [];
  for (const { path, source } of files) {
    if (/(?:^|\/)(?:package(?:-lock)?\.json|tsconfig\.json)$/.test(path)) continue;
    if (path.endsWith(".py")) {
      for (const name of pythonTables(path, source)) if (projectish(name)) tables.push({ name, path });
      continue;
    }
    for (const pattern of TABLE_NAMES) {
      for (const match of source.matchAll(pattern)) if (projectish(match[1])) tables.push({ name: match[1], path });
    }
  }
  const table = tables.find(({ name }) => /project/i.test(name)) ?? tables[0] ?? null;
  if (table && !evidence.includes(table.path)) evidence.push(table.path);
  return { kind: found[0], name: found[1], table: table?.name ?? null, evidence: evidence.slice(0, 6) };
}
