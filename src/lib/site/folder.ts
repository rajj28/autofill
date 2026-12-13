import { AppendError } from "./append";

/**
 * Sites built on Gatsby, Astro, Hugo or Eleventy often keep one Markdown file
 * per project, so "adding a row" means adding one new file in the same shape.
 * Only a small, safe part of YAML front matter is read; anything else makes the
 * folder off-limits rather than risk writing something the site can't parse.
 */

export type FrontmatterStyle = {
  /** The quotes each key used, or "" when its value was bare. */
  quotes: Record<string, "'" | '"' | "">;
  /** Lists written one item per line, and with what indent; null when written inline. */
  listIndent: string | null;
  /** Keys whose value is YAML this reader doesn't take apart (lists of objects, nested maps, block text), kept as their raw text. */
  complex?: string[];
};

export type ParsedEntry = { data: Record<string, unknown>; body: string; style: FrontmatterStyle };

const KEY = /^([A-Za-z_][\w-]*):(?:\s+(.*))?$/;

function scalar(raw: string): { value: unknown; quote: "'" | '"' | "" } | null {
  const text = raw.trim();
  if (text.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/.test(text)) return null;
    return { value: text.slice(1, -1).replace(/''/g, "'"), quote: "'" };
  }
  if (text.startsWith('"')) {
    try {
      const value = JSON.parse(text);
      return typeof value === "string" ? { value, quote: '"' } : null;
    } catch {
      return null;
    }
  }
  if (/^(?:[|>&*!%@`{]|-\s)/.test(text) || / #/.test(text) || /:\s/.test(text)) return null;
  if (text === "true" || text === "false") return { value: text === "true", quote: "" };
  if (/^-?\d+(?:\.\d+)?$/.test(text) && !/^0\d/.test(text)) return { value: Number(text), quote: "" };
  if (text === "" || text === "~" || text === "null") return { value: null, quote: "" };
  return { value: text, quote: "" };
}

/** Front matter and body, or null when the front matter uses YAML this reader doesn't handle. */
export function parseEntry(source: string): ParsedEntry | null {
  const text = source.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/.exec(text);
  if (!match) return null;
  const data: Record<string, unknown> = {};
  const style: FrontmatterStyle = { quotes: {}, listIndent: null };
  const lines = match[1].split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const key = KEY.exec(line);
    if (!key || Object.hasOwn(data, key[1])) return null;
    const raw = key[2]?.trim() ?? "";
    if (raw.startsWith("[")) {
      if (!raw.endsWith("]")) return null;
      const inner = raw.slice(1, -1).trim();
      const items = inner ? inner.split(",").map(scalar) : [];
      if (items.some((item) => !item || typeof item.value !== "string")) return null;
      data[key[1]] = items.map((item) => item!.value);
      style.quotes[key[1]] = items[0]?.quote ?? "";
      continue;
    }
    // A nested value: kept whole as text, so a project's own entry can be read and compared, never rewritten.
    const block = () => {
      const start = i;
      while (i + 1 < lines.length && (/^(?:\s+\S|-\s|-$)/.test(lines[i + 1]) || (!lines[i + 1].trim() && /^\s/.test(lines[i + 2] ?? "")))) i++;
      data[key[1]] = [raw, ...lines.slice(start + 1, i + 1)].join("\n").trim();
      (style.complex ??= []).push(key[1]);
    };
    if (raw === "") {
      const items: unknown[] = [];
      const start = i;
      let simple = true;
      while (i + 1 < lines.length && /^\s*-\s/.test(lines[i + 1])) {
        const item = /^(\s*)-\s+(.*)$/.exec(lines[++i])!;
        const parsed = scalar(item[2]);
        if (!parsed || typeof parsed.value !== "string") { simple = false; break; }
        items.push(parsed.value);
        style.listIndent = item[1];
        style.quotes[key[1]] = parsed.quote;
      }
      if (!simple || (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]))) {
        i = start;
        block();
        continue;
      }
      data[key[1]] = items.length ? items : null;
      continue;
    }
    if (/^(?:[|>][+-]?\d*|\{.*\})$/.test(raw)) {
      block();
      continue;
    }
    // Plain text wrapped onto indented lines (as YAML tools write long descriptions): kept whole, like a nested value.
    if (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]) && !/^\s*-\s/.test(lines[i + 1])) {
      block();
      continue;
    }
    const parsed = scalar(raw);
    if (!parsed) return null;
    data[key[1]] = parsed.value;
    style.quotes[key[1]] = parsed.quote;
  }
  return { data, body: match[2].trim(), style };
}

function yamlString(text: string, quote: "'" | '"' | "") {
  if (quote === "" && scalar(text)?.value === text && !/^\s|\s$/.test(text)) return text;
  return quote === '"' ? JSON.stringify(text) : `'${text.replace(/'/g, "''")}'`;
}

/** Front matter in the folder's own style. */
export function renderEntry(data: Record<string, unknown>, body: string, style: FrontmatterStyle) {
  if (style.complex?.length) throw new AppendError("These entries use nested front matter, which I only add by copying an entry's shape.");
  const lines = ["---"];
  for (const [key, value] of Object.entries(data)) {
    const quote = style.quotes[key] ?? "'";
    if (Array.isArray(value)) {
      const items = value.map((item) => yamlString(String(item), quote));
      lines.push(style.listIndent !== null && items.length
        ? `${key}:\n${items.map((item) => `${style.listIndent}- ${item}`).join("\n")}`
        : `${key}: [${items.join(", ")}]`);
    } else if (typeof value === "boolean" || typeof value === "number") lines.push(`${key}: ${value}`);
    else if (value === null) lines.push(`${key}:`);
    else lines.push(`${key}: ${yamlString(String(value), quote)}`);
  }
  lines.push("---", "");
  const text = `${lines.join("\n")}${body ? `\n${body.trim()}\n` : ""}`;
  const check = parseEntry(text);
  if (!check || JSON.stringify(Object.entries(check.data)) !== JSON.stringify(Object.entries(data).map(([key, value]) =>
    [key, Array.isArray(value) && !value.length && style.listIndent !== null ? null : value]))) {
    throw new AppendError("The new entry would not read back the same, so I left it out.");
  }
  return text;
}

/** The folder an entry belongs to: `content/projects` for both `content/projects/a.md` and `content/projects/a/index.md`. */
export function entryFolder(path: string): { folder: string; name: string; nested: boolean } | null {
  const nested = /^(.+)\/([^/]+)\/index\.mdx?$/i.exec(path);
  if (nested) return { folder: nested[1], name: nested[2], nested: true };
  const flat = /^(.+)\/([^/]+)\.mdx?$/i.exec(path);
  return flat && !/^(?:readme|changelog|license|contributing|index|_index)$/i.test(flat[2]) ? { folder: flat[1], name: flat[2], nested: false } : null;
}

/** A file name for a new entry in the same style as the others, not already taken. */
export function entryName(title: string, names: string[]) {
  const words = title.normalize("NFKD").replace(/[^\w\s-]/g, "").split(/[\s_-]+/).filter(Boolean);
  const kebab = names.length > 0 && names.every((name) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name));
  const base = (kebab || !words.length
    ? words.join("-").toLowerCase()
    : words.map((word) => word[0].toUpperCase() + word.slice(1)).join("")) || "entry";
  let name = base;
  for (let n = 2; names.some((taken) => taken.toLowerCase() === name.toLowerCase()); n++) name = `${base}-${n}`;
  return name;
}
