"use client";

import { connectSiteAction, disconnectSiteAction, publishSiteNowAction } from "@/app/actions";
import { ContentScanner } from "@/components/content-scanner";
import { Button, Field, Notice } from "@/components/ui";
import { timeAgo } from "@/lib/format";
import type { PortfolioStudy } from "@/lib/site/study";
import Link from "next/link";
import { useActionState, useState, useTransition } from "react";

type Target = {
  owner: string;
  repo: string;
  branch: string;
  filePath: string;
  mode: string;
  strategy: string;
  websiteUrl: string | null;
  hasToken: boolean;
  study: PortfolioStudy | null;
  lastPublishedAt: Date | null;
  lastCommitUrl: string | null;
  lastError: string | null;
  testMode: boolean;
};

type GithubApp = { enabled: boolean; installedAs: string | null };

export function SiteRepoForm({
  target,
  githubApp,
  onboarding = false,
  automatic = false,
}: {
  target: Target | null;
  githubApp: GithubApp;
  onboarding?: boolean;
  automatic?: boolean;
}) {
  const [editing, setEditing] = useState(!target);
  if (target && !editing) return <ConnectedSite target={target} onEdit={() => setEditing(true)} />;

  // Nothing else on the form matters until the app can reach the repository.
  if (githubApp.enabled && !githubApp.installedAs && !target) {
    return (
      <div className="mt-3 space-y-3">
        <Button href="/api/integrations/github-app/start">Choose repository on GitHub</Button>
        <details>
          <summary className="w-fit text-sm text-soft">Use an access token instead</summary>
          <SiteFields target={null} onboarding={onboarding} automatic={automatic} githubApp={githubApp} />
        </details>
      </div>
    );
  }
  return (
    <SiteFields
      target={target}
      onboarding={onboarding}
      automatic={automatic}
      githubApp={githubApp}
      onClose={target ? () => setEditing(false) : undefined}
    />
  );
}

function SiteFields({
  target,
  githubApp,
  onboarding,
  automatic,
  onClose,
}: {
  target: Target | null;
  githubApp: GithubApp;
  onboarding: boolean;
  automatic: boolean;
  onClose?: () => void;
}) {
  const [strategy, setStrategy] = useState(target?.strategy ?? "study");
  const [state, action, pending] = useActionState(
    async (_prev: { error?: string; ok?: boolean } | null, formData: FormData) => {
      const result = await connectSiteAction(formData);
      if (result.ok) onClose?.();
      return result;
    },
    null
  );

  return (
    <form action={action} className="mt-3 max-w-md space-y-3">
      <Field
        name="repo"
        label="Repository"
        required
        autoComplete="off"
        placeholder="your-name/your-site"
        defaultValue={target ? `${target.owner}/${target.repo}` : undefined}
        hint={
          githubApp.installedAs ? (
            <>
              Not working?{" "}
              <a className="link" href="/api/integrations/github-app/start">
                Change which repositories {githubApp.installedAs} shares
              </a>
            </>
          ) : undefined
        }
      />
      {githubApp.installedAs ? null : (
        <Field
          name="token"
          label={target?.hasToken ? "GitHub token (leave blank to keep the current one)" : "GitHub token"}
          type="password"
          required={!target?.hasToken}
          autoComplete="off"
          placeholder="github_pat_…"
          hint={
            <>
              <a
                className="link"
                href="https://github.com/settings/personal-access-tokens/new"
                target="_blank"
                rel="noreferrer"
              >
                Create a fine-grained token
              </a>{" "}
              for this one repository, with Contents and Pull requests set to “Read and write”. It’s stored encrypted.
            </>
          }
        />
      )}

      {onboarding ? (
        <>
          <input type="hidden" name="strategy" value="study" />
          <input type="hidden" name="mode" value="commit" />
          <p className="text-sm text-soft">
            {automatic
              ? "I’ll add your strongest new work to this repository myself and tell you each time. I only add entries, never change yours, and you can undo any of them. "
              : "I’ll ask you before adding anything. "}
            <Link href="/app/settings" className="link">
              Change this
            </Link>
          </p>
        </>
      ) : (
        <>
          <label className="block text-sm">
            How changes are sent
            <select name="mode" defaultValue={target?.mode || "pr"} className="input">
              <option value="pr">Open a pull request</option>
              <option value="commit">Commit straight to the branch</option>
            </select>
          </label>
          <details className="text-sm" open={strategy !== "study"}>
            <summary className="w-fit text-soft">More options</summary>
            <div className="mt-3 space-y-3">
              <Field name="branch" label="Branch" placeholder="Default branch" defaultValue={target?.branch} />
              <Field
                name="websiteUrl"
                label="Website address"
                placeholder="example.com"
                defaultValue={target?.websiteUrl ?? undefined}
              />
              <label className="block">
                Where new work goes
                <select
                  name="strategy"
                  value={strategy}
                  onChange={(event) => setStrategy(event.target.value)}
                  className="input"
                >
                  <option value="study">The sections my site already has</option>
                  <option value="append">One content file I choose</option>
                  <option value="file">A separate JSON file, which I’ll read myself</option>
                </select>
              </label>
              {strategy !== "study" ? (
                <Field
                  name="filePath"
                  label="File"
                  placeholder="data/portfolio.json"
                  defaultValue={target?.filePath || "data/portfolio.json"}
                />
              ) : null}
            </div>
          </details>
        </>
      )}

      {state?.error ? <Notice tone="bad">{state.error}</Notice> : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Reading your site…" : target ? "Save" : "Connect website"}
        </Button>
        {onClose ? (
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function ConnectedSite({ target, onEdit }: { target: Target; onEdit: () => void }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ message?: string; url?: string; error?: string } | null>(null);

  function publish() {
    start(async () => {
      setResult(null);
      try {
        setResult(await publishSiteNowAction());
      } catch {
        setResult({ error: "The update didn’t finish. Try again in a minute." });
      }
    });
  }

  return (
    <div className="space-y-3">
      <div>
        <p>
          <a href={`https://github.com/${target.owner}/${target.repo}`} target="_blank" rel="noreferrer" className="link">
            {target.owner}/{target.repo}
          </a>{" "}
          <span className="text-soft">({target.branch})</span>
        </p>
        <p className="text-sm text-soft">
          {target.testMode
            ? "Test mode: changes are worked out but never sent."
            : target.mode === "pr"
              ? "Each change opens a pull request."
              : "Changes are committed to the branch."}{" "}
          {target.lastPublishedAt ? `Last updated ${timeAgo(target.lastPublishedAt)}.` : "Nothing sent yet."}{" "}
          {target.lastCommitUrl ? (
            <a href={target.lastCommitUrl} target="_blank" rel="noreferrer" className="link">
              See change
            </a>
          ) : null}
        </p>
      </div>
      {target.lastError ? <Notice tone="bad">{target.lastError}</Notice> : null}
      {target.strategy !== "study" ? (
        <ContentScanner currentPath={target.filePath} strategy={target.strategy} />
      ) : target.study ? (
        <StudySummary study={target.study} />
      ) : null}
      {result?.error ? <Notice tone="bad">{result.error}</Notice> : null}
      {result?.message ? (
        <Notice>
          {result.message}{" "}
          {result.url ? (
            <a href={result.url} target="_blank" rel="noreferrer" className="link">
              Open
            </a>
          ) : null}
        </Notice>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" disabled={pending} onClick={publish}>
          {pending ? "Working…" : "Update website now"}
        </Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={onEdit}>
          Change
        </Button>
        <Button
          type="button"
          variant="danger"
          disabled={pending}
          onClick={() => start(async () => void (await disconnectSiteAction()))}
        >
          Disconnect
        </Button>
      </div>
    </div>
  );
}

/** What was found in the repository, and whether each place can take new entries. */
function StudySummary({ study }: { study: PortfolioStudy }) {
  if (!study.destinations.length && !study.backends?.length) {
    return (
      <Notice tone="bad">
        No list of projects or articles was found in this repository, so nothing can be added to it yet.
      </Notice>
    );
  }
  return (
    <details className="text-sm">
      <summary className="w-fit text-soft">What was found in your site</summary>
      <ul className="mt-2 space-y-1">
        {study.destinations.map((place) => {
          const full = place.capacity !== undefined && place.entries.length >= place.capacity;
          // Only places the agent read and confirmed are written to; pattern finds wait for its check.
          const status = full ? " (full)" : place.confirmed ? "" : study.scouts?.[place.section] ? " (not used)" : " (not checked yet)";
          return (
            <li key={`${place.path}:${place.binding ?? ""}`}>
              <span className="capitalize">{place.section}</span>, {place.entries.length}{" "}
              {place.entries.length === 1 ? "entry" : "entries"} in{" "}
              <code className="text-[13px] break-all">{place.path}</code>
              <span className="text-soft">{status}</span>
            </li>
          );
        })}
        {study.backends?.map(({ name }) => (
          <li key={name}>Some content comes from {name}, which can’t be updated from here.</li>
        ))}
      </ul>
    </details>
  );
}
