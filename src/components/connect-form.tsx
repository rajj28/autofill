"use client";

import { useActionState } from "react";
import { connectSourceAction } from "@/app/actions";
import { Button, Field, Notice } from "@/components/ui";
import type { SourceCatalogEntry } from "@/lib/sources/types";

export function ConnectForm({ source }: { source: Pick<SourceCatalogEntry, "type" | "fields"> }) {
  const [state, action, pending] = useActionState(
    async (_prev: { error?: string; ok?: boolean } | null, formData: FormData) => connectSourceAction(formData),
    null
  );

  return (
    <form action={action} className="max-w-md space-y-3">
      <input type="hidden" name="sourceType" value={source.type} />
      {source.fields.map((field) => (
        <Field
          key={field.key}
          name={field.key}
          label={field.label}
          type={field.secret ? "password" : "text"}
          placeholder={field.placeholder}
          autoComplete="off"
        />
      ))}
      {state?.error ? <Notice tone="bad">{state.error}</Notice> : null}
      {state?.ok ? <Notice>Connected. Looking for your work now.</Notice> : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Connecting…" : "Connect"}
      </Button>
    </form>
  );
}
