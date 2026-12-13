import { z } from "zod";

/**
 * Cookie-Editor exports the browser's cookies as a JSON array. LinkedIn's
 * public API does not grant member post reads to self-serve apps, so the
 * member can instead hand us the session their own browser already has.
 *
 * Only linkedin.com cookies are kept. The two required cookies are:
 *   - li_at: the signed-in session
 *   - JSESSIONID: the CSRF token LinkedIn's web API expects
 *
 * The result is encrypted before it reaches the database (see session.ts).
 */

const MAX_EXPORT_BYTES = 256_000;
const MAX_COOKIES = 500;
const MAX_COOKIE_VALUE = 16_384;
const DEFAULT_SESSION_DAYS = 30;

const CookieEntry = z.object({
  name: z.string().min(1).max(100),
  value: z.string().max(MAX_COOKIE_VALUE),
  domain: z.string().max(255).optional(),
  expirationDate: z.number().finite().optional(),
  session: z.boolean().optional(),
});

const Export = z.array(CookieEntry).min(1).max(MAX_COOKIES);

export type ParsedLinkedInCookies = {
  cookieHeader: string;
  csrfToken: string;
  expiresAt: Date;
  cookieCount: number;
};

export type CookieParseResult =
  | { ok: true; cookies: ParsedLinkedInCookies }
  | { ok: false; error: string };

function isLinkedInDomain(domain: string | undefined) {
  if (!domain) return false;
  const normalized = domain.trim().toLowerCase().replace(/^\./, "");
  return normalized === "linkedin.com" || normalized.endsWith(".linkedin.com");
}

/** Cookie names must be valid header tokens. */
function isSafeCookieName(name: string) {
  return /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name);
}

/** Cookie header values cannot contain separators or newlines. */
function isSafeCookieValue(value: string) {
  return !/[\r\n;]/.test(value);
}

function unquote(value: string) {
  return value.replace(/^"+|"+$/g, "");
}

export function parseLinkedInCookieExport(input: string): CookieParseResult {
  const raw = input.trim();
  if (!raw) {
    return { ok: false, error: "Paste the JSON you exported from Cookie-Editor." };
  }
  if (Buffer.byteLength(raw, "utf8") > MAX_EXPORT_BYTES) {
    return { ok: false, error: "That export is too large. Export the LinkedIn tab only." };
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return {
      ok: false,
      error: "That doesn't look like Cookie-Editor JSON. Use Export -> JSON and paste the copied text.",
    };
  }

  const parsed = Export.safeParse(json);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Cookie-Editor exports a JSON array of cookies. Paste the whole export.",
    };
  }

  const linkedInCookies = parsed.data.filter((cookie) => isLinkedInDomain(cookie.domain));
  if (linkedInCookies.length === 0) {
    return { ok: false, error: "No linkedin.com cookies found. Export from the LinkedIn tab while signed in." };
  }

  // Last value wins, matching how a browser resolves duplicate names.
  const byName = new Map<string, string>();
  for (const cookie of linkedInCookies) {
    const name = cookie.name.trim();
    if (!name || !isSafeCookieName(name) || !isSafeCookieValue(cookie.value)) {
      return { ok: false, error: "That export contains a malformed cookie. Export again from Cookie-Editor." };
    }
    byName.set(name, cookie.value);
  }

  const liAt = byName.get("li_at");
  if (!liAt) {
    return { ok: false, error: "The export is missing the li_at cookie. Export from linkedin.com while signed in." };
  }

  const jsession = byName.get("JSESSIONID");
  if (!jsession) {
    return { ok: false, error: "The export is missing JSESSIONID. Reload LinkedIn, then export again." };
  }

  const csrfToken = unquote(jsession).trim();
  if (!csrfToken) {
    return { ok: false, error: "The JSESSIONID cookie is empty. Reload LinkedIn, then export again." };
  }

  const liAtEntry = linkedInCookies.findLast((cookie) => cookie.name === "li_at");
  const expirySeconds = liAtEntry?.expirationDate;
  const expiresAt = expirySeconds
    ? new Date(expirySeconds * 1000)
    : new Date(Date.now() + DEFAULT_SESSION_DAYS * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(expiresAt.valueOf())) {
    return { ok: false, error: "The export has an invalid li_at expiry. Export again from Cookie-Editor." };
  }
  if (expiresAt.getTime() <= Date.now()) {
    return { ok: false, error: "The li_at cookie in that export has already expired. Export again." };
  }

  const cookieHeader = [...byName.entries()]
    .filter(([, value]) => value.length > 0)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");

  return {
    ok: true,
    cookies: {
      cookieHeader,
      csrfToken,
      expiresAt,
      cookieCount: byName.size,
    },
  };
}
