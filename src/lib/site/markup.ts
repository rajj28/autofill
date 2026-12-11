/** Pages written as markup (HTML and the templates built on it), which TypeScript can't parse. */
export const isMarkup = (path: string) => /\.(?:html?|astro|vue|svelte|liquid|njk|hbs)$/i.test(path);

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

/** How many more times each tag is opened than closed, leaving out comments, scripts, styles and tags that never close. */
export function tagBalance(text: string): Map<string, number> {
  const clean = text
    .replace(/^\s*---[\s\S]*?\n---/, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "");
  const balance = new Map<string, number>();
  for (const [, close, name, rest] of clean.matchAll(/<(\/?)([A-Za-z][\w:.-]*)\b([^>]*)>/g)) {
    const tag = name.toLowerCase();
    if (VOID.has(tag) || (!close && /\/\s*$/.test(rest))) continue;
    balance.set(tag, (balance.get(tag) ?? 0) + (close ? -1 : 1));
  }
  return balance;
}

/** Tags a change leaves opened and not closed, or closed and not opened. */
export function unbalancedBy(before: string, after: string): string[] {
  const was = tagBalance(before);
  const now = tagBalance(after);
  return [...new Set([...was.keys(), ...now.keys()])].filter((tag) => (now.get(tag) ?? 0) !== (was.get(tag) ?? 0)).map((tag) => `<${tag}>`);
}
