import { describe, expect, it } from "vitest";
import { authPageHref, findWorkspaceView, workspaceHref } from "./workspace";

describe("workspaceHref", () => {
  it("maps every view to a real page", () => {
    expect(workspaceHref("overview")).toBe("/app");
    expect(workspaceHref("reviews")).toBe("/app");
    expect(workspaceHref("portfolio")).toBe("/app/portfolio");
  });

  it("opens and scrolls to the named source", () => {
    expect(workspaceHref("sources", { setup: "github", error: "github_oauth" })).toBe(
      "/app/sources?setup=github&error=github_oauth#github"
    );
  });

  it("escapes values that came back from a provider", () => {
    expect(workspaceHref("sources", { reason: "a&b=c #d" })).toBe("/app/sources?reason=a%26b%3Dc+%23d");
  });
});

describe("auth links", () => {
  it("carries the destination through sign-in", () => {
    expect(authPageHref("login", { view: "settings" })).toBe("/login?view=settings");
    expect(authPageHref("signup")).toBe("/signup");
  });

  it("ignores unknown views", () => {
    expect(findWorkspaceView("//evil.example")).toBeUndefined();
  });
});
