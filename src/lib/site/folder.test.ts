import { describe, expect, it } from "vitest";
import { AppendError } from "./append";
import { parseEntry, renderEntry } from "./folder";

const NESTED = `---
title: "Kiln"
images:
  - "/a.jpg"
team:
  - name: "Ada"
    role: "Engineer"

  - name: "Lin"
summary: >-
  A kiln
  controller.
meta: { draft: false }
---

Body.
`;

describe("front matter", () => {
  it("reads entries with nested values, keeping those values as their text", () => {
    const entry = parseEntry(NESTED)!;
    expect(entry.data.title).toBe("Kiln");
    expect(entry.data.images).toEqual(["/a.jpg"]);
    expect(entry.data.team).toContain('name: "Lin"');
    expect(entry.data.summary).toContain("controller.");
    expect(entry.data.meta).toBe("{ draft: false }");
    expect(entry.style.complex).toEqual(["team", "summary", "meta"]);
    expect(entry.body).toBe("Body.");
  });

  it("never writes an entry back from nested values it only kept as text", () => {
    const entry = parseEntry(NESTED)!;
    expect(() => renderEntry(entry.data, "", entry.style)).toThrow(AppendError);
  });

  it("still refuses front matter it can't place, like a repeated key", () => {
    expect(parseEntry(`---\ntitle: a\ntitle: b\n---\n`)).toBeNull();
    expect(parseEntry(`---\ntitle: a: b\n---\n`)).toBeNull();
  });
});
