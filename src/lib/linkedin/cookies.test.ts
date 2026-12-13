import { describe, expect, it } from "vitest";
import { parseLinkedInCookieExport } from "./cookies";

function cookie(name: string, value: string, extra: Record<string, unknown> = {}) {
  return {
    domain: ".linkedin.com",
    expirationDate: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30,
    hostOnly: false,
    httpOnly: true,
    name,
    path: "/",
    sameSite: "no_restriction",
    secure: true,
    session: false,
    storeId: "0",
    value,
    ...extra,
  };
}

function exportJson(cookies: unknown[]) {
  return JSON.stringify(cookies);
}

describe("parseLinkedInCookieExport", () => {
  it("builds a cookie header from linkedin.com cookies only", () => {
    const result = parseLinkedInCookieExport(exportJson([
      cookie("li_at", "session-value"),
      cookie("JSESSIONID", '"ajax:123456"'),
      cookie("bcookie", "browser-id"),
      { ...cookie("_ga", "analytics"), domain: ".google.com" },
    ]));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.cookies.cookieHeader).toContain("li_at=session-value");
    expect(result.cookies.cookieHeader).toContain("JSESSIONID=\"ajax:123456\"");
    expect(result.cookies.cookieHeader).not.toContain("_ga=");
    expect(result.cookies.csrfToken).toBe("ajax:123456");
    expect(result.cookies.cookieCount).toBe(3);
  });

  it("accepts www.linkedin.com cookies", () => {
    const result = parseLinkedInCookieExport(exportJson([
      cookie("li_at", "session-value", { domain: "www.linkedin.com" }),
      cookie("JSESSIONID", "ajax:1", { domain: "www.linkedin.com" }),
    ]));
    expect(result.ok).toBe(true);
  });

  it("uses the last duplicate cookie, matching browser resolution", () => {
    const result = parseLinkedInCookieExport(exportJson([
      cookie("li_at", "old"),
      cookie("li_at", "new"),
      cookie("JSESSIONID", "ajax:1"),
    ]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.cookies.cookieHeader).toContain("li_at=new");
    expect(result.cookies.cookieHeader).not.toContain("li_at=old");
  });

  it("defaults the session lifetime when li_at is a browser-session cookie", () => {
    const result = parseLinkedInCookieExport(exportJson([
      cookie("li_at", "session-value", { session: true, expirationDate: undefined }),
      cookie("JSESSIONID", "ajax:1"),
    ]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.cookies.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60 * 1000);
  });

  it("rejects a missing li_at cookie", () => {
    const result = parseLinkedInCookieExport(exportJson([cookie("JSESSIONID", "ajax:1")]));
    expect(result).toEqual({ ok: false, error: expect.stringContaining("li_at") });
  });

  it("rejects a missing JSESSIONID cookie", () => {
    const result = parseLinkedInCookieExport(exportJson([cookie("li_at", "session-value")]));
    expect(result).toEqual({ ok: false, error: expect.stringContaining("JSESSIONID") });
  });

  it("rejects exports with no LinkedIn cookies", () => {
    const result = parseLinkedInCookieExport(exportJson([
      { ...cookie("li_at", "session-value"), domain: ".example.com" },
    ]));
    expect(result).toEqual({ ok: false, error: expect.stringContaining("linkedin.com") });
  });

  it("rejects malformed JSON", () => {
    const result = parseLinkedInCookieExport("{not json");
    expect(result).toEqual({ ok: false, error: expect.stringContaining("Cookie-Editor JSON") });
  });

  it("rejects an expired li_at cookie", () => {
    const result = parseLinkedInCookieExport(exportJson([
      cookie("li_at", "session-value", { expirationDate: Math.floor(Date.now() / 1000) - 60 }),
      cookie("JSESSIONID", "ajax:1"),
    ]));
    expect(result).toEqual({ ok: false, error: expect.stringContaining("expired") });
  });

  it("rejects a cookie value containing a header separator", () => {
    const result = parseLinkedInCookieExport(exportJson([
      cookie("li_at", "session-value\r\nInjected: 1"),
      cookie("JSESSIONID", "ajax:1"),
    ]));
    expect(result.ok).toBe(false);
  });
});
