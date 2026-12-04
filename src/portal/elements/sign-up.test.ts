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
import { writeSession } from "../client/cookies";
import SignUpForm from "../components/SignUpForm.astro";
import { defaultLabels as L } from "../labels";
import "./sign-up";

const NOW = new Date("2030-01-01T00:00:00.000Z");
const ORIGIN = "https://shop.example.com";
const SCRIPT_URL = "https://js.hcaptcha.com/1/api.js?render=explicit";
const PASSWORD = "s3cret-pass-word";

type Settings = Record<string, unknown>;
type Hcaptcha = {
  render: ReturnType<typeof vi.fn<(c: HTMLElement, p: unknown) => string>>;
  execute: ReturnType<
    typeof vi.fn<(id: string, o: unknown) => Promise<{ response: string }>>
  >;
  reset: ReturnType<typeof vi.fn<(id?: string) => void>>;
};

let container: AstroContainer;
let baseCount = 0;
let base: string;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
let assign: ReturnType<typeof vi.fn<(url: string | URL) => void>>;
let hcaptcha: Hcaptcha;
/** What the fake API answers to GET /customer_portal_settings. */
let settings: Settings;
/** What the fake API answers to POST /sign_up. */
let signUpResponse: () => Response | Promise<Response>;
/** What the fake API answers to POST /authenticate. */
let authenticateResponse: () => Response | Promise<Response>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function settingsWith(overrides: Settings = {}): Settings {
  return {
    allowed_origins: [],
    session_lifespan_in_minutes: 60,
    sign_up: {
      enabled: true,
      verification: { type: "hcaptcha", site_key: "test-site-key" },
    },
    subscriptions: {
      allow_frequency_modification: [],
      allow_next_date_modification: false,
    },
    ...overrides,
  };
}

function terms(overrides: Record<string, unknown> = {}) {
  return {
    tos_checkbox_settings: {
      usage: "required",
      url: "https://shop.example.com/terms",
      initial_state: "unchecked",
      is_hidden: false,
      ...overrides,
    },
  };
}

function path(url: unknown) {
  return new URL(String(url)).pathname.replace("/s/customer", "");
}

/** Requests by method and path below the Customer API base. */
function requests() {
  return fetchMock.mock.calls.map(([url, init]) => ({
    method: init?.method ?? "GET",
    path: path(url),
    body: init?.body ? JSON.parse(String(init.body)) : undefined,
  }));
}

function signUps() {
  return requests().filter((request) => request.path === "/sign_up");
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

function setUrl(url: string) {
  (window as unknown as HappyWindow).happyDOM.setURL(`${ORIGIN}${url}`);
}

/** The component's server-rendered markup, without its script. */
async function rendered(props: Record<string, unknown> = {}) {
  const html = await container.renderToString(SignUpForm, {
    props: { store: "shop.example.com", ...props },
  });
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const script of template.content.querySelectorAll("script")) {
    script.remove();
  }
  const element = template.content.querySelector("foxy-astro-sign-up");
  if (!element) throw new Error("No foxy-astro-sign-up in the markup.");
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

function form(element: Element) {
  return element.querySelector<HTMLFormElement>('[data-foxy-form="signup"]')!;
}

function submit(element: Element) {
  form(element).dispatchEvent(
    new Event("submit", { bubbles: true, cancelable: true }),
  );
}

function button(element: Element) {
  return form(element).querySelector("button")!;
}

function live(element: Element) {
  return element.querySelector("[data-foxy-live]")!.textContent;
}

/** Waits until the first render has decided what to show. */
async function revealed(element: Element) {
  await vi.waitFor(() =>
    expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
  );
}

/** Waits until the form is on show. */
async function shown(element: HTMLElement) {
  await revealed(element);
  expect(element.hidden).toBe(false);
}

function fill(element: Element, values: Record<string, string> = {}) {
  const all = {
    first: "Ada",
    last: "Lovelace",
    email: "ada@example.com",
    password: PASSWORD,
    confirm: values.password ?? PASSWORD,
    ...values,
  };
  $(element, "signup-first-name").value = all.first;
  $(element, "signup-last-name").value = all.last;
  $(element, "signup-email").value = all.email;
  $(element, "signup-password").value = all.password;
  $(element, "signup-confirm").value = all.confirm;
}

let stopEvents = new AbortController();

/** The details of the events named `name` from now on. */
function captureEvents(name: string) {
  const seen: unknown[] = [];
  document.addEventListener(
    name,
    (event) => seen.push((event as CustomEvent).detail),
    { signal: stopEvents.signal },
  );
  return seen;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

beforeAll(async () => {
  container = await AstroContainer.create();
});

beforeEach(() => {
  stopEvents = new AbortController();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  setUrl("/sign-up");
  base = `https://signup-${++baseCount}.example.com/s/customer`;
  settings = settingsWith();
  signUpResponse = () => json({});
  authenticateResponse = () =>
    json({ session_token: "token", jwt: "jwt", expires_in: 3600 });
  fetchMock = vi.fn<typeof fetch>(async (url) => {
    switch (path(url)) {
      case "/customer_portal_settings":
        return json(settings);
      case "/sign_up":
        return signUpResponse();
      case "/authenticate":
        return authenticateResponse();
      default:
        return json({}, 404);
    }
  });
  getClient({ base, fetch: fetchMock });
  assign = vi.fn<(url: string | URL) => void>();
  vi.spyOn(window.location, "assign").mockImplementation(assign);
  hcaptcha = {
    render: vi.fn(() => "widget-1"),
    execute: vi.fn(async () => ({ response: "tok" })),
    reset: vi.fn(),
  };
  vi.stubGlobal("hcaptcha", hcaptcha);
});

afterEach(() => {
  stopEvents.abort();
  document.body.replaceChildren();
  wipeCookies();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("SignUpForm markup", () => {
  it("renders hidden and cloaked, with the redirect and base", async () => {
    const element = await rendered({ redirect: "/account" });
    expect(element.hasAttribute("hidden")).toBe(true);
    expect(element.hasAttribute("data-foxy-cloak")).toBe(true);
    expect(element.getAttribute("redirect")).toBe("/account");
    expect(element.getAttribute("base")).toBe(
      "https://shop.example.com/s/customer",
    );
    expect(element.hasAttribute("allow-external-redirect")).toBe(false);
  });

  it("gives each input its autocomplete, type, required and maxlength", async () => {
    const element = await rendered();
    const expected: Array<[string, string, string, string | null, boolean]> = [
      ["signup-first-name", "text", "given-name", "50", false],
      ["signup-last-name", "text", "family-name", "50", false],
      ["signup-email", "email", "email", "100", true],
      ["signup-password", "password", "new-password", "50", true],
      ["signup-confirm", "password", "new-password", "50", true],
    ];
    for (const [name, type, autocomplete, maxlength, required] of expected) {
      const input = $(element, name);
      expect(input.getAttribute("type")).toBe(type);
      expect(input.getAttribute("autocomplete")).toBe(autocomplete);
      expect(input.getAttribute("maxlength")).toBe(maxlength);
      expect(input.hasAttribute("required")).toBe(required);
    }
    expect(form(element).getAttribute("method")).toBe("post");
  });

  it("wires every label to an input, with ids unique across two forms", async () => {
    const ids = new Set<string>();
    for (const element of [await rendered(), await rendered()]) {
      const labels = element.querySelectorAll("label");
      expect(labels.length).toBe(6);
      for (const label of labels) {
        expect(element.querySelector(`#${label.htmlFor}`)?.tagName).toBe(
          "INPUT",
        );
      }
      for (const node of element.querySelectorAll("[id]")) {
        expect(ids.has(node.id)).toBe(false);
        ids.add(node.id);
      }
    }
  });

  it("uses label overrides", async () => {
    const element = await rendered({ labels: { signUp: "Join" } });
    expect(button(element).textContent?.trim()).toBe("Join");
    expect(JSON.parse(element.getAttribute("labels")!)).toEqual({
      signUp: "Join",
    });
  });
});

describe("foxy-astro-sign-up: availability", () => {
  it("stays hidden, loads no captcha and sends nothing when settings have no sign_up", async () => {
    const append = vi.spyOn(document.head, "append");
    settings = settingsWith({ sign_up: undefined });
    const element = await mount();
    await revealed(element);
    expect(element.hidden).toBe(true);
    submit(element);
    await tick();
    expect(signUps()).toEqual([]);
    expect(hcaptcha.render).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it.each([[false], ["true"], [1], [null]])(
    "stays hidden and never signs up when enabled is %j",
    async (enabled) => {
      settings = settingsWith({
        sign_up: {
          enabled,
          verification: { type: "hcaptcha", site_key: "test-site-key" },
        },
      });
      const element = await mount();
      await revealed(element);
      expect(element.hidden).toBe(true);
      fill(element);
      submit(element);
      await tick();
      expect(signUps()).toEqual([]);
      expect(hcaptcha.execute).not.toHaveBeenCalled();
      expect(assign).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["an unsupported verification type", { type: "other", site_key: "k" }],
    ["no site key", { type: "hcaptcha", site_key: "" }],
    ["no verification", undefined],
  ])("stays hidden with %s", async (_name, verification) => {
    settings = settingsWith({ sign_up: { enabled: true, verification } });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const element = await mount();
    await revealed(element);
    expect(element.hidden).toBe(true);
    expect(hcaptcha.render).not.toHaveBeenCalled();
  });

  it("does not offer the form, and says so, when settings cannot be loaded", async () => {
    const append = vi.spyOn(document.head, "append");
    fetchMock.mockImplementation(
      async () => new Response("Internal Server Error", { status: 500 }),
    );
    const element = await mount();
    await revealed(element);
    expect(element.hidden).toBe(false);
    expect($(element, "content").hidden).toBe(true);
    expect(live(element)).toBe(L.serverError);
    submit(element);
    await tick();
    expect(signUps()).toEqual([]);
    expect(append).not.toHaveBeenCalled();
  });

  it("announces networkError when the settings cannot be reached", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    const element = await mount();
    await revealed(element);
    expect($(element, "content").hidden).toBe(true);
    expect(live(element)).toBe(L.networkError);
  });

  it("shows the form and renders an invisible captcha when sign-up is enabled", async () => {
    const element = await mount();
    await shown(element);
    expect($(element, "content").hidden).toBe(false);
    await vi.waitFor(() => expect(hcaptcha.render).toHaveBeenCalledTimes(1));
    expect(hcaptcha.render).toHaveBeenCalledWith($(element, "signup-captcha"), {
      sitekey: "test-site-key",
      size: "invisible",
    });
    expect(hcaptcha.execute).not.toHaveBeenCalled();
    expect(requests().map((request) => request.path)).toEqual([
      "/customer_portal_settings",
    ]);
  });

  it("renders nothing when the customer is already signed in", async () => {
    signedInSession();
    const element = await mount();
    await revealed(element);
    expect(element.hidden).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("foxy-astro-sign-up: signing up", () => {
  it("sends the captcha token with the details, then goes to the redirect prop", async () => {
    const element = await mount({ redirect: "/account" });
    await shown(element);
    fill(element);
    submit(element);

    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
    );
    expect(assign).toHaveBeenCalledTimes(1);
    expect(hcaptcha.execute).toHaveBeenCalledWith("widget-1", { async: true });
    expect(requests()).toEqual([
      { method: "GET", path: "/customer_portal_settings", body: undefined },
      {
        method: "POST",
        path: "/sign_up",
        body: {
          email: "ada@example.com",
          password: PASSWORD,
          first_name: "Ada",
          last_name: "Lovelace",
          verification: { type: "hcaptcha", token: "tok" },
        },
      },
      {
        method: "POST",
        path: "/authenticate",
        body: { email: "ada@example.com", password: PASSWORD },
      },
    ]);
    expect($(element, "signup-password").value).toBe("");
    expect($(element, "signup-confirm").value).toBe("");
    expect(hcaptcha.reset).toHaveBeenCalledWith("widget-1");
  });

  it("sends neither name when they are left empty", async () => {
    const element = await mount({ redirect: "/account" });
    await shown(element);
    fill(element, { first: "  ", last: "" });
    submit(element);
    await vi.waitFor(() => expect(signUps().length).toBe(1));
    expect(signUps()[0].body).toEqual({
      email: "ada@example.com",
      password: PASSWORD,
      verification: { type: "hcaptcha", token: "tok" },
    });
  });

  it("emits foxy:signup once, and no event carries the password or the token", async () => {
    const seen: Array<[string, unknown]> = [];
    const stop = new AbortController();
    for (const name of ["foxy:signup", "foxy:signin", "foxy:error"]) {
      document.addEventListener(
        name,
        (event) => seen.push([name, (event as CustomEvent).detail]),
        { signal: stop.signal },
      );
    }
    const element = await mount({ redirect: "/account" });
    await shown(element);
    fill(element);
    submit(element);
    await vi.waitFor(() => expect(assign).toHaveBeenCalled());
    stop.abort();

    expect(seen.filter(([name]) => name === "foxy:signup").length).toBe(1);
    const text = JSON.stringify(seen);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain("tok");
    expect(document.body.outerHTML).not.toContain(PASSWORD);
    expect(document.cookie).not.toContain(PASSWORD);
  });

  it("prefers a same-site ?redirect= path over the prop", async () => {
    setUrl("/sign-up?redirect=/orders");
    const element = await mount({ redirect: "/account" });
    await shown(element);
    fill(element);
    submit(element);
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
    setUrl(`/sign-up?redirect=${encodeURIComponent(value)}`);
    const element = await mount({ redirect: "/account" });
    await shown(element);
    fill(element);
    submit(element);
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
    );
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("refuses a redirect prop on another site by default and shows the confirmation", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const element = await mount({ redirect: "https://evil.test/welcome" });
    await shown(element);
    fill(element);
    submit(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.accountCreated));
    expect(assign).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it("goes to a redirect prop on another site with allowExternalRedirect", async () => {
    const element = await mount({
      redirect: "https://www.example.com/welcome",
      allowExternalRedirect: true,
    });
    expect(element.hasAttribute("allow-external-redirect")).toBe(true);
    await shown(element);
    fill(element);
    submit(element);
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith("https://www.example.com/welcome"),
    );
  });

  it.each([["//evil.test"], ["/\\evil.test"], ["/\u0009/evil.test"]])(
    "refuses the redirect prop %s, even with allowExternalRedirect",
    async (redirect) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const element = await mount({ redirect, allowExternalRedirect: true });
      await shown(element);
      fill(element);
      submit(element);
      await vi.waitFor(() => expect(live(element)).toBe(L.accountCreated));
      expect(assign).not.toHaveBeenCalled();
    },
  );

  it("never follows ?redirect= to another site, even with allowExternalRedirect", async () => {
    setUrl(`/sign-up?redirect=${encodeURIComponent("https://evil.test/x")}`);
    const element = await mount({
      redirect: "/account",
      allowExternalRedirect: true,
    });
    await shown(element);
    fill(element);
    submit(element);
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`${ORIGIN}/account`),
    );
  });

  it("without a redirect target, replaces the form with a confirmation", async () => {
    const element = await mount();
    await shown(element);
    fill(element);
    submit(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.accountCreated));
    await tick();
    expect(assign).not.toHaveBeenCalled();
    expect(element.hidden).toBe(false);
    expect(form(element).hidden).toBe(true);
    expect($(element, "signup-done").hidden).toBe(false);
  });

  it("sends one request when submitted twice while pending, and disables the button", async () => {
    let finish!: () => void;
    signUpResponse = () =>
      new Promise<Response>((resolve) => {
        finish = () => resolve(json({}));
      });
    const element = await mount({ redirect: "/account" });
    await shown(element);
    fill(element);
    submit(element);
    await vi.waitFor(() => expect(signUps().length).toBe(1));
    fill(element);
    submit(element);
    expect(button(element).disabled).toBe(true);

    finish();
    await vi.waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(signUps().length).toBe(1);
    expect(hcaptcha.execute).toHaveBeenCalledTimes(1);
  });

  it("does nothing after the request when it was removed meanwhile", async () => {
    let finish!: () => void;
    signUpResponse = () =>
      new Promise<Response>((resolve) => {
        finish = () => resolve(json({}));
      });
    const element = await mount({ redirect: "/account" });
    await shown(element);
    fill(element);
    submit(element);
    await vi.waitFor(() => expect(signUps().length).toBe(1));
    element.remove();
    finish();
    await tick();
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("foxy-astro-sign-up: terms", () => {
  it("has no terms block when the settings have none", async () => {
    const element = await mount({ redirect: "/account" });
    await shown(element);
    expect($(element, "terms").hidden).toBe(true);
    fill(element);
    submit(element);
    await vi.waitFor(() => expect(signUps().length).toBe(1));
  });

  it.each([
    ["usage is none", terms({ usage: "none" })],
    ["it is hidden", terms({ is_hidden: true })],
  ])("skips the terms block when %s", async (_name, extra) => {
    settings = settingsWith(extra);
    const element = await mount({ redirect: "/account" });
    await shown(element);
    expect($(element, "terms").hidden).toBe(true);
    fill(element);
    submit(element);
    await vi.waitFor(() => expect(signUps().length).toBe(1));
  });

  it("shows a link to the terms, and the checkbox in its initial state", async () => {
    settings = settingsWith(terms({ initial_state: "checked" }));
    const element = await mount();
    await shown(element);
    expect($(element, "terms").hidden).toBe(false);
    expect($(element, "signup-terms").checked).toBe(true);
    expect($(element, "signup-terms-link").getAttribute("href")).toBe(
      "https://shop.example.com/terms",
    );
  });

  it("starts unchecked for initial_state unchecked", async () => {
    settings = settingsWith(terms());
    const element = await mount();
    await shown(element);
    expect($(element, "signup-terms").checked).toBe(false);
  });

  it("drops a link that is not a web address", async () => {
    settings = settingsWith(terms({ url: "javascript:alert(1)" }));
    const element = await mount();
    await shown(element);
    expect(element.querySelector('[data-foxy="signup-terms-link"]')).toBeNull();
  });

  it("sends nothing while required terms are unchecked", async () => {
    settings = settingsWith(terms());
    const element = await mount({ redirect: "/account" });
    await shown(element);
    fill(element);
    submit(element);
    await tick();
    expect($(element, "signup-terms-error").textContent).toBe(L.termsRequired);
    expect($(element, "signup-terms").getAttribute("aria-invalid")).toBe(
      "true",
    );
    expect(signUps()).toEqual([]);
    expect(hcaptcha.execute).not.toHaveBeenCalled();
    expect(button(element).disabled).toBe(false);
  });

  it("sends once the required terms are checked", async () => {
    settings = settingsWith(terms());
    const element = await mount({ redirect: "/account" });
    await shown(element);
    fill(element);
    $(element, "signup-terms").checked = true;
    submit(element);
    await vi.waitFor(() => expect(signUps().length).toBe(1));
  });

  it("does not require optional terms", async () => {
    settings = settingsWith(terms({ usage: "optional" }));
    const element = await mount({ redirect: "/account" });
    await shown(element);
    expect($(element, "terms").hidden).toBe(false);
    fill(element);
    submit(element);
    await vi.waitFor(() => expect(signUps().length).toBe(1));
  });
});

describe("foxy-astro-sign-up: validation", () => {
  it("shows required-field errors inline and sends nothing", async () => {
    const element = await mount();
    await shown(element);
    submit(element);
    await tick();
    expect($(element, "signup-email-error").textContent).toBe(L.emailRequired);
    expect($(element, "signup-email-error").hidden).toBe(false);
    expect($(element, "signup-email").getAttribute("aria-invalid")).toBe(
      "true",
    );
    expect($(element, "signup-password-error").textContent).toBe(
      L.passwordRequired,
    );
    expect(live(element)).toBe(L.emailRequired);
    expect(signUps()).toEqual([]);
    expect(hcaptcha.execute).not.toHaveBeenCalled();
  });

  it("refuses an invalid email, an over-long name and an over-long password", async () => {
    const element = await mount();
    await shown(element);
    fill(element, {
      first: "x".repeat(51),
      email: "not-an-email",
      password: "p".repeat(51),
    });
    submit(element);
    await tick();
    expect($(element, "signup-first-name-error").textContent).toBe(
      L.nameTooLong,
    );
    expect($(element, "signup-email-error").textContent).toBe(L.emailInvalid);
    expect($(element, "signup-password-error").textContent).toBe(
      L.passwordTooLong,
    );
    expect(signUps()).toEqual([]);
  });

  it("refuses a mismatched confirmation and clears both passwords", async () => {
    const element = await mount();
    await shown(element);
    fill(element, { password: PASSWORD, confirm: "something-else" });
    submit(element);
    await tick();
    expect($(element, "signup-confirm-error").textContent).toBe(
      L.passwordMismatch,
    );
    expect($(element, "signup-password").value).toBe("");
    expect($(element, "signup-confirm").value).toBe("");
    expect(signUps()).toEqual([]);
  });
});

describe("foxy-astro-sign-up: errors", () => {
  async function failWith(response: () => Response | Promise<Response>) {
    signUpResponse = response;
    const element = await mount({ redirect: "/account" });
    await shown(element);
    fill(element);
    submit(element);
    return element;
  }

  it("announces emailInUse on 403, next to the email, and re-enables the button", async () => {
    const element = await failWith(() => json({}, 403));
    await vi.waitFor(() => expect(live(element)).toBe(L.emailInUse));
    expect($(element, "signup-email-error").textContent).toBe(L.emailInUse);
    expect(button(element).disabled).toBe(false);
    expect($(element, "signup-email").value).toBe("ada@example.com");
    expect($(element, "signup-password").value).toBe("");
    expect(assign).not.toHaveBeenCalled();
    expect(hcaptcha.reset).toHaveBeenCalledWith("widget-1");
  });

  it("announces one label on 400 that covers a refused email and a failed check, next to the email", async () => {
    const element = await failWith(() => json({}, 400));
    await vi.waitFor(() => expect(live(element)).toBe(L.captchaFailed));
    expect(L.captchaFailed).toMatch(/email/i);
    expect(L.captchaFailed).toMatch(/security check/i);
    expect($(element, "signup-email-error").textContent).toBe(L.captchaFailed);
    expect($(element, "signup-email-error").hidden).toBe(false);
    expect($(element, "signup-email").getAttribute("aria-invalid")).toBe(
      "true",
    );
    expect(document.activeElement).toBe($(element, "signup-email"));
    expect(hcaptcha.reset).toHaveBeenCalledWith("widget-1");
    expect(button(element).disabled).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it("announces signUpUnavailable on 401", async () => {
    const element = await failWith(() => json({}, 401));
    await vi.waitFor(() => expect(live(element)).toBe(L.signUpUnavailable));
  });

  it("announces tooManyAttempts on 429", async () => {
    const element = await failWith(() => json({}, 429));
    await vi.waitFor(() => expect(live(element)).toBe(L.tooManyAttempts));
  });

  it("announces serverError, which asks to wait after several tries, on 500", async () => {
    const element = await failWith(
      () => new Response("Internal Server Error", { status: 500 }),
    );
    await vi.waitFor(() => expect(live(element)).toBe(L.serverError));
    expect(L.serverError).toMatch(/wait/i);
  });

  it("announces cookiesBlocked when the browser does not keep the session after sign-up", async () => {
    vi.spyOn(document, "cookie", "set").mockImplementation(() => {});
    const signups = captureEvents("foxy:signup");
    const element = await mount({ redirect: "/account" });
    await shown(element);
    fill(element);
    submit(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.cookiesBlocked));
    expect(assign).not.toHaveBeenCalled();
    // The account exists: the form is no longer offered, and the event fired.
    expect(form(element).hidden).toBe(true);
    expect(signups.length).toBe(1);
  });

  it("uses an overridden label", async () => {
    signUpResponse = () => json({}, 403);
    const element = await mount({
      redirect: "/account",
      labels: { emailInUse: "Taken." },
    });
    await shown(element);
    fill(element);
    submit(element);
    await vi.waitFor(() => expect(live(element)).toBe("Taken."));
  });

  it("announces captchaFailed, and sends nothing, when the check is dismissed", async () => {
    hcaptcha.execute.mockRejectedValue("challenge-closed");
    const element = await mount({ redirect: "/account" });
    await shown(element);
    fill(element);
    submit(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.captchaFailed));
    expect(signUps()).toEqual([]);
    expect(button(element).disabled).toBe(false);
    expect(hcaptcha.reset).toHaveBeenCalledWith("widget-1");
  });

  it("announces captchaFailed when the check returns no token", async () => {
    hcaptcha.execute.mockResolvedValue({ response: "" });
    const element = await mount({ redirect: "/account" });
    await shown(element);
    fill(element);
    submit(element);
    await vi.waitFor(() => expect(live(element)).toBe(L.captchaFailed));
    expect(signUps()).toEqual([]);
  });
});

describe("foxy-astro-sign-up: captcha script", () => {
  /** Scripts the element tries to add; none reaches the network. */
  function captureScripts() {
    const added: HTMLScriptElement[] = [];
    vi.spyOn(document.head, "append").mockImplementation(((
      ...nodes: Array<Node | string>
    ) => {
      for (const node of nodes) {
        if (node instanceof HTMLScriptElement) added.push(node);
      }
    }) as typeof document.head.append);
    return added;
  }

  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("adds the official script once for two elements, then uses the loaded API", async () => {
    const added = captureScripts();
    const first = await mount({ redirect: "/account" });
    const second = await mount({ redirect: "/account" });
    await shown(first);
    await vi.waitFor(() => expect(added.length).toBe(1));
    await tick();
    expect(added.length).toBe(1);
    expect(added[0].getAttribute("src")).toBe(SCRIPT_URL);
    expect(new URL(added[0].src).origin).toBe("https://js.hcaptcha.com");
    expect(added[0].async).toBe(true);

    vi.stubGlobal("hcaptcha", hcaptcha);
    added[0].dispatchEvent(new Event("load"));
    await revealed(first);
    await revealed(second);
    await vi.waitFor(() => expect(hcaptcha.render).toHaveBeenCalledTimes(2));
    expect(added.length).toBe(1);
  });

  it("adds no script when the API is already on the page", async () => {
    vi.stubGlobal("hcaptcha", hcaptcha);
    const added = captureScripts();
    const element = await mount();
    await shown(element);
    await vi.waitFor(() => expect(hcaptcha.render).toHaveBeenCalled());
    expect(added).toEqual([]);
  });

  it("says so, sends nothing and tries again on the next submit when the script fails", async () => {
    const added = captureScripts();
    const element = await mount({ redirect: "/account" });
    await vi.waitFor(() => expect(added.length).toBe(1));
    added[0].dispatchEvent(new Event("error"));
    await shown(element);

    fill(element);
    submit(element);
    await vi.waitFor(() => expect(added.length).toBe(2));
    added[1].dispatchEvent(new Event("error"));
    await vi.waitFor(() => expect(live(element)).toBe(L.captchaLoadFailed));
    expect(signUps()).toEqual([]);
    expect(button(element).disabled).toBe(false);

    // The retry works once the script loads.
    fill(element);
    submit(element);
    await vi.waitFor(() => expect(added.length).toBe(3));
    vi.stubGlobal("hcaptcha", hcaptcha);
    added[2].dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(signUps().length).toBe(1));
  });
});

describe("foxy-astro-sign-up: account created but sign-in failed", () => {
  it.each([
    ["401", () => json({}, 401)],
    ["500", () => new Response("Internal Server Error", { status: 500 })],
    [
      "a network failure",
      () => {
        throw new TypeError("Failed to fetch");
      },
    ],
  ])(
    "after %s on the sign-in, says the account exists and offers no second sign-up",
    async (_name, failure) => {
      authenticateResponse = failure;
      const signups = captureEvents("foxy:signup");
      const element = await mount({ redirect: "/account" });
      await shown(element);
      fill(element);
      submit(element);

      await vi.waitFor(() =>
        expect(live(element)).toBe(L.accountCreatedSignIn),
      );
      expect(L.accountCreatedSignIn).toMatch(/sign in/i);
      expect(signups.length).toBe(1);
      expect(element.hidden).toBe(false);
      expect(form(element).hidden).toBe(true);
      expect(assign).not.toHaveBeenCalled();
      expect(button(element).disabled).toBe(false);

      // Neither a second submit nor a later render offers the form again.
      fill(element);
      submit(element);
      document.dispatchEvent(new CustomEvent("foxy:signout"));
      await tick();
      expect(signUps().length).toBe(1);
      expect(form(element).hidden).toBe(true);
      expect(live(element)).toBe(L.accountCreatedSignIn);
    },
  );
});

describe("foxy-astro-sign-up: disconnect", () => {
  it("shows nothing when the settings arrive after the element was removed", async () => {
    let answer!: () => void;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          answer = () => resolve(json(settings));
        }),
    );
    const element = await mount({ redirect: "/account" });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    element.remove();
    answer();
    await tick();
    expect(element.hidden).toBe(true);
    expect(hcaptcha.render).not.toHaveBeenCalled();
    expect(signUps()).toEqual([]);
  });

  it("removes the widget on disconnect and renders one live widget on reconnect, with one script", async () => {
    vi.unstubAllGlobals();
    const added: HTMLScriptElement[] = [];
    vi.spyOn(document.head, "append").mockImplementation(((
      ...nodes: Array<Node | string>
    ) => {
      for (const node of nodes) {
        if (node instanceof HTMLScriptElement) added.push(node);
      }
    }) as typeof document.head.append);
    const api = {
      ...hcaptcha,
      remove: vi.fn<(id?: string) => void>(),
    };
    api.render.mockReturnValueOnce("widget-1").mockReturnValueOnce("widget-2");

    const element = await mount({ redirect: "/account" });
    await vi.waitFor(() => expect(added.length).toBe(1));
    vi.stubGlobal("hcaptcha", api);
    added[0].dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(api.render).toHaveBeenCalledTimes(1));

    element.remove();
    await vi.waitFor(() => expect(api.remove).toHaveBeenCalledWith("widget-1"));
    document.body.append(element);
    await vi.waitFor(() => expect(api.render).toHaveBeenCalledTimes(2));
    expect(api.remove).toHaveBeenCalledTimes(1);
    expect(added.length).toBe(1);

    fill(element);
    submit(element);
    await vi.waitFor(() => expect(signUps().length).toBe(1));
    expect(api.execute).toHaveBeenCalledWith("widget-2", { async: true });
  });
});

describe("foxy-astro-sign-up: captcha script that never answers", () => {
  it("gives up after 15 seconds, frees the form and tries a new script on the next submit", async () => {
    vi.unstubAllGlobals();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(NOW);
    const added: HTMLScriptElement[] = [];
    vi.spyOn(document.head, "append").mockImplementation(((
      ...nodes: Array<Node | string>
    ) => {
      for (const node of nodes) {
        if (node instanceof HTMLScriptElement) added.push(node);
      }
    }) as typeof document.head.append);

    const element = await mount({ redirect: "/account" });
    await vi.waitFor(() => expect(added.length).toBe(1));
    fill(element);
    submit(element);
    await vi.waitFor(() => expect(button(element).disabled).toBe(true));

    await vi.advanceTimersByTimeAsync(14_000);
    expect(button(element).disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(1_100);
    await vi.waitFor(() => expect(live(element)).toBe(L.captchaLoadFailed));
    expect(button(element).disabled).toBe(false);
    expect(signUps()).toEqual([]);

    // A later submit starts a new load instead of waiting on the dead one.
    fill(element);
    submit(element);
    await vi.waitFor(() => expect(added.length).toBe(2));
    vi.stubGlobal("hcaptcha", hcaptcha);
    added[1].dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(signUps().length).toBe(1));
  });
});
