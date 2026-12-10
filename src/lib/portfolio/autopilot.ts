import { prisma } from "../db";
import { logger } from "../logger";
import { sourceName } from "../sources/catalog";
import { AUTOPILOT_MODES, type AutopilotMode } from "./autopilot-modes";
import { whyNoDestination } from "../site/study-destination";
import type { PortfolioStudy } from "../site/study";
import { isEvidenceKind, kindLabel, sectionForEvidence } from "./sections";

/**
 * Autopilot — how much the system does without the member present.
 *
 * The product goal is "connect once and forget", but a portfolio is a set of
 * claims about a real person, and this app's core promise is that it never
 * asserts what the evidence does not support. So autopilot is a dial, not a
 * switch: the member chooses how much trust to delegate, and even the most
 * permissive setting only auto-publishes items the curator scored highly and
 * recommended. Everything else still queues for review.
 */

export { AUTOPILOT_MODES, type AutopilotMode };

/** Best first, a few a day: a site should grow, not change overnight. */
export const AUTOMATIC_PER_DAY = 3;

export function isAutopilotMode(value: string): value is AutopilotMode {
  return value === "auto" || value === "review" || value === "draft";
}

export type AutopilotSettings = {
  mode: AutopilotMode;
  minSignificance: number;
  minConfidence: number;
};

export function settingsOf(user: {
  autopilotMode: string;
  autopilotMinSignificance: number;
  autopilotMinConfidence: number;
}): AutopilotSettings {
  return {
    mode: isAutopilotMode(user.autopilotMode) ? user.autopilotMode : "review",
    minSignificance: user.autopilotMinSignificance,
    minConfidence: user.autopilotMinConfidence,
  };
}

/** Whether delivery to the member's own website is currently allowed. */
export function deliveryEnabled(mode: AutopilotMode) {
  return mode !== "draft";
}

/**
 * Decide whether a freshly curated item may publish itself.
 *
 * Deliberately conservative: the curator must actively recommend it AND clear
 * both thresholds AND have no uncertain fields. An item flagged uncertain is
 * exactly the kind that should not appear on someone's portfolio unattended.
 */
export function shouldAutoPublish(
  settings: AutopilotSettings,
  curation: {
    recommendation: string;
    significance: number;
    confidence: number;
    uncertainFields: unknown;
  }
): boolean {
  if (settings.mode !== "auto") return false;
  if (curation.recommendation !== "add") return false;
  if (curation.significance < settings.minSignificance) return false;
  if (curation.confidence < settings.minConfidence) return false;
  const uncertain = Array.isArray(curation.uncertainFields) ? curation.uncertainFields : [];
  if (uncertain.length > 0) return false;
  return true;
}

/**
 * The wording that goes on someone's public portfolio.
 *
 * Rule-based curations written before 10 Dec 2026 mixed notes about the score
 * ("Public repository with 0 stars") into these fields. Items still waiting for
 * review carry that text, so it is removed here as well as at the source.
 */
export function publicText(
  evidence: { kind: string; sourceType: string; title: string; summary: string | null; payload: unknown },
  curation: { model: string; whyItMatters: string; suggestedDescription: string; potentialImpact: string } | null
) {
  const summary = evidence.summary?.trim() ?? "";
  let description = curation?.suggestedDescription.trim() ?? "";
  let impact = curation?.potentialImpact.trim() ?? "";
  if (curation?.model.startsWith("heuristic")) {
    impact = "";
    if (curation.whyItMatters && description.endsWith(curation.whyItMatters)) {
      description = description.slice(0, -curation.whyItMatters.length).trim();
    }
  }
  return { summary, description: description || summary || plainDescription(evidence), impact: impact || null };
}

/** Never empty: a website whose entries all have a description rejects one without. */
function plainDescription({ kind, sourceType, title, payload }: Parameters<typeof publicText>[0]) {
  if (kind === "contribution") return title;
  const label = isEvidenceKind(kind) ? kindLabel(kind, payload) : "Work";
  const issuer = (payload as { issuer?: unknown } | null)?.issuer;
  if (typeof issuer === "string" && issuer.trim()) return `${label}, ${issuer.trim()}`;
  return sourceType === "manual" ? label : `${label} on ${sourceName(sourceType, payload)}`;
}

/**
 * Turn approved evidence into a published portfolio item.
 *
 * Shared by the review action and by autopilot so the two paths cannot drift —
 * an auto-published item is identical to a hand-approved one, and both are
 * equally editable and reversible afterwards.
 */
export async function publishEvidence(userId: string, evidenceId: string) {
  const evidence = await prisma.evidence.findFirst({
    where: { id: evidenceId, userId },
    include: { curation: true },
  });
  if (!evidence) return null;

  const title = evidence.curation?.suggestedTitle || evidence.title;
  const { summary, description, impact } = publicText(evidence, evidence.curation);
  const skills = (evidence.curation?.skills as string[]) || [];

  await prisma.evidence.update({ where: { id: evidence.id }, data: { status: "approved" } });

  return prisma.portfolioItem.upsert({
    where: { evidenceId: evidence.id },
    create: {
      userId,
      evidenceId: evidence.id,
      title,
      summary,
      description,
      skills,
      impact,
      links: evidence.url ? [{ label: "Source", url: evidence.url }] : [],
      published: true,
    },
    update: { title, summary, description, skills, impact, published: true },
  });
}

/** Waiting items automatic mode would add, best first. With a study, only those the website has a place for. */
export async function strongestWaiting(userId: string, settings: AutopilotSettings, study?: PortfolioStudy, ids?: string[]) {
  if (settings.mode !== "auto") return [];
  const waiting = await prisma.evidence.findMany({
    where: {
      userId,
      status: "pending",
      ...(ids ? { id: { in: ids } } : {}),
      curation: {
        recommendation: "add",
        significance: { gte: settings.minSignificance },
        confidence: { gte: settings.minConfidence },
      },
    },
    include: { curation: true },
    orderBy: [{ curation: { significance: "desc" } }, { curation: { confidence: "desc" } }, { createdAt: "desc" }],
    take: 50,
  });
  return waiting.filter(
    (item) =>
      item.curation &&
      shouldAutoPublish(settings, item.curation) &&
      !(study && whyNoDestination(study, sectionForEvidence(item)))
  );
}

/**
 * Adds the best of what a scan found, up to the day's allowance, and returns how
 * many. The mode is read again here because a person can change it mid-scan.
 * Never throws: a failure must not fail the scan that found the work.
 */
export async function addStrongest(userId: string, study?: PortfolioStudy, ids?: string[], allowance?: number): Promise<number> {
  let added = 0;
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { autopilotMode: true, autopilotMinSignificance: true, autopilotMinConfidence: true },
    });
    if (!user || user.autopilotMode !== "auto") return 0;
    // 20 hours, so a daily scan that starts a little early still gets its turn.
    const today = await prisma.portfolioItem.count({
      where: { userId, createdAt: { gte: new Date(Date.now() - 20 * 3_600_000) }, evidence: { sourceType: { not: "manual" } } },
    });
    const left = allowance ?? Math.max(0, AUTOMATIC_PER_DAY - today);
    for (const { id, curation } of (await strongestWaiting(userId, settingsOf(user), study, ids)).slice(0, left)) {
      if (!(await publishEvidence(userId, id))) continue;
      added += 1;
      logger.info("autopilot_published", { userId, evidenceId: id, significance: curation?.significance, confidence: curation?.confidence });
    }
  } catch (error) {
    logger.error("autopilot_publish_failed", { userId, message: error instanceof Error ? error.message : "unknown" });
  }
  return added;
}
