# Tasks

## LinkedIn scan auth

- [x] Replace the OAuth-only LinkedIn connection card with the Cookie-Editor export flow, including the six steps and guide images.
- [x] Store only linkedin.com cookies, encrypted at rest, in `LinkedinSession`; delete them on disconnect.
- [x] Read posts through the member's own Voyager session; keep the OAuth app for publishing.
- [x] Keep LinkedIn out of onboarding: reading posts is optional and lives in Sources.
- [ ] Deploy. The Vercel build runs `prisma migrate deploy`, which applies every pending migration, including `20261210120000_automatic_by_default`. Set `GROQ_API_KEY` in Vercel for AI answers.
- [x] Read the whole profile with the Cookie-Editor session, not only posts, and treat LinkedIn as a normal connection.
- [ ] Try it with a real LinkedIn session (only a stand-in so far; real LinkedIn refuses a made-up one correctly).

## Found by the real-account check, 11 Dec
- [x] App tokens: GitHub reports push: false for every App token, so live delivery refused every website. Now checks the token's own permission and that the repository is covered.
- [x] Domain sign-ups (is-a-dev/register etc.) no longer score as contributions.
- [x] A new case study no longer shows the same sentence twice.
- [ ] GitHub sign-in can't work on localhost: both GitHub apps only accept autofill-rho.vercel.app. Add a localhost callback, or a second app for development.
- [x] Writing to other people's sites: 3 of 5 popular templates now take new projects (lists inside objects, Markdown folders, link copying, optional fields, date formats; undo deletes added files). Refused with a reason: cards written by hand in JSX (soumyajit4419/Portfolio), and a list a script rewrites (ashutosh1919/masterPortfolio). Checked read-only; no real write to those repos.
- [ ] Case-study support is still shaped after the owner's own site.
- [ ] New case studies are thin (note and stack only). Could fill "why" and "how" from the README, without inventing.
- [ ] Remove `extension/`. It is unused and posts to a domain that belongs to someone else.

## Agent

- [x] Automatic by default, 3 a day, with reasons and undo.
- [x] Test mode on localhost; Groq support and `npm run ai:key`.
- [ ] Try a real Groq key.
- [ ] One real add and undo on a website repository (needs the owner's OK).
- [ ] One real GitHub sign-in.
