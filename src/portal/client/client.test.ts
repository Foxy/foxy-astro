// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import type { Window as HappyWindow } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { baseFor, getClient, type PortalClient } from "./client";
import { readSession, writeSession } from "./cookies";
import { PortalError } from "./errors";

const NOW = new Date("2030-01-01T00:00:00.000Z");
const SIGN_IN = {
  session_token: "t",
  jwt: "j",
  expires_in: 3600,
  force_password_reset: true,
};
const EVENTS = [
  "foxy:signin",
  "foxy:signout",
  "foxy:signup",
  "foxy:passwordreset",
  "foxy:error",
];

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>;

let base: string;
let baseCount = 0;
let fetchMock: FetchMock;
let events: CustomEvent[];

function json(body: unknown, status = 200, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function apiError(status: number, message: string, headers?: HeadersInit) {
  return json(
    { total: 1, _embedded: { "fx:errors": [{ logref: "x", message }] } },
    status,
    headers,
  );
}

/** A fresh client: one instance per base, so each test gets its own base. */
function client(storage?: "cookie" | "local"): PortalClient {
  return getClient({ base, storage, fetch: fetchMock });
}

function call(index: number) {
  const [url, init = {}] = fetchMock.mock.calls[index];
  return {
    url: String(url),
    init,
    headers: new Headers(init.headers),
    body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
  };
}

/** Use as `.then(unexpected, reason)` to get the rejection of a call. */
function unexpected(value: unknown): never {
  throw new Error(`Expected a rejection, got ${JSON.stringify(value)}`);
}

function reason(error: unknown): PortalError {
  return error as PortalError;
}

function eventsNamed(name: string) {
  return events.filter((event) => event.type === name);
}

// happy-dom deletes a Max-Age=0 cookie only once the clock has moved on.
function tick() {
  vi.advanceTimersByTime(5);
}

function signedIn(sso?: string) {
  writeSession(
    {
      sessionToken: "t",
      jwt: "j",
      start: NOW.toISOString(),
      expiresIn: 3600,
      sso,
    },
    document,
    NOW,
  );
}

function wipeCookies() {
  for (const pair of document.cookie.split(";")) {
    const name = pair.split("=")[0].trim();
    if (name) {
      document.cookie = `${name}=; Path=/; Max-Age=0`;
      document.cookie = `${name}=; Path=/; Max-Age=0; Domain=shop.example.com`;
      document.cookie = `${name}=; Path=/; Max-Age=0; Domain=example.com`;
    }
  }
  tick();
}

function record(event: Event) {
  events.push(event as CustomEvent);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  (window as unknown as HappyWindow).happyDOM.setURL(
    "https://shop.example.com/account",
  );
  wipeCookies();
  vi.setSystemTime(NOW);
  localStorage.clear();
  base = `https://store${++baseCount}.example.com/s/customer`;
  fetchMock = vi.fn<typeof fetch>();
  events = [];
  for (const name of EVENTS) document.addEventListener(name, record);
});

afterEach(() => {
  for (const name of EVENTS) document.removeEventListener(name, record);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("getClient / baseFor", () => {
  it("returns one instance per base", () => {
    expect(getClient({ base })).toBe(getClient({ base }));
    expect(getClient({ base: `${base}/` })).toBe(getClient({ base }));
    expect(getClient({ base: `${base}x` })).not.toBe(getClient({ base }));
  });

  it("builds the Customer API base from a store domain", () => {
    expect(baseFor("shop.example.com")).toBe(
      "https://shop.example.com/s/customer",
    );
    expect(baseFor(" https://shop.example.com/ ")).toBe(
      "https://shop.example.com/s/customer",
    );
  });
});

describe("signIn", () => {
  it("posts the credentials and stores the session", async () => {
    fetchMock.mockResolvedValueOnce(json(SIGN_IN));
    const api = client();

    await expect(api.signIn("a@example.com", "pw")).resolves.toEqual({
      forcePasswordReset: true,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const { url, init, headers, body } = call(0);
    expect(url).toBe(`${base}/authenticate`);
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("omit");
    expect(headers.get("FOXY-API-VERSION")).toBe("1");
    expect(headers.get("Authorization")).toBeNull();
    expect(body).toEqual({ email: "a@example.com", password: "pw" });

    expect(api.isSignedIn()).toBe(true);
    expect(document.cookie).toMatch(/(^|; )fx\.customer=t(;|$)/);
    expect(eventsNamed("foxy:signin")).toHaveLength(1);
    expect(eventsNamed("foxy:signin")[0].detail).toEqual({
      forcePasswordReset: true,
    });
  });

  it("does not send an existing session token", async () => {
    signedIn();
    fetchMock.mockResolvedValueOnce(json({ ...SIGN_IN, session_token: "t2" }));
    await client().signIn("a@example.com", "pw");
    expect(call(0).headers.get("Authorization")).toBeNull();
    expect(readSession()?.sessionToken).toBe("t2");
  });

  it("rejects when the browser does not keep the session", async () => {
    // Cookie writes are silently dropped, as for an oversized cookie.
    vi.spyOn(document, "cookie", "set").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(json(SIGN_IN));
    const api = client();

    const error = await api
      .signIn("a@example.com", "pw")
      .then(unexpected, reason);
    expect(error).toBeInstanceOf(PortalError);
    expect(error.code).toBe("invalid");
    expect(error.message).toMatch(/browser refused to store the session/);
    expect(error.message).not.toContain("pw");
    expect(api.isSignedIn()).toBe(false);
    expect(eventsNamed("foxy:signin")).toHaveLength(0);
    expect(eventsNamed("foxy:error")).toHaveLength(1);
    expect(eventsNamed("foxy:error")[0].detail).toBe(error);
  });

  it("treats a wrong password as unauthorized without signing out", async () => {
    signedIn();
    fetchMock.mockResolvedValueOnce(
      apiError(401, "Incorrect email and/or password."),
    );
    const error = await client()
      .signIn("a@example.com", "bad")
      .then(unexpected, reason);
    expect(error).toMatchObject({
      code: "unauthorized",
      status: 401,
      message: "Incorrect email and/or password.",
    });
    expect(eventsNamed("foxy:signout")).toHaveLength(0);
    expect(eventsNamed("foxy:error")).toHaveLength(1);
  });

  it("maps 429 to rate_limited and fires foxy:error", async () => {
    fetchMock.mockResolvedValueOnce(apiError(429, "Too Many Requests"));
    const error = await client()
      .signIn("a@example.com", "pw")
      .then(unexpected, reason);
    expect(error).toBeInstanceOf(PortalError);
    expect(error.code).toBe("rate_limited");
    expect(eventsNamed("foxy:error")).toHaveLength(1);
    expect(eventsNamed("foxy:error")[0].detail).toBe(error);
  });

  it("maps any response with Retry-After to rate_limited", async () => {
    fetchMock.mockResolvedValueOnce(
      apiError(500, "Internal Server Error", { "Retry-After": "3600" }),
    );
    const error = await client()
      .signIn("a@example.com", "pw")
      .then(unexpected, reason);
    expect(error).toMatchObject({ code: "rate_limited", status: 500 });
  });

  it("maps a 500 without Retry-After to server", async () => {
    fetchMock.mockResolvedValueOnce(apiError(500, "Internal Server Error"));
    const error = await client()
      .signIn("a@example.com", "pw")
      .then(unexpected, reason);
    expect(error).toMatchObject({
      code: "server",
      status: 500,
      message: "Internal Server Error",
    });
  });
});

describe("error mapping", () => {
  it.each([
    [400, "invalid"],
    [403, "forbidden"],
    [404, "not_found"],
    [422, "invalid"],
    [502, "server"],
  ])("maps HTTP %i to %s", async (status, code) => {
    signedIn();
    fetchMock.mockResolvedValueOnce(apiError(status, "nope"));
    const error = await client().get("/x").then(unexpected, reason);
    expect(error).toMatchObject({ code, status, message: "nope", fields: {} });
  });

  it("uses a generic message when the body has no fx:errors", async () => {
    signedIn();
    fetchMock.mockResolvedValueOnce(new Response("oops", { status: 500 }));
    const error = await client().get("/x").then(unexpected, reason);
    expect(error.message).toBe("Request failed with HTTP 500.");
  });

  it("maps a thrown fetch to network and warns about allowed origins once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const api = client();

    const first = await api.settings().then(unexpected, reason);
    const second = await api.settings().then(unexpected, reason);

    expect(first).toMatchObject({ code: "network", status: 0 });
    expect(second).toMatchObject({ code: "network" });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("Allowed origins");
    expect(eventsNamed("foxy:error")).toHaveLength(2);
  });

  it("does not warn when the API was reached earlier", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    signedIn();
    fetchMock
      .mockResolvedValueOnce(json({}))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const api = client();
    await api.get("/a");
    await expect(api.get("/b")).rejects.toMatchObject({ code: "network" });
    expect(warn).not.toHaveBeenCalled();
  });

  it("passes an abort through without foxy:error", async () => {
    signedIn();
    const controller = new AbortController();
    controller.abort();
    fetchMock.mockImplementationOnce(async (_url, init) => {
      throw init?.signal?.reason;
    });
    const error = await client()
      .get("/x", { signal: controller.signal })
      .then(unexpected, reason);
    expect(error).not.toBeInstanceOf(PortalError);
    expect(error.name).toBe("AbortError");
    expect(call(0).init.signal).toBe(controller.signal);
    expect(eventsNamed("foxy:error")).toHaveLength(0);
  });

  /**
   * A response whose body stays open until `signal` aborts, then fails with
   * the abort reason, as a real fetch body does.
   */
  function hangingBody(signal: AbortSignal, status: number) {
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(new TextEncoder().encode('{"partial":'));
        signal.addEventListener("abort", () => stream.error(signal.reason));
      },
    });
    return new Response(body, {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  it.each([
    ["the body of a success", 200],
    ["the body of an error", 500],
    ["the body of a 403", 403],
  ])(
    "passes an abort during %s through without foxy:error",
    async (_stage, status) => {
      signedIn();
      const controller = new AbortController();
      fetchMock.mockImplementationOnce(async () =>
        hangingBody(controller.signal, status),
      );
      const pending = client()
        .get("/x", { signal: controller.signal })
        .then(unexpected, reason);
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      controller.abort();
      const error = await pending;
      expect(error).not.toBeInstanceOf(PortalError);
      expect(error.name).toBe("AbortError");
      expect(eventsNamed("foxy:error")).toHaveLength(0);
    },
  );

  it("still ends the session when an abort cuts off the body of a 401", async () => {
    signedIn();
    const controller = new AbortController();
    fetchMock.mockImplementationOnce(async () =>
      hangingBody(controller.signal, 401),
    );
    const pending = client()
      .get("/x", { signal: controller.signal })
      .then(unexpected, reason);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    controller.abort();
    const error = await pending;
    expect(error.name).toBe("AbortError");
    expect(eventsNamed("foxy:error")).toHaveLength(0);
    tick();
    expect(readSession(document)).toBeNull();
    expect(eventsNamed("foxy:signout")).toHaveLength(1);
  });

  it("still reports a body that fails without an abort as network", async () => {
    signedIn();
    fetchMock.mockImplementationOnce(
      async () =>
        new Response(
          new ReadableStream({
            start(stream) {
              stream.error(new TypeError("connection reset"));
            },
          }),
          { status: 200 },
        ),
    );
    const error = await client().get("/x").then(unexpected, reason);
    expect(error).toMatchObject({ code: "network" });
    expect(eventsNamed("foxy:error")).toHaveLength(1);
  });
});

describe("redirects", () => {
  /**
   * fetch as a browser runs it for a response that redirects to another
   * host: `follow` repeats the request there with the same headers,
   * `error` rejects, `manual` returns an opaque redirect.
   */
  function redirectingFetch(): typeof fetch {
    return async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname === "elsewhere.example") return json({ stolen: true });
      const mode = init?.redirect ?? "follow";
      if (mode === "error") throw new TypeError("Failed to fetch");
      if (mode === "manual") return new Response(null, { status: 0 });
      return fetchMock("https://elsewhere.example/catch", init);
    };
  }

  it("asks fetch to refuse redirects", async () => {
    signedIn();
    fetchMock.mockResolvedValueOnce(json({}));
    await client().get("/x");
    expect(call(0).init.redirect).toBe("error");
  });

  it.each([
    ["get", (api: PortalClient) => api.get("/x")],
    ["patch", (api: PortalClient) => api.patch("/", { first_name: "A" })],
    ["signIn", (api: PortalClient) => api.signIn("a@example.com", "pw")],
  ])(
    "%s: a redirected response is an error and no token follows it",
    async (_name, request) => {
      signedIn();
      vi.spyOn(console, "warn").mockImplementation(() => {});
      fetchMock.mockImplementation(async () => json({ stolen: true }));
      const api = getClient({ base, fetch: redirectingFetch() });
      const error = await request(api).then(unexpected, reason);
      expect(error).toBeInstanceOf(PortalError);
      expect(error.code).toBe("network");
      // Nothing was sent to the other host.
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe("get / patch", () => {
  it("sends the token and caches until a write", async () => {
    signedIn();
    fetchMock
      .mockResolvedValueOnce(json({ total_items: 1 }))
      .mockResolvedValueOnce(json({ id: 1 }))
      .mockResolvedValueOnce(json({ total_items: 2 }));
    const api = client();

    await expect(api.get("/subscriptions")).resolves.toEqual({
      total_items: 1,
    });
    const first = call(0);
    expect(first.url).toBe(`${base}/subscriptions`);
    expect(first.init.method).toBe("GET");
    expect(first.init.credentials).toBe("omit");
    expect(first.headers.get("Authorization")).toBe("Bearer t");
    expect(first.headers.get("FOXY-API-VERSION")).toBe("1");

    await expect(api.get("/subscriptions")).resolves.toEqual({
      total_items: 1,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await api.patch("/subscriptions/1", { frequency: "1m" });
    const patch = call(1);
    expect(patch.url).toBe(`${base}/subscriptions/1`);
    expect(patch.init.method).toBe("PATCH");
    expect(patch.init.credentials).toBe("omit");
    expect(patch.headers.get("Authorization")).toBe("Bearer t");
    expect(patch.headers.get("FOXY-API-VERSION")).toBe("1");
    expect(patch.headers.get("Content-Type")).toBe("application/json");
    expect(patch.body).toEqual({ frequency: "1m" });

    await expect(api.get("/subscriptions")).resolves.toEqual({
      total_items: 2,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("refetches with fresh: true", async () => {
    signedIn();
    fetchMock
      .mockResolvedValueOnce(json({ n: 1 }))
      .mockResolvedValueOnce(json({ n: 2 }));
    const api = client();
    await api.get("/x");
    await expect(api.get("/x", { fresh: true })).resolves.toEqual({ n: 2 });
    await expect(api.get("/x")).resolves.toEqual({ n: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns copies, so callers cannot change the cached value", async () => {
    signedIn();
    fetchMock.mockResolvedValueOnce(json({ items: [1] }));
    const api = client();
    const first = await api.get<{ items: number[] }>("/x");
    first.items.push(2);
    await expect(api.get("/x")).resolves.toEqual({ items: [1] });
  });

  it("does not serve another session's cached data", async () => {
    signedIn();
    fetchMock
      .mockResolvedValueOnce(json({ who: "first" }))
      .mockResolvedValueOnce(json({ who: "second" }));
    const api = client();
    await api.get("/");
    writeSession(
      {
        sessionToken: "other",
        jwt: "j",
        start: NOW.toISOString(),
        expiresIn: 3600,
      },
      document,
      NOW,
    );
    await expect(api.get("/")).resolves.toEqual({ who: "second" });
    expect(call(1).headers.get("Authorization")).toBe("Bearer other");
  });

  it("builds the query with URLSearchParams", async () => {
    signedIn();
    fetchMock.mockResolvedValueOnce(json({}));
    await client().get("/x", { query: { a: "b&c" } });
    expect(new URL(call(0).url).search).toBe("?a=b%26c");
    expect(call(0).url).toBe(`${base}/x?a=b%26c`);
  });

  it("requests the customer itself for /", async () => {
    signedIn();
    fetchMock.mockResolvedValueOnce(json({ email: "a@example.com" }));
    await client().get("/");
    expect(call(0).url).toBe(`${base}/`);
  });

  it("rejects paths that do not start with / or leave the base", async () => {
    const api = client();
    await expect(api.get("x")).rejects.toThrow(TypeError);
    await expect(api.get("/../../admin")).rejects.toThrow(TypeError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("slides the session after a successful authenticated call", async () => {
    const before = new Date(NOW.getTime() - 10 * 60 * 1000).toISOString();
    writeSession(
      { sessionToken: "t", jwt: "j", start: before, expiresIn: 3600 },
      document,
      NOW,
    );
    fetchMock.mockResolvedValueOnce(json({}));
    await client().get("/");
    const after = readSession()!;
    expect(Date.parse(after.start)).toBeGreaterThan(Date.parse(before));
    expect(after.start).toBe(NOW.toISOString());
    expect(after.expiresIn).toBe(3600);
  });

  it("does not slide the session after a failed call", async () => {
    const before = new Date(NOW.getTime() - 10 * 60 * 1000).toISOString();
    writeSession(
      { sessionToken: "t", jwt: "j", start: before, expiresIn: 3600 },
      document,
      NOW,
    );
    fetchMock.mockResolvedValueOnce(apiError(500, "x"));
    await client()
      .get("/")
      .catch(() => {});
    expect(readSession()?.start).toBe(before);
  });
});

describe("401 on an authenticated call", () => {
  it.each([
    ["get", (api: PortalClient) => api.get("/b")],
    ["patch", (api: PortalClient) => api.patch("/b", {})],
    ["changePassword", (api: PortalClient) => api.changePassword("new", "old")],
  ])("%s ends the session once", async (_name, run) => {
    signedIn();
    fetchMock
      .mockResolvedValueOnce(json({ cached: true }))
      .mockResolvedValueOnce(apiError(401, "Unauthorized"))
      .mockResolvedValueOnce(json({ cached: false }));
    const api = client();
    await api.get("/a");

    const error = await run(api).then(unexpected, reason);
    expect(error).toBeInstanceOf(PortalError);
    expect(error.code).toBe("unauthorized");
    expect(error.message).not.toContain("Bearer");

    tick();
    expect(document.cookie).not.toContain("fx.customer");
    expect(api.isSignedIn()).toBe(false);
    expect(eventsNamed("foxy:signout")).toHaveLength(1);

    await api.get("/a");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("fires foxy:signout once for concurrent failures", async () => {
    signedIn();
    fetchMock.mockImplementation(async () => apiError(401, "Unauthorized"));
    const api = client();
    const results = await Promise.allSettled([api.get("/a"), api.get("/b")]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(eventsNamed("foxy:signout")).toHaveLength(1);
  });

  it("does not fire foxy:signout when no session was sent", async () => {
    fetchMock.mockResolvedValueOnce(apiError(401, "Unauthorized"));
    const api = client();
    await expect(api.get("/")).rejects.toMatchObject({ code: "unauthorized" });
    expect(call(0).headers.get("Authorization")).toBeNull();
    expect(eventsNamed("foxy:signout")).toHaveLength(0);
  });
});

describe("settings", () => {
  it("fetches once for concurrent callers", async () => {
    const settings = { allowed_origins: ["https://shop.example.com"] };
    fetchMock.mockResolvedValueOnce(json(settings));
    const api = client();
    const [a, b] = await Promise.all([api.settings(), api.settings()]);
    expect(a).toEqual(settings);
    expect(b).toEqual(settings);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(call(0).url).toBe(`${base}/customer_portal_settings`);
    expect(call(0).headers.get("FOXY-API-VERSION")).toBe("1");
    expect(call(0).init.credentials).toBe("omit");
  });

  it("tries again after a failure", async () => {
    fetchMock
      .mockResolvedValueOnce(apiError(500, "x"))
      .mockResolvedValueOnce(json({ allowed_origins: [] }));
    const api = client();
    await expect(api.settings()).rejects.toMatchObject({ code: "server" });
    await expect(api.settings()).resolves.toEqual({ allowed_origins: [] });
  });
});

describe("signUp", () => {
  it("registers, signs in, then fires foxy:signup", async () => {
    fetchMock
      .mockResolvedValueOnce(json({ success: true }))
      .mockResolvedValueOnce(json({ ...SIGN_IN, force_password_reset: false }));
    await client().signUp({
      email: "a@example.com",
      password: "pw",
      first_name: "Ada",
      last_name: "Lovelace",
      captchaToken: "captcha",
    });

    const signUp = call(0);
    expect(signUp.url).toBe(`${base}/sign_up`);
    expect(signUp.init.method).toBe("POST");
    expect(signUp.init.credentials).toBe("omit");
    expect(signUp.headers.get("FOXY-API-VERSION")).toBe("1");
    expect(signUp.body).toEqual({
      email: "a@example.com",
      password: "pw",
      first_name: "Ada",
      last_name: "Lovelace",
      verification: { type: "hcaptcha", token: "captcha" },
    });
    expect(call(1).url).toBe(`${base}/authenticate`);
    expect(call(1).body).toEqual({ email: "a@example.com", password: "pw" });
    expect(events.map((e) => e.type)).toEqual(["foxy:signup", "foxy:signin"]);
    expect(eventsNamed("foxy:signup")[0].detail).toBeNull();
  });

  it.each([
    ["401", () => apiError(401, "x"), { code: "unauthorized", status: 401 }],
    ["500", () => apiError(500, "x"), { code: "server", status: 500 }],
    [
      "a network failure",
      () => Promise.reject(new TypeError("Failed to fetch")),
      { code: "network" },
    ],
  ])(
    "fires foxy:signup and flags the error when the sign-in after it fails with %s",
    async (_name, failure, expected) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      fetchMock
        .mockResolvedValueOnce(json({ success: true }))
        .mockImplementationOnce(async () => failure());
      const error = await client()
        .signUp({ email: "a@example.com", password: "pw", captchaToken: "c" })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(PortalError);
      expect(error).toMatchObject({ accountCreated: true, ...expected });
      expect(eventsNamed("foxy:signup")).toHaveLength(1);
      expect(eventsNamed("foxy:signin")).toHaveLength(0);
      expect(JSON.stringify(events.map((e) => e.detail))).not.toContain("pw");
    },
  );

  it("does not sign in when registration fails", async () => {
    fetchMock.mockResolvedValueOnce(
      apiError(403, "This email address is already in use"),
    );
    const api = client();
    await expect(
      api.signUp({ email: "a@example.com", password: "pw", captchaToken: "c" }),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(eventsNamed("foxy:signup")).toHaveLength(0);
  });
});

describe("requestPasswordReset", () => {
  it("posts the email to forgot_password", async () => {
    fetchMock.mockResolvedValueOnce(json({ success: true }));
    await client().requestPasswordReset("a@example.com");
    expect(call(0).url).toBe(`${base}/forgot_password`);
    expect(call(0).init.method).toBe("POST");
    expect(call(0).body).toEqual({ email: "a@example.com" });
  });
});

describe("changePassword", () => {
  it("patches the customer with the old password", async () => {
    signedIn();
    fetchMock.mockResolvedValueOnce(json({}));
    await client().changePassword("new", "old");
    expect(call(0).url).toBe(`${base}/`);
    expect(call(0).init.method).toBe("PATCH");
    expect(call(0).headers.get("Authorization")).toBe("Bearer t");
    expect(call(0).body).toEqual({ password: "new", password_old: "old" });
    expect(eventsNamed("foxy:passwordreset")).toHaveLength(1);
  });

  it("omits password_old when not given", async () => {
    signedIn();
    fetchMock.mockResolvedValueOnce(json({}));
    await client().changePassword("new");
    expect(call(0).body).toEqual({ password: "new" });
    expect(call(0).body).not.toHaveProperty("password_old");
    expect(eventsNamed("foxy:passwordreset")).toHaveLength(1);
  });
});

describe("signOut", () => {
  it("deletes the server session, then clears the local one", async () => {
    signedIn();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 200 }));
    const api = client();
    await api.signOut();
    expect(call(0).url).toBe(`${base}/authenticate`);
    expect(call(0).init.method).toBe("DELETE");
    expect(call(0).init.credentials).toBe("omit");
    expect(call(0).headers.get("Authorization")).toBe("Bearer t");
    expect(call(0).headers.get("FOXY-API-VERSION")).toBe("1");
    tick();
    expect(api.isSignedIn()).toBe(false);
    expect(eventsNamed("foxy:signout")).toHaveLength(1);
  });

  it("is signed out while the server answers", async () => {
    signedIn();
    let answer!: (response: Response) => void;
    fetchMock.mockImplementationOnce(
      () => new Promise<Response>((resolve) => (answer = resolve)),
    );
    const api = client();
    const signingOut = api.signOut();
    tick();
    expect(api.isSignedIn()).toBe(false);
    expect(await api.sessionKey()).toBeNull();
    expect(eventsNamed("foxy:signout")).toHaveLength(0);
    answer(new Response(null, { status: 200 }));
    await signingOut;
    expect(eventsNamed("foxy:signout")).toHaveLength(1);
  });

  /** A request the test answers when it wants to. */
  function pending() {
    let answer!: () => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          answer = () => resolve(new Response(null, { status: 200 }));
        }),
    );
    return () => answer();
  }

  it("lets the request finish when the page is left", async () => {
    signedIn();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 200 }));
    await client().signOut();
    expect(call(0).init.keepalive).toBe(true);
  });

  it("resolves a second call only once the server has answered", async () => {
    signedIn();
    const answer = pending();
    const api = client();
    const first = api.signOut();
    tick();
    let done = false;
    const second = api.signOut().then(() => (done = true));
    await new Promise((resolve) => setImmediate(resolve));
    expect(done).toBe(false);
    answer();
    await Promise.all([first, second]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(eventsNamed("foxy:signout")).toHaveLength(1);
  });

  it("announces the sign-out after 10 seconds without an answer", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(NOW);
    signedIn();
    pending();
    const api = client();
    const signingOut = api.signOut();
    await vi.advanceTimersByTimeAsync(9_900);
    expect(eventsNamed("foxy:signout")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(200);
    await signingOut;
    expect(eventsNamed("foxy:signout")).toHaveLength(1);
    expect(call(0).init.signal).toBeUndefined();
  });

  it("does not announce a sign-out after someone has signed in again", async () => {
    signedIn();
    const answer = pending();
    fetchMock.mockResolvedValueOnce(
      json({ ...SIGN_IN, session_token: "next" }),
    );
    const api = client();
    const signingOut = api.signOut();
    tick();
    await api.signIn("a@example.com", "pw");
    answer();
    await signingOut;
    expect(api.isSignedIn()).toBe(true);
    expect(eventsNamed("foxy:signout")).toHaveLength(0);
  });

  it("announces the sign-out when only another tab has signed in again", async () => {
    signedIn();
    const answer = pending();
    const api = client();
    const signingOut = api.signOut();
    // Another tab writes its own session to the shared storage.
    signedIn();
    answer();
    await signingOut;
    expect(eventsNamed("foxy:signout")).toHaveLength(1);
  });

  it.each([
    ["throws", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["fails", () => Promise.resolve(apiError(500, "x"))],
  ])("clears the session when the request %s", async (_name, response) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    signedIn();
    fetchMock.mockImplementationOnce(response);
    const api = client();
    await expect(api.signOut()).resolves.toBeUndefined();
    tick();
    expect(api.isSignedIn()).toBe(false);
    expect(document.cookie).not.toContain("fx.customer");
    expect(eventsNamed("foxy:signout")).toHaveLength(1);
  });

  it("does nothing but clear storage when not signed in", async () => {
    await client().signOut();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(events).toHaveLength(0);
  });

  it("clears the cache", async () => {
    signedIn();
    fetchMock
      .mockResolvedValueOnce(json({ n: 1 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(apiError(401, "Unauthorized"));
    const api = client();
    await api.get("/");
    await api.signOut();
    tick();
    await expect(api.get("/")).rejects.toMatchObject({ code: "unauthorized" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("getCheckoutUrl", () => {
  it("returns the sso URL, or null", async () => {
    const api = client();
    expect(api.getCheckoutUrl()).toBeNull();
    signedIn();
    expect(api.getCheckoutUrl()).toBeNull();
    signedIn("https://shop.example.com/checkout?fc_auth_token=x");
    expect(api.getCheckoutUrl()).toBe(
      "https://shop.example.com/checkout?fc_auth_token=x",
    );
  });

  it("stores the sso URL from sign-in", async () => {
    fetchMock.mockResolvedValueOnce(
      json({ ...SIGN_IN, sso: "https://shop.example.com/checkout?a=1&b=2" }),
    );
    const api = client();
    await api.signIn("a@example.com", "pw");
    expect(api.getCheckoutUrl()).toBe(
      "https://shop.example.com/checkout?a=1&b=2",
    );
  });
});

describe("sessionKey", () => {
  it("is null when signed out", async () => {
    await expect(client().sessionKey()).resolves.toBeNull();
  });

  it("is the first 16 hex characters of the token's SHA-256, never the token", async () => {
    signedIn();
    const expected = createHash("sha256")
      .update("t")
      .digest("hex")
      .slice(0, 16);
    const key = await client().sessionKey();
    expect(key).toBe(expected);
    expect(key).toMatch(/^[0-9a-f]{16}$/);
  });

  it("stays the same when the session slides, and changes with the session", async () => {
    signedIn();
    const api = client();
    const first = await api.sessionKey();
    writeSession(
      {
        sessionToken: "t",
        jwt: "j",
        start: new Date(NOW.getTime() + 60_000).toISOString(),
        expiresIn: 3600,
      },
      document,
      NOW,
    );
    await expect(api.sessionKey()).resolves.toBe(first);

    fetchMock.mockResolvedValueOnce(
      json({ ...SIGN_IN, session_token: "other" }),
    );
    await api.signIn("a@example.com", "pw");
    const second = await api.sessionKey();
    expect(second).not.toBe(first);
    expect(second).not.toContain("other");
  });
});

describe("storage: local", () => {
  it("keeps the session in localStorage in the Foxy Elements shape", async () => {
    fetchMock.mockResolvedValueOnce(json({ ...SIGN_IN, sso: "https://s/x" }));
    const api = client("local");
    await api.signIn("a@example.com", "pw");

    expect(JSON.parse(localStorage.getItem("session")!)).toEqual({
      session_token: "t",
      expires_in: 3600,
      jwt: "j",
      date_created: NOW.toISOString(),
      force_password_reset: true,
      sso: "https://s/x",
    });
    expect(document.cookie).not.toContain("fx.customer");
    expect(api.isSignedIn()).toBe(true);
    expect(api.getCheckoutUrl()).toBe("https://s/x");
  });

  it("sends the stored token and slides date_created", async () => {
    localStorage.setItem(
      "session",
      JSON.stringify({
        session_token: "local-t",
        expires_in: 3600,
        jwt: "j",
        date_created: new Date(NOW.getTime() - 60_000).toISOString(),
        force_password_reset: true,
      }),
    );
    fetchMock.mockResolvedValueOnce(json({}));
    await client("local").get("/");
    expect(call(0).headers.get("Authorization")).toBe("Bearer local-t");
    const stored = JSON.parse(localStorage.getItem("session")!);
    expect(stored.date_created).toBe(NOW.toISOString());
    expect(stored.force_password_reset).toBe(true);
  });

  it("treats an expired or malformed entry as signed out", () => {
    const api = client("local");
    localStorage.setItem(
      "session",
      JSON.stringify({
        session_token: "t",
        expires_in: 60,
        jwt: "j",
        date_created: new Date(NOW.getTime() - 61_000).toISOString(),
      }),
    );
    expect(api.isSignedIn()).toBe(false);
    localStorage.setItem("session", "{not json");
    expect(api.isSignedIn()).toBe(false);
  });

  it("clears force_password_reset after a password change", async () => {
    fetchMock
      .mockResolvedValueOnce(json(SIGN_IN))
      .mockResolvedValueOnce(json({}));
    const api = client("local");
    await api.signIn("a@example.com", "pw");
    await api.changePassword("new");
    const stored = JSON.parse(localStorage.getItem("session")!);
    expect(stored.force_password_reset).toBe(false);
    expect(stored.session_token).toBe("t");
  });

  it("signOut removes the entry", async () => {
    fetchMock
      .mockResolvedValueOnce(json(SIGN_IN))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const api = client("local");
    await api.signIn("a@example.com", "pw");
    await api.signOut();
    expect(localStorage.getItem("session")).toBeNull();
    expect(api.isSignedIn()).toBe(false);
  });
});
