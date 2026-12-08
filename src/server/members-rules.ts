import {
  matchPath,
  baseVariants,
  MAX_FORMS,
  normaliseBase,
  pathForms,
  stripBase,
  validatePattern,
  type Base,
} from "./match";
import type { MemberRule, MembersOptions } from "./members";

// Resolving and matching the members rules. This module does not read the
// integration's virtual config module, so the integration can run it when
// Astro loads the site's config, before any Vite plugin is available.

/** The options that decide which requests a rule covers. */
export type RulesOptions = Pick<
  MembersOptions,
  "signInUrl" | "deniedUrl" | "rules" | "base"
>;

export type Conditions = Omit<MemberRule, "paths">;

/** Validated options, ready to match requests against. */
export interface Rules {
  signInUrl: string;
  deniedUrl: string;
  /** With every pattern's base removed (see `MemberRule.paths`). */
  rules: MemberRule[];
  base: Base;
}

/**
 * Every form of the request path that rules are checked against. Throws a
 * `URIError` for a path that is malformed, too long, or has more than
 * `MAX_FORMS` forms.
 */
export function requestPaths(url: URL, requestUrl: URL, base: Base): string[] {
  const forms = new Set([
    ...pathForms(url.pathname, { decoded: true }),
    ...pathForms(requestUrl.pathname),
  ]);
  const paths = new Set<string>();
  for (const form of forms) {
    for (const path of baseVariants(form, base)) {
      paths.add(path);
      if (paths.size > MAX_FORMS) {
        throw new URIError("Foxy members: the path has too many forms.");
      }
    }
  }
  return [...paths];
}

export function resolveRules(options: RulesOptions): Rules {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("Foxy members: options are required.");
  }
  const base = normaliseBase(options.base ?? siteBase());
  const signInUrl = validateUrl("signInUrl", options.signInUrl, base);
  const deniedUrl = validateUrl(
    "deniedUrl",
    options.deniedUrl ?? options.signInUrl,
    base,
  );
  if (!Array.isArray(options.rules)) {
    throw new TypeError(`Foxy members: "rules" must be an array.`);
  }
  for (const rule of options.rules) {
    if (
      typeof rule !== "object" ||
      rule === null ||
      !Array.isArray(rule.paths) ||
      rule.paths.length === 0
    ) {
      throw new TypeError(
        `Foxy members: every rule needs a non-empty "paths" array.`,
      );
    }
    rule.paths.forEach(validatePattern);
    validateConditions(rule);
  }
  // A copy, so later changes to the caller's objects cannot loosen a rule.
  const rules = structuredClone(options.rules).map((rule) => ({
    ...rule,
    paths: rule.paths.map((pattern) => stripBase(pattern, base)),
  }));
  return { signInUrl, deniedUrl, rules, base };
}

/** Astro's `base` as the build sees it, or `/` outside Vite. */
function siteBase(): string {
  let base: unknown;
  try {
    // Written out in full so Vite replaces it; `import.meta.env` held in a
    // variable is not kept in step with the configured base in every setup.
    base = import.meta.env.BASE_URL;
  } catch {
    // Outside Vite, `import.meta.env` does not exist.
  }
  return typeof base === "string" && base !== "" ? base : "/";
}

/**
 * Accepts a site path (`/sign-in`) or an absolute http(s) URL, without a
 * fragment, whose path decodes cleanly: an exemption that could not be
 * computed would make the page redirect to itself.
 */
function validateUrl(name: string, value: unknown, base: Base): string {
  if (typeof value === "string" && !value.includes("#")) {
    let url: URL | null = null;
    try {
      if (/^\/(?![/\\])/.test(value)) {
        url = new URL(value, "https://site.invalid");
      } else {
        const absolute = new URL(value);
        if (absolute.protocol === "https:" || absolute.protocol === "http:") {
          url = absolute;
        }
      }
    } catch {
      // Not a URL; rejected below.
    }
    if (url) {
      try {
        targetPaths(url.pathname, base);
      } catch {
        throw new TypeError(
          `Foxy members: "${name}" has a path that does not decode cleanly (a malformed %-escape, a dot segment, a backslash, a NUL, or too many repeated bases or .html suffixes): ${JSON.stringify(value)}.`,
        );
      }
      return value;
    }
  }
  throw new TypeError(
    `Foxy members: "${name}" must be a path such as "/sign-in" or an absolute http(s) URL, without a #fragment.`,
  );
}

export function validateConditions(rule: Conditions): void {
  const { activeSubscription, attribute } = rule;
  if (
    activeSubscription !== undefined &&
    typeof activeSubscription !== "boolean" &&
    !(
      typeof activeSubscription === "object" &&
      activeSubscription !== null &&
      typeof activeSubscription.code === "string" &&
      activeSubscription.code !== ""
    )
  ) {
    throw new TypeError(
      `Foxy members: "activeSubscription" must be true, false or { code: "..." } with a non-empty code.`,
    );
  }
  if (
    attribute !== undefined &&
    !(
      typeof attribute === "object" &&
      attribute !== null &&
      typeof attribute.name === "string" &&
      attribute.name !== "" &&
      (attribute.value === undefined || typeof attribute.value === "string")
    )
  ) {
    throw new TypeError(
      `Foxy members: "attribute" must be { name: "...", value?: "..." } with a non-empty name.`,
    );
  }
}

function withoutTrailingSlash(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

/**
 * Every form of a sign-in or denied URL's path on this site (see
 * `pathForms`, without a trailing slash), or none when it points elsewhere.
 * A site with a base serves `/sign-in` and `/shop/sign-in` as the same
 * page, so each form is also taken without the base and with it added once.
 * A repeated base, such as `/shop/shop/sign-in`, is not exempt: a request
 * there that a rule covers is redirected once, to the sign-in page itself.
 * Its path was checked when the options were resolved, so it decodes.
 */
function sitePaths(target: string, url: URL, base: Base): string[] {
  const resolved = new URL(target, url);
  if (resolved.origin !== url.origin) return [];
  return targetPaths(resolved.pathname, base);
}

function targetPaths(pathname: string, base: Base): string[] {
  const paths = new Set<string>();
  for (const form of pathForms(pathname)) {
    const variants = baseVariants(form, base);
    const bare = variants[variants.length - 1];
    const prefixes = ["", ...base];
    for (const path of [...variants, ...prefixes.map((p) => p + bare)]) {
      paths.add(withoutTrailingSlash(path));
    }
  }
  return [...paths];
}

/**
 * The deciding rule of each form of the request path (the first rule that
 * matches that form), without duplicates. Empty when no form is protected.
 */
export function findRules(
  config: Rules,
  paths: string[],
  url: URL,
): MemberRule[] {
  // The sign-in and denied pages are never gated, so a rule cannot loop. The
  // request is exempt only if every form is one of those pages; otherwise
  // every form's rule applies.
  const exempt = [config.signInUrl, config.deniedUrl].flatMap((target) =>
    sitePaths(target, url, config.base),
  );
  if (paths.every((path) => exempt.includes(withoutTrailingSlash(path)))) {
    return [];
  }
  const rules = new Set<MemberRule>();
  for (const path of paths) {
    const rule = config.rules.find((candidate) =>
      candidate.paths.some((pattern) => matchPath(pattern, path)),
    );
    if (rule) rules.add(rule);
  }
  return [...rules];
}
