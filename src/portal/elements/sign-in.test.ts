// @vitest-environment happy-dom-ssr
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import type { Window as HappyWindow } from "happy-dom";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { getClient } from "../client/client";
import { readSession, writeSession } from "../client/cookies";
import SignInForm from "../components/SignInForm.astro";
import { defaultLabels as L } from "../labels";
import "./sign-in";

const NOW = new Date("2030-01-01T00:00:00.000Z");
const ORIGIN = "https://shop.example.com";
const FLAG = "foxy.portal.reset";
const TEMPORARY = "Temp0rary9x";

let container: AstroContainer;
let baseCount = 0;
let base: string;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
let assign: ReturnType<typeof vi.fn<(url: string | URL) => void>>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function signInResponse(forcePasswordReset = false) {
  return json({
    session_token: "token",
    jwt: "jwt",
    expires_in: 3600,
    force_password_reset: forcePasswordReset,
  });
}

/** Requests by method and path below the Customer API base. */
function requests() {
  return fetchMock.mock.calls.map(([url, init]) => ({
    method: init?.method ?? "GET",
    path: new URL(String(url)).pathname.replace("/s/customer", ""),
    body: init?.body ? JSON.parse(String(init.body)) : undefined,
  }));
}

/** The digest the element stores for the current session. */
function sessionKey() {
  return getClient({ base }).sessionKey();
}

function signedInSession() {
  writeSession(
    { sessionToken: "t", jwt: "j", start: NOW.toISOString(), expiresIn: 3600 },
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
    }
  }
  vi.advanceTimersByTime(5);
}

function setUrl(path: string) {
  (window as unknown as HappyWindow).happyDOM.setURL(
    `https://shop.example.com${path}`,
  );
}

/** The component's server-rendered markup, without its script. */
async function rendered(props: Record<string, unknown> = {}) {
  const html = await container.renderToString(SignInForm, {
    props: { store: "shop.example.com", ...props },
  });
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const script of template.content.querySelectorAll("script")) {
    script.remove();
  }
  const element = template.content.querySelector("foxy-astro-sign-in");
  if (!element) throw new Error("No foxy-astro-sign-in in the markup.");
  return element;
}

async function mount(props: Record<string, unknown> = {}) {
  const element = document.importNode(
    await rendered(props),
    true,
  ) as HTMLElement;
  element.setAttribute("base", base);
  document.body.append(element);
  return element;
}

const $ = <T extends Element = HTMLInputElement>(
  element: Element,
  name: string,
) => element.querySelector<T>(`[data-foxy="${name}"]`)!;

function visibleViews(element: Element) {
  return [...element.querySelectorAll<HTMLElement>("[data-foxy-view]")]
    .filter((view) => !view.hidden)
    .map((view) => view.dataset.foxyView);
}

function form(element: Element, name: string) {
  return element.querySelector<HTMLFormElement>(`[data-foxy-form="${name}"]`)!;
}

function submit(element: Element, name: string) {
  form(element, name).dispatchEvent(
    new Event("submit", { bubbles: true, cancelable: true }),
  );
}

function submitButton(element: Element, name: string) {
  return form(element, name).querySelector("button")!;
}

function live(element: Element) {
  return element.querySelector("[data-foxy-live]")!.textContent;
}

async function revealed(element: Element) {
  await vi.waitFor(() =>
    expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
  );
}

async function signInWith(element: Element, password = "secret-password") {
  $(element, "signin-email").value = "customer@example.com";
  $(element, "signin-password").value = password;
  submit(element, "signin");
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

beforeAll(async () => {
  container = await AstroContainer.create();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  setUrl("/sign-in");
  base = `https://signin-${++baseCount}.example.com/s/customer`;
  fetchMock = vi.fn<typeof fetch>(async () => signInResponse());
  getClient({ base, fetch: fetchMock });
  assign = vi.fn<(url: string | URL) => void>();
  vi.spyOn(window.location, "assign").mockImplementation(assign);
});

afterEach(() => {
  document.body.replaceChildren();
  wipeCookies();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("SignInForm markup", () => {
  it("renders all three views with only sign-in visible, cloaked", async () => {
    const element = await rendered({ redirect: "/account" });
    expect(element.hasAttribute("data-foxy-cloak")).toBe(true);
    expect(element.getAttribute("redirect")).toBe("/account");
    expect(element.getAttribute("base")).toBe(
      "https://shop.example.com/s/customer",
    );
    expect(visibleViews(element)).toEqual(["signin"]);
    expect(
      [...element.querySelectorAll("[data-foxy-view]")].map(
        (view) => (view as HTMLElement).dataset.foxyView,
      ),
    ).toEqual(["signin", "forgot", "reset"]);
    expect(element.hasAttribute("skip-password-reset")).toBe(false);
  });

  it("gives each input its autocomplete, type, required and maxlength", async () => {
    const element = await rendered();
    const expected: Array<[string, string, string, string]> = [
      ["signin-email", "email", "username", "100"],
      ["signin-password", "password", "current-password", "50"],
      ["forgot-email", "email", "username", "100"],
      ["reset-password", "password", "new-password", "50"],
      ["reset-confirm", "password", "new-password", "50"],
    ];
    for (const [name, type, autocomplete, maxlength] of expected) {
      const input = $(element, name);
      expect(input.getAttribute("type")).toBe(type);
      expect(input.getAttribute("autocomplete")).toBe(autocomplete);
      expect(input.hasAttribute("required")).toBe(true);
      expect(input.getAttribute("maxlength")).toBe(maxlength);
    }
    for (const name of ["signin", "forgot", "reset"]) {
      expect(form(element, name).getAttribute("method")).toBe("post");
    }
  });

  it("wires every label to an input, with ids unique across two forms", async () => {
    const first = await rendered();
    const second = await rendered();
    const ids = new Set<string>();
    for (const element of [first, second]) {
      const labels = element.querySelectorAll("label");
      expect(labels.length).toBe(5);
      for (const label of labels) {
        const target = element.querySelector(`#${label.htmlFor}`);
        expect(target?.tagName).toBe("INPUT");
      }
      for (const node of element.querySelectorAll("[id]")) {
        expect(ids.has(node.id)).toBe(false);
        ids.add(node.id);
      }
    }
  });

  it("sets skip-password-reset and uses label overrides", async () => {
    const element = await rendered({
      skipPasswordReset: true,
      labels: { signIn: "Log in" },
    });
    expect(element.hasAttribute("skip-password-reset")).toBe(true);
    expect(submitButton(element, "signin").textContent?.trim()).toBe("Log in");
    expect(JSON.parse(element.getAttribute("labels")!)).toEqual({
      signIn: "Log in",
    });
  });
});

describe("foxy-astro-sign-in: signing in", () => {
  it("signs in and goes to the redirect prop", async () => {
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    await signInWith(element);

    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
    );
    expect(assign).toHaveBeenCalledTimes(1);
    expect(requests()).toEqual([
      {
        method: "POST",
        path: "/authenticate",
        body: { email: "customer@example.com", password: "secret-password" },
      },
    ]);
    expect($(element, "signin-password").value).toBe("");
  });

  it("prefers a same-site ?redirect= path over the prop", async () => {
    setUrl("/sign-in?redirect=/orders");
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    await signInWith(element);
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/orders`),
    );
  });

  it.each([
    ["//evil.test"],
    ["https://evil.test"],
    ["/\\evil.test"],
    ["/.//evil.test"],
  ])("ignores ?redirect=%s and uses the prop", async (value) => {
    setUrl(`/sign-in?redirect=${encodeURIComponent(value)}`);
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    await signInWith(element);
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
    );
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("refuses a redirect prop on another site by default", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const element = await mount({ redirect: "https://evil.test/account" });
    expect(element.hasAttribute("allow-external-redirect")).toBe(false);
    await revealed(element);
    await signInWith(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.signedIn));
    expect(assign).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it("goes to a redirect prop on another site with allowExternalRedirect", async () => {
    const element = await mount({
      redirect: "https://www.example.com/account",
      allowExternalRedirect: true,
    });
    expect(element.getAttribute("allow-external-redirect")).toBe("");
    await revealed(element);
    await signInWith(element);
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith("https://www.example.com/account"),
    );
  });

  it.each([["//evil.test"], ["/\\evil.test"], ["/\u0009/evil.test"]])(
    "refuses the redirect prop %s, even with allowExternalRedirect",
    async (redirect) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const element = await mount({ redirect, allowExternalRedirect: true });
      await revealed(element);
      await signInWith(element);
      await vi.waitFor(() => expect(live(element)).toBe(L.signedIn));
      expect(assign).not.toHaveBeenCalled();
    },
  );

  it("never follows ?redirect= to another site, even with allowExternalRedirect", async () => {
    setUrl(`/sign-in?redirect=${encodeURIComponent("https://evil.test/x")}`);
    const element = await mount({
      redirect: "/account",
      allowExternalRedirect: true,
    });
    await revealed(element);
    await signInWith(element);
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
    );
  });

  it("stays and says so when there is no redirect target", async () => {
    const element = await mount();
    await revealed(element);
    await signInWith(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.signedIn));
    expect(assign).not.toHaveBeenCalled();
    expect(visibleViews(element)).toEqual(["signin"]);
  });

  it("sends one request when submitted twice while pending, and disables the button", async () => {
    let finish!: () => void;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          finish = () => resolve(signInResponse());
        }),
    );
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    await signInWith(element);
    $(element, "signin-password").value = "secret-password";
    submit(element, "signin");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(submitButton(element, "signin").disabled).toBe(true);

    finish();
    await vi.waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("goes to the redirect target when already signed in on connect, after confirming the session, without uncloaking", async () => {
    signedInSession();
    const element = await mount({ redirect: "/account" });
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
    );
    await tick();
    expect(element.hasAttribute("data-foxy-cloak")).toBe(true);
    expect(requests()).toEqual([{ method: "GET", path: "/", body: undefined }]);
    expect(
      new Headers(fetchMock.mock.calls[0][1]?.headers).get("Authorization"),
    ).toBe("Bearer t");
  });

  it("does not navigate to the page it is on", async () => {
    signedInSession();
    const element = await mount({ redirect: "/sign-in" });
    await revealed(element);
    expect(assign).not.toHaveBeenCalled();
  });

  it("does nothing after the request when it was removed meanwhile", async () => {
    let finish!: () => void;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          finish = () => resolve(signInResponse());
        }),
    );
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    await signInWith(element);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    element.remove();
    finish();
    await tick();
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("foxy-astro-sign-in: forwarding a signed-in visitor on load", () => {
  const MARK = "foxy.portal.forward";

  function mark(target: string, ageMs: number) {
    sessionStorage.setItem(
      MARK,
      JSON.stringify({ path: target, at: NOW.getTime() - ageMs }),
    );
  }

  it("shows the form, without navigating, when the server refuses the session", async () => {
    signedInSession();
    fetchMock.mockImplementation(async () => json({}, 401));
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    await tick();
    expect(assign).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5);
    expect(readSession(document)).toBeNull();
    expect(visibleViews(element)).toEqual(["signin"]);
    expect(
      new Set(requests().map(({ method, path }) => method + path)),
    ).toEqual(new Set(["GET/"]));
  });

  it("shows the form and the reason, without navigating, when the check fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    signedInSession();
    fetchMock.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    expect(assign).not.toHaveBeenCalled();
    expect(live(element)).toBe(L.networkError);
    expect(visibleViews(element)).toEqual(["signin"]);
  });

  it("records the forward in sessionStorage: target and time, no token", async () => {
    signedInSession();
    await mount({ redirect: "/account" });
    await vi.waitFor(() => expect(assign).toHaveBeenCalled());
    const stored = sessionStorage.getItem(MARK)!;
    const { path, at, ...rest } = JSON.parse(stored);
    expect(path).toBe(`${ORIGIN}/account`);
    // vi.waitFor moves the faked clock along a little.
    expect(at - NOW.getTime()).toBeGreaterThanOrEqual(0);
    expect(at - NOW.getTime()).toBeLessThan(1000);
    expect(rest).toEqual({});
    expect(stored).not.toContain('"t"');
    expect(stored).not.toContain("jwt");
  });

  it("does not forward again when the last forward came straight back (a loop with the server)", async () => {
    // Such as: the members middleware refused the session, or denied the
    // page and sent the visitor to this sign-in page.
    signedInSession();
    mark(`${ORIGIN}/account`, 2000);
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    await tick();
    expect(assign).not.toHaveBeenCalled();
    expect(live(element)).toBe(L.forwardReturned);
    expect(visibleViews(element)).toEqual(["signin"]);
    expect(fetchMock).not.toHaveBeenCalled();
    // One-shot: the mark is used up.
    expect(sessionStorage.getItem(MARK)).toBeNull();
  });

  it("does not forward again to a ?redirect= target that came straight back", async () => {
    setUrl("/sign-in?redirect=/members/x");
    signedInSession();
    mark(`${ORIGIN}/members/x`, 500);
    const element = await mount();
    await revealed(element);
    expect(assign).not.toHaveBeenCalled();
    expect(live(element)).toBe(L.forwardReturned);
  });

  it("forwards when the last forward is older than a few seconds or went elsewhere", async () => {
    signedInSession();
    mark(`${ORIGIN}/account`, 60_000);
    await mount({ redirect: "/account" });
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
    );
    document.body.replaceChildren();
    assign.mockClear();
    mark(`${ORIGIN}/elsewhere`, 500);
    await mount({ redirect: "/account" });
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
    );
  });

  it("guards a session kept in localStorage the same way", async () => {
    base = `https://signin-local-${++baseCount}.example.com/s/customer`;
    getClient({ base, storage: "local", fetch: fetchMock });
    localStorage.setItem(
      "session",
      JSON.stringify({
        session_token: "local-token",
        jwt: "j",
        expires_in: 3600,
        date_created: NOW.toISOString(),
      }),
    );
    try {
      mark(`${ORIGIN}/account`, 1000);
      const element = await mount({ redirect: "/account", storage: "local" });
      await revealed(element);
      expect(assign).not.toHaveBeenCalled();
      expect(live(element)).toBe(L.forwardReturned);
    } finally {
      localStorage.clear();
    }
  });

  it("still signs in and forwards when sessionStorage throws", async () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    vi.stubGlobal("sessionStorage", broken);
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    await signInWith(element);
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
    );
    document.body.replaceChildren();
    assign.mockClear();
    await mount({ redirect: "/account" });
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
    );
  });
});

describe("foxy-astro-sign-in: errors", () => {
  it("announces signInFailed on 401, re-enables the button and clears the password", async () => {
    fetchMock.mockImplementation(async () =>
      json({ _embedded: { "fx:errors": [{ message: "Nope" }] } }, 401),
    );
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    await signInWith(element);

    await vi.waitFor(() => expect(live(element)).toBe(L.signInFailed));
    expect(submitButton(element, "signin").disabled).toBe(false);
    expect($(element, "signin-password").value).toBe("");
    expect($(element, "signin-email").value).toBe("customer@example.com");
    expect(assign).not.toHaveBeenCalled();
  });

  it("announces tooManyAttempts on 429 and re-enables the button", async () => {
    fetchMock.mockImplementation(async () => json({}, 429));
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    await signInWith(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.tooManyAttempts));
    expect(submitButton(element, "signin").disabled).toBe(false);
  });

  it("announces serverError, which asks to wait after several tries, on 500", async () => {
    fetchMock.mockImplementation(
      async () => new Response("Internal Server Error", { status: 500 }),
    );
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    await signInWith(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.serverError));
    expect(L.serverError).toMatch(/wait/i);
  });

  it("announces networkError when the API cannot be reached", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    await signInWith(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.networkError));
  });

  it("announces cookiesBlocked when the browser does not keep the session", async () => {
    vi.spyOn(document, "cookie", "set").mockImplementation(() => {});
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    await signInWith(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.cookiesBlocked));
    expect(assign).not.toHaveBeenCalled();
  });

  it("uses an overridden label", async () => {
    fetchMock.mockImplementation(async () => json({}, 401));
    const element = await mount({
      redirect: "/account",
      labels: { signInFailed: "Wrong details." },
    });
    await revealed(element);
    await signInWith(element);
    await vi.waitFor(() => expect(live(element)).toBe("Wrong details."));
  });

  it("shows required-field errors inline and sends nothing", async () => {
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    submit(element, "signin");
    await tick();
    expect($(element, "signin-email-error").textContent).toBe(L.emailRequired);
    expect($(element, "signin-email-error").hidden).toBe(false);
    expect($(element, "signin-email").getAttribute("aria-invalid")).toBe(
      "true",
    );
    expect($(element, "signin-password-error").textContent).toBe(
      L.passwordRequired,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a password over 50 characters without a request", async () => {
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    await signInWith(element, "x".repeat(51));
    await tick();
    expect($(element, "signin-password-error").textContent).toBe(
      L.passwordTooLong,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("foxy-astro-sign-in: forced password reset", () => {
  async function signInWithTemporary(props: Record<string, unknown> = {}) {
    fetchMock.mockImplementation(async (url) =>
      String(url).endsWith("/authenticate") ? signInResponse(true) : json({}),
    );
    const element = await mount({ redirect: "/account", ...props });
    await revealed(element);
    await signInWith(element, TEMPORARY);
    return element;
  }

  it("shows the reset view instead of navigating and sets the flag", async () => {
    const element = await signInWithTemporary();
    await vi.waitFor(() => expect(visibleViews(element)).toEqual(["reset"]));
    // Let the re-render that follows foxy:signin run.
    await tick();
    expect(visibleViews(element)).toEqual(["reset"]);
    expect(assign).not.toHaveBeenCalled();
    // The flag names the session by a digest, never by its token.
    const key = await sessionKey();
    expect(key).toMatch(/^[0-9a-f]{16}$/);
    expect(sessionStorage.getItem(FLAG)).toBe(key);
    expect(document.activeElement).toBe($(element, "reset-title"));
  });

  it("still shows the reset view when sessionStorage refuses the flag", async () => {
    const writes = vi.fn(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    vi.stubGlobal("sessionStorage", {
      getItem: () => null,
      setItem: writes,
      removeItem: () => {},
      clear: () => {},
    });
    const element = await signInWithTemporary();
    await vi.waitFor(() => expect(visibleViews(element)).toEqual(["reset"]));
    // The re-render queued by foxy:signin must not treat the reset as done.
    await tick();
    expect(writes).toHaveBeenCalledWith(FLAG, expect.any(String));
    expect(visibleViews(element)).toEqual(["reset"]);
    expect(assign).not.toHaveBeenCalled();

    $(element, "reset-password").value = "new-password-1";
    $(element, "reset-confirm").value = "new-password-1";
    submit(element, "reset");
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
    );
    expect(requests()[1].body).toEqual({
      password: "new-password-1",
      password_old: TEMPORARY,
    });
  });

  it("keeps the temporary password out of storage, attributes and the page", async () => {
    const element = await signInWithTemporary();
    await vi.waitFor(() => expect(visibleViews(element)).toEqual(["reset"]));
    const stored = [
      ...Array.from({ length: sessionStorage.length }, (_, i) =>
        sessionStorage.getItem(sessionStorage.key(i)!),
      ),
      ...Array.from({ length: localStorage.length }, (_, i) =>
        localStorage.getItem(localStorage.key(i)!),
      ),
      document.cookie,
      document.body.outerHTML,
    ].join("\n");
    expect(stored).not.toContain(TEMPORARY);
    for (const input of element.querySelectorAll("input")) {
      expect(input.value).not.toBe(TEMPORARY);
    }
  });

  it("sends the temporary password as password_old, then clears the flag and navigates", async () => {
    const element = await signInWithTemporary();
    await vi.waitFor(() => expect(visibleViews(element)).toEqual(["reset"]));
    $(element, "reset-password").value = "new-password-1";
    $(element, "reset-confirm").value = "new-password-1";
    submit(element, "reset");

    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
    );
    expect(requests()[1]).toEqual({
      method: "PATCH",
      path: "/",
      body: { password: "new-password-1", password_old: TEMPORARY },
    });
    expect(sessionStorage.getItem(FLAG)).toBeNull();
    expect($(element, "reset-password").value).toBe("");
    expect($(element, "reset-confirm").value).toBe("");
  });

  it("after a reload with the flag and a session, shows the reset view and sends no password_old", async () => {
    signedInSession();
    sessionStorage.setItem(FLAG, (await sessionKey())!);
    fetchMock.mockImplementation(async () => json({}));
    const element = await mount({ redirect: "/account" });
    await vi.waitFor(() => expect(visibleViews(element)).toEqual(["reset"]));
    await revealed(element);
    expect(assign).not.toHaveBeenCalled();

    $(element, "reset-password").value = "new-password-1";
    $(element, "reset-confirm").value = "new-password-1";
    submit(element, "reset");
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
    );
    expect(requests()).toEqual([
      { method: "PATCH", path: "/", body: { password: "new-password-1" } },
    ]);
    expect(sessionStorage.getItem(FLAG)).toBeNull();
  });

  it("after a reload, a refused change signs out and returns to sign-in with resetRejected", async () => {
    signedInSession();
    sessionStorage.setItem(FLAG, (await sessionKey())!);
    fetchMock.mockImplementation(async (_url, init) =>
      init?.method === "DELETE"
        ? new Response(null, { status: 204 })
        : json({}, 400),
    );
    const element = await mount({ redirect: "/account" });
    await vi.waitFor(() => expect(visibleViews(element)).toEqual(["reset"]));
    $(element, "reset-password").value = "new-password-1";
    $(element, "reset-confirm").value = "new-password-1";
    submit(element, "reset");

    await vi.waitFor(() => expect(live(element)).toBe(L.resetRejected));
    expect(visibleViews(element)).toEqual(["signin"]);
    expect(sessionStorage.getItem(FLAG)).toBeNull();
    expect(readSession(document)).toBeNull();
    expect(requests().map((request) => request.method)).toEqual([
      "PATCH",
      "DELETE",
    ]);
    expect(submitButton(element, "signin").disabled).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it("when the temporary password no longer matches, signs out and opens forgot password", async () => {
    const element = await signInWithTemporary();
    await vi.waitFor(() => expect(visibleViews(element)).toEqual(["reset"]));
    fetchMock.mockImplementation(async (_url, init) =>
      init?.method === "DELETE"
        ? new Response(null, { status: 204 })
        : json({}, 400),
    );
    $(element, "reset-password").value = "new-password-1";
    $(element, "reset-confirm").value = "new-password-1";
    submit(element, "reset");

    await vi.waitFor(() => expect(live(element)).toBe(L.temporaryExpired));
    expect(L.temporaryExpired).not.toBe(L.resetRejected);
    expect(visibleViews(element)).toEqual(["forgot"]);
    expect($(element, "forgot-email").value).toBe("customer@example.com");
    expect(sessionStorage.getItem(FLAG)).toBeNull();
    expect(readSession(document)).toBeNull();
    expect(requests()[1].body).toEqual({
      password: "new-password-1",
      password_old: TEMPORARY,
    });
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([["0123456789abcdef"], ["1"]])(
    "ignores and removes a flag (%s) that belongs to another session",
    async (value) => {
      signedInSession();
      sessionStorage.setItem(FLAG, value);
      const element = await mount({ redirect: "/account" });
      await vi.waitFor(() =>
        expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
      );
      expect(visibleViews(element)).toEqual(["signin"]);
      expect(sessionStorage.getItem(FLAG)).toBeNull();
    },
  );

  it("drops a stale flag when there is no session", async () => {
    sessionStorage.setItem(FLAG, "1");
    const element = await mount({ redirect: "/account" });
    await revealed(element);
    expect(visibleViews(element)).toEqual(["signin"]);
    expect(sessionStorage.getItem(FLAG)).toBeNull();
  });

  it("navigates and never shows the reset view with skip-password-reset", async () => {
    const element = await signInWithTemporary({ skipPasswordReset: true });
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
    );
    expect(visibleViews(element)).toEqual(["signin"]);
    expect(sessionStorage.getItem(FLAG)).toBeNull();
  });

  it("refuses a mismatched confirmation without a request", async () => {
    const element = await signInWithTemporary();
    await vi.waitFor(() => expect(visibleViews(element)).toEqual(["reset"]));
    $(element, "reset-password").value = "new-password-1";
    $(element, "reset-confirm").value = "new-password-2";
    submit(element, "reset");
    await tick();

    const error = $(element, "reset-confirm-error");
    expect(error.textContent).toBe(L.passwordMismatch);
    expect(error.hidden).toBe(false);
    expect(
      $(element, "reset-confirm").getAttribute("aria-describedby"),
    ).toContain(error.id);
    expect($(element, "reset-confirm").getAttribute("aria-invalid")).toBe(
      "true",
    );
    expect(requests().map((request) => request.method)).toEqual(["POST"]);
  });

  it("skips: clears the flag and navigates", async () => {
    const element = await signInWithTemporary();
    await vi.waitFor(() => expect(visibleViews(element)).toEqual(["reset"]));
    element
      .querySelector<HTMLButtonElement>('[data-foxy-action="skip"]')!
      .click();
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
    );
    expect(sessionStorage.getItem(FLAG)).toBeNull();
    expect(requests().map((request) => request.method)).toEqual(["POST"]);
  });

  it("returns to sign-in when the session ends during the change", async () => {
    const element = await signInWithTemporary();
    await vi.waitFor(() => expect(visibleViews(element)).toEqual(["reset"]));
    fetchMock.mockImplementation(async () => json({}, 401));
    $(element, "reset-password").value = "new-password-1";
    $(element, "reset-confirm").value = "new-password-1";
    submit(element, "reset");
    await vi.waitFor(() => expect(live(element)).toBe(L.sessionEnded));
    expect(visibleViews(element)).toEqual(["signin"]);
    expect(sessionStorage.getItem(FLAG)).toBeNull();
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("foxy-astro-sign-in: forgot password", () => {
  function openForgot(element: Element) {
    element
      .querySelector<HTMLButtonElement>('[data-foxy-action="forgot"]')!
      .click();
  }

  it("switches views and moves focus to the heading", async () => {
    const element = await mount();
    await revealed(element);
    $(element, "signin-email").value = "customer@example.com";
    openForgot(element);
    expect(visibleViews(element)).toEqual(["forgot"]);
    expect(document.activeElement).toBe($(element, "forgot-title"));
    expect($(element, "forgot-email").value).toBe("customer@example.com");

    element
      .querySelector<HTMLButtonElement>('[data-foxy-action="back"]')!
      .click();
    expect(visibleViews(element)).toEqual(["signin"]);
    expect(document.activeElement).toBe($(element, "signin-title"));
  });

  it.each([
    ["the account exists", { success: true }],
    ["the account does not exist", { success: false }],
  ])("shows the same message when %s", async (_name, body) => {
    fetchMock.mockImplementation(async () => json(body));
    const element = await mount();
    await revealed(element);
    openForgot(element);
    $(element, "forgot-email").value = "customer@example.com";
    submit(element, "forgot");

    await vi.waitFor(() =>
      expect($(element, "forgot-sent").hidden).toBe(false),
    );
    expect(live(element)).toBe(L.forgotSent);
    expect(form(element, "forgot").hidden).toBe(true);
    expect(requests()).toEqual([
      {
        method: "POST",
        path: "/forgot_password",
        body: { email: "customer@example.com" },
      },
    ]);
  });

  it("announces the error and keeps the form on failure", async () => {
    fetchMock.mockImplementation(async () => json({}, 429));
    const element = await mount();
    await revealed(element);
    openForgot(element);
    $(element, "forgot-email").value = "customer@example.com";
    submit(element, "forgot");
    await vi.waitFor(() => expect(live(element)).toBe(L.tooManyAttempts));
    expect($(element, "forgot-sent").hidden).toBe(true);
    expect(form(element, "forgot").hidden).toBe(false);
    expect(submitButton(element, "forgot").disabled).toBe(false);
  });
});
