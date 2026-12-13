import { afterEach, describe, expect, it, vi } from "vitest";

/** What GitHub really answers for an App token: every permission false, even when it may write. */
const none = { admin: false, maintain: false, push: false, triage: false, pull: false };

async function verify(token: string, { push = false, covered = [] as number[] }) {
  vi.resetModules();
  vi.stubEnv("SITE_DELIVERY", "live");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const { pathname } = new URL(url);
    if (pathname === "/installation/repositories") {
      const response = Response.json({ total_count: covered.length, repositories: covered.map((id) => ({ id, permissions: none })) });
      // Paging reads the address from the response, which a made-up one doesn't have.
      return Object.defineProperty(response, "url", { value: url });
    }
    if (pathname === "/repos/o/r") return Response.json({ id: 7, default_branch: "main", private: false, html_url: "", permissions: { ...none, push } });
    return Response.json({ name: "main" });
  }));
  const { verifyRepoAccess } = await import("./github-repo");
  return verifyRepoAccess(token, { owner: "o", repo: "r", branch: "" });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("verifyRepoAccess", () => {
  it("accepts an App token for a repository it was given", async () => {
    await expect(verify("ghs_x", { covered: [3, 7] })).resolves.toMatchObject({ branch: "main" });
  });

  it("refuses an App token for a public repository it was not given", async () => {
    await expect(verify("ghs_x", { covered: [3] })).rejects.toThrow("wasn’t given this repository");
  });

  it("still asks a personal token for push access", async () => {
    await expect(verify("github_pat_x", { push: false })).rejects.toThrow("cannot write");
    await expect(verify("github_pat_x", { push: true })).resolves.toMatchObject({ branch: "main" });
  });
});
