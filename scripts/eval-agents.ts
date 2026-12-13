import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Octokit } from "octokit";
import { exactMatch } from "openevals";
import { evaluate, type EvaluateOptions } from "langsmith/evaluation";
import { hasInspectedCode } from "../src/lib/agent/code-master";
import { judgePortfolioItem } from "../src/lib/agent/judge";
import { runPortfolioWorkflow } from "../src/lib/agent/workflow";
import { shouldAutoPublish } from "../src/lib/portfolio/autopilot";
import { alreadyOnSite, destinationFor, inspectDestinations, planStudiedChanges } from "../src/lib/site/study";
import { inspectSiteInventory } from "../src/lib/site/study-inventory";
import { planRepositoryChanges, studyRepository } from "../src/lib/site/study-repository";
import { githubAdapter } from "../src/lib/sources/github";
import type { DiscoveredItem } from "../src/lib/sources/types";
import type { PortfolioPayload, PayloadItem } from "../src/lib/portfolio/payload";
import { locateTsArray } from "../src/lib/site/ts-append";
import { canReadLinkedInPosts, fetchMemberPosts } from "../src/lib/linkedin/read";
import { prisma } from "../src/lib/db";
import { decryptSecret } from "../src/lib/crypto";

const settings = { mode: "auto" as const, minSignificance: 70, minConfidence: 70 };
const checks = new Map<string, { actual: unknown; expected: unknown }>();
const check = (name: string, actual: unknown, expected: unknown) => checks.set(name, { actual, expected });

async function fixtures() {
  const files = [
    { path: "src/App.tsx", source: [
      "const PROJECTS = [{title:'Render Lab',description:'Visual project',url:'https://github.com/demo/existing'}]",
      "const ACHIEVEMENTS = [{title:'Research award',description:'Award',url:'https://example.org/award'}]",
      "const CERTS = [{title:'Cloud cert',description:'Certificate',url:'https://example.org/cert'}]",
      "const SKILLS = ['TypeScript', 'Three.js']",
      "const POSTS = [{title:'Earlier post',description:'Article',url:'https://example.org/post'}]",
      "function Page() { return [PROJECTS, ACHIEVEMENTS, CERTS, POSTS, SKILLS]; }",
    ].join("\n") },
    { path: "server/projects.ts", source: "import { MongoClient } from 'mongodb'; db.collection('projects').find()" },
  ];
  const info = inspectSiteInventory(files, files.map(({ path }) => path), ["mongodb", "three"]);
  const study = {
    revision: "fixture", scannedAt: new Date().toISOString(), framework: "React",
    fileCount: files.length, scannedFiles: files.length, partial: false, routes: [],
    databaseFiles: ["server/projects.ts"], destinations: inspectDestinations(files), ...info,
  };
  const post: DiscoveredItem = {
    sourceType: "linkedin", kind: "article", externalId: "urn:li:share:123", title: "Testing rendering regressions",
    summary: ("This release includes browser regressions for rendering and walks through how the team isolates repeatable failures. ").repeat(3),
    url: "https://www.linkedin.com/feed/update/urn:li:share:123/", occurredAt: new Date(), payload: { publicPost: true },
  };
  const repo: DiscoveredItem = {
    sourceType: "github", kind: "project", externalId: "no-source-read", title: "demo/metadata-only",
    url: "https://github.com/demo/metadata-only", occurredAt: new Date(), payload: {
      stars: 300, forks: 60, description: "A well documented rendering test tool.", readmeExcerpt: "Installation and testing. ".repeat(30),
    },
  };
  const stages: string[] = [];
  const workflow = await runPortfolioWorkflow({
    collect: async () => study,
    inspect: async () => [repo, post],
    judge: judgePortfolioItem,
    progress: async (step) => { stages.push(step); },
  });
  check("agent order", stages, ["collector", "code", "judge"]);
  check("inventory covers projects, awards, certs, skills and posts", info.inventory.map(({ label }) => label), ["PROJECTS", "ACHIEVEMENTS", "CERTS", "SKILLS", "POSTS"]);
  check("MongoDB identified from source", info.backends.find(({ name }) => name === "MongoDB")?.sections, ["projects"]);
  check("MongoDB content stays held", destinationFor(study, "projects") === null, true);
  check("static credentials can still be written", destinationFor(study, "credentials")?.binding, "CERTS");
  check("3D site without storage remains eligible", destinationFor({ ...study, backends: [] }, "projects")?.binding, "PROJECTS");
  check("metadata without source inspection stays held", shouldAutoPublish(settings, await judgePortfolioItem(repo)), false);
  check("LinkedIn post reaches writing only", shouldAutoPublish(settings, workflow.decisions.find(({ item }) => item === post)!.curation), true);
  check("LinkedIn post without text stays held", shouldAutoPublish(settings, await judgePortfolioItem({ ...post, summary: undefined }, study)), false);
  check("LinkedIn identity-only token cannot read posts", canReadLinkedInPosts("openid profile email w_member_social"), false);

  const cards = Array.from({ length: 6 }, (_, n) => ({
    title: "Featured " + n, description: "Portfolio card", url: "https://example.org/card-" + n,
  }));
  const layoutSource = [
    "const FEATURED_PROJECTS = " + JSON.stringify(cards) + ";",
    "const SLOT_COUNT = 6;",
    "const featured = FEATURED_PROJECTS.slice(0, SLOT_COUNT).map((item) => item.title);",
  ].join("\n");
  const layoutFile = { path: "src/Cards.tsx", source: layoutSource };
  const layout = { ...study, backends: [], inventory: [], destinations: inspectDestinations([layoutFile]) };
  check("fixed featured section detects count from source", layout.destinations[0]?.capacity, 6);
  check("filled featured section stays intact", destinationFor(layout, "projects"), null);
  const dynamicFile = { ...layoutFile, source: layoutSource.replace("0, SLOT_COUNT", "0, userConfig.limit") };
  const dynamic = { ...layout, destinations: inspectDestinations([dynamicFile]) };
  check("unknown layout leaves project cards held", destinationFor(dynamic, "projects"), null);

  const archive = {
    path: "src/Archive.tsx", source: "const ALL_PROJECTS = " + JSON.stringify(cards.slice(0, 1)) +
      "; const archive = ALL_PROJECTS.map((project) => project.title);",
  };
  const site = { ...layout, destinations: inspectDestinations([layoutFile, archive]) };
  const candidates = Array.from({ length: 10 }, (_, n): DiscoveredItem => ({
    ...repo, externalId: "ready-" + n, title: "demo/project-" + n, url: "https://github.com/demo/project-" + n,
    summary: "Source-backed fixture project " + n, payload: {
      ...repo.payload, code: { samples: [{ path: "src/main.ts", sha: "fixture-blob", lines: 70 }], testFiles: 1 },
    },
  }));
  const ranked = await runPortfolioWorkflow({ collect: async () => site, inspect: async () => candidates, judge: judgePortfolioItem, settings });
  const eligible = ranked.decisions.filter(({ curation }) => shouldAutoPublish(settings, curation));
  const entries = eligible.map(({ item, curation }) => toPayloadItem(item, curation.suggestedTitle, curation.suggestedDescription, curation.skills));
  const plan = planStudiedChanges(site, [layoutFile, archive], projectPayload(entries));
  check("repeatable project list accepts every qualified card", plan.addedItems.length, 10);
  check("featured card file is left intact when archive is available", [...plan.changes.keys()], ["src/Archive.tsx"]);

  const limitedFile = { ...layoutFile, source: layoutSource.replace("SLOT_COUNT = 6", "SLOT_COUNT = 7") };
  const limited = { ...layout, destinations: inspectDestinations([limitedFile]) };
  const limitedRun = await runPortfolioWorkflow({ collect: async () => limited, inspect: async () => candidates, judge: judgePortfolioItem, settings });
  check("Judge fills only the remaining fixed slot", limitedRun.decisions.filter(({ curation }) => shouldAutoPublish(settings, curation)).length, 1);
  check("writer independently enforces discovered capacity", planStudiedChanges(limited, [limitedFile], projectPayload(entries)).addedItems.length, 1);
}

function toPayloadItem(item: DiscoveredItem, title: string, description: string, skills: string[]): PayloadItem {
  return {
    id: item.externalId, title, summary: item.summary ?? description, description, skills, role: null, impact: null,
    kind: "project", kindLabel: "Project", source: "GitHub", url: item.url ?? null,
    occurredAt: item.occurredAt?.toISOString() ?? null, year: item.occurredAt?.getUTCFullYear() ?? null, links: [],
  };
}

function projectPayload(items: PayloadItem[]): PortfolioPayload {
  return {
    schemaVersion: "1.0", generatedAt: new Date().toISOString(), skills: [],
    profile: { slug: "eval", url: "", name: null, headline: null, bio: null, location: null, targetRole: null },
    sections: [{ id: "projects", title: "Projects", blurb: "", items }],
    items, counts: { items: items.length, sections: 1 },
  };
}

async function live() {
  const token = process.env.AUTOFILL_EVAL_GITHUB_TOKEN ?? execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
  const github = new Octokit({ auth: token });
  const repository = { owner: "rajj28", repo: "ruturaj", branch: "main" };
  const profile = await github.rest.users.getAuthenticated();
  if (profile.data.login !== repository.owner) throw new Error("Use the GitHub account that owns the live portfolio.");
  const stages: string[] = [];
  const state = await runPortfolioWorkflow({
    collect: () => studyRepository(token, repository),
    inspect: async () => (await githubAdapter.fetch({ credentials: { accessToken: token } })).filter((item) =>
      item.url !== "https://github.com/rajj28/ruturaj"),
    judge: judgePortfolioItem,
    settings,
    progress: async (step) => { stages.push(step); },
  });
  const study = state.study!;
  const present = state.decisions.find(({ item }) => item.url === "https://github.com/rajj28/gpu-fleet-operator");
  const codeCount = state.items.filter(hasInspectedCode).length;
  const html = await (await fetch("https://ruturaj.is-a.dev", { signal: AbortSignal.timeout(15000) })).text();
  const candidates = state.decisions.filter(({ item, curation }) => item.kind === "project" && shouldAutoPublish(settings, curation));
  check("live graph order", stages, ["collector", "code", "judge"]);
  check("live site links to authenticated GitHub owner", html.includes("https://github.com/rajj28"), true);
  check("live site links to LinkedIn", html.includes("https://www.linkedin.com/in/ruturaj-sonkamble-106246304/"), true);
  check("live collector identifies actual project cards", study.destinations.find(({ section }) => section === "projects")?.path, "src/App.jsx");
  check("live collector sees experience and Selected Work", ["EXPERIENCE", "SELECTED_WORK"].every((label) =>
    study.inventory?.some((entry) => entry.label === label && entry.entries.length > 0)), true);
  check("live site is repo-backed", study.backends?.length, 0);
  check("live Code Master inspects implementation", codeCount >= 5, true);
  check("live Judge skips the existing GPU Fleet Operator project", present?.curation.recommendation, "skip");
  check("live Judge skips repo listed in Selected Work", alreadyOnSite(study, "", "https://github.com/rajj28/dependency-blast-radius-simulator"), true);
  check("live automated candidates have actual code evidence", candidates.every(({ item }) => hasInspectedCode(item)), true);

  console.log("Live portfolio", {
    revision: study.revision.slice(0, 10), files: study.scannedFiles, repository: repository.owner + "/" + repository.repo,
    inventory: study.inventory?.map(({ label, entries }) => [label, entries.length]),
    githubProjects: state.items.filter(({ kind }) => kind === "project").length, codeCount,
    scoreExamples: state.decisions.filter(({ item }) => item.kind === "project").slice(0, 8).map(({ item, curation }) =>
      [item.title, curation.significance, curation.confidence, curation.model]),
    autoEligible: candidates.length,
  });
  if (candidates.length) {
    const { item, curation } = candidates[0];
    const entry = toPayloadItem(item, curation.suggestedTitle, curation.suggestedDescription, curation.skills);
    const plan = await planRepositoryChanges(token, repository, study, projectPayload([entry]));
    const changed = plan.changes.get("src/App.jsx");
    const rows = changed ? locateTsArray(changed, "src/App.jsx", "PROJECTS").elements.map(({ value }) => value) : [];
    check("read-only writer dry run touches only the project destination", [...plan.changes.keys()], ["src/App.jsx"]);
    check("dry run appends exactly one source-linked card", rows.filter((row) => row && typeof row === "object" && "url" in row && row.url === item.url).length, 1);
    console.log("Dry-run candidate", entry.title, entry.url, plan.skipped);
  }

  const slug = process.env.AUTOFILL_EVAL_LINKEDIN_USER;
  if (!slug) return console.log("Live LinkedIn posts skipped. Set AUTOFILL_EVAL_LINKEDIN_USER after connecting an approved LinkedIn account.");
  const user = await prisma.user.findUnique({ where: { slug }, select: { id: true } });
  const account = user && await prisma.linkedinAccount.findUnique({ where: { userId: user.id } });
  if (!account || account.expiresAt.valueOf() <= Date.now() || !canReadLinkedInPosts(account.scope)) {
    throw new Error("The selected LinkedIn connection needs a valid token with approved member read access.");
  }
  const posts = await fetchMemberPosts(decryptSecret(account.encryptedAccessToken), account.personUrn);
  const decisions = await Promise.all(posts.map((post) => judgePortfolioItem(post, study)));
  check("live LinkedIn returns public source-linked posts", posts.every((post) => post.payload.publicPost && post.url?.startsWith("https://www.linkedin.com/")), true);
  check("live LinkedIn does not publish without a writing destination", decisions.some((decision) => shouldAutoPublish(settings, decision)), Boolean(destinationFor(study, "writing")) && decisions.some((decision) => shouldAutoPublish(settings, decision)));
  console.log("Live LinkedIn posts evaluated", posts.length);
}

await fixtures();
if (process.argv.includes("--live")) await live();

const uploadRuns = process.argv.includes("--upload");
if (uploadRuns && !process.env.LANGSMITH_API_KEY) throw new Error("LANGSMITH_API_KEY is required to upload an experiment.");
const datasetId = randomUUID();
const examples = [...checks].map(([name, { expected }]) => ({
  id: randomUUID(), dataset_id: datasetId, created_at: new Date().toISOString(), inputs: { name }, outputs: { value: expected }, runs: [],
}));
let data: EvaluateOptions["data"] = examples;
if (uploadRuns) {
  const { Client } = await import("langsmith");
  const client = new Client();
  const dataset = await client.createDataset("Autofill agent checks " + new Date().toISOString());
  await client.createExamples(examples.map((example) => ({ inputs: example.inputs, outputs: example.outputs, dataset_id: dataset.id })));
  data = dataset.name;
}
const options: EvaluateOptions = {
  data, experimentPrefix: "autofill-agent-evals", uploadRuns, disableEvaluatorTracing: !uploadRuns,
  evaluators: [async ({ outputs, referenceOutputs }: { outputs: Record<string, unknown>; referenceOutputs?: Record<string, unknown> }) => {
    const result = await exactMatch({ outputs, referenceOutputs });
    return { key: result.key, score: Number(result.score) };
  }],
};
const results = await evaluate(({ name }: { name: string }) => ({ value: checks.get(name)?.actual }), options);
const rows = await results.results;
const failures = rows.filter((row) => row.evaluationResults.results[0]?.score !== 1);
for (const row of failures) console.error("FAIL", row.example.inputs.name, checks.get(row.example.inputs.name));
console.log("OpenEvals checks via " + (uploadRuns ? "hosted" : "local") + " LangSmith evaluation", rows.length - failures.length + "/" + checks.size);
if (failures.length || rows.length !== checks.size) process.exitCode = 1;
