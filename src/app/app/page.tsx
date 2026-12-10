import type { Metadata } from "next";
import Link from "next/link";
import { Check, Plus } from "lucide-react";
import { AgentChat } from "@/components/agent-chat";
import { AutoRefresh } from "@/components/auto-refresh";
import { EvidenceRow } from "@/components/evidence-row";
import { SiteRepoForm } from "@/components/site-delivery";
import { SourceIcon } from "@/components/source-icon";
import { Button, Notice } from "@/components/ui";
import { loadFacts } from "@/lib/agent/workspace-chat";
import { prisma } from "@/lib/db";
import { githubAppConfigured, githubOAuthConfigured, siteDeliveryLive } from "@/lib/env";
import { timeAgo } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { workspaceHref } from "@/lib/workspace";

export const metadata: Metadata = { title: "Agent" };

const TOP = 3;

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

export default async function AgentPage({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; error?: string }>;
}) {
  const user = await requireUser();
  const [params, facts, best, pending, site, installation] = await Promise.all([
    searchParams,
    loadFacts(user),
    // Automatic mode shows what it did; otherwise, what there is to decide.
    user.autopilotMode === "auto"
      ? prisma.evidence.findMany({
          where: { userId: user.id, status: "approved", portfolioItem: { createdAt: { gte: daysAgo(14) } } },
          include: { curation: true },
          orderBy: { portfolioItem: { createdAt: "desc" } },
          take: TOP,
        })
      : prisma.evidence.findMany({
          where: { userId: user.id, status: "pending", curation: { recommendation: "add" } },
          include: { curation: true },
          orderBy: [{ curation: { significance: "desc" } }, { createdAt: "desc" }],
          take: TOP,
        }),
    prisma.evidence.findMany({ where: { userId: user.id, status: "pending" }, select: { id: true }, take: 500 }),
    prisma.siteTarget.findUnique({
      where: { userId: user.id },
      select: { lastError: true, lastCommitUrl: true, lastPublishedAt: true },
    }),
    prisma.githubInstallation.findUnique({ where: { userId: user.id }, select: { accountLogin: true } }),
  ]);
  const { sources } = facts;
  const settingUp = !facts.site || !sources.length;

  return (
    <div className="flex min-h-[calc(100svh-9.5rem)] flex-col sm:min-h-[calc(100svh-7.5rem)]">
      {sources.some(({ state }) => state === "checking") ? <AutoRefresh /> : null}

      {settingUp ? null : (
        <ul aria-label="Connected" className="mb-5 flex flex-wrap gap-2 text-[13px]">
          <Connected type="website" label={facts.site!} bad={Boolean(site?.lastError)} note={siteDeliveryLive ? undefined : "test mode"} />
          {sources.map(({ id, type, name, account, state, checked }) => (
            <Connected
              key={id}
              type={type}
              label={account}
              title={name}
              bad={state === "failing"}
              note={state === "checking" ? "checking…" : checked ? timeAgo(new Date(checked)) : undefined}
            />
          ))}
          <li>
            <Link href="/app/sources" aria-label="Add a source" className="grid size-7 place-items-center rounded-full text-soft hover:bg-white">
              <Plus size={15} aria-hidden="true" />
            </Link>
          </li>
        </ul>
      )}

      <AgentChat userId={user.id} facts={facts} pendingIds={pending.map(({ id }) => id)}>
        {params.error === "github_app" ? <Notice tone="bad">GitHub didn’t finish connecting. Try again.</Notice> : null}
        {site?.lastError ? (
          <Notice tone="bad">
            Some items didn’t reach your website.{" "}
            <Link href={workspaceHref("sources", { setup: "website" })} className="link">
              See why
            </Link>
          </Notice>
        ) : null}

        {settingUp ? (
          <ul className="panel">
            <Step type="website" title="Your website" done={facts.site}>
              <p className="text-soft">
                {installation && !facts.site
                  ? "GitHub is ready. Which repository is your site built from?"
                  : "The GitHub repository your portfolio is built from. New work gets added there."}
              </p>
              <SiteRepoForm
                target={null}
                githubApp={{ enabled: githubAppConfigured, installedAs: installation?.accountLogin ?? null }}
                onboarding
                automatic={user.autopilotMode === "auto"}
              />
            </Step>
            <Step
              type={sources[0]?.type ?? "github"}
              title="Your work"
              done={sources.length ? sources.map(({ name, account }) => `${name} (${account})`).join(", ") : null}
            >
              <p className="text-soft">Where I look for new projects. I only read.</p>
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                <Button
                  variant={facts.site ? "primary" : "ghost"}
                  href={githubOAuthConfigured ? "/api/integrations/github/start" : workspaceHref("sources", { setup: "github" })}
                >
                  Connect GitHub
                </Button>
                <Link href="/app/sources" className="link text-sm">
                  Use something else
                </Link>
              </div>
            </Step>
          </ul>
        ) : null}

        {best.length ? (
          <ul className="panel" aria-label={facts.automatic ? "Added recently" : "Worth adding"}>
            {best.map((item) => (
              <EvidenceRow key={item.id} item={item} showStatus={facts.automatic} />
            ))}
          </ul>
        ) : null}

        {sources.length ? (
          <p className="flex flex-wrap gap-x-5 gap-y-1 px-1 text-sm text-soft">
            <Link href={facts.suggested > TOP && !facts.automatic ? "/app/discoveries?status=pending" : "/app/discoveries"} className="link">
              {facts.suggested > TOP && !facts.automatic ? `See all ${facts.suggested}` : "Everything found so far"}
            </Link>
            {site?.lastCommitUrl && site.lastPublishedAt ? (
              <a href={site.lastCommitUrl} target="_blank" rel="noreferrer" className="link">
                Website updated {timeAgo(site.lastPublishedAt)}
              </a>
            ) : null}
          </p>
        ) : null}
      </AgentChat>
    </div>
  );
}

function Connected({ type, label, title, note, bad }: { type: string; label: string; title?: string; note?: string; bad?: boolean }) {
  return (
    <li className="min-w-0">
      <Link
        href={workspaceHref("sources", { setup: type })}
        title={title}
        className="flex h-7 max-w-60 items-center gap-1.5 rounded-full border border-white bg-white/75 px-2.5 shadow-soft hover:bg-white"
      >
        <SourceIcon type={type} size={13} />
        <span className="truncate">{label}</span>
        {bad ? <span className="shrink-0 text-bad">needs attention</span> : note ? <span className="shrink-0 text-soft">{note}</span> : null}
      </Link>
    </li>
  );
}

function Step({ type, title, done, children }: { type: string; title: string; done: string | null; children: React.ReactNode }) {
  return (
    <li className="flex gap-3 py-5">
      <span className="mt-0.5">
        <SourceIcon type={type} size={18} />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-[15px]">{title}</h2>
        {done ? (
          <p className="flex items-center gap-1.5 break-words text-ok">
            <Check size={15} aria-hidden="true" className="shrink-0" /> {done}
          </p>
        ) : (
          children
        )}
      </div>
    </li>
  );
}
