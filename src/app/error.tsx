"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui";

/**
 * Segment-level error boundary. In production Next replaces a server error's
 * message with a digest, so the digest is what we surface — it is the only
 * thing that ties a user report back to a server log line.
 */
export default function Error({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(JSON.stringify({ level: "error", message: "client_boundary", digest: error.digest }));
  }, [error]);

  return (
    <main className="mx-auto max-w-md px-5 py-24">
      <h1>This page didn’t load</h1>
      <p className="mt-1 mb-6 text-soft">
        Try again. If it keeps happening, something is wrong on our side.
        {error.digest ? ` (Reference ${error.digest})` : ""}
      </p>
      <Button type="button" onClick={() => retry()}>
        Try again
      </Button>
    </main>
  );
}
