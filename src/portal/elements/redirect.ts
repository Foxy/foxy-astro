/**
 * Where to go after signing in, as an absolute URL. The current URL's
 * `redirect` parameter wins when it is a path on the same site; anything else
 * in it is ignored, so a crafted link cannot send the customer to another
 * site. Otherwise `fallback`, which the page author chose, when it is an
 * http(s) URL or a path. Returns null when there is neither.
 *
 * The result is absolute so that no later parse can change its origin: a
 * same-site path such as "/.//x" parses to the path "//x", which as a
 * relative URL would name the host "x".
 */
export function redirectTarget(
  currentUrl: URL,
  fallback?: string,
): string | null {
  const requested = sameSitePath(
    currentUrl.searchParams.get("redirect"),
    currentUrl,
  );
  if (requested) return requested;
  return fallback ? fallbackTarget(fallback, currentUrl) : null;
}

/** `value` as an absolute URL when it is a path on `base`'s site. */
function sameSitePath(value: string | null, base: URL): string | null {
  if (
    !value ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    // URL parsing drops tabs and newlines, which could turn "/\t/x" into "//x".
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return null;
  }
  return isSameSite(url, base) ? url.href : null;
}

function fallbackTarget(value: string, base: URL): string | null {
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.origin === base.origin && !isSameSite(url, base)) return null;
  return url.href;
}

/** Same origin, with a path that stays a path when read on its own. */
function isSameSite(url: URL, base: URL): boolean {
  return url.origin === base.origin && !url.pathname.startsWith("//");
}

/** Leaves the page. The one place the portal elements navigate from. */
export function navigate(url: string): void {
  location.assign(url);
}

/**
 * Navigates to the redirect target (see `redirectTarget`; `fallback` is the
 * page author's choice). Returns false, and stays, when there is no target or
 * it is the page the customer is already on.
 */
export function goToRedirect(fallback?: string): boolean {
  const here = new URL(location.href);
  const target = redirectTarget(here, fallback);
  if (!target) return false;
  const next = new URL(target, here);
  if (
    next.origin === here.origin &&
    next.pathname === here.pathname &&
    next.search === here.search
  ) {
    return false;
  }
  navigate(target);
  return true;
}
