import { workspaceHref } from "../workspace";

/**
 * What the workspace agent knows and how it talks about it.
 *
 * Everything here is a pure function of facts read from the database, so the
 * agent can only describe connections and findings that exist. It shares no
 * state with the public portfolio assistant in portfolio-agent.ts.
 */

export type SourceState = "waiting" | "checking" | "failing" | "ok";
export type SourceFact = { id: string; type: string; name: string; account: string; state: SourceState; checked: string | null };
export type Facts = {
  firstName: string | null;
  /** owner/repo of the connected website. */
  site: string | null;
  /** Why nothing can be added to the website, when that is the case. */
  blocked: string | null;
  sources: SourceFact[];
  /** Recommended items waiting for a decision. */
  suggested: number;
  added: number;
  /** The agent adds strong work itself instead of asking. */
  automatic: boolean;
  /** Waiting items it will add itself over the next days. */
  lined: number;
  /** The last change to the website, or in test mode the change that would have been made. */
  delivery: { id: string; text: string; url: string | null; items: { id: string; title: string }[] } | null;
  /** Work added to the website with details the owner still has to fill in. */
  missing?: { title: string; fields: string[] }[];
  /** The database the website's code keeps its projects in, and whether the owner let Provenance read it. */
  database?: { name: string; table: string | null; connectable: boolean; connected: boolean; problem: string | null } | null;
};

export type AgentAction = { label: string } & ({ href: string } | { ask: string } | { undo: string });
export type AgentCard = { id: string; source: string; title: string; meta: string; text: string };
export type AgentReply = { text: string; cards?: AgentCard[]; actions?: AgentAction[] };

export function list(words: string[]) {
  const unique = [...new Set(words)];
  return unique.length < 2 ? (unique[0] ?? "") : `${unique.slice(0, -1).join(", ")} and ${unique.at(-1)}`;
}

const things = (count: number) => (count === 1 ? "1 thing looks" : `${count} things look`);
/** What automatic mode says about work it hasn’t added. */
const later = ({ suggested, lined }: Pick<Facts, "suggested" | "lined">) => {
  const unsure = suggested - lined;
  return [
    lined ? ` ${lined} more ${lined === 1 ? "is" : "are"} good enough to add. I do a few a day, best first.` : "",
    unsure > 0 ? ` I left ${unsure} out because I wasn’t sure enough.` : "",
  ].join("");
};
const named = (sources: SourceFact[]) => list(sources.map(({ name }) => name));
const described = (sources: SourceFact[]) => list(sources.map(({ name, account }) => `${name} (${account})`));

/** The first message: always the current situation, never a generic greeting. */
/** Tells the owner, in the chat, which details are still placeholders on their website. */
export function missingNote({ missing, delivery }: { missing?: Facts["missing"]; delivery?: { url: string | null } | null }): string {
  if (!missing?.length) return "";
  const list = missing.map(({ title, fields }) => `${title} (${fields.join(", ")})`).join("; ");
  return ` I couldn’t find everything for ${list}, so ${missing.length === 1 && missing[0].fields.length === 1 ? "that spot is" : "those spots are"} marked “TODO: add …”. ${delivery?.url ? "Fill them in on GitHub before you merge." : "Fill them in when you can."}`;
}

/** Asks the owner, in the chat, for permission to read the database their website keeps its projects in. */
export function databaseNote({ database }: Pick<Facts, "database">): string {
  if (!database) return "";
  if (database.connected) return database.problem ? ` I couldn’t read your ${database.name} database just now: ${database.problem}` : "";
  const where = `${database.name}${database.table ? ` (the ${database.table} table)` : ""}`;
  return database.connectable
    ? ` Your website keeps its projects in ${where}, not only in its files. Can I connect to it? I’ll only read it, to see which projects are already there.`
    : ` Your website keeps its projects in ${where}. I can’t read that yet, so I add projects only to its files.`;
}

export function opening(facts: Facts): string {
  return greeting(facts) + missingNote(facts) + databaseNote(facts);
}

function greeting(facts: Facts): string {
  const { firstName, site, blocked, sources, suggested, automatic, lined } = facts;
  const checking = sources.filter(({ state }) => state === "checking");
  const failing = sources.filter(({ state }) => state === "failing");
  const ok = sources.filter(({ state }) => state === "ok");
  const waiting = suggested && !automatic ? ` ${things(suggested)} worth adding.` : "";

  if (!sources.length && !site) {
    return `Hi${firstName ? ` ${firstName}` : ""}. I keep your portfolio up to date. Show me your website’s repository and where you publish your work, and I’ll ${automatic ? "add what’s missing" : "find what’s missing"}.${waiting}`;
  }
  if (site && blocked) return `I can read ${site}, but I can’t add to it: ${blocked}. If your website is built from another repository, connect that one.${waiting}`;
  if (!sources.length) {
    return `I can see your website, ${site}. Connect GitHub next, so I can find work that isn’t on it yet.${waiting}`;
  }
  if (checking.length) return `I’m reading ${described(checking)} now. I’ll message you here when I’m done.${waiting}`;
  if (failing.length) return `I couldn’t read ${named(failing)}. Reconnecting usually fixes it.${waiting}`;
  if (!site) {
    return `${described(sources)} ${sources.length === 1 ? "is" : "are"} connected. Now I need the repository your website is built from, so I know what’s already there.${waiting}`;
  }
  if (automatic) return `${lined ? "" : "You’re up to date. "}I’ve checked ${named(ok)} against ${site}.${later(facts)}`;
  if (suggested) return `I’ve checked ${named(ok)} against ${site}.${waiting}`;
  return `You’re up to date. I’ve checked ${named(ok)} and there’s nothing new to add to ${site}.`;
}

/** Short prompts that make sense right now. */
export function prompts({ site, blocked, sources, suggested, automatic, lined, delivery, missing, database }: Facts): AgentAction[] {
  const broken = sources.find(({ state }) => state === "failing");
  const github = sources.find(({ type }) => type === "github");
  return [
    ...(missing?.length && delivery?.url ? [{ label: "Fill in missing details", href: delivery.url }] : []),
    ...(database?.connectable && (!database.connected || database.problem)
      ? [{ label: database.connected ? "Fix database" : "Connect database", href: workspaceHref("sources", { setup: "website" }) }]
      : []),
    ...(broken ? [{ label: `Fix ${broken.name}`, href: workspaceHref("sources", { setup: broken.type }) }] : []),
    ...(blocked ? [{ label: "Change website", href: workspaceHref("sources", { setup: "website" }) }] : []),
    ...(automatic && lined ? [{ label: "What’s next?", ask: "What’s next?" }] : []),
    ...(suggested && !automatic ? [{ label: "What should I add?", ask: "What should I add?" }] : []),
    ...(delivery?.items.length ? [{ label: "Undo the last change", ask: "Undo the last change" }] : []),
    ...(sources.length ? [{ label: "Check for new work", ask: "Check for new work" }] : []),
    ...(github || !site ? [] : [{ label: "Connect GitHub", ask: "Connect GitHub" }]),
    ...(site ? [{ label: "What’s on my website?", ask: "What’s on my website?" }] : []),
    ...(sources.length ? [] : [{ label: "What can you do?", ask: "What can you do?" }]),
  ].slice(0, 4);
}

export type Snapshot = Pick<Facts, "site" | "blocked" | "suggested" | "automatic" | "lined" | "delivery"> & { sources: Pick<SourceFact, "id" | "name" | "account" | "state">[] };

export const snapshot = ({ site, blocked, suggested, automatic, lined, sources, delivery }: Facts): Snapshot => ({
  site,
  blocked,
  suggested,
  automatic,
  lined,
  delivery,
  sources: sources.map(({ id, name, account, state }) => ({ id, name, account, state })),
});

/** Confirms a website change. Unlike other news, the opening message never covers this. */
export function delivered(before: Snapshot, now: Snapshot): AgentReply[] {
  if (!now.delivery || now.delivery.id === before.delivery?.id) return [];
  const { text, url, items } = now.delivery;
  const actions: AgentAction[] = [
    ...(url ? [{ label: "See the change", href: url }] : []),
    ...items.slice(0, 5).map(({ id, title }) => ({ label: `Undo ${title}`, undo: id })),
  ];
  return [{ text, ...(actions.length ? { actions } : {}) }];
}

/** What changed since the person last looked, as messages the agent sends unprompted. */
export function news(before: Snapshot, now: Snapshot): string[] {
  const messages: string[] = [];
  const changed = now.delivery?.id !== before.delivery?.id;
  // In automatic mode the additions themselves arrive as their own message.
  const result = (nothing: string) =>
    now.automatic
      ? later(now) || (changed ? "" : ` ${nothing}`)
      : now.suggested ? ` ${things(now.suggested)} worth adding.` : ` ${nothing}`;
  if (now.site && now.site !== before.site) {
    messages.push(`Your website is connected: ${now.site}.${now.blocked ? ` I can’t add to it, though: ${now.blocked}.` : ""}`);
  }
  for (const source of now.sources) {
    const was = before.sources.find(({ id }) => id === source.id);
    if (!was) {
      const next = {
        waiting: now.site ? "" : " I’ll read it as soon as your website is connected too.",
        checking: " I’m reading it now.",
        failing: " I couldn’t read it yet, though. Try reconnecting it in Sources.",
        ok: result("I’ve read it and found nothing to add yet."),
      }[source.state];
      messages.push(`${source.name} is connected as ${source.account}.${next}`);
    } else if (was.state !== source.state) {
      if (source.state === "failing") messages.push(`I couldn’t read ${source.name}. Try reconnecting it in Sources.`);
      if (source.state === "checking" && was.state === "waiting") messages.push(`I’m reading ${source.name} now.`);
      if (source.state === "ok") {
        messages.push(`I’ve finished checking ${source.name}.${result("Nothing new to add.")}`);
      }
    }
  }
  return messages;
}


/** The titles a message names. Very short ones ("DO") must match their capitals, or every "do" would count. */
export function mentioned<T extends { title: string }>(message: string, items: T[]): T[] {
  const words = (text: string) => ` ${text.replace(/[’']/g, "").replace(/[^\p{L}\p{N}+#]+/gu, " ").trim()} `;
  const said = words(message);
  const found = items.filter(({ title }) => {
    const name = words(title);
    return name.trim() && (name.length <= 5 && name !== name.toLowerCase() ? said.includes(name) : said.toLowerCase().includes(name.toLowerCase()));
  });
  // "Autofill Extension" is not also "Autofill".
  return found.filter((item) => !found.some((other) => other.title.length > item.title.length && words(other.title).toLowerCase().includes(words(item.title).toLowerCase())));
}
