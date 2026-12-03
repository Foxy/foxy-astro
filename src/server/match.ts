/**
 * Path matching for members rules.
 *
 * Paths are case-sensitive, like Astro's routing: `/members/*` does not match
 * `/MEMBERS/x`. Patterns are full URL paths, including the site's `base`.
 */

/** How many times a path is decoded before it counts as malformed. Astro uses the same limit. */
const MAX_DECODES = 10;

/**
 * Whether `pathname` matches `pattern`. A pattern ending in `/*` matches that
 * prefix itself and anything below it: `/members/*` matches `/members`,
 * `/members/` and `/members/a/b`, but not `/membership`. Any other pattern
 * matches exactly, ignoring one trailing slash. There are no other wildcards.
 */
export function matchPath(pattern: string, pathname: string): boolean {
  if (pattern.endsWith("/*")) {
    const prefix = pattern.slice(0, -2);
    return pathname === prefix || pathname.startsWith(prefix + "/");
  }
  return withoutTrailingSlash(pattern) === withoutTrailingSlash(pathname);
}

function withoutTrailingSlash(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

/** Throws a `TypeError` unless `pattern` is an absolute path with an optional trailing `/*`. */
export function validatePattern(pattern: string): void {
  const text = typeof pattern === "string" ? pattern : "";
  const body = text.endsWith("/*") ? text.slice(0, -1) : text;
  const segments = body.split("/").slice(1);
  if (
    !text.startsWith("/") ||
    text.startsWith("//") ||
    /[*?#%\\]/.test(body) ||
    body.includes("//") ||
    segments.some((segment) => segment === "." || segment === "..")
  ) {
    throw new TypeError(
      `Foxy members: invalid path pattern ${JSON.stringify(pattern)}. Use an absolute path such as "/members" or "/members/*".`,
    );
  }
}

/**
 * The form of a request pathname that rules are checked against: decoded
 * until it stops changing (encoded slashes included), with repeated slashes
 * collapsed.
 *
 * Throws a `URIError`, for the caller to answer 400, when:
 * - the path cannot be decoded at all, or is still encoded after 10 decodes;
 * - any decoded stage has a `.` or `..` segment, a backslash or a NUL. No
 *   legitimate link contains these once decoded, and routers disagree on what
 *   they mean, so such a path could be checked as one page and served as
 *   another.
 */
export function requestPath(pathname: string): string {
  const decoded = decode(pathname);
  const path = decoded.replace(/\/{2,}/g, "/");
  return path.startsWith("/") ? path : "/" + path;
}

/** Throws a `URIError` if `stage` has a dot segment, a backslash or a NUL. */
function assertSafe(stage: string): void {
  if (
    stage.includes("\\") ||
    stage.includes("\0") ||
    stage.split("/").some((segment) => segment === "." || segment === "..")
  ) {
    throw new URIError(
      "Foxy members: the path has a dot segment, a backslash or a NUL.",
    );
  }
}

function decode(pathname: string): string {
  assertSafe(pathname);
  // The first decode must succeed: a malformed path is rejected.
  let current = decodeURIComponent(pathname);
  assertSafe(current);
  if (current === pathname) return current;
  for (let i = 1; i < MAX_DECODES; i++) {
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      // A literal "%" left after decoding: this is as far as the path decodes,
      // the same place Astro's router stops.
      return current;
    }
    assertSafe(next);
    if (next === current) return current;
    current = next;
  }
  let further: string;
  try {
    further = decodeURIComponent(current);
  } catch {
    return current;
  }
  if (further !== current) {
    throw new URIError("Foxy members: the path is encoded too many times.");
  }
  return current;
}
