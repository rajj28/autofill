import { lookup, resolveSrv } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Reading the database a member's website keeps its projects in, with their permission.
 * Everything here only reads: Postgres runs inside a READ ONLY transaction, MongoDB only calls find.
 */

export type DatabaseKind = "postgres" | "mongodb";
export type DatabaseField = { name: string; required: boolean };
export type DatabaseView = { table: string | null; tables: string[]; fields: DatabaseField[]; entries: { title: string; url: string | null }[] };
export type ParsedDatabase = { kind: DatabaseKind; url: string; hosts: string[]; srv: boolean; database: string | null };

const MAX_URL = 2048;
const WAIT_MS = 8_000;
const ROWS = 200;

/** Checks a pasted connection string, without connecting. */
export function parseDatabaseUrl(raw: string): ParsedDatabase | { error: string } {
  const url = raw.trim();
  if (!url) return { error: "Paste the connection string." };
  if (url.length > MAX_URL || /\s/.test(url)) return { error: "That doesn’t look like a connection string." };
  const scheme = url.match(/^([a-z+]+):\/\//i)?.[1]?.toLowerCase();
  const kind: DatabaseKind | null = scheme === "postgres" || scheme === "postgresql" ? "postgres" : scheme === "mongodb" || scheme === "mongodb+srv" ? "mongodb" : null;
  if (!kind) return { error: "Paste a connection string that starts with postgres:// or mongodb://." };
  // MongoDB allows several hosts ("a:1,b:2"), which URL() rejects, so split it by hand.
  const rest = url.slice(scheme!.length + 3);
  const authority = rest.split(/[/?#]/)[0];
  const hostPart = authority.includes("@") ? authority.slice(authority.lastIndexOf("@") + 1) : authority;
  const hosts = hostPart.split(",").map((host) => host.replace(/^\[|\](?=:|$)|:\d+$/g, "").replace(/\]$/, "").toLowerCase()).filter(Boolean);
  if (!hosts.length) return { error: "The connection string has no host." };
  const path = rest.slice(authority.length).split(/[?#]/)[0].replace(/^\//, "");
  return { kind, url, hosts, srv: scheme === "mongodb+srv", database: path ? decodeURIComponent(path) : null };
}

/** Addresses on the server's own network: a member's database is never there. */
export function isPrivateAddress(address: string) {
  const ip = address.replace(/^::ffff:/i, "");
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (isIP(ip) === 6) return /^(?:::1?|f[cd]|fe[89ab])/i.test(ip);
  return true;
}

const localName = (host: string) => host === "localhost" || /\.(?:localhost|local|internal|lan|home|corp)$/.test(host) || !host.includes(".") && !isIP(host);

/** Every address the hosts resolve to, refusing private ones; the first is used to connect. */
export async function publicAddresses(parsed: ParsedDatabase, allowPrivate = process.env.NODE_ENV === "development") {
  const hosts = parsed.srv
    ? (await resolveSrv(`_mongodb._tcp.${parsed.hosts[0]}`).catch(() => [])).map(({ name }) => name.toLowerCase())
    : parsed.hosts;
  if (!hosts.length) throw new Error("That host couldn’t be found.");
  const addresses: string[] = [];
  for (const host of hosts) {
    if (!allowPrivate && localName(host)) throw new Error("That database is on a private network. Use the address your host gives for outside connections.");
    const found = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
    if (!found.length) throw new Error(`${host} couldn’t be found.`);
    for (const { address } of found) {
      if (!allowPrivate && isPrivateAddress(address)) throw new Error("That database is on a private network. Use the address your host gives for outside connections.");
      addresses.push(address);
    }
  }
  return addresses;
}

const projectish = (name: string) => /project|portfolio|work(?!er|flow|space)/i.test(name);
const TITLE = /^(?:title|name|project_?name|projectname|heading)$/i;
const LINK = /^(?:url|link|href|github|github_?url|repo|repo_?url|repository|live|live_?url|demo|demo_?url|website|homepage)$/i;

/** Which table holds projects: the one the code names, else the one that looks like it. */
export function pickTable(tables: string[], hint: string | null) {
  const lower = hint?.toLowerCase();
  return (lower && tables.find((name) => name.toLowerCase() === lower || name.toLowerCase().endsWith(`.${lower}`))) ||
    tables.find((name) => /project/i.test(name.split(".").at(-1)!)) ||
    tables.find((name) => projectish(name.split(".").at(-1)!)) ||
    null;
}

/** Titles and links from rows, using the columns that look like them. */
export function entriesOf(rows: Record<string, unknown>[], fields: string[]) {
  const title = fields.find((field) => TITLE.test(field));
  const links = fields.filter((field) => LINK.test(field));
  if (!title) return [];
  return rows.flatMap((row) => {
    const name = row[title];
    if (typeof name !== "string" || !name.trim()) return [];
    const url = links.map((field) => row[field]).find((value): value is string => typeof value === "string" && /^https?:\/\//i.test(value));
    return [{ title: name.trim().slice(0, 200), url: url ?? null }];
  });
}

/** Connects with a time limit, reads, and always disconnects. */
export async function readDatabase(parsed: ParsedDatabase, hint: string | null): Promise<DatabaseView> {
  const [address] = await publicAddresses(parsed);
  return parsed.kind === "postgres" ? readPostgres(parsed, address, hint) : readMongo(parsed, hint);
}

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

async function readPostgres(parsed: ParsedDatabase, address: string, hint: string | null): Promise<DatabaseView> {
  const [{ Client }, { parse }] = await Promise.all([import("pg"), import("pg-connection-string")]);
  const config = parse(parsed.url);
  const host = parsed.hosts[0];
  // Connect to the address that was checked, still naming the host for TLS, so DNS can't swap it afterwards.
  const ssl = config.ssl ? { ...(typeof config.ssl === "object" ? config.ssl : {}), servername: host } : config.ssl;
  const client = new Client({
    user: config.user, password: config.password, database: config.database ?? undefined, port: config.port ? Number(config.port) : 5432,
    host: address, ssl: ssl as never, connectionTimeoutMillis: WAIT_MS, query_timeout: WAIT_MS, statement_timeout: WAIT_MS - 1000,
    application_name: "provenance-read-only",
  });
  client.on("error", () => {});
  await client.connect();
  try {
    await client.query("BEGIN READ ONLY");
    const { rows: found } = await client.query<{ schema: string; name: string }>(
      `select table_schema as schema, table_name as name from information_schema.tables
       where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema') and table_schema not like 'pg\\_%'
       order by (table_schema = 'public') desc, table_name limit 300`
    );
    const tables = found.map(({ schema, name }) => (schema === "public" ? name : `${schema}.${name}`));
    const table = pickTable(tables, hint);
    if (!table) return { table: null, tables, fields: [], entries: [] };
    const [schema, name] = table.includes(".") ? table.split(".") : ["public", table];
    const { rows: columns } = await client.query<{ name: string; nullable: string; preset: string | null }>(
      `select column_name as name, is_nullable as nullable, column_default as preset from information_schema.columns
       where table_schema = $1 and table_name = $2 order by ordinal_position`, [schema, name]
    );
    const { rows } = await client.query(`select * from ${quote(schema)}.${quote(name)} limit ${ROWS}`);
    const fields = columns.map((column) => ({ name: column.name, required: column.nullable === "NO" && column.preset === null }));
    return { table, tables, fields, entries: entriesOf(rows, fields.map(({ name }) => name)) };
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end().catch(() => {});
  }
}

async function readMongo(parsed: ParsedDatabase, hint: string | null): Promise<DatabaseView> {
  const { MongoClient } = await import("mongodb");
  const client = new MongoClient(parsed.url, {
    serverSelectionTimeoutMS: WAIT_MS, connectTimeoutMS: WAIT_MS, socketTimeoutMS: WAIT_MS, maxPoolSize: 1, appName: "provenance-read-only",
  });
  try {
    await client.connect();
    if (!parsed.database) throw new Error("Add your database’s name to the end of the connection string, after the last /.");
    const db = client.db(parsed.database);
    const tables = (await db.listCollections({}, { nameOnly: true }).toArray()).map(({ name }) => name).filter((name) => !name.startsWith("system.")).sort();
    const table = pickTable(tables, hint);
    if (!table) return { table: null, tables, fields: [], entries: [] };
    const rows = await db.collection(table).find({}, { limit: ROWS, maxTimeMS: WAIT_MS }).toArray() as Record<string, unknown>[];
    const names = [...new Set(rows.flatMap((row) => Object.keys(row)))].filter((name) => name !== "_id" && name !== "__v");
    const fields = names.map((name) => ({ name, required: rows.length > 0 && rows.every((row) => row[name] !== undefined && row[name] !== null) }));
    return { table, tables, fields, entries: entriesOf(rows, names) };
  } finally {
    await client.close().catch(() => {});
  }
}

/** A short reason a member can act on, never the connection string or a password. */
export function readableError(error: unknown, url: string) {
  const text = String((error as Error)?.message ?? error);
  const known: [RegExp, string][] = [
    [/password authentication failed|Authentication failed|bad auth/i, "The user name or password was refused."],
    [/ENOTFOUND|getaddrinfo|couldn’t be found/i, "That host couldn’t be found."],
    [/ECONNREFUSED|ETIMEDOUT|timeout|Server selection timed out|ECONNRESET/i, "The database didn’t answer. Check that it accepts outside connections (allow-listing 0.0.0.0/0, or the app’s address)."],
    [/does not exist/i, "That database doesn’t exist on the server."],
    [/SSL|TLS|certificate/i, "The secure connection failed. Try adding ?sslmode=require to the connection string."],
    [/not authorized|permission denied/i, "That user can’t read the tables. Give it read access."],
  ];
  const plain = known.find(([pattern]) => pattern.test(text))?.[1] ?? text;
  return plain.split(url).join("[connection string]").replace(/\/\/[^@\s]*@/g, "//***@").slice(0, 300);
}
