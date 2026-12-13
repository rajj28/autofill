"use client";

import { reviewEvidenceAction } from "@/app/actions";
import { Button, Notice } from "@/components/ui";
import { useState, useTransition } from "react";

/** What can still be done with an item: decide on it, take it off again, or add it after all. */
export function ReviewButtons({ id, status = "pending" }: { id: string; status?: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function decide(decision: "approved" | "rejected") {
    setError(null);
    start(async () => {
      try {
        const result = await reviewEvidenceAction(id, decision);
        if ("error" in result && result.error) setError(result.error);
      } catch {
        setError("That didn’t save. Try again.");
      }
    });
  }

  return (
    <div className="mt-3 space-y-2">
      <div className="flex gap-2">
        {status === "pending" ? (
          <>
            <Button type="button" disabled={pending} onClick={() => decide("approved")}>
              Add to portfolio
            </Button>
            <Button type="button" variant="ghost" disabled={pending} onClick={() => decide("rejected")}>
              Skip
            </Button>
          </>
        ) : (
          <button
            type="button"
            disabled={pending}
            onClick={() => decide(status === "approved" ? "rejected" : "approved")}
            className="link text-sm"
          >
            {pending ? "One moment…" : status === "approved" ? "Undo" : "Add after all"}
          </button>
        )}
      </div>
      {error ? <Notice tone="bad">{error}</Notice> : null}
    </div>
  );
}
