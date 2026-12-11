"use client";

import { connectDatabaseAction, disconnectDatabaseAction } from "@/app/actions";
import { Button, Field, Notice } from "@/components/ui";
import { timeAgo } from "@/lib/format";
import { useActionState, useTransition } from "react";

type Connected = { kind: string; table: string | null; count: number; checkedAt: Date | null; lastError: string | null };

/**
 * Shown when the site's code keeps its projects in a database. The member decides whether Provenance may read it;
 * nothing is connected without the box ticked, and nothing is ever written to it.
 */
export function SiteDatabaseForm({ store, connected }: { store: { name: string; table: string | null; connectable: boolean }; connected: Connected | null }) {
  const [state, action, pending] = useActionState(
    async (_prev: { error?: string; ok?: boolean; count?: number } | null, formData: FormData) => connectDatabaseAction(formData),
    null
  );
  const [leaving, leave] = useTransition();
  const where = `${store.name}${store.table ? ` (the ${store.table} table)` : ""}`;

  if (connected) {
    return (
      <div className="space-y-2 text-sm">
        <p className="text-soft">
          Reading {connected.table ? `the ${connected.table} table` : "your database"}: {connected.count} {connected.count === 1 ? "project" : "projects"}
          {connected.checkedAt ? `, checked ${timeAgo(connected.checkedAt)}` : ""}. Provenance only reads it.
        </p>
        {connected.lastError ? <Notice tone="bad">{connected.lastError}</Notice> : null}
        <Button type="button" variant="ghost" disabled={leaving} onClick={() => leave(async () => void (await disconnectDatabaseAction()))}>
          {leaving ? "Disconnecting…" : "Disconnect database"}
        </Button>
      </div>
    );
  }

  if (!store.connectable) {
    return (
      <p className="text-sm text-soft">
        Your site keeps its projects in {where}. Provenance can’t read that yet, so it adds projects only to your site’s files.
      </p>
    );
  }

  return (
    <details open={Boolean(state?.error)}>
      <summary className="w-fit text-sm text-soft">Your site keeps its projects in {where}. Connect it?</summary>
      <form action={action} className="mt-3 max-w-md space-y-3">
        <Field
          name="url"
          label="Connection string"
          type="password"
          required
          autoComplete="off"
          placeholder={store.name.toLowerCase().includes("mongo") ? "mongodb+srv://…" : "postgresql://…"}
          hint="Use a user that can only read, if you can. It’s stored encrypted."
        />
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="allow" required className="mt-1" />
          <span>Provenance may read this database to see which projects are on your site. It never changes anything.</span>
        </label>
        {state?.error ? <Notice tone="bad">{state.error}</Notice> : null}
        {state?.ok ? <Notice>Connected. Found {state.count} {state.count === 1 ? "project" : "projects"}.</Notice> : null}
        <Button type="submit" disabled={pending}>
          {pending ? "Reading…" : "Connect database"}
        </Button>
      </form>
    </details>
  );
}
