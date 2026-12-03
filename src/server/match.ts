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
 * The forms of a request pathname that rules are checked against. A router
 * may serve any of them, so a rule that matches one applies:
 *
 * - the router form: decoded with `decodeURI` until it stops changing, so
 *   reserved escapes such as `%2F` stay encoded, with repeated slashes
 *   collapsed. This is the path Astro's router matches.
 * - the fully decoded form: the same with `decodeURIComponent`, so `%2F`
 *   becomes a slash.
 * - each of those without a trailing `/index.html` or `.html`, because
 *   Astro serves `/members.html` and `/members/index.html` as `/members`.
 *
 * With `decoded: true` (for a path Astro has already decoded, such as
 * `context.url.pathname`), an escape that does not decode is kept as
 * literal text: `/sale/100%-off` is a valid decoded path.
 *
 * Throws a `URIError`, for the caller to answer 400, when:
 * - the path is not `decoded` and its first decode fails;
 * - the path is still encoded after 10 decodes;
 * - any decoding stage has a `.` or `..` segment (also as `%2e`), a backslash
 *   or a NUL. No legitimate link contains these once decoded, and routers
 *   disagree on what they mean, so such a path could be checked as one page
 *   and served as another.
 */
export function pathForms(
  pathname: string,
  options: { decoded?: boolean } = {},
): string[] {
  const lenient = options.decoded === true;
  const forms = new Set<string>();
  for (const decoder of [decodeURI, decodeURIComponent]) {
    const form = normalise(decodeRepeatedly(pathname, decoder, lenient));
    forms.add(form);
    forms.add(withoutHtmlSuffix(form));
  }
  return [...forms];
}

function normalise(path: string): string {
  const collapsed = path.replace(/\/{2,}/g, "/");
  return collapsed.startsWith("/") ? collapsed : "/" + collapsed;
}

/** `/a/index.html` → `/a/`, `/a.html` → `/a`, as Astro's router does. */
function withoutHtmlSuffix(path: string): string {
  if (path.endsWith("/index.html")) return path.slice(0, -"index.html".length);
  if (path.endsWith(".html")) return path.slice(0, -".html".length) || "/";
  return path;
}

/** Throws a `URIError` if `stage` has a dot segment, a backslash or a NUL. */
function assertSafe(stage: string): void {
  if (
    stage.includes("\\") ||
    stage.includes("\0") ||
    stage.split("/").some((segment) => {
      // A leftover "%2e" (decoding stopped early) is still a dot to the URL
      // parser that may see the path later.
      const dots = segment.replace(/%2e/gi, ".");
      return dots === "." || dots === "..";
    })
  ) {
    throw new URIError(
      "Foxy members: the path has a dot segment, a backslash or a NUL.",
    );
  }
}

/** Decodes each run of escapes on its own, keeping a run that does not decode as literal text. */
function decodeLeniently(
  path: string,
  decoder: (text: string) => string,
): string {
  return path.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    try {
      return decoder(run);
    } catch {
      return run;
    }
  });
}

function decodeRepeatedly(
  pathname: string,
  decoder: (text: string) => string,
  lenient: boolean,
): string {
  assertSafe(pathname);
  let current: string;
  try {
    current = decoder(pathname);
  } catch (error) {
    // A path that was never decoded must decode: Astro rejects it too.
    if (!lenient) throw error;
    current = decodeLeniently(pathname, decoder);
  }
  assertSafe(current);
  if (current === pathname) return current;
  for (let i = 1; i < MAX_DECODES; i++) {
    let next: string;
    try {
      next = decoder(current);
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
    further = decoder(current);
  } catch {
    return current;
  }
  if (further !== current) {
    throw new URIError("Foxy members: the path is encoded too many times.");
  }
  return current;
}
