import { describe, expect, it } from "vitest";
import { parseDetails, parsePosts, parseProfileItems, profileIdIn, profileIdOf } from "./voyager";
import { activity, ME, postsBody, profileBody, topCardBody } from "./voyager.fixture";

const items = parseProfileItems([profileBody], ME, "https://www.linkedin.com/in/sam-tester/");
const find = (title: string) => items.find((item) => item.title === title);

describe("LinkedIn profile", () => {
  it("recognises one member under each of LinkedIn's names for them", () => {
    expect(profileIdOf(`urn:li:fs_miniProfile:${ME}`)).toBe(ME);
    expect(profileIdOf("urn:li:member:123")).toBeNull();
    expect(profileIdIn(profileBody)).toBe(ME);
  });

  it("reads roles, certificates, education, projects, awards and publications", () => {
    expect(items.map(({ kind, title }) => `${kind}: ${title}`)).toEqual([
      "role: Engineer",
      "certification: Cloud Associate",
      "certification: BTech, Computer Science",
      "project: CI/CD map",
      "achievement: First prize",
      "publication: On queues",
    ]);
    expect(find("Engineer")).toMatchObject({
      url: "https://www.linkedin.com/in/sam-tester/",
      summary: "Ran the payments service.",
      payload: { issuer: "Acme", start: "2024-06", current: true },
    });
    expect(find("Engineer")?.occurredAt?.toISOString()).toBe("2024-06-01T00:00:00.000Z");
    expect(find("BTech, Computer Science")?.payload).toMatchObject({ education: true, issuer: "Test University" });
    expect(find("First prize")?.occurredAt?.toISOString()).toBe("2023-02-01T00:00:00.000Z");
  });

  it("leaves out other people's entries and certificates that ran out", () => {
    expect(find("Their job")).toBeUndefined();
    expect(find("Old badge")).toBeUndefined();
  });

  it("only links to web addresses", () => {
    expect(find("Cloud Associate")?.url).toBe("https://certs.example/3");
    expect(find("CI/CD map")?.url).toBe("https://www.linkedin.com/in/sam-tester/");
  });

  it("reads the member's own headline, summary and place", () => {
    expect(parseDetails([profileBody, topCardBody], ME)).toEqual({
      headline: "Backend engineer",
      about: "I build quiet systems.",
      location: "Pune, India",
    });
    expect(parseDetails([profileBody, null], ME).location).toBeNull();
  });
});

describe("LinkedIn posts", () => {
  it("keeps only the member's own public posts", () => {
    const posts = parsePosts(postsBody, ME);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      kind: "article",
      externalId: `urn:li:activity:${activity(1)}`,
      url: `https://www.linkedin.com/feed/update/urn:li:activity:${activity(1)}/`,
      title: "Shipped the queue rewrite",
      payload: { publicPost: true },
    });
    expect(posts[0].occurredAt?.toISOString().slice(0, 10)).toBe("2026-03-07");
  });

  it("accepts an empty feed but not an unknown answer", () => {
    expect(parsePosts({ data: { "*elements": [] }, included: [] }, ME)).toEqual([]);
    expect(() => parsePosts({ data: { profile: {} }, included: [] }, ME)).toThrow(/changed how it lists posts/);
    expect(() => parsePosts({ data: { ...postsBody.data, errors: [{ message: "stale" }] } }, ME)).toThrow(/changed how it lists posts/);
  });
});
