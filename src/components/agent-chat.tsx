"use client";

import { ArrowUp, Check } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { undoAdditionAction } from "@/app/actions";
import { askAgentAction } from "@/app/agent-action";
import { ReviewButtons } from "@/components/review-buttons";
import { SourceIcon } from "@/components/source-icon";
import { chatStore } from "@/lib/agent/chat-store";
import { opening, prompts, snapshot, type AgentAction, type AgentCard, type AgentReply, type Facts } from "@/lib/agent/workspace-agent";

/**
 * `children` is what the agent shows under its first message: setup, or the
 * best items to review. It is rendered on the server from live data.
 */
export function AgentChat({
  userId,
  facts,
  pendingIds,
  children,
}: {
  userId: string;
  facts: Facts;
  pendingIds: string[];
  children?: ReactNode;
}) {
  const store = useMemo(() => chatStore(userId), [userId]);
  const { turns } = useSyncExternalStore(store.subscribe, store.read, store.empty);
  const [text, setText] = useState("");
  const [thinking, setThinking] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const shown = useRef(0);

  useEffect(() => store.observe(snapshot(facts)), [store, facts]);

  useEffect(() => {
    if (turns.length > shown.current || thinking) end.current?.scrollIntoView({ block: "end" });
    shown.current = turns.length;
  }, [turns.length, thinking]);

  async function say(message: string, reply: () => Promise<AgentReply>) {
    if (thinking) return;
    store.add({ from: "me", text: message });
    setThinking(true);
    try {
      const { text, cards, actions } = await reply();
      store.add({ from: "agent", text, cards, actions });
    } catch {
      store.add({ from: "agent", text: "I couldn’t answer that just now. Try again in a moment." });
    } finally {
      setThinking(false);
    }
  }
  async function send(message: string) {
    const question = message.trim();
    if (!question || thinking) return;
    setText("");
    const history = turns.slice(-6).map(({ from, text }) => ({ from, text }));
    await say(question, () => askAgentAction(question, history));
  }
  const act = (action: AgentAction) => {
    if ("ask" in action) void send(action.ask);
    if ("undo" in action) void say(action.label, () => undoAdditionAction(action.undo));
  };

  return (
    <div className="flex flex-1 flex-col">
      <h1 className="sr-only">Agent</h1>
      <div role="log" aria-label="Conversation" className="flex-1 space-y-3">
        <Bubble>{opening(facts)}</Bubble>
        {children}
        {turns.map((turn, index) =>
          turn.from === "me" ? (
            <p
              key={index}
              className="ml-auto w-fit max-w-[80%] rounded-[20px] rounded-br-md bg-accent px-4 py-2.5 break-words whitespace-pre-line text-white"
            >
              {turn.text}
            </p>
          ) : (
            <div key={index} className="space-y-3">
              <Bubble>{turn.text}</Bubble>
              {turn.cards?.length ? (
                <ul className="panel">
                  {turn.cards.map((card) => (
                    <Card key={card.id} card={card} open={pendingIds.includes(card.id)} />
                  ))}
                </ul>
              ) : null}
              {turn.actions?.length ? <Chips actions={turn.actions} onAct={act} disabled={thinking} /> : null}
            </div>
          ),
        )}
        {thinking ? (
          <Bubble>
            <span className="text-soft">Looking…</span>
          </Bubble>
        ) : null}
      </div>

      <div className="mt-8 mb-3">
        <Chips actions={prompts(facts)} onAct={act} disabled={thinking} />
      </div>
      <div ref={end} className="scroll-mb-24" />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void send(text);
        }}
        className="glass sticky bottom-4 z-10 flex items-center gap-2 rounded-full py-1.5 pr-1.5 pl-5"
      >
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={500}
          aria-label="Message the agent"
          placeholder={
            facts.sources.length ? `Ask about your ${facts.sources[0].name} work` : "Ask me anything about setting up"
          }
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent py-2 text-base outline-none placeholder:text-soft sm:text-[15px]"
        />
        <button
          aria-label="Send"
          disabled={thinking || !text.trim()}
          className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-white"
        >
          <ArrowUp size={18} strokeWidth={2.25} aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}

function Bubble({ children }: { children: ReactNode }) {
  return (
    <div className="w-fit max-w-[88%] rounded-[20px] rounded-bl-md border border-white bg-white/75 px-4 py-2.5 break-words whitespace-pre-line shadow-soft">
      {children}
    </div>
  );
}

function Chips({
  actions,
  onAct,
  disabled,
}: {
  actions: AgentAction[];
  onAct: (action: AgentAction) => void;
  disabled: boolean;
}) {
  const className =
    "inline-flex min-h-8 items-center rounded-full border border-white bg-white/75 px-3.5 py-1 text-sm text-accent shadow-soft hover:bg-white";
  return (
    <div className="flex flex-wrap gap-2 empty:hidden">
      {actions.map((action) =>
        "href" in action ? (
          <Link
            key={action.label}
            href={action.href}
            prefetch={action.href.startsWith("/api/") ? false : undefined}
            className={className}
          >
            {action.label}
          </Link>
        ) : (
          <button
            key={action.label}
            type="button"
            disabled={disabled}
            onClick={() => onAct(action)}
            className={className}
          >
            {action.label}
          </button>
        ),
      )}
    </div>
  );
}

function Card({ card, open }: { card: AgentCard; open: boolean }) {
  return (
    <li className="py-4 break-words">
      <h2 className="text-[15px]">{card.title}</h2>
      <p className="flex items-center gap-1.5 text-[13px] text-soft">
        <SourceIcon type={card.source} size={13} />
        {card.meta}
      </p>
      {card.text ? <p className="mt-1.5 line-clamp-3">{card.text}</p> : null}
      {open ? (
        <ReviewButtons id={card.id} />
      ) : (
        <p className="mt-2 flex items-center gap-1.5 text-sm text-soft">
          <Check size={14} aria-hidden="true" /> Already decided
        </p>
      )}
    </li>
  );
}
