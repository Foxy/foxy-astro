/**
 * Server-side reads from Foxy's Customer API on behalf of a signed-in customer.
 *
 * Web-standard APIs only (`fetch`, `crypto.subtle`, `AbortSignal`), so this
 * runs on Node, Deno and Cloudflare Workers alike.
 */

export interface CustomerApiOptions {
  /** Store domain, such as `example.foxycart.com`. */
  store: string;
  /**
   * How long a successful answer is reused, per session token and path, and
   * how long a refused (401) token is answered as refused without asking
   * again. Default 60. Changes made elsewhere, such as a cancelled
   * subscription or a sign-out, can take this long to show. 0 turns caching
   * off.
   */
  cacheSeconds?: number;
  fetch?: typeof fetch;
}

export type CustomerApiResult =
  | { status: "ok"; data: Record<string, unknown> }
  /** The API refused the session token (HTTP 401). */
  | { status: "unauthorized" }
  /** No usable answer: network error, timeout, any other status, or a body that is not a JSON object. */
  | { status: "unavailable" };

const DEFAULT_CACHE_SECONDS = 60;
const MAX_ENTRIES = 500;
const TIMEOUT_MS = 5000;

interface Entry {
  expires: number;
  data: Record<string, unknown>;
}

/**
 * Successful answers by `<sha256(token)> <base><path>`. The token itself is
 * never stored. Insertion order is age order, so the first key is the oldest.
 */
const cache = new Map<string, Entry>();

/** Increases with every fetch start and every eviction, to order them. */
let sequence = 0;

/**
 * When each token was last refused (401), as a `sequence` value. A fetch that
 * started before that does not cache its answer, so a 200 still in flight
 * cannot bring back a revoked session. Capped like the cache, oldest first;
 * an in-flight fetch lasts at most 5 seconds.
 */
const evictions = new Map<string, number>();

/**
 * Tokens the API refused (401), by `<sha256(token)> <base>`, with when the
 * refusal stops being reused. A refused token does not become valid again, so
 * a junk or revoked cookie costs one upstream call per `cacheSeconds` instead
 * of one per request. Capped like the cache, oldest first.
 */
const refusals = new Map<string, number>();

/** Customer API base URL for a store domain. Throws a `TypeError` for anything but a bare domain. */
export function customerApiBase(store: string): string {
  const domain = String(store)
    .trim()
    .replace(/^https:\/\//i, "")
    .replace(/\/$/, "")
    .toLowerCase();
  if (!/^[a-z0-9.-]+(:\d+)?$/.test(domain) || domain.startsWith(".")) {
    throw new TypeError(
      `Foxy: "store" must be a store domain such as "example.foxycart.com", got ${JSON.stringify(store)}.`,
    );
  }
  return `https://${domain}/s/customer`;
}

/** Validates `cacheSeconds` and applies the default. */
export function cacheSecondsFrom(value: number | undefined): number {
  if (value === undefined) return DEFAULT_CACHE_SECONDS;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new TypeError(
      `Foxy: "cacheSeconds" must be a number of seconds, 0 or more.`,
    );
  }
  return value;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Sets `key` as the newest entry of `map`, dropping the oldest past `MAX_ENTRIES`. */
function setNewest<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  while (map.size >= MAX_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  map.set(key, value);
}

function remember(key: string, entry: Entry): void {
  setNewest(cache, key, entry);
}

/** Whether `refusalKey` was refused within its window; drops an expired refusal. */
function isRefused(refusalKey: string): boolean {
  const until = refusals.get(refusalKey);
  if (until === undefined) return false;
  if (until > Date.now()) return true;
  refusals.delete(refusalKey);
  return false;
}

function forgetToken(tokenHash: string): void {
  for (const key of [...cache.keys()]) {
    if (key.startsWith(tokenHash + " ")) cache.delete(key);
  }
  setNewest(evictions, tokenHash, ++sequence);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * GETs `<store>/s/customer<path>` as the customer whose session token is
 * `token`. Successful answers are cached. A 401 drops every cached answer for
 * that token, keeps answers to requests that were already in flight out of
 * the cache, and is itself reused for `cacheSeconds` for every path of that
 * store. The caller gets its own copy of the data.
 */
export async function fetchAs(
  token: string,
  path: string,
  options: CustomerApiOptions,
): Promise<CustomerApiResult> {
  if (!path.startsWith("/")) {
    throw new TypeError(`Customer API paths must start with "/": ${path}`);
  }
  const base = customerApiBase(options.store);
  const url = base + path;
  const cacheSeconds = cacheSecondsFrom(options.cacheSeconds);
  const tokenHash = await sha256Hex(token);
  const key = `${tokenHash} ${url}`;
  const refusalKey = `${tokenHash} ${base}`;

  if (isRefused(refusalKey)) return { status: "unauthorized" };

  const cached = cache.get(key);
  if (cached) {
    if (cached.expires > Date.now()) {
      return { status: "ok", data: structuredClone(cached.data) };
    }
    cache.delete(key);
  }

  const doFetch =
    options.fetch ??
    ((input: RequestInfo | URL, init?: RequestInit) =>
      globalThis.fetch(input, init));

  const started = ++sequence;
  let response: Response;
  try {
    response = await doFetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "FOXY-API-VERSION": "1",
      },
      // A redirect is not an answer; never send the token on to another URL.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { status: "unavailable" };
  }

  if (response.status === 401) {
    forgetToken(tokenHash);
    if (cacheSeconds > 0) {
      setNewest(refusals, refusalKey, Date.now() + cacheSeconds * 1000);
    }
    await response.body?.cancel().catch(() => {});
    return { status: "unauthorized" };
  }
  if (response.status < 200 || response.status > 299) {
    await response.body?.cancel().catch(() => {});
    return { status: "unavailable" };
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return { status: "unavailable" };
  }
  if (!isObject(data)) return { status: "unavailable" };

  const revokedSince = (evictions.get(tokenHash) ?? 0) > started;
  if (cacheSeconds > 0 && !revokedSince) {
    remember(key, { expires: Date.now() + cacheSeconds * 1000, data });
  }
  return { status: "ok", data: structuredClone(data) };
}

/** Test helper: empties the cache, the eviction record and the refusals. */
export function clearCacheForTests(): void {
  cache.clear();
  evictions.clear();
  refusals.clear();
}

/** Test helper: the cache keys, oldest first. */
export function cacheKeysForTests(): string[] {
  return [...cache.keys()];
}
