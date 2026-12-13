"use client";

import { updateProfileAction } from "@/app/actions";
import { Button, Field, Notice } from "@/components/ui";
import { useActionState } from "react";

type Profile = {
  name: string | null;
  slug: string;
  headline: string | null;
  bio: string | null;
  targetRole: string | null;
  location: string | null;
  publicPortfolio: boolean;
};

export function ProfileForm({ user }: { user: Profile }) {
  const [state, action, pending] = useActionState(
    async (_prev: { error?: string; ok?: boolean } | null, formData: FormData) => updateProfileAction(formData),
    null
  );

  return (
    <form action={action} className="space-y-4">
      <Field name="name" label="Name" autoComplete="name" defaultValue={user.name || ""} />
      <Field name="headline" label="Headline" defaultValue={user.headline || ""} placeholder="Backend engineer" />
      <Field name="bio" label="About you" textarea defaultValue={user.bio || ""} />
      <Field name="location" label="Location" defaultValue={user.location || ""} />
      <Field
        name="targetRole"
        label="Job you’re aiming for"
        defaultValue={user.targetRole || ""}
        hint="Work that fits this role is suggested first."
      />
      <Field name="slug" label="Public page address" defaultValue={user.slug} hint={`/p/${user.slug}`} />
      <label className="flex items-center gap-2">
        <input type="checkbox" name="publicPortfolio" defaultChecked={user.publicPortfolio} />
        Anyone can see my public page
      </label>
      {state?.error ? <Notice tone="bad">{state.error}</Notice> : null}
      {state?.ok ? <Notice>Saved.</Notice> : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
