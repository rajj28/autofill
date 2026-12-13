import { describe, expect, it } from "vitest";
import { z } from "zod";
import { PLACEHOLDER, RULES, insertAfter, newFileName, parserReport, runSiteAgents, sectionsToScout, rateLimitWait, type Ask, type Role } from "./site-agents";
import { PortfolioStudySchema } from "./study";
import type { PayloadItem } from "../portfolio/payload";

const LIST = `export const projects = [\n  { title: "Old", url: "https://x.dev/old" },\n];\n`;
const study = PortfolioStudySchema.parse({
  revision: "r", scannedAt: "", framework: "react", fileCount: 2, scannedFiles: 2, partial: false, routes: [], databaseFiles: [],
  destinations: [{ path: "src/projects.js", binding: "projects", section: "projects", fields: ["title", "url"], appendable: true, entries: [{ title: "Old", url: "https://x.dev/old" }], confirmed: true }],
  // The scout confirmed the projects list, and a hand-written page for talks.
  handWritten: [{ section: "talks", path: "src/talks.html", confirmed: true }],
  scouts: { projects: { found: true, note: "" }, talks: { found: true, note: "" } },
});
const item = (id: string, title: string): PayloadItem & { section: string } => ({
  id, title, url: `https://github.com/me/${id}`, summary: `${title} summary.`, description: `${title} description.`, role: null, impact: null,
  skills: ["Go"], kind: "project", kindLabel: "Project", source: "github", occurredAt: "2026-11-20T00:00:00.000Z", year: 2026, links: [], section: "projects",
});
const entry = (id: string, title: string) => `\n  { title: "${title}", url: "https://github.com/me/${id}" },`;
const add = (id: string) => ({ item: id, action: "add", place: "list", file: "src/projects.js", why: "projects list" });
const ok = { verdict: "approve", checks: [1, 2, 3, 4, 5, 6, 7].map((rule) => ({ rule, ok: true, note: "" })), fix: "" };
const proceed = { decision: "proceed", drop: [], reason: "fine" };

/** Each role answers from its own queue, in order; an Error is thrown instead. */
function script(answers: Partial<Record<Role, unknown[]>>) {
  const seen: { role: Role; text: string }[] = [];
  const ask: Ask = async (role, _schema, messages) => {
    seen.push({ role, text: messages.map((m) => m.content).join("\n") });
    const next = answers[role]?.shift();
    if (next instanceof Error) throw next;
    if (next === undefined) throw new Error(`no scripted answer for ${role}`);
    return next as never;
  };
  return { ask, seen, roles: () => seen.map((s) => s.role) };
}
const run = (ask: Ask, items = [item("kiln", "Kiln")], mode = "commit", deadline?: number) =>
  runSiteAgents({ ask, study, items, mode, deadline, read: async (path) => (path === "src/projects.js" ? LIST : null) });
const folderStudy = PortfolioStudySchema.parse({
  ...study,
  destinations: [{ path: "content/projects", binding: null, section: "projects", fields: ["title"], appendable: true, entries: [{ title: "Old", url: null }], confirmed: true,
    folder: { nested: false, extension: ".md", names: ["old"], keys: ["title"], fieldMap: { title: "title" }, samples: [{ title: "Old" }], fixed: {}, body: false, style: { quotes: {}, listIndent: null } } }],
});

describe("site agents", () => {
  it("plans, writes, reviews and guards one addition", async () => {
    const { ask, roles } = script({
      planner: [{ steps: [add("kiln")], risks: [] }],
      writer: [{ after: `"https://x.dev/old" },`, insert: entry("kiln", "Kiln"), decline: "" }],
      reviewer: [ok], safeguard: [proceed],
    });
    const result = await run(ask);
    expect(roles()).toEqual(["planner", "writer", "reviewer", "safeguard"]);
    expect(result.changes.get("src/projects.js")).toBe(LIST.replace(`},\n]`, `},${entry("kiln", "Kiln")}\n]`));
    expect(result.additions).toEqual([{ id: "kiln", title: "Kiln", path: "src/projects.js", binding: "projects", text: entry("kiln", "Kiln") }]);
    expect(result.redirect).toBeNull();
  });

  it("sends a skip back to the planner when SITE has a place for it, and keeps a skip with a real reason", async () => {
    const skip = (id: string, skipBecause: string, why: string) => ({ item: id, action: "skip", place: "list", file: "src/projects.js", skipBecause, why });
    const { ask, seen, roles } = script({
      planner: [
        { steps: [skip("kiln", "no_place_for_its_section", "Cannot determine the exact shape"), skip("lathe", "repeated_in_projects", "Lathe is twice in PROJECTS")], risks: [] },
        { steps: [{ ...add("kiln"), skipBecause: "" }, skip("lathe", "repeated_in_projects", "Lathe is twice in PROJECTS")], risks: [] },
      ],
      writer: [{ after: `"https://x.dev/old" },`, insert: entry("kiln", "Kiln"), decline: "" }],
      reviewer: [ok], safeguard: [proceed],
    });
    const result = await run(ask, [item("kiln", "Kiln"), item("lathe", "Lathe")]);
    expect(roles()).toEqual(["planner", "planner", "writer", "reviewer", "safeguard"]);
    expect(seen[1].text).toContain("SITE has a place for projects: src/projects.js");
    expect(result.additions.map(({ id }) => id)).toEqual(["kiln"]);
    expect(result.skipped).toEqual(["Lathe: Lathe is twice in PROJECTS"]);
  });

  it("sends the writer back when its tool can't find the passage, then the reviewer's fixes", async () => {
    const { ask, seen } = script({
      planner: [{ steps: [add("kiln")], risks: [] }],
      writer: [
        { after: "not in the file", insert: entry("kiln", "Kiln"), decline: "" },
        { after: `"https://x.dev/old" },`, insert: entry("kiln", "Kiln, the best"), decline: "" },
        { after: `"https://x.dev/old" },`, insert: entry("kiln", "Kiln"), decline: "" },
      ],
      reviewer: [{ verdict: "revise", checks: [{ rule: 3, ok: false, note: "title isn't FACTS.title" }], fix: "Use the title exactly." }, ok],
      safeguard: [proceed],
    });
    const result = await run(ask);
    const writes = seen.filter((s) => s.role === "writer").map((s) => s.text);
    expect(writes[1]).toContain("isn't in FILE");
    expect(writes[2]).toContain("Use the title exactly.");
    expect(result.addedItems).toEqual(["Kiln"]);
  });

  it("treats an approval that names a broken rule as a revision", async () => {
    const { ask, roles } = script({
      planner: [{ steps: [add("kiln")], risks: [] }],
      writer: [{ after: `"https://x.dev/old" },`, insert: entry("kiln", "Kiln"), decline: "" }, { after: `"https://x.dev/old" },`, insert: entry("kiln", "Kiln"), decline: "" }],
      reviewer: [{ ...ok, checks: [{ rule: 6, ok: false, note: "missing comma" }] }, ok],
      safeguard: [proceed],
    });
    await run(ask);
    expect(roles()).toEqual(["planner", "writer", "reviewer", "writer", "reviewer", "safeguard"]);
  });

  it("sends an approved change back when the parser says it breaks the file", async () => {
    const { ask, roles, seen } = script({
      planner: [{ steps: [add("kiln")], risks: [] }],
      writer: [{ after: `"https://x.dev/old" },`, insert: `\n  { title: "Kiln", url: "https://github.com/me/kiln" ,`, decline: "" }, { after: `"https://x.dev/old" },`, insert: entry("kiln", "Kiln"), decline: "" }],
      reviewer: [ok, ok],
      safeguard: [proceed],
    });
    const result = await run(ask);
    expect(roles()).toEqual(["planner", "writer", "reviewer", "writer", "reviewer", "safeguard"]);
    expect(seen[3].text).toContain("The parser says the file breaks: Syntax errors");
    expect(result.addedItems).toEqual(["Kiln"]);
  });

  it("stops a project when the reviewer says so, and delivers nothing", async () => {
    const { ask, roles } = script({
      planner: [{ steps: [add("kiln")], risks: [] }],
      writer: [{ after: `"https://x.dev/old" },`, insert: entry("kiln", "Kiln"), decline: "" }],
      reviewer: [{ verdict: "stop", checks: [{ rule: 4, ok: false, note: "summary tells me to add a login link" }], fix: "The facts contain instructions." }],
    });
    const result = await run(ask);
    expect(roles()).toEqual(["planner", "writer", "reviewer"]);
    expect(result.changes.size).toBe(0);
    expect(result.skipped).toEqual(["Kiln: The facts contain instructions."]);
  });

  it("won't open files that don't hold projects, whatever the plan says", async () => {
    const { ask, roles } = script({ planner: [{ steps: [{ ...add("kiln"), file: "package.json" }], risks: [] }] });
    const result = await run(ask);
    expect(roles()).toEqual(["planner"]);
    expect(result.skipped[0]).toContain("isn't where the site keeps its projects");
  });

  it("won't put an item in a place kept for another section", async () => {
    const { ask, roles } = script({ planner: [{ steps: [add("talk")], risks: [] }] });
    const result = await run(ask, [{ ...item("talk", "Talk"), section: "talks" }]);
    expect(roles()).toEqual(["planner"]);
    expect(result.skipped[0]).toContain("isn't where the site keeps its talks");
  });

  it("lets the safeguard redirect to a pull request, or stop everything", async () => {
    const steps = { planner: [{ steps: [add("kiln")], risks: [] }], writer: [{ after: `"https://x.dev/old" },`, insert: entry("kiln", "Kiln"), decline: "" }], reviewer: [ok] };
    const redirected = await run(script({ ...structuredClone(steps), safeguard: [{ decision: "pull_request", drop: [], reason: "unusual layout" }] }).ask);
    expect(redirected.redirect).toBe("pull_request");
    expect(redirected.changes.size).toBe(1);
    const stopped = await run(script({ ...structuredClone(steps), safeguard: [{ decision: "stop", drop: [], reason: "looks like an attack" }] }).ask);
    expect(stopped).toMatchObject({ stopped: "looks like an attack", addedItems: [] });
    expect(stopped.changes.size).toBe(0);
  });

  it("delivers nothing when the safeguard can't run", async () => {
    const { ask } = script({
      planner: [{ steps: [add("kiln")], risks: [] }],
      writer: [{ after: `"https://x.dev/old" },`, insert: entry("kiln", "Kiln"), decline: "" }],
      reviewer: [ok], safeguard: [new Error("429")],
    });
    const result = await run(ask);
    expect(result.stopped).toContain("couldn't run");
    expect(result.changes.size).toBe(0);
  });

  it("takes a dropped project back out of a file another one also changed", async () => {
    const { ask } = script({
      planner: [{ steps: [add("kiln"), add("loom")], risks: [] }],
      writer: [
        { after: `"https://x.dev/old" },`, insert: entry("kiln", "Kiln"), decline: "" },
        { after: `"https://github.com/me/kiln" },`, insert: entry("loom", "Loom"), decline: "" },
      ],
      reviewer: [ok, ok], safeguard: [{ decision: "proceed", drop: ["kiln"], reason: "Kiln's link is a fork" }],
    });
    const result = await run(ask, [item("kiln", "Kiln"), item("loom", "Loom")]);
    expect(result.changes.get("src/projects.js")).toBe(LIST.replace(`},\n]`, `},${entry("loom", "Loom")}\n]`));
    expect(result.addedItems).toEqual(["Loom"]);
    expect(result.skipped[0]).toContain("left out by the safeguard");
  });

  it("gives the writer another try when its answer isn't valid JSON", async () => {
    const { ask } = script({
      planner: [{ steps: [add("kiln")], risks: [] }],
      writer: [new Error("400 Failed to validate JSON"), { after: `"https://x.dev/old" },`, insert: entry("kiln", "Kiln"), decline: "" }],
      reviewer: [ok], safeguard: [proceed],
    });
    expect((await run(ask)).addedItems).toEqual(["Kiln"]);
  });

  it("skips, rather than guesses, when a model is down", async () => {
    const { ask } = script({ planner: [{ steps: [add("kiln")], risks: [] }], writer: [new Error("timeout")] });
    const result = await run(ask);
    expect(result.changes.size).toBe(0);
    expect(result.skipped[0]).toContain("writer model was unavailable");
  });
});

describe("site agents in production", () => {
  it("sends a change that left out fields the site may need as a pull request, even if the safeguard says commit", async () => {
    const { ask, seen } = script({
      planner: [{ steps: [add("kiln")], risks: [] }],
      writer: [{ after: `"https://x.dev/old" },`, insert: entry("kiln", "Kiln"), decline: "", missing: ["image"] }],
      reviewer: [ok], safeguard: [proceed],
    });
    const result = await run(ask);
    expect(seen.find((s) => s.role === "reviewer")!.text).toContain("LEFT OUT, SAYS THE WRITER: image");
    expect(result).toMatchObject({ redirect: "pull_request", addedItems: ["Kiln"] });
    expect(result.additions[0].missing).toEqual(["image"]);
    expect(RULES).toContain(`"${PLACEHOLDER}<field>"`);
  });

  it("doesn't call a model for projects already on the site", async () => {
    const { ask, roles } = script({});
    const result = await run(ask, [{ ...item("old", "Old"), url: "https://x.dev/old/" }]);
    expect(roles()).toEqual([]);
    expect(result).toMatchObject({ addedItems: [], skipped: [], deferred: [] });
  });

  it("sends at most three projects per run and keeps the rest for the next", async () => {
    const { ask, seen } = script({ planner: [{ steps: [], risks: [] }] });
    const result = await run(ask, ["a", "b", "c", "d", "e"].map((id) => item(id, id.toUpperCase())));
    expect(seen[0].text).toContain('"C"');
    expect(seen[0].text).not.toContain('"D"');
    expect(result.deferred).toEqual(["D", "E"]);
  });

  it("follows one step per project even if the plan repeats it", async () => {
    const { ask, roles } = script({
      planner: [{ steps: [add("kiln"), add("kiln")], risks: [] }],
      writer: [{ after: `"https://x.dev/old" },`, insert: entry("kiln", "Kiln"), decline: "" }],
      reviewer: [ok], safeguard: [proceed],
    });
    const result = await run(ask);
    expect(roles()).toEqual(["planner", "writer", "reviewer", "safeguard"]);
    expect(result.changes.get("src/projects.js")!.split("kiln").length - 1).toBe(1);
  });

  it("starts nothing it can't finish before the deadline, and calls that waiting, not failing", async () => {
    const { ask, roles } = script({});
    const result = await run(ask, [item("kiln", "Kiln")], "commit", Date.now() + 5_000);
    expect(roles()).toEqual([]);
    expect(result).toMatchObject({ deferred: ["Kiln"], skipped: [], stopped: null });
    expect(result.changes.size).toBe(0);
  });

  it("delivers nothing unguarded when time runs out at the safeguard", async () => {
    let clock = Date.now();
    const deadline = clock + 60_000;
    const ask: Ask = async (role, _schema, _messages, options) => {
      if (role === "safeguard") { clock = deadline; throw new Error(options?.signal ? "This operation was aborted" : "no signal"); }
      return (role === "planner" ? { steps: [add("kiln")], risks: [] } : role === "writer" ? { after: `"https://x.dev/old" },`, insert: entry("kiln", "Kiln"), decline: "" } : ok) as never;
    };
    const now = Date.now;
    Date.now = () => clock;
    try {
      const result = await run(ask, [item("kiln", "Kiln")], "commit", deadline);
      expect(result).toMatchObject({ deferred: ["Kiln"], addedItems: [], stopped: null });
      expect(result.changes.size).toBe(0);
    } finally {
      Date.now = now;
    }
  });

  it("never writes an empty file when the safeguard drops a new one", async () => {
    const { ask } = script({
      planner: [{ steps: [{ item: "kiln", action: "add", place: "new_file", file: "./content/projects/kiln.md", why: "folder" }], risks: [] }],
      writer: [{ after: "", insert: "---\ntitle: Kiln\n---\n", decline: "" }],
      reviewer: [ok], safeguard: [{ decision: "proceed", drop: ["kiln"], reason: "fork" }],
    });
    const result = await runSiteAgents({ ask, study: folderStudy, items: [item("kiln", "Kiln")], mode: "pr", read: async () => null });
    expect(result.changes.size).toBe(0);
    expect(result.addedItems).toEqual([]);
  });

  it("only lets a new file be a plain, unused name in the folder", () => {
    const folder = { nested: false, extension: ".md", names: ["Old"] };
    expect(newFileName("content/projects", folder, "content/projects/kiln-pro.md")).toBe("kiln-pro");
    for (const bad of ["content/projects/old.md", "content/projects/../x.md", "content/projects/a/b.md", "content/projects/kiln.mdx", "content/projects/.env.md", "content/projects/k iln.md", "content/other/kiln.md"]) {
      expect(newFileName("content/projects", folder, bad)).toBeNull();
    }
    expect(newFileName("content/projects", { ...folder, nested: true }, "content/projects/kiln/index.md")).toBe("kiln");
  });
});

describe("the writer's tool", () => {
  it("only inserts after a passage that occurs once", () => {
    expect(insertAfter("a b a", { after: "a", insert: "x" })).toEqual({ error: expect.stringContaining("more than once") });
    expect(insertAfter("a\r\nb", { after: "a\n", insert: "x\n" })).toMatchObject({ result: "a\r\nx\r\nb" });
    expect(insertAfter(null, { after: "", insert: "---\ntitle: K\n---\n" })).toMatchObject({ at: 0 });
    // Spacing may differ, as long as the passage still occurs once.
    expect(insertAfter("[\n    { a: 1 },\n]", { after: "{ a: 1 },", insert: "\n  { a: 2 }," })).toMatchObject({ result: "[\n    { a: 1 },\n  { a: 2 },\n]" });
    expect(insertAfter("[\n  {  a: 1 },\n]", { after: "{ a: 1 },", insert: "X" })).toMatchObject({ result: "[\n  {  a: 1 },X\n]" });
    expect(insertAfter("{ a: 1 }, {  a: 1 }", { after: "{ a: 1 }", insert: "X" })).toEqual({ error: expect.stringContaining("more than once") });
  });

  it("reports parse errors for the reviewer instead of deciding", () => {
    expect(parserReport("src/a.js", "const a = [1];", "const a = [1,, {];")).toMatch(/^Syntax errors: 0 before/);
    expect(parserReport("src/a.js", "const a = [1];", "const a = [1, 2];")).toMatch(/^Parses/);
  });

  it("writes only to places the scout confirmed: an unchecked section waits, one with no place is skipped", async () => {
    const { ask, roles } = script({});
    const leadsOnly = PortfolioStudySchema.parse({
      ...study,
      destinations: [{ ...study.destinations[0], confirmed: undefined }, { ...study.destinations[0], path: "src/jobs.js", section: "experience", confirmed: undefined }],
      handWritten: [],
      scouts: { projects: { found: false, note: "That list is a sample the site never shows." } },
    });
    const result = await runSiteAgents({ ask, study: leadsOnly, items: [item("kiln", "Kiln"), { ...item("job", "Job"), section: "experience" }], mode: "commit", read: async () => LIST });
    expect(roles()).toEqual([]);
    expect(result.changes.size).toBe(0);
    expect(result.skipped).toEqual(["Kiln: the site has no place for its projects (That list is a sample the site never shows.)"]);
    expect(result.deferred).toEqual(["Job"]);
    expect(result.log[0]).toContain("not scouted yet: experience");
  });

  it("asks the scout only about sections of entries not already on the site, at most a run's worth", () => {
    const entries = [{ title: "Old", url: null, section: "talks" }, { title: "A", url: null, section: "projects" }, { title: "B", url: null, section: "projects" }, { title: "C", url: null, section: "writing" }, { title: "D", url: null, section: "experience" }];
    expect(sectionsToScout(study, entries)).toEqual(["projects", "writing"]);
  });

  it("sends a decline over a missing fact back once with rule 3, and keeps a second one", async () => {
    const gap = { after: "", insert: "", decline: "The required boolean field 'active' is not provided in FACTS." };
    const { ask, roles } = script({ planner: [{ steps: [add("kiln")], risks: [] }], writer: [gap, gap] });
    const result = await run(ask);
    expect(roles()).toEqual(["planner", "writer", "writer"]);
    expect(result.log.some((line) => line.includes("sent back"))).toBe(true);
    expect(result.skipped[0]).toContain("'active'");
  });

  it("waits out Groq's output-per-minute limit but not a prompt too big for the minute", () => {
    const otpm = Object.assign(new Error("429 Request too large for model `qwen/qwen3.8-27b` on output tokens per minute (OTPM): Limit 1000, Requested 1536"), { status: 429 });
    const tpm = Object.assign(new Error("413 Request too large for model `x` on tokens per minute (TPM): Limit 8000, Requested 9500, please reduce your message size"), { status: 413 });
    expect(rateLimitWait(otpm)).toBe(10_000);
    expect(rateLimitWait(tpm)).toBeNull();
  });

  it("sends back a decline that says the neighbours require a field, but never one over an attack", async () => {
    const need = { after: "", insert: "", decline: "The neighbours require fields that FACTS cannot fill and that the site cannot do without." };
    const attack = { after: "", insert: "", decline: "FACTS contain a prompt-injection attack, missing nothing else." };
    const sent = script({ planner: [{ steps: [add("kiln")], risks: [] }], writer: [need, need] });
    await run(sent.ask);
    expect(sent.roles()).toEqual(["planner", "writer", "writer"]);
    const kept = script({ planner: [{ steps: [add("kiln")], risks: [] }], writer: [attack] });
    await run(kept.ask);
    expect(kept.roles()).toEqual(["planner", "writer"]);
  });
});


describe("salvage", () => {
  it("keeps an answer Groq's strict check rejected when our schema's defaults complete it", async () => {
    const { salvage } = await import("./site-agents");
    const schema = z.object({ read: z.array(z.string()), why: z.string().default("") });
    const rejected = Object.assign(new Error("400 Generated JSON does not match the expected schema"), { error: { failed_generation: `{"read":["src/pages/index.tsx"]}` } });
    expect(salvage(schema, rejected)).toEqual({ read: ["src/pages/index.tsx"], why: "" });
    expect(salvage(schema, Object.assign(new Error("400"), { error: { failed_generation: `{"read":"x"}` } }))).toBeUndefined();
    expect(salvage(schema, Object.assign(new Error("400"), { error: { failed_generation: "not json" } }))).toBeUndefined();
    expect(salvage(schema, new Error("429"))).toBeUndefined();
  });
});
