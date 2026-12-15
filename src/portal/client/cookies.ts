import type { Session } from "./types";

const SESSION = "fx.customer";
const JWT = "fx.customer.jwt";
const START = "fx.customer.start";
const DURATION = "fx.customer.duration";
const SSO = "fx.customer.sso";
const ALL_NAMES = [SESSION, JWT, START, DURATION, SSO];

const MAX_COOKIE_SECONDS = 86400;

function isHostOnly(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname.includes(":") ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)
  );
}

/** Attribute string shared by every session cookie write. */
export function cookieAttributes(
  hostname: string,
  maxAgeSeconds: number,
): string {
  const maxAge = Math.max(
    0,
    Math.floor(Math.min(maxAgeSeconds, MAX_COOKIE_SECONDS)),
  );
  const parts = ["Path=/", `Max-Age=${maxAge}`];
  if (!isHostOnly(hostname)) parts.push(`Domain=${hostname}`);
  parts.push("Secure", "SameSite=Lax");
  return parts.join("; ");
}

function setCookie(
  doc: Document,
  name: string,
  value: string,
  attributes: string,
): void {
  doc.cookie = `${encodeURIComponent(name)}=${encodeURIComponent(value)}; ${attributes}`;
}

/**
 * The cookies by name. When a name appears more than once, such as a copy set by another
 * subdomain, the first one wins, as on the server, so the browser and the members middleware
 * read the same session.
 */
function parseCookies(doc: Document): Map<string, string> {
  const cookies = new Map<string, string>();
  for (const pair of doc.cookie.split(";")) {
    const index = pair.indexOf("=");
    if (index < 0) continue;
    try {
      const name = decodeURIComponent(pair.slice(0, index).trim());
      if (cookies.has(name)) continue;
      cookies.set(name, decodeURIComponent(pair.slice(index + 1).trim()));
    } catch {
      // Not ours or corrupted: skip it. A missing cookie yields no session.
    }
  }
  return cookies;
}

/** Reads the stored session, or `null` if it is missing, malformed or expired. */
export function readSession(
  doc: Document = document,
  now: Date = new Date(),
): Session | null {
  const cookies = parseCookies(doc);
  const sessionToken = cookies.get(SESSION);
  const jwt = cookies.get(JWT);
  const start = cookies.get(START);
  const duration = cookies.get(DURATION);
  if (!sessionToken || !jwt || !start || !duration) return null;

  const expiresIn = Number(duration);
  const startTime = Date.parse(start);
  if (!Number.isFinite(expiresIn) || Number.isNaN(startTime)) return null;
  if (startTime + expiresIn * 1000 < now.getTime()) return null;

  const session: Session = { sessionToken, jwt, start, expiresIn };
  const sso = cookies.get(SSO);
  if (sso) session.sso = sso;
  return session;
}

/** Writes all session cookies. Cookie lifetime is capped at one day. */
export function writeSession(
  session: Session,
  doc: Document = document,
  now: Date = new Date(),
): void {
  void now;
  const hostname = doc.location.hostname;
  const attributes = cookieAttributes(hostname, session.expiresIn);
  setCookie(doc, SESSION, session.sessionToken, attributes);
  setCookie(doc, JWT, session.jwt, attributes);
  setCookie(doc, START, session.start, attributes);
  setCookie(doc, DURATION, String(session.expiresIn), attributes);
  if (session.sso === undefined) {
    setCookie(doc, SSO, "", cookieAttributes(hostname, 0));
  } else {
    setCookie(doc, SSO, session.sso, attributes);
  }
}

/** Removes every session cookie, including a host-only duplicate. */
export function clearSession(doc: Document = document): void {
  const hostname = doc.location.hostname;
  const withDomain = cookieAttributes(hostname, 0);
  const hostOnly = "Path=/; Max-Age=0; Secure; SameSite=Lax";
  for (const name of ALL_NAMES) {
    setCookie(doc, name, "", withDomain);
    setCookie(doc, name, "", hostOnly);
  }
}
