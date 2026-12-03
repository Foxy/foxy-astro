import type { APIContext, MiddlewareHandler } from "astro";
import {
  cacheSecondsFrom,
  customerApiBase,
  fetchAs,
  type CustomerApiOptions,
} from "./customer-api";
import {
  baseVariants,
  matchPath,
  normaliseBase,
  pathForms,
  stripBase,
  validatePattern,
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
   * `/shop/shop/members/x`, which Astro serves as the same page.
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

export interface MembersOptions {
  /** Store domain, such as `example.foxycart.com`. */
  store: string;
  /** Sign-in page, such as `/sign-in`. Signed-out visitors go here with `?redirect=<path>`. */
  signInUrl: string;
  /** Where signed-in customers who do not meet a rule go. Default: `signInUrl`. */
  deniedUrl?: string;
  /**
   * Checked in order; the first rule with a matching path decides. A request
   * whose path can be read as more than one path must satisfy the deciding
   * rule of each: `/members%2Fx` is checked as `/members%2Fx` and
   * `/members/x`, and `/members.html` and `/members/index.html` also as
   * `/members`, because Astro serves them as that page.
   */
  rules: MemberRule[];
  /**
   * The site's `base`, such as `/shop`. Default: Astro's
   * `import.meta.env.BASE_URL`, or `/` when that is not available.
   */
  base?: string;
  /**
   * How long Customer API answers are reused, per session. Default 60. A
   * cancelled subscription or a sign-out elsewhere can take this long to show.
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
  /** As `/shop`, or `""` for the root. */
  base: string;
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
    // with dot segments, backslashes or NULs are refused outright.
    let paths: string[];
    try {
      paths = [
        ...new Set(
          [
            ...pathForms(context.url.pathname, { decoded: true }),
            ...pathForms(new URL(context.request.url).pathname),
          ].flatMap((form) => baseVariants(form, config.base)),
        ),
      ];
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
      return locals.customer ? withCacheControl(response, PRIVATE) : response;
    }

    const verdict = await decideAll(token, rules, config.api, locals);
    if (verdict !== "allow") return respond(context, config, verdict);
    return keepPrivate(await next());
  };
}

/**
 * The signed-in customer, or null when signed out, when the session is no
 * longer valid, or when the Customer API cannot be read. For pages the
 * middleware does not cover; shares its cache.
 */
export async function getCustomer(
  context: APIContext,
  options: Pick<MembersOptions, "store" | "cacheSeconds" | "fetch">,
): Promise<FoxyLocals["customer"]> {
  const api = apiOptions(options);
  if (context.isPrerendered) return null;
  const locals = emptyLocals();
  await loadCustomer(context, api, locals);
  return locals.customer;
}

/**
 * Checks `rule` (default: signed in) for a page the middleware does not
 * cover. Returns null when the customer may see the page, after setting
 * `Astro.locals.foxy` and, in a page, marking the response `private,
 * no-store` (a Cache-Control header the page already set stays unless it
 * allows shared caching). Otherwise returns the response for the page to
 * return: a redirect to `signInUrl` or `deniedUrl`, or a 503.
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

  const response = (context as { response?: { headers?: unknown } }).response;
  if (
    response?.headers instanceof Headers &&
    !isPrivateEnough(response.headers.get("Cache-Control"))
  ) {
    response.headers.set("Cache-Control", PRIVATE);
  }
  return null;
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
  options: Pick<MembersOptions, "store" | "cacheSeconds" | "fetch">,
): CustomerApiOptions {
  customerApiBase(options.store);
  return {
    store: options.store,
    cacheSeconds: cacheSecondsFrom(options.cacheSeconds),
    fetch: options.fetch,
  };
}

function resolveOptions(options: MembersOptions): Config {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("Foxy members: options are required.");
  }
  const signInUrl = validateUrl("signInUrl", options.signInUrl);
  const deniedUrl = validateUrl(
    "deniedUrl",
    options.deniedUrl ?? options.signInUrl,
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
  const base = normaliseBase(options.base ?? siteBase());
  // A copy, so later changes to the caller's objects cannot loosen a rule.
  const rules = structuredClone(options.rules).map((rule) => ({
    ...rule,
    paths: rule.paths.map((pattern) => stripBase(pattern, base)),
  }));
  return { api: apiOptions(options), signInUrl, deniedUrl, rules, base };
}

/** Astro's `base` as the build sees it, or `/` outside Vite. */
function siteBase(): string {
  const env = (import.meta as { env?: { BASE_URL?: unknown } }).env;
  return typeof env?.BASE_URL === "string" && env.BASE_URL !== ""
    ? env.BASE_URL
    : "/";
}

/**
 * Accepts a site path (`/sign-in`) or an absolute http(s) URL, without a
 * fragment, whose path decodes cleanly: an exemption that could not be
 * computed would make the page redirect to itself.
 */
function validateUrl(name: string, value: unknown): string {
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
        pathForms(url.pathname);
      } catch {
        throw new TypeError(
          `Foxy members: "${name}" has a path that does not decode cleanly (a malformed %-escape, a dot segment, a backslash or a NUL): ${JSON.stringify(value)}.`,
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
 * `pathForms`, with and without the base, without a trailing slash), or
 * none when it points elsewhere. Its path was checked when the options were
 * resolved, so it decodes.
 */
function sitePaths(target: string, url: URL, base: string): string[] {
  const resolved = new URL(target, url);
  if (resolved.origin !== url.origin) return [];
  return pathForms(resolved.pathname)
    .flatMap((form) => baseVariants(form, base))
    .map(withoutTrailingSlash);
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
 * Whether a page's own Cache-Control value may stay on a protected response:
 * it must be set and must not allow shared caches (`public`, `s-maxage`).
 */
function isPrivateEnough(value: string | null): boolean {
  if (value === null) return false;
  return !value.split(",").some((directive) => {
    const name = directive.split("=")[0].trim().toLowerCase();
    return name === "public" || name === "s-maxage";
  });
}

/** A protected response must never be stored by a shared cache. */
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
