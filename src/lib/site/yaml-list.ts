import { parseEntry } from "./folder";

/**
 * Lists of entries kept in YAML, as Jekyll (`_data/projects.yml`, `projects:` in `_config.yml`) and Hugo (`data/`)
 * sites do. Only the simple shape is read: a sequence of mappings whose values the front-matter reader takes apart.
 * Anything else marks the list unreadable, so nothing is written where the site's YAML might break.
 */
export type YamlList = {
  /** Where the list sits: "" for a file that is one list, otherwise its keys, like `projects` or `portfolio.items`. */
  key: string;
  /** Each entry's fields, or null for an entry this reader can't take apart. */
  items: (Record<string, unknown> | null)[];
};

const KEY_LINE = /^(\s*)([A-Za-z_][\w-]*):\s*(?:#.*)?$/;
const VALUE_LINE = /^(\s*)([A-Za-z_][\w-]*):\s+\S/;
const ITEM = /^(\s*)-(?:\s+(.*))?$/;
const indentOf = (line: string) => /^\s*/.exec(line)![0].length;
const blank = (line: string) => !line.trim() || line.trimStart().startsWith("#");

export function isYaml(path: string) {
  return /\.ya?ml$/i.test(path);
}

export function yamlLists(source: string): YamlList[] {
  const lines = source.replace(/^﻿/, "").replace(/\r\n/g, "\n").split("\n");
  if (lines.some((line) => /^\t/.test(line))) return [];
  const lists: YamlList[] = [];
  const stack: { indent: number; key: string }[] = [];
  let previousKey: { indent: number; key: string; line: number } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (blank(line) || line.startsWith("---") || line.startsWith("...")) continue;
    const item = ITEM.exec(line);
    if (item && /^[A-Za-z_][\w-]*:(?:\s|$)/.test(item[2] ?? "")) {
      const dash = item[1].length;
      // The list belongs to the key just above it, which may sit at the same indent (`projects:\n- title: …`).
      const owner = previousKey && previousKey.indent <= dash ? previousKey : null;
      if (!owner && dash > 0) continue;
      const parents = stack.filter(({ indent }) => indent < (owner ? owner.indent : dash)).map(({ key }) => key);
      const key = owner ? [...parents, owner.key].join(".") : "";
      const items: YamlList["items"] = [];
      let j = i;
      while (j < lines.length) {
        const start = ITEM.exec(lines[j]);
        if (!start || start[1].length !== dash) break;
        let end = j + 1;
        while (end < lines.length && (blank(lines[end]) || indentOf(lines[end]) > dash)) end++;
        // The entry's keys line up after the dash and its spaces (`- title:` or `-   title:`).
        const inset = dash + /^\s*-(\s*)/.exec(lines[j])![1].length + 1;
        const rest = lines.slice(j + 1, end);
        const body = [start[2] ?? "", ...rest.map((text) => (blank(text) ? "" : text.slice(inset)))].join("\n");
        const aligned = rest.every((text) => blank(text) || indentOf(text) >= inset);
        const parsed = aligned && /^[A-Za-z_][\w-]*:(?:\s|$)/.test(start[2] ?? "") ? parseEntry(`---\n${body}\n---\n`) : null;
        items.push(parsed ? parsed.data : null);
        j = end;
        while (j < lines.length && blank(lines[j])) j++;
      }
      lists.push({ key, items });
      i = j - 1;
      previousKey = null;
      continue;
    }
    const keyed = KEY_LINE.exec(line) ?? VALUE_LINE.exec(line);
    if (!keyed) {
      previousKey = null;
      continue;
    }
    const indent = keyed[1].length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    if (KEY_LINE.test(line)) {
      previousKey = { indent, key: keyed[2], line: i };
      stack.push({ indent, key: keyed[2] });
    } else {
      previousKey = null;
    }
  }
  return lists;
}

/** What the writer's change did to a YAML file's lists, for the reviewer: one list should have one more entry. */
export function yamlReport(before: string | null, after: string) {
  if (/^\t/m.test(after)) return "YAML doesn't allow tabs for indentation: a line starts with a tab.";
  const was = new Map(yamlLists(before ?? "").map(({ key, items }) => [key, items]));
  const now = yamlLists(after);
  if (!now.length) return "No list of entries can be read in this YAML after the change.";
  const lines: string[] = [];
  for (const { key, items } of now) {
    const name = key || "(the whole file)";
    const broken = items.filter((item) => item === null).length;
    const old = was.get(key);
    if (broken > (old?.filter((item) => item === null).length ?? 0)) lines.push(`List ${name}: ${broken} entr${broken === 1 ? "y" : "ies"} can't be read after the change (indentation or quoting).`);
    else if (old && items.length !== old.length) lines.push(`List ${name}: ${old.length} entries before, ${items.length} after.`);
  }
  for (const key of was.keys()) if (!now.some((list) => list.key === key)) lines.push(`List ${key || "(the whole file)"} can't be found after the change.`);
  return lines.length ? `YAML read. ${lines.join(" ")}` : "YAML read: no list changed length.";
}
