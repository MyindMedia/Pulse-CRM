import { ALLOWED_REDIRECT_ORIGINS } from "@/lib/clerk-domains";

const DEFAULT_DESTINATION = "/dashboard";

/**
 * Validate a post-sign-in destination.
 *
 * Allows relative paths starting with "/" (never protocol-relative "//") and
 * absolute http(s) URLs whose origin is the current origin, studiopulse.tech,
 * or an allowlisted satellite origin. Rejects backslashes, control characters,
 * encoded tricks, credentials, and any non-http(s) scheme. Sign-in and sign-up
 * paths loop back to the dashboard.
 */
export function safeRedirect(
  raw: string | null | undefined,
  currentOrigin?: string,
): string {
  if (typeof raw !== "string") return DEFAULT_DESTINATION;
  const trimmed = raw.trim();
  if (trimmed === "") return DEFAULT_DESTINATION;

  // Reject control characters, whitespace tricks, raw and encoded backslashes.
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(trimmed)) return DEFAULT_DESTINATION;
  if (/%5c/i.test(trimmed)) return DEFAULT_DESTINATION;

  // Reject protocol-relative and any scheme other than http(s).
  if (trimmed.startsWith("//")) return DEFAULT_DESTINATION;
  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== "http" && scheme !== "https") return DEFAULT_DESTINATION;
  }

  let pathname: string;
  let rest = "";
  let keepOrigin = false;
  if (/^https?:\/\//i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      return DEFAULT_DESTINATION;
    }
    if (url.username !== "" || url.password !== "") return DEFAULT_DESTINATION;
    const allowed = new Set<string>(ALLOWED_REDIRECT_ORIGINS);
    allowed.add("https://studiopulse.tech");
    if (currentOrigin) allowed.add(currentOrigin);
    if (!allowed.has(url.origin)) return DEFAULT_DESTINATION;
    // Same-origin destinations stay relative; cross-origin allowed
    // destinations (satellites) must keep their origin, or the return trip
    // lands on the wrong host.
    keepOrigin = Boolean(currentOrigin) && url.origin !== currentOrigin;
    pathname = url.pathname;
    rest = url.search + url.hash;
  } else if (trimmed.startsWith("/")) {
    // Parse relative URLs so pathname, search, and hash stay separated.
    let url: URL;
    try {
      url = new URL(trimmed, currentOrigin && /^https?:\/\//i.test(currentOrigin) ? currentOrigin : "http://local.invalid");
    } catch {
      return DEFAULT_DESTINATION;
    }
    pathname = url.pathname;
    rest = url.search + url.hash;
  } else {
    return DEFAULT_DESTINATION;
  }

  // Collapse duplicate slashes and strip dot segments so "/a//b" and "/./a"
  // normalize before the loop check.
  const clean = normalizePath(pathname);
  if (/^\/(sign-in|sign-up)(\/|$)/i.test(clean)) return DEFAULT_DESTINATION;
  return (keepOrigin ? new URL(trimmed).origin : "") + clean + rest;
}

function normalizePath(path: string): string {
  const segments = path.split("/");
  const out: string[] = [];
  for (const segment of segments) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      out.pop();
      continue;
    }
    out.push(segment);
  }
  return "/" + out.join("/");
}

/** Normalize a phone number to E.164, or null when it cannot be parsed. */
export function normalizePhone(raw: string, countryCode: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits === "") return null;
  const cc = countryCode.replace("+", "");
  if (!/^\d{1,4}$/.test(cc)) return null;
  let e164: string;
  if (raw.trim().startsWith("+")) {
    e164 = "+" + digits;
  } else if (digits.startsWith(cc) && digits.length > cc.length) {
    e164 = "+" + digits;
  } else {
    e164 = "+" + cc + digits;
  }
  // E.164 allows 8 to 15 digits after the plus.
  if (e164.length < 9 || e164.length > 16) return null;
  return e164;
}

/** Whether SMS one-time codes are enabled. Read directly so Next inlines it. */
export function isSmsEnabled(): boolean {
  return process.env.NEXT_PUBLIC_PULSE_SMS_AUTH_ENABLED === "true";
}

export type AuthErrorKind = "wrong" | "expired" | "rate" | "locked" | "network" | "generic";

interface ClerkLikeError {
  code?: string;
  message?: string;
  status?: number;
}

/** Map a Clerk error to a user-safe kind. Raw server messages are never shown. */
export function classifyAuthError(error: ClerkLikeError | null | undefined): AuthErrorKind {
  if (!error) return "generic";
  const code = error.code ?? "";
  if (code === "form_code_incorrect") return "wrong";
  if (code === "verification_expired") return "expired";
  if (code === "too_many_requests" || error.status === 429) return "rate";
  if (code === "verification_failed" || code === "user_locked") return "locked";
  if (code === "form_identifier_not_found") return "generic";
  // An unknown code with no HTTP status usually means the request never landed.
  if (code === "" && error.status === undefined) return "network";
  return "generic";
}

/** Copy shown for each error kind. Never includes the raw server message. */
export function authErrorCopy(kind: AuthErrorKind): string {
  switch (kind) {
    case "wrong":
      return "That code didn't match. Try again.";
    case "expired":
      return "That code expired. Send a new one.";
    case "rate":
      return "Too many attempts. Wait a moment, then try again.";
    case "locked":
      return "This sign-in is temporarily locked. Use another option or try again later.";
    case "network":
      return "We couldn't reach Pulse. Check your connection and try again.";
    default:
      return "Something went wrong. Try again.";
  }
}