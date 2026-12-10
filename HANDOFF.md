# Handoff, 11 Dec 2026

Branch `feat/langchain-agents`. Nothing since 28 Nov is committed, pushed or deployed yet.

- **UI:** near-white with light glass. Agent (`/app`), Portfolio, Sources, Settings. Shared pieces are in `src/components/ui.tsx`; colours in `src/app/globals.css`; product name in `src/lib/brand.ts`.
- **Agent chat:** `src/lib/agent/workspace-agent.ts` (what it says, pure and tested), `workspace-chat.ts` (reads the database, answers), `src/app/agent-action.ts`, `src/components/agent-chat.tsx`. It works without an LLM key; with one, open questions go to the model. It can scan, add, undo and change the mode when told to. The thread lives in sessionStorage.
- **Glass:** `glass` (real blur) is only for the top bar and message box; lists use `panel` (no blur) to stay light on the GPU. Source logos are in `public/connectors`.
- **Automatic by default:** `addStrongest` in `src/lib/portfolio/autopilot.ts` picks the best work after each scan, 3 per 20 hours. New accounts only; existing ones keep their mode. Rejected or undone work is not added again unless asked for.
- **Undo:** `src/lib/site/undo.ts` removes the exact text recorded in `SitePublish.changes`; it refuses if the entry was edited since.
- **Test mode:** on localhost, website changes are only previewed unless `SITE_DELIVERY=live`.
- **AI key:** copy a key from console.groq.com/keys, then `npm run ai:key`. Questions and the work list go to that provider. `AGENT_DAILY_LIMIT` caps use.
- **Public text:** `publicText` in `src/lib/portfolio/autopilot.ts` decides what is published. The scorer's reasoning must never reach it.
- **Run locally:** `docker compose up -d`, then `npm run dev:all`. Without the worker, scans stay on "Checking…" unless `SYNC_MODE=inline`.
- **Tested read-only on a real repository:** `rajj28/ruturaj` can be added to. `rajj28/portfolio` loads its projects from Supabase, so it can't.
- **LinkedIn:** the Cookie-Editor session (user's choice, instead of our own extension) reads the profile and public posts. `src/lib/linkedin/voyager.ts` parses, `cookie-client.ts` asks, `session.ts` stores. It is a `SourceConnection` of type `linkedin` without an adapter. If LinkedIn changes its website, update `FULL_PROFILE` and `POSTS_QUERY` in `cookie-client.ts`.
- **Real-account check (11 Dec):** scan of rajj28's GitHub (31 found, 3 picked), and the exact commit and pull request for rajj28/ruturaj, captured locally and built into a copy of the site: renders, no errors. Nothing was sent. Harness in the session scratchpad (`walk/write-preload.mjs`). Findings in TASKS.md.
- **Templates (11 Dec):** study reads nested lists (DATA.projects), Markdown folders (content/projects/*.md) and skips vendored files; STUDY_FORMAT=3. Writable: rajj28/ruturaj, dillionverma/portfolio, saadpasta/developerFolio, bchiang7/v4. Refused with a reason: soumyajit4419/Portfolio (hand-written cards), ashutosh1919/masterPortfolio (script rewrites the list). 303 tests, build OK. Nothing committed.
- **Not tested for real:** a commit, pull request or undo on GitHub (stand-in only), a real Groq key (stand-in only), GitHub/GitLab sign-in, a real LinkedIn session (stand-in only).
- **Earlier version:** the work as it was before 10 Dec is in the local ref `refs/backup/pre-2026-12-10` (`git show refs/backup/pre-2026-12-10:<path>`).
- **Open:** see TASKS.md.
