import { describe, expect, it } from "vitest";
import { curateHeuristic } from "./heuristic";
import { fingerprintOf, type DiscoveredItem } from "../sources/types";
import { shouldReopenRejected } from "../sync/policy";

function item(partial: Partial<DiscoveredItem> & Pick<DiscoveredItem, "kind" | "externalId" | "title" | "payload">): DiscoveredItem {
  return {
    sourceType: "github",
    ...partial,
  };
}

describe("fingerprintOf", () => {
  it("is stable and case-normalized", () => {
    const a = fingerprintOf({ sourceType: "github", kind: "project", externalId: "123" });
    const b = fingerprintOf({ sourceType: "github", kind: "project", externalId: "123" });
    expect(a).toBe("github:project:123");
    expect(a).toBe(b);
  });
});

describe("curateHeuristic", () => {
  it("skips trivial pull requests", () => {
    const result = curateHeuristic(
      item({
        kind: "contribution",
        externalId: "https://github.com/org/repo/pull/1",
        title: "Fix typo in README",
        payload: { trivialHint: true, repo: "org/repo", title: "Fix typo in README" },
      })
    );
    expect(result.recommendation).toBe("skip");
    expect(result.significance).toBeLessThan(32);
  });

  it("recommends a substantial original repository", () => {
    const result = curateHeuristic(
      item({
        kind: "project",
        externalId: "99",
        title: "me/api-server",
        summary: "Production TypeScript API used by partner teams",
        occurredAt: new Date(),
        payload: {
          stars: 84,
          forks: 12,
          isFork: false,
          description: "Production TypeScript API used by partner teams",
          readmeExcerpt: "A".repeat(500),
          releases: [{ tag: "v1.2.0" }],
          language: "TypeScript",
          languages: { TypeScript: 12000 },
        },
      }),
      "backend engineering"
    );
    expect(result.recommendation).toBe("add");
    expect(result.significance).toBeGreaterThan(50);
    expect(result.skills).toContain("TypeScript");
  });

  const repo = (fullName: string, payload: Record<string, unknown>) =>
    curateHeuristic(item({ kind: "project", sourceType: "github", externalId: "7", title: fullName, summary: "A tool", occurredAt: new Date(), payload: { fullName, stars: 0, forks: 0, isFork: false, ...payload } }));

  it.each([
    ["me/cardboard-nle", "# Cardboard NLE engine: a browser editor", "Cardboard NLE"],
    ["me/casetwin", "# CaseTwin\nCompare cases", "CaseTwin"],
    ["me/makermods-replay-bench", "intro\n# **MakerMods Replay Bench**", "MakerMods Replay Bench"],
    ["me/repo-radar", "# repo-radar", "Repo Radar"],
    ["me/repo-radar", "# Welcome to my project", "Repo Radar"],
    ["me/repo-radar", "", "Repo Radar"],
  ])("names %s the way its README does", (fullName, readmeExcerpt, expected) => {
    expect(repo(fullName, { readmeExcerpt }).suggestedTitle).toBe(expected);
  });

  it("gives reasons from the repository, not a count of nothing", () => {
    const why = repo("me/tool", { readmeExcerpt: "A".repeat(500), homepage: "https://tool.test", releases: [{ tag: "v1" }] }).whyItMatters;
    expect(why).toBe("Your own project, with a release, a live link and proper documentation.");
    expect(repo("me/tool", {}).whyItMatters).not.toContain("0 stars");
  });

  it("lists what a person can use, not every file type and label", () => {
    const skills = (payload: Record<string, unknown>) => repo("me/tool", payload).skills;
    expect(skills({ language: "TypeScript", languages: { TypeScript: 342420, JavaScript: 8971, Dockerfile: 2790, CSS: 1157 }, topics: ["agpl", "bullmq", "developer-tools", "nextjs", "computer-vision", "typescript"] }))
      .toEqual(["TypeScript", "BullMQ", "Next.js", "Computer vision"]);
    expect(skills({ language: "Python", languages: { Python: 341230, JavaScript: 85143, CSS: 84946, HTML: 16226 } })).toEqual(["Python", "JavaScript"]);
    expect(skills({ language: "CSS", languages: { CSS: 900, HTML: 100 } })).toEqual(["CSS"]);
  });

  it("knows a GitHub profile page is not a project", () => {
    expect(repo("Me/me", { readmeExcerpt: "A".repeat(900), stars: 40 }).recommendation).toBe("skip");
  });

  it("skips empty undocumented repos", () => {
    const result = curateHeuristic(
      item({
        kind: "project",
        externalId: "1",
        title: "me/tmp",
        payload: { stars: 0, forks: 0, isFork: false, description: "", readmeExcerpt: "" },
      })
    );
    expect(result.recommendation).toBe("skip");
  });
});

describe("shouldReopenRejected", () => {
  it("does not reopen a rejected item with unchanged evidence", () => {
    expect(shouldReopenRejected("rejected", "abc", "abc")).toBe(false);
  });

  it("reopens a rejected item when the payload hash changes", () => {
    expect(shouldReopenRejected("rejected", "abc", "def")).toBe(true);
  });
});

describe("LinkedIn profile entries", () => {
  const entry = (over: Partial<DiscoveredItem>): DiscoveredItem => ({
    sourceType: "linkedin",
    kind: "certification",
    externalId: "urn:li:test:1",
    title: "Entry",
    occurredAt: new Date("2023-05-01"),
    payload: { onProfile: true },
    ...over,
  });

  it("adds degrees and skips the school before them", () => {
    const study = (title: string, degree: string | null) =>
      curateHeuristic(entry({ title, payload: { education: true, degree } })).recommendation;
    expect(study("BTech, Computer Science", "BTech")).toBe("add");
    expect(study("Higher Secondary (12th), Science", "Higher Secondary (12th)")).toBe("skip");
    expect(study("Test School", null)).toBe("skip");
  });

  it("keeps a project's name as the member wrote it", () => {
    const project = curateHeuristic(entry({ kind: "project", title: "CI/CD map", summary: "Shows every pipeline in one place. ".repeat(5) }));
    expect(project).toMatchObject({ recommendation: "add", suggestedTitle: "CI/CD map" });
  });

  it("says where a role came from", () => {
    const role = curateHeuristic(entry({ kind: "role", title: "Engineer", payload: { issuer: "Acme" } }));
    expect(role.whyItMatters).toBe("Your role at Acme, from your LinkedIn profile.");
  });
});
