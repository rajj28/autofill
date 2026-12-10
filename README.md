# Provenance

[![CI](https://github.com/rajj28/autofill/actions/workflows/ci.yml/badge.svg)](https://github.com/rajj28/autofill/actions/workflows/ci.yml)
[![Licence: AGPL v3](https://img.shields.io/badge/licence-AGPL--3.0-blue.svg)](./LICENSE)

**Your portfolio, updated by the work you already did.**

You ship things. Then your portfolio sits there, quietly lying about being current, until three days before an interview when you frantically add four projects and misremember what half of them did.

Provenance watches the places your work actually lands — GitHub, npm, PyPI, Dev.to, arXiv, ORCID, GitLab, Kaggle — figures out which bits belong on a portfolio, writes them up honestly, and puts them on your site. Your site. The one you already built, with your design, that you're weirdly attached to.

You come back to change how it looks. Not what's on it.

---

## The part where we tell you what it won't do

Most tools in this space open with a feature list. Here's the anti-feature list instead, because it's more useful and it's the actual product philosophy:

**It will not make things up.** No invented download counts, no "increased engagement by 40%", no inferred job titles. If a number isn't in an API response or typed by you, it doesn't appear. The curator marks fields it's unsure about, and uncertain items never auto-publish.

**It will not scrape, with one opt-in exception.** Every connector uses a documented public API, except reading your own LinkedIn profile and posts, which borrows your browser session, is against LinkedIn's terms, and is off unless you turn it on. When a platform closes theirs, the connector dies and we say so in the UI. There's a test that fails the build if a source is listed as working but has no adapter behind it — because that exact rot already happened once, and we'd rather CI catch it than a user.

**It will not rewrite your app.** It appends rows to your content. It does not touch your components, routes, styles, or build config. More on why below, because this is the part everyone gets wrong.

**It will not post anything without you clicking.** Unless you explicitly turn on Autopilot. Which has a brake. Which is on by default.

---

## Quickstart

```bash
git clone https://github.com/rajj28/autofill.git && cd autofill
docker compose up -d              # postgres + redis
cp .env.example .env              # windows: copy .env.example .env
npm install
npx prisma migrate deploy
npm run dev:all                   # web + worker
```

Now generate three secrets, because the placeholders in `.env.example` are not secrets, they're a dare:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Paste into `AUTH_SECRET`, `APP_ENCRYPTION_KEY`, `CRON_SECRET`. In production the app refuses to boot if you leave them as-is. You're welcome.

Open <http://localhost:3000>, make an account, connect GitHub with a personal access token (`read:user` is enough), and wait. Or click **Sync now**, because waiting is for people with patience.

**Requirements:** Node 20+, Docker. No AI key needed — there's a heuristic curator that works offline and is genuinely decent.

---

## How it actually works

```
your commits  ┐
your packages ┤
your articles ┼──> discover ──> curate ──> pick the best ────┬──> your website
your papers   ┘     (API)       (score)     (3 a day)        ├──> /p/your-name
                                                             └──> LinkedIn (optional)
```

1. **Discover** — adapters poll official APIs; a GitHub webhook makes pushes near-instant
2. **Curate** — scores significance, confidence, and relevance to your target role; flags what it can't verify
3. **Decide** — the agent adds the strongest work by itself, says why, and anything can be undone. You can switch it to ask first
4. **Deliver** — chosen items land on your site, and optionally get shared to LinkedIn

Everything after step 1 runs in a background worker, so nothing blocks on a slow API.

---

## Getting it onto *your* website

Three ways. Pick whichever makes you least uncomfortable.

### 1. Grab the JSON

```
GET /api/portfolio/your-slug
```

CORS-open, ETag-cached, no auth. Do whatever you want with it. This is just data.

### 2. Paste one line

```html
<div id="provenance"></div>
<script src="https://your-app/embed.js" data-slug="your-slug"></script>
```

Ships **zero CSS**. It renders semantic markup with stable `pv-` classes and then gets out of the way, so your stylesheet is in charge. Works on React, Astro, WordPress, Squarespace, a single `index.html` you wrote in 2019 — anything that runs a script tag.

| Attribute | What it does |
|---|---|
| `data-target` | Where to render (default `#provenance`) |
| `data-styles="basic"` | Fine, here's some starter CSS |
| `data-sections="projects,writing"` | Only these, in this order |
| `data-limit="3"` | Cap items per section |
| `data-headings="false"` | No section headings |

Use several script tags with different targets to scatter sections around a page. If the fetch fails, it leaves your existing content alone — an outage will never blank part of your site.

### 3. Let it commit to your repo

For static sites. Two strategies:

**Own a file** — we manage `data/portfolio.json`, you wire it into a template once. We detect your framework and pick the path it actually reads (`_data/` for Jekyll, `data/` for Hugo, `src/data/` for Astro and Next, and so on), so you don't have to remember.

**Append to what you already have** — no wiring at all. We read the content file your site *already* renders, adopt *its* field names, and add rows.

```jsonc
// src/data/projects.json — before
[{ "name": "Weather Dashboard", "blurb": "...", "tech": "React", "year": 2024 }]

// after
[{ "name": "Weather Dashboard", "blurb": "...", "tech": "React", "year": 2024 },
 { "name": "provenance-cli",    "blurb": "...", "tech": "TypeScript, Rust", "year": 2026 }]
```

Look closely: `tech` stayed a **string** and `year` stayed a **number**, because that's how *your* file stores them. We match your types instead of imposing ours. Your templates keep working.

---

## "But my projects are hardcoded in a .tsx file"

Yeah. Ours too. It handles that.

```tsx
// src/Projects.tsx — before
import heroImg from "./hero.png";
import { Star } from "lucide-react";

export const items = [
  { title: "First", url: "https://first.example", img: heroImg, icon: <Star />, tags: ["Go"] },
];

export default function Projects() { /* ...your JSX... */ }
```

It adds one element to `items`. Your imports, comments, JSX, and formatting come out byte-identical. `img` and `icon` are reported as *not statically readable, so never written* — it won't invent an image path for you.

This is the scary feature, so here's exactly why it isn't:

1. **Real parser.** TypeScript compiler API. Zero regex. Regex-editing someone's source is how you end up in an incident channel.
2. **One text insertion, one offset.** Everything else is copied byte-for-byte *by construction*. We never re-print through the TS emitter, because that reformats your whole file and you'd rightly never forgive us.
3. **Re-parsed afterward.** The result is rejected unless it's syntactically clean, targets the same array, has exactly N more elements, and every pre-existing element is textually unchanged.
4. **Cowardly by design.** Spreads, computed keys, methods, arrays built by function calls, arrays nested inside a component, or two candidate arrays in one file — it refuses and tells you why. It does not get creative.

A title containing a double quote won't break out of the string literal and turn the rest of your file into code. There's a test named after that exact nightmare.

**What it can't check is your build** — types, lint, your own invariants. Which is why **pull requests are the default**. Your CI runs before anything reaches production. Direct-commit exists, it's just opt-in and you're choosing that.

**The line it won't cross:** it reads a module-level array of object literals. It never reads or rewrites your application *logic*. Owning a content layer works across arbitrary frameworks. Rewriting components does not, and anyone promising otherwise hasn't thought about who gets paged.

---

## Operator setup: one-click connections for every member

Members of your Provenance never create API keys. **You** register four small apps once; after that each member just clicks Connect.

| Account | What you register (once) | Member experience |
|---|---|---|
| GitHub (read activity) | OAuth App: callback `$APP_URL/api/integrations/github/callback` | "Connect with GitHub" |
| GitHub (write to their site repo) | GitHub App: setup URL `$APP_URL/api/integrations/github-app/callback`, tick *Request user authorization during installation*, permissions Contents + Pull requests = read/write | "Install the GitHub App", picks one repo |
| GitLab | Application: redirect `$APP_URL/api/integrations/gitlab/callback`, scope `read_api` | "Connect with GitLab" |
| LinkedIn | App with *Sign In with LinkedIn using OpenID Connect* and *Share on LinkedIn*, redirect `$APP_URL/api/integrations/linkedin/callback` | "Connect LinkedIn" (publish); Cookie-Editor export (read profile and posts) |
| npm, PyPI, Dev.to, arXiv, ORCID | Nothing | They type a username or iD, because these read public data |

Two honest limits:

- **Kaggle** has no OAuth, so a member must paste their own Kaggle key. There is no way around that.
- **LinkedIn's public API** only lets apps post, never read. To read your own profile and posts, Autofill imports a Cookie-Editor export of your signed-in linkedin.com session (Sources → LinkedIn). This is against LinkedIn's terms and they may restrict the account, so it is optional and the app says so first. The cookies are encrypted at rest and deleted when you disconnect. Publishing still uses the official OAuth app.

The GitHub App path checks ownership with GitHub (using the member's own authorisation) before it stores an installation id, so one member cannot point their site delivery at another member's repositories.

---
## The AI layer (LangChain + LangGraph)

Set `GROQ_API_KEY`, `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` (or pick with `LLM_PROVIDER`). Groq has a free tier: create a key at console.groq.com/keys, copy it, and run `npm run ai:key`, which checks it and saves it to `.env.local` without printing it. With a key set, chat questions and the list of work found are sent to that provider. No key means the offline heuristic curator, as before. Any provider failure also falls back to the heuristic, so a sync never stalls on a model outage.

**Curation is a LangGraph state machine**, not one prompt:

```
write -> ground -> verify -> (unsupported claims? revise -> ground) -> finalize
```

- **ground** is deterministic code, no model: every number and URL in the generated prose must appear in the source facts, or it is flagged.
- **verify** is a second LLM pass that lists claims the facts don't support (`CURATION_VERIFY=false` to skip it and halve the cost).
- **revise** runs at most once. If a claim is still unsupported after that, it moves into `uncertainFields` and confidence is capped at 55, which keeps the item out of Autopilot.

**"Ask my portfolio"** is a tool-calling agent at `POST /api/agent/<slug>`. It searches your published items through read-only tools and answers only from them. Citations are the items it actually retrieved *and* referenced, so an invented id is dropped. It has no write tools and no network tools, hard caps on model and tool calls, a per-IP rate limit, and CORS limited to `AGENT_ALLOWED_ORIGINS`.

With no model configured or when the provider fails, the endpoint returns matching published excerpts with citations. It uses the latest question for this search. `AGENT_ENABLED=false` disables both answer paths.

For the Ruturaj portfolio widget, set `VITE_PROVENANCE_URL` to the Autofill base URL and `VITE_PROVENANCE_SLUG` to the exact public URL slug shown in Autofill Settings. Build the site with those values and include the site's origin in `AGENT_ALLOWED_ORIGINS`. The assistant needs a public portfolio with at least one published item.

```bash
curl -X POST https://your-app/api/agent/your-slug \
  -H "content-type: application/json" -H "origin: https://ruturaj.is-a.dev" \
  -d '{"messages":[{"role":"user","content":"What agent projects has he built?"}]}'
```

Tracing: set `LANGSMITH_TRACING=true` and `LANGSMITH_API_KEY` and every graph and agent run shows up in LangSmith with no code changes.

---

## Autopilot

The agent decides by default. Change it in Settings, or tell the agent ("ask me first", "do it automatically"). Three positions:

| | Mode | What happens |
|---|---|---|
| `auto` | **Let the agent decide** | *(default for new accounts)* The strongest work goes on your site, best first, at most 3 a day |
| `review` | **Ask me first** | Nothing ships without you |
| `draft` | **Don’t touch my website** | Keep finding work, change nothing in the repository |

Accounts created before this default keep the mode they had.

Automatic adding is deliberately fussy. An item only goes out if **all** of:

- the curator actually recommended it
- significance >= your threshold (default 70)
- confidence >= your threshold (default 70)
- **nothing about it is flagged uncertain**
- your website has a place for it

That fourth one is the whole ballgame. Uncertain claims are exactly the ones that shouldn't appear on a real person's portfolio while they're asleep.

**Undo** takes out exactly the text the agent added, as a new commit, and closes its pull request if it hasn't been merged. If you have edited that entry since, the agent leaves it alone and says so. Work you undo or skip is not added again unless you ask for it.

An unrecognised value in the database reads as `review`. Failing safe is the only acceptable direction to fail.

---

## Sources

**Working, via official APIs:**

| Source | You provide | Notes |
|---|---|---|
| GitHub | OAuth or a PAT | Repos, releases, READMEs, languages, merged PRs. Private repos are never requested |
| GitLab | PAT (`read_api`) | Owned public projects on gitlab.com |
| npm | Username | Packages the registry attributes to you |
| PyPI | Project names | See below |
| Dev.to | Username | Public articles, no key needed |
| arXiv | Author name | Name collisions get flagged uncertain, because "J. Smith" is not an identifier |
| ORCID | Your iD | Public works |
| Kaggle | Username + API key | Kernels you authored |

**PyPI needs explaining.** There is no documented endpoint that lists a username's projects — the profile page is HTML only. So you name your projects and we read the official project JSON API. We also never claim you own them, because the API doesn't say that.

### The graveyard

Platforms that took their APIs away, kept here as an honest record rather than quietly dropped:

- **Hashnode** — killed free GraphQL access on 2026-05-13; reading now needs a paid Pro plan. The unauthenticated endpoint redirects to their announcement, which is a bold way to break every integration you had
- **LinkedIn** — see below, it's a whole thing
- **Devpost** — no public user API, never had one
- **Notion / Google Drive / YouTube** — real APIs exist, deliberately deferred

For all of these: import the item manually. It gets curated and filed exactly like discovered evidence. We'd rather have an honest manual path than a connector that lies about working.

---

## LinkedIn: a one-way street

LinkedIn's official API will let this app **write to your feed** but **not read it**. Reading works only through your own browser session, which you paste in yourself.

| | Supported? | Because |
|---|---|---|
| Publish a portfolio item as a post | **Yes** | *Share on LinkedIn* is self-serve, grants `w_member_social` |
| Read your own public posts | Via your browser session | Opt-in, against LinkedIn's terms. Paste a Cookie-Editor export in Sources, or add a post by hand instead. The public API still cannot read for self-serve apps (`r_member_social` is closed to new requests). |
| Read your roles, education, certificates, projects, awards, publications | Via your browser session | Same session. Headline, summary and place only fill in what you left blank. Sign In with LinkedIn returns none of this. |

The session is read when you connect, at most once a day after that, and when you press "Check now". Posts shared with connections only, reposts of other people and expired certificates are left out. These are LinkedIn's internal endpoints (`src/lib/linkedin/cookie-client.ts`), so they can stop working without notice; the Sources page then says what couldn't be read. On a hosted server the requests come from that server's address instead of yours, which makes LinkedIn more likely to end the session.

LinkedIn identity and sharing can be enabled with a standard OAuth app. The **Member Data Portability (3rd Party)** product is a separate approval process for ongoing reads of posts, experience, education, and certifications for eligible members. See [LinkedIn's product setup](https://learn.microsoft.com/en-us/linkedin/dma/member-data-portability/member-data-portability-3rd-party/) and [regional eligibility](https://www.linkedin.com/help/linkedin/answer/a6214075).

For apps with existing scope access and permission to use posts in portfolios, enable `LINKEDIN_MEMBER_READ=true` and reconnect. The app only imports the connected member's own public posts. For testing, `npm run eval:agents -- --live` evaluates the public GitHub portfolio. Add `--upload` and configure `LANGSMITH_API_KEY` to upload an experiment.

**Setup:** create an app at [linkedin.com/developers](https://www.linkedin.com/developers/apps), add both *Sign In with LinkedIn using OpenID Connect* and *Share on LinkedIn*, set the redirect to `$APP_URL/api/integrations/linkedin/callback`, fill in `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET`.

Nothing posts automatically. You get a draft composed from the item's own facts, you edit it, you press the button. Tokens last about 60 days (refresh tokens are partner-only, sorry), then it asks you to reconnect.

---

## Workspace API importer

Configure `WORKSPACE_SYNC_BASE_URL` and a separate `ENCRYPTION_SECRET` in `.env`. The provider's HTTPS API must expose `GET <base>/profile` with `{ id, name, headline?, summary?, experience?, certifications? }` and `GET <base>/posts` with `{ posts: [{ id, text, title?, url?, publishedAt? }] }`. Experience and certification entries use `{ title, organization? }`. Configure the two input key names and API headers in `.env.example`. `Authorization` sends the provider key as a bearer credential.

There is no screen for this. A signed-in member's keys are sent to `POST /api/integrations/connect`. Autofill encrypts the selected keys and starts a background sync. The worker checks for due integrations and schedules each successful sync six hours out. For an inline deployment, schedule authorized calls to `/api/cron/workspace-sync` using `CRON_SECRET`.

Synced profiles and posts are indexed in PostgreSQL. New posts are passed to the Judge. An authorization failure marks the integration expired.

The [Chrome extension](extension/README.md) is an earlier experiment and is not used. Do not install it: it sends your profile to `api.myapp.com`, a placeholder domain that belongs to someone else, and it only understands LinkedIn's old page layout.

## Configuration

Everything lives in `.env`; see `.env.example` for the full list.

| Variable | Required | |
|---|---|---|
| `DATABASE_URL` | yes | Postgres |
| `REDIS_URL` | yes | Queue |
| `APP_URL` | yes | Absolute, used in OAuth callbacks and OG tags |
| `AUTH_SECRET`, `APP_ENCRYPTION_KEY`, `CRON_SECRET` | yes | 32+ chars each in production, and not the placeholder |
| `GITHUB_CLIENT_ID` / `_SECRET` | no | Enables "Connect with GitHub"; a PAT works without it |
| `LINKEDIN_CLIENT_ID` / `_SECRET` | no | Publishing only |
| `GROQ_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | no | Without one, the heuristic curator runs. It's fine |
| `AGENT_DAILY_LIMIT` | no | AI answers per member per day (default 60) |
| `SITE_DELIVERY` | no | On localhost, website changes are only previewed. `live` sends them for real |

`src/lib/env.ts` validates all of it at import. A misconfigured deploy dies at startup with a readable message instead of at 3am with a stack trace.

**`APP_ENCRYPTION_KEY` cannot be rotated** without re-encrypting stored credentials. Rotating it invalidates every connected source and LinkedIn token. Pick it once.

---

## Deploying

```bash
cp .env.example .env.production   # fill in real values
npm run docker:prod
```

Brings up web + worker + migrations + postgres + redis. Migrations run to completion before anything serves traffic. Unlike the dev compose file, no database port is exposed to the host. Put a TLS proxy in front of `web`.

Then point a scheduler at `GET /api/cron/sync` with `Authorization: Bearer $CRON_SECRET` every few minutes.

**What's hardened:** CSP, HSTS and the usual headers, `X-Powered-By` gone, no-store on authenticated routes. AES-256-GCM for stored credentials. Constant-time cron secret comparison. Signed, 10-minute OAuth state. Sign-in throttled inside the `authorize` callback — the chokepoint a direct POST to the credentials endpoint also has to pass through, which is the mistake worth not making. `/api/health` reports Postgres as fatal and Redis as degraded-but-serving, because sync falls back to inline. Worker drains in-flight jobs on SIGTERM.

---

## Development

```bash
npm run dev:all     # web + worker
npm test            # 151 tests
npm run verify      # typecheck + lint + test
```

The test suite is hermetic — it supplies its own environment and doesn't care about your `.env`.

CI runs on every push and pull request, and weekly on a schedule. It checks typecheck, lint and tests on Node 20 and 22, a production build, and that every migration applies cleanly to an empty Postgres with no drift from `schema.prisma`. The weekly run exists because connectors depend on third-party APIs that change without telling anyone — it's there to catch a dead source before a user does.

Worth reading if you're poking around:

- `src/lib/site/append.ts` — the append-only proof for JSON
- `src/lib/site/ts-append.ts` — the TypeScript-parser appender
- `src/lib/portfolio/autopilot.ts` — what's allowed to publish unattended
- `src/lib/sources/catalog.ts` — every connector, and honest notes on each

If you add a source: official APIs only. A connector that scrapes, or that lies about working, doesn't get merged. `catalog.test.ts` will fail the build anyway, so you'd only be wasting your own time.

---

## Licence

[AGPL-3.0](./LICENSE) — Copyright (C) 2026 Ruturaj Sonkamble. Self-host it, fork it, change it, run it for your friends — go ahead. If you run a modified version as a network service, share your changes.

Open source is a deliberate choice here rather than a marketing one: this app asks for a GitHub token with write access and permission to post as you. You should be able to read exactly what it does with them. Start at `src/lib/site/`.

---

<sub>Named for the archival sense of <em>provenance</em> — the documented chain of custody that makes a claim believable. Which is roughly the whole point.</sub>
