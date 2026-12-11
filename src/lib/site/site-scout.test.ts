import { describe, expect, it } from "vitest";
import type { Ask } from "./site-agents";
import { SCOUT_VERSION, glimpse, needsScout, scoutPlaces, scoutSettled, treeView, verifyScouted } from "./site-scout";
import { PortfolioStudySchema } from "./study";

const CONFIG = `export const siteConfig = {\n  name: "Me",\n  projects: [\n    { name: "Kiln", description: "A kiln.", link: "https://x.dev/kiln" },\n    { name: "Loom & Co", description: "A loom.", link: "https://x.dev/loom" },\n  ],\n};\n`;
const HTML = `<section id="projects">\n  <article class="card"><h3>Kiln</h3><a href="https://x.dev/kiln">Kiln</a></article>\n  <article class="card"><h3>Loom &amp; Co</h3></article>\n</section>\n`;
const ENTRY = (title: string) => `---\ntitle: "${title}"\nsummary: "About ${title}."\n---\n\nBody.\n`;
const FILES: Record<string, string> = {
  "src/config.ts": CONFIG,
  "src/pages/index.astro": `---\nimport { siteConfig } from "../config";\n---\n{siteConfig.projects.map((p) => <h3>{p.name}</h3>)}`,
  "index.html": HTML,
  "_projects/kiln.md": ENTRY("Kiln"),
  "_projects/loom.md": ENTRY("Loom"),
  "_layouts/project.liquid": "{{ page.title }}",
  "dist/index.html": HTML,
};
const PATHS = [...Object.keys(FILES), "public/logo.png", "node_modules/x/index.js", "package-lock.json"];
const read = async (path: string) => FILES[path] ?? null;
const study = PortfolioStudySchema.parse({
  revision: "r", scannedAt: "", framework: "astro", fileCount: 9, scannedFiles: 9, partial: false, routes: [], databaseFiles: [], destinations: [],
});
const answer = (over: Record<string, unknown>) => ({ read: [] as string[], found: true, kind: "list" as "list" | "cards" | "folder" | "none", file: "src/config.ts", list: "siteConfig.projects", examples: ["Kiln", "Loom & Co"], renderedBy: "src/pages/index.astro", why: "The home page maps siteConfig.projects.", ...over }) as Parameters<typeof verifyScouted>[0];

describe("scout", () => {
  it("shows the tree without assets, lock files or built code", () => {
    const tree = treeView(PATHS);
    expect(tree).toContain("src/config.ts");
    expect(tree).not.toMatch(/logo\.png|node_modules|package-lock|dist\//);
    expect(treeView(Array.from({ length: 30 }, (_, i) => `content/notes/n${i}.md`))).toMatch(/content\/notes\/ \(30 files/);
  });

  it("cuts a long file down to the stretches about projects", () => {
    const long = `${"x".repeat(3_000)}\nconst projects = [{ title: "Kiln" }];\n${"y".repeat(3_000)}`;
    const view = glimpse(long);
    expect(view.length).toBeLessThan(long.length);
    expect(view).toContain('title: "Kiln"');
  });

  it("accepts a list whose titles really are in the file, as a place the writer can append to", async () => {
    const checked = await verifyScouted(answer({}), PATHS, read);
    expect(checked).toMatchObject({ destination: { path: "src/config.ts", binding: "siteConfig.projects", section: "projects", scouted: true } });
    // Named by its own key, the list is still found through the object that holds it.
    expect(await verifyScouted(answer({ list: "projects" }), PATHS, read)).toMatchObject({ destination: { binding: "siteConfig.projects" } });
  });

  it("rejects titles that aren't in the file, files outside the tree and built output", async () => {
    expect(await verifyScouted(answer({ examples: ["Kiln", "Made Up"] }), PATHS, read)).toEqual({ error: expect.stringContaining('"Made Up"') });
    expect(await verifyScouted(answer({ file: "src/other.ts" }), PATHS, read)).toEqual({ error: expect.stringContaining("isn't in TREE") });
    expect(await verifyScouted(answer({ kind: "cards", file: "dist/index.html", list: "" }), PATHS, read)).toEqual({ error: expect.stringContaining("built") });
    expect(await verifyScouted(answer({ examples: ["Kiln"] }), PATHS, read)).toEqual({ error: expect.stringContaining("two") });
  });

  it("accepts hand-written cards in HTML, matching escaped titles", async () => {
    const checked = await verifyScouted(answer({ kind: "cards", file: "index.html", list: "", renderedBy: "index.html" }), PATHS, read);
    expect(checked).toEqual({ handWritten: { section: "projects", path: "index.html" } });
  });

  it("accepts a folder of one file per project when the titles match its entries", async () => {
    const folder = answer({ kind: "folder", file: "_projects", list: "", examples: ["Kiln", "Loom"], renderedBy: "_layouts/project.liquid" });
    expect(await verifyScouted(folder, PATHS, read)).toMatchObject({ destination: { path: "_projects", section: "projects", scouted: true } });
    expect(await verifyScouted({ ...folder, examples: ["Kiln", "Weaver"] }, PATHS, read)).toEqual({ error: expect.stringContaining('"Weaver"') });
  });

  it("reads, is told when it is wrong, and adds the place it then proves", async () => {
    const answers = [answer({ read: ["src/config.ts", "src/pages/index.astro"], found: false, kind: "none" }), answer({ examples: ["Kiln", "Nope"] }), answer({})];
    const seen: string[] = [];
    const ask: Ask = async (role, _schema, messages) => {
      seen.push(`${role}: ${messages.at(-1)!.content}`);
      return answers.shift() as never;
    };
    expect(needsScout(study)).toBe(true);
    const { study: found, result } = await scoutPlaces({ ask, study, paths: PATHS, read });
    expect(seen[1]).toContain("=== src/config.ts");
    expect(seen[2]).toContain("CHECKED AND IS WRONG");
    expect(result).toMatchObject({ found: true, place: { kind: "list", file: "src/config.ts", list: "siteConfig.projects" } });
    expect(found.scout).toMatchObject({ found: true });
    expect(needsScout(found)).toBe(false);
  });

  it("shows the scout a place it named without reading, and sends it back when it stops with reads left", async () => {
    const answers = [answer({}), answer({ found: false, kind: "none", why: "Can't tell." }), answer({})];
    const seen: string[] = [];
    const ask: Ask = async (_role, _schema, messages) => {
      seen.push(messages.at(-1)!.content);
      return answers.shift() as never;
    };
    const { result, log } = await scoutPlaces({ ask, study, paths: PATHS, read });
    expect(seen[1]).toContain("=== src/config.ts");
    expect(seen[1]).toContain("without reading it");
    expect(seen[2]).toContain("Don't stop");
    expect(result.found).toBe(true);
    expect(log[0]).toContain("unread");
  });

  it("keeps a found place, and asks again about a no from an older scout", () => {
    expect(scoutSettled({ found: true, note: "" })).toBe(true);
    expect(scoutSettled({ found: false, note: "", version: SCOUT_VERSION })).toBe(true);
    expect(scoutSettled({ found: false, note: "" })).toBe(false);
    expect(scoutSettled({ found: false, note: "", version: SCOUT_VERSION - 1 })).toBe(false);
    expect(scoutSettled(undefined)).toBe(false);
  });

  it("records an honest no, so it isn't asked again for this revision", async () => {
    const ask: Ask = async () => answer({ found: false, kind: "none", file: "", examples: [], why: "The projects come from a CMS." }) as never;
    const { study: found, result } = await scoutPlaces({ ask, study, paths: PATHS, read });
    expect(result.found).toBe(false);
    expect(found.scout).toEqual({ found: false, note: "The projects come from a CMS.", version: SCOUT_VERSION });
    expect(found.destinations).toEqual([]);
  });
});
