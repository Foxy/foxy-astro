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
import { getClient } from "../client/client";
import { writeSession } from "../client/cookies";
import SubscriptionList from "../components/SubscriptionList.astro";
import { defaultLabels as L } from "../labels";
import { exampleSlot } from "../../../test/example-slot";
import { FoxySubscriptions } from "./subscriptions";

// Tuesday, noon UTC.
const NOW = new Date("2030-01-01T12:00:00.000Z");

let container: AstroContainer;
let baseCount = 0;
let base: string;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
/** The subscriptions the fake API holds. */
let subscriptions: Array<Record<string, unknown>>;
/** The store's public portal settings. */
let portalSettings: Record<string, unknown>;
/** Changes the fake API received, in order. */
let patches: Array<{ path: string; body: Record<string, unknown> }>;
/** Lets a test change how the fake API answers. */
let respond: (url: URL, init?: RequestInit) => Response | Promise<Response>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function sub(n: number, extra: Record<string, unknown> = {}) {
  return {
    is_active: true,
    frequency: "1m",
    next_transaction_date: "2030-02-10T12:00:00Z",
    end_date: null,
    first_failed_transaction_date: null,
    _links: {
      self: { href: `https://shop.example.com/s/customer/subscriptions/${n}` },
      "fx:sub_token_url": {
        href: `https://shop.example.com/cart?sub_token=tok${n}`,
      },
      "fx:sub_modification_url": {
        href: `https://shop.example.com/cart?sub_token=tok${n}&cart=checkout`,
      },
    },
    _embedded: {
      "fx:transaction_template": {
        total_order: 25,
        currency_code: "USD",
        _embedded: {
          "fx:items": [
            { name: `Coffee ${n}`, quantity: 2, code: "coffee" },
            { name: "Mug", quantity: 1, code: "mug" },
          ],
        },
      },
    },
    ...extra,
  };
}

function settingsWith(
  frequencies: unknown[] | undefined,
  dates: unknown,
): Record<string, unknown> {
  return {
    allowed_origins: [],
    session_lifespan_in_minutes: 60,
    subscriptions: {
      allow_frequency_modification: frequencies ?? [],
      allow_next_date_modification: dates,
    },
  };
}

const ALL_FREQUENCIES = [
  { jsonata_query: "*", values: ["1w", "2w", "1m", ".5m"] },
];

function idOf(url: URL) {
  return url.pathname.replace("/s/customer", "");
}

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

async function rendered(
  props: Record<string, unknown> = {},
  slots: Record<string, string> = {},
) {
  const html = await container.renderToString(SubscriptionList, {
    props: { store: "shop.example.com", ...props },
    slots: { default: exampleSlot("SubscriptionList"), ...slots },
  });
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const script of template.content.querySelectorAll("script")) {
    script.remove();
  }
  const element = template.content.querySelector("foxy-astro-subscriptions");
  if (!element) throw new Error("No foxy-astro-subscriptions in the markup.");
  return element;
}

async function mount(
  props: Record<string, unknown> = {},
  slots: Record<string, string> = {},
) {
  const element = document.importNode(
    await rendered(props, slots),
    true,
  ) as HTMLElement;
  element.setAttribute("base", base);
  document.body.append(element);
  return element;
}

/** A slot with the required hooks only, around the given row markup. */
const withRow = (row: string, extra = "") =>
  `<ul data-foxy="rows"></ul><template data-foxy="row">${row}</template>${extra}`;

const $ = <T extends HTMLElement = HTMLElement>(
  element: Element,
  name: string,
) => element.querySelector<T>(`[data-foxy="${name}"]`)!;

const rows = (element: Element) =>
  [...$(element, "rows").children] as HTMLElement[];

const fieldOf = (row: Element, name: string) =>
  row.querySelector<HTMLElement>(`[data-foxy-field="${name}"]`);

const live = (element: Element) =>
  element.querySelector("[data-foxy-live]")!.textContent;

const textOf = (row: Element, name: string) => fieldOf(row, name)!.textContent;

async function revealed(element: Element) {
  await vi.waitFor(() =>
    expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
  );
}

async function mountSignedIn(
  props: Record<string, unknown> = {},
  slots: Record<string, string> = {},
) {
  signedInSession();
  const element = await mount(props, slots);
  await revealed(element);
  return element;
}

/** Clicks Edit on a row and waits for its form. */
async function openEdit(element: Element, index = 0) {
  fieldOf(rows(element)[index], "edit")!.click();
  await vi.waitFor(() => expect($(element, "next-date-label")).not.toBeNull());
  return $<HTMLFormElement>(element, "next-date-label").closest("form")!;
}

/** Waits for the form of a row to open when it has no date field. */
async function openFrequencyOnly(element: Element, index = 0) {
  fieldOf(rows(element)[index], "edit")!.click();
  await vi.waitFor(() => expect(element.querySelector("form")).not.toBeNull());
  return element.querySelector("form")!;
}

function submit(form: HTMLFormElement) {
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

const nextDate = (element: Element) =>
  $<HTMLInputElement>(element, "next-date");
const frequency = (element: Element) =>
  $<HTMLSelectElement>(element, "frequency");

/** Paths and queries of the GETs made so far. */
function gets() {
  return fetchMock.mock.calls
    .filter(([, init]) => (init?.method ?? "GET") === "GET")
    .map(([url]) => {
      const parsed = new URL(String(url));
      return {
        path: idOf(parsed),
        query: Object.fromEntries(parsed.searchParams),
      };
    })
    .filter((request) => request.path === "/subscriptions");
}

beforeAll(async () => {
  container = await AstroContainer.create();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  base = `https://subs-${++baseCount}.example.com/s/customer`;
  subscriptions = [sub(1)];
  portalSettings = settingsWith(ALL_FREQUENCIES, [
    { jsonata_query: "*", min: "1w", max: "1y" },
  ]);
  patches = [];
  respond = (url, init) => {
    const path = idOf(url);
    if (path === "/customer_portal_settings") return json(portalSettings);
    if (path === "/subscriptions") {
      const limit = Number(
        url.searchParams.get("limit") ?? subscriptions.length,
      );
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const slice = subscriptions.slice(offset, offset + limit);
      return json({
        total_items: subscriptions.length,
        returned_items: slice.length,
        limit,
        offset,
        _embedded: { "fx:subscriptions": slice },
      });
    }
    if (
      (init?.method ?? "GET") === "GET" &&
      path.startsWith("/subscriptions/")
    ) {
      const target = subscriptions.find((s) =>
        String((s._links as { self: { href: string } }).self.href).endsWith(
          path.replace("/subscriptions", ""),
        ),
      );
      return target ? json(target) : json({}, 404);
    }
    if (init?.method === "PATCH" && path.startsWith("/subscriptions/")) {
      const body = JSON.parse(String(init.body));
      patches.push({ path, body });
      const target = subscriptions.find((s) =>
        String((s._links as { self: { href: string } }).self.href).endsWith(
          path.replace("/subscriptions", ""),
        ),
      );
      if (target) {
        if (body.frequency) target.frequency = body.frequency;
        if (body.next_transaction_date) {
          target.next_transaction_date = `${body.next_transaction_date}T12:00:00Z`;
        }
      }
      return json(target ?? {});
    }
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

describe("SubscriptionList markup", () => {
  it("renders cloaked and hidden, with the tag, base and templates", async () => {
    const element = await rendered();
    expect(element.tagName.toLowerCase()).toBe("foxy-astro-subscriptions");
    expect(element.hasAttribute("data-foxy-cloak")).toBe(true);
    expect(element.hasAttribute("hidden")).toBe(true);
    expect(element.getAttribute("base")).toBe(
      "https://shop.example.com/s/customer",
    );
    const row = $<HTMLTemplateElement>(element, "row");
    for (const name of [
      "items",
      "status",
      "frequency",
      "next-date",
      "next-date-value",
      "total",
      "billing",
      "cancel",
      "modify",
      "edit",
      "edit-form",
    ]) {
      expect(
        row.content.querySelector(`[data-foxy-field="${name}"]`),
      ).not.toBeNull();
    }
    const form = $<HTMLTemplateElement>(element, "edit-form");
    expect(form.content.querySelector("form")).not.toBeNull();
    expect($(element, "empty").textContent?.trim()).toBe(
      "You have no subscriptions yet.",
    );
  });

  it("passes the labels prop to the element", async () => {
    const element = await rendered({
      labels: { subscriptionsTitle: "My plans" },
    });
    expect(JSON.parse(element.getAttribute("labels")!)).toEqual({
      subscriptionsTitle: "My plans",
    });
  });

  it("renders the site's markup as given", async () => {
    const element = await rendered(
      {},
      { default: withRow('<li class="mine"></li>') },
    );
    expect(
      $<HTMLTemplateElement>(element, "row").content.querySelector("li.mine"),
    ).not.toBeNull();
  });
});

describe("foxy-astro-subscriptions: listing", () => {
  it("requests the subscriptions fresh, with their items", async () => {
    await mountSignedIn();
    expect(gets()).toEqual([
      {
        path: "/subscriptions",
        query: {
          zoom: "transaction_template:items",
          limit: "100",
          offset: "0",
        },
      },
    ]);
  });

  it("shows the date of a row as written by the API, in any browser zone", async () => {
    document.documentElement.lang = "en-US";
    subscriptions = [
      sub(1, {
        next_transaction_date: "2030-02-10T00:00:00-0500",
        end_date: "2030-06-15T00:00:00-0500",
      }),
    ];
    const element = await mountSignedIn();
    const row = rows(element)[0];
    expect(textOf(row, "next-date-value")).toBe("2/10/2030");
    expect(fieldOf(row, "next-date-value")!.getAttribute("datetime")).toBe(
      "2030-02-10",
    );
    expect(textOf(row, "status")).toBe("Ends on 6/15/2030");
  });

  describe("with many subscriptions", () => {
    const many = (
      count: number,
      extra: (n: number) => Record<string, unknown> = () => ({}),
    ) => Array.from({ length: count }, (_, i) => sub(i + 1, extra(i + 1)));
    const offsets = () => gets().map((request) => request.query.offset);

    it("loads every page and sorts active ones first across all of them", async () => {
      subscriptions = many(150, (n) => ({ is_active: n > 100 }));
      const element = await mountSignedIn();
      expect(offsets()).toEqual(["0", "100"]);
      expect(gets().map((request) => request.query.limit)).toEqual([
        "100",
        "100",
      ]);
      expect(rows(element).length).toBe(150);
      expect(textOf(rows(element)[0], "status")).toBe(L.subscriptionActive);
      expect(textOf(rows(element)[49], "status")).toBe(L.subscriptionActive);
      expect(textOf(rows(element)[50], "status")).toBe(L.subscriptionInactive);
      expect(live(element)).toBe("");
    });

    it("stops at 300 subscriptions and says so", async () => {
      subscriptions = many(350);
      const element = await mountSignedIn();
      expect(offsets()).toEqual(["0", "100", "200"]);
      expect(rows(element).length).toBe(300);
      expect(live(element)).toBe("Only the first 300 subscriptions are shown.");
    });

    it("stops after 10 requests when the server sends small pages", async () => {
      subscriptions = many(200);
      const normal = respond;
      respond = (url, init) => {
        if (idOf(url) === "/subscriptions") url.searchParams.set("limit", "10");
        return normal(url, init);
      };
      const element = await mountSignedIn();
      expect(gets().length).toBe(10);
      expect(rows(element).length).toBe(100);
      expect(live(element)).toBe("Only the first 100 subscriptions are shown.");
    });

    it("stops when a page comes back empty", async () => {
      subscriptions = many(5);
      const normal = respond;
      respond = async (url, init) => {
        const response = await normal(url, init);
        if (idOf(url) !== "/subscriptions") return response;
        const body = await response.json();
        return json({ ...body, total_items: 50 });
      };
      const element = await mountSignedIn();
      expect(gets().length).toBe(2);
      expect(rows(element).length).toBe(5);
    });

    it("shows nothing and logs no error when disconnected between pages", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      subscriptions = many(150);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const normal = respond;
      respond = async (url, init) => {
        if (url.searchParams.get("offset") === "100") {
          await gate;
          if (init?.signal?.aborted) throw new DOMException("x", "AbortError");
        }
        return normal(url, init);
      };
      signedInSession();
      const element = await mount();
      await vi.waitFor(() => expect(gets().length).toBe(2));
      const signal = fetchMock.mock.calls.filter(
        ([url]) => new URL(String(url)).searchParams.get("offset") === "100",
      )[0][1]?.signal;
      element.remove();
      expect(signal?.aborted).toBe(true);
      release();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(rows(element).length).toBe(0);
      expect(error).not.toHaveBeenCalled();
    });

    it("clears and hides when the session changes between pages", async () => {
      subscriptions = many(150);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const normal = respond;
      respond = async (url, init) => {
        if (url.searchParams.get("offset") === "100") await gate;
        return normal(url, init);
      };
      signedInSession();
      const element = await mount();
      await vi.waitFor(() => expect(gets().length).toBe(2));
      wipeCookies();
      signedInSession("other");
      release();
      await revealed(element);
      expect(element.hidden).toBe(true);
      expect(rows(element).length).toBe(0);
    });

    it("does not ask for a second page when the session changed after the first", async () => {
      subscriptions = many(150);
      const normal = respond;
      respond = (url, init) => {
        const response = normal(url, init);
        if (url.searchParams.get("offset") === "0") {
          wipeCookies();
          signedInSession("other");
        }
        return response;
      };
      signedInSession();
      const element = await mount();
      await revealed(element);
      expect(gets().length).toBe(1);
      expect(element.hidden).toBe(true);
      expect(rows(element).length).toBe(0);
    });
  });

  it("lists active subscriptions before inactive ones, keeping the API order otherwise", async () => {
    subscriptions = [
      sub(1, { is_active: false }),
      sub(2),
      sub(3, { is_active: false }),
      sub(4),
    ];
    const element = await mountSignedIn();
    const names = rows(element).map(
      (row) => row.querySelector("li")!.textContent,
    );
    expect(names).toEqual([
      "2 × Coffee 2",
      "2 × Coffee 4",
      "2 × Coffee 1",
      "2 × Coffee 3",
    ]);
    expect(rows(element).map((row) => textOf(row, "status"))).toEqual([
      L.subscriptionActive,
      L.subscriptionActive,
      L.subscriptionInactive,
      L.subscriptionInactive,
    ]);
  });

  it("shows items, frequency, next date and total", async () => {
    document.documentElement.lang = "en-US";
    const element = await mountSignedIn();
    const row = rows(element)[0];
    const items = [...fieldOf(row, "items")!.children].map(
      (i) => i.textContent,
    );
    expect(items).toEqual(["2 × Coffee 1", "1 × Mug"]);
    expect(textOf(row, "frequency")).toBe("Every month");
    expect(textOf(row, "next-date-value")).toBe("2/10/2030");
    expect(fieldOf(row, "next-date-value")!.getAttribute("datetime")).toBe(
      "2030-02-10",
    );
    expect(textOf(row, "total-value")).toBe("$25.00");
    expect(element.hidden).toBe(false);
    expect($(element, "empty").hidden).toBe(true);
  });

  it.each([
    ["1w", "Every week"],
    ["2w", "Every 2 weeks"],
    ["1d", "Every day"],
    ["10d", "Every 10 days"],
    ["3m", "Every 3 months"],
    ["1y", "Every year"],
    [".5m", "Twice a month"],
    ["fortnightly", "fortnightly"],
  ])("shows the frequency %s as %s", async (value, shown) => {
    subscriptions = [sub(1, { frequency: value })];
    const element = await mountSignedIn();
    expect(textOf(rows(element)[0], "frequency")).toBe(shown);
  });

  it("uses frequency labels from the labels prop", async () => {
    subscriptions = [sub(1, { frequency: "2w" })];
    const element = await mountSignedIn({
      labels: { frequencyWeeks: "Each {count} weeks" },
    });
    expect(textOf(rows(element)[0], "frequency")).toBe("Each 2 weeks");
  });

  it("shows the status: ending, payment failed and inactive", async () => {
    document.documentElement.lang = "en-US";
    subscriptions = [
      sub(1, { end_date: "2030-06-15T12:00:00Z" }),
      sub(2, { first_failed_transaction_date: "2029-12-30T12:00:00Z" }),
      sub(3, { is_active: false }),
      sub(4, { end_date: "0000-00-00T00:00:00-0800" }),
    ];
    const element = await mountSignedIn();
    const status = rows(element).map((row) => textOf(row, "status"));
    expect(status).toEqual([
      "Ends on 6/15/2030",
      L.subscriptionPaymentFailed,
      L.subscriptionActive,
      L.subscriptionInactive,
    ]);
  });

  it("hides the next date of an inactive subscription", async () => {
    subscriptions = [sub(1, { is_active: false })];
    const element = await mountSignedIn();
    expect(fieldOf(rows(element)[0], "next-date")!.hidden).toBe(true);
  });

  it("puts subscription data in as text, never as markup", async () => {
    const bad = '<img src=x onerror="alert(1)">';
    subscriptions = [sub(1, { frequency: bad })];
    (
      subscriptions[0]._embedded as {
        "fx:transaction_template": {
          _embedded: { "fx:items": Array<{ name: string }> };
        };
      }
    )["fx:transaction_template"]._embedded["fx:items"][0].name = bad;
    const element = await mountSignedIn();
    expect(textOf(rows(element)[0], "frequency")).toBe(bad);
    expect(
      fieldOf(rows(element)[0], "items")!.firstElementChild!.textContent,
    ).toBe(`2 × ${bad}`);
    expect(element.querySelector("img")).toBeNull();
  });

  it("shows the empty state when there are no subscriptions", async () => {
    subscriptions = [];
    const element = await mountSignedIn();
    expect(rows(element).length).toBe(0);
    expect($(element, "empty").hidden).toBe(false);
    expect(element.hidden).toBe(false);
  });

  it.each([[undefined], [{ not: "a list" }]])(
    "survives a response whose subscriptions are %j",
    async (list) => {
      respond = () => json({ _embedded: { "fx:subscriptions": list } });
      const element = await mountSignedIn();
      expect(rows(element).length).toBe(0);
      expect($(element, "empty").hidden).toBe(false);
    },
  );

  it("skips a subscription with no items or total", async () => {
    subscriptions = [sub(1, { _embedded: undefined })];
    const element = await mountSignedIn();
    const row = rows(element)[0];
    expect(fieldOf(row, "items")!.hidden).toBe(true);
    expect(fieldOf(row, "total")!.hidden).toBe(true);
  });
});

describe("foxy-astro-subscriptions: hosted links", () => {
  it("links to the billing page, the cancel page and the items page", async () => {
    const element = await mountSignedIn();
    const row = rows(element)[0];
    expect(fieldOf(row, "billing")!.getAttribute("href")).toBe(
      "https://shop.example.com/cart?sub_token=tok1",
    );
    const cancel = new URL(fieldOf(row, "cancel")!.getAttribute("href")!);
    expect(cancel.searchParams.get("sub_cancel")).toBe("true");
    expect(cancel.searchParams.get("sub_token")).toBe("tok1");
    expect(fieldOf(row, "modify")!.getAttribute("href")).toBe(
      "https://shop.example.com/cart?sub_token=tok1&cart=checkout",
    );
  });

  it("offers no cancel link for an inactive subscription or one with an end date", async () => {
    subscriptions = [
      sub(1, { is_active: false }),
      sub(2, { end_date: "2030-06-15T12:00:00Z" }),
      sub(3),
    ];
    const element = await mountSignedIn();
    // Active ones come first.
    const [ending, active, inactive] = rows(element);
    expect(fieldOf(active, "cancel")).not.toBeNull();
    expect(fieldOf(ending, "cancel")).toBeNull();
    expect(fieldOf(inactive, "cancel")).toBeNull();
    expect(fieldOf(ending, "billing")).not.toBeNull();
  });

  it("renders each link only when its URL is present", async () => {
    subscriptions = [
      sub(1, {
        _links: {
          self: { href: "https://shop.example.com/s/customer/subscriptions/1" },
          "fx:sub_modification_url": { href: "https://shop.example.com/m" },
        },
      }),
      sub(2, {
        _links: {
          self: { href: "https://shop.example.com/s/customer/subscriptions/2" },
          "fx:sub_token_url": { href: "https://shop.example.com/b" },
        },
      }),
    ];
    const element = await mountSignedIn();
    const [first, second] = rows(element);
    expect(fieldOf(first, "billing")).toBeNull();
    expect(fieldOf(first, "cancel")).toBeNull();
    expect(fieldOf(first, "modify")).not.toBeNull();
    expect(fieldOf(second, "billing")).not.toBeNull();
    expect(fieldOf(second, "cancel")).not.toBeNull();
    expect(fieldOf(second, "modify")).toBeNull();
  });

  it.each([["javascript:alert(1)"], ["data:text/html,hi"], ["not a url"]])(
    "leaves out a link whose URL is %s",
    async (href) => {
      subscriptions = [
        sub(1, {
          _links: {
            self: {
              href: "https://shop.example.com/s/customer/subscriptions/1",
            },
            "fx:sub_token_url": { href },
            "fx:sub_modification_url": { href },
          },
        }),
      ];
      const element = await mountSignedIn();
      const row = rows(element)[0];
      for (const name of ["billing", "cancel", "modify"]) {
        expect(fieldOf(row, name)).toBeNull();
      }
    },
  );

  it("keeps the link text from the page, and labels an empty link", async () => {
    const element = await mountSignedIn(
      { labels: { updateBilling: "Change card", changeItems: "Items" } },
      {
        default: withRow(
          '<li><a data-foxy-field="billing"></a><a data-foxy-field="modify">Mine</a></li>',
        ),
      },
    );
    const row = rows(element)[0];
    expect(textOf(row, "billing")).toBe("Change card");
    expect(textOf(row, "modify")).toBe("Mine");
  });
});

describe("foxy-astro-subscriptions: hosted links for the signed-in customer", () => {
  /** The links that open subscription `n` straight away, with a version. */
  const access = (n: number, version = "a") => ({
    "fx:sub_access_url": {
      href: `https://shop.example.com/cart?sub_access=${version}${n}`,
    },
    "fx:sub_access_modification_url": {
      href: `https://shop.example.com/cart?sub_access=${version}${n}&cart=checkout`,
    },
  });

  function withAccess(n: number, version = "a") {
    const base = sub(n);
    return { ...base, _links: { ...base._links, ...access(n, version) } };
  }

  let assign: ReturnType<typeof vi.fn<(url: string | URL) => void>>;
  /** Whether each click reached the document with its default prevented. */
  let prevented: boolean[];

  /**
   * Records each click once every other handler has run, then stops the test
   * browser from following it.
   */
  const record = () =>
    window.addEventListener(
      "click",
      (event) => {
        prevented.push(event.defaultPrevented);
        event.preventDefault();
      },
      { once: true },
    );

  beforeEach(() => {
    assign = vi.fn<(url: string | URL) => void>();
    vi.spyOn(window.location, "assign").mockImplementation(assign);
    prevented = [];
    document.addEventListener("click", record);
  });

  afterEach(() => {
    document.removeEventListener("click", record);
  });

  function click(link: Element, init: MouseEventInit = {}) {
    link.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        ...init,
      }),
    );
  }

  /** GETs of single subscriptions made so far. */
  const oneGets = () =>
    fetchMock.mock.calls
      .filter(([, init]) => (init?.method ?? "GET") === "GET")
      .map(([url]) => idOf(new URL(String(url))))
      .filter((path) => path.startsWith("/subscriptions/"));

  const navigated = async () => {
    await vi.waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    return String(assign.mock.calls[0][0]);
  };

  /** Holds the answers to single subscriptions until the returned call. */
  function hold() {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const listed = respond;
    respond = async (url, init) => {
      if (idOf(url).startsWith("/subscriptions/")) await gate;
      return listed(url, init);
    };
    return release;
  }

  const requested = (times = 1) =>
    vi.waitFor(() => expect(oneGets().length).toBe(times));

  const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

  /** Adds a link of the page's own, outside the list. */
  function pageLink(href: string, target = "") {
    const link = document.createElement("a");
    link.href = href;
    if (target) link.target = target;
    document.body.append(link);
    return link;
  }

  it("keeps today's links in the page, so other clicks and copies still work", async () => {
    subscriptions = [withAccess(1)];
    const element = await mountSignedIn();
    const row = rows(element)[0];
    expect(fieldOf(row, "billing")!.getAttribute("href")).toBe(
      "https://shop.example.com/cart?sub_token=tok1",
    );
    expect(fieldOf(row, "modify")!.getAttribute("href")).toBe(
      "https://shop.example.com/cart?sub_token=tok1&cart=checkout",
    );
    expect(oneGets()).toEqual([]);
  });

  it("opens billing with a link fetched at the click, not the one loaded with the list", async () => {
    subscriptions = [withAccess(1, "old")];
    const element = await mountSignedIn();
    subscriptions = [withAccess(1, "new")];
    click(fieldOf(rows(element)[0], "billing")!);
    expect(await navigated()).toBe(
      "https://shop.example.com/cart?sub_access=new1",
    );
    expect(prevented).toEqual([true]);
    expect(oneGets()).toEqual(["/subscriptions/1"]);
    const init = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/subscriptions/1"),
    )![1]!;
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer t");
  });

  it("adds sub_cancel=true to the cancel link and keeps its other parameters", async () => {
    subscriptions = [withAccess(1)];
    const element = await mountSignedIn();
    click(fieldOf(rows(element)[0], "cancel")!);
    const url = new URL(await navigated());
    expect(url.searchParams.get("sub_access")).toBe("a1");
    expect(url.searchParams.get("sub_cancel")).toBe("true");
  });

  it("opens the items page with the fresh modification link", async () => {
    subscriptions = [withAccess(1)];
    const element = await mountSignedIn();
    click(fieldOf(rows(element)[0], "modify")!);
    expect(await navigated()).toBe(
      "https://shop.example.com/cart?sub_access=a1&cart=checkout",
    );
  });

  it("fetches again on every click, never from the cache", async () => {
    subscriptions = [withAccess(1, "first")];
    const element = await mountSignedIn();
    click(fieldOf(rows(element)[0], "billing")!);
    await navigated();
    subscriptions = [withAccess(1, "second")];
    click(fieldOf(rows(element)[0], "billing")!);
    await vi.waitFor(() => expect(assign).toHaveBeenCalledTimes(2));
    expect(String(assign.mock.calls[1][0])).toBe(
      "https://shop.example.com/cart?sub_access=second1",
    );
  });

  it.each([
    ["the request fails", () => json({}, 500)],
    [
      "the API cannot be reached",
      () => Promise.reject(new TypeError("Failed to fetch")),
    ],
  ])("uses today's link when %s", async (_name, answer) => {
    subscriptions = [withAccess(1)];
    const element = await mountSignedIn();
    const listed = respond;
    respond = (url, init) =>
      idOf(url).startsWith("/subscriptions/") ? answer() : listed(url, init);
    click(fieldOf(rows(element)[0], "cancel")!);
    const url = new URL(await navigated());
    expect(url.searchParams.get("sub_token")).toBe("tok1");
    expect(url.searchParams.get("sub_cancel")).toBe("true");
  });

  it("uses today's link when the fresh response has no such link", async () => {
    // sub() has no access links.
    const element = await mountSignedIn();
    click(fieldOf(rows(element)[0], "modify")!);
    expect(await navigated()).toBe(
      "https://shop.example.com/cart?sub_token=tok1&cart=checkout",
    );
  });

  it("uses today's link when the fresh link is not a web address", async () => {
    const element = await mountSignedIn();
    subscriptions = [
      sub(1, {
        _links: {
          ...(sub(1)._links as object),
          "fx:sub_access_url": { href: "javascript:alert(1)" },
        },
      }),
    ];
    click(fieldOf(rows(element)[0], "billing")!);
    expect(await navigated()).toBe(
      "https://shop.example.com/cart?sub_token=tok1",
    );
  });

  it("uses today's link without asking when the session changed elsewhere", async () => {
    subscriptions = [withAccess(1)];
    const element = await mountSignedIn();
    signedInSession("someone-else");
    click(fieldOf(rows(element)[0], "billing")!);
    expect(await navigated()).toBe(
      "https://shop.example.com/cart?sub_token=tok1",
    );
    expect(oneGets()).toEqual([]);
  });

  it("stays on the page when another customer signs in while the link loads", async () => {
    subscriptions = [withAccess(1)];
    const release = hold();
    const element = await mountSignedIn();
    const link = fieldOf(rows(element)[0], "billing")!;
    click(link);
    await requested();
    signedInSession("someone-else");
    release();
    await vi.waitFor(() => expect(link.hasAttribute("aria-busy")).toBe(false));
    expect(assign).not.toHaveBeenCalled();
  });

  it("stays on the page when the customer signs out here while the link loads", async () => {
    subscriptions = [withAccess(1)];
    const release = hold();
    const element = await mountSignedIn();
    const link = fieldOf(rows(element)[0], "cancel")!;
    click(link);
    await requested();
    await getClient({ base }).signOut();
    await vi.waitFor(() => expect(rows(element)).toHaveLength(0));
    release();
    await vi.waitFor(() => expect(link.hasAttribute("aria-busy")).toBe(false));
    expect(assign).not.toHaveBeenCalled();
  });

  /** Holds the answer to the sign-out request until the returned call. */
  function holdSignOut() {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const answer = respond;
    respond = async (url, init) => {
      if (init?.method === "DELETE") await gate;
      return answer(url, init);
    };
    return release;
  }

  it("never opens the fresh link for a click while a sign-out is in progress", async () => {
    subscriptions = [withAccess(1)];
    const release = holdSignOut();
    const element = await mountSignedIn();
    const signingOut = getClient({ base }).signOut();
    click(fieldOf(rows(element)[0], "billing")!);
    expect(await navigated()).toBe(
      "https://shop.example.com/cart?sub_token=tok1",
    );
    expect(oneGets()).toEqual([]);
    release();
    await signingOut;
  });

  it("stays on the page when a sign-out starts while the link loads", async () => {
    subscriptions = [withAccess(1)];
    const releaseLink = hold();
    const releaseSignOut = holdSignOut();
    const element = await mountSignedIn();
    const link = fieldOf(rows(element)[0], "billing")!;
    click(link);
    await requested();
    const signingOut = getClient({ base }).signOut();
    releaseLink();
    await vi.waitFor(() => expect(link.hasAttribute("aria-busy")).toBe(false));
    expect(assign).not.toHaveBeenCalled();
    releaseSignOut();
    await signingOut;
  });

  it("does not open the fresh link when a sign-out starts during the last check", async () => {
    subscriptions = [withAccess(1)];
    const release = hold();
    const element = await mountSignedIn();
    const link = fieldOf(rows(element)[0], "billing")!;
    click(link);
    await requested();
    const api = getClient({ base });
    const real = api.sessionKey.bind(api);
    // The session is read, and ends before the answer arrives.
    vi.spyOn(api, "sessionKey").mockImplementation(async () => {
      const key = await real();
      wipeCookies();
      return key;
    });
    release();
    await vi.waitFor(() => expect(link.hasAttribute("aria-busy")).toBe(false));
    expect(assign).not.toHaveBeenCalled();
  });

  it("opens the fresh link when an email link unloads nothing", async () => {
    subscriptions = [withAccess(1)];
    const release = hold();
    const element = await mountSignedIn();
    click(fieldOf(rows(element)[0], "billing")!);
    await requested();
    click(pageLink("mailto:help@example.com"));
    // Chromium sends this for a link it hands to another program.
    window.dispatchEvent(new Event("beforeunload"));
    release();
    expect(await navigated()).toBe(
      "https://shop.example.com/cart?sub_access=a1",
    );
  });

  it("asks again when an email link cancels the request", async () => {
    subscriptions = [withAccess(1)];
    const element = await mountSignedIn();
    const listed = respond;
    let fail!: () => void;
    respond = (url, init) =>
      idOf(url).startsWith("/subscriptions/") && oneGets().length === 1
        ? new Promise((_resolve, reject) => {
            fail = () => reject(new TypeError("Load failed"));
          })
        : listed(url, init);
    click(fieldOf(rows(element)[0], "billing")!);
    await requested();
    click(pageLink("mailto:help@example.com"));
    // WebKit cancels the request for a link it hands to another program.
    fail();
    expect(await navigated()).toBe(
      "https://shop.example.com/cart?sub_access=a1",
    );
    expect(oneGets()).toHaveLength(2);
  });

  it.each([
    ["the page's script handles itself", "preventDefault"],
    ["the page's script keeps to itself", "stopPropagation"],
  ] as const)(
    "drops the wait for a click on a link that %s",
    async (_name, method) => {
      subscriptions = [withAccess(1)];
      const release = hold();
      const element = await mountSignedIn();
      click(fieldOf(rows(element)[0], "billing")!);
      await requested();
      const link = pageLink("https://shop.example.com/cart?name=Mug&price=5");
      link.addEventListener("click", (event) => {
        event[method]();
        // Stops the test browser from following it.
        event.preventDefault();
      });
      click(link);
      release();
      await settled();
      expect(assign).not.toHaveBeenCalled();
    },
  );

  it("uses today's link when the store has ended the session", async () => {
    subscriptions = [withAccess(1)];
    const element = await mountSignedIn();
    respond = () => json({}, 401);
    click(fieldOf(rows(element)[0], "billing")!);
    expect(await navigated()).toBe(
      "https://shop.example.com/cart?sub_token=tok1",
    );
  });

  it("uses today's link when the fresh one takes over 10 seconds", async () => {
    subscriptions = [withAccess(1)];
    const element = await mountSignedIn();
    let started!: () => void;
    const request = new Promise<void>((resolve) => (started = resolve));
    respond = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("x", "AbortError")),
        );
        started();
      });
    vi.useFakeTimers({
      toFake: ["Date", "setTimeout", "clearTimeout"],
      now: NOW,
    });
    click(fieldOf(rows(element)[0], "billing")!);
    await request;
    await vi.advanceTimersByTimeAsync(9_900);
    expect(assign).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(assign.mock.calls).toEqual([
      ["https://shop.example.com/cart?sub_token=tok1"],
    ]);
  });

  it("gives up after 10 seconds in all, also after an email link", async () => {
    subscriptions = [withAccess(1)];
    const element = await mountSignedIn();
    respond = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("x", "AbortError")),
        );
      });
    vi.useFakeTimers({
      toFake: ["Date", "setTimeout", "clearTimeout", "performance"],
      now: NOW,
    });
    click(fieldOf(rows(element)[0], "billing")!);
    await vi.advanceTimersByTimeAsync(6_000);
    click(pageLink("mailto:help@example.com"));
    await vi.advanceTimersByTimeAsync(4_200);
    expect(assign.mock.calls).toEqual([
      ["https://shop.example.com/cart?sub_token=tok1"],
    ]);
  });

  it("marks the link busy while its fresh URL loads", async () => {
    subscriptions = [withAccess(1)];
    const release = hold();
    const element = await mountSignedIn();
    const link = fieldOf(rows(element)[0], "billing")!;
    expect(link.hasAttribute("aria-busy")).toBe(false);
    click(link);
    expect(link.getAttribute("aria-busy")).toBe("true");
    release();
    await navigated();
    expect(link.hasAttribute("aria-busy")).toBe(false);
  });

  it("follows the last link clicked when another one is still loading", async () => {
    subscriptions = [withAccess(1), withAccess(2)];
    const release = hold();
    const element = await mountSignedIn();
    const first = fieldOf(rows(element)[0], "cancel")!;
    click(first);
    await requested();
    click(fieldOf(rows(element)[1], "billing")!);
    await requested(2);
    expect(first.hasAttribute("aria-busy")).toBe(false);
    release();
    expect(await navigated()).toBe(
      "https://shop.example.com/cart?sub_access=a2",
    );
    await settled();
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "clicks another link",
      () => click(pageLink("https://shop.example.com/home")),
    ],
    [
      "clicks a link for the top window",
      () => click(pageLink("https://shop.example.com/home", "_top")),
    ],
    ["reloads the page with a link", () => click(pageLink(location.href))],
    [
      "leaves the page another way",
      () => window.dispatchEvent(new Event("beforeunload")),
    ],
    ["has left the page", () => window.dispatchEvent(new Event("pagehide"))],
    [
      "moves on through Astro's client router",
      () => document.dispatchEvent(new Event("astro:before-preparation")),
    ],
  ])("does not navigate when the customer %s meanwhile", async (_name, act) => {
    subscriptions = [withAccess(1)];
    const release = hold();
    const element = await mountSignedIn();
    const link = fieldOf(rows(element)[0], "cancel")!;
    click(link);
    await requested();
    act();
    release();
    await settled();
    expect(assign).not.toHaveBeenCalled();
    expect(link.hasAttribute("aria-busy")).toBe(false);
  });

  it.each([
    ["to a place on this page", () => pageLink("#top")],
    [
      "that opens another window",
      () => pageLink("https://shop.example.com/help", "_blank"),
    ],
    ["to an email address", () => pageLink("mailto:help@example.com")],
  ])("still navigates after a click on a link %s", async (_name, make) => {
    subscriptions = [withAccess(1)];
    const release = hold();
    const element = await mountSignedIn();
    click(fieldOf(rows(element)[0], "billing")!);
    await requested();
    click(make());
    release();
    expect(await navigated()).toBe(
      "https://shop.example.com/cart?sub_access=a1",
    );
  });

  it("opens the fresh link on a page with Foxy's cart script", async () => {
    // The script prevents clicks on the store's cart links, to open them in
    // its sidecart, except on links with this attribute.
    const sidecart = (event: Event) => {
      const link = (event.target as Element).closest('a[href*="/cart"]');
      if (link && !link.hasAttribute("data-fc-sidecart-bypass")) {
        event.preventDefault();
      }
    };
    document.body.addEventListener("click", sidecart);
    try {
      subscriptions = [withAccess(1)];
      const element = await mountSignedIn();
      for (const [name, times] of [
        ["billing", 1],
        ["cancel", 2],
        ["modify", 3],
      ] as const) {
        click(fieldOf(rows(element)[0], name)!);
        await vi.waitFor(() => expect(assign).toHaveBeenCalledTimes(times));
        expect(String(assign.mock.calls[times - 1][0])).toContain(
          "sub_access=a1",
        );
      }
    } finally {
      document.body.removeEventListener("click", sidecart);
    }
  });

  it("lets a handler of the page prevent the click", async () => {
    subscriptions = [withAccess(1)];
    const element = await mountSignedIn();
    const refuse = (event: Event) => event.preventDefault();
    document.addEventListener("click", refuse);
    try {
      click(fieldOf(rows(element)[0], "cancel")!);
    } finally {
      document.removeEventListener("click", refuse);
    }
    await settled();
    expect(oneGets()).toEqual([]);
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([
    ["Ctrl", { ctrlKey: true }],
    ["Cmd", { metaKey: true }],
    ["Shift", { shiftKey: true }],
    ["Alt", { altKey: true }],
    ["the middle button", { button: 1 }],
  ])("leaves a click with %s to the browser", async (_name, init) => {
    subscriptions = [withAccess(1)];
    const element = await mountSignedIn();
    click(fieldOf(rows(element)[0], "billing")!, init);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(prevented).toEqual([false]);
    expect(oneGets()).toEqual([]);
    expect(assign).not.toHaveBeenCalled();
  });

  it("starts one request for a double click", async () => {
    subscriptions = [withAccess(1)];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const listed = respond;
    respond = async (url, init) => {
      if (idOf(url).startsWith("/subscriptions/")) await gate;
      return listed(url, init);
    };
    const element = await mountSignedIn();
    const link = fieldOf(rows(element)[0], "billing")!;
    click(link);
    click(link);
    await vi.waitFor(() => expect(oneGets().length).toBe(1));
    expect(prevented).toEqual([true, true]);
    release();
    await navigated();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(oneGets().length).toBe(1);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("does not navigate when the element is removed while the link loads", async () => {
    subscriptions = [withAccess(1)];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const listed = respond;
    respond = async (url, init) => {
      if (idOf(url).startsWith("/subscriptions/")) {
        await gate;
        if (init?.signal?.aborted) throw new DOMException("x", "AbortError");
      }
      return listed(url, init);
    };
    const element = await mountSignedIn();
    click(fieldOf(rows(element)[0], "billing")!);
    await vi.waitFor(() => expect(oneGets().length).toBe(1));
    const call = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/subscriptions/1"),
    )!;
    element.remove();
    expect(call[1]?.signal?.aborted).toBe(true);
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(assign).not.toHaveBeenCalled();
  });

  describe("with a target", () => {
    const TARGET_ROW = withRow(
      '<li><a data-foxy-field="billing" target="_blank">Billing</a></li>',
    );

    function fakeWindow() {
      return {
        opener: window as unknown,
        closed: false,
        location: { href: "" },
      };
    }

    it("opens the window during the click, without an opener, then sends it to the fresh link", async () => {
      subscriptions = [withAccess(1)];
      const popup = fakeWindow();
      const open = vi
        .spyOn(window, "open")
        .mockImplementation(() => popup as unknown as Window);
      const element = await mountSignedIn({}, { default: TARGET_ROW });
      click(fieldOf(rows(element)[0], "billing")!);
      expect(open).toHaveBeenCalledWith("", "_blank");
      expect(popup.opener).toBeNull();
      expect(prevented).toEqual([true]);
      await vi.waitFor(() =>
        expect(popup.location.href).toBe(
          "https://shop.example.com/cart?sub_access=a1",
        ),
      );
      expect(assign).not.toHaveBeenCalled();
    });

    it("sends the window to today's link when the request fails", async () => {
      subscriptions = [withAccess(1)];
      const popup = fakeWindow();
      vi.spyOn(window, "open").mockImplementation(
        () => popup as unknown as Window,
      );
      const element = await mountSignedIn({}, { default: TARGET_ROW });
      const listed = respond;
      respond = (url, init) =>
        idOf(url).startsWith("/subscriptions/")
          ? json({}, 500)
          : listed(url, init);
      click(fieldOf(rows(element)[0], "billing")!);
      await vi.waitFor(() =>
        expect(popup.location.href).toBe(
          "https://shop.example.com/cart?sub_token=tok1",
        ),
      );
    });

    it("sends the window to today's link when this page is left first", async () => {
      subscriptions = [withAccess(1)];
      const popup = fakeWindow();
      vi.spyOn(window, "open").mockImplementation(
        () => popup as unknown as Window,
      );
      hold();
      const element = await mountSignedIn({}, { default: TARGET_ROW });
      click(fieldOf(rows(element)[0], "billing")!);
      await requested();
      window.dispatchEvent(new Event("pagehide"));
      expect(popup.location.href).toBe(
        "https://shop.example.com/cart?sub_token=tok1",
      );
    });

    it("never sends the window to the fresh link when the customer signs out first", async () => {
      subscriptions = [withAccess(1)];
      const popup = fakeWindow();
      vi.spyOn(window, "open").mockImplementation(
        () => popup as unknown as Window,
      );
      const release = hold();
      const element = await mountSignedIn({}, { default: TARGET_ROW });
      click(fieldOf(rows(element)[0], "billing")!);
      await requested();
      await getClient({ base }).signOut();
      release();
      await vi.waitFor(() =>
        expect(popup.location.href).toBe(
          "https://shop.example.com/cart?sub_token=tok1",
        ),
      );
    });

    it("fills each window when two links are clicked", async () => {
      subscriptions = [withAccess(1), withAccess(2)];
      const popups = [fakeWindow(), fakeWindow()];
      let next = 0;
      vi.spyOn(window, "open").mockImplementation(
        () => popups[next++] as unknown as Window,
      );
      const release = hold();
      const element = await mountSignedIn({}, { default: TARGET_ROW });
      click(fieldOf(rows(element)[0], "billing")!);
      click(fieldOf(rows(element)[1], "billing")!);
      release();
      await vi.waitFor(() =>
        expect(popups.map((popup) => popup.location.href)).toEqual([
          "https://shop.example.com/cart?sub_access=a1",
          "https://shop.example.com/cart?sub_access=a2",
        ]),
      );
    });

    it("follows the page's default target when the link has none", async () => {
      subscriptions = [withAccess(1)];
      const popup = fakeWindow();
      const open = vi
        .spyOn(window, "open")
        .mockImplementation(() => popup as unknown as Window);
      const defaults = document.createElement("base");
      defaults.target = "_blank";
      document.head.append(defaults);
      try {
        const element = await mountSignedIn();
        click(fieldOf(rows(element)[0], "billing")!);
        expect(open).toHaveBeenCalledWith("", "_blank");
        await vi.waitFor(() =>
          expect(popup.location.href).toBe(
            "https://shop.example.com/cart?sub_access=a1",
          ),
        );
        expect(assign).not.toHaveBeenCalled();
      } finally {
        defaults.remove();
      }
    });

    it("leaves the click to the browser when the window cannot be opened", async () => {
      subscriptions = [withAccess(1)];
      vi.spyOn(window, "open").mockImplementation(() => null);
      const element = await mountSignedIn({}, { default: TARGET_ROW });
      click(fieldOf(rows(element)[0], "billing")!);
      expect(prevented).toEqual([false]);
      expect(oneGets()).toEqual([]);
    });
  });
});

describe("foxy-astro-subscriptions: editing", () => {
  it("offers Edit only on active subscriptions with a usable id", async () => {
    subscriptions = [
      sub(1),
      sub(2, { is_active: false }),
      sub(3, { _links: { self: { href: "nonsense" } } }),
    ];
    const element = await mountSignedIn();
    const [active, noId, inactive] = rows(element);
    expect(fieldOf(active, "edit")).not.toBeNull();
    expect(fieldOf(noId, "edit")).toBeNull();
    expect(fieldOf(inactive, "edit")).toBeNull();
  });

  it("opens a form with the allowed frequencies and a date input limited by the rules", async () => {
    portalSettings = settingsWith(ALL_FREQUENCIES, [
      { jsonata_query: "*", min: "1w", max: "1y" },
    ]);
    const element = await mountSignedIn();
    const form = await openEdit(element);
    expect(rows(element)[0].contains(form)).toBe(true);
    const options = [...frequency(element).options].map((o) => [
      o.value,
      o.textContent,
    ]);
    expect(options).toEqual([
      ["1w", "Every week"],
      ["2w", "Every 2 weeks"],
      ["1m", "Every month"],
      [".5m", "Twice a month"],
    ]);
    expect(frequency(element).value).toBe("1m");
    expect(nextDate(element).type).toBe("date");
    expect(nextDate(element).value).toBe("2030-02-10");
    expect(nextDate(element).min).toBe("2030-01-09");
    // 1y counts as 365 days: 2031-01-01 at noon is the limit.
    expect(nextDate(element).max).toBe("2031-01-01");
    expect(element.querySelector("label[for]")).not.toBeNull();
  });

  it.each([
    ["2030-02-10T00:00:00-0500", "2030-02-10"],
    ["2030-02-10T23:30:00-05:00", "2030-02-10"],
    ["2030-02-10T23:30:00+09:00", "2030-02-10"],
  ])(
    "takes the calendar date of %s from the text, not from a time zone shift",
    async (raw, expected) => {
      subscriptions = [sub(1, { next_transaction_date: raw })];
      portalSettings = settingsWith(undefined, true);
      const element = await mountSignedIn();
      await openEdit(element);
      expect(nextDate(element).value).toBe(expected);
    },
  );

  it("has no frequency select when no frequency is allowed", async () => {
    portalSettings = settingsWith([], true);
    const element = await mountSignedIn();
    await openEdit(element);
    expect(element.querySelector('[data-foxy="frequency"]')).toBeNull();
    expect(nextDate(element)).not.toBeNull();
    expect(nextDate(element).min).toBe("");
    expect(nextDate(element).max).toBe("");
  });

  it("has no date input when the date cannot be changed", async () => {
    portalSettings = settingsWith(ALL_FREQUENCIES, false);
    const element = await mountSignedIn();
    await openFrequencyOnly(element);
    expect(element.querySelector('[data-foxy="next-date"]')).toBeNull();
    expect(frequency(element)).not.toBeNull();
  });

  it("keeps the current frequency in the list when the rules do not name it", async () => {
    subscriptions = [sub(1, { frequency: "3m" })];
    const element = await mountSignedIn();
    await openEdit(element);
    expect(frequency(element).value).toBe("3m");
    expect(frequency(element).options[0].textContent).toBe("Every 3 months");
  });

  it("says so when the store lets nothing be changed", async () => {
    portalSettings = settingsWith([], false);
    const element = await mountSignedIn();
    fieldOf(rows(element)[0], "edit")!.click();
    await vi.waitFor(() =>
      expect(live(element)).toBe(L.subscriptionNotEditable),
    );
    expect(element.querySelector("form")).toBeNull();
  });

  it("applies a rule only to the subscriptions its query matches", async () => {
    portalSettings = settingsWith(
      [{ jsonata_query: 'frequency = "1w"', values: ["2w"] }],
      false,
    );
    subscriptions = [sub(1, { frequency: "1w" }), sub(2)];
    const element = await mountSignedIn();
    await openFrequencyOnly(element, 0);
    expect([...frequency(element).options].map((o) => o.value)).toEqual([
      "1w",
      "2w",
    ]);
    fieldOf(rows(element)[1], "edit")!.click();
    await vi.waitFor(() =>
      expect(live(element)).toBe(L.subscriptionNotEditable),
    );
  });

  it("closes the form with Close and when another row is edited", async () => {
    subscriptions = [sub(1), sub(2)];
    const element = await mountSignedIn();
    await openEdit(element, 0);
    $(element, "edit-close").click();
    expect(element.querySelector("form")).toBeNull();

    await openEdit(element, 0);
    fieldOf(rows(element)[1], "edit")!.click();
    await vi.waitFor(() =>
      expect(rows(element)[1].querySelector("form")).not.toBeNull(),
    );
    expect(element.querySelectorAll("form").length).toBe(1);
    expect(rows(element)[0].querySelector("form")).toBeNull();
  });

  it("closes the form when Edit is clicked again", async () => {
    const element = await mountSignedIn();
    await openEdit(element);
    fieldOf(rows(element)[0], "edit")!.click();
    await vi.waitFor(() => expect(element.querySelector("form")).toBeNull());
  });
});

describe("foxy-astro-subscriptions: markup with only the required hooks", () => {
  it("works with only the required hooks", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    subscriptions = [sub(1), sub(2, { is_active: false })];
    const element = await mountSignedIn(
      {},
      { default: withRow('<li><b data-foxy-field="status"></b></li>') },
    );
    expect(rows(element).map((row) => textOf(row, "status"))).toEqual([
      L.subscriptionActive,
      L.subscriptionInactive,
    ]);
    expect(element.hidden).toBe(false);
    expect(error).not.toHaveBeenCalled();
  });

  it("edits without the optional form hooks", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const element = await mountSignedIn(
      {},
      {
        default: withRow(
          '<li><button type="button" data-foxy-field="edit">Edit</button></li>',
          '<template data-foxy="edit-form"><form data-foxy-form="subscription"><select data-foxy="frequency"></select><button type="submit">Save</button></form></template>',
        ),
      },
    );
    fieldOf(rows(element)[0], "edit")!.click();
    await vi.waitFor(() =>
      expect(element.querySelector("form")).not.toBeNull(),
    );
    const form = element.querySelector("form")!;
    expect(frequency(element).value).toBe("1m");
    frequency(element).value = "2w";
    submit(form);
    await vi.waitFor(() => expect(patches.length).toBe(1));
    expect(patches[0]).toEqual({
      path: "/subscriptions/1",
      body: { frequency: "2w" },
    });
    expect(error).not.toHaveBeenCalled();
  });
});

describe("foxy-astro-subscriptions: saving", () => {
  it("sends only the frequency when only it changed", async () => {
    const element = await mountSignedIn();
    const form = await openEdit(element);
    frequency(element).value = "2w";
    submit(form);
    await vi.waitFor(() => expect(patches.length).toBe(1));
    expect(patches[0]).toEqual({
      path: "/subscriptions/1",
      body: { frequency: "2w" },
    });
  });

  it("sends only the date, as YYYY-MM-DD, when only it changed", async () => {
    const element = await mountSignedIn();
    const form = await openEdit(element);
    nextDate(element).value = "2030-03-04";
    submit(form);
    await vi.waitFor(() => expect(patches.length).toBe(1));
    expect(patches[0].body).toEqual({ next_transaction_date: "2030-03-04" });
  });

  it("sends both when both changed", async () => {
    const element = await mountSignedIn();
    const form = await openEdit(element);
    frequency(element).value = ".5m";
    nextDate(element).value = "2030-03-04";
    submit(form);
    await vi.waitFor(() => expect(patches.length).toBe(1));
    expect(patches[0].body).toEqual({
      frequency: ".5m",
      next_transaction_date: "2030-03-04",
    });
  });

  it("sends nothing and says so when nothing changed", async () => {
    const element = await mountSignedIn();
    const form = await openEdit(element);
    submit(form);
    expect(live(element)).toBe(L.nothingToSave);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(patches.length).toBe(0);
  });

  it("does not send an unchanged date that the rules would now reject", async () => {
    // The subscription's current date is one the rule forbids; changing only
    // the frequency must still work.
    portalSettings = settingsWith(ALL_FREQUENCIES, [
      { jsonata_query: "*", disallowed_dates: ["2030-02-10"] },
    ]);
    const element = await mountSignedIn();
    const form = await openEdit(element);
    frequency(element).value = "2w";
    submit(form);
    await vi.waitFor(() => expect(patches.length).toBe(1));
    expect(patches[0].body).toEqual({ frequency: "2w" });
  });

  it.each([
    ["a disallowed date", "2030-03-01", { disallowed_dates: ["2030-03-01"] }],
    [
      "a date inside a disallowed range",
      "2030-03-02",
      { disallowed_dates: ["2030-03-01..2030-03-05"] },
    ],
    ["a date too soon", "2030-01-08", { min: "1w" }],
    ["a date too late", "2031-01-02", { max: "1y" }],
    // 2030-03-05 is a Tuesday; only Mondays and Sundays (as 7) are allowed.
    [
      "a wrong weekday",
      "2030-03-05",
      { allowed_days: { type: "day", days: [1, 7] } },
    ],
    [
      "a wrong day of the month",
      "2030-03-05",
      { allowed_days: { type: "month", days: [1, 15] } },
    ],
  ])(
    "sends nothing for %s and shows the date message",
    async (_name, value, rule) => {
      portalSettings = settingsWith(ALL_FREQUENCIES, [
        { jsonata_query: "*", ...rule },
      ]);
      const element = await mountSignedIn();
      const form = await openEdit(element);
      nextDate(element).value = value;
      submit(form);
      expect($(element, "next-date-error").textContent).toBe(L.dateNotAllowed);
      expect($(element, "next-date-error").hidden).toBe(false);
      expect(nextDate(element).getAttribute("aria-invalid")).toBe("true");
      expect(live(element)).toBe(L.dateNotAllowed);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(patches.length).toBe(0);
    },
  );

  it("accepts a Sunday when the rule lists day 7", async () => {
    portalSettings = settingsWith(ALL_FREQUENCIES, [
      { jsonata_query: "*", allowed_days: { type: "day", days: [7] } },
    ]);
    const element = await mountSignedIn();
    const form = await openEdit(element);
    // 2030-03-03 is a Sunday.
    nextDate(element).value = "2030-03-03";
    submit(form);
    await vi.waitFor(() => expect(patches.length).toBe(1));
    expect(patches[0].body).toEqual({ next_transaction_date: "2030-03-03" });
  });

  it("asks for a date when the field is emptied", async () => {
    const element = await mountSignedIn();
    const form = await openEdit(element);
    nextDate(element).value = "";
    submit(form);
    expect($(element, "next-date-error").textContent).toBe(L.dateRequired);
    expect(patches.length).toBe(0);
  });

  it("clears the date message once the date is valid", async () => {
    const element = await mountSignedIn();
    const form = await openEdit(element);
    nextDate(element).value = "2029-01-01";
    submit(form);
    expect($(element, "next-date-error").hidden).toBe(false);
    nextDate(element).value = "2030-03-04";
    submit(form);
    expect($(element, "next-date-error").hidden).toBe(true);
    expect(nextDate(element).hasAttribute("aria-invalid")).toBe(false);
    await vi.waitFor(() => expect(patches.length).toBe(1));
  });

  it("refuses a frequency the rules do not list", async () => {
    const element = await mountSignedIn();
    const form = await openEdit(element);
    const option = document.createElement("option");
    option.value = "5y";
    frequency(element).append(option);
    frequency(element).value = "5y";
    submit(form);
    expect(live(element)).toBe(L.frequencyNotAllowed);
    expect($(element, "frequency-error").textContent).toBe(
      L.frequencyNotAllowed,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(patches.length).toBe(0);
  });

  it("reloads the list fresh after a save and shows the new values", async () => {
    document.documentElement.lang = "en-US";
    const element = await mountSignedIn();
    const form = await openEdit(element);
    frequency(element).value = "2w";
    submit(form);
    await vi.waitFor(() => expect(live(element)).toBe(L.subscriptionSaved));
    expect(gets().length).toBe(2);
    expect(textOf(rows(element)[0], "frequency")).toBe("Every 2 weeks");
    expect(element.querySelector("form")).toBeNull();
    expect(rows(element).length).toBe(1);
  });

  it("allows one save at a time", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const element = await mountSignedIn();
    const form = await openEdit(element);
    const normal = respond;
    respond = async (url, init) => {
      if (init?.method === "PATCH") await gate;
      return normal(url, init);
    };
    frequency(element).value = "2w";
    submit(form);
    await vi.waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([, i]) => i?.method === "PATCH").length,
      ).toBe(1),
    );
    submit(form);
    release();
    await vi.waitFor(() => expect(live(element)).toBe(L.subscriptionSaved));
    expect(patches.length).toBe(1);
  });

  it("shows the server's message for a 400, as text", async () => {
    const element = await mountSignedIn();
    const form = await openEdit(element);
    const message = 'Frequency <b onclick="x()">not allowed</b>';
    const normal = respond;
    respond = (url, init) =>
      init?.method === "PATCH"
        ? json({ _embedded: { "fx:errors": [{ message }] } }, 400)
        : normal(url, init);
    frequency(element).value = "2w";
    submit(form);
    await vi.waitFor(() => expect(live(element)).toBe(message));
    expect(element.querySelector("[data-foxy-live] b")).toBeNull();
    // The form stays open for another try.
    expect(element.querySelector("form")).not.toBeNull();
  });

  it("uses the label when a 400 comes without a message", async () => {
    const element = await mountSignedIn();
    const form = await openEdit(element);
    const normal = respond;
    respond = (url, init) =>
      init?.method === "PATCH" ? json({}, 400) : normal(url, init);
    nextDate(element).value = "2030-03-04";
    submit(form);
    await vi.waitFor(() => expect(live(element)).toBe(L.subscriptionNotSaved));
  });

  it("shows the network message when the save cannot reach the API", async () => {
    const element = await mountSignedIn();
    const form = await openEdit(element);
    const normal = respond;
    respond = (url, init) => {
      if (init?.method === "PATCH") throw new TypeError("offline");
      return normal(url, init);
    };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    frequency(element).value = "2w";
    submit(form);
    await vi.waitFor(() => expect(live(element)).toBe(L.networkError));
  });

  it("keeps the saved message and says the list could not be reloaded", async () => {
    const element = await mountSignedIn();
    const form = await openEdit(element);
    const normal = respond;
    respond = (url, init) =>
      idOf(url) === "/subscriptions" && init?.method === "GET"
        ? json({}, 500)
        : normal(url, init);
    frequency(element).value = "2w";
    submit(form);
    await vi.waitFor(() =>
      expect(live(element)).toBe(
        `${L.subscriptionSaved} ${L.subscriptionsLoadFailed}`,
      ),
    );
    expect(element.querySelector("form")).toBeNull();
  });
});

describe("foxy-astro-subscriptions: sessions", () => {
  it("stays hidden, empty and makes no request when signed out", async () => {
    const element = await mount();
    await revealed(element);
    expect(element.hidden).toBe(true);
    expect(rows(element).length).toBe(0);
    expect($(element, "empty").hidden).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("removes every row on sign-out", async () => {
    const element = await mountSignedIn();
    expect(rows(element).length).toBe(1);
    wipeCookies();
    document.dispatchEvent(new Event("foxy:signout"));
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    expect(rows(element).length).toBe(0);
  });

  it("never shows the previous customer's subscriptions while the next ones load", async () => {
    const element = await mountSignedIn();
    expect(rows(element).length).toBe(1);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    subscriptions = [sub(7), sub(8)];
    const normal = respond;
    respond = async (url, init) => {
      if (idOf(url) === "/subscriptions") await gate;
      return normal(url, init);
    };
    wipeCookies();
    signedInSession("other");
    document.dispatchEvent(new Event("foxy:signin"));
    expect(rows(element).length).toBe(0);
    release();
    await vi.waitFor(() => expect(rows(element).length).toBe(2));
  });

  it("clears and hides, and sends nothing, when another customer signed in elsewhere before a save", async () => {
    const element = await mountSignedIn();
    const form = await openEdit(element);
    frequency(element).value = "2w";
    // Another tab signs someone else in: no event reaches this document.
    wipeCookies();
    signedInSession("other");
    submit(form);
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    expect(rows(element).length).toBe(0);
    expect(patches.length).toBe(0);
    expect(element.querySelector("form")).toBeNull();
  });

  it("clears and hides, and does not reload, when the session changes while the save runs", async () => {
    const element = await mountSignedIn();
    const form = await openEdit(element);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const normal = respond;
    respond = async (url, init) => {
      if (init?.method === "PATCH") await gate;
      return normal(url, init);
    };
    frequency(element).value = "2w";
    submit(form);
    await vi.waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([, i]) => i?.method === "PATCH").length,
      ).toBe(1),
    );
    wipeCookies();
    signedInSession("other");
    release();
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    expect(rows(element).length).toBe(0);
    expect(gets().length).toBe(1);
  });

  it("shows nothing when the session changes elsewhere while the list loads", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const normal = respond;
    respond = async (url, init) => {
      if (idOf(url) === "/subscriptions") await gate;
      return normal(url, init);
    };
    signedInSession();
    const element = await mount();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    wipeCookies();
    signedInSession("other");
    release();
    await revealed(element);
    expect(element.hidden).toBe(true);
    expect(rows(element).length).toBe(0);
  });

  it("shows nothing when the session changes elsewhere while the list reloads after a save", async () => {
    const element = await mountSignedIn();
    const form = await openEdit(element);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const normal = respond;
    respond = async (url, init) => {
      if (idOf(url) === "/subscriptions" && init?.method === "GET") {
        await gate;
      }
      return normal(url, init);
    };
    frequency(element).value = "2w";
    submit(form);
    await vi.waitFor(() => expect(gets().length).toBe(2));
    wipeCookies();
    signedInSession("other");
    release();
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    expect(rows(element).length).toBe(0);
    expect(live(element)).toBe("");
  });

  it("clears and hides when the session changes before the form opens", async () => {
    const element = await mountSignedIn();
    wipeCookies();
    signedInSession("other");
    fieldOf(rows(element)[0], "edit")!.click();
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    expect(rows(element).length).toBe(0);
  });

  it("shows nothing after a save when the customer signs out meanwhile", async () => {
    const element = await mountSignedIn();
    const form = await openEdit(element);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const normal = respond;
    respond = async (url, init) => {
      if (init?.method === "PATCH") await gate;
      return normal(url, init);
    };
    frequency(element).value = "2w";
    submit(form);
    await vi.waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([, i]) => i?.method === "PATCH").length,
      ).toBe(1),
    );
    wipeCookies();
    document.dispatchEvent(new Event("foxy:signout"));
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(rows(element).length).toBe(0);
    expect(element.hidden).toBe(true);
    expect(live(element)).toBe("");
  });

  it("announces the load-failure label and shows no rows when the load fails", async () => {
    respond = () =>
      json({ _embedded: { "fx:errors": [{ message: "x" }] } }, 500);
    const element = await mountSignedIn();
    expect(live(element)).toBe(L.subscriptionsLoadFailed);
    expect(rows(element).length).toBe(0);
    expect($(element, "empty").hidden).toBe(true);
    expect(element.hidden).toBe(false);
  });

  it("hides itself when the API says the session is not valid", async () => {
    respond = () =>
      json({ _embedded: { "fx:errors": [{ message: "no" }] } }, 401);
    const element = await mountSignedIn();
    expect(element.hidden).toBe(true);
  });

  it("shows nothing and logs no error when disconnected during the request", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    respond = async (_url, init) => {
      await gate;
      if (init?.signal?.aborted) throw new DOMException("x", "AbortError");
      return json({ _embedded: { "fx:subscriptions": subscriptions } });
    };
    signedInSession();
    const element = await mount();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const signal = fetchMock.mock.calls[0][1]?.signal;
    element.remove();
    expect(signal?.aborted).toBe(true);
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(rows(element).length).toBe(0);
    expect(error).not.toHaveBeenCalled();
  });

  it("is safe to connect twice: one request, one click handler", async () => {
    const element = await mountSignedIn();
    (element as FoxySubscriptions).connectedCallback();
    await Promise.resolve();
    expect(gets().length).toBe(1);
    fieldOf(rows(element)[0], "edit")!.click();
    await vi.waitFor(() =>
      expect(element.querySelector("form")).not.toBeNull(),
    );
    expect(element.querySelectorAll("form").length).toBe(1);
  });
});
