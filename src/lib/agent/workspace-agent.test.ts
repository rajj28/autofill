import { describe, expect, it } from "vitest";
import { delivered, isQuestion, mentioned, news, opening, prompts, snapshot, understand, type Facts, type SourceFact } from "./workspace-agent";

const github = (state: SourceFact["state"]): SourceFact => ({ id: "c1", type: "github", name: "GitHub", account: "octocat", state, checked: null });
const facts = (partial: Partial<Facts> = {}): Facts => ({ firstName: "Sam", site: null, blocked: null, sources: [], suggested: 0, added: 0, automatic: false, lined: 0, delivery: null, ...partial });

describe("opening", () => {
  it("describes the real situation", () => {
    expect(opening(facts())).toContain("Show me your website’s repository");
    expect(opening(facts({ sources: [github("waiting")] }))).toMatch(/^GitHub \(octocat\) is connected\. Now I need the repository/);
    expect(opening(facts({ site: "sam/site", sources: [github("checking")] }))).toContain("reading GitHub (octocat) now");
    expect(opening(facts({ site: "sam/site", sources: [github("failing")] }))).toContain("couldn’t read GitHub");
    expect(opening(facts({ site: "sam/site", sources: [github("ok")], suggested: 2 }))).toBe("I’ve checked GitHub against sam/site. 2 things look worth adding.");
    expect(opening(facts({ site: "sam/site", sources: [github("ok")] }))).toContain("up to date");
  });

  it("never claims GitHub is connected when it is not", () => {
    expect(opening(facts({ site: "sam/site" }))).toContain("Connect GitHub next");
    expect(prompts(facts({ site: "sam/site" })).map(({ label }) => label)).toContain("Connect GitHub");
    expect(prompts(facts({ site: "sam/site", sources: [github("ok")] })).map(({ label }) => label)).not.toContain("Connect GitHub");
  });
});

describe("a website that can’t be changed", () => {
  const stuck = facts({ site: "sam/site", blocked: "your site loads Projects from Supabase" });

  it("is mentioned at once, with a way out", () => {
    expect(opening(stuck)).toContain("can’t add to it: your site loads Projects from Supabase");
    expect(prompts(stuck)[0].label).toBe("Change website");
    expect(news(snapshot(facts()), snapshot(stuck))[0]).toContain("I can’t add to it");
  });
});

describe("news", () => {
  const before = snapshot(facts({ site: "sam/site" }));

  it("says when GitHub connects, finishes and fails", () => {
    const checking = snapshot(facts({ site: "sam/site", sources: [github("checking")] }));
    expect(news(before, checking)).toEqual(["GitHub is connected as octocat. I’m reading it now."]);
    expect(news(checking, snapshot(facts({ site: "sam/site", sources: [github("ok")], suggested: 1 })))).toEqual([
      "I’ve finished checking GitHub. 1 thing looks worth adding.",
    ]);
    expect(news(checking, snapshot(facts({ site: "sam/site", sources: [github("failing")] })))).toHaveLength(1);
  });

  it("explains the wait when there is no website yet", () => {
    expect(news(snapshot(facts()), snapshot(facts({ sources: [github("waiting")] })))[0]).toContain("as soon as your website is connected");
  });

  it("stays quiet when nothing changed or only the queue did", () => {
    expect(news(before, before)).toEqual([]);
    expect(news(before, { ...before, suggested: 5 })).toEqual([]);
  });
});

describe("automatic mode", () => {
  const auto = { automatic: true, site: "sam/site", sources: [github("ok")] };

  it("reports what it does instead of asking for decisions", () => {
    expect(opening(facts(auto))).toBe("You’re up to date. I’ve checked GitHub against sam/site.");
    expect(opening(facts({ ...auto, suggested: 5, lined: 4 }))).toBe(
      "I’ve checked GitHub against sam/site. 4 more are good enough to add. I do a few a day, best first. I left 1 out because I wasn’t sure enough."
    );
    expect(prompts(facts({ ...auto, suggested: 5, lined: 4 })).map(({ label }) => label)).not.toContain("What should I add?");
  });

  it("doesn’t say there was nothing new right before announcing what it added", () => {
    const before = snapshot(facts({ ...auto, sources: [github("checking")] }));
    const now = snapshot(facts(auto));
    expect(news(before, now)).toEqual(["I’ve finished checking GitHub. Nothing new to add."]);
    expect(news(before, { ...now, delivery: { id: "p1", text: "Added", url: null, items: [] } })).toEqual(["I’ve finished checking GitHub."]);
  });
});

describe("mentioned", () => {
  const items = ["DO", "Xp", "Autofill", "Autofill Extension", "Cardboard NLE"].map((title) => ({ title }));
  const titles = (message: string) => mentioned(message, items).map(({ title }) => title);

  it("finds exactly the work a message names", () => {
    expect(titles("undo cardboard nle please")).toEqual(["Cardboard NLE"]);
    expect(titles("undo Xp and Autofill")).toEqual(["Xp", "Autofill"]);
    expect(titles("remove Autofill Extension")).toEqual(["Autofill Extension"]);
    expect(titles("do it")).toEqual([]);
    expect(titles("undo DO")).toEqual(["DO"]);
    expect(titles("remove my experience section")).toEqual([]);
  });
});

describe("delivered", () => {
  const before = snapshot(facts({ site: "sam/site" }));
  const now = { ...before, delivery: { id: "p1", text: "Done.", url: "https://example.test/c", items: [{ id: "i1", title: "Repo Radar" }] } };

  it("confirms each website change once", () => {
    expect(delivered(before, now)).toEqual([{ text: "Done.", actions: [{ label: "See the change", href: "https://example.test/c" }, { label: "Undo Repo Radar", undo: "i1" }] }]);
    expect(delivered(now, now)).toEqual([]);
  });
});

describe("isQuestion", () => {
  it("separates questions from searches", () => {
    expect(isQuestion("Which of these suits a backend role?")).toBe(true);
    expect(isQuestion("write a short intro about my work")).toBe(true);
    expect(isQuestion("react projects")).toBe(false);
    expect(isQuestion("do you add things automatically")).toBe(true);
    expect(isQuestion("do it automatically")).toBe(false);
    expect(isQuestion("do not ask me")).toBe(false);
  });
});

describe("understand", () => {
  it.each([
    ["hi", { kind: "help" }],
    ["Is GitHub connected?", { kind: "status" }],
    ["connect my github", { kind: "connect", target: "github" }],
    ["reconnect LinkedIn", { kind: "connect", target: "linkedin" }],
    ["connect my website", { kind: "connect", target: "website" }],
    ["Check for new work", { kind: "scan", source: null }],
    ["Check GitHub now", { kind: "scan", source: "github" }],
    ["What’s on my portfolio?", { kind: "portfolio", site: false, terms: [] }],
    ["add a certificate by hand", { kind: "manual" }],
    ["can you add things automatically?", { kind: "mode", mode: "auto" }],
    ["don’t ask me, just do it", { kind: "mode", mode: "auto" }],
    ["ask me first", { kind: "mode", mode: "review" }],
    ["Don't add anything without asking", { kind: "mode", mode: "review" }],
    ["turn autopilot off", { kind: "mode", mode: "review" }],
    ["don't touch my website", { kind: "mode", mode: "draft" }],
    ["undo", { kind: "undo", all: false, source: null }],
    ["Undo all of them", { kind: "undo", all: true, source: null }],
    ["take Xp off my website", { kind: "undo", all: false, source: null }],
    ["don’t add Repo Radar", { kind: "undo", all: false, source: null }],
    ["What should I add?", { kind: "suggest", source: null, terms: [] }],
    ["what should I add from github", { kind: "suggest", source: "github", terms: [] }],
    ["add the solar charger", { kind: "suggest", source: null, terms: ["solar", "charger"] }],
    ["why did you pick tiny-router?", { kind: "why", source: null, terms: ["tiny-router"] }],
    ["find my react projects", { kind: "find", source: null, terms: ["react"] }],
  ])("%s", (message, intent) => expect(understand(message)).toEqual(intent));
});
