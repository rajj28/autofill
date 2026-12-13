import { describe, expect, it } from "vitest";
import { isTrivialPullRequest } from "./github";

describe("isTrivialPullRequest", () => {
  it("leaves out domain registrations and practice lists", () => {
    expect(isTrivialPullRequest("Register someone.is-a.dev", "is-a-dev/register")).toBe(true);
    expect(isTrivialPullRequest("Add my name", "firstcontributions/first-contributions")).toBe(true);
  });

  it("keeps real work, including work on registries", () => {
    expect(isTrivialPullRequest("Compose mappings without rescanning", "fonttools/fonttools")).toBe(false);
    expect(isTrivialPullRequest("Register handlers once", "someone/register")).toBe(false);
  });

  it("leaves out typo fixes", () => {
    expect(isTrivialPullRequest("Fix typo in README", "org/repo")).toBe(true);
  });
});
