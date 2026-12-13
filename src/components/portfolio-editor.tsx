"use client";

import { updatePortfolioItemAction } from "@/app/actions";
import { Button, Field, Notice } from "@/components/ui";
import { useActionState } from "react";

type Item = {
  id: string;
  title: string;
  summary: string;
  description: string;
  role: string | null;
  impact: string | null;
  published: boolean;
};

export function PortfolioEditor({ item }: { item: Item }) {
  const [state, action, pending] = useActionState(
    async (_prev: { ok?: boolean; error?: string } | null, formData: FormData) => updatePortfolioItemAction(formData),
    null
  );

  return (
    <form action={action} className="mt-3 mb-2 max-w-lg space-y-3">
      <input type="hidden" name="id" value={item.id} />
      <Field name="title" label="Title" defaultValue={item.title} />
      <Field name="summary" label="Short summary" defaultValue={item.summary} />
      <Field name="description" label="Description" textarea defaultValue={item.description} />
      <Field name="role" label="Your role (optional)" defaultValue={item.role || ""} />
      <Field name="impact" label="Result (optional)" defaultValue={item.impact || ""} />
      <label className="flex items-center gap-2">
        <input type="checkbox" name="published" defaultChecked={item.published} />
        Show this on my portfolio
      </label>
      {state?.error ? <Notice tone="bad">{state.error}</Notice> : null}
      {state?.ok ? <Notice>Saved.</Notice> : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
