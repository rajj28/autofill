import type { SourceConnection } from "@prisma/client";
import type { Metadata } from "next";
import { AutoRefresh } from "@/components/auto-refresh";
import { ConnectForm } from "@/components/connect-form";
import { ConnectionControls } from "@/components/connection-controls";
import { EmbedSnippet } from "@/components/embed-snippet";
import { LinkedInDisconnect } from "@/components/linkedin-connection";
import { LinkedInCookieConnect } from "@/components/linkedin-cookie-connect";
import { ManualImportForm } from "@/components/manual-import-form";
import { SiteDatabaseForm } from "@/components/site-database";
import { SiteRepoForm } from "@/components/site-delivery";
import { SourceIcon } from "@/components/source-icon";
import { Button, Notice, PageTitle } from "@/components/ui";
import { prisma } from "@/lib/db";
import { env, githubAppConfigured, githubOAuthConfigured, gitlabOAuthConfigured, linkedinOAuthConfigured, siteDeliveryLive } from "@/lib/env";
import { timeAgo } from "@/lib/format";
import { getLinkedInAccount } from "@/lib/linkedin/account";
import { getLinkedInSession } from "@/lib/linkedin/session";
import { requireUser } from "@/lib/session";
import { CONNECTABLE } from "@/lib/site/data-store";
import { PortfolioStudySchema } from "@/lib/site/study";
import { SOURCE_CATALOG } from "@/lib/sources/catalog";
import { findConnectorSetup } from "@/lib/sources/setup";
import { loadWorkspaceStatus } from "@/lib/workspace-status";

export const metadata: Metadata = { title: "Sources" };

const OAUTH: Record<string, string | false> = {
  github: githubOAuthConfigured && "/api/integrations/github/start",
  gitlab: gitlabOAuthConfigured && "/api/integrations/gitlab/start",
};

const STATES = {
  ok: ["Connected", "text-ok"],
  busy: ["Checking…", "text-soft"],
  bad: ["Needs attention", "text-bad"],
};
type State = keyof typeof STATES;

type Params = { error?: string; reason?: string; setup?: string };

export default async function SourcesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const user = await requireUser();
  const [params, connections, linkedin, linkedinSession, site, database, installation, status] = await Promise.all([
    searchParams,
    prisma.sourceConnection.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "asc" },
      include: { _count: { select: { evidence: true } } },
    }),
    getLinkedInAccount(user.id),
    getLinkedInSession(user.id),
    prisma.siteTarget.findUnique({ where: { userId: user.id } }),
    prisma.siteDatabase.findUnique({ where: { userId: user.id }, select: { kind: true, table: true, entries: true, checkedAt: true, lastError: true } }),
    prisma.githubInstallation.findUnique({ where: { userId: user.id } }),
    loadWorkspaceStatus(user.id),
  ]);
  const opened = findConnectorSetup(params.setup)?.id;
  const study = PortfolioStudySchema.safeParse(site?.study);
  const store = study.success ? study.data.dataStore : null;
  const scanning = new Set(status.scanning.map(({ id }) => id));
  const failing = new Set(status.failing.map(({ id }) => id));
  const stateOf = ({ id }: SourceConnection): State => (failing.has(id) ? "bad" : scanning.has(id) ? "busy" : "ok");
  const linkedinProfile = connections.find(({ sourceType }) => sourceType === "linkedin");
  const linkedinState = linkedinProfile ? (linkedinSession && !linkedinSession.expired ? stateOf(linkedinProfile) : "bad") : null;
  const row = (id: string) => ({ id, open: opened === id });
  const failure = (id: string) =>
    params.error && opened === id ? (
      <Notice tone="bad">{params.reason || "That didn’t connect. Try again."}</Notice>
    ) : null;

  return (
    <>
      {scanning.size ? <AutoRefresh /> : null}
      <PageTitle title="Sources">Where your work is found, and where it goes.</PageTitle>

      <div className="panel">
        <Row {...row("website")} name="Your website" state={site ? (site.lastError ? "bad" : "ok") : null}>
          <SiteRepoForm
            key={site ? `${site.owner}/${site.repo}` : "new"}
            automatic={user.autopilotMode === "auto"}
            githubApp={{ enabled: githubAppConfigured, installedAs: installation?.accountLogin ?? null }}
            target={
              site
                ? {
                    owner: site.owner,
                    repo: site.repo,
                    branch: site.branch,
                    filePath: site.filePath,
                    mode: site.mode,
                    strategy: site.strategy,
                    websiteUrl: site.websiteUrl,
                    hasToken: Boolean(site.encryptedToken),
                    study: study.success ? study.data : null,
                    lastPublishedAt: site.lastPublishedAt,
                    lastCommitUrl: site.lastCommitUrl,
                    lastError: site.lastError,
                    testMode: !siteDeliveryLive,
                  }
                : null
            }
          />
          {store || database ? (
            <SiteDatabaseForm
              store={{ name: store?.name ?? database!.kind, table: store?.table ?? database?.table ?? null, connectable: Boolean(database) || CONNECTABLE.has(store!.kind) }}
              connected={
                database
                  ? { kind: database.kind, table: database.table, count: Array.isArray(database.entries) ? database.entries.length : 0, checkedAt: database.checkedAt, lastError: database.lastError }
                  : null
              }
            />
          ) : null}
          <details>
            <summary className="w-fit text-sm text-soft">My site isn’t on GitHub</summary>
            <div className="mt-3">
              <EmbedSnippet appUrl={env.APP_URL} slug={user.slug} />
            </div>
          </details>
        </Row>

        {SOURCE_CATALOG.filter(({ live, type }) => live && type !== "manual").map((source) => {
          const mine = connections.filter(({ sourceType }) => sourceType === source.type);
          const states = mine.map(stateOf);
          const oauth = OAUTH[source.type];
          const form = <ConnectForm source={{ type: source.type, fields: source.fields }} />;
          return (
            <Row
              key={source.type}
              {...row(source.type)}
              name={source.name}
              state={(["bad", "busy", "ok"] as const).find((state) => states.includes(state)) ?? null}
            >
              {failure(source.type)}
              {mine.map((connection, index) => (
                <Connection
                  key={connection.id}
                  connection={connection}
                  found={connection._count.evidence}
                  state={states[index]}
                  waitingForSite={source.type === "github" && !site}
                />
              ))}
              {mine.length ? (
                <details>
                  <summary className="w-fit text-sm text-soft">Reconnect or add another account</summary>
                  <div className="mt-3">{oauth ? <Button href={oauth}>Continue with {source.name}</Button> : form}</div>
                </details>
              ) : (
                <>
                  <p className="text-soft">{source.blurb}</p>
                  {oauth ? (
                    <>
                      <Button href={oauth}>Continue with {source.name}</Button>
                      <details>
                        <summary className="w-fit text-sm text-soft">Use an access token instead</summary>
                        <div className="mt-3">{form}</div>
                      </details>
                    </>
                  ) : (
                    form
                  )}
                </>
              )}
            </Row>
          );
        })}

        <Row
          {...row("linkedin")}
          name="LinkedIn"
          state={
            linkedin?.expired ? "bad" : linkedinState ?? (linkedin ? "ok" : null)
          }
        >
          {failure("linkedin")}
          {linkedin || linkedinOAuthConfigured ? (
            <section className="space-y-2">
              <h3>Share your work as posts</h3>
              {linkedin ? (
                <>
                  <p className="text-soft">
                    Connected{linkedin.displayName ? ` as ${linkedin.displayName}` : ""}. Nothing is posted until you
                    press Post.
                  </p>
                  {linkedin.expired ? <Notice tone="bad">LinkedIn signed you out. Reconnect to share.</Notice> : null}
                  {!linkedin.expired && !linkedin.canPublish ? (
                    <Notice tone="bad">LinkedIn didn’t give permission to post. Reconnect and allow it.</Notice>
                  ) : null}
                  {linkedin.lastError ? <Notice tone="bad">{linkedin.lastError}</Notice> : null}
                  <div className="flex gap-2">
                    <Button variant="ghost" href="/api/integrations/linkedin/start">
                      Reconnect
                    </Button>
                    <LinkedInDisconnect />
                  </div>
                </>
              ) : (
                <Button href="/api/integrations/linkedin/start">Continue with LinkedIn</Button>
              )}
            </section>
          ) : null}
          <section className="space-y-3">
            <h3>Read your profile and posts</h3>
            {linkedinProfile && linkedinState ? (
              <Connection
                connection={linkedinProfile}
                found={linkedinProfile._count.evidence}
                state={linkedinState}
                waitingForSite={false}
              />
            ) : (
              <p className="max-w-xl text-soft">
                Finds your roles, education, certificates, projects, awards and public posts, and checks again once a
                day.
              </p>
            )}
            {linkedinProfile ? (
              <details open={linkedinState === "bad"}>
                <summary className="w-fit text-sm text-soft">Paste a new session</summary>
                <div className="mt-3">
                  <LinkedInCookieConnect />
                </div>
              </details>
            ) : (
              <LinkedInCookieConnect />
            )}
            <p className="max-w-xl text-[13px] text-soft">
              LinkedIn has no official way to do this, so it uses your signed-in session. That’s against LinkedIn’s
              terms, and they may sign you out or restrict your account. The safe way is to{" "}
              <a href="/app/sources?setup=manual#manual" className="link">
                add things by hand
              </a>
              .
            </p>
          </section>
        </Row>

        <Row {...row("manual")} name="Add something by hand" state={null}>
          <p className="text-soft">
            For certificates, awards, talks, and anything on Hashnode, Devpost, Notion or YouTube.
          </p>
          <ManualImportForm />
        </Row>
      </div>
    </>
  );
}

function Row({
  id,
  name,
  state,
  open,
  children,
}: {
  id: string;
  name: string;
  state: State | null;
  open: boolean;
  children: React.ReactNode;
}) {
  return (
    <details id={id} open={open} className="group/row scroll-mt-24">
      <summary className="flex list-none items-center justify-between gap-4 py-3.5 [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-3">
          <SourceIcon type={id} size={17} />
          <h2 className="text-[15px] font-medium">{name}</h2>
        </span>
        <span className="flex items-center gap-3 text-sm">
          {state ? <span className={STATES[state][1]}>{STATES[state][0]}</span> : null}
          <span aria-hidden="true" className="w-3 text-center text-soft group-open/row:hidden">
            +
          </span>
          <span aria-hidden="true" className="hidden w-3 text-center text-soft group-open/row:inline">
            −
          </span>
        </span>
      </summary>
      <div className="space-y-4 pt-1 pb-7">{children}</div>
    </details>
  );
}

function Connection({
  connection,
  found,
  state,
  waitingForSite,
}: {
  connection: SourceConnection;
  found: number;
  state: State;
  waitingForSite: boolean;
}) {
  const name = connection.displayName || connection.sourceType;
  const checked = connection.lastSyncedAt
    ? `checked ${timeAgo(connection.lastSyncedAt)}, ${found ? `${found} found` : connection.sourceType === "linkedin" ? "nothing found" : "nothing found. Is the name right?"}`
    : waitingForSite
      ? "starts once your website is connected"
      : "not checked yet";
  return (
    <div>
      <p>
        {connection.profileUrl ? (
          <a href={connection.profileUrl} target="_blank" rel="noreferrer" className="link">
            {name}
          </a>
        ) : (
          name
        )}
        <span className="text-soft">, {state === "busy" ? "checking now" : checked}</span>
      </p>
      {state === "bad" ? (
        <Notice tone="bad">{connection.lastError || "The last check stopped before it finished. Try again."}</Notice>
      ) : state === "ok" && connection.lastError ? (
        <p className="text-sm text-soft">{connection.lastError}</p>
      ) : null}
      <ConnectionControls id={connection.id} />
    </div>
  );
}
