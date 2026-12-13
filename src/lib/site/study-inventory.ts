import { AppendError, locateJsonArray } from "./append";
import { sectionForBinding, type PortfolioStudy } from "./study";
import { isSourceModule, readArrayInventory } from "./ts-append";

type File = { path: string; source: string };
const dataRoutes = [
  ["projects", /projects?|case.?studies/i],
  ["experience", /experience|employment|roles/i],
  ["writing", /posts?|articles?|writing|talks/i],
  ["achievements", /achievements?|awards?|honors/i],
  ["credentials", /certifications?|credentials?|certificates?|certs/i],
  ["publications", /publications?|papers/i],
  ["open-source", /contributions?|packages|open.?source/i],
] as const;

const stores = [
  { name: "MongoDB", dependency: /^(?:mongodb|mongoose|@prisma\/adapter-mongodb)$/, signal: /\b(?:MongoClient|MONGODB_URI|MONGO_URL)\b|provider\s*=\s*["']mongodb["']/ },
  { name: "Supabase", dependency: /^@supabase\//, signal: /\bSUPABASE_URL\b|from ["']@supabase\// },
  { name: "Firebase", dependency: /^(?:firebase(?:-admin)?|@firebase\/)/, signal: /\b(?:getFirestore|FIREBASE_PROJECT_ID)\b/ },
  { name: "SQL database", dependency: /^(?:pg|postgres|mysql2|better-sqlite3|@prisma\/client|drizzle-orm|kysely|sequelize)$/, signal: /\b(?:PrismaClient|DATABASE_URL)\b|provider\s*=\s*["'](?:postgresql|mysql|sqlite)["']/ },
  { name: "Content API", dependency: /^(?:@sanity\/client|contentful|@prismicio\/client|@strapi\/client)$/, signal: /from ["'](?:@sanity\/client|contentful|@prismicio\/client|@strapi\/client)["']/ },
];

function relatedSections(source: string) {
  return dataRoutes.flatMap(([section, pattern]) => pattern.test(source) ? [section] : []);
}

export function inspectSiteInventory(files: File[], paths: string[], dependencies: string[]) {
  const inventory: NonNullable<PortfolioStudy["inventory"]> = [];
  for (const { path, source } of files) {
    const bindings = isSourceModule(path) ? readArrayInventory(source, path) : /\.json$/i.test(path) ? [{ name: "default", rows: null }] : [];
    for (const { name, rows: literalRows } of bindings) {
      const label = name !== "default" ? name.split(".").at(-1)! : path.split("/").at(-1)!.replace(/\.[^.]+$/, "");
      if (!sectionForBinding(label) && !/(?:work|skill|tool|stack|education|contact|testimonial|portfolio|service|chapter|featured)/i.test(label)) continue;
      try {
        const rows = literalRows ?? locateJsonArray(source).rows;
        const entries = rows.flatMap((row) => {
          if (typeof row === "string") return [row.slice(0, 160)];
          if (!row || typeof row !== "object") return [];
          const data = row as Record<string, unknown>;
          const title = [data.title, data.name, data.company, data.co, data.label, data.issuer, data.school].find((value) => typeof value === "string");
          return typeof title === "string" ? [title.slice(0, 160)] : [];
        }).slice(0, 50);
        const links = rows.flatMap((row) => {
          if (!row || typeof row !== "object") return [];
          const data = row as Record<string, unknown>;
          return [data.url, data.github, data.link, data.href].filter((value): value is string =>
            typeof value === "string" && /^https?:\/\//i.test(value) && value.length <= 1000);
        }).slice(0, 100);
        if (entries.length) inventory.push({ label, path, entries, links });
      } catch (error) {
        if (!(error instanceof AppendError)) throw error;
      }
    }
    const headings = [...source.matchAll(/<h[1-4]\b[^>]*>([^<>{}\r\n]{2,120})<\/h[1-4]>/gi)]
      .map((match) => match[1].trim()).filter(Boolean);
    if (headings.length) inventory.push({ label: "Page headings", path, entries: [...new Set(headings)] });
  }

  const backends: NonNullable<PortfolioStudy["backends"]> = stores.flatMap(({ name, dependency, signal }) => {
    const detected = files.filter(({ path, source }) => !path.endsWith("package.json") && signal.test(source));
    if (!dependencies.some((key) => dependency.test(key)) && !detected.length) return [];
    const sections = [...new Set(detected.flatMap(({ path, source }) => {
      const queries = [...source.matchAll(/\.(?:from|collection|model)\(\s*["']([\w-]+)["']|\b(?:prisma|db)\.([a-z]\w*)\.(?:find(?:Many|Unique|First)|select|create)/gi)];
      return relatedSections([path, ...queries.map((match) => match[1] ?? match[2])].join(" "));
    }))];
    return [{ name, paths: detected.map(({ path }) => path).slice(0, 30), sections }];
  });
  const apiRoutes = paths.filter((path) => /(?:^|\/)(?:app\/api|pages\/api|api|server|backend)\//i.test(path));
  const apiCalls = files.flatMap(({ path, source }) => [...source.matchAll(/\bfetch\(\s*["'\x60](?:https?:\/\/[^/"'\x60]+)?\/(?:api\/|v[1-9]\/)?([\w/-]+)["'\x60]/gi)]
    .flatMap((match) => relatedSections(match[1]).length ? [{ path, endpoint: match[1] }] : []));
  if (apiRoutes.length || apiCalls.length) {
    backends.push({
      name: "Backend API", paths: [...new Set([...apiRoutes, ...apiCalls.map(({ path }) => path)])].slice(0, 30),
      sections: [...new Set(relatedSections([...apiRoutes, ...apiCalls.map(({ endpoint }) => endpoint)].join(" ")))],
    });
  }
  const mongo = backends.find(({ name }) => name === "MongoDB");
  if (mongo) {
    const sql = backends.findIndex(({ name, paths }) => name === "SQL database" && paths.every((path) => mongo.paths.includes(path)));
    if (sql >= 0) backends.splice(sql, 1);
  }
  return {
    inventory: inventory.slice(0, 60),
    backends,
    immersive: dependencies.some((key) => /^(?:three|@react-three\/|babylonjs|@babylonjs\/|aframe)/.test(key)),
  };
}
