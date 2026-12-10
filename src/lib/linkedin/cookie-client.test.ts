import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchCookieProfile, readLinkedIn } from "./cookie-client";
import { ME, postsBody, profileBody, topCardBody } from "./voyager.fixture";

const credentials = {
  cookieHeader: "li_at=made-up; JSESSIONID=made-up",
  csrfToken: "made-up",
  profileUrn: `urn:li:fsd_profile:${ME}`,
  memberId: null,
  publicId: "sam-tester",
};

/** Answers each request with the first rule whose text is in its address. */
function linkedIn(rules: [part: string, answer: object | number][]) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    const answer = rules.find(([part]) => url.includes(part))?.[1] ?? 404;
    return typeof answer === "number" ? { ok: false, status: answer } : Response.json(answer);
  });
  return asked;
}

afterEach(() => vi.unstubAllGlobals());

describe("readLinkedIn", () => {
  it("reads the profile and posts in two requests", async () => {
    const asked = linkedIn([["FullProfileWithEntities", profileBody], ["/graphql", postsBody]]);
    const reading = await readLinkedIn(credentials);
    expect(reading.problem).toBeNull();
    expect(reading.items.map(({ kind }) => kind)).toEqual(["role", "certification", "certification", "project", "achievement", "publication", "article"]);
    expect(asked).toHaveLength(2);
  });

  it("asks for the place only when it is wanted", async () => {
    const asked = linkedIn([["FullProfileWithEntities", profileBody], ["WebTopCardCore", topCardBody], ["/graphql", postsBody]]);
    expect((await readLinkedIn(credentials, { wantLocation: true })).details.location).toBe("Pune, India");
    expect(asked).toHaveLength(3);
  });

  it("tries other versions, then single sections, when LinkedIn retires one", async () => {
    linkedIn([["FullProfileWithEntities-101", 410], ["FullProfileWithEntities-107", profileBody], ["/graphql", postsBody]]);
    expect((await readLinkedIn(credentials)).items).toHaveLength(7);

    linkedIn([["FullProfileWithEntities", 410], ["profilePositions", { data: {}, included: profileBody.included }], ["/graphql", postsBody]]);
    expect((await readLinkedIn(credentials)).items).toHaveLength(7);
  });

  it("falls back to the older list of posts", async () => {
    linkedIn([["FullProfileWithEntities", profileBody], ["/graphql", 400], ["profileUpdatesV2", postsBody]]);
    expect((await readLinkedIn(credentials)).problem).toBeNull();
  });

  it("keeps what it could read and says what it couldn't", async () => {
    linkedIn([["FullProfileWithEntities", profileBody], ["/graphql", 500]]);
    const reading = await readLinkedIn(credentials);
    expect(reading.items).toHaveLength(6);
    expect(reading.problem).toMatch(/didn’t share your posts/);

    linkedIn([["/graphql", postsBody]]);
    expect((await readLinkedIn(credentials)).problem).toMatch(/didn’t share your profile/);

    linkedIn([]);
    await expect(readLinkedIn(credentials)).rejects.toThrow(/profile read failed \(404\)/);
  });

  it.each([302, 401, 403, 999])("stops at once when the session is refused (%i)", async (status) => {
    const asked = linkedIn([["linkedin.com", status]]);
    await expect(readLinkedIn(credentials)).rejects.toThrow(/rejected this browser session/);
    expect(asked).toHaveLength(1);
  });

  it("stops at once when told to slow down", async () => {
    const asked = linkedIn([["linkedin.com", 429]]);
    await expect(readLinkedIn(credentials)).rejects.toThrow(/rate-limited/);
    expect(asked).toHaveLength(1);
  });
});

describe("fetchCookieProfile", () => {
  it("says who the session belongs to", async () => {
    linkedIn([["/me", {
      data: { plainId: 5, "*miniProfile": `urn:li:fs_miniProfile:${ME}` },
      included: [{ firstName: "Sam", lastName: "Tester", publicIdentifier: "sam-tester", entityUrn: `urn:li:fs_miniProfile:${ME}`, dashEntityUrn: `urn:li:fsd_profile:${ME}` }],
    }]]);
    expect(await fetchCookieProfile({ ...credentials, profileUrn: null, publicId: null })).toMatchObject({
      displayName: "Sam Tester",
      publicId: "sam-tester",
      profileUrn: `urn:li:fsd_profile:${ME}`,
    });
  });
});
