"use client";

import { draftLinkedInPostAction, shareToLinkedInAction } from "@/app/actions";
import { Button, Notice } from "@/components/ui";
import { useState, useTransition } from "react";

const MAX = 3000;

type Props = {
  portfolioItemId: string;
  needsReconnect: boolean;
  alreadySharedUrl: string | null;
};

/**
 * Explicit share control.
 *
 * The member opens the composer, sees the exact text that will be published,
 * edits it, and presses Post. There is no path in this component that publishes
 * without that confirmation — posting to someone's LinkedIn feed is public and
 * effectively irreversible, so it is never automatic.
 */
export function LinkedInShare({ portfolioItemId, needsReconnect, alreadySharedUrl }: Props) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [visibility, setVisibility] = useState<"PUBLIC" | "CONNECTIONS">("PUBLIC");
  const [error, setError] = useState<string | null>(null);
  const [postedUrl, setPostedUrl] = useState(alreadySharedUrl);
  const [pending, start] = useTransition();

  if (needsReconnect) {
    return (
      <p>
        <a href="/api/integrations/linkedin/start" className="link">
          Reconnect LinkedIn
        </a>{" "}
        to share this.
      </p>
    );
  }

  function openComposer() {
    setError(null);
    setOpen(true);
    if (text) return;
    start(async () => {
      const result = await draftLinkedInPostAction(portfolioItemId);
      if ("error" in result && result.error) setError(result.error);
      else if ("text" in result && result.text) setText(result.text);
    });
  }

  function publish() {
    setError(null);
    start(async () => {
      const result = await shareToLinkedInAction(portfolioItemId, text, visibility);
      if (result.error) setError(result.error);
      else if (result.postUrl) {
        setPostedUrl(result.postUrl);
        setOpen(false);
      }
    });
  }

  if (!open) {
    return (
      <div className="flex gap-4 text-soft">
        <button type="button" onClick={openComposer} className="hover:text-ink">
          {postedUrl ? "Share on LinkedIn again" : "Share on LinkedIn"}
        </button>
        {postedUrl ? (
          <a href={postedUrl} target="_blank" rel="noreferrer" className="link">
            See your post
          </a>
        ) : null}
      </div>
    );
  }

  const remaining = MAX - text.length;
  return (
    <div className="max-w-lg space-y-3">
      <label className="block">
        Your LinkedIn post
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="input min-h-40"
          placeholder={pending ? "Writing a draft…" : undefined}
        />
        <span className={`mt-1 block text-[13px] ${remaining < 0 ? "text-bad" : "text-soft"}`}>
          {remaining < 0 ? `${-remaining} characters too long` : `${remaining} characters left`}
        </span>
      </label>
      <label className="block w-fit">
        Who can see it
        <select
          value={visibility}
          onChange={(event) => setVisibility(event.target.value as "PUBLIC" | "CONNECTIONS")}
          className="input"
        >
          <option value="PUBLIC">Anyone</option>
          <option value="CONNECTIONS">Connections only</option>
        </select>
      </label>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div className="flex gap-2">
        <Button type="button" onClick={publish} disabled={pending || !text.trim() || remaining < 0}>
          {pending ? "Working…" : "Post"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
