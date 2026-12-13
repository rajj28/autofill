import { z } from "zod";
import { DataStoreSchema } from "./data-store";
import { appendToJson, AppendError, locateJsonArray } from "./append";
import { appendToTsArray, isSourceModule, linkTemplates, listTsArrayNames, literalLike, locateTsArray, RawCode, type LinkTemplate } from "./ts-append";
import { inferSchema, isUsableSchema, mapItemToRow, type InferredSchema } from "./schema-infer";
import { entryFolder, entryName, parseEntry, renderEntry, type ParsedEntry } from "./folder";
import { isYaml, yamlLists } from "./yaml-list";
import type { PayloadItem, PortfolioPayload } from "../portfolio/payload";
import type { PortfolioSectionId } from "../portfolio/sections";
import { destinationFor, whyNoDestination } from "./study-destination";

export { destinationFor };

const names = new Map<string, PortfolioSectionId>([
  ["projects", "projects"], ["projectcards", "projects"], ["casestudies", "projects"], ["experience", "experience"],
  ["featuredprojects", "projects"], ["allprojects", "projects"], ["projectarchive", "projects"],
  ["roles", "experience"], ["workexperience", "experience"], ["articles", "writing"], ["posts", "writing"], ["writing", "writing"], ["talks", "writing"],
  ["publications", "publications"], ["papers", "publications"], ["achievements", "achievements"],
  ["awards", "achievements"], ["honors", "achievements"], ["certifications", "credentials"], ["certificates", "credentials"], ["certs", "credentials"], ["credentials", "credentials"],
  ["opensource", "open-source"], ["contributions", "open-source"], ["packages", "open-source"],
  ["work", "experience"], ["jobs", "experience"], ["workexperiences", "experience"], ["blogs", "writing"], ["hackathons", "achievements"],
]);

/** The section a list holds, from its name: `PROJECTS`, `DATA.projects`, `achievementSection.achievementsCards`. */
export function sectionForBinding(name: string) {
  for (const part of name.split(".").reverse()) {
    const key = part.toLowerCase().replace(/[^a-z0-9]/g, "");
    const section = names.get(key) ?? names.get(key.replace(/(?:section|cards?|list|data|items|info)$/, ""));
    if (section) return section;
  }
  return undefined;
}

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Matches a read of `DATA.projects`, also written `DATA?.projects`. */
const readOf = (binding: string) => binding.split(".").map(escapeRe).join("\\s*\\??\\.\\s*");

const FrontmatterValue = z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.string())]);
type FrontmatterValue = z.infer<typeof FrontmatterValue>;

export const PortfolioStudySchema = z.object({
  revision: z.string(),
  formatVersion: z.number().optional(),
  scannedAt: z.string(),
  framework: z.string(),
  fileCount: z.number(),
  scannedFiles: z.number(),
  partial: z.boolean(),
  routes: z.array(z.string()),
  databaseFiles: z.array(z.string()),
  /** A database or content service the site reads its projects from, instead of its files. */
  dataStore: DataStoreSchema.nullable().optional(),
  inventory: z.array(z.object({ label: z.string(), path: z.string(), entries: z.array(z.string()), links: z.array(z.string()).optional() })).optional(),
  backends: z.array(z.object({ name: z.string(), paths: z.array(z.string()), sections: z.array(z.string()) })).optional(),
  immersive: z.boolean().optional(),
  destinations: z.array(z.object({
    path: z.string(),
    binding: z.string().nullable(),
    section: z.string(),
    fields: z.array(z.string()),
    appendable: z.boolean(),
    capacity: z.number().int().nonnegative().optional(),
    layoutUncertain: z.boolean().optional(),
    entries: z.array(z.object({ title: z.string(), url: z.string().nullable() })),
    /** Fields a new entry may leave out, because the site's own code treats them as optional. */
    optional: z.array(z.string()).optional(),
    /** Found by the scout agent, not by the study's own patterns. */
    scouted: z.boolean().optional(),
    /** The scout read it and named it as the place for its section. Only these places are written to; pattern finds are leads. */
    confirmed: z.boolean().optional(),
    /** A script in the site that rewrites this list, so additions would be lost. */
    generatedBy: z.string().optional(),
    /** One file per entry, such as `content/projects/*.md`. */
    folder: z.object({
      nested: z.boolean(),
      extension: z.string(),
      names: z.array(z.string()),
      keys: z.array(z.string()),
      fieldMap: z.record(z.string(), z.string()),
      samples: z.array(z.record(z.string(), FrontmatterValue)),
      fixed: z.record(z.string(), FrontmatterValue),
      body: z.boolean(),
      style: z.object({ quotes: z.record(z.string(), z.enum(["'", '"', ""])), listIndent: z.string().nullable() }),
    }).optional(),
  })),
  /** Sections written straight into a page as markup rather than kept in a list. */
  handWritten: z.array(z.object({ section: z.string(), path: z.string(), scouted: z.boolean().optional(), confirmed: z.boolean().optional() })).optional(),
  /** What the scout concluded for each section it was asked about, at this revision. Absent: not asked yet. */
  scouts: z.record(z.string(), z.object({
    found: z.boolean(), note: z.string(), version: z.number().int().optional(),
    /** The place it named, so a later revision can re-check it with code instead of asking again. */
    place: z.object({ kind: z.enum(["list", "cards", "folder"]), file: z.string(), list: z.string(), renderedBy: z.string(), examples: z.array(z.string()) }).optional(),
  })).optional(),
});

export type PortfolioStudy = z.infer<typeof PortfolioStudySchema>;
type Destination = PortfolioStudy["destinations"][number];
type SiteFile = { path: string; source: string };

const optionalCaseStudyFields = new Set(["why", "where", "how", "results", "diagram"]);

function numberedCaseStudies(source: string, binding: string | null, fields: string[]) {
  return binding === "PROJECTS" &&
    ["n", "name", "year", "role", "note", "url", "summary", "stack", "diagram"].every((field) => fields.includes(field)) &&
    /p\.diagram\s*&&/.test(source) &&
    ["where", "how", "results", "stack"].every((key) => source.includes(`p.${key}?.length`));
}

/** The empty value other entries already use for a field, or the setting they share. Null when there is none. */
function defaultFor(key: string, records: Record<string, unknown>[]): { value: unknown } | null {
  const values = records.map((record) => record[key]);
  const empty = values.find((value) => value === "" || value === null || (Array.isArray(value) && value.length === 0));
  if (empty !== undefined) return { value: empty };
  if (values.length && values.every((value) => typeof value === "boolean")) {
    if (values.every((value) => value === values[0])) return { value: values[0] };
    // Adding something means showing it.
    if (/^(?:show|display|visible|is_?visible|published|enabled)/i.test(key)) return { value: true };
    if (/(?:hidden|hide|draft|archived|disabled|private)/i.test(key)) return { value: false };
  }
  return null;
}

/** Whether the site's code checks for a field before using it, or declares it optional. */
function guardedIn(related: string, key: string) {
  const k = escapeRe(key);
  return new RegExp(
    `(?:\\b${k}\\?\\s*:|\\.${k}\\s*(?:&&|\\?\\.|\\?\\?|\\?(?![?.:]))|(?<![\\w$.])${k}\\s*(?:&&|\\?\\.|\\?\\?|\\?\\s*[(<]))`
  ).test(related);
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

/** A copy of an existing link to the same website (icon and label kept), or of a plain one with a fitting label. */
function linkFor(templates: LinkTemplate[], url: string | null | undefined) {
  if (!url || !templates.length) return null;
  const host = hostOf(url);
  const same = templates.find((template) => hostOf(template.url) === host);
  const pick = same ?? templates.find((template) => !template.opaque && template.labels.length === 1);
  if (!pick) return null;
  const edits = [{ range: pick.urlRange, value: url }];
  if (!same) edits.push({ range: pick.labels[0].range, value: host === "github.com" ? "GitHub" : host });
  let text = pick.text;
  for (const { range, value } of edits.sort((a, b) => b.range[0] - a.range[0])) {
    text = text.slice(0, range[0]) + literalLike(text.slice(range[0], range[1]), value) + text.slice(range[1]);
  }
  return new RawCode(text);
}

function inspectArray(file: SiteFile, binding: string | null, section: PortfolioSectionId, isOptional: (key: string) => boolean) {
  const located = binding ? locateTsArray(file.source, file.path, binding) : null;
  const rows = located ? located.elements.map(({ value }) => value) : locateJsonArray(file.source).rows;
  if (rows.some((row) => !row || typeof row !== "object" || Array.isArray(row))) return null;
  const schema = inferSchema(rows);
  if (!isUsableSchema(schema)) return null;
  const records = rows as Record<string, unknown>[];
  const fields = [...new Set([...schema.keys, ...(located?.elements.flatMap(({ opaqueKeys }) => opaqueKeys) ?? [])])];
  const numbered = numberedCaseStudies(file.source, binding, fields);
  const handled = new Set(Object.values(schema.fieldMap));
  if (records.every((row) => typeof row.id === "string")) handled.add("id");
  if (numbered) {
    for (const key of ["n", "note", "tagline", ...optionalCaseStudyFields]) handled.add(key);
    if (file.source.includes("p.live &&")) handled.add("live");
    if (file.source.includes("p.extra?.map")) handled.add("extra");
  }
  const everywhere = (key: string) => located
    ? located.elements.every(({ value, opaqueKeys }) => Object.hasOwn(value, key) || opaqueKeys.includes(key))
    : records.every((row) => Object.hasOwn(row, key));
  const optional = fields.filter((key) => !handled.has(key) && (!everywhere(key) || isOptional(key)));
  const appendable = fields.every((key) => handled.has(key) || optional.includes(key) || defaultFor(key, records) !== null ||
    Boolean(binding && linkTemplates(file.source, file.path, binding, key).length));
  const titleKey = schema.fieldMap.title!;
  const linkKey = schema.fieldMap.url;
  const entries = records.slice(0, 500).flatMap((row) => {
    const title = row[titleKey];
    const url = linkKey ? row[linkKey] : null;
    return typeof title === "string" ? [{ title: title.slice(0, 240), url: typeof url === "string" ? url.slice(0, 1000) : null }] : [];
  });
  return { destination: { path: file.path, binding, section, fields, appendable, entries, optional }, records, schema, numbered };
}

function layoutCapacity(binding: string | null, modules: SiteFile[]): Pick<Destination, "capacity" | "layoutUncertain"> {
  if (!binding || binding === "default") return {};
  const escaped = readOf(binding);
  const indexed = new RegExp("(?<![\\w$])" + escaped + "\\s*\\.\\s*slice\\(\\s*0\\s*,\\s*([^\\n)]*)", "g");
  const repeats = new RegExp("(?<![\\w$])" + escaped + "\\s*\\.\\s*(?:map|flatMap|forEach)\\s*\\(");
  if (modules.some(({ source }) => repeats.test(source))) return {};

  const limits = modules.flatMap(({ source }) => [...source.matchAll(indexed)].map((match) => {
    const limit = match[1].trim();
    if (/^\d+$/.test(limit)) return Number(limit);
    if (!/^[A-Za-z_$][\w$]*$/.test(limit)) return undefined;
    const name = limit.replace(/[$]/g, "\\$");
    const values = modules.flatMap((module) => [...module.source.matchAll(new RegExp("\\bconst\\s+" + name + "\\s*=\\s*(\\d+)\\s*(?=[;\\r\\n]|$)", "g"))]);
    return values.length === 1 ? Number(values[0][1]) : undefined;
  }));
  if (!limits.length) return {};
  return limits.every((limit): limit is number => Number.isSafeInteger(limit))
    ? { capacity: Math.max(...limits) }
    : { layoutUncertain: true };
}

/** Files that read a list: by its name, or by importing the data file it lives in. */
function usersOf(file: SiteFile, binding: string | null, modules: SiteFile[]) {
  const filename = file.path.split("/").at(-1) ?? "";
  const stem = filename.replace(/\.[^.]+$/, "");
  if (!binding || binding === "default") {
    return modules.filter(({ path, source }) => path !== file.path && (source.includes(filename) || (binding === "default" && source.includes(stem))));
  }
  const parts = binding.split(".");
  if (parts[0] === "default") {
    const read = new RegExp(`\\.\\s*${readOf(parts.slice(1).join("."))}(?![\\w$])`);
    return modules.filter(({ path, source }) => path !== file.path && source.includes(stem) && read.test(source));
  }
  const read = new RegExp(`(?<![\\w$.])${readOf(binding)}(?![\\w$])`);
  // `const { projects } = DATA`
  const destructured = parts.length > 1
    ? new RegExp(`\\{[^}]*\\b${escapeRe(parts.at(-1)!)}\\b[^}]*\\}\\s*=\\s*${readOf(parts.slice(0, -1).join("."))}(?![\\w$])`)
    : null;
  const reads = (text: string) => read.test(text) || Boolean(destructured?.test(text));
  return modules.filter(({ path, source }) => {
    if (path !== file.path) return reads(source) && source.includes(stem);
    // A literal name alone is insufficient: the declaration itself doesn't count.
    return parts.length > 1 ? reads(source) : reads(source.replace(new RegExp(`\\b${escapeRe(binding)}\\b`), ""));
  });
}

/** The given files and the local files they import, which is where a list's cards are usually drawn. */
function withImports(users: SiteFile[], modules: SiteFile[]) {
  const found = new Set(users);
  for (const { source } of users) {
    for (const [, spec] of source.matchAll(/(?:from|import\()\s*["']([.@~][^"']*)["']/g)) {
      const tail = spec.split("/").filter((part) => part && part !== "." && part !== "..").at(-1)?.replace(/\.[cm]?[jt]sx?$/, "");
      if (!tail) continue;
      const pattern = new RegExp(`(?:^|/)${escapeRe(tail)}(?:/index)?\\.[cm]?[jt]sx?$`);
      for (const file of modules) if (pattern.test(file.path)) found.add(file);
    }
  }
  return [...found].map(({ source }) => source);
}

/** A script that writes this data file, such as one that refreshes it from GitHub. */
function generatorOf(file: SiteFile, modules: SiteFile[]) {
  const tail = file.path.split("/").slice(-2).join("/");
  return modules.find(({ path, source }) =>
    path !== file.path && /\bwrite(?:File|FileSync|Json|JSON|JsonSync)\s*\(/.test(source) && source.includes(tail))?.path.split("/").at(-1);
}

/** Folders with one Markdown file per entry, such as `content/projects/*.md`. */
function inspectFolders(files: SiteFile[], modules: SiteFile[], trusted?: string): Destination[] {
  const groups = new Map<string, { nested: boolean; mixed: boolean; entries: { name: string; path: string; parsed: ParsedEntry | null }[] }>();
  for (const file of files) {
    const at = /\.mdx?$/i.test(file.path) ? entryFolder(file.path) : null;
    if (!at) continue;
    const group = groups.get(at.folder) ?? { nested: at.nested, mixed: false, entries: [] };
    if (group.nested !== at.nested) group.mixed = true;
    group.entries.push({ name: at.name, path: file.path, parsed: parseEntry(file.source) });
    groups.set(at.folder, group);
  }
  const destinations: Destination[] = [];
  for (const [folder, group] of groups) {
    const base = folder.split("/").at(-1)!;
    if (trusted !== undefined && folder !== trusted) continue;
    const section = folder === trusted ? "projects" : sectionForBinding(base);
    if (!section) continue;
    const tail = folder.split("/").slice(-2).join("/");
    const users = modules.filter(({ source }) =>
      source.includes(tail) || new RegExp(`getCollection\\(\\s*["']${escapeRe(base)}["']`).test(source));
    if (!users.length && folder !== trusted) continue;
    const parsed = group.entries.map(({ parsed }) => parsed);
    const records = parsed.every(Boolean) && !group.mixed ? parsed.map((entry) => entry!.data) : [];
    const schema = inferSchema(records);
    const refused = { path: folder, binding: null, section, fields: schema?.keys ?? [], appendable: false, entries: [] };
    if (!records.length || !isUsableSchema(schema)) {
      destinations.push(refused);
      continue;
    }
    const titleKey = schema.fieldMap.title!;
    const urlKey = schema.fieldMap.url;
    const entries = records.map((record) => ({
      title: String(record[titleKey] ?? ""),
      url: urlKey && typeof record[urlKey] === "string" && record[urlKey] ? record[urlKey] as string : null,
    }));
    // A folder of full articles isn't a list: a new file would be an empty post.
    const short = parsed.every((entry) => entry!.body.length <= 1200 && !/^#{1,6}\s/m.test(entry!.body));
    const related = withImports(users, modules).join("\n");
    const mapped = new Set(Object.values(schema.fieldMap));
    const fixed: Record<string, FrontmatterValue> = {};
    const optional: string[] = [];
    let appendable = short;
    for (const key of schema.keys) {
      const fallback = defaultFor(key, records);
      if (!mapped.has(key) && !records.every((record) => Object.hasOwn(record, key))) optional.push(key);
      else if (fallback) fixed[key] = fallback.value as FrontmatterValue;
      else if (guardedIn(related, key)) optional.push(key);
      else if (!mapped.has(key)) appendable = false;
    }
    const quotes: Record<string, "'" | '"' | ""> = {};
    for (const entry of parsed) for (const [key, quote] of Object.entries(entry!.style.quotes)) quotes[key] ??= quote;
    const extensions = group.entries.map(({ path }) => /\.mdx?$/i.exec(path)![0]);
    destinations.push({
      ...refused,
      appendable,
      entries,
      optional,
      folder: {
        nested: group.nested,
        extension: extensions.filter((ext) => ext === extensions[0]).length * 2 >= extensions.length ? extensions[0] : ".md",
        names: group.entries.map(({ name }) => name),
        keys: schema.keys,
        fieldMap: schema.fieldMap as Record<string, string>,
        samples: records.slice(0, 8) as Record<string, FrontmatterValue>[],
        fixed,
        body: parsed.some((entry) => entry!.body),
        style: { quotes, listIndent: parsed.find((entry) => entry!.style.listIndent !== null)?.style.listIndent ?? null },
      },
    });
  }
  return destinations;
}

/**
 * A list of entries in a YAML data or config file (Jekyll, Hugo). Only the agents write here, as text the
 * YAML check reads back, so it is never `appendable` by the code appender.
 */
function inspectYaml(file: SiteFile, key: string, section: PortfolioSectionId): Destination | null {
  const list = yamlLists(file.source).find((found) => found.key === key);
  if (!list?.items.length || list.items.some((item) => item === null)) return null;
  const records = list.items as Record<string, unknown>[];
  const schema = inferSchema(records);
  if (!isUsableSchema(schema)) return null;
  const titleKey = schema.fieldMap.title!;
  const linkKey = schema.fieldMap.url;
  const entries = records.slice(0, 500).flatMap((row) => {
    const title = row[titleKey];
    const url = linkKey ? row[linkKey] : null;
    return typeof title === "string" ? [{ title: title.slice(0, 240), url: typeof url === "string" ? url.slice(0, 1000) : null }] : [];
  });
  const optional = schema.keys.filter((name) => !records.every((row) => Object.hasOwn(row, name)));
  return { path: file.path, binding: key, section, fields: schema.keys, appendable: false, entries, optional };
}

/** A page template that reads this YAML list: Jekyll's `site.data.projects` or `site.projects`, Hugo's `.Site.Data.projects` or `.Site.Params.…`. */
function yamlReaders(file: SiteFile, key: string, templates: SiteFile[]) {
  const data = /(?:^|\/)_?data\/(.+)\.ya?ml$/i.exec(file.path)?.[1].replace(/\//g, ".");
  const config = /(?:^|\/)(?:_config|config|hugo)\.ya?ml$/i.test(file.path);
  const path = key.replace(/^params\./i, "");
  const reads = data
    ? new RegExp(`\\b(?:site\\.data|\\.?Site\\.Data|hugo\\.Data)\\.${escapeRe(data)}\\b|site\\.data\\[["']${escapeRe(data)}["']\\]`, "i")
    : config && key
      ? new RegExp(`\\bsite\\.${escapeRe(key)}\\b|\\bParams\\.${escapeRe(path)}\\b`, "i")
      : null;
  return reads ? templates.filter(({ source }) => reads.test(source)) : [];
}

export function inspectDestinations(files: SiteFile[]): Destination[] {
  const moduleText = files.filter(({ path }) => isSourceModule(path));
  const destinations: Destination[] = inspectFolders(files, moduleText);
  const templates = files.filter(({ path }) => /\.(?:html|liquid)$/i.test(path));
  for (const file of files) {
    if (/\.mdx?$/i.test(file.path)) continue;
    if (isYaml(file.path)) {
      const stem = file.path.split("/").at(-1)!.replace(/\.[^.]+$/, "");
      for (const { key } of yamlLists(file.source)) {
        const section = sectionForBinding(key || stem);
        if (!section || !yamlReaders(file, key, templates).length) continue;
        const found = inspectYaml(file, key, section);
        if (found) destinations.push(found);
      }
      continue;
    }
    const bindings = isSourceModule(file.path) ? listTsArrayNames(file.source, file.path) : [null];
    for (const binding of bindings) {
      const filename = file.path.split("/").at(-1) ?? "";
      const section = sectionForBinding(binding === "default" || binding === null ? filename.replace(/\.[^.]+$/, "") : binding);
      if (!section) continue;
      // Only lists that some page reads count.
      const users = usersOf(file, binding, moduleText);
      if (!users.length) continue;
      const related = [file.source, ...withImports(users, moduleText)].join("\n");
      try {
        const result = inspectArray(file, binding, section, (key) => guardedIn(related, key));
        if (!result) continue;
        const generatedBy = generatorOf(file, moduleText);
        destinations.push({ ...result.destination, ...layoutCapacity(binding, moduleText), ...(generatedBy ? { generatedBy } : {}) });
      } catch (error) {
        if (!(error instanceof AppendError)) throw error;
      }
    }
  }
  return destinations;
}

/**
 * Reads a place the scout agent named for a section, with the same care as the ones found here:
 * a list must be a list this file declares, a folder must hold entries whose front matter parses.
 */
export function inspectScouted(place: { kind: "list"; file: SiteFile; binding: string; related: SiteFile[] } | { kind: "folder"; folder: string; entries: SiteFile[] }, section = "projects"): Destination | null {
  if (place.kind === "folder") {
    const [found] = inspectFolders(place.entries, [], place.folder);
    return found?.folder ? { ...found, section, scouted: true } : null;
  }
  const { file, binding, related } = place;
  if (isYaml(file.path)) {
    // A file that is one list may be named by its section ("projects") rather than by a key.
    const keys = yamlLists(file.source).map(({ key }) => key);
    const key = keys.includes(binding) ? binding : keys.length === 1 && keys[0] === "" ? "" : null;
    const found = key === null ? null : inspectYaml(file, key, section as PortfolioSectionId);
    return found ? { ...found, scouted: true } : null;
  }
  if (!isSourceModule(file.path) || !listTsArrayNames(file.source, file.path).includes(binding)) return null;
  const text = [file.source, ...related.map(({ source }) => source)].join("\n");
  try {
    const result = inspectArray(file, binding, section as PortfolioSectionId, (key) => guardedIn(text, key));
    return result ? { ...result.destination, scouted: true } : null;
  } catch (error) {
    if (error instanceof AppendError) return null;
    throw error;
  }
}

/** Pages that write a section's cards out by hand, like several `<ProjectCard title="…" />` in Projects.js. */
export function inspectHandWritten(files: SiteFile[]) {
  const found: { section: string; path: string }[] = [];
  for (const { path, source } of files) {
    if (!isSourceModule(path)) continue;
    const section = sectionForBinding(path.split("/").at(-1)!.replace(/\.[^.]+$/, ""));
    if (!section) continue;
    const counts = new Map<string, number>();
    for (const [, tag] of source.matchAll(/<([A-Z][\w.]*)\b[^>]*?\btitle=["{]/g)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    if ([...counts.values()].some((count) => count >= 2)) found.push({ section, path });
  }
  return found;
}

function canonicalUrl(url: string | null | undefined) {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    return `${parsed.hostname.toLowerCase()}${parsed.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return url.trim().toLowerCase().replace(/\/+$/, "");
  }
}

/**
 * The study as the writers see it: only places the scout confirmed. Pattern finds it didn't name stay in the study
 * (their entries still count as on the site) but are never written to.
 */
export function confirmedPlaces(study: PortfolioStudy): PortfolioStudy {
  return {
    ...study,
    destinations: study.destinations.filter((d) => d.confirmed),
    handWritten: study.handWritten?.filter((h) => h.confirmed),
  };
}

/** Whether the confirmed study has somewhere a writer may put an entry of this section. */
export function hasPlaceFor(study: PortfolioStudy, section: string) {
  return study.destinations.some((d) => d.confirmed && d.section === section && !d.generatedBy && (d.binding !== null || Boolean(d.folder))) ||
    Boolean(study.handWritten?.some((h) => h.confirmed && h.section === section));
}

export function alreadyOnSite(study: PortfolioStudy, title: string, url: string | null | undefined) {
  const normalized = title.trim().toLowerCase().replace(/\s+/g, " ");
  const link = canonicalUrl(url);
  return Boolean(link && study.inventory?.some(({ links }) => links?.some((url) => canonicalUrl(url) === link))) ||
    study.destinations.some(({ entries }) => entries.some((entry) =>
    (link !== "" && canonicalUrl(entry.url) === link) ||
    (normalized !== "" && entry.title.trim().toLowerCase().replace(/\s+/g, " ") === normalized)
  ));
}

function appendStudiedRow(file: SiteFile, destination: Destination, item: PayloadItem) {
  const optional = new Set(destination.optional ?? []);
  const current = inspectArray(file, destination.binding, destination.section as PortfolioSectionId, (key) => optional.has(key));
  if (!current?.destination.appendable) throw new AppendError(`The shape of ${file.path} no longer supports automatic delivery.`);
  const { row } = mapItemToRow(item, current.schema, current.records);
  if (current.records.every(({ id }) => typeof id === "string")) row.id = item.id;
  const summaryOptional = current.numbered && /p\.summary\s*&&/.test(file.source);
  if (current.numbered) {
    const numbers = current.records.map(({ n }) => n);
    if (!numbers.every((n) => typeof n === "string" && /^\d{1,7}$/.test(n))) {
      throw new AppendError("Existing project numbers have an unsupported format.");
    }
    row.n = String(Math.max(...numbers.map(Number)) + 1).padStart(2, "0");
    row.note = item.summary || item.description;
    row.summary = item.description || item.summary;
    row.role = item.role || item.skills.join(" · ");
    // The page shows the note above the summary, so the same words would appear twice.
    if (row.summary === row.note && summaryOptional) delete row.summary;
  }
  for (const key of current.destination.fields) {
    if (current.numbered && (optionalCaseStudyFields.has(key) || key === "tagline" || key === "stack")) continue;
    if (key === "summary" && summaryOptional) continue;
    if (!Object.hasOwn(row, key) && !(current.numbered && ["live", "extra"].includes(key))) {
      const link = destination.binding ? linkFor(linkTemplates(file.source, file.path, destination.binding, key), item.url) : null;
      const fallback = defaultFor(key, current.records);
      if (link) row[key] = [link];
      else if (fallback) row[key] = fallback.value;
      else if (!current.destination.optional?.includes(key)) throw new AppendError(`It needs a ${key}, which I don’t have.`);
    }
    if (!Object.hasOwn(row, key)) continue;
    const values = current.records.map((record) => record[key]);
    if (!values.every((value) => value !== undefined && value !== null)) continue;
    const sample = values[0];
    if (typeof row[key] !== typeof sample || Array.isArray(row[key]) !== Array.isArray(sample)) {
      throw new AppendError(`The addition needs a compatible ${key} value for ${file.path}.`);
    }
  }
  // Same order as the entries around it.
  const ordered = Object.fromEntries([
    ...current.destination.fields.filter((key) => Object.hasOwn(row, key)).map((key) => [key, row[key]]),
    ...Object.entries(row).filter(([key]) => !current.destination.fields.includes(key)),
  ]);
  return destination.binding
    ? appendToTsArray(file.source, file.path, [ordered], destination.binding)
    : appendToJson(file.source, [ordered]);
}

/** A new file for a folder of entries, in the same shape as the files already there. */
function newFolderEntry(destination: Destination, item: PayloadItem) {
  const folder = destination.folder!;
  const schema: InferredSchema = { keys: folder.keys, fieldMap: folder.fieldMap, unmapped: [], sampleSize: folder.samples.length };
  const { row } = mapItemToRow(item, schema, folder.samples);
  for (const key of folder.keys) {
    if (Object.hasOwn(row, key)) continue;
    if (Object.hasOwn(folder.fixed, key)) row[key] = folder.fixed[key];
    else if (!destination.optional?.includes(key)) throw new AppendError(`It needs a ${key}, which I don’t have.`);
  }
  const data = Object.fromEntries(folder.keys.filter((key) => Object.hasOwn(row, key)).map((key) => [key, row[key]]));
  const name = entryName(item.title, folder.names);
  const path = folder.nested ? `${destination.path}/${name}/index${folder.extension}` : `${destination.path}/${name}${folder.extension}`;
  return { name, path, text: renderEntry(data, folder.body ? item.description || item.summary || "" : "", folder.style) };
}

/** Null when the change was more than one clean insertion. */
function insertedText(before: string, after: string) {
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  return start + end === before.length ? after.slice(start, after.length - end) : null;
}

export function planStudiedChanges(study: PortfolioStudy, files: SiteFile[], payload: PortfolioPayload) {
  const planned = structuredClone(study);
  const original = new Map(files.map(({ path, source }) => [path, source]));
  const changes = new Map<string, string>();
  const skipped: string[] = [];
  const addedItems: string[] = [];
  const additions: { id: string; title: string; path: string; binding: string | null; text: string | null }[] = [];
  for (const section of payload.sections) {
    for (const item of section.items) {
      if (alreadyOnSite(planned, item.title, item.url)) continue;
      const destination = destinationFor(planned, section.id);
      if (!destination) {
        skipped.push(`${item.title}: ${whyNoDestination(planned, section.id)}`);
        continue;
      }
      if (destination.folder) {
        try {
          const entry = newFolderEntry(destination, item);
          destination.folder.names.push(entry.name);
          changes.set(entry.path, entry.text);
          addedItems.push(item.title);
          additions.push({ id: item.id, title: item.title, path: entry.path, binding: null, text: entry.text });
          destination.entries.push({ title: item.title, url: item.url });
        } catch (error) {
          if (!(error instanceof AppendError)) throw error;
          skipped.push(`${item.title}: ${error.message}`);
        }
        continue;
      }
      const source = changes.get(destination.path) ?? original.get(destination.path);
      if (source === undefined) throw new AppendError(`Could not read ${destination.path}.`);
      try {
        const updated = appendStudiedRow({ path: destination.path, source }, destination, item);
        changes.set(destination.path, updated);
        addedItems.push(item.title);
        additions.push({ id: item.id, title: item.title, path: destination.path, binding: destination.binding, text: insertedText(source, updated) });
        destination.entries.push({ title: item.title, url: item.url });
      } catch (error) {
        if (!(error instanceof AppendError)) throw error;
        skipped.push(`${item.title}: ${error.message}`);
      }
    }
  }
  return { changes, addedItems, additions, skipped };
}
