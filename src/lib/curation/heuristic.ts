import type { DiscoveredItem, EvidenceKind } from "../sources/types";

export type CurationResult = {
  recommendation: "add" | "skip";
  confidence: number;
  significance: number;
  roleRelevance: number;
  whyItMatters: string;
  skills: string[];
  potentialImpact: string;
  suggestedTitle: string;
  suggestedDescription: string;
  evidenceNotes: string;
  uncertainFields: string[];
  model: string;
};

function num(payload: Record<string, unknown>, key: string) {
  const value = payload[key];
  return typeof value === "number" ? value : 0;
}

function str(payload: Record<string, unknown>, key: string) {
  const value = payload[key];
  return typeof value === "string" ? value : "";
}

function clamp(n: number) {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function recencyBoost(occurredAt?: Date) {
  if (!occurredAt) return 0;
  const days = (Date.now() - occurredAt.getTime()) / 86400000;
  if (days < 90) return 18;
  if (days < 365) return 10;
  if (days < 730) return 4;
  return 0;
}

function roleScore(skills: string[], targetRole?: string) {
  if (!targetRole) return 50;
  const hay = skills.join(" ").toLowerCase();
  const role = targetRole.toLowerCase();
  const keywords = role.split(/[^a-z0-9+]+/).filter((w) => w.length > 2);
  if (!keywords.length) return 50;
  const hits = keywords.filter((word) => hay.includes(word)).length;
  return clamp(35 + (hits / keywords.length) * 65);
}

/** Files nearly every repository has. They only count when they are what it is mostly written in. */
const SUPPORTING = new Set(["HTML", "CSS", "SCSS", "Less", "Shell", "Batchfile", "PowerShell", "Dockerfile", "Makefile", "Procfile", "Jupyter Notebook", "Nix", "EJS", "Handlebars"]);
/** Labels that help people find a repository but are not something a person knows. */
const NOT_SKILLS = new Set("agpl gpl mit apache license automation portfolio hackathon hacktoberfest self-hosted selfhosted open-source opensource awesome awesome-list project projects app application website web tool tools developer-tools devtools cli library framework demo example template starter boilerplate beginner tutorial learning showdev discuss programming coding productivity news".split(" "));
const SPELLING: Record<string, string> = Object.fromEntries(
  "TypeScript JavaScript Python Next.js Node.js React Vue.js Svelte Angular Express Prisma BullMQ PostgreSQL Postgres MySQL SQLite MongoDB Redis GraphQL tRPC Docker Kubernetes Terraform AWS GCP Azure Vercel Cloudflare Supabase Firebase Tailwind PyTorch TensorFlow OpenCV OpenAI LangChain LLM NLP RAG AI ML CUDA ONNX FastAPI Django Flask NumPy pandas WebGPU WebGL WebRTC WebCodecs WebAssembly WASM Three.js FFmpeg ROS ROS2 Arduino ESP32 C++ Rust Go Java Kotlin Swift Flutter iOS Android GitHub Playwright Vite Deno Bun Electron Tauri Stripe PayPal MCP API REST"
    .split(" ")
    .flatMap((name) => [[name.toLowerCase(), name], [name.toLowerCase().replace(/[^a-z0-9+]/g, ""), name]])
);

/** What the work shows a person can use, most telling first. This can end up on their website. */
function skillsFrom(item: DiscoveredItem) {
  const { payload } = item;
  const strings = (value: unknown) =>
    (typeof value === "string" ? value.split(",") : Array.isArray(value) ? value : []).filter((entry): entry is string => typeof entry === "string");
  const sizes = payload.languages && typeof payload.languages === "object" ? Object.entries(payload.languages as Record<string, number>).sort((a, b) => b[1] - a[1]) : [];
  const total = sizes.reduce((sum, [, size]) => sum + size, 0);
  const main = typeof payload.language === "string" && payload.language ? payload.language : sizes[0]?.[0];
  const languages = [main, ...sizes.filter(([name, size]) => !SUPPORTING.has(name) && size >= total * 0.05).map(([name]) => name)];
  const labels = [...strings(payload.topics), ...strings(payload.tags), ...strings(payload.keywords)]
    .map((label) => label.trim().toLowerCase())
    .filter((label) => label && !NOT_SKILLS.has(label))
    .map((label) => SPELLING[label] ?? label.replace(/[-_]+/g, " ").replace(/^./, (first) => first.toUpperCase()));
  return [...new Set([...languages, ...labels].filter((name): name is string => Boolean(name)))].slice(0, 6);
}

export function curateHeuristic(item: DiscoveredItem, targetRole?: string): CurationResult {
  const payload = item.payload;
  const skills = skillsFrom(item);
  const uncertain: string[] = [];
  let significance = 20;
  let why = "";
  let skip = false;

  if (item.kind === "project" && item.sourceType === "github") {
    const stars = num(payload, "stars");
    const forks = num(payload, "forks");
    const isFork = Boolean(payload.isFork);
    const readme = str(payload, "readmeExcerpt");
    const description = str(payload, "description") || item.summary || "";
    const releases = Array.isArray(payload.releases) ? payload.releases.length : 0;
    significance =
      18 +
      Math.min(30, Math.log10(stars + 1) * 14) +
      Math.min(12, Math.log10(forks + 1) * 10) +
      (description.length > 20 ? 8 : 0) +
      (readme.length > 400 ? 10 : 0) +
      (releases > 0 ? 10 : 0) +
      recencyBoost(item.occurredAt) -
      (isFork ? 18 : 0);

    const documentedUsage = readme.match(/\b(install|installation|setup|usage|quickstart)\b/i) !== null;
    const documentedTests = readme.match(/\b(test|tests|testing|verification)\b/i) !== null;
    if (!isFork && readme.length > 400 && description.length > 20 && payload.language && documentedUsage && documentedTests) {
      significance += 16;
    }
    const code = payload.code as { samples?: unknown[]; testFiles?: number; ciFiles?: number } | null | undefined;
    if (code?.samples?.length) {
      significance += Math.min(6, code.samples.length * 3);
      significance += (code.testFiles ?? 0) > 0 ? 7 : 0;
      significance += (code.ciFiles ?? 0) > 0 ? 3 : 0;
    }

    if (str(payload, "homepage")) significance += 5;

    // GitHub shows a repository named after its owner as their profile page.
    const [owner, name] = str(payload, "fullName").toLowerCase().split("/");
    if (name && owner === name) skip = true;
    if (isFork && stars < 10 && readme.length < 200) skip = true;
    if (!description && stars < 2 && readme.length < 120) skip = true;

    why = isFork
      ? `This is a public fork with ${stars} stars. Forks are usually weak portfolio evidence unless they show independent adoption.`
      : describeStrengths([
          (code?.testFiles ?? 0) > 0 && "automated tests",
          (code?.ciFiles ?? 0) > 0 && "checks on every change",
          releases > 0 && (releases === 1 ? "a release" : "several releases"),
          str(payload, "homepage") && "a live link",
          readme.length > 400 && "proper documentation",
          stars > 4 && `${stars} stars`,
        ]);
  } else if (item.kind === "project" && item.sourceType === "linkedin") {
    // Only the member's own words, with no code to look at.
    const described = (item.summary?.length ?? 0) >= 120;
    significance = (described ? 50 : 30) + recencyBoost(item.occurredAt);
    why = "Project described on your LinkedIn profile.";
    if (!described) uncertain.push("description");
  } else if (item.kind === "contribution") {
    const trivial = Boolean(payload.trivialHint);
    significance = trivial ? 12 : 58 + recencyBoost(item.occurredAt);
    skip = trivial;
    why = trivial
      ? "This pull request looks like a small fix or a sign-up, which rarely belongs on a professional portfolio."
      : `Merged pull request in ${str(payload, "repo") || "an external repository"}, which can show collaboration outside your own repos.`;
    uncertain.push("diff size");
  } else if (item.kind === "package") {
    const version = str(payload, "version");
    significance = 55 + recencyBoost(item.occurredAt);
    why = `Published package ${item.title}${version ? ` (${version})` : ""} on a public registry.`;
    if (!payload.version) uncertain.push("version");
  } else if (item.kind === "article" && (
    (item.sourceType === "linkedin" && payload.publicPost === true) ||
    (item.sourceType === "manual" && payload.sourceLabel === "linkedin" && payload.providedByUser === true)
  )) {
    if (Boolean(item.url) && (item.summary?.length ?? 0) >= 240) {
      significance = 56 + recencyBoost(item.occurredAt);
    } else {
      uncertain.push("post text");
    }
    if (!item.occurredAt) {
      uncertain.push("date");
    }
    why = item.sourceType === "linkedin" ? "Public post from the connected LinkedIn account." : "Imported LinkedIn post with user-supplied text.";
  } else if (item.kind === "article") {
    const reactions = num(payload, "reactions") || num(payload, "reactionCount");
    significance = 40 + Math.min(25, reactions / 4) + recencyBoost(item.occurredAt);
    why = `Published technical article${reactions ? ` with ${reactions} public reactions` : ""}.`;
    if (!reactions) uncertain.push("reach");
  } else if (item.kind === "publication") {
    significance = 70 + recencyBoost(item.occurredAt);
    why = "Public scholarly work with a persistent source identifier.";
    if (payload.authorMatchUncertain) {
      uncertain.push("authorship");
      significance -= 20;
      why += " Author-name matching on arXiv can collide; treat as uncertain until confirmed.";
    }
  } else if (item.kind === "certification" || item.kind === "achievement") {
    significance = 72;
    why = item.sourceType === "linkedin" ? "Listed on your LinkedIn profile." : "User-supplied credential or award. Only stated facts are used.";
    // Degrees belong on a portfolio; school before them doesn't.
    if (payload.education === true && (!str(payload, "degree") || SCHOOL.test(item.title))) {
      skip = true;
      why = "School education rarely belongs on a professional portfolio.";
    }
    if (!item.occurredAt) uncertain.push("date");
  } else if (item.kind === "role") {
    // Roles come from manual import (LinkedIn and similar cannot be read via
    // their APIs), so the issuer is the employer and nothing beyond what the
    // user stated is inferred — no seniority, tenure, or scope claims.
    const issuer = str(payload, "issuer");
    significance = 78;
    why = item.sourceType === "linkedin"
      ? `Your role${issuer ? ` at ${issuer}` : ""}, from your LinkedIn profile.`
      : issuer
      ? `Self-reported role at ${issuer}. Employment history is not verifiable through any API this app uses.`
      : "Self-reported role. Employment history is not verifiable through any API this app uses.";
    if (!issuer) uncertain.push("employer");
    if (!item.occurredAt) uncertain.push("dates");
  } else {
    significance = 35;
    why = "Discovered activity with limited metadata.";
  }

  significance = clamp(significance);
  const recommendation: "add" | "skip" = skip || significance < 32 ? "skip" : "add";
  const title = suggestTitle(item);

  return {
    recommendation,
    confidence: skip ? 78 : uncertain.length ? 62 : 74,
    significance,
    roleRelevance: roleScore(skills, targetRole),
    whyItMatters: why,
    skills,
    // Rules can score an item but cannot know what it achieved, so leave it to the owner.
    potentialImpact: "",
    suggestedTitle: title,
    suggestedDescription: suggestDescription(item),
    evidenceNotes: evidenceLine(item),
    uncertainFields: uncertain,
    model: "heuristic-v1",
  };
}

function describeStrengths(found: (string | false)[]) {
  const strengths = found.filter((entry): entry is string => Boolean(entry));
  if (!strengths.length) return "Your own project, but there is little in the repository yet to show how far it got.";
  const last = strengths.pop();
  return `Your own project, with ${strengths.length ? `${strengths.join(", ")} and ` : ""}${last}.`;
}

/** The project's own spelling of its name ("CaseTwin", "Cardboard NLE") when the README opens with it. */
function nameFromReadme(item: DiscoveredItem) {
  const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
  const wanted = plain(item.title.split("/").at(-1) ?? "");
  const words = (str(item.payload, "readmeExcerpt").match(/^\s*#\s+(.+)$/m)?.[1] ?? "").replace(/[*_`]/g, "").trim().split(/\s+/);
  for (let count = 1; wanted && count <= words.length; count++) {
    const name = words.slice(0, count).join(" ").replace(/[:,–—-]+$/, "");
    if (plain(name) === wanted) return /[-_]/.test(name) ? null : name;
  }
  return null;
}

const SCHOOL = /\b(high(er)? school|secondary|(10|12)th|class (x|xii|10|12)|xii|ssc|hsc|cbse|icse|matric\w*|intermediate|a[- ]levels?|gcse)\b/i;

function suggestTitle(item: DiscoveredItem) {
  if (item.kind === "role") {
    const issuer = str(item.payload, "issuer");
    return issuer && !item.title.toLowerCase().includes(issuer.toLowerCase())
      ? `${item.title} — ${issuer}`
      : item.title;
  }
  if (item.kind === "project" && item.sourceType !== "manual" && item.sourceType !== "linkedin") return nameFromReadme(item) ?? humanizeProject(item.title);
  if (item.kind === "contribution") return `Open-source contribution: ${str(item.payload, "repo") || item.title}`;
  if (item.kind === "package") return `${item.title} package`;
  return item.title;
}

function humanizeProject(name: string) {
  const short = name.includes("/") ? name.split("/")[1] : name;
  return short
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

/** This text is published as the owner's own words, so it never includes the scorer's reasoning. */
function suggestDescription(item: DiscoveredItem) {
  return item.summary?.trim() ?? "";
}

function evidenceLine(item: DiscoveredItem) {
  const parts: string[] = [item.sourceType, item.kind];
  if (item.url) parts.push(item.url);
  return parts.join(" · ");
}

export function shouldSkipTrivial(kind: EvidenceKind, title: string) {
  if (kind !== "contribution") return false;
  return /\b(typo|readme|docs?|whitespace|bump|chore)\b/i.test(title);
}
