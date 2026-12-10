import { sourceLabel } from "../portfolio/sections";
import type { SourceCatalogEntry } from "./types";

export const SOURCE_CATALOG: SourceCatalogEntry[] = [
  {
    type: "github",
    name: "GitHub",
    blurb: "Your public repositories, releases and merged pull requests.",
    live: true,
    auth: "oauth",
    fields: [
      {
        key: "accessToken",
        label: "Personal access token",
        secret: true,
        optional: true,
        placeholder: "ghp_… or github_pat_…",
      },
    ],
    apiNotes:
      "Official GitHub REST + Search APIs. OAuth scopes: read:user, user:email. Public repos need no extra repo scope. Private repos are not requested.",
  },
  {
    type: "gitlab",
    name: "GitLab",
    blurb: "Projects you own on gitlab.com.",
    live: true,
    auth: "oauth",
    fields: [
      { key: "accessToken", label: "Personal access token", secret: true, placeholder: "glpat-…" },
    ],
    apiNotes: "Official GitLab API v4. Sign in with GitLab (scope read_api), or paste a personal access token. Hosted gitlab.com only.",
  },
  {
    type: "npm",
    name: "npm",
    blurb: "Packages published under your username.",
    live: true,
    auth: "public-id",
    fields: [{ key: "username", label: "npm username", placeholder: "your-handle" }],
    apiNotes: "Public npm registry search API. No OAuth. Only packages the registry attributes to that maintainer.",
  },
  {
    type: "pypi",
    name: "PyPI",
    blurb: "Python packages. PyPI can’t list them by user, so name the ones that are yours.",
    live: true,
    auth: "public-id",
    fields: [
      { key: "projects", label: "Package names, separated by commas", placeholder: "my-package, another-package" },
      { key: "username", label: "PyPI username (optional)", optional: true, placeholder: "your-handle" },
    ],
    apiNotes:
      "Official PyPI JSON API (/pypi/<project>/json). PyPI has no documented endpoint that lists a username’s projects — the profile page is HTML only — so projects are named explicitly rather than scraped. Ownership is not asserted by the API and is never claimed.",
  },
  {
    type: "devto",
    name: "Dev.to",
    blurb: "Your published articles.",
    live: true,
    auth: "public-id",
    fields: [{ key: "username", label: "Dev.to username", placeholder: "your-handle" }],
    apiNotes: "Official Forem API. Public articles by username. An API key is not required for public posts.",
  },
  {
    type: "arxiv",
    name: "arXiv",
    blurb: "Papers matching your author name. Check for namesakes before adding.",
    live: true,
    auth: "public-id",
    fields: [{ key: "author", label: "Author name as used on arXiv", placeholder: "Ada Lovelace" }],
    apiNotes: "Official arXiv Atom API. Name matching can be ambiguous; results are marked uncertain when coauthors dominate.",
  },
  {
    type: "orcid",
    name: "ORCID",
    blurb: "Public works on your ORCID record.",
    live: true,
    auth: "public-id",
    fields: [{ key: "orcid", label: "ORCID iD", placeholder: "0000-0000-0000-0000" }],
    apiNotes: "Official public ORCID API v3. Only public works. No OAuth required for public records.",
  },
  {
    type: "kaggle",
    name: "Kaggle",
    blurb: "Notebooks you’ve published.",
    live: true,
    auth: "token",
    fields: [
      { key: "username", label: "Kaggle username", placeholder: "handle" },
      { key: "apiKey", label: "API key from kaggle.json", secret: true },
    ],
    apiNotes:
      "Official Kaggle REST API with HTTP basic auth (username + API key). Competition leaderboard placement is not reliably exposed for an arbitrary user, so the MVP ingests kernels you authored. Rankings can be added later if Kaggle returns them for the authenticated account.",
  },
  {
    type: "hashnode",
    name: "Hashnode",
    blurb: "Restricted since May 2026. Import a post URL instead.",
    live: false,
    auth: "manual",
    fields: [],
    apiNotes:
      "Hashnode retired free GraphQL API access on 2026-05-13; reading now requires a paid Pro plan, and the unauthenticated endpoint redirects to their announcement. Rather than ship a connector that always fails, import the post URL manually.",
  },
  {
    type: "linkedin",
    name: "LinkedIn",
    blurb: "Share portfolio items as posts, and find your roles, certificates and public posts.",
    live: false,
    publish: true,
    auth: "oauth",
    fields: [],
    apiNotes:
      "Publishing uses LinkedIn’s official Share on LinkedIn product (w_member_social). Reading the member’s profile and posts uses the signed-in browser session imported from Cookie-Editor, because LinkedIn’s official API offers neither to self-serve apps. Only the member’s own profile and public posts are kept through LinkedIn’s web session, and the imported cookies are encrypted at rest.",
  },
  {
    type: "devpost",
    name: "Devpost",
    blurb: "No public user API. Import a hackathon project with a link.",
    live: false,
    auth: "manual",
    fields: [],
    apiNotes: "Devpost does not provide a documented public API for a user’s hackathon history. Import the project URL and facts you can verify.",
  },
  {
    type: "notion",
    name: "Notion",
    blurb: "Coming later via official Notion OAuth. Import a page URL for now.",
    live: false,
    auth: "manual",
    fields: [],
    apiNotes: "Notion has an official OAuth API, but capability depends on which databases the user shares. Deferred to keep the MVP focused.",
  },
  {
    type: "gdrive",
    name: "Google Drive",
    blurb: "Certificates in Drive need OAuth + user-selected files. Import the credential instead.",
    live: false,
    auth: "manual",
    fields: [],
    apiNotes:
      "Google Drive has a real OAuth API, but scanning a whole drive for certificates is invasive and unreliable. MVP uses explicit credential import.",
  },
  {
    type: "youtube",
    name: "YouTube",
    blurb: "YouTube Data API is available; not in the first live set. Import a talk URL.",
    live: false,
    auth: "manual",
    fields: [],
    apiNotes: "YouTube Data API v3 can list a channel’s uploads with an API key or OAuth. Deferred.",
  },
  {
    type: "manual",
    name: "Added by hand",
    blurb: "Certifications, awards, talks, and anything a platform will not expose.",
    live: true,
    auth: "manual",
    fields: [],
    apiNotes: "User-supplied facts only. The curator will not invent missing dates, ranks, or issuers.",
  },
];

/** Display name for where an item came from. `sourceLabel` stays the stable id used in the public JSON. */
export function sourceName(sourceType: string, payload?: unknown) {
  const id = sourceLabel(sourceType, payload);
  return SOURCE_CATALOG.find(({ type }) => type === id)?.name ?? id;
}
