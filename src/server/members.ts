import type { APIContext, MiddlewareHandler } from "astro";
import config from "virtual:@foxy.io/astro/config";
import {
  cacheSecondsFrom,
  fetchAs,
  type CustomerApiOptions,
} from "./customer-api";
import {
  baseVariants,
  matchPath,
  MAX_FORMS,
  normaliseBase,
  pathForms,
  stripBase,
  validatePattern,
  type Base,
} from "./match";

/**
 * Who may see the pages under `paths`. A rule with no condition only requires
 * a signed-in customer; a rule with both conditions requires both.
 *
 * Rules cover URL paths only. On-demand endpoints, actions and server islands
 * are served from their own paths, so a page's rule does not gate them: add
 * rules for those paths or check the customer inside them.
 */
export interface MemberRule {
  /**
   * URL paths such as `/members` (exact) or `/members/*` (that path and
   * everything below it). Case-sensitive. A rule matches with or without the
   * site's `base`: with base `/shop`, `/members/*` and `/shop/members/*` are
   * the same rule, and both cover `/members/x`, `/shop/members/x` and
   * `/shop/shop/members/x`, which Astro's router may serve as the same page.
   */
  paths: string[];
  /**
   * `true`: any active subscription. `{ code }`: an active subscription with
   * an item of that code. At most 300 subscriptions are read, and the Customer
   * API's active flag is trusted.
   */
  activeSubscription?: boolean | { code: string };
  /**
   * A customer attribute, with this exact value when `value` is given. Only
   * attributes with public visibility can be read, so a rule on a private
   * attribute never passes. The first 300 attributes are checked. Use
   * attributes that only the store sets.
   */
  attribute?: { name: string; value?: string };
}

/**
 * The middleware reads the store domain from the `store` option of the
 * `@foxy.io/astro` integration, so there is no store option here.
 */
export interface MembersOptions {
  /**
   * Sign-in page, such as `/sign-in`. Signed-out visitors go here with
   * `?redirect=<path>`. It is never gated, in any form Astro serves it as:
   * with or without the base (once, not repeated), and with `.html` or
   * `/index.html`. So if a site has both a `sign-in.html` page and a separate
   * protected `sign-in` page, both are treated as the sign-in page and
   * neither is gated.
   */
  signInUrl: string;
  /** Where signed-in customers who do not meet a rule go. Default: `signInUrl`. Never gated, like `signInUrl`. */
  deniedUrl?: string;
  /**
   * Checked in order; the first rule with a matching path decides. A request
   * whose path can be read as more than one path must satisfy the deciding
   * rule of each: `/members%2Fx` is checked as `/members%2Fx` and
   * `/members/x`, and `/members.html` and `/members/index.html` also as
   * `/members`, because Astro serves them as that page. A request path
   * longer than 2048 characters, or with more than 4 `.html` suffixes or
   * repeated bases, is answered 400.
   */
  rules: MemberRule[];
  /**
   * The site's `base`, such as `/shop`. Default: Astro's
   * `import.meta.env.BASE_URL`, or `/` when that is not available. A missing
   * leading slash is added, as Astro does. A base with escapes, such as
   * `/tienda-%C3%B1`, also matches its decoded spelling.
   */
  base?: string;
  /**
   * How long Customer API answers are reused, per session, and how long a
   * refused session token is remembered. Default 60. A cancelled
   * subscription or a sign-out elsewhere can take this long to show.
   */
  cacheSeconds?: number;
  fetch?: typeof fetch;
}

/**
 * What the middleware puts in `Astro.locals.foxy`. To type it, declare it in
 * your site's `src/env.d.ts`:
 *
 * ```ts
 * declare namespace App {
 *   interface Locals {
 *     foxy: import("@foxy.io/astro/server").FoxyLocals;
 *   }
 * }
 * ```
 */
export interface FoxyLocals {
  /** The signed-in customer, or null when signed out or the Customer API could not be read. */
  customer: {
    id: number;
    email: string;
    first_name: string;
    last_name: string;
  } | null;
  /** Item codes of the customer's active subscriptions; null until a rule needed them. */
  subscriptionCodes: string[] | null;
  /** The customer's public attributes by name; null until a rule needed them. */
  attributes: Record<string, string> | null;
}

type Customer = NonNullable<FoxyLocals["customer"]>;
type Conditions = Omit<MemberRule, "paths">;
type Verdict = "allow" | "signin" | "denied" | "unavailable";

interface Config {
  api: CustomerApiOptions;
  signInUrl: string;
  deniedUrl: string;
  /** With every pattern's base removed (see `MemberRule.paths`). */
  rules: MemberRule[];
  base: Base;
}

/** The parts of Astro's context the members code uses. */
type Context = Pick<
  APIContext,
  "url" | "cookies" | "locals" | "redirect" | "isPrerendered"
>;

const SESSION_COOKIE = "fx.customer";
const SUBSCRIPTIONS_PATH =
  "/subscriptions?is_active=true&zoom=transaction_template:items&limit=300";
const ATTRIBUTES_PATH = "/attributes?limit=300";
const PRIVATE = "private, no-store";

/**
 * Middleware that protects on-demand pages. It reads the customer's session
 * cookie, asks the Customer API who they are, and lets the request through,
 * redirects it, or answers 503 when the Customer API cannot be reached.
 * Prerendered pages cannot be protected: a rule that matches one redirects it
 * to sign-in at build time and logs a warning.
 */
export function foxyMembers(options: MembersOptions): MiddlewareHandler {
  const config = resolveOptions(options);

  return async (context, next) => {
    const locals = emptyLocals();
    setLocals(context, locals);

    // Rules are checked against every form a router may serve: forms of
    // Astro's decoded `context.url` and of the raw request path, including
    // the exact path Astro's router matches (see `pathForms`), each also with
    // the site base removed. Each form's deciding rule is enforced. Paths
    // with dot segments, backslashes or NULs are refused outright, and so
    // are paths too long or with too many forms to check.
    let paths: string[];
    try {
      paths = requestPaths(context, config.base);
    } catch {
      return new Response("Bad Request", {
        status: 400,
        headers: { "Cache-Control": "no-store" },
      });
    }
    const rules = findRules(config, paths, context.url);

    if (context.isPrerendered) {
      if (rules.length === 0) return next();
      warnPrerendered(context.url.pathname);
      return respond(context, config, "signin");
    }

    const token = await loadCustomer(context, config.api, locals);
    if (rules.length === 0) {
      const response = await next();
      // The page may show customer data, so keep it out of shared caches.
      return locals.customer ? keepPrivate(response) : response;
    }

    const verdict = await decideAll(token, rules, config.api, locals);
    if (verdict !== "allow") return respond(context, config, verdict);
    return keepPrivate(await next());
  };
}

/**
 * The signed-in customer, or null when signed out, when the session is no
 * longer valid, or when the Customer API cannot be read. For pages the
 * middleware does not cover; shares its cache. When it returns a customer in
 * a page, it marks the response `private, no-store` (see `isPrivateEnough`
 * for the page values that stay).
 */
export async function getCustomer(
  context: APIContext,
  options: Pick<MembersOptions, "cacheSeconds" | "fetch"> = {},
): Promise<FoxyLocals["customer"]> {
  const api = apiOptions(options);
  if (context.isPrerendered) return null;
  const locals = emptyLocals();
  await loadCustomer(context, api, locals);
  if (locals.customer) markPagePrivate(context);
  return locals.customer;
}

/**
 * Checks `rule` (default: signed in) for a page the middleware does not
 * cover. Returns null when the customer may see the page, after setting
 * `Astro.locals.foxy` and, in a page, marking the response `private,
 * no-store`. A Cache-Control value the page already set stays only when it
 * has `private` or `no-store` without an argument and neither `public` nor
 * `s-maxage` (see `isPrivateEnough`). In an endpoint there is no response to mark: the endpoint must
 * set `Cache-Control: private, no-store` on its own response. Otherwise
 * returns the response for the page to return: a redirect to `signInUrl` or
 * `deniedUrl`, or a 503.
 *
 * Call it in the frontmatter of the page or endpoint, and return the
 * response it gives you. If the response is not returned, the page renders
 * for everyone and is not protected.
 *
 * ```astro
 * ---
 * const blocked = await requireCustomer(Astro, options, { activeSubscription: true });
 * if (blocked) return blocked;
 * ---
 * ```
 */
export async function requireCustomer(
  context: APIContext,
  options: MembersOptions,
  rule: Conditions = {},
): Promise<Response | null> {
  const config = resolveOptions({ ...options, rules: [] });
  validateConditions(rule);
  const locals = emptyLocals();
  setLocals(context, locals);

  if (context.isPrerendered) {
    warnPrerendered(context.url.pathname);
    return respond(context, config, "signin");
  }

  const token = await loadCustomer(context, config.api, locals);
  const verdict = await decide(token, rule, config.api, locals);
  if (verdict !== "allow") return respond(context, config, verdict);
  markPagePrivate(context);
  return null;
}

/**
 * In a page (which has `Astro.response`), sets `Cache-Control: private,
 * no-store` unless the page's own value is private enough. An endpoint has no
 * response object yet; it sets its own header.
 */
function markPagePrivate(context: APIContext): void {
  const response = (context as { response?: { headers?: unknown } }).response;
  if (
    response?.headers instanceof Headers &&
    !isPrivateEnough(response.headers.get("Cache-Control"))
  ) {
    response.headers.set("Cache-Control", PRIVATE);
  }
}

/**
 * Every form of the request path that rules are checked against. Throws a
 * `URIError` for a path that is malformed, too long, or has more than
 * `MAX_FORMS` forms.
 */
function requestPaths(context: APIContext, base: Base): string[] {
  const forms = new Set([
    ...pathForms(context.url.pathname, { decoded: true }),
    ...pathForms(new URL(context.request.url).pathname),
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

function emptyLocals(): FoxyLocals {
  return { customer: null, subscriptionCodes: null, attributes: null };
}

function setLocals(context: Context, locals: FoxyLocals): void {
  (context.locals as { foxy?: FoxyLocals }).foxy = locals;
}

function warnPrerendered(pathname: string): void {
  console.warn(
    `Foxy members: ${pathname} is protected but prerendered, so it cannot check the visitor and redirects everyone to sign-in. Add "export const prerender = false" to the page.`,
  );
}

function apiOptions(
  options: Pick<MembersOptions, "cacheSeconds" | "fetch">,
): CustomerApiOptions {
  return {
    store: config.storeDomain,
    cacheSeconds: cacheSecondsFrom(options.cacheSeconds),
    fetch: options.fetch,
  };
}

function resolveOptions(options: MembersOptions): Config {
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
  return { api: apiOptions(options), signInUrl, deniedUrl, rules, base };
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

function validateConditions(rule: Conditions): void {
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
function findRules(config: Config, paths: string[], url: URL): MemberRule[] {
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

/** Strictest first: a mix of outcomes resolves to the highest. */
const SEVERITY: Record<Verdict, number> = {
  allow: 0,
  denied: 1,
  unavailable: 2,
  signin: 3,
};

/** Every rule must allow; otherwise the strictest outcome wins. */
async function decideAll(
  token: string | null | "unavailable",
  rules: Conditions[],
  api: CustomerApiOptions,
  locals: FoxyLocals,
): Promise<Verdict> {
  let worst: Verdict = "allow";
  for (const rule of rules) {
    const verdict = await decide(token, rule, api, locals);
    if (SEVERITY[verdict] > SEVERITY[worst]) worst = verdict;
    if (worst === "signin") break;
  }
  return worst;
}

/** A plausible session token: printable ASCII that fits in a header. */
function readToken(context: Context): string | null {
  const value = context.cookies.get(SESSION_COOKIE)?.value;
  if (typeof value !== "string" || value.length > 4096) return null;
  return /^[\x21-\x7e]+$/.test(value) ? value : null;
}

/**
 * Sets `locals.customer` when the session is valid. Returns the token for
 * further checks, null when signed out, or "unavailable".
 */
async function loadCustomer(
  context: Context,
  api: CustomerApiOptions,
  locals: FoxyLocals,
): Promise<string | null | "unavailable"> {
  const token = readToken(context);
  if (!token) return null;
  const result = await fetchAs(token, "/", api);
  if (result.status === "unauthorized") return null;
  if (result.status === "unavailable") return "unavailable";
  const customer = parseCustomer(result.data);
  if (!customer) return "unavailable";
  locals.customer = customer;
  return token;
}

function parseCustomer(data: Record<string, unknown>): Customer | null {
  const { id, email, first_name, last_name } = data;
  if (typeof id !== "number" || !Number.isFinite(id)) return null;
  if (typeof email !== "string") return null;
  return {
    id,
    email,
    first_name: typeof first_name === "string" ? first_name : "",
    last_name: typeof last_name === "string" ? last_name : "",
  };
}

async function decide(
  token: string | null | "unavailable",
  rule: Conditions,
  api: CustomerApiOptions,
  locals: FoxyLocals,
): Promise<Verdict> {
  if (token === "unavailable") return "unavailable";
  if (token === null) return "signin";

  const { activeSubscription, attribute } = rule;
  if (activeSubscription) {
    const result = await fetchAs(token, SUBSCRIPTIONS_PATH, api);
    if (result.status === "unauthorized") return "signin";
    if (result.status === "unavailable") return "unavailable";
    const subscriptions = parseSubscriptions(result.data);
    if (!subscriptions) return "denied";
    locals.subscriptionCodes = subscriptions.codes;
    const met =
      activeSubscription === true
        ? subscriptions.active > 0
        : subscriptions.codes.includes(activeSubscription.code);
    if (!met) return "denied";
  }

  if (attribute) {
    const result = await fetchAs(token, ATTRIBUTES_PATH, api);
    if (result.status === "unauthorized") return "signin";
    if (result.status === "unavailable") return "unavailable";
    const attributes = parseAttributes(result.data);
    if (!attributes) return "denied";
    locals.attributes = Object.fromEntries(attributes);
    const value = attributes.get(attribute.name);
    const met =
      value !== undefined &&
      (attribute.value === undefined || value === attribute.value);
    if (!met) return "denied";
  }

  return "allow";
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The embedded list `name` of `resource`, or null when it is not an array. */
function embedded(resource: unknown, name: string): unknown[] | null {
  if (!isObject(resource) || !isObject(resource._embedded)) return null;
  const list = resource._embedded[name];
  return Array.isArray(list) ? list : null;
}

/**
 * Active subscriptions and their item codes, or null when the list is
 * malformed. Entries the API does not report as active are skipped.
 */
function parseSubscriptions(
  data: Record<string, unknown>,
): { active: number; codes: string[] } | null {
  const list = embedded(data, "fx:subscriptions");
  if (!list) return null;
  let active = 0;
  const codes = new Set<string>();
  for (const subscription of list) {
    if (!isObject(subscription) || subscription.is_active !== true) continue;
    active++;
    const template = isObject(subscription._embedded)
      ? subscription._embedded["fx:transaction_template"]
      : undefined;
    for (const item of embedded(template, "fx:items") ?? []) {
      if (isObject(item) && typeof item.code === "string") codes.add(item.code);
    }
  }
  return { active, codes: [...codes] };
}

/** Attribute values by name (the first of duplicates wins), or null when the list is malformed. */
function parseAttributes(
  data: Record<string, unknown>,
): Map<string, string> | null {
  const list = embedded(data, "fx:attributes");
  if (!list) return null;
  const attributes = new Map<string, string>();
  for (const attribute of list) {
    if (
      isObject(attribute) &&
      typeof attribute.name === "string" &&
      typeof attribute.value === "string" &&
      !attributes.has(attribute.name)
    ) {
      attributes.set(attribute.name, attribute.value);
    }
  }
  return attributes;
}

function respond(
  context: Context,
  config: Config,
  verdict: Exclude<Verdict, "allow">,
): Response {
  if (verdict === "unavailable") {
    return new Response("Service unavailable", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
  const location =
    verdict === "denied"
      ? config.deniedUrl
      : signInLocation(config.signInUrl, context.url);
  return withCacheControl(context.redirect(location), "no-store", true);
}

/** `signInUrl` with `redirect=` set to the current path and query, never a full URL. */
function signInLocation(signInUrl: string, url: URL): string {
  const back = url.pathname.replace(/\/{2,}/g, "/") + url.search;
  const separator = signInUrl.includes("?") ? "&" : "?";
  return `${signInUrl}${separator}redirect=${encodeURIComponent(back)}`;
}

/**
 * Whether a page's own Cache-Control value may stay on a response that may
 * hold customer data: it must have `private` or `no-store` without an
 * argument, and neither `public` nor `s-maxage`. Anything else lets a shared
 * cache store the response: a plain `max-age`, `no-cache` (stored, only
 * revalidated), and `private="..."` or `no-cache="..."`, which cover only the
 * named header fields. Directive names are compared whole and
 * case-insensitively (`x-private-thing` is not `private`); a comma inside a
 * quoted argument does not start a directive; a value with an unclosed quote
 * does not count.
 */
function isPrivateEnough(value: string | null): boolean {
  if (value === null) return false;
  const list = directives(value);
  if (!list) return false;
  if (list.some(({ name }) => name === "public" || name === "s-maxage")) {
    return false;
  }
  return list.some(
    ({ name, hasArgument }) =>
      !hasArgument && (name === "private" || name === "no-store"),
  );
}

/**
 * The directives of a Cache-Control value: each name in lower case, and
 * whether it has an `=` argument. Commas inside a quoted argument (with `\`
 * escapes) do not split. Null when a quote is not closed.
 */
function directives(
  value: string,
): Array<{ name: string; hasArgument: boolean }> | null {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (quoted) {
      if (char === "\\") {
        current += char + (value[i + 1] ?? "");
        i++;
        continue;
      }
      if (char === '"') quoted = false;
      current += char;
    } else if (char === '"') {
      quoted = true;
      current += char;
    } else if (char === ",") {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  if (quoted) return null;
  parts.push(current);
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const equals = part.indexOf("=");
      return {
        name: (equals === -1 ? part : part.slice(0, equals))
          .trim()
          .toLowerCase(),
        hasArgument: equals !== -1,
      };
    });
}

/** A response that may hold customer data must never be stored by a shared cache. */
function keepPrivate(response: Response): Response {
  return isPrivateEnough(response.headers.get("Cache-Control"))
    ? response
    : withCacheControl(response, PRIVATE, true);
}

/** Sets Cache-Control unless already set (or always, with `force`), copying a response whose headers are read-only. */
function withCacheControl(
  response: Response,
  value: string,
  force = false,
): Response {
  if (!force && response.headers.has("Cache-Control")) return response;
  try {
    response.headers.set("Cache-Control", value);
    return response;
  } catch {
    const copy = new Response(response.body, response);
    copy.headers.set("Cache-Control", value);
    return copy;
  }
}
