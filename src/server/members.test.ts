import type { APIContext, MiddlewareNext } from "astro";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearCacheForTests } from "./customer-api";
import {
  createMembersMiddleware,
  foxyMembers,
  getCustomer,
  requireCustomer,
  type FoxyLocals,
  type MemberRule,
  type MembersOptions,
} from "./members";

// The domain the unit tests' integration config has (test/virtual-config.ts).
const STORE = "shop.example.com";
const API = `https://${STORE}/s/customer`;
const TOKEN = "tok-123";
const CUSTOMER = {
  id: 7,
  email: "member@example.com",
  first_name: "Ada",
  last_name: "Lovelace",
  tax_id: "secret-ish",
};

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>;
let fetchMock: FetchMock;
/** Answers by Customer API path (without the base). */
let routes: Record<string, () => Response | Promise<Response>>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function subscription(codes: string[], isActive = true) {
  return {
    is_active: isActive,
    _embedded: {
      "fx:transaction_template": {
        _embedded: { "fx:items": codes.map((code) => ({ code })) },
      },
    },
  };
}

function subscriptions(...subs: unknown[]) {
  return json({ _embedded: { "fx:subscriptions": subs } });
}

function attributes(list: Array<{ name: string; value: string }>) {
  return json({ _embedded: { "fx:attributes": list } });
}

const SUBSCRIPTIONS_PATH =
  "/subscriptions?is_active=true&zoom=transaction_template:items&limit=300";
const ATTRIBUTES_PATH = "/attributes?limit=300";

function calls(path: string): number {
  return fetchMock.mock.calls.filter(([url]) => String(url) === API + path)
    .length;
}

interface FakeContext {
  url: URL;
  request: Request;
  locals: { foxy?: FoxyLocals };
  isPrerendered: boolean;
  cookies: { get(name: string): { value: string } | undefined };
  redirect(location: string, status?: number): Response;
  response?: { headers: Headers };
}

/**
 * `context.url` as Astro 7 passes it to middleware: the pathname is decoded
 * with `decodeURI` until it stops changing (stopping where a decode fails),
 * written back through the URL setter (which resolves dot segments and
 * re-encodes some characters), then repeated slashes are collapsed. A path
 * Astro cannot decode is answered with 400 before middleware runs; the raw
 * URL is kept here so the middleware's own check can be tested.
 */
function astroUrl(raw: URL): URL {
  const url = new URL(raw);
  let path = url.pathname;
  try {
    let decoded = decodeURI(path);
    for (let i = 0; decoded !== path; i++) {
      if (i >= 10) throw new URIError("too deep");
      path = decoded;
      try {
        decoded = decodeURI(path);
      } catch {
        break;
      }
    }
    url.pathname = decoded;
    url.pathname = url.pathname.replace(/\/{2,}/g, "/");
  } catch {
    return new URL(raw);
  }
  return url;
}

/**
 * A middleware context like Astro's: `request.url` is the raw URL and
 * `context.url` the decoded one. Cookies are parsed the way Astro does:
 * values are decoded with decodeURIComponent.
 */
function context(
  path: string,
  cookie?: string,
  extra: Partial<FakeContext> = {},
): FakeContext {
  // Concatenated, so "//members" stays a path instead of becoming a host.
  const raw = new URL(
    path.startsWith("/") ? "https://site.example" + path : path,
  );
  const url = astroUrl(raw);
  const headers = new Headers();
  if (cookie !== undefined) headers.set("cookie", cookie);
  const request = new Request(raw, { headers });
  const getCookie = vi.fn((name: string) => {
    for (const pair of (request.headers.get("cookie") ?? "").split(";")) {
      const index = pair.indexOf("=");
      if (index < 0 || pair.slice(0, index).trim() !== name) continue;
      const raw = pair.slice(index + 1).trim();
      try {
        return { value: decodeURIComponent(raw) };
      } catch {
        return { value: raw };
      }
    }
    return undefined;
  });
  return {
    url,
    request,
    locals: {},
    isPrerendered: false,
    cookies: { get: getCookie },
    redirect: (location, status = 302) =>
      new Response(null, { status, headers: { Location: location } }),
    ...extra,
  };
}

const signedIn = `fx.customer=${encodeURIComponent(TOKEN)}`;

function page(headers: HeadersInit = {}) {
  return vi.fn<MiddlewareNext>(
    async () => new Response("page", { status: 200, headers }),
  );
}

function options(
  rules: MemberRule[],
  extra: Partial<MembersOptions> = {},
): MembersOptions {
  return {
    signInUrl: "/sign-in",
    deniedUrl: "/upgrade",
    rules,
    fetch: fetchMock,
    ...extra,
  };
}

async function run(
  rules: MemberRule[],
  ctx: FakeContext,
  next = page(),
  extra: Partial<MembersOptions> = {},
) {
  const middleware = foxyMembers(options(rules, extra));
  const response = (await middleware(
    ctx as unknown as APIContext,
    next,
  )) as Response;
  return { response, next, ctx };
}

beforeEach(() => {
  clearCacheForTests();
  routes = {
    "/": () => json(CUSTOMER),
    [SUBSCRIPTIONS_PATH]: () => subscriptions(),
    [ATTRIBUTES_PATH]: () => attributes([]),
  };
  fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    const handler = url.startsWith(API)
      ? routes[url.slice(API.length)]
      : undefined;
    return handler ? handler() : json({}, 404);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const MEMBERS: MemberRule[] = [{ paths: ["/members/*"] }];

describe("foxyMembers", () => {
  it("redirects to sign-in with the path when there is no session", async () => {
    const { response, next } = await run(MEMBERS, context("/members/x"));
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(
      "/sign-in?redirect=%2Fmembers%2Fx",
    );
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(next).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("puts only the path and query in the redirect", async () => {
    const { response } = await run(
      MEMBERS,
      context("https://elsewhere.example/members/x?a=1&b=two#frag"),
    );
    expect(response.headers.get("Location")).toBe(
      "/sign-in?redirect=%2Fmembers%2Fx%3Fa%3D1%26b%3Dtwo",
    );
  });

  it("appends to a sign-in URL that already has a query", async () => {
    const { response } = await run(MEMBERS, context("/members"), page(), {
      signInUrl: "/account?view=sign-in",
    });
    expect(response.headers.get("Location")).toBe(
      "/account?view=sign-in&redirect=%2Fmembers",
    );
  });

  it("never starts the redirect value with two slashes", async () => {
    const { response } = await run(MEMBERS, context("//members/x"));
    expect(response.headers.get("Location")).toBe(
      "/sign-in?redirect=%2Fmembers%2Fx",
    );
  });

  it("lets a signed-in customer through and sets locals", async () => {
    const { response, next, ctx } = await run(
      MEMBERS,
      context("/members/x", signedIn),
    );
    expect(next).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
    expect(ctx.locals.foxy).toEqual({
      customer: {
        id: 7,
        email: "member@example.com",
        first_name: "Ada",
        last_name: "Lovelace",
      },
      subscriptionCodes: null,
      attributes: null,
    });
    const [, init] = fetchMock.mock.calls[0];
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      `Bearer ${TOKEN}`,
    );
  });

  it("uses the decoded cookie value as the token", async () => {
    // Written by the browser as "a%2Bb%2Fc%3Dd%25e".
    const token = "a+b/c=d%e";
    await run(
      MEMBERS,
      context("/members", `fx.customer=${encodeURIComponent(token)}`),
    );
    const [, init] = fetchMock.mock.calls[0];
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      `Bearer ${token}`,
    );
  });

  it("treats a token with characters a header cannot carry as no session", async () => {
    const { response } = await run(
      MEMBERS,
      context("/members", `fx.customer=${encodeURIComponent("a\nb")}`),
    );
    expect(response.headers.get("Location")).toBe(
      "/sign-in?redirect=%2Fmembers",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches the customer once for two requests within 60 seconds", async () => {
    await run(MEMBERS, context("/members/a", signedIn));
    await run(MEMBERS, context("/members/b", signedIn));
    expect(calls("/")).toBe(1);
  });

  it("marks an allowed protected response private, no-store", async () => {
    const { response } = await run(MEMBERS, context("/members", signedIn));
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("keeps a Cache-Control header the page set", async () => {
    const { response } = await run(
      MEMBERS,
      context("/members", signedIn),
      page({ "Cache-Control": "private, max-age=10" }),
    );
    expect(response.headers.get("Cache-Control")).toBe("private, max-age=10");
  });

  it("marks a response with immutable headers too", async () => {
    const next = vi.fn<MiddlewareNext>(async () => {
      const upstream = Response.redirect("https://site.example/elsewhere");
      expect(() => upstream.headers.set("x", "y")).toThrow();
      return upstream;
    });
    const { response } = await run(
      MEMBERS,
      context("/members", signedIn),
      next,
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(
      "https://site.example/elsewhere",
    );
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("redirects to deniedUrl when an active subscription is required and there is none", async () => {
    const { response, next, ctx } = await run(
      [{ paths: ["/gold/*"], activeSubscription: true }],
      context("/gold", signedIn),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/upgrade");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(next).not.toHaveBeenCalled();
    expect(ctx.locals.foxy?.subscriptionCodes).toEqual([]);
    expect(calls(SUBSCRIPTIONS_PATH)).toBe(1);
  });

  it("defaults deniedUrl to signInUrl", async () => {
    const { response } = await run(
      [{ paths: ["/gold/*"], activeSubscription: true }],
      context("/gold", signedIn),
      page(),
      { deniedUrl: undefined },
    );
    expect(response.headers.get("Location")).toBe("/sign-in");
  });

  it("allows any active subscription for activeSubscription: true", async () => {
    routes[SUBSCRIPTIONS_PATH] = () => subscriptions(subscription([]));
    const { next } = await run(
      [{ paths: ["/gold/*"], activeSubscription: true }],
      context("/gold", signedIn),
    );
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("allows a subscription whose item code matches", async () => {
    routes[SUBSCRIPTIONS_PATH] = () =>
      subscriptions(subscription(["silver"]), subscription(["x", "gold"]));
    const { next, ctx } = await run(
      [{ paths: ["/gold/*"], activeSubscription: { code: "gold" } }],
      context("/gold/a", signedIn),
    );
    expect(next).toHaveBeenCalledTimes(1);
    expect(ctx.locals.foxy?.subscriptionCodes).toEqual(["silver", "x", "gold"]);
  });

  it("denies when no subscription item has the code", async () => {
    routes[SUBSCRIPTIONS_PATH] = () =>
      subscriptions(subscription(["silver", "golden"]));
    const { response } = await run(
      [{ paths: ["/gold/*"], activeSubscription: { code: "gold" } }],
      context("/gold", signedIn),
    );
    expect(response.headers.get("Location")).toBe("/upgrade");
  });

  it("ignores subscriptions the API reports as inactive", async () => {
    routes[SUBSCRIPTIONS_PATH] = () =>
      subscriptions(subscription(["gold"], false));
    const { response, ctx } = await run(
      [{ paths: ["/gold/*"], activeSubscription: { code: "gold" } }],
      context("/gold", signedIn),
    );
    expect(response.headers.get("Location")).toBe("/upgrade");
    expect(ctx.locals.foxy?.subscriptionCodes).toEqual([]);
  });

  it.each([
    ["no _embedded", {}],
    ["a list that is not an array", { _embedded: { "fx:subscriptions": {} } }],
    [
      "items that are not an array",
      {
        _embedded: {
          "fx:subscriptions": [
            {
              is_active: true,
              _embedded: {
                "fx:transaction_template": {
                  _embedded: { "fx:items": { code: "gold" } },
                },
              },
            },
          ],
        },
      },
    ],
    [
      "a code that is not a string",
      {
        _embedded: {
          "fx:subscriptions": [
            {
              is_active: true,
              _embedded: {
                "fx:transaction_template": {
                  _embedded: { "fx:items": [{ code: ["gold"] }] },
                },
              },
            },
          ],
        },
      },
    ],
  ])("denies on a malformed subscription list (%s)", async (_label, body) => {
    routes[SUBSCRIPTIONS_PATH] = () => json(body);
    const { response, next } = await run(
      [{ paths: ["/gold/*"], activeSubscription: { code: "gold" } }],
      context("/gold", signedIn),
    );
    expect(response.headers.get("Location")).toBe("/upgrade");
    expect(next).not.toHaveBeenCalled();
  });

  it("denies when the attribute has another value", async () => {
    routes[ATTRIBUTES_PATH] = () => attributes([{ name: "beta", value: "no" }]);
    const { response, next, ctx } = await run(
      [{ paths: ["/beta/*"], attribute: { name: "beta", value: "yes" } }],
      context("/beta", signedIn),
    );
    expect(response.headers.get("Location")).toBe("/upgrade");
    expect(next).not.toHaveBeenCalled();
    expect(ctx.locals.foxy?.attributes).toEqual({ beta: "no" });
  });

  it("allows when the attribute has the value", async () => {
    routes[ATTRIBUTES_PATH] = () =>
      attributes([
        { name: "beta", value: "yes" },
        { name: "beta", value: "no" },
      ]);
    const { next, ctx } = await run(
      [{ paths: ["/beta/*"], attribute: { name: "beta", value: "yes" } }],
      context("/beta", signedIn),
    );
    expect(next).toHaveBeenCalledTimes(1);
    expect(ctx.locals.foxy?.attributes).toEqual({ beta: "yes" });
  });

  it("allows any value when the rule names only the attribute", async () => {
    routes[ATTRIBUTES_PATH] = () => attributes([{ name: "beta", value: "" }]);
    const { next } = await run(
      [{ paths: ["/beta/*"], attribute: { name: "beta" } }],
      context("/beta", signedIn),
    );
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("does not mistake inherited object properties for attributes", async () => {
    for (const name of ["constructor", "__proto__", "toString"]) {
      const { response } = await run(
        [{ paths: ["/beta/*"], attribute: { name } }],
        context("/beta", signedIn),
      );
      expect(response.headers.get("Location"), name).toBe("/upgrade");
    }
  });

  it("denies on a malformed attribute list", async () => {
    routes[ATTRIBUTES_PATH] = () =>
      json({ _embedded: { "fx:attributes": "beta" } });
    const { response } = await run(
      [{ paths: ["/beta/*"], attribute: { name: "beta" } }],
      context("/beta", signedIn),
    );
    expect(response.headers.get("Location")).toBe("/upgrade");
  });

  it("requires both conditions when a rule has both", async () => {
    const rule: MemberRule = {
      paths: ["/vip/*"],
      activeSubscription: { code: "gold" },
      attribute: { name: "beta", value: "yes" },
    };
    routes[SUBSCRIPTIONS_PATH] = () => subscriptions(subscription(["gold"]));
    routes[ATTRIBUTES_PATH] = () => attributes([{ name: "beta", value: "no" }]);
    expect(
      (await run([rule], context("/vip", signedIn))).response.headers.get(
        "Location",
      ),
    ).toBe("/upgrade");

    clearCacheForTests();
    routes[SUBSCRIPTIONS_PATH] = () => subscriptions();
    routes[ATTRIBUTES_PATH] = () =>
      attributes([{ name: "beta", value: "yes" }]);
    expect(
      (await run([rule], context("/vip", signedIn))).response.headers.get(
        "Location",
      ),
    ).toBe("/upgrade");

    clearCacheForTests();
    routes[SUBSCRIPTIONS_PATH] = () => subscriptions(subscription(["gold"]));
    const { next } = await run([rule], context("/vip", signedIn));
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("lets the first matching rule decide", async () => {
    const rules: MemberRule[] = [
      { paths: ["/members/gold/*"], activeSubscription: true },
      { paths: ["/members/*"] },
    ];
    const gold = await run(rules, context("/members/gold/a", signedIn));
    expect(gold.response.headers.get("Location")).toBe("/upgrade");
    const plain = await run(rules, context("/members/a", signedIn));
    expect(plain.next).toHaveBeenCalledTimes(1);
  });

  it("answers 503 when the Customer API fails on a protected path", async () => {
    routes["/"] = () => json({ message: "boom" }, 500);
    const { response, next } = await run(
      MEMBERS,
      context("/members", signedIn),
    );
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("Service unavailable");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(next).not.toHaveBeenCalled();
  });

  it("answers 503 when the Customer API cannot be reached", async () => {
    fetchMock.mockRejectedValue(
      new DOMException("The operation timed out.", "TimeoutError"),
    );
    const { response, next } = await run(
      MEMBERS,
      context("/members", signedIn),
    );
    expect(response.status).toBe(503);
    expect(next).not.toHaveBeenCalled();
  });

  it("answers 503 when a condition cannot be checked", async () => {
    routes[SUBSCRIPTIONS_PATH] = () => json({}, 502);
    const { response, next } = await run(
      [{ paths: ["/gold/*"], activeSubscription: true }],
      context("/gold", signedIn),
    );
    expect(response.status).toBe(503);
    expect(next).not.toHaveBeenCalled();
  });

  it("treats a malformed customer as a failure", async () => {
    routes["/"] = () => json({ id: "7", email: 5 });
    const { response } = await run(MEMBERS, context("/members", signedIn));
    expect(response.status).toBe(503);
  });

  it("redirects to sign-in when the Customer API answers 401", async () => {
    routes["/"] = () => json({}, 401);
    const { response, next, ctx } = await run(
      MEMBERS,
      context("/members/x", signedIn),
    );
    expect(response.headers.get("Location")).toBe(
      "/sign-in?redirect=%2Fmembers%2Fx",
    );
    expect(next).not.toHaveBeenCalled();
    expect(ctx.locals.foxy?.customer).toBeNull();
  });

  it("redirects to sign-in when a condition check answers 401", async () => {
    routes[SUBSCRIPTIONS_PATH] = () => json({}, 401);
    const { response } = await run(
      [{ paths: ["/gold/*"], activeSubscription: true }],
      context("/gold", signedIn),
    );
    expect(response.headers.get("Location")).toBe("/sign-in?redirect=%2Fgold");
  });

  it("lets an unprotected path through when the Customer API fails", async () => {
    routes["/"] = () => json({}, 500);
    const { next, ctx, response } = await run(
      MEMBERS,
      context("/about", signedIn),
    );
    expect(next).toHaveBeenCalledTimes(1);
    expect(ctx.locals.foxy?.customer).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("sets empty locals and skips the API without a session", async () => {
    const { next, ctx } = await run(MEMBERS, context("/about"));
    expect(next).toHaveBeenCalledTimes(1);
    expect(ctx.locals.foxy).toEqual({
      customer: null,
      subscriptionCodes: null,
      attributes: null,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not call the Customer API on paths no rule covers, even with a session cookie", async () => {
    const { next, ctx } = await run(MEMBERS, context("/about", signedIn));
    expect(next).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(ctx.locals.foxy?.customer).toBeNull();
  });

  it("does not call the Customer API for random session cookies on other paths", async () => {
    for (let i = 0; i < 5; i++) {
      await run(MEMBERS, context("/about", `fx.customer=random-${i}`));
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the customer an earlier run loaded when no rule of this run matches", async () => {
    const ctx = context("/members", signedIn);
    await run(MEMBERS, ctx);
    // A second foxyMembers for other paths, or a rewrite to an uncovered path.
    await run([{ paths: ["/pro/*"] }], ctx);
    expect(ctx.locals.foxy?.customer?.email).toBe("member@example.com");
  });

  describe("path handling", () => {
    it.each([
      "/members",
      "/members/",
      "//members/x",
      "/members//x",
      "/%6Dembers/x",
      "/%256Dembers/x",
      "/members%2Fx",
    ])("protects %s", async (path) => {
      const { response, next } = await run(MEMBERS, context(path));
      expect(response.status).toBe(302);
      expect(response.headers.get("Location")).toMatch(/^\/sign-in\?redirect=/);
      expect(next).not.toHaveBeenCalled();
    });

    it.each([
      "/membership",
      "/MEMBERS/x",
      "/about/members",
      // The URL parser resolves this to "/x" before any code sees it.
      "/members/%2e%2e/x",
    ])("does not protect %s", async (path) => {
      const { next } = await run(MEMBERS, context(path));
      expect(next).toHaveBeenCalledTimes(1);
    });

    it.each([
      "/members/%252e%252e/x",
      "/members/%252E%252e/x",
      "/members/%25252e%25252e/x",
      "/x/%252e%252e/members/y",
      "/members%2F..%2Fx",
      "/premium/%252e%252e/courses/x",
      "/courses/%252e%252e/premium/x",
      "/members/%252e%252e/sign-in",
      "/members%5Cx",
      "/members%255Cx",
      "/about%00",
      // Decoding stops at the malformed escape, leaving "%2e%2e" segments.
      "/members/%25zz/%252e%252e/x",
      "/courses/%25zz/%252e%252e/%252e%252e/premium/x",
      "/members/%25C0/%252e%252e/x",
    ])(
      "answers 400 for %s, with dot segments, backslashes or NULs once decoded",
      async (path) => {
        const { response, next } = await run(MEMBERS, context(path));
        expect(response.status).toBe(400);
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        expect(next).not.toHaveBeenCalled();
      },
    );

    it("answers 400 when only the raw request path has a dot segment", async () => {
      // Astro resolves "/members/%252e%252e/x" to "/x" in context.url while its
      // router matches "/members/../x", for example against /members/[...slug].
      const ctx = context("/x", undefined, {
        request: new Request("https://site.example/members/%252e%252e/x"),
      });
      const { response, next } = await run(MEMBERS, ctx);
      expect(response.status).toBe(400);
      expect(next).not.toHaveBeenCalled();
    });

    it("answers 400 when the raw request path cannot be decoded", async () => {
      const ctx = context("/x", undefined, {
        request: new Request("https://site.example/members/%zz"),
      });
      const { response, next } = await run(MEMBERS, ctx);
      expect(response.status).toBe(400);
      expect(next).not.toHaveBeenCalled();
    });

    it("answers 400 for a path that cannot be decoded", async () => {
      for (const path of ["/members/%zz", "/about/%E0%A4%A"]) {
        const { response, next } = await run(MEMBERS, context(path));
        expect(response.status, path).toBe(400);
        expect(next).not.toHaveBeenCalled();
      }
    });

    it("answers 400 for a path encoded too many times", async () => {
      let deep = "/%61";
      for (let i = 0; i < 10; i++) deep = deep.replace("%", "%25");
      const { response } = await run(MEMBERS, context(deep));
      expect(response.status).toBe(400);
    });

    it("never gates the sign-in or denied page", async () => {
      const everything: MemberRule[] = [
        { paths: ["/*"], activeSubscription: true },
      ];
      for (const path of ["/sign-in", "/sign-in/", "/upgrade", "/upgrade/"]) {
        const { next } = await run(everything, context(path));
        expect(next, path).toHaveBeenCalledTimes(1);
      }
      const { response } = await run(everything, context("/other"));
      expect(response.headers.get("Location")).toBe(
        "/sign-in?redirect=%2Fother",
      );
    });

    it("compares the sign-in page by path, ignoring its query", async () => {
      const { next } = await run(
        [{ paths: ["/*"] }],
        context("/account?view=x"),
        page(),
        { signInUrl: "/account?view=sign-in" },
      );
      expect(next).toHaveBeenCalledTimes(1);
    });

    it("still gates the other form when one form is the sign-in page", async () => {
      const ctx = context("/sign-in", undefined, {
        request: new Request("https://site.example/members/x"),
      });
      const { response, next } = await run(MEMBERS, ctx);
      expect(response.status).toBe(302);
      expect(next).not.toHaveBeenCalled();
    });

    it("does not exempt the sign-in page with an encoded slash", async () => {
      // The router matches "/sign-in%2F", which is not the sign-in page.
      const { response, next } = await run(
        [{ paths: ["/*"] }],
        context("/sign-in%2F"),
      );
      expect(response.status).toBe(302);
      expect(next).not.toHaveBeenCalled();
    });

    describe(".html suffixes, which Astro serves as the page without them", () => {
      it.each(["/members.html", "/members/index.html"])(
        "protects %s",
        async (path) => {
          const { response, next } = await run(
            [{ paths: ["/members"] }],
            context(path),
          );
          expect(response.status).toBe(302);
          expect(response.headers.get("Location")).toMatch(
            /^\/sign-in\?redirect=/,
          );
          expect(next).not.toHaveBeenCalled();
        },
      );

      it.each(["/members/gold.html", "/members/gold/index.html"])(
        "applies the gold rule to %s, not only the broader rule",
        async (path) => {
          const rules: MemberRule[] = [
            { paths: ["/members/gold"], activeSubscription: true },
            { paths: ["/members/*"] },
          ];
          const { response, next } = await run(rules, context(path, signedIn));
          expect(response.headers.get("Location")).toBe("/upgrade");
          expect(next).not.toHaveBeenCalled();
        },
      );
    });

    describe("a literal percent sign", () => {
      // "/sale/100%25-off" reaches middleware as context.url "/sale/100%-off".
      it("lets an unprotected path through", async () => {
        const ctx = context("/sale/100%25-off");
        expect(ctx.url.pathname).toBe("/sale/100%-off");
        const { next, response } = await run(MEMBERS, ctx);
        expect(response.status).toBe(200);
        expect(next).toHaveBeenCalledTimes(1);
      });

      it("enforces the rule of a protected path", async () => {
        const rules: MemberRule[] = [
          { paths: ["/sale/*"], activeSubscription: true },
        ];
        const signedOut = await run(rules, context("/sale/100%25-off"));
        expect(signedOut.response.headers.get("Location")).toBe(
          "/sign-in?redirect=%2Fsale%2F100%25-off",
        );
        const member = await run(rules, context("/sale/100%25-off", signedIn));
        expect(member.response.headers.get("Location")).toBe("/upgrade");
        routes[SUBSCRIPTIONS_PATH] = () => subscriptions(subscription([]));
        clearCacheForTests();
        const subscriber = await run(
          rules,
          context("/sale/100%25-off", signedIn),
        );
        expect(subscriber.next).toHaveBeenCalledTimes(1);
      });
    });

    describe("an encoded slash, which the router keeps as one segment", () => {
      const rules: MemberRule[] = [
        { paths: ["/blog/*"] },
        { paths: ["/*"], activeSubscription: true },
      ];

      it("enforces the rule of the path the router serves", async () => {
        // The router matches "/blog%2Fx" (the "/*" rule); decoded it is
        // "/blog/x" (the "/blog/*" rule). Both apply.
        const { response, next } = await run(
          rules,
          context("/blog%2Fx", signedIn),
        );
        expect(response.headers.get("Location")).toBe("/upgrade");
        expect(next).not.toHaveBeenCalled();
      });

      it("allows when both rules pass", async () => {
        routes[SUBSCRIPTIONS_PATH] = () => subscriptions(subscription([]));
        const { next } = await run(rules, context("/blog%2Fx", signedIn));
        expect(next).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe("sign-in and denied pages configured with .html", () => {
    const everything: MemberRule[] = [{ paths: ["/*"] }];

    it.each([
      ["/sign-in.html", "/sign-in.html"],
      ["/sign-in/index.html", "/sign-in/index.html"],
      ["/sign-in/index.html", "/sign-in/"],
      ["/sign-in/index.html", "/sign-in"],
    ])(
      "lets signInUrl %s through when requested as %s",
      async (signInUrl, path) => {
        const { next } = await run(everything, context(path), page(), {
          signInUrl,
        });
        expect(next).toHaveBeenCalledTimes(1);
      },
    );

    it("lets a sign-in page under a protected prefix through", async () => {
      const { next } = await run(
        [{ paths: ["/account/*"] }],
        context("/account/sign-in.html"),
        page(),
        { signInUrl: "/account/sign-in.html" },
      );
      expect(next).toHaveBeenCalledTimes(1);
    });

    it("lets deniedUrl /upgrade/index.html through", async () => {
      for (const path of ["/upgrade/index.html", "/upgrade/", "/upgrade"]) {
        const { next } = await run(everything, context(path), page(), {
          deniedUrl: "/upgrade/index.html",
        });
        expect(next, path).toHaveBeenCalledTimes(1);
      }
    });

    it("lets deniedUrl /upgrade.html through", async () => {
      for (const path of ["/upgrade.html", "/upgrade"]) {
        const { next } = await run(everything, context(path), page(), {
          deniedUrl: "/upgrade.html",
        });
        expect(next, path).toHaveBeenCalledTimes(1);
      }
    });

    it("still gates other pages", async () => {
      const { response } = await run(everything, context("/other"), page(), {
        signInUrl: "/sign-in.html",
      });
      expect(response.headers.get("Location")).toBe(
        "/sign-in.html?redirect=%2Fother",
      );
    });
  });

  describe("repeated .html suffixes, which Astro's dev router strips one by one", () => {
    it.each([
      "/members.html.html",
      "/members%2Ehtml%2Ehtml",
      "/members/index.html.html",
      "/members.html.html.html",
    ])("protects %s under an exact /members rule", async (path) => {
      const { response, next } = await run(
        [{ paths: ["/members"] }],
        context(path),
      );
      expect(response.status).toBe(302);
      expect(response.headers.get("Location")).toMatch(/^\/sign-in\?redirect=/);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe("site base", () => {
    const shop = { base: "/shop", signInUrl: "/shop/sign-in" };

    it.each([["/members/*"], ["/shop/members/*"]])(
      "a rule written as %s gates the page with, without and with a doubled base",
      async (pattern) => {
        for (const path of [
          "/shop/members/x",
          "/members/x",
          "/shop/shop/members/x",
          "/shop/members",
          "/members",
        ]) {
          const { response, next } = await run(
            [{ paths: [pattern] }],
            context(path),
            page(),
            shop,
          );
          expect(response.status, path).toBe(302);
          expect(next, path).not.toHaveBeenCalled();
        }
      },
    );

    it("redirects to signInUrl as configured with the real path", async () => {
      const { response } = await run(
        [{ paths: ["/members/*"] }],
        context("/shop/shop/members/x?a=1"),
        page(),
        shop,
      );
      expect(response.headers.get("Location")).toBe(
        "/shop/sign-in?redirect=%2Fshop%2Fshop%2Fmembers%2Fx%3Fa%3D1",
      );
    });

    it("does not gate other pages", async () => {
      const { next } = await run(
        [{ paths: ["/members/*"] }],
        context("/shop/about"),
        page(),
        shop,
      );
      expect(next).toHaveBeenCalledTimes(1);
    });

    it("exempts the sign-in page with and without the base", async () => {
      for (const path of ["/shop/sign-in", "/sign-in"]) {
        const { next } = await run(
          [{ paths: ["/*"] }],
          context(path),
          page(),
          shop,
        );
        expect(next, path).toHaveBeenCalledTimes(1);
      }
      for (const path of ["/shop/shop/sign-in", "/shop/shop/shop/sign-in"]) {
        const { response } = await run(
          [{ paths: ["/*"] }],
          context(path),
          page(),
          shop,
        );
        expect(response.headers.get("Location"), path).toBe(
          `/shop/sign-in?redirect=${encodeURIComponent(path)}`,
        );
      }
      const { response } = await run(
        [{ paths: ["/*"] }],
        context("/shop/other"),
        page(),
        shop,
      );
      expect(response.headers.get("Location")).toBe(
        "/shop/sign-in?redirect=%2Fshop%2Fother",
      );
    });

    it("doubled base redirects once", async () => {
      const rules = [{ paths: ["/*"] }];
      const first = await run(
        rules,
        context("/shop/shop/sign-in"),
        page(),
        shop,
      );
      expect(first.response.status).toBe(302);
      const location = first.response.headers.get("Location")!;
      expect(location).toBe("/shop/sign-in?redirect=%2Fshop%2Fshop%2Fsign-in");
      // The redirect target is the sign-in page itself, which is not gated.
      const second = await run(rules, context(location), page(), shop);
      expect(second.next).toHaveBeenCalledTimes(1);
      expect(second.response.status).toBe(200);
    });

    it("gates a page at <base><base><sign-in path>", async () => {
      for (const signInUrl of ["/shop/sign-in", "/sign-in"]) {
        const { response, next } = await run(
          [{ paths: ["/shop/sign-in"] }],
          context("/shop/shop/sign-in"),
          page(),
          { base: "/shop", signInUrl, deniedUrl: "/shop/upgrade" },
        );
        expect(response.status, signInUrl).toBe(302);
        expect(next, signInUrl).not.toHaveBeenCalled();
      }
    });

    it("accepts a base with a trailing slash, as BASE_URL may have", async () => {
      const { response } = await run(
        [{ paths: ["/shop/members/*"] }],
        context("/members/x"),
        page(),
        { ...shop, base: "/shop/" },
      );
      expect(response.status).toBe(302);
    });

    it("changes nothing with base /", async () => {
      const gated = await run(
        [{ paths: ["/members/*"] }],
        context("/members/x"),
        page(),
        { base: "/" },
      );
      expect(gated.response.status).toBe(302);
      const other = await run(
        [{ paths: ["/members/*"] }],
        context("/shop/members/x"),
        page(),
        { base: "/" },
      );
      expect(other.next).toHaveBeenCalledTimes(1);
    });

    it("defaults to Astro's BASE_URL", async () => {
      expect(import.meta.env.BASE_URL).toBe("/");
      const { next } = await run(
        [{ paths: ["/members/*"] }],
        context("/shop/members/x"),
      );
      expect(next).toHaveBeenCalledTimes(1);
    });

    it("reads the base from BASE_URL when it is set", async () => {
      vi.stubEnv("BASE_URL", "/shop");
      try {
        const { response, next } = await run(
          [{ paths: ["/shop/members/*"] }],
          context("/members/x"),
        );
        expect(response.status).toBe(302);
        expect(next).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("exempts a sign-in page written without the base", async () => {
      const relative = { base: "/shop", signInUrl: "/sign-in" };
      for (const path of ["/sign-in", "/shop/sign-in"]) {
        const { next } = await run(
          [{ paths: ["/*"] }],
          context(path),
          page(),
          relative,
        );
        expect(next, path).toHaveBeenCalledTimes(1);
      }
      const doubled = await run(
        [{ paths: ["/*"] }],
        context("/shop/shop/sign-in"),
        page(),
        relative,
      );
      expect(doubled.next).not.toHaveBeenCalled();
      const { response, next } = await run(
        [{ paths: ["/*"] }],
        context("/shop/other"),
        page(),
        relative,
      );
      expect(response.headers.get("Location")).toBe(
        "/sign-in?redirect=%2Fshop%2Fother",
      );
      expect(next).not.toHaveBeenCalled();
    });

    it("accepts a base without a leading slash, as Astro does", async () => {
      const { response } = await run(
        [{ paths: ["/members/*"] }],
        context("/shop/members/x"),
        page(),
        { ...shop, base: "shop" },
      );
      expect(response.status).toBe(302);
      const other = await run(
        [{ paths: ["/members/*"] }],
        context("/shop/about"),
        page(),
        { ...shop, base: "shop" },
      );
      expect(other.next).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["/tienda-%C3%B1", "/tienda-%C3%B1/members/x"],
      ["/tienda-%C3%B1", "/tienda-ñ/members/x"],
      ["/tienda-ñ", "/tienda-%C3%B1/members/x"],
      ["/my%20shop", "/my%20shop/members/x"],
      ["/my shop", "/my%20shop/members/x"],
    ])("strips an escaped base %s from %s", async (base, path) => {
      // The rule is written without the base, so it only matches once the
      // base is removed.
      const { response, next } = await run(
        [{ paths: ["/members/*"] }],
        context(path),
        page(),
        { base },
      );
      expect(response.status).toBe(302);
      expect(next).not.toHaveBeenCalled();
    });

    it("strips an escaped base from a rule written with it", async () => {
      const { response } = await run(
        [{ paths: ["/tienda-ñ/members/*"] }],
        context("/members/x"),
        page(),
        { base: "/tienda-%C3%B1" },
      );
      expect(response.status).toBe(302);
    });
  });

  describe("path limits", () => {
    const shop = { base: "/shop", signInUrl: "/shop/sign-in" };

    async function badRequest(path: string, rules = MEMBERS) {
      const { response, next } = await run(rules, context(path), page(), shop);
      expect(response.status, path).toBe(400);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(next).not.toHaveBeenCalled();
    }

    it("answers 400 quickly for many repeated bases and .html suffixes", async () => {
      for (const n of [1000, 100]) {
        const path = "/shop".repeat(n) + "/members/x" + ".html".repeat(n);
        const started = performance.now();
        await badRequest(path);
        expect(performance.now() - started, String(n)).toBeLessThan(50);
      }
    });

    it("answers 400 for 5 .html suffixes, protected or not", async () => {
      await badRequest("/members/x" + ".html".repeat(5));
      await badRequest("/about" + ".html".repeat(5));
    });

    it("answers 400 for 5 repeated bases, protected or not", async () => {
      await badRequest("/shop".repeat(5) + "/members/x");
      await badRequest("/shop".repeat(5) + "/about");
    });

    it("answers 400 for a path longer than 2048 characters", async () => {
      await badRequest("/about/" + "a".repeat(2048));
    });

    it("still handles 4 of each", async () => {
      const { response } = await run(
        MEMBERS,
        context("/shop".repeat(4) + "/members/x" + ".html".repeat(4)),
        page(),
        shop,
      );
      expect(response.status).toBe(302);
      const other = await run(
        MEMBERS,
        context("/shop".repeat(4) + "/about" + ".html".repeat(4)),
        page(),
        shop,
      );
      expect(other.next).toHaveBeenCalledTimes(1);
    });

    it("still gates a path with one base and one .html", async () => {
      const { response } = await run(
        MEMBERS,
        context("/shop/members/x.html"),
        page(),
        shop,
      );
      expect(response.status).toBe(302);
      const other = await run(
        MEMBERS,
        context("/shop/about.html"),
        page(),
        shop,
      );
      expect(other.next).toHaveBeenCalledTimes(1);
    });
  });

  describe("requests that read as two paths", () => {
    // Two disjoint rules with different conditions. In each case one form of
    // the path selects one rule and the other form selects the other.
    const RULES: MemberRule[] = [
      { paths: ["/courses/*"], attribute: { name: "course", value: "a" } },
      { paths: ["/premium/*"], activeSubscription: { code: "gold" } },
    ];

    /** context.url says `shown`; the raw request says `raw`. */
    function split(shown: string, raw: string, cookie = signedIn) {
      return context(shown, cookie, {
        request: new Request("https://site.example" + raw),
      });
    }

    function grant(course: boolean, gold: boolean) {
      routes[ATTRIBUTES_PATH] = () =>
        attributes(course ? [{ name: "course", value: "a" }] : []);
      routes[SUBSCRIPTIONS_PATH] = () =>
        subscriptions(...(gold ? [subscription(["gold"])] : []));
    }

    it.each([
      ["/courses/x", "/premium/x"],
      ["/premium/x", "/courses/x"],
    ])(
      "denies %s (raw %s) when only the course rule passes",
      async (shown, raw) => {
        grant(true, false);
        const { response, next } = await run(RULES, split(shown, raw));
        expect(response.headers.get("Location")).toBe("/upgrade");
        expect(next).not.toHaveBeenCalled();
        expect(calls(ATTRIBUTES_PATH)).toBe(1);
        expect(calls(SUBSCRIPTIONS_PATH)).toBe(1);
      },
    );

    it.each([
      ["/courses/x", "/premium/x"],
      ["/premium/x", "/courses/x"],
    ])(
      "denies %s (raw %s) when only the gold rule passes",
      async (shown, raw) => {
        grant(false, true);
        const { response, next } = await run(RULES, split(shown, raw));
        expect(response.headers.get("Location")).toBe("/upgrade");
        expect(next).not.toHaveBeenCalled();
      },
    );

    it("allows when the rule of every form passes", async () => {
      grant(true, true);
      const { next, response } = await run(
        RULES,
        split("/courses/x", "/premium/x"),
      );
      expect(next).toHaveBeenCalledTimes(1);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    });

    it("enforces the rule of a form even when the other form is unprotected", async () => {
      grant(false, false);
      const { response, next } = await run(
        RULES,
        split("/about", "/premium/x"),
      );
      expect(response.headers.get("Location")).toBe("/upgrade");
      expect(next).not.toHaveBeenCalled();
    });

    it("takes the strictest outcome: unavailable over denied", async () => {
      grant(false, false);
      routes[SUBSCRIPTIONS_PATH] = () => json({}, 500);
      const { response } = await run(RULES, split("/courses/x", "/premium/x"));
      expect(response.status).toBe(503);
    });

    it("takes the strictest outcome: sign-in over unavailable", async () => {
      routes[ATTRIBUTES_PATH] = () => json({}, 500);
      routes[SUBSCRIPTIONS_PATH] = () => json({}, 401);
      const { response } = await run(RULES, split("/courses/x", "/premium/x"));
      expect(response.headers.get("Location")).toBe(
        "/sign-in?redirect=%2Fcourses%2Fx",
      );
    });

    it("keeps first-match order within one form", async () => {
      // A deliberate exception listed first still wins for its own paths.
      const rules: MemberRule[] = [
        { paths: ["/premium/free/*"] },
        { paths: ["/premium/*"], activeSubscription: { code: "gold" } },
      ];
      grant(false, false);
      const { next } = await run(rules, context("/premium/free/x", signedIn));
      expect(next).toHaveBeenCalledTimes(1);
      expect(calls(SUBSCRIPTIONS_PATH)).toBe(0);
    });
  });

  describe("Cache-Control on protected pages", () => {
    it.each([
      "public, max-age=3600",
      "max-age=60, s-maxage=600",
      "PUBLIC",
      "s-maxage=10",
    ])("replaces a page value that allows shared caches: %s", async (value) => {
      const { response } = await run(
        MEMBERS,
        context("/members", signedIn),
        page({ "Cache-Control": value }),
      );
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    });

    it.each([
      "private, max-age=10",
      "private, max-age=60",
      "no-store",
      "PRIVATE",
      // A comma inside a quoted argument does not start a new directive.
      'private, no-cache="Set-Cookie, public"',
    ])("keeps a private page value: %s", async (value) => {
      const { response } = await run(
        MEMBERS,
        context("/members", signedIn),
        page({ "Cache-Control": value }),
      );
      expect(response.headers.get("Cache-Control")).toBe(value);
    });

    it.each([
      "max-age=300",
      "must-revalidate",
      "x-private-thing, max-age=60",
      "private-ish, max-age=60",
      "PRIVATE, S-MAXAGE=5",
      "No-Store, Public",
      "private, s-maxage=60",
      // Shared caches may store it; they only revalidate.
      "no-cache",
      // Qualified: private only for the named header fields.
      'private="Set-Cookie", max-age=600',
      'no-cache="Set-Cookie", max-age=600',
      "private=, max-age=600",
      // The private is inside a quoted argument, not a directive.
      'no-cache="Set-Cookie, private", max-age=600',
      // An unclosed quote: not understood, so replaced.
      'private, no-cache="Set-Cookie, public',
    ])(
      "replaces a page value that does not keep shared caches out: %s",
      async (value) => {
        const { response } = await run(
          MEMBERS,
          context("/members", signedIn),
          page({ "Cache-Control": value }),
        );
        expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      },
    );

    it.each(["Private, Max-Age=60", "NO-STORE", "no-store, max-age=0"])(
      "matches directives case-insensitively: keeps %s",
      async (value) => {
        const { response } = await run(
          MEMBERS,
          context("/members", signedIn),
          page({ "Cache-Control": value }),
        );
        expect(response.headers.get("Cache-Control")).toBe(value);
      },
    );
  });

  describe("Cache-Control on other pages", () => {
    it.each([
      [undefined, "private, no-store"],
      ["public, max-age=600", "private, no-store"],
      ["private, max-age=60", "private, max-age=60"],
    ])("with a session cookie, turns %s into %s", async (value, expected) => {
      const { response } = await run(
        MEMBERS,
        context("/about", signedIn),
        page(value ? { "Cache-Control": value } : {}),
      );
      expect(response.headers.get("Cache-Control")).toBe(expected);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("leaves the page's value alone without a session cookie", async () => {
      const { response } = await run(
        MEMBERS,
        context("/about"),
        page({ "Cache-Control": "public, max-age=600" }),
      );
      expect(response.headers.get("Cache-Control")).toBe("public, max-age=600");
    });
  });

  describe("prerendered pages", () => {
    it("does not read cookies and lets unprotected pages through", async () => {
      const ctx = context("/about", signedIn, { isPrerendered: true });
      const { next } = await run(MEMBERS, ctx);
      expect(next).toHaveBeenCalledTimes(1);
      expect(ctx.cookies.get).not.toHaveBeenCalled();
      expect(ctx.locals.foxy?.customer).toBeNull();
    });

    it("fails closed and warns for a protected prerendered page", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const ctx = context("/members", signedIn, { isPrerendered: true });
      const { response, next } = await run(MEMBERS, ctx);
      expect(response.headers.get("Location")).toBe(
        "/sign-in?redirect=%2Fmembers",
      );
      expect(next).not.toHaveBeenCalled();
      expect(ctx.cookies.get).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain("/members");
      expect(String(warn.mock.calls[0][0])).toContain("prerender = false");
    });
  });

  describe("options", () => {
    it.each<[string, Partial<MembersOptions>]>([
      ["a relative sign-in URL", { signInUrl: "sign-in" }],
      ["a protocol-relative sign-in URL", { signInUrl: "//evil.example" }],
      ["a non-http denied URL", { deniedUrl: "javascript:alert(1)" }],
      ["a sign-in URL with a malformed escape", { signInUrl: "/sign-in%zz" }],
      [
        "an absolute denied URL with a malformed escape",
        { deniedUrl: "https://site.example/up%E0grade" },
      ],
      ["a sign-in URL with an encoded backslash", { signInUrl: "/a%5Cb" }],
      ["an empty base", { base: "" }],
      ["a protocol-relative base", { base: "//shop" }],
      ["a base with a dot segment", { base: "/shop/.." }],
      ["a base with a malformed escape", { base: "/shop%zz" }],
      [
        "a sign-in URL with 5 .html suffixes",
        { signInUrl: "/sign-in" + ".html".repeat(5) },
      ],
      ["a negative cacheSeconds", { cacheSeconds: -1 }],
      ["a bad pattern", { rules: [{ paths: ["/a/*/b"] }] }],
      ["a rule without paths", { rules: [{ paths: [] }] }],
      [
        "an empty subscription code",
        { rules: [{ paths: ["/a"], activeSubscription: { code: "" } }] },
      ],
      [
        "an empty attribute name",
        { rules: [{ paths: ["/a"], attribute: { name: "" } }] },
      ],
    ])("rejects %s", (_label, extra) => {
      expect(() => foxyMembers(options(MEMBERS, extra))).toThrow(TypeError);
    });
  });
});

describe("store domain", () => {
  // The domain comes from the integration's `store` option, which unit tests
  // replace with test/virtual-config.ts.
  const calledUrls = () => fetchMock.mock.calls.map(([url]) => String(url));

  it("reads the Customer API of the integration's store", async () => {
    await run(MEMBERS, context("/members", signedIn));
    expect(calledUrls()).toEqual([`https://shop.example.com/s/customer/`]);
  });

  it("does the same in getCustomer and requireCustomer", async () => {
    await getCustomer(context("/a", signedIn) as unknown as APIContext, {
      fetch: fetchMock,
    });
    clearCacheForTests();
    await requireCustomer(
      context("/a", signedIn) as unknown as APIContext,
      options([]),
    );
    expect(calledUrls()).toEqual([
      "https://shop.example.com/s/customer/",
      "https://shop.example.com/s/customer/",
    ]);
  });

  it("has no `store` option: a leftover one is ignored", async () => {
    const stale = { store: "other.example.com" } as Partial<MembersOptions>;
    await run(MEMBERS, context("/members", signedIn), page(), stale);
    expect(calledUrls()).toEqual([`https://shop.example.com/s/customer/`]);
  });

  it("does not accept `store` in the types", () => {
    const rejected: MembersOptions = {
      // @ts-expect-error the store comes from the integration.
      store: "other.example.com",
      signInUrl: "/sign-in",
      rules: [],
    };
    expect(rejected.signInUrl).toBe("/sign-in");
    // @ts-expect-error getCustomer has no `store` option either.
    void (() => getCustomer({} as APIContext, { store: "other.example.com" }));
  });
});

describe("getCustomer", () => {
  it("returns the signed-in customer, sharing the cache", async () => {
    const ctx = context("/anything", signedIn);
    const customer = await getCustomer(ctx as unknown as APIContext, {
      fetch: fetchMock,
    });
    expect(customer).toEqual({
      id: 7,
      email: "member@example.com",
      first_name: "Ada",
      last_name: "Lovelace",
    });
    await run(MEMBERS, context("/members", signedIn));
    expect(calls("/")).toBe(1);
  });

  it("returns null without a session, on 401 and on failure", async () => {
    const opts = { fetch: fetchMock };
    expect(
      await getCustomer(context("/a") as unknown as APIContext, opts),
    ).toBeNull();
    routes["/"] = () => json({}, 401);
    expect(
      await getCustomer(context("/a", signedIn) as unknown as APIContext, opts),
    ).toBeNull();
    routes["/"] = () => json({}, 500);
    expect(
      await getCustomer(context("/a", signedIn) as unknown as APIContext, opts),
    ).toBeNull();
  });

  it.each([
    [null, "private, no-store"],
    ["max-age=300", "private, no-store"],
    ["public, max-age=600", "private, no-store"],
    ["private, max-age=60", "private, max-age=60"],
    ["no-store", "no-store"],
    ["no-cache", "private, no-store"],
    ['private="Set-Cookie", max-age=600', "private, no-store"],
  ])(
    "in a page with Cache-Control %s and a customer, leaves %s",
    async (value, expected) => {
      const headers = new Headers();
      if (value !== null) headers.set("Cache-Control", value);
      const ctx = context("/a", signedIn, { response: { headers } });
      await getCustomer(ctx as unknown as APIContext, {
        fetch: fetchMock,
      });
      expect(headers.get("Cache-Control")).toBe(expected);
    },
  );

  it("leaves the page's Cache-Control alone without a customer", async () => {
    const headers = new Headers({ "Cache-Control": "public, max-age=600" });
    const ctx = context("/a", undefined, { response: { headers } });
    await getCustomer(ctx as unknown as APIContext, {
      fetch: fetchMock,
    });
    expect(headers.get("Cache-Control")).toBe("public, max-age=600");
  });
});

describe("requireCustomer", () => {
  const opts = () => options([]);

  it("returns null and sets locals when the customer may see the page", async () => {
    const ctx = context("/page", signedIn, {
      response: { headers: new Headers() },
    });
    const result = await requireCustomer(ctx as unknown as APIContext, opts());
    expect(result).toBeNull();
    expect(ctx.locals.foxy?.customer?.id).toBe(7);
    expect(ctx.response?.headers.get("Cache-Control")).toBe(
      "private, no-store",
    );
  });

  it("keeps a Cache-Control header the page set", async () => {
    const ctx = context("/page", signedIn, {
      response: {
        headers: new Headers({ "Cache-Control": "private, max-age=60" }),
      },
    });
    await requireCustomer(ctx as unknown as APIContext, opts());
    expect(ctx.response?.headers.get("Cache-Control")).toBe(
      "private, max-age=60",
    );
  });

  it.each(["no-cache", 'no-cache="Set-Cookie", max-age=600'])(
    "replaces %s, which shared caches may store",
    async (value) => {
      const ctx = context("/page", signedIn, {
        response: { headers: new Headers({ "Cache-Control": value }) },
      });
      await requireCustomer(ctx as unknown as APIContext, opts());
      expect(ctx.response?.headers.get("Cache-Control")).toBe(
        "private, no-store",
      );
    },
  );

  it("replaces a page value that allows shared caches", async () => {
    const ctx = context("/page", signedIn, {
      response: {
        headers: new Headers({ "Cache-Control": "public, s-maxage=600" }),
      },
    });
    await requireCustomer(ctx as unknown as APIContext, opts());
    expect(ctx.response?.headers.get("Cache-Control")).toBe(
      "private, no-store",
    );
  });

  it("replaces a plain max-age, which shared caches may store", async () => {
    const ctx = context("/page", signedIn, {
      response: { headers: new Headers({ "Cache-Control": "max-age=300" }) },
    });
    await requireCustomer(ctx as unknown as APIContext, opts());
    expect(ctx.response?.headers.get("Cache-Control")).toBe(
      "private, no-store",
    );
  });

  it("returns a sign-in redirect without a session", async () => {
    const result = await requireCustomer(
      context("/page?x=1") as unknown as APIContext,
      opts(),
    );
    expect(result?.status).toBe(302);
    expect(result?.headers.get("Location")).toBe(
      "/sign-in?redirect=%2Fpage%3Fx%3D1",
    );
  });

  it("fails closed on a prerendered page without reading cookies", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ctx = context("/page", signedIn, { isPrerendered: true });
    const result = await requireCustomer(ctx as unknown as APIContext, opts());
    expect(result?.headers.get("Location")).toBe("/sign-in?redirect=%2Fpage");
    expect(ctx.cookies.get).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("rejects an invalid rule", async () => {
    await expect(
      requireCustomer(
        context("/page", signedIn) as unknown as APIContext,
        opts(),
        {
          attribute: { name: "" },
        },
      ),
    ).rejects.toThrow(TypeError);
  });

  it("returns a denied redirect when the rule is not met", async () => {
    const result = await requireCustomer(
      context("/page", signedIn) as unknown as APIContext,
      opts(),
      { activeSubscription: { code: "gold" } },
    );
    expect(result?.headers.get("Location")).toBe("/upgrade");
  });

  it("returns 503 when the Customer API fails", async () => {
    routes["/"] = () => json({}, 500);
    const result = await requireCustomer(
      context("/page", signedIn) as unknown as APIContext,
      opts(),
    );
    expect(result?.status).toBe(503);
  });
});

describe("the prerender warning of the integration's middleware", () => {
  const options = { signInUrl: "/sign-in", rules: [{ paths: ["/members/*"] }] };
  const prerendered = () => ({
    ...makeContextForQuietTest("/members/x"),
  });

  it.each([
    [false, 1],
    [true, 0],
  ])(
    "with quietPrerender %s logs %i warnings, and redirects either way",
    async (quietPrerender, count) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const middleware = createMembersMiddleware(options, { quietPrerender });
      const response = (await middleware(
        prerendered(),
        (async () => new Response("page")) as unknown as MiddlewareNext,
      )) as Response;
      expect(response.status).toBe(302);
      expect(warn).toHaveBeenCalledTimes(count);
      warn.mockRestore();
    },
  );
});

function makeContextForQuietTest(path: string): APIContext {
  const url = new URL(path, "https://shop.example.com");
  return {
    url,
    request: new Request(url),
    cookies: { get: () => undefined },
    locals: {},
    isPrerendered: true,
    redirect: (location: string, status = 302) =>
      new Response(null, { status, headers: { Location: location } }),
  } as unknown as APIContext;
}
