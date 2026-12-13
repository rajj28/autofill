"use client";

import { disconnectSourceAction, syncNowInlineAction } from "@/app/actions";
import { Button, Notice } from "@/components/ui";
import { useState, useTransition } from "react";

export function ConnectionControls({ id }: { id: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run(fn: () => Promise<{ error?: string } | void>) {
    setError(null);
    start(async () => {
      try {
        const result = await fn();
        if (result?.error) setError(result.error);
      } catch {
        setError("That didn’t work. Try again in a minute.");
      }
    });
  }

  return (
    <div className="mt-2 space-y-2">
      <div className="flex gap-2">
        <Button type="button" variant="ghost" disabled={pending} onClick={() => run(() => syncNowInlineAction(id))}>
          {pending ? "Working…" : "Check now"}
        </Button>
        <Button type="button" variant="danger" disabled={pending} onClick={() => run(() => disconnectSourceAction(id))}>
          Disconnect
        </Button>
      </div>
      {error ? <Notice tone="bad">{error}</Notice> : null}
    </div>
  );
}
