import { Octokit } from "octokit";
import { prisma } from "../db";
import { sha256 } from "../crypto";
import { detectFromSignals } from "./detect";
import { resolveRepoToken } from "./github-app";
import { isSourceModule } from "./ts-append";
import { assertDeliveryLive, readRepoFile } from "./github-repo";
import { destinationFor, inspectDestinations, inspectHandWritten, planStudiedChanges, PortfolioStudySchema, sectionForBinding, type PortfolioStudy } from "./study";
import { entryFolder } from "./folder";
import type { PortfolioPayload } from "../portfolio/payload";
import { inspectSiteInventory } from "./study-inventory";

type Repository = { owner: string; repo: string; branch: string };
type StudyTarget = Repository & { id: string; study: unknown; encryptedToken: string | null };

const MAX_FILES = 100;
/** One file per entry, such as content/projects/*.md. Read only whole folders. */
const MAX_ENTRY_FILES = 150;
const STUDY_FORMAT = 3;
const MAX_FILE_BYTES = 400_000;
const MAX_TOTAL_BYTES = 3_000_000;

function openRepository(token: string) {
  return new Octokit({ auth: token, request: { signal: AbortSignal.timeout(25_000) } });
}

export async function studyRepository(token: string, repository: Repository, previous?: unknown) {
  const github = openRepository(token);
  const { owner, repo, branch } = repository;
  const { data: head } = await github.rest.repos.getBranch({ owner, repo, branch });
  const revision = head.commit.sha;
  const treeSha = head.commit.commit.tree.sha;
  const stored = PortfolioStudySchema.safeParse(previous);
  if (stored.success && stored.data.revision === revision && stored.data.formatVersion === STUDY_FORMAT) return stored.data;

  const { data: tree } = await github.rest.git.getTree({ owner, repo, tree_sha: treeSha, recursive: "true" });
  const blobs = tree.tree.flatMap(({ type, mode, path, size }) =>
    type === "blob" && mode === "100644" && path ? [{ path, size: size ?? 0 }] : []
  );
  const relevant = blobs.filter(({ path }) => {
    if (/(^|\/)(\.|node_modules\/|dist\/|build\/|vendors?\/|third[_-]party\/|fonts?\/|font-?awesome\/|fixtures\/|__tests__\/|(?:secrets?|credentials?)(?:\/|[._-](?!json$)))/i.test(path) ||
        /\.(?:test|spec|min|d)\.[jt]sx?$/i.test(path) || /(?:^|\/)(?:package-lock|manifest)\.json$/i.test(path)) return false;
    return isSourceModule(path) || /\.(?:json|html|prisma)$/i.test(path);
  });
  const prioritized = relevant.sort((a, b) =>
    Number(!/(?:^|\/)(?:package\.json|app\.[jt]sx?$|page\.[jt]sx?$|(?:projects|experience|achievements|articles|awards|portfolio)\b)/i.test(a.path)) -
    Number(!/(?:^|\/)(?:package\.json|app\.[jt]sx?$|page\.[jt]sx?$|(?:projects|experience|achievements|articles|awards|portfolio)\b)/i.test(b.path))
  );
  let bytes = 0;
  const selected = prioritized.filter(({ size }) => {
    if (size > MAX_FILE_BYTES || bytes + size > MAX_TOTAL_BYTES) return false;
    bytes += size;
    return true;
  }).slice(0, MAX_FILES);
  const files = [];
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
  let dependencies: string[] = [];
  const manifest = files.find(({ path }) => path === "package.json");
  if (manifest) {
    try {
      const info = JSON.parse(manifest.source);
      dependencies = Object.keys({ ...info.dependencies, ...info.devDependencies });
    } catch {
      // File paths still identify frameworks when the manifest does not parse.
    }
  }
  const routes = paths.filter((path) =>
    /(?:^|\/)(?:pages\/|app\/.*(?:\/|^)(?:page|route)\.|(?:page|route)\.[jt]sx?$)|(?:^|\/)index\.html$/i.test(path)
  ).slice(0, 60);
  return {
    revision,
    formatVersion: STUDY_FORMAT,
    scannedAt: new Date().toISOString(),
    framework: detectFromSignals(paths, dependencies).name,
    fileCount: paths.length,
    scannedFiles: files.length,
    partial: tree.truncated || files.length < relevant.length,
    routes,
    databaseFiles: paths.filter((path) => /(?:\.prisma$|\.sql$|(?:^|\/)(?:drizzle|supabase|migrations)\/|(?:^|\/)(?:db|database)\.[jt]s$)/i.test(path)).slice(0, 40),
    destinations: inspectDestinations([...files, ...entries]),
    handWritten: inspectHandWritten(files),
    ...inspectSiteInventory(files, paths, dependencies),
  } satisfies PortfolioStudy;
}

export async function refreshPortfolioStudy(userId: string, target: StudyTarget) {
  const study = await studyRepository(await resolveRepoToken(userId, target), target, target.study);
  const previous = PortfolioStudySchema.safeParse(target.study);
  if (!previous.success || previous.data.revision !== study.revision || previous.data.formatVersion !== study.formatVersion) {
    await prisma.siteTarget.updateMany({
      where: { id: target.id, owner: target.owner, repo: target.repo, branch: target.branch, strategy: "study" },
      data: { study },
    });
  }
  return study;
}

export async function planRepositoryChanges(token: string, repository: Repository, study: PortfolioStudy, payload: PortfolioPayload) {
  const paths = new Set(payload.sections.flatMap(({ id }) => {
    const destination = destinationFor(study, id);
    // A folder gets a new file, so there is nothing to read.
    return destination && !destination.folder ? [destination.path] : [];
  }));
  const files = await Promise.all([...paths].map(async (path) => {
    const source = await readRepoFile(token, repository.owner, repository.repo, path, study.revision);
    if (source === null) throw new Error(`Could not load ${path} at the studied revision.`);
    return { path, source };
  }));
  return planStudiedChanges(study, files, payload);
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
