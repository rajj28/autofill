import { describe, expect, it } from "vitest";
import { delivered, mentioned, missingNote, databaseNote, news, opening, prompts, snapshot, type Facts, type SourceFact } from "./workspace-agent";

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

describe("missing details", () => {
  const missing = [{ title: "Kiln", fields: ["year", "role"] }];
  const delivery = { id: "d1", text: "", url: "https://github.com/o/r/pull/3", items: [] };

  it("tells the owner in the chat which details are placeholders", () => {
    const text = opening(facts({ site: "o/r", missing, delivery, sources: [github("ok")] }));
    expect(text).toContain("Kiln (year, role)");
    expect(text).toContain("TODO: add");
    expect(text).toContain("before you merge");
  });

  it("offers a link to fill them in", () => {
    expect(prompts(facts({ site: "o/r", missing, delivery }))[0]).toEqual({ label: "Fill in missing details", href: delivery.url });
  });

  it("says nothing when nothing is missing", () => {
    expect(missingNote({ missing: [], delivery })).toBe("");
  });
});

describe("the site's database", () => {
  const store = { name: "Supabase (Postgres)", table: "projects", connectable: true, connected: false, problem: null };

  it("asks the owner, in the chat, for permission to read it", () => {
    const text = opening(facts({ site: "o/r", database: store, sources: [github("ok")] }));
    expect(text).toContain("Supabase (Postgres) (the projects table)");
    expect(text).toContain("Can I connect to it? I’ll only read it");
    expect(prompts(facts({ site: "o/r", database: store }))).toContainEqual({ label: "Connect database", href: expect.stringContaining("setup=website") });
  });

  it("stays quiet once connected, and speaks up when it can't be read", () => {
    expect(databaseNote({ database: { ...store, connected: true } })).toBe("");
    expect(databaseNote({ database: { ...store, connected: true, problem: "The database didn’t answer." } })).toContain("couldn’t read");
    expect(prompts(facts({ site: "o/r", database: { ...store, connected: true, problem: "x" } }))).toContainEqual({ label: "Fix database", href: expect.any(String) });
  });

  it("doesn't ask for a database it can't read", () => {
    const text = databaseNote({ database: { ...store, name: "Sanity", connectable: false } });
    expect(text).not.toContain("Can I connect");
    expect(prompts(facts({ site: "o/r", database: { ...store, connectable: false } })).map(({ label }) => label)).not.toContain("Connect database");
  });
});
