import { describe, expect, it } from "vitest";
import type { Ask } from "./site-agents";
import { SCOUT_VERSION, glimpse, needsScout, recheckScouted, scoutPlaces, scoutSettled, treeView, verifyScouted } from "./site-scout";
import { PortfolioStudySchema, confirmedPlaces, hasPlaceFor } from "./study";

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

  it("finds the file in a renderedBy the model wrote as a description", async () => {
    expect(await verifyScouted(answer({ renderedBy: "src/pages/index.astro (maps siteConfig.projects)" }), PATHS, read)).toMatchObject({ destination: { path: "src/config.ts" } });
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
    // A theme's sample folder may hold one entry, with a description wrapped onto a second line.
    const wrapped = "---\ntitle: Case Study One\nshortDescription: Lorem ipsum dolor sit amet, consetetur sadipscing elitr, sed diam\n  nonumy eirmod tempor.\n---\n\nBody.\n";
    const one = async (path: string) => (path === "content/portfolio/case-study-one.md" ? wrapped : read(path));
    const single = answer({ kind: "folder", file: "content/portfolio", list: "", examples: ["Case Study One"], renderedBy: "" });
    expect(await verifyScouted(single, [...PATHS, "content/portfolio/case-study-one.md"], one)).toMatchObject({ destination: { path: "content/portfolio", scouted: true } });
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
    expect(found.scouts?.projects).toMatchObject({ found: true });
    expect(found.destinations).toMatchObject([{ path: "src/config.ts", scouted: true, confirmed: true }]);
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
    expect(found.scouts).toEqual({ projects: { found: false, note: "The projects come from a CMS.", version: SCOUT_VERSION } });
    expect(found.destinations).toEqual([]);
  });

  const lead = (over: Record<string, unknown>) => ({ path: "src/config.ts", binding: "siteConfig.projects", section: "projects", fields: ["name"], appendable: true, entries: [{ title: "Kiln", url: null }, { title: "Loom & Co", url: null }], ...over });

  it("treats pattern finds as leads: shows them up front, and confirms the one the scout names", async () => {
    const withLeads = PortfolioStudySchema.parse({ ...study, destinations: [lead({}), lead({ path: "_projects", binding: null, entries: [] })] });
    expect(hasPlaceFor(withLeads, "projects")).toBe(false);
    const seen: string[] = [];
    const ask: Ask = async (_role, _schema, messages) => {
      seen.push(messages.at(-1)!.content);
      return answer({}) as never;
    };
    const { study: found, log } = await scoutPlaces({ ask, study: withLeads, paths: PATHS, read });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain("LEADS");
    expect(seen[0]).toContain("=== src/config.ts");
    expect(seen[0]).toContain("You can read 6 more files");
    expect(log[0]).toContain("shown leads");
    // The named lead is confirmed in place, not added twice; the other lead stays unconfirmed and unused.
    expect(found.destinations).toHaveLength(2);
    expect(found.destinations[0]).toMatchObject({ path: "src/config.ts", confirmed: true });
    expect(found.destinations[0].scouted).toBeUndefined();
    expect(found.destinations[1].confirmed).toBeUndefined();
    expect(confirmedPlaces(found).destinations.map(({ path }) => path)).toEqual(["src/config.ts"]);
    expect(hasPlaceFor(found, "projects")).toBe(true);
  });

  it("leaves a wrong lead unconfirmed when the scout finds no place", async () => {
    const withLead = PortfolioStudySchema.parse({ ...study, destinations: [lead({})] });
    const ask: Ask = async () => answer({ found: false, kind: "none", file: "", examples: [], why: "That list is a template sample the site never shows." }) as never;
    const { study: found } = await scoutPlaces({ ask, study: withLead, paths: PATHS, read });
    expect(found.scouts?.projects).toMatchObject({ found: false });
    expect(hasPlaceFor(found, "projects")).toBe(false);
    expect(confirmedPlaces(found).destinations).toEqual([]);
  });

  it("refuses a list a script rewrites, even when the scout names it", async () => {
    const rewritten = PortfolioStudySchema.parse({ ...study, destinations: [lead({ generatedBy: "scripts/fetch.js" })] });
    expect(await verifyScouted(answer({}), PATHS, read, "projects", rewritten)).toEqual({ error: expect.stringContaining("scripts/fetch.js rewrites") });
  });

  it("scouts each section on its own, with that section's words", async () => {
    const prompts: string[] = [];
    const ask: Ask = async (_role, _schema, messages) => {
      prompts.push(messages[0].content);
      return answer({ kind: "cards", file: "index.html", list: "", renderedBy: "index.html" }) as never;
    };
    const { study: found } = await scoutPlaces({ ask, study, paths: PATHS, read, section: "experience" });
    expect(prompts[0]).toContain("jobs and roles");
    expect(found.scouts).toEqual({ experience: expect.objectContaining({ found: true }) });
    expect(needsScout(found, "experience")).toBe(false);
    expect(needsScout(found, "projects")).toBe(true);
    expect(found.handWritten).toEqual([{ section: "experience", path: "index.html", scouted: true, confirmed: true }]);
  });

  it("re-checks a named place by code on a new revision, and leaves a broken one for the scout", async () => {
    const ask: Ask = async () => answer({}) as never;
    const { study: before } = await scoutPlaces({ ask, study, paths: PATHS, read });
    expect(before.scouts?.projects?.place).toEqual({ kind: "list", file: "src/config.ts", list: "siteConfig.projects", renderedBy: "src/pages/index.astro", examples: ["Kiln", "Loom & Co"] });
    const next = PortfolioStudySchema.parse({ ...study, revision: "r2" });
    const { study: kept } = await recheckScouted(next, before, PATHS, read);
    expect(kept.scouts?.projects).toEqual(before.scouts?.projects);
    expect(hasPlaceFor(kept, "projects")).toBe(true);
    // The owner renamed a cited project: the code can't vouch for the place any more, so the scout looks again.
    const renamed = async (path: string) => path === "src/config.ts" ? CONFIG.replaceAll("Kiln", "Forge") : read(path);
    const { study: lost, log } = await recheckScouted(next, before, PATHS, renamed);
    expect(needsScout(lost)).toBe(true);
    expect(hasPlaceFor(lost, "projects")).toBe(false);
    expect(log[0]).toContain('"Kiln"');
  });

  it("survives a malformed answer: it costs a round, not the work so far", async () => {
    let calls = 0;
    const ask: Ask = async () => {
      if (calls++ === 0) throw new Error("400 Generated JSON does not match the expected schema. See 'failed_generation' for more details.");
      return answer({}) as never;
    };
    const { result, log } = await scoutPlaces({ ask, study, paths: PATHS, read });
    expect(result.found).toBe(true);
    expect(log[0]).toContain("malformed");
    // Anything else, such as the service being down, still ends the scout.
    await expect(scoutPlaces({ ask: async () => { throw new Error("503 unavailable"); }, study, paths: PATHS, read })).rejects.toThrow("503");
  });
});

