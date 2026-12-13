"use client";

import Link from "next/link";
import { importManualEvidenceAction } from "@/app/actions";
import { Button, Field, Notice } from "@/components/ui";
import { useActionState } from "react";

const KINDS = [
  ["project", "Project"],
  ["role", "Job or role"],
  ["article", "Article, post or talk"],
  ["publication", "Publication"],
  ["certification", "Certificate"],
  ["achievement", "Award or achievement"],
];

const SOURCES = [
  ["manual", "Somewhere else"],
  ["linkedin", "LinkedIn"],
  ["hashnode", "Hashnode"],
  ["devpost", "Devpost"],
  ["notion", "Notion"],
  ["gdrive", "Google Drive"],
  ["youtube", "YouTube"],
];

export function ManualImportForm() {
  const [state, action, pending] = useActionState(
    async (_prev: { error?: string; ok?: boolean; autoPublished?: boolean } | null, formData: FormData) =>
      importManualEvidenceAction(formData),
    null
  );

  return (
    <form action={action} className="grid max-w-lg gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Field name="title" label="Title" required />
      </div>
      <label className="block text-sm">
        What is it?
        <select name="kind" className="input" defaultValue="project">
          {KINDS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        Where is it from?
        <select name="sourceLabel" className="input" defaultValue="manual">
          {SOURCES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className="sm:col-span-2">
        <Field name="url" label="Link" type="url" placeholder="https://" />
      </div>
      <div className="sm:col-span-2">
        <Field name="summary" label="Description" textarea />
      </div>
      <Field name="issuer" label="Organisation (optional)" />
      <Field name="date" label="Date (optional)" type="date" />
      <div className="space-y-3 sm:col-span-2">
        {state?.error ? <Notice tone="bad">{state.error}</Notice> : null}
        {state?.ok ? (
          state.autoPublished ? (
            <Notice>Added to your portfolio.</Notice>
          ) : (
            <Notice>
              Saved.{" "}
              <Link href="/app" className="link">
                Review it
              </Link>
            </Notice>
          )
        ) : null}
        <Button type="submit" disabled={pending}>
          {pending ? "Adding…" : "Add"}
        </Button>
      </div>
    </form>
  );
}
