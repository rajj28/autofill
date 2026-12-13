import { delivered, news, type AgentReply, type Snapshot } from "./workspace-agent";

export type Turn = { from: "me"; text: string } | ({ from: "agent" } & AgentReply);
type Saved = { turns: Turn[]; seen: Snapshot | null };

const EMPTY: Saved = { turns: [], seen: null };
const KEEP = 40;

/**
 * The conversation, kept for this browser tab. Connecting GitHub leaves the
 * site and comes back, and the thread has to survive that.
 */
export function chatStore(userId: string) {
  const key = `agent-chat:${userId}`;
  const listeners = new Set<() => void>();
  let saved: Saved | null = null;

  const read = (): Saved => {
    if (saved) return saved;
    try {
      const value = JSON.parse(sessionStorage.getItem(key) ?? "null") as Saved | null;
      saved = value && Array.isArray(value.turns) ? value : EMPTY;
    } catch {
      saved = EMPTY;
    }
    return saved;
  };
  const write = (next: Saved) => {
    saved = { ...next, turns: next.turns.slice(-KEEP) };
    try {
      sessionStorage.setItem(key, JSON.stringify(saved));
    } catch {
      // Storage is full or blocked: the thread still works until the tab reloads.
    }
    listeners.forEach((listener) => listener());
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    read,
    empty: () => EMPTY,
    add: (turn: Turn) => write({ ...read(), turns: [...read().turns, turn] }),
    clear: () => write({ ...read(), turns: [] }),
    /**
     * Adds a message for anything that changed since the last time this ran.
     * An empty thread needs none: its opening message is always current.
     */
    observe(now: Snapshot) {
      const { turns, seen } = read();
      if (JSON.stringify(seen) === JSON.stringify(now)) return;
      const messages = seen
        ? [...(turns.length ? news(seen, now).map((text) => ({ text })) : []), ...delivered(seen, now)]
        : [];
      write({ seen: now, turns: [...turns, ...messages.map((message) => ({ from: "agent" as const, ...message }))] });
    },
  };
}
