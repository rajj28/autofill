import { afterEach, describe, expect, it, vi } from "vitest";

async function load(values: Record<string, string>) {
  vi.resetModules();
  for (const key of ["APP_URL", "SITE_DELIVERY"]) vi.stubEnv(key, values[key] ?? "");
  const network = vi.fn(async () => Response.json({}));
  vi.stubGlobal("fetch", network);
  const { siteDeliveryLive } = await import("../env");
  return { siteDeliveryLive, network, ...(await import("./github-repo")), ...(await import("./study-repository")) };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const target = { owner: "o", repo: "r", branch: "main", filePath: "data.json", mode: "commit" as const };

describe("test mode", () => {
  it("is on for localhost, off for a real address, and can be set either way", async () => {
    expect((await load({ APP_URL: "http://localhost:3000" })).siteDeliveryLive).toBe(false);
    expect((await load({ APP_URL: "https://example.com" })).siteDeliveryLive).toBe(true);
    expect((await load({ APP_URL: "http://localhost:3000", SITE_DELIVERY: "live" })).siteDeliveryLive).toBe(true);
    expect((await load({ APP_URL: "https://example.com", SITE_DELIVERY: "preview" })).siteDeliveryLive).toBe(false);
  });

  it("stops both write paths before they contact GitHub", async () => {
    const { writePortfolioFile, commitStudiedChanges, network } = await load({ APP_URL: "http://localhost:3000" });
    await expect(writePortfolioFile("t", target, "{}", "m")).rejects.toThrow("Test mode");
    await expect(commitStudiedChanges("t", target, "sha", new Map([["a", "b"]]), "m")).rejects.toThrow("Test mode");
    expect(network).not.toHaveBeenCalled();
  });
});
