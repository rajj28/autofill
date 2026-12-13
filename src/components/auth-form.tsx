"use client";

import Link from "next/link";
import { useActionState } from "react";
import { signInAction, signUpAction } from "@/app/actions";
import { Button, Field, Notice } from "@/components/ui";
import { APP_NAME } from "@/lib/brand";
import { authPageHref, type WorkspaceView } from "@/lib/workspace";

type State = { error?: string } | null;

/** Sign-in and sign-up are one form: the only differences are the name field and the wording. */
export function AuthPage({
  mode,
  setup,
  view,
  note,
  error,
}: {
  mode: "login" | "signup";
  setup?: string;
  view?: WorkspaceView;
  note?: string;
  error?: string;
}) {
  const signup = mode === "signup";
  const [state, action, pending] = useActionState<State, FormData>(
    async (_prev, formData) => (await (signup ? signUpAction : signInAction)(formData)) ?? null,
    null,
  );
  const message = state?.error ?? error;

  return (
    <main className="mx-auto max-w-sm px-5 pt-5 pb-16">
      <Link href="/" className="font-semibold">
        {APP_NAME}
      </Link>
      <h1 className="mt-16 sm:mt-24">{signup ? "Create an account" : "Sign in"}</h1>
      {note ? <p className="mt-1 text-soft">{note}</p> : null}
      <form action={action} className="panel mt-5">
        <div className="space-y-4 py-5">
          {setup ? <input type="hidden" name="setup" value={setup} /> : null}
          {view ? <input type="hidden" name="workspaceView" value={view} /> : null}
          {signup ? <Field name="name" label="Name" autoComplete="name" /> : null}
          <Field name="email" label="Email" type="email" autoComplete="email" required />
          <Field
            name="password"
            label="Password"
            type="password"
            autoComplete={signup ? "new-password" : "current-password"}
            required
            minLength={signup ? 8 : undefined}
            hint={signup ? "At least 8 characters." : undefined}
          />
          {message ? <Notice tone="bad">{message}</Notice> : null}
          <Button type="submit" disabled={pending}>
            {signup ? (pending ? "Creating account…" : "Create account") : pending ? "Signing in…" : "Sign in"}
          </Button>
        </div>
      </form>
      <p className="mt-8 text-sm text-soft">
        {signup ? "Already have an account? " : "New here? "}
        <Link href={authPageHref(signup ? "login" : "signup", { setup, view })} className="link text-ink">
          {signup ? "Sign in" : "Create an account"}
        </Link>
      </p>
    </main>
  );
}
