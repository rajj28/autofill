import { Octokit } from "octokit";
import { prisma } from "../db";
import { sha256 } from "../crypto";
import { detectFromSignals } from "./detect";
import { resolveRepoToken } from "./github-app";
import { isSourceModule } from "./ts-append";
import { assertDeliveryLive, readRepoFile } from "./github-repo";
import { inspectDestinations, inspectHandWritten, PortfolioStudySchema, sectionForBinding, type PortfolioStudy } from "./study";
import { entryFolder } from "./folder";
import { detectDataStore } from "./data-store";
import { currentDeadline } from "../deadline";
import { needsScout, recheckScouted, scoutPlaces } from "./site-scout";
import type { PortfolioPayload } from "../portfolio/payload";
import { inspectSiteInventory } from "./study-inventory";
import { runSiteAgents, siteAgents, type Ask, type SiteAgentResult } from "./site-agents";

type Repository = { owner: string; repo: string; branch: string };
type StudyTarget = Repository & { id: string; study: unknown; encryptedToken: string | null };

const MAX_FILES = 100;
/** YAML that can hold entry lists: Jekyll's `_data/` and `_config.yml`, Hugo's `data/` and site config. */
const YAML_DATA = /(?:^|\/)(?:_?data\/.+|_config|config|hugo)\.ya?ml$/i;
/** Where a Python backend names its packages, database and models. */
const PY_DATA = /(?:^|\/)(?:requirements[\w.-]*\.txt|Pipfile|pyproject\.toml|settings\.py|models\.py|models\/[\w-]+\.py|app\.py|config\.py|db\.py|database\.py)$/i;
/** Read first: manifests, entry pages and files named after a section. */
const FIRST = /(?:^|\/)(?:package\.json|requirements[\w.-]*\.txt|models\.py|settings\.py|app\.[jt]sx?$|page\.[jt]sx?$|_config\.ya?ml$|(?:projects|experience|achievements|articles|awards|portfolio)\b)/i;
/** One file per entry, such as content/projects/*.md. Read only whole folders. */
const MAX_ENTRY_FILES = 150;
const STUDY_FORMAT = 5;
const MAX_FILE_BYTES = 400_000;
const MAX_TOTAL_BYTES = 3_000_000;

function openRepository(token: string) {
  return new Octokit({ auth: token, request: { signal: AbortSignal.timeout(25_000) } });
}

/** Reads one file at a revision; null when it isn't a readable file. */
function readerAt(token: string, { owner, repo }: Repository, ref: string) {
  return async (path: string) => {
    // A client per read: each one's time limit starts when it is made.
    const { data } = await openRepository(token).rest.repos.getContent({ owner, repo, path, ref });
    return !Array.isArray(data) && data.type === "file" && "content" in data && data.encoding === "base64" ? Buffer.from(data.content, "base64").toString("utf8") : null;
  };
}

/** Which sections the scout must settle before writing: those of the entries about to be delivered. */
export type SectionsToScout = (study: PortfolioStudy) => string[];

export async function studyRepository(token: string, repository: Repository, previous?: unknown, ask?: Ask | null, sectionsFor?: SectionsToScout) {
  const github = openRepository(token);
  const { owner, repo, branch } = repository;
  const { data: head } = await github.rest.repos.getBranch({ owner, repo, branch });
  const revision = head.commit.sha;
  const treeSha = head.commit.commit.tree.sha;
  const stored = PortfolioStudySchema.safeParse(previous);
  const fresh = stored.success && stored.data.revision === revision && stored.data.formatVersion === STUDY_FORMAT;
  const unsettled = (study: PortfolioStudy) => ask && sectionsFor ? [...new Set(sectionsFor(study))].filter((section) => needsScout(study, section)) : [];
  if (fresh && !unsettled(stored.data).length) return stored.data;

  const { data: tree } = await github.rest.git.getTree({ owner, repo, tree_sha: treeSha, recursive: "true" });
  const blobs = tree.tree.flatMap(({ type, mode, path, size }) =>
    type === "blob" && mode === "100644" && path ? [{ path, size: size ?? 0 }] : []
  );
  if (fresh) return scout(stored.data, blobs.map(({ path }) => path), token, repository, ask!, unsettled(stored.data));
  const relevant = blobs.filter(({ path }) => {
    if (/(^|\/)(\.|node_modules\/|dist\/|build\/|vendors?\/|third[_-]party\/|fonts?\/|font-?awesome\/|fixtures\/|__tests__\/|(?:secrets?|credentials?)(?:\/|[._-](?!json$)))/i.test(path) ||
        /\.(?:test|spec|min|d)\.[jt]sx?$/i.test(path) || /(?:^|\/)(?:package-lock|manifest)\.json$/i.test(path)) return false;
    return isSourceModule(path) || /\.(?:json|html|liquid|prisma|sql)$/i.test(path) || YAML_DATA.test(path) || PY_DATA.test(path);
  });
  const prioritized = relevant.sort((a, b) =>
    Number(!FIRST.test(a.path)) - Number(!FIRST.test(b.path))
  );
  let bytes = 0;
  const selected = prioritized.filter(({ size }) => {
    if (size > MAX_FILE_BYTES || bytes + size > MAX_TOTAL_BYTES) return false;
    bytes += size;
    return true;
  }).slice(0, MAX_FILES);
  const files: { path: string; source: string }[] = [];
  for (let i = 0; i < selected.length; i += 8) {
    const batch = await Promise.all(selected.slice(i, i + 8).map(async ({ path }) => {
      const { data } = await github.rest.repos.getContent({ owner, repo, path, ref: revision });
      if (Array.isArray(data) || data.type !== "file" || !("content" in data) || data.encoding !== "base64") return null;
      return { path, source: Buffer.from(data.content, "base64").toString("utf8") };
    }));
    files.push(...batch.filter((file) => file !== null));
  }
  const folders = new Map<string, string[]>();
  for (const { path } of blobs) {
    const at = entryFolder(path);
    if (!at || /(^|\/)(\.|node_modules\/)/.test(path) || !sectionForBinding(at.folder.split("/").at(-1)!)) continue;
    folders.set(at.folder, [...(folders.get(at.folder) ?? []), path]);
  }
  const entryPaths: string[] = [];
  for (const paths of folders.values()) if (entryPaths.length + paths.length <= MAX_ENTRY_FILES) entryPaths.push(...paths);
  const entries: { path: string; source: string }[] = [];
  for (let i = 0; i < entryPaths.length; i += 8) {
    const batch = await Promise.all(entryPaths.slice(i, i + 8).map(async (path) => {
      const { data } = await github.rest.repos.getContent({ owner, repo, path, ref: revision });
      if (Array.isArray(data) || data.type !== "file" || !("content" in data) || data.encoding !== "base64") return null;
      return { path, source: Buffer.from(data.content, "base64").toString("utf8") };
    }));
    entries.push(...batch.filter((file) => file !== null));
  }
  const paths = blobs.map(({ path }) => path);
  // A site's own manifest names its framework; a backend's or frontend's in a subfolder can name its database too.
  const packagesOf = (path: string) => {
    try {
      const info = JSON.parse(files.find((file) => file.path === path)?.source ?? "{}");
      return Object.keys({ ...info.dependencies, ...info.devDependencies });
    } catch {
      return []; // File paths still identify frameworks when the manifest does not parse.
    }
  };
  const manifests = files.map(({ path }) => path).filter((path) => /(?:^|\/)package\.json$/.test(path) && !path.includes("node_modules/"));
  const everyPackage = [...new Set(manifests.flatMap(packagesOf))];
  const dependencies = manifests.includes("package.json") ? packagesOf("package.json") : everyPackage;
  const destinations = inspectDestinations([...files, ...entries]);
  const store = detectDataStore(files, everyPackage);
  const routes = paths.filter((path) =>
    /(?:^|\/)(?:pages\/|app\/.*(?:\/|^)(?:page|route)\.|(?:page|route)\.[jt]sx?$)|(?:^|\/)index\.html$/i.test(path)
  ).slice(0, 60);
  const study: PortfolioStudy = {
    revision,
    formatVersion: STUDY_FORMAT,
    scannedAt: new Date().toISOString(),
    framework: detectFromSignals(paths, dependencies).name,
    fileCount: paths.length,
    scannedFiles: files.length,
    partial: tree.truncated || files.length < relevant.length,
    routes,
    databaseFiles: paths.filter((path) => /(?:\.prisma$|\.sql$|(?:^|\/)(?:drizzle|supabase|migrations)\/|(?:^|\/)(?:db|database)\.[jt]s$)/i.test(path)).slice(0, 40),
    destinations,
    handWritten: inspectHandWritten(files),
    // Only worth asking about when it holds projects, or nothing in the files does.
    dataStore: store?.table ? store : null,
    ...inspectSiteInventory(files, paths, dependencies),
  };
  // Places the scout named at an earlier revision are re-checked by code, so a new commit doesn't cost a new scout.
  let checked: PortfolioStudy = study;
  if (stored.success && stored.data.formatVersion === STUDY_FORMAT && stored.data.scouts) {
    const known = new Map([...files, ...entries].map(({ path, source }) => [path, source]));
    const fetch = readerAt(token, repository, revision);
    const recheck = await recheckScouted(study, stored.data, paths, async (path) => known.get(path) ?? fetch(path).catch(() => null));
    if (recheck.log.length) console.info(JSON.stringify({ event: "site_scout_recheck_failed", repo: `${owner}/${repo}`, log: recheck.log }));
    checked = recheck.study;
  }
  const sections = unsettled(checked);
  return sections.length ? scout(checked, paths, token, repository, ask!, sections) : checked;
}

/**
 * The scout agent settles where each section's entries go, checking the study's pattern finds as leads.
 * Out of time or unable to answer, a section is asked again on the next run, since it then has no verdict.
 */
async function scout(study: PortfolioStudy, paths: string[], token: string, repository: Repository, ask: Ask, sections: string[]) {
  const { owner, repo } = repository;
  const deadline = currentDeadline();
  const { env } = await import("../env");
  const read = readerAt(token, repository, study.revision);
  // Projects first: most deliveries are projects.
  for (const section of [...sections].sort((a, b) => Number(b === "projects") - Number(a === "projects"))) {
    const time = deadline === null ? env.SITE_SCOUT_MS : Math.min(env.SITE_SCOUT_MS, deadline - Date.now() - 25_000);
    if (time < 20_000) break;
    try {
      const found = await scoutPlaces({ ask, study, paths, read, section, signal: AbortSignal.timeout(time) });
      console.info(JSON.stringify({ event: "site_scout", repo: `${owner}/${repo}`, section, found: found.result.found, log: found.log }));
      study = found.study;
    } catch (error) {
      console.warn(JSON.stringify({ event: "site_scout_failed", repo: `${owner}/${repo}`, section, error: String(error).slice(0, 200) }));
    }
  }
  return study;
}

export async function refreshPortfolioStudy(userId: string, target: StudyTarget, sectionsFor?: SectionsToScout) {
  const study = await studyRepository(await resolveRepoToken(userId, target), target, target.study, sectionsFor ? await siteAgents() : null, sectionsFor);
  const previous = PortfolioStudySchema.safeParse(target.study);
  if (!previous.success || previous.data.revision !== study.revision || previous.data.formatVersion !== study.formatVersion || JSON.stringify(previous.data.scouts) !== JSON.stringify(study.scouts)) {
    await prisma.siteTarget.updateMany({
      where: { id: target.id, owner: target.owner, repo: target.repo, branch: target.branch, strategy: "study" },
      data: { study },
    });
  }
  return study;
}

/**
 * Hands the projects waiting to the site agents, who plan, write, review and guard
 * every change. Without a model nothing is written: no fixed program fills in.
 */
export async function planRepositoryChanges(
  token: string,
  repository: Repository & { mode?: string },
  study: PortfolioStudy,
  payload: PortfolioPayload,
  ask?: Ask | null,
  deadline?: number | null
): Promise<SiteAgentResult> {
  const agents = ask === undefined ? await siteAgents() : ask;
  if (!agents) {
    return { changes: new Map(), addedItems: [], additions: [], skipped: ["No AI model is set up, so the agents can't write to your website."], redirect: null, stopped: null, log: [], deferred: [] };
  }
  return runSiteAgents({
    ask: agents,
    study,
    items: payload.sections.flatMap((section) => section.items.map((item) => ({ ...item, section: section.id }))),
    read: (path) => readRepoFile(token, repository.owner, repository.repo, path, study.revision),
    mode: repository.mode ?? "pr",
    deadline,
  });
}

export async function commitStudiedChanges(
  token: string,
  repository: Repository & { mode: string },
  revision: string,
  /** New contents by path; null deletes the file. */
  changes: Map<string, string | null>,
  message: string
) {
  assertDeliveryLive();
  const github = openRepository(token);
  const { owner, repo, branch } = repository;
  const parameters = { owner, repo };
  const { data: head } = await github.rest.repos.getBranch({ ...parameters, branch });
  if (head.commit.sha !== revision) throw new Error("The site changed during delivery. Sync again to study the new revision.");

  const key = sha256(JSON.stringify([revision, [...changes]])).slice(0, 20);
  const headBranch = `provenance/study-${key}`;
  const findOpen = async () => {
    const { data } = await github.rest.pulls.list({ ...parameters, head: `${owner}:${headBranch}`, base: branch, state: "open" });
    const open = data[0];
    return open ? { status: "pull_request" as const, url: open.html_url, sha: open.head.sha, number: open.number } : null;
  };
  if (repository.mode !== "commit") {
    const open = await findOpen();
    if (open) return open;
  }

  const tree = await github.rest.git.createTree({
    ...parameters,
    base_tree: head.commit.commit.tree.sha,
    tree: [...changes].map(([path, content]) => content === null
      ? { path, mode: "100644" as const, type: "blob" as const, sha: null }
      : { path, content, mode: "100644" as const, type: "blob" as const }),
  });
  const commit = await github.rest.git.createCommit({
    ...parameters,
    message,
    tree: tree.data.sha,
    parents: [revision],
  });
  const sha = commit.data.sha;
  if (repository.mode === "commit") {
    await github.rest.git.updateRef({ ...parameters, ref: `heads/${branch}`, sha, force: false });
    return { status: "committed" as const, url: commit.data.html_url, sha };
  }

  try {
    await github.rest.git.createRef({ ...parameters, ref: `refs/heads/${headBranch}`, sha });
  } catch (error) {
    if (!(error && typeof error === "object" && "status" in error && error.status === 422)) throw error;
    // If a previous attempt created the branch before failing to open the PR,
    // it can be reused only if it still carries exactly the same planned tree.
    const retry = await github.rest.repos.getBranch({ ...parameters, branch: headBranch });
    if (retry.data.commit.commit.tree.sha !== tree.data.sha) throw error;
  }
  try {
    const pr = await github.rest.pulls.create({
      ...parameters, title: message, head: headBranch, base: branch,
      body: "Adds source-backed items using the portfolio’s existing content structure.",
    });
    return { status: "pull_request" as const, url: pr.data.html_url, sha: pr.data.head.sha, number: pr.data.number };
  } catch (error) {
    if (!(error && typeof error === "object" && "status" in error && error.status === 422)) throw error;
    const open = await findOpen();
    if (open) return open;
    throw error;
  }
}
