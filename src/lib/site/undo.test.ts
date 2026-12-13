import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PayloadItem, PortfolioPayload } from "../portfolio/payload";

const db = vi.hoisted(() => ({
  portfolioItem: { findFirst: vi.fn(), delete: vi.fn(() => "delete") },
  siteTarget: { findUnique: vi.fn(), updateMany: vi.fn() },
  sitePublish: { findMany: vi.fn(), deleteMany: vi.fn() },
  evidence: { update: vi.fn(() => "reject") },
  $transaction: vi.fn(),
}));
vi.mock("../db", () => ({ prisma: db }));
vi.mock("./github-app", () => ({ resolveRepoToken: async () => "token" }));

const SITES: Record<string, { path: string; source: string }> = {
  "a component without trailing commas": {
    path: "src/App.jsx",
    source: `const PROJECTS = [\n  { title: "Old One", desc: "First", link: "https://a.test" },\n  { title: "Old Two", desc: "Second", link: "https://b.test" }\n];\nexport default function App() { return PROJECTS.map((p) => <a href={p.link}>{p.title}</a>); }\n`,
  },
  "a module with trailing commas": {
    path: "src/data/projects.ts",
    source: `export const projects = [\n  {\n    title: "Old One",\n    description: "First",\n    url: "https://a.test",\n  },\n  {\n    title: "Old Two",\n    description: "Second",\n    url: "https://b.test",\n  },\n];\n`,
  },
  "a JSON file": {
    path: "data/projects.json",
    source: `[\n  {\n    "title": "Old One",\n    "description": "First",\n    "url": "https://a.test"\n  },\n  {\n    "title": "Old Two",\n    "description": "Second",\n    "url": "https://b.test"\n  }\n]\n`,
  },
};
const item = (title: string): PayloadItem => ({
  id: `id-${title}`, title, summary: `About ${title}`, description: `About ${title}`, role: null, impact: null, skills: ["TypeScript"], kind: "project",
  kindLabel: "Project", source: "GitHub", url: `https://github.com/me/${title}`, occurredAt: null, year: null, links: [],
});

async function load(delivery: "live" | "preview" = "live") {
  vi.resetModules();
  vi.stubEnv("SITE_DELIVERY", delivery);
  return { ...(await import("./undo")), ...(await import("./study")) };
}

async function add({ path, source }: { path: string; source: string }, titles: string[], delivery?: "live" | "preview") {
  const modules = await load(delivery);
  const files = [{ path, source }];
  const study = modules.PortfolioStudySchema.parse({
    revision: "r0", scannedAt: "", framework: "react", fileCount: 1, scannedFiles: 1, partial: false, routes: [], databaseFiles: [],
    // Only lists that some page renders count.
    destinations: modules.inspectDestinations([...files, { path: "src/Page.jsx", source: `import { projects } from "./${path.split("/").at(-1)}";\nexport const Page = () => projects.map((p) => p.title);` }]),
  });
  const plan = modules.planStudiedChanges(study, files, { sections: [{ id: "projects", title: "Projects", items: titles.map(item) }] } as unknown as PortfolioPayload);
  expect(plan.skipped).toEqual([]);
  return { ...modules, additions: plan.additions, updated: plan.changes.get(path)! };
}

/** Just enough of GitHub for one branch, recording every write. */
function github(source: string, pull?: { state: string; merged: boolean }) {
  const site = { source, writes: [] as string[], message: "" };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : {};
    const path = decodeURIComponent(new URL(String(url)).pathname);
    if (method !== "GET") site.writes.push(`${method} ${path}`);
    if (path.endsWith("/branches/main")) return Response.json({ commit: { sha: "head", commit: { tree: { sha: "tree" } } } });
    if (path.includes("/contents/")) return Response.json({ type: "file", encoding: "base64", content: Buffer.from(site.source).toString("base64") });
    if (path.endsWith("/git/trees")) { site.source = body.tree[0].content; return Response.json({ sha: "t2" }); }
    if (path.endsWith("/git/commits")) { site.message = body.message; return Response.json({ sha: "c2", html_url: "https://github.test/c2" }); }
    if (path.includes("/git/refs/heads/main")) return Response.json({ object: { sha: "c2" } });
    if (path.endsWith("/pulls/7")) return Response.json({ number: 7, ...pull });
    throw new Error(`Unexpected ${method} ${path}`);
  });
  return site;
}

const target = { id: "t", owner: "me", repo: "site", branch: "main", mode: "commit", strategy: "study", encryptedToken: null, lastPublishedAt: new Date() };
const published = (items: unknown[], status = "committed", url = "https://github.test/c1") => db.sitePublish.findMany.mockResolvedValue([{ status, url, changes: { repo: "me/site", items } }]);

beforeEach(() => {
  vi.clearAllMocks();
  db.siteTarget.findUnique.mockResolvedValue(target);
  db.portfolioItem.findFirst.mockResolvedValue({ id: "id-Beta", title: "Beta", evidenceId: "e", createdAt: new Date(0) });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each(Object.entries(SITES))("undo in %s", (_name, file) => {
  it("restores the file exactly, in whatever order things are undone", async () => {
    const { additions, updated, removeAddition } = await add(file, ["Alpha", "Beta", "Gamma"]);
    for (const order of [[0, 1, 2], [2, 1, 0], [1, 0, 2], [1, 2, 0]]) {
      expect(order.reduce((source, index) => removeAddition(source, additions[index])!, updated)).toBe(file.source);
    }
  });

  it("takes out only the one asked for", async () => {
    const { additions, updated, removeAddition } = await add(file, ["Alpha", "Beta", "Gamma"]);
    const left = removeAddition(updated, additions[1]);
    expect(left).not.toContain("Beta");
    for (const title of ["Old One", "Old Two", "Alpha", "Gamma"]) expect(left).toContain(title);
  });

  it("refuses when the entry was edited since", async () => {
    const { additions, updated, removeAddition } = await add(file, ["Alpha"]);
    expect(() => removeAddition(updated.replace("About Alpha", "My own words"), additions[0])).toThrow("edited after I added it");
  });
});

// Octokit spaces out writes, so a whole commit takes a few seconds.
describe("undoAddition", { timeout: 20_000 }, () => {
  const file = SITES["a module with trailing commas"];

  it("commits the removal, then keeps the item from coming back", async () => {
    const { additions, updated, undoAddition } = await add(file, ["Alpha", "Beta"]);
    const site = github(updated);
    published(additions);
    expect(await undoAddition("u", "e")).toEqual({ text: "Done. I’ve taken Beta off your portfolio. It’s off your website too. I won’t add it again." });
    expect(site.source).not.toContain("Beta");
    expect(site.source).toContain("Alpha");
    expect(site.message).toBe("chore(portfolio): remove Beta");
    expect(db.evidence.update).toHaveBeenCalledWith({ where: { id: "e" }, data: { status: "rejected" } });
    expect(db.$transaction).toHaveBeenCalledOnce();
  });

  it("changes nothing anywhere when the website can’t be changed back", async () => {
    const { additions, updated, undoAddition } = await add(file, ["Beta"]);
    const site = github(updated.replace("About Beta", "My own words"));
    published(additions);
    expect(await undoAddition("u", "e")).toMatchObject({ error: true, text: expect.stringContaining("edited after I added it") });
    expect(site.writes).toEqual([]);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("only updates the portfolio when the entry was already removed by hand", async () => {
    const { additions, undoAddition } = await add(file, ["Beta"]);
    const site = github(file.source);
    published(additions);
    expect((await undoAddition("u", "e")).error).toBeUndefined();
    expect(site.writes).toEqual([]);
    expect(db.$transaction).toHaveBeenCalledOnce();
  });

  it("closes a pull request that was never merged", async () => {
    const { additions, undoAddition } = await add(file, ["Beta"]);
    const site = github(file.source, { state: "open", merged: false });
    published(additions, "pull_request", "https://github.com/me/site/pull/7");
    expect((await undoAddition("u", "e")).text).toContain("closed its pull request");
    expect(site.writes).toEqual(["PATCH /repos/me/site/pulls/7"]);
  });

  it("never contacts GitHub in test mode", async () => {
    const { additions, updated, undoAddition } = await add(file, ["Beta"], "preview");
    const site = github(updated);
    db.sitePublish.findMany.mockResolvedValue([]);
    expect((await undoAddition("u", "e")).error).toBeUndefined();
    published(additions);
    expect(await undoAddition("u", "e")).toMatchObject({ error: true, text: expect.stringContaining("Test mode") });
    expect(site.writes).toEqual([]);
  });
});

describe("undo of hand-written cards", () => {
  const page = `export default function Projects() {\n  return (\n    <div>\n      <Card title="Old" link="https://x.dev/old" />\n    </div>\n  );\n}\n`;
  const card = `\n      <Card title="Kiln" link="https://github.com/me/kiln" />`;
  const at = page.indexOf(`/>`) + 2;
  const added = page.slice(0, at) + card + page.slice(at);
  const change = { id: "kiln", title: "Kiln", path: "src/Projects.jsx", binding: null, text: card, kind: "cards" as const };

  it("takes the card out exactly", async () => {
    const { removeAddition } = await import("./undo");
    expect(removeAddition(added, change)).toBe(page);
  });

  it("refuses when the page was changed so that taking it out would break it", async () => {
    const { removeAddition } = await import("./undo");
    const edited = `const shown = 1 +${card};\n`;
    expect(() => removeAddition(edited, change)).toThrow(/break the page/);
  });
});
