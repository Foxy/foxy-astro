// @vitest-environment happy-dom-ssr
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { CardEmbed, CardEmbedOptions } from "../client/card-embed";
import { CardEmbedError } from "../client/card-embed";
import { getClient } from "../client/client";
import { writeSession } from "../client/cookies";
import PaymentMethod from "../components/PaymentMethod.astro";
import { defaultLabels as L } from "../labels";
import { FoxyPaymentMethod } from "./payment-method";

/** The card form is faked: the real one is covered by its own tests. */
interface FakeEmbed extends CardEmbed {
  container: HTMLElement;
  options: CardEmbedOptions;
  becomeReady(): void;
  /** The iframe's page loads again: the form is connecting once more. */
  reconnect(): void;
  failToGetReady(kind: "timeout" | "closed"): void;
  tokenize: ReturnType<typeof vi.fn<() => Promise<string>>>;
  clear: ReturnType<typeof vi.fn<() => void>>;
  destroy: ReturnType<typeof vi.fn<() => void>>;
}

const mocks = vi.hoisted(() => ({
  mount: undefined as unknown as (
    container: HTMLElement,
    options: unknown,
  ) => unknown,
}));

vi.mock("../client/card-embed", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../client/card-embed")>();
  return {
    ...actual,
    mountCardEmbed: (container: HTMLElement, options: unknown) =>
      mocks.mount(container, options),
  };
});

const NOW = new Date("2030-01-01T12:00:00.000Z");

let container: AstroContainer;
let baseCount = 0;
let base: string;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
let embeds: FakeEmbed[];
/** What the fake API holds as the default payment method. */
let method: Record<string, unknown>;
let patches: Array<{ path: string; body: Record<string, unknown> }>;
let respond: (url: URL, init?: RequestInit) => Response | Promise<Response>;

const SAVED = {
  save_cc: true,
  cc_type: "Visa",
  cc_number_masked: "XXXXXXXXXXXX4242",
  cc_exp_month: "08",
  cc_exp_year: "2030",
};
const REPLACED = {
  save_cc: true,
  cc_type: "Mastercard",
  cc_number_masked: "XXXXXXXXXXXX5454",
  cc_exp_month: "11",
  cc_exp_year: "2031",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const idOf = (url: URL) => url.pathname.replace("/s/customer", "");

function signedInSession(token = "t") {
  writeSession(
    {
      sessionToken: token,
      jwt: "j",
      start: NOW.toISOString(),
      expiresIn: 3600,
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
    }
  }
  vi.advanceTimersByTime(5);
}

async function rendered(props: Record<string, unknown> = {}) {
  const html = await container.renderToString(PaymentMethod, {
    props: { store: "shop.example.com", ...props },
  });
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const script of template.content.querySelectorAll("script")) {
    script.remove();
  }
  const element = template.content.querySelector("foxy-astro-payment-method");
  if (!element) throw new Error("No foxy-astro-payment-method in the markup.");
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

const $ = <T extends HTMLElement = HTMLElement>(
  element: Element,
  name: string,
) => element.querySelector<T>(`[data-foxy="${name}"]`)!;

const live = (element: Element) =>
  element.querySelector("[data-foxy-live]")!.textContent;

const form = (element: Element, name: string) =>
  element.querySelector<HTMLFormElement>(`[data-foxy-form="${name}"]`)!;

async function revealed(element: Element) {
  await vi.waitFor(() =>
    expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
  );
}

const EMBED = { embedUrl: "https://embed.foxy.io/v1.html?demo=1" };

async function mountSignedIn(props: Record<string, unknown> = {}) {
  signedInSession();
  const element = await mount(props);
  await revealed(element);
  return element;
}

function submit(target: HTMLFormElement) {
  target.dispatchEvent(
    new Event("submit", { bubbles: true, cancelable: true }),
  );
}

/** Clicks "Update card" and waits for the card form to be mounted. */
async function openCardForm(element: Element) {
  $(element, "update").click();
  await vi.waitFor(() => expect(embeds.length).toBeGreaterThan(0));
  return embeds.at(-1)!;
}

/** Opens the card form and lets it report ready. */
async function openReady(element: Element) {
  const embed = await openCardForm(element);
  embed.becomeReady();
  await vi.waitFor(() =>
    expect($<HTMLButtonElement>(element, "save").disabled).toBe(false),
  );
  return embed;
}

/** Paths of the requests made so far, with their methods. */
function requests() {
  return fetchMock.mock.calls.map(([url, init]) => ({
    method: init?.method ?? "GET",
    path: idOf(new URL(String(url))),
  }));
}

const gets = () =>
  requests().filter(
    (r) => r.method === "GET" && r.path === "/default_payment_method",
  );

beforeAll(async () => {
  container = await AstroContainer.create();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  base = `https://pay-${++baseCount}.example.com/s/customer`;
  method = { ...SAVED };
  patches = [];
  embeds = [];
  mocks.mount = (host, options) => {
    // A stand-in: the test DOM would try to load a real iframe's page.
    const iframe = document.createElement(
      "div",
    ) as unknown as HTMLIFrameElement;
    iframe.className = "fake-frame";
    host.append(iframe);
    let resolveReady!: () => void;
    let rejectReady!: (error: Error) => void;
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    ready.catch(() => {});
    const fake: FakeEmbed = {
      iframe,
      ready,
      container: host,
      options: options as CardEmbedOptions,
      becomeReady: () => {
        resolveReady();
        fake.onState?.("ready");
      },
      reconnect: () => fake.onState?.("connecting"),
      failToGetReady: (kind) => {
        rejectReady(new CardEmbedError(kind));
        fake.onState?.("failed");
      },
      tokenize: vi.fn(async () => "tok_test"),
      clear: vi.fn(),
      destroy: vi.fn(() => iframe.remove()),
    };
    embeds.push(fake);
    return fake;
  };
  respond = (url, init) => {
    const path = idOf(url);
    if (path === "/default_payment_method" && init?.method === "PATCH") {
      const body = JSON.parse(String(init.body));
      patches.push({ path, body });
      method = body.save_cc === false ? { save_cc: false } : { ...REPLACED };
      return json(method);
    }
    if (path === "/default_payment_method") return json(method);
    return json({}, 404);
  };
  fetchMock = vi.fn<typeof fetch>(async (url, init) =>
    respond(new URL(String(url)), init),
  );
  getClient({ base, fetch: fetchMock });
});

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute("lang");
  wipeCookies();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("PaymentMethod markup", () => {
  it("renders cloaked and hidden, with the tag, base and no card form", async () => {
    const element = await rendered();
    expect(element.tagName.toLowerCase()).toBe("foxy-astro-payment-method");
    expect(element.hasAttribute("data-foxy-cloak")).toBe(true);
    expect(element.hasAttribute("hidden")).toBe(true);
    expect(element.getAttribute("base")).toBe(
      "https://shop.example.com/s/customer",
    );
    expect(element.querySelector(".fake-frame")).toBeNull();
    expect(element.querySelector("h2")!.textContent).toBe(L.paymentMethodTitle);
    expect($(element, "empty").textContent?.trim()).toBe(L.noCard);
    expect($(element, "update").textContent?.trim()).toBe(L.updateCard);
    expect($(element, "save").textContent?.trim()).toBe(L.saveCard);
    expect($(element, "remove").textContent?.trim()).toBe(L.removeCard);
  });

  it("passes the template set and the address on as attributes", async () => {
    const element = await rendered({
      templateSetId: 12,
      embedUrl: "https://embed.example.com/x.html",
    });
    expect(element.getAttribute("template-set-id")).toBe("12");
    expect(element.getAttribute("embed-url")).toBe(
      "https://embed.example.com/x.html",
    );
    const plain = await rendered();
    expect(plain.hasAttribute("template-set-id")).toBe(false);
    expect(plain.hasAttribute("embed-url")).toBe(false);
  });

  it("takes its labels from the labels prop", async () => {
    const element = await rendered({
      labels: { paymentMethodTitle: "Card", updateCard: "Change" },
    });
    expect(element.querySelector("h2")!.textContent).toBe("Card");
    expect($(element, "update").textContent?.trim()).toBe("Change");
  });
});

describe("foxy-astro-payment-method: showing the card", () => {
  it("shows the card as type, last four and month and year of expiry", async () => {
    const element = await mountSignedIn();
    expect($(element, "card").textContent).toBe(
      "Visa ending 4242, expires 08/30",
    );
    expect($(element, "card").hidden).toBe(false);
    expect($(element, "empty").hidden).toBe(true);
    expect(element.hidden).toBe(false);
    expect(form(element, "remove").hidden).toBe(false);
  });

  it("requests the payment method fresh, with the session", async () => {
    await mountSignedIn();
    expect(gets()).toHaveLength(1);
    const [, init] = fetchMock.mock.calls[0];
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      "Bearer t",
    );
  });

  it("shows the no-card message when no card is saved", async () => {
    method = { save_cc: false, cc_type: "Visa", cc_number_masked: "4242" };
    const element = await mountSignedIn();
    expect($(element, "empty").hidden).toBe(false);
    expect($(element, "card").hidden).toBe(true);
    expect($(element, "card").textContent).toBe("");
    expect(form(element, "remove").hidden).toBe(true);
  });

  it("treats a missing payment method like no card", async () => {
    respond = () => json({}, 404);
    const element = await mountSignedIn();
    expect($(element, "empty").hidden).toBe(false);
    expect(element.hidden).toBe(false);
  });

  it.each([
    [
      "a two-digit year and a one-digit month",
      { cc_exp_month: "3", cc_exp_year: "27" },
      "Visa ending 4242, expires 03/27",
    ],
    [
      "numbers in place of strings",
      { cc_exp_month: 12, cc_exp_year: 2031 },
      "Visa ending 4242, expires 12/31",
    ],
    [
      "no expiry",
      { cc_exp_month: null, cc_exp_year: null },
      "Visa ending 4242",
    ],
    [
      "an impossible month",
      { cc_exp_month: "13", cc_exp_year: "2030" },
      "Visa ending 4242",
    ],
    [
      "a year that is not digits",
      { cc_exp_month: "05", cc_exp_year: "soon" },
      "Visa ending 4242",
    ],
    [
      "no card type",
      { cc_type: null },
      `${L.cardUnknownType} ending 4242, expires 08/30`,
    ],
    ["no masked number", { cc_number_masked: null }, "Visa"],
    [
      "a short masked number",
      { cc_number_masked: "42" },
      "Visa ending 42, expires 08/30",
    ],
  ])("formats %s", async (_name, extra, expected) => {
    method = { ...SAVED, ...extra };
    const element = await mountSignedIn();
    expect($(element, "card").textContent).toBe(expected);
  });

  it("shows API values as text, never as markup", async () => {
    method = {
      ...SAVED,
      cc_type: '<img src=x onerror="alert(1)">Visa',
      cc_number_masked: "<b>1</b>",
    };
    const element = await mountSignedIn();
    expect($(element, "card").querySelector("*")).toBeNull();
    expect(element.querySelector("img")).toBeNull();
    expect($(element, "card").textContent).toContain("<img");
  });

  it("uses the labels for the sentence", async () => {
    const element = await mountSignedIn({
      labels: { cardSummary: "{type} …{last4} ({expiry})" },
    });
    expect($(element, "card").textContent).toBe("Visa …4242 (08/30)");
  });

  it("stays hidden and asks for nothing when signed out", async () => {
    const element = await mount();
    await revealed(element);
    expect(element.hidden).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect($(element, "card").textContent).toBe("");
  });

  it("says so, and keeps the card form closed, when the payment method cannot be loaded", async () => {
    respond = () =>
      json({ _embedded: { "fx:errors": [{ message: "x" }] } }, 500);
    const element = await mountSignedIn(EMBED);
    expect(element.hidden).toBe(false);
    expect(live(element)).toBe(L.paymentLoadFailed);
    expect($(element, "card").hidden).toBe(true);
    expect($(element, "update").hidden).toBe(true);
  });

  it("clears and hides when the session is no longer accepted", async () => {
    respond = () => json({}, 401);
    const element = await mountSignedIn();
    expect(element.hidden).toBe(true);
    expect($(element, "card").textContent).toBe("");
  });

  it("removes the card on sign-out", async () => {
    const element = await mountSignedIn(EMBED);
    await openCardForm(element);
    wipeCookies();
    document.dispatchEvent(new Event("foxy:signout"));
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    expect($(element, "card").textContent).toBe("");
    expect(embeds[0].destroy).toHaveBeenCalled();
    expect(element.querySelector(".fake-frame")).toBeNull();
  });

  it("never shows the previous customer's card while the next one loads", async () => {
    const element = await mountSignedIn();
    expect($(element, "card").textContent).toContain("4242");
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const normal = respond;
    respond = async (url, init) => {
      await gate;
      return normal(url, init);
    };
    method = { ...REPLACED };
    wipeCookies();
    signedInSession("other");
    document.dispatchEvent(new Event("foxy:signin"));
    expect($(element, "card").textContent).toBe("");
    expect($(element, "empty").hidden).toBe(true);
    release();
    await vi.waitFor(() =>
      expect($(element, "card").textContent).toContain("5454"),
    );
  });

  it("clears and hides when another customer signed in elsewhere during the request", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const normal = respond;
    respond = async (url, init) => {
      await gate;
      return normal(url, init);
    };
    signedInSession();
    const element = await mount();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    wipeCookies();
    signedInSession("other");
    release();
    await revealed(element);
    expect(element.hidden).toBe(true);
    expect($(element, "card").textContent).toBe("");
  });

  it("shows nothing and logs no error when disconnected during the request", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    respond = async (_url, init) => {
      await gate;
      if (init?.signal?.aborted) throw new DOMException("x", "AbortError");
      return json(method);
    };
    signedInSession();
    const element = await mount();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const signal = fetchMock.mock.calls[0][1]?.signal;
    element.remove();
    expect(signal?.aborted).toBe(true);
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect($(element, "card").textContent).toBe("");
    expect(error).not.toHaveBeenCalled();
  });

  it("is safe to connect twice: one request, one click handler", async () => {
    const element = await mountSignedIn(EMBED);
    (element as FoxyPaymentMethod).connectedCallback();
    await Promise.resolve();
    expect(gets()).toHaveLength(1);
    $(element, "update").click();
    await vi.waitFor(() => expect(embeds).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(embeds).toHaveLength(1);
  });
});

describe("foxy-astro-payment-method: offering the card form", () => {
  it("offers no update without a template set or an address", async () => {
    const element = await mountSignedIn();
    expect($(element, "update").hidden).toBe(true);
  });

  it("builds the address of the hosted card form from the template set", async () => {
    const element = await mountSignedIn({ templateSetId: 5 });
    expect($(element, "update").hidden).toBe(false);
    await openCardForm(element);
    expect(embeds[0].options.url).toBe(
      "https://embed.foxy.io/v1.html?template_set_id=5",
    );
  });

  it("escapes the template set in the address", async () => {
    const element = await mountSignedIn({ templateSetId: "5&x=1#frag" });
    await openCardForm(element);
    const url = new URL(embeds[0].options.url);
    expect(url.origin + url.pathname).toBe("https://embed.foxy.io/v1.html");
    expect(url.searchParams.get("template_set_id")).toBe("5&x=1#frag");
    expect([...url.searchParams.keys()]).toEqual(["template_set_id"]);
    expect(url.hash).toBe("");
  });

  it("uses the address from embedUrl in preference to a template set", async () => {
    const element = await mountSignedIn({ ...EMBED, templateSetId: 5 });
    await openCardForm(element);
    expect(embeds[0].options.url).toBe(EMBED.embedUrl);
  });

  it.each([
    "https://embed.example.com/card.html",
    "https://embed.foxy.io.evil.test/v1.html",
    "https://evil.test/embed.foxy.io",
    "https://evil.test/?u=https://embed.foxy.io/v1.html",
    "https://embed.foxy.io@evil.test/v1.html",
    "https://user:secret@embed.foxy.io/v1.html?token=SECRET",
    "https://sub.embed.foxy.io/v1.html",
    "https://embed.foxy.io:8443/v1.html",
    "http://embed.foxy.io/v1.html",
    "javascript:alert(1)",
    "//embed.foxy.io/v1.html",
    "not a url",
  ])(
    "refuses the address %j: no iframe, a label, a warning without the address",
    async (embedUrl) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const element = await mountSignedIn({ embedUrl, templateSetId: 5 });
      expect($(element, "update").hidden).toBe(true);
      expect(live(element)).toBe(L.cardFormLoadFailed);
      expect(warn).toHaveBeenCalledTimes(1);
      const warning = String(warn.mock.calls[0][0]);
      expect(warning).toContain("embed-url");
      expect(warning).not.toMatch(/secret|SECRET|evil|token/);
      expect(embeds).toHaveLength(0);
      expect(element.querySelector(".fake-frame")).toBeNull();
    },
  );

  it.each([
    "https://embed.foxy.io/v1.html?demo=default",
    "https://embed.foxy.io/other/path?x=1&y=2#h",
    "https://embed.foxy.io:443/v1.html",
    "https://EMBED.FOXY.IO/v1.html",
  ])("accepts the address %j on the hosted origin", async (embedUrl) => {
    const element = await mountSignedIn({ embedUrl });
    expect($(element, "update").hidden).toBe(false);
    expect(live(element)).toBe("");
    await openCardForm(element);
    expect(new URL(embeds[0].options.url).origin).toBe("https://embed.foxy.io");
  });

  it("offers no update when the card is unknown", async () => {
    respond = () => json({}, 500);
    const element = await mountSignedIn(EMBED);
    expect($(element, "update").hidden).toBe(true);
  });

  it("offers update also when no card is saved", async () => {
    method = { save_cc: false };
    const element = await mountSignedIn(EMBED);
    expect($(element, "update").hidden).toBe(false);
  });
});

describe("foxy-astro-payment-method: the card form", () => {
  it("mounts the form inside the page's own container, titled from the labels", async () => {
    document.documentElement.lang = "es";
    const element = await mountSignedIn(EMBED);
    const embed = await openCardForm(element);
    expect(embed.container).toBe($(element, "embed"));
    expect(embed.options.title).toBe(L.cardFormTitle);
    expect(embed.options.lang).toBe("es");
    expect(form(element, "card").hidden).toBe(false);
    expect($(element, "update").hidden).toBe(true);
    expect($(element, "update").getAttribute("aria-expanded")).toBe("true");
    expect(element.querySelectorAll(".fake-frame")).toHaveLength(1);
  });

  it("gives the form the computed values of the package's style tokens, never var() references", async () => {
    const element = await mountSignedIn(EMBED);
    element.style.setProperty("--foxy-color-text", "#112233");
    element.style.setProperty("--foxy-color-muted", "#445566");
    element.style.setProperty("--foxy-color-surface", "#ffffff");
    element.style.setProperty("--foxy-color-primary", "#ff0000");
    element.style.setProperty("--foxy-color-danger", "#cc0000");
    element.style.setProperty("--foxy-radius", "6px");
    element.style.setProperty("--foxy-space", "12px");
    // The test DOM resolves an unknown var() to nothing, so the computed
    // style reports one for a token the package maps: it is left out.
    const real = window.getComputedStyle.bind(window);
    const spy = vi
      .spyOn(window, "getComputedStyle")
      .mockImplementation((node, pseudo) => {
        const computed = real(node, pseudo);
        const read = computed.getPropertyValue.bind(computed);
        computed.getPropertyValue = (name: string) =>
          name === "--foxy-color-danger" ? "var(--missing)" : read(name);
        return computed;
      });
    const embed = await openCardForm(element);
    expect(spy).toHaveBeenCalled();
    expect(embed.options.style).toEqual({
      "--lumo-body-text-color": "#112233",
      "--lumo-secondary-text-color": "#445566",
      "--lumo-base-color": "#ffffff",
      "--lumo-primary-color": "#ff0000",
      "--lumo-primary-text-color": "#ff0000",
      "--lumo-border-radius-m": "6px",
      "--lumo-space-m": "12px",
    });
  });

  it("ignores style tokens the package does not define", async () => {
    const element = await mountSignedIn(EMBED);
    element.style.setProperty("--foxy-text-color", "#112233");
    element.style.setProperty("--foxy-primary-color", "#ff0000");
    const embed = await openCardForm(element);
    expect(embed.options.style).toEqual({});
  });

  it("never sends a font to the card form", async () => {
    const element = await mountSignedIn(EMBED);
    for (const name of [
      "--foxy-font",
      "--foxy-font-family",
      "--foxy-font-size",
    ]) {
      element.style.setProperty(name, "Georgia, serif");
    }
    element.style.setProperty("--foxy-color-text", "#112233");
    const embed = await openCardForm(element);
    expect(Object.keys(embed.options.style!).join(" ")).not.toMatch(/font/i);
    expect(Object.values(embed.options.style!).join(" ")).not.toContain(
      "Georgia",
    );
    // The page's own text colour still goes through.
    expect(embed.options.style).toEqual({
      "--lumo-body-text-color": "#112233",
    });
  });

  it("keeps Save off until the form is ready", async () => {
    const element = await mountSignedIn(EMBED);
    const embed = await openCardForm(element);
    expect($<HTMLButtonElement>(element, "save").disabled).toBe(true);
    submit(form(element, "card"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(embed.tokenize).not.toHaveBeenCalled();
    expect(patches).toHaveLength(0);
    embed.becomeReady();
    await vi.waitFor(() =>
      expect($<HTMLButtonElement>(element, "save").disabled).toBe(false),
    );
  });

  it("keeps Save off, and sends nothing, while a reloaded form is not ready", async () => {
    const element = await mountSignedIn(EMBED);
    const embed = await openReady(element);
    embed.reconnect();
    await vi.waitFor(() =>
      expect($<HTMLButtonElement>(element, "save").disabled).toBe(true),
    );
    submit(form(element, "card"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(embed.tokenize).not.toHaveBeenCalled();
    expect(live(element)).toBe(L.cardFormLoading);
    embed.becomeReady();
    await vi.waitFor(() =>
      expect($<HTMLButtonElement>(element, "save").disabled).toBe(false),
    );
    expect(live(element)).toBe("");
    submit(form(element, "card"));
    await vi.waitFor(() => expect(patches).toHaveLength(1));
  });

  it("closes the form and says so when a reloaded form never gets ready", async () => {
    const element = await mountSignedIn(EMBED);
    const embed = await openReady(element);
    embed.reconnect();
    embed.failToGetReady("timeout");
    await vi.waitFor(() => expect(live(element)).toBe(L.cardFormLoadFailed));
    expect(embed.destroy).toHaveBeenCalled();
    expect(form(element, "card").hidden).toBe(true);
    expect($(element, "update").hidden).toBe(false);
  });

  it("closes the form on Cancel and lets it be opened again", async () => {
    const element = await mountSignedIn(EMBED);
    const embed = await openReady(element);
    $(element, "cancel").click();
    expect(embed.destroy).toHaveBeenCalledTimes(1);
    expect(form(element, "card").hidden).toBe(true);
    expect($(element, "update").hidden).toBe(false);
    expect(element.querySelector(".fake-frame")).toBeNull();
    await openCardForm(element);
    expect(embeds).toHaveLength(2);
  });

  it("opens one form at a time", async () => {
    const element = await mountSignedIn(EMBED);
    await openCardForm(element);
    $(element, "update").click();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(embeds).toHaveLength(1);
  });

  it("times out, says so, and can be tried again", async () => {
    const element = await mountSignedIn(EMBED);
    const embed = await openCardForm(element);
    embed.failToGetReady("timeout");
    await vi.waitFor(() => expect(live(element)).toBe(L.cardFormLoadFailed));
    expect(embed.destroy).toHaveBeenCalled();
    expect(form(element, "card").hidden).toBe(true);
    expect($(element, "update").hidden).toBe(false);
    for (const button of element.querySelectorAll("button")) {
      expect(button.disabled).toBe(false);
    }
    const again = await openCardForm(element);
    expect(again).not.toBe(embed);
    again.becomeReady();
    await vi.waitFor(() =>
      expect($<HTMLButtonElement>(element, "save").disabled).toBe(false),
    );
    expect(live(element)).toBe("");
  });

  it("says so when the form cannot be created", async () => {
    mocks.mount = () => {
      throw new TypeError("no");
    };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const element = await mountSignedIn(EMBED);
    $(element, "update").click();
    await vi.waitFor(() => expect(live(element)).toBe(L.cardFormLoadFailed));
    expect(form(element, "card").hidden).toBe(true);
    expect($(element, "update").hidden).toBe(false);
    error.mockRestore();
  });

  it("submits when Enter is pressed in the card form", async () => {
    const element = await mountSignedIn(EMBED);
    const embed = await openReady(element);
    embed.onSubmit?.();
    await vi.waitFor(() => expect(patches).toHaveLength(1));
  });

  it("removes the form when the element is disconnected, and offers it again on reconnect", async () => {
    const element = await mountSignedIn(EMBED);
    const embed = await openReady(element);
    element.remove();
    expect(embed.destroy).toHaveBeenCalled();
    expect(element.querySelector(".fake-frame")).toBeNull();
    document.body.append(element);
    await revealed(element);
    await vi.waitFor(() =>
      expect($(element, "card").textContent).toContain("4242"),
    );
    expect(form(element, "card").hidden).toBe(true);
    expect($(element, "update").hidden).toBe(false);
  });
});

describe("foxy-astro-payment-method: saving a card", () => {
  it("sends only the token, then shows the saved card from a fresh request", async () => {
    const element = await mountSignedIn(EMBED);
    const embed = await openReady(element);
    submit(form(element, "card"));
    await vi.waitFor(() =>
      expect($(element, "card").textContent).toContain("5454"),
    );
    expect(embed.tokenize).toHaveBeenCalledTimes(1);
    expect(patches).toEqual([
      { path: "/default_payment_method", body: { cc_token: "tok_test" } },
    ]);
    expect(requests().map((r) => r.method)).toEqual(["GET", "PATCH", "GET"]);
    expect($(element, "card").textContent).toBe(
      "Mastercard ending 5454, expires 11/31",
    );
    expect(live(element)).toBe(L.cardSaved);
    expect(embed.destroy).toHaveBeenCalled();
    expect(form(element, "card").hidden).toBe(true);
    expect($(element, "update").hidden).toBe(false);
  });

  it("keeps the token out of the page, the console and the page's events", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const events: Event[] = [];
    for (const name of [
      "foxy:signin",
      "foxy:signout",
      "foxy:error",
      "foxy:cardsaved",
    ]) {
      document.addEventListener(name, (event) => events.push(event));
    }
    const element = await mountSignedIn(EMBED);
    const embed = await openReady(element);
    embed.tokenize.mockResolvedValue("tok_SECRET_123");
    submit(form(element, "card"));
    await vi.waitFor(() => expect(patches).toHaveLength(1));
    await vi.waitFor(() => expect(live(element)).toBe(L.cardSaved));
    expect(patches[0].body).toEqual({ cc_token: "tok_SECRET_123" });
    expect(document.documentElement.outerHTML).not.toContain("tok_SECRET_123");
    expect(document.cookie).not.toContain("tok_SECRET_123");
    expect(
      JSON.stringify(fetchMock.mock.calls.map(([url]) => String(url))),
    ).not.toContain("tok_SECRET_123");
    for (const spy of [log, warn, error]) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain("tok_SECRET_123");
    }
    expect(
      JSON.stringify(events.map((e) => (e as CustomEvent).detail)),
    ).not.toContain("tok_SECRET_123");
  });

  it("disables the buttons while it works and enables them after", async () => {
    const element = await mountSignedIn(EMBED);
    await openReady(element);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const normal = respond;
    respond = async (url, init) => {
      if (init?.method === "PATCH") await gate;
      return normal(url, init);
    };
    submit(form(element, "card"));
    await vi.waitFor(() =>
      expect($<HTMLButtonElement>(element, "save").disabled).toBe(true),
    );
    expect($<HTMLButtonElement>(element, "cancel").disabled).toBe(true);
    release();
    await vi.waitFor(() => expect(live(element)).toBe(L.cardSaved));
    for (const button of element.querySelectorAll("button")) {
      expect(button.disabled).toBe(false);
    }
  });

  it("saves one card at a time and sends no removal while it saves", async () => {
    const element = await mountSignedIn(EMBED);
    const embed = await openReady(element);
    let release!: () => void;
    const gate = new Promise<string>(
      (resolve) => (release = () => resolve("tok")),
    );
    embed.tokenize.mockReturnValue(gate);
    // The removal is asked for first, so it could be sent during the save.
    askRemove(element);
    expect($(element, "remove-confirm").hidden).toBe(false);
    submit(form(element, "card"));
    submit(form(element, "card"));
    submit(form(element, "remove"));
    release();
    await vi.waitFor(() => expect(live(element)).toBe(L.cardSaved));
    expect(embed.tokenize).toHaveBeenCalledTimes(1);
    expect(patches).toHaveLength(1);
    expect(patches[0].body).toEqual({ cc_token: "tok" });
  });

  it("sends nothing and keeps the form open when the card is not tokenized", async () => {
    const element = await mountSignedIn(EMBED);
    const embed = await openReady(element);
    embed.tokenize.mockRejectedValue(new CardEmbedError("failed"));
    submit(form(element, "card"));
    await vi.waitFor(() => expect(live(element)).toBe(L.cardNotAccepted));
    expect(patches).toHaveLength(0);
    expect(requests().map((r) => r.method)).toEqual(["GET"]);
    expect(embed.destroy).not.toHaveBeenCalled();
    expect(form(element, "card").hidden).toBe(false);
    expect($<HTMLButtonElement>(element, "save").disabled).toBe(false);
    // The form can be sent again.
    embed.tokenize.mockResolvedValue("tok_2");
    submit(form(element, "card"));
    await vi.waitFor(() => expect(patches).toHaveLength(1));
  });

  it("also says the card was not accepted when tokenizing times out", async () => {
    const element = await mountSignedIn(EMBED);
    const embed = await openReady(element);
    embed.tokenize.mockRejectedValue(new CardEmbedError("timeout"));
    submit(form(element, "card"));
    await vi.waitFor(() => expect(live(element)).toBe(L.cardNotAccepted));
    expect(patches).toHaveLength(0);
  });

  it("shows the server's words for a refused token", async () => {
    const element = await mountSignedIn(EMBED);
    await openReady(element);
    const normal = respond;
    respond = (url, init) =>
      init?.method === "PATCH"
        ? json(
            {
              _embedded: {
                "fx:errors": [
                  { message: "The cc_token you provided is invalid." },
                ],
              },
            },
            400,
          )
        : normal(url, init);
    submit(form(element, "card"));
    await vi.waitFor(() =>
      expect(live(element)).toBe("The cc_token you provided is invalid."),
    );
    expect(form(element, "card").hidden).toBe(false);
  });

  it("shows the server's message as text, not markup", async () => {
    const element = await mountSignedIn(EMBED);
    await openReady(element);
    const normal = respond;
    respond = (url, init) =>
      init?.method === "PATCH"
        ? json(
            { _embedded: { "fx:errors": [{ message: "<img src=x>" }] } },
            400,
          )
        : normal(url, init);
    submit(form(element, "card"));
    await vi.waitFor(() => expect(live(element)).toBe("<img src=x>"));
    expect(element.querySelector("img")).toBeNull();
  });

  it("uses a label for a 400 with no message of the server's own", async () => {
    const element = await mountSignedIn(EMBED);
    await openReady(element);
    const normal = respond;
    respond = (url, init) =>
      init?.method === "PATCH" ? json({}, 400) : normal(url, init);
    submit(form(element, "card"));
    await vi.waitFor(() => expect(live(element)).toBe(L.cardNotSaved));
  });

  it("uses the generic labels for other failures", async () => {
    const element = await mountSignedIn(EMBED);
    await openReady(element);
    const normal = respond;
    respond = (url, init) =>
      init?.method === "PATCH" ? json({}, 500) : normal(url, init);
    submit(form(element, "card"));
    await vi.waitFor(() => expect(live(element)).toBe(L.serverError));
    respond = (url, init) => {
      if (init?.method === "PATCH") throw new TypeError("offline");
      return normal(url, init);
    };
    submit(form(element, "card"));
    await vi.waitFor(() => expect(live(element)).toBe(L.networkError));
  });

  it("reports a save that worked but whose card could not be read back", async () => {
    const element = await mountSignedIn(EMBED);
    await openReady(element);
    const normal = respond;
    let patched = false;
    respond = (url, init) => {
      if (init?.method === "PATCH") patched = true;
      return patched && init?.method === "GET"
        ? json({}, 500)
        : normal(url, init);
    };
    submit(form(element, "card"));
    await vi.waitFor(() =>
      expect(live(element)).toBe(`${L.cardSaved} ${L.paymentLoadFailed}`),
    );
    // The card on screen is the old one: it is no longer shown.
    expect($(element, "card").textContent).toBe("");
    expect(form(element, "card").hidden).toBe(true);
  });

  it("clears and hides, and sends nothing, when another customer signed in elsewhere before a save", async () => {
    const element = await mountSignedIn(EMBED);
    const embed = await openReady(element);
    wipeCookies();
    signedInSession("other");
    submit(form(element, "card"));
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    expect(patches).toHaveLength(0);
    expect(embed.tokenize).not.toHaveBeenCalled();
    expect($(element, "card").textContent).toBe("");
    expect(embed.destroy).toHaveBeenCalled();
  });

  it("does not send a token that arrives after the session changed", async () => {
    const element = await mountSignedIn(EMBED);
    const embed = await openReady(element);
    let release!: (token: string) => void;
    embed.tokenize.mockReturnValue(
      new Promise<string>((resolve) => (release = resolve)),
    );
    submit(form(element, "card"));
    await vi.waitFor(() => expect(embed.tokenize).toHaveBeenCalled());
    wipeCookies();
    signedInSession("other");
    document.dispatchEvent(new Event("foxy:signin"));
    release("tok_late");
    await vi.waitFor(() =>
      expect($(element, "card").textContent).toContain("4242"),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(patches).toHaveLength(0);
    expect(live(element)).toBe("");
  });

  it("clears and hides, and does not reload, when the session changes while the save runs", async () => {
    const element = await mountSignedIn(EMBED);
    await openReady(element);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const normal = respond;
    respond = async (url, init) => {
      if (init?.method === "PATCH") await gate;
      return normal(url, init);
    };
    submit(form(element, "card"));
    await vi.waitFor(() =>
      expect($<HTMLButtonElement>(element, "save").disabled).toBe(true),
    );
    wipeCookies();
    signedInSession("other");
    release();
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    expect(gets()).toHaveLength(1);
    expect($(element, "card").textContent).toBe("");
  });

  it("does not abort the save when disconnected, and ignores its result", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const element = await mountSignedIn(EMBED);
    await openReady(element);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const normal = respond;
    respond = async (url, init) => {
      if (init?.method === "PATCH") await gate;
      return normal(url, init);
    };
    submit(form(element, "card"));
    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.some(([, i]) => i?.method === "PATCH")).toBe(
        true,
      ),
    );
    const patch = fetchMock.mock.calls.find(([, i]) => i?.method === "PATCH")!;
    element.remove();
    expect(patch[1]?.signal?.aborted).toBeFalsy();
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(patches).toHaveLength(1);
    expect(gets()).toHaveLength(1);
    expect(live(element)).toBe("");
    expect(error).not.toHaveBeenCalled();
  });
});

/** Clicks "Remove card", which asks for confirmation. */
function askRemove(element: Element) {
  $(element, "remove").click();
}

describe("foxy-astro-payment-method: removing the card", () => {
  it("asks first: shows the question, moves focus to Cancel, announces it and sends nothing", async () => {
    const element = await mountSignedIn(EMBED);
    askRemove(element);
    expect($(element, "remove-confirm").hidden).toBe(false);
    expect($(element, "remove").hidden).toBe(true);
    expect($(element, "remove-confirm-text").textContent?.trim()).toBe(
      L.removeConfirm,
    );
    expect($(element, "remove-yes").textContent?.trim()).toBe(
      L.removeConfirmYes,
    );
    expect($(element, "remove-no").textContent?.trim()).toBe(L.removeConfirmNo);
    expect(document.activeElement).toBe($(element, "remove-no"));
    expect(live(element)).toBe(L.removeConfirm);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(patches).toHaveLength(0);
    expect(requests().map((r) => r.method)).toEqual(["GET"]);
  });

  it("is not a submit: nothing is sent without the confirmation", async () => {
    const element = await mountSignedIn(EMBED);
    submit(form(element, "remove"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(patches).toHaveLength(0);
  });

  it("restores the normal view on Cancel, and sends nothing", async () => {
    const element = await mountSignedIn(EMBED);
    askRemove(element);
    $(element, "remove-no").click();
    expect($(element, "remove-confirm").hidden).toBe(true);
    expect($(element, "remove").hidden).toBe(false);
    expect(document.activeElement).toBe($(element, "remove"));
    expect(live(element)).toBe("");
    submit(form(element, "remove"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(patches).toHaveLength(0);
  });

  it("restores the normal view on a re-render", async () => {
    const element = await mountSignedIn(EMBED);
    askRemove(element);
    document.dispatchEvent(new Event("foxy:signin"));
    await vi.waitFor(() => expect(gets()).toHaveLength(2));
    await vi.waitFor(() =>
      expect($(element, "remove-confirm").hidden).toBe(true),
    );
    expect($(element, "remove").hidden).toBe(false);
    submit(form(element, "remove"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(patches).toHaveLength(0);
  });

  it("sends save_cc false only after Confirm, then shows that no card is saved", async () => {
    const element = await mountSignedIn(EMBED);
    askRemove(element);
    submit(form(element, "remove"));
    await vi.waitFor(() => expect($(element, "empty").hidden).toBe(false));
    expect(patches).toEqual([
      { path: "/default_payment_method", body: { save_cc: false } },
    ]);
    expect($(element, "card").hidden).toBe(true);
    expect(form(element, "remove").hidden).toBe(true);
    expect($(element, "remove-confirm").hidden).toBe(true);
    expect(live(element)).toBe(L.cardRemoved);
    expect(requests().map((r) => r.method)).toEqual(["GET", "PATCH", "GET"]);
  });

  it("closes an open card form", async () => {
    const element = await mountSignedIn(EMBED);
    const embed = await openReady(element);
    askRemove(element);
    expect(embed.destroy).not.toHaveBeenCalled();
    submit(form(element, "remove"));
    await vi.waitFor(() => expect(live(element)).toBe(L.cardRemoved));
    expect(embed.destroy).toHaveBeenCalled();
    expect(embed.tokenize).not.toHaveBeenCalled();
  });

  it("is not offered when no card is saved, and sends nothing if forced", async () => {
    method = { save_cc: false };
    const element = await mountSignedIn(EMBED);
    expect(form(element, "remove").hidden).toBe(true);
    askRemove(element);
    submit(form(element, "remove"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(patches).toHaveLength(0);
  });

  it("explains a refusal and shows the normal view again", async () => {
    const element = await mountSignedIn(EMBED);
    respond = (_url, init) =>
      init?.method === "PATCH" ? json({}, 400) : json(method);
    askRemove(element);
    submit(form(element, "remove"));
    await vi.waitFor(() => expect(live(element)).toBe(L.cardNotRemoved));
    expect($(element, "card").textContent).toContain("4242");
    expect($(element, "remove-confirm").hidden).toBe(true);
    expect($(element, "remove").hidden).toBe(false);
    for (const button of element.querySelectorAll("button")) {
      expect(button.disabled).toBe(false);
    }
  });

  it("clears and hides, and sends nothing, when the session changed before the request", async () => {
    const element = await mountSignedIn(EMBED);
    askRemove(element);
    wipeCookies();
    signedInSession("other");
    submit(form(element, "remove"));
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    expect(patches).toHaveLength(0);
  });
});
