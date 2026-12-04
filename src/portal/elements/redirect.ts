/**
 * Where to go after signing in or up, as an absolute URL. The current URL's
 * `redirect` parameter wins when it is a path on the same site; anything else
 * in it is ignored, so a crafted link cannot send the customer to another
 * site, whatever `allowExternal` says. Otherwise `fallback`, the component's
 * `redirect` prop (see `propTarget`). Returns null when there is neither.
 *
 * The result is absolute so that no later parse can change its origin: a
 * same-site path such as "/.//x" parses to the path "//x", which as a
 * relative URL would name the host "x".
 */
export function redirectTarget(
  currentUrl: URL,
  fallback?: string,
  allowExternal = false,
): string | null {
  const requested = sameSitePath(
    currentUrl.searchParams.get("redirect"),
    currentUrl,
  );
  if (requested) return requested;
  return fallback ? propTarget(fallback, currentUrl, allowExternal) : null;
}

/**
 * A component's `redirect` prop as an absolute URL, or null when it is
 * refused. By default it must stay on `base`'s site: a path, checked like the
 * `redirect` parameter, or an absolute http(s) URL with the same origin. With
 * `allowExternal` (the `allowExternalRedirect` prop), an absolute http(s) URL
 * on another site is accepted too. Protocol-relative values, backslashes and
 * control characters are refused either way.
 */
export function propTarget(
  value: string,
  base: URL,
  allowExternal = false,
): string | null {
  const target = resolveProp(value, base, allowExternal);
  if (!target && value) {
    console.warn(
      `Foxy: the redirect ${JSON.stringify(value)} was ignored. Use a path on this site, such as "/account"${allowExternal ? "" : ", or set allowExternalRedirect for an address on another site"}.`,
    );
  }
  return target;
}

function resolveProp(
  value: string,
  base: URL,
  allowExternal: boolean,
): string | null {
  if (!value || hasUnsafeCharacters(value)) return null;
  // A path gets exactly the checks of the `redirect` parameter; one they
  // refuse is never read as anything else.
  if (value.startsWith("/")) return sameSitePath(value, base);
  let url: URL;
  try {
    // Absolute only: no base, so "evil.test" or "account" do not parse.
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.origin === base.origin)
    return isSameSite(url, base) ? url.href : null;
  return allowExternal ? url.href : null;
}

/** `value` as an absolute URL when it is a path on `base`'s site. */
function sameSitePath(value: string | null, base: URL): string | null {
  if (
    !value ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    hasUnsafeCharacters(value)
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

/**
 * Backslashes, which URL parsing reads as slashes, and control characters,
 * which it drops: either could turn "/\t/x" or "/\x" into "//x".
 */
function hasUnsafeCharacters(value: string): boolean {
  return value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value);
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
 * The redirect target for the current page (see `redirectTarget`), or null
 * when there is none or it is the page the customer is already on.
 */
export function nextTarget(
  fallback?: string,
  allowExternal = false,
): string | null {
  const here = new URL(location.href);
  const target = redirectTarget(here, fallback, allowExternal);
  if (!target) return null;
  const next = new URL(target);
  if (
    next.origin === here.origin &&
    next.pathname === here.pathname &&
    next.search === here.search
  ) {
    return null;
  }
  return target;
}

/**
 * Navigates to the redirect target (see `nextTarget`). Returns false, and
 * stays, when there is none.
 */
export function goToRedirect(
  fallback?: string,
  allowExternal = false,
): boolean {
  const target = nextTarget(fallback, allowExternal);
  if (!target) return false;
  navigate(target);
  return true;
}
