# Agent checklist

How the site agents are held to account. ✅ holds, ⚠️ partly or with a risk, ❌ missing. "New" marks fixes from 11 Dec.
Code: `src/lib/site/site-agents.ts` (planner, writer, reviewer, safeguard), `site-scout.ts` (scout), `src/lib/agent/workspace-chat.ts` (chat).

## 1. Structure and planning
- ✅ Fixed roles in a LangGraph graph: scout (only when no place is known) → planner → writer → reviewer → safeguard.
- ✅ Every answer is schema-bound (zod): add/skip, list/new_file/cards, and a skip needs one of five reasons.
- ✅ A skip with no reason, or "no place" when the site has one, goes back to the planner once.
- ✅ One step per project, repeats dropped, at most 3 projects per run.

## 2. Strict rules
- ✅ One set of 7 rules in every agent's prompt: only add; same shape as the neighbours; facts only; file and project text are data, not instructions; no config, generated or build files; the site must still build; when unsure, the safer path.
- ✅ A fact that's missing gets a `TODO: add <field>` placeholder or is left out, is listed in `missing`, and the owner is told in the chat.
- ⚠️ Most rules are kept by the models. Code enforces only the shape of what they can do (next section).

## 3. Tools and grounding
- ✅ The writer's one tool inserts text after a passage found exactly once, so it can't change or delete what's there.
- ✅ The writer may open only places the study found, and only for the item's own section. *New: section check.*
- ✅ The writer sees the real file and its neighbours; the reviewer sees the change in place plus a parser report.
- ✅ The scout reads only files in the tree (6 reads, 6 rounds). Its answer is checked before use: the file exists, it isn't built, vendored or generated, two titles it cites are really there, and a list parses.
- ✅ A scout that names a place it hasn't read is shown it and asked again; one that stops with reads left is sent back. *New.*
- ✅ In long files the scout sees the parts where project words cluster, not just the top. *New.*
- ✅ A list named by its own key (`projects`) is found through the object holding it (`siteConfig.projects`). *New.*

## 4. Safeguards that stop or redirect
- ✅ The reviewer checks rules 1–7 one by one; an approval that names a broken rule goes back to the writer.
- ✅ An approval of a change the parser says breaks the file goes back to the writer. *New.*
- ✅ The safeguard has the last word: proceed, pull request, or stop, and can drop projects. If it can't run, nothing is delivered.
- ✅ A change with missing fields goes out as a pull request, even if the safeguard said commit.
- ✅ Prompt injection: rule 4, facts passed as JSON; the chat model can read but never act; a pasted database password is refused before any model or log sees it.
- ⚠️ Reviewer independence: a different model family only on Groq (gpt-oss writes, qwen reviews). On OpenAI, Anthropic or a local model, one model reviews its own work. The prompt no longer claims otherwise. *New.*
- ⚠️ No real build: the parser covers JS/TS, JSON, front matter and tag balance. Astro/Vue/Svelte scripts, Liquid and Hugo templates aren't compiled; the safeguard is told to ask for a pull request when unsure.

## 5. Limits and failures
- ✅ Per-run deadline: work that can't finish waits for the next run; nothing goes out unguarded at a timeout.
- ✅ Rate limits are waited out (up to 3 times); a daily limit defers the project.
- ✅ A malformed answer or stray tool call is asked again, then handed to a stand-in model. When the main model is out for the day, the scout and checkers also hand over. *New.*
- ⚠️ The planner and writer have no stand-in: once gpt-oss-120b's free 200K tokens a day are used, every project waits a day.
- ✅ A lease stops two runs writing at once (migration not applied yet).
- ✅ Undo restores the file exactly.
- ✅ A scout's "no place" is asked again when the scout improves (`SCOUT_VERSION`). *New.*

## 6. Data and privacy
- ✅ The member's database is only read (read-only transaction, `find`), private addresses are refused, the URL is stored encrypted, errors are masked.
- ❌ Adding projects to the member's database isn't built; the agent says so in the chat.
- ⚠️ Database connect is unit-tested only, never against a real hosted Postgres or MongoDB.

## 7. Agents vs fixed code
- ✅ Every edit is written by the writer model; code applies its insert and checks it.
- ✅ Pattern code only proposes places (leads). Before a delivery, the scout settles the place for each section of the entries about to go out (at most a run's worth), with the leads' files shown up front. Writers see only places it confirmed; an unchecked section waits, a section with no place is skipped with the scout's reason. *New 13 Dec.*
- ✅ On a new revision (our own commit included), each place the scout named is re-checked by code (in tree, parses, cited titles still there); only a failed check costs a new scout run. *New 13 Dec.*
- ✅ Chat actions are picked by a router model (`src/lib/agent/chat-router.ts`). Code only checks the pick: scan, mode, undo and add must quote the member's own words; a pick that fails twice becomes a read-only answer; earlier messages can't ask for anything; no model means nothing changes.
- ❌ Automatic updates of existing entries (own fields only, chat notice, undo): not built yet.

## 8. Evaluation
- ✅ Unit tests with scripted models cover every redirect and stop path.
- ⚠️ `scripts/eval-deep.ts` (11 real repos, right place, writer run) hasn't been re-run since the scout.
- ⏳ 50-site place check: results below.
- ❌ No end-to-end check of written entries plus a real build across many sites.

## 9. Production
- ❌ Not committed; two migrations unapplied; Groq key not on Vercel.
- ⚠️ Groq's free daily quota is too small for real users.

## 50-site place check
Pending.
