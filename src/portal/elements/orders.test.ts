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
import OrderHistory from "../components/OrderHistory.astro";
import { defaultLabels as L } from "../labels";
import { exampleSlot } from "../../../test/example-slot";
import { FoxyOrders } from "./orders";

const NOW = new Date("2030-01-01T00:00:00.000Z");

let container: AstroContainer;
let baseCount = 0;
let base: string;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
/** The orders the fake API holds, newest first. */
let orders: Array<Record<string, unknown>>;
/** Lets a test change how the fake API answers. */
let respond: (url: URL, init?: RequestInit) => Response | Promise<Response>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function order(n: number, extra: Record<string, unknown> = {}) {
  return {
    id: 1000 + n,
    display_id: 500 + n,
    transaction_date: "2029-12-15T10:30:00-08:00",
    total_order: 12.5,
    currency_code: "USD",
    status: "completed",
    _links: { "fx:receipt": { href: `https://shop.example.com/r/${n}` } },
    ...extra,
  };
}

function page(url: URL) {
  const limit = Number(url.searchParams.get("limit"));
  const offset = Number(url.searchParams.get("offset"));
  const slice = orders.slice(offset, offset + limit);
  return {
    total_items: orders.length,
    returned_items: slice.length,
    offset,
    limit,
    _embedded: { "fx:transactions": slice },
  };
}

/** Paths and query strings of the GETs made so far. */
function queries() {
  return fetchMock.mock.calls.map(([url]) => {
    const parsed = new URL(String(url));
    return {
      path: parsed.pathname.replace("/s/customer", ""),
      query: Object.fromEntries(parsed.searchParams),
    };
  });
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
  slots?: Record<string, string>,
) {
  const html = await container.renderToString(OrderHistory, {
    props: { store: "shop.example.com", ...props },
    slots: { default: exampleSlot("OrderHistory"), ...slots },
  });
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const script of template.content.querySelectorAll("script")) {
    script.remove();
  }
  const element = template.content.querySelector("foxy-astro-orders");
  if (!element) throw new Error("No foxy-astro-orders in the markup.");
  return element;
}

async function mount(
  props: Record<string, unknown> = {},
  slots?: Record<string, string>,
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
const withRow = (row: string) =>
  `<ul data-foxy="rows"></ul><template data-foxy="row">${row}</template>`;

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

async function revealed(element: Element) {
  await vi.waitFor(() =>
    expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
  );
}

async function mountSignedIn(
  props: Record<string, unknown> = {},
  slots?: Record<string, string>,
) {
  signedInSession();
  const element = await mount(props, slots);
  await revealed(element);
  return element;
}

beforeAll(async () => {
  container = await AstroContainer.create();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  base = `https://orders-${++baseCount}.example.com/s/customer`;
  orders = [order(1), order(2)];
  respond = (url) => json(page(url));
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

describe("OrderHistory markup", () => {
  it("renders cloaked and hidden, with the tag, base, page size and a row template", async () => {
    const element = await rendered({ pageSize: 5 });
    expect(element.tagName.toLowerCase()).toBe("foxy-astro-orders");
    expect(element.hasAttribute("data-foxy-cloak")).toBe(true);
    expect(element.hasAttribute("hidden")).toBe(true);
    expect(element.getAttribute("base")).toBe(
      "https://shop.example.com/s/customer",
    );
    expect(element.getAttribute("page-size")).toBe("5");
    const template = $<HTMLTemplateElement>(element, "row");
    expect(template.tagName).toBe("TEMPLATE");
    for (const name of ["id", "date", "total", "status", "items", "receipt"]) {
      expect(
        template.content.querySelector(`[data-foxy-field="${name}"]`),
      ).not.toBeNull();
    }
    expect($(element, "rows")).not.toBeNull();
    expect($(element, "rows").children.length).toBe(0);
    expect($(element, "more").hasAttribute("hidden")).toBe(true);
    expect($(element, "empty").textContent?.trim()).toBe(
      "You have no orders yet.",
    );
  });

  it("passes the labels prop to the element", async () => {
    const element = await rendered({ labels: { loadMore: "More please" } });
    expect(JSON.parse(element.getAttribute("labels")!)).toEqual({
      loadMore: "More please",
    });
  });

  it("renders the site's markup as given", async () => {
    const element = await rendered(
      {},
      {
        default: withRow('<li class="mine"><b data-foxy-field="id"></b></li>'),
      },
    );
    const first = element.querySelector('template[data-foxy="row"]')!;
    expect(first.innerHTML).toContain('class="mine"');
  });
});

describe("foxy-astro-orders: listing orders", () => {
  it("requests the first page, newest first, and renders a row per order", async () => {
    // Pinned: with no page language, the total is formatted in the machine's locale.
    document.documentElement.lang = "en-US";
    const element = await mountSignedIn({ pageSize: 10 });
    expect(queries()).toEqual([
      {
        path: "/transactions",
        query: {
          limit: "10",
          offset: "0",
          order: "transaction_date desc",
          zoom: "items",
        },
      },
    ]);
    const list = rows(element);
    expect(list.length).toBe(2);
    expect(fieldOf(list[0], "id")!.textContent).toBe("501");
    expect(fieldOf(list[0], "total")!.textContent).toBe("$12.50");
    expect(fieldOf(list[0], "status")!.textContent).toBe("completed");
    expect(fieldOf(list[0], "receipt")!.getAttribute("href")).toBe(
      "https://shop.example.com/r/1",
    );
    expect(fieldOf(list[1], "receipt")!.getAttribute("href")).toBe(
      "https://shop.example.com/r/2",
    );
    expect(element.hidden).toBe(false);
    expect($(element, "more").hidden).toBe(true);
    expect($(element, "empty").hidden).toBe(true);
  });

  it("lists each order's items, and hides the list for an order without any", async () => {
    orders = [
      order(1, {
        _embedded: {
          "fx:items": [
            { name: "Workshop ticket", quantity: 2 },
            null,
            { name: "Mug", quantity: "1" },
          ],
        },
      }),
      order(2),
    ];
    const element = await mountSignedIn();
    const [first, second] = rows(element);
    const items = fieldOf(first, "items")!;
    expect([...items.children].map((li) => li.tagName)).toEqual(["LI", "LI"]);
    expect([...items.children].map((li) => li.textContent)).toEqual([
      "2 × Workshop ticket",
      "1 × Mug",
    ]);
    expect(items.hidden).toBe(false);
    expect(fieldOf(second, "items")!.hidden).toBe(true);
  });

  it("writes item names as text, not markup", async () => {
    orders = [
      order(1, {
        _embedded: {
          "fx:items": [{ name: "<img src=x onerror=alert(1)>", quantity: 1 }],
        },
      }),
    ];
    const element = await mountSignedIn();
    const items = fieldOf(rows(element)[0], "items")!;
    expect(items.querySelector("img")).toBeNull();
    expect(items.textContent).toBe("1 × <img src=x onerror=alert(1)>");
  });

  it("asks for items only when the row template shows them", async () => {
    await mountSignedIn(
      {},
      { default: withRow('<li><span data-foxy-field="id"></span></li>') },
    );
    expect(queries()[0].query).not.toHaveProperty("zoom");
  });

  it("uses the orderItem label for each item", async () => {
    orders = [
      order(1, { _embedded: { "fx:items": [{ name: "Mug", quantity: 3 }] } }),
    ];
    const element = await mountSignedIn({
      labels: { orderItem: "{name} (×{quantity})" },
    });
    expect(fieldOf(rows(element)[0], "items")!.textContent).toBe("Mug (×3)");
  });

  it("falls back to the id when there is no display id", async () => {
    orders = [order(1, { display_id: null })];
    const element = await mountSignedIn();
    expect(fieldOf(rows(element)[0], "id")!.textContent).toBe("1001");
  });

  it("formats the date for the page language and keeps an unparsable one as is", async () => {
    document.documentElement.lang = "en-US";
    orders = [
      order(1, { transaction_date: "2029-12-15T12:00:00Z" }),
      order(2, { transaction_date: "last Tuesday" }),
    ];
    const element = await mountSignedIn();
    const [first, second] = rows(element);
    expect(fieldOf(first, "date")!.textContent).toMatch(/12\/1[45]\/2029/);
    expect(fieldOf(first, "date")!.getAttribute("datetime")).toBe(
      "2029-12-15T12:00:00.000Z",
    );
    expect(fieldOf(second, "date")!.textContent).toBe("last Tuesday");
  });

  it("shows the plain number without a currency or with one Intl rejects", async () => {
    orders = [
      order(1, { currency_code: undefined }),
      order(2, { currency_code: "NOT-A-CURRENCY" }),
    ];
    const element = await mountSignedIn();
    const [first, second] = rows(element);
    expect(fieldOf(first, "total")!.textContent).toBe("12.5");
    expect(fieldOf(second, "total")!.textContent).toBe("12.5");
  });

  it("puts order data in as text, never as markup", async () => {
    orders = [order(1, { status: '<img src=x onerror="alert(1)">' })];
    const element = await mountSignedIn();
    const status = fieldOf(rows(element)[0], "status")!;
    expect(status.textContent).toBe('<img src=x onerror="alert(1)">');
    expect(status.children.length).toBe(0);
    expect(element.querySelector("img")).toBeNull();
  });

  it.each([
    ["javascript:alert(1)"],
    ["data:text/html,hi"],
    ["not a url"],
    [undefined],
  ])("leaves the receipt link out for %s", async (href) => {
    orders = [order(1, { _links: { "fx:receipt": { href } } })];
    const element = await mountSignedIn();
    expect(fieldOf(rows(element)[0], "receipt")).toBeNull();
  });

  it("leaves the receipt link out when the order has no links", async () => {
    orders = [order(1, { _links: undefined })];
    const element = await mountSignedIn();
    expect(fieldOf(rows(element)[0], "receipt")).toBeNull();
  });

  it("shows the empty state when there are no orders", async () => {
    orders = [];
    const element = await mountSignedIn();
    expect(rows(element).length).toBe(0);
    expect($(element, "empty").hidden).toBe(false);
    expect($(element, "empty").textContent?.trim()).toBe(
      "You have no orders yet.",
    );
    expect($(element, "more").hidden).toBe(true);
    expect(element.hidden).toBe(false);
  });

  it("survives a response without a transactions list", async () => {
    respond = () => json({ total_items: 0, returned_items: 0 });
    const element = await mountSignedIn();
    expect(rows(element).length).toBe(0);
    expect($(element, "empty").hidden).toBe(false);
  });

  it("survives a transactions list that is not an array", async () => {
    respond = () =>
      json({
        total_items: 1,
        returned_items: 1,
        _embedded: { "fx:transactions": { not: "a list" } },
      });
    const element = await mountSignedIn();
    expect(rows(element).length).toBe(0);
  });

  it("skips fields a custom row template does not have", async () => {
    const element = await mountSignedIn(
      {},
      {
        default: withRow('<li class="mine"><b data-foxy-field="id"></b></li>'),
      },
    );
    const list = rows(element);
    expect(list.length).toBe(2);
    expect(list[0].className).toBe("mine");
    expect(fieldOf(list[0], "id")!.textContent).toBe("501");
  });

  it("works with only the required hooks", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const element = await mountSignedIn(
      {},
      {
        default: withRow('<li><span data-foxy-field="id"></span></li>'),
      },
    );
    expect(rows(element).map((row) => fieldOf(row, "id")!.textContent)).toEqual(
      ["501", "502"],
    );

    respond = () =>
      json({ _embedded: { "fx:errors": [{ message: "x" }] } }, 500);
    document.dispatchEvent(new Event("foxy:signin"));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(rows(element).length).toBe(0));
    expect(error).not.toHaveBeenCalled();
  });
});

describe("foxy-astro-orders: load more", () => {
  beforeEach(() => {
    orders = Array.from({ length: 12 }, (_, i) => order(i + 1));
  });

  it("shows the button while orders remain, and appends the next page", async () => {
    const element = await mountSignedIn({ pageSize: 10 });
    expect(rows(element).length).toBe(10);
    expect($(element, "more").hidden).toBe(false);

    $(element, "more").click();
    await vi.waitFor(() => expect(rows(element).length).toBe(12));
    expect(queries()[1]).toEqual({
      path: "/transactions",
      query: {
        limit: "10",
        offset: "10",
        order: "transaction_date desc",
        zoom: "items",
      },
    });
    expect(fieldOf(rows(element)[0], "id")!.textContent).toBe("501");
    expect(fieldOf(rows(element)[11], "id")!.textContent).toBe("512");
    expect($(element, "more").hidden).toBe(true);
  });

  it("accepts counters sent as numeric strings", async () => {
    respond = (url) => {
      const body = page(url);
      return json({
        ...body,
        total_items: String(body.total_items),
        returned_items: String(body.returned_items),
      });
    };
    const element = await mountSignedIn({ pageSize: 10 });
    expect($(element, "more").hidden).toBe(false);
  });

  it("treats counters that are not numbers as zero", async () => {
    respond = (url) =>
      json({ ...page(url), total_items: "many", returned_items: "some" });
    const element = await mountSignedIn({ pageSize: 10 });
    expect(rows(element).length).toBe(10);
    expect($(element, "more").hidden).toBe(true);
  });

  it("sends one request when the button is clicked twice", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const element = await mountSignedIn({ pageSize: 10 });
    respond = async (url) => {
      await gate;
      return json(page(url));
    };
    const button = $(element, "more") as HTMLButtonElement;
    button.click();
    await vi.waitFor(() => expect(button.disabled).toBe(true));
    // A second click that gets past the disabled button must still be ignored.
    button.disabled = false;
    button.click();
    release();
    await vi.waitFor(() => expect(rows(element).length).toBe(12));
    expect(queries().length).toBe(2);
  });

  it("keeps the rows, announces the failure and re-enables the button when a page fails", async () => {
    const element = await mountSignedIn({ pageSize: 10 });
    respond = () =>
      json({ _embedded: { "fx:errors": [{ message: "x" }] } }, 500);
    $(element, "more").click();
    await vi.waitFor(() => expect(live(element)).toBe(L.ordersLoadFailed));
    expect(rows(element).length).toBe(10);
    const button = $(element, "more") as HTMLButtonElement;
    expect(button.hidden).toBe(false);
    expect(button.disabled).toBe(false);

    respond = (url) => json(page(url));
    button.click();
    await vi.waitFor(() => expect(rows(element).length).toBe(12));
    expect(live(element)).toBe("");
  });

  it("stops offering more when a page comes back empty", async () => {
    const element = await mountSignedIn({ pageSize: 10 });
    respond = (url) => json({ ...page(url), returned_items: 0, _embedded: {} });
    $(element, "more").click();
    await vi.waitFor(() => expect($(element, "more").hidden).toBe(true));
    expect(rows(element).length).toBe(10);
  });
});

describe("foxy-astro-orders: signed out and failures", () => {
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
    expect(rows(element).length).toBe(2);
    wipeCookies();
    document.dispatchEvent(new Event("foxy:signout"));
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    expect(rows(element).length).toBe(0);
    expect($(element, "more").hidden).toBe(true);
  });

  it("starts again from the first page when someone signs in", async () => {
    orders = Array.from({ length: 12 }, (_, i) => order(i + 1));
    const element = await mountSignedIn({ pageSize: 10 });
    $(element, "more").click();
    await vi.waitFor(() => expect(rows(element).length).toBe(12));

    wipeCookies();
    signedInSession("other");
    document.dispatchEvent(new Event("foxy:signin"));
    await vi.waitFor(() => expect(queries().length).toBe(3));
    await vi.waitFor(() => expect(rows(element).length).toBe(10));
    expect(queries()[2].query.offset).toBe("0");
  });

  it("never shows the previous customer's orders while the next ones load", async () => {
    const element = await mountSignedIn();
    expect(rows(element).length).toBe(2);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    orders = [order(7, { display_id: 777 })];
    respond = async (url) => {
      await gate;
      return json(page(url));
    };
    wipeCookies();
    signedInSession("other");
    document.dispatchEvent(new Event("foxy:signin"));
    expect(rows(element).length).toBe(0);
    release();
    await vi.waitFor(() => expect(rows(element).length).toBe(1));
    expect(fieldOf(rows(element)[0], "id")!.textContent).toBe("777");
  });

  it("clears everything instead of loading more when another customer signed in elsewhere", async () => {
    orders = Array.from({ length: 12 }, (_, i) => order(i + 1));
    const element = await mountSignedIn({ pageSize: 10 });
    expect(rows(element).length).toBe(10);
    // Another tab signs someone else in: no event reaches this document.
    wipeCookies();
    signedInSession("other");
    $(element, "more").click();
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    expect(rows(element).length).toBe(0);
    expect(queries().length).toBe(1);
    expect(($(element, "more") as HTMLButtonElement).disabled).toBe(false);
  });

  it("clears everything when the session ends elsewhere while a page is loading", async () => {
    orders = Array.from({ length: 12 }, (_, i) => order(i + 1));
    const element = await mountSignedIn({ pageSize: 10 });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    respond = async (url) => {
      await gate;
      return json(page(url));
    };
    $(element, "more").click();
    await vi.waitFor(() => expect(queries().length).toBe(2));
    wipeCookies();
    release();
    await vi.waitFor(() => expect(element.hidden).toBe(true));
    expect(rows(element).length).toBe(0);
    expect(($(element, "more") as HTMLButtonElement).disabled).toBe(false);
    expect($(element, "more").hidden).toBe(true);
  });

  it("appends nothing and leaves no stuck button when the customer signs out during a page", async () => {
    orders = Array.from({ length: 12 }, (_, i) => order(i + 1));
    const element = await mountSignedIn({ pageSize: 10 });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    respond = async (url) => {
      await gate;
      return json(page(url));
    };
    $(element, "more").click();
    await vi.waitFor(() => expect(queries().length).toBe(2));
    wipeCookies();
    document.dispatchEvent(new Event("foxy:signout"));
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(rows(element).length).toBe(0);
    expect(element.hidden).toBe(true);
    expect(($(element, "more") as HTMLButtonElement).disabled).toBe(false);

    // Signing in again works: nothing is stuck.
    respond = (url) => json(page(url));
    signedInSession("again");
    document.dispatchEvent(new Event("foxy:signin"));
    await vi.waitFor(() => expect(rows(element).length).toBe(10));
  });

  it("ignores a click on the button while it is hidden", async () => {
    const element = await mountSignedIn({ pageSize: 10 });
    expect($(element, "more").hidden).toBe(true);
    $(element, "more").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(queries().length).toBe(1);
  });

  it("ignores a click during the first load", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    respond = async (url) => {
      await gate;
      return json(page(url));
    };
    signedInSession();
    const element = await mount();
    await vi.waitFor(() => expect(queries().length).toBe(1));
    const more = $(element, "more");
    more.hidden = false;
    more.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(queries().length).toBe(1);
    release();
    await revealed(element);
  });

  it("formats with the default locale when the page language is invalid", async () => {
    document.documentElement.lang = "not a language!!";
    const element = await mountSignedIn();
    const first = rows(element)[0];
    expect(fieldOf(first, "total")!.textContent).toBe(
      new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: "USD",
      }).format(12.5),
    );
    expect(fieldOf(first, "date")!.textContent).toMatch(/2029|15/);
    expect(fieldOf(first, "date")!.textContent).not.toBe(
      "2029-12-15T10:30:00-08:00",
    );
  });

  it("hides the status when it is empty", async () => {
    orders = [order(1, { status: "" }), order(2)];
    const element = await mountSignedIn();
    const [first, second] = rows(element);
    expect(fieldOf(first, "status")!.hidden).toBe(true);
    expect(fieldOf(second, "status")!.hidden).toBe(false);
  });

  it("adds rel noopener to a receipt link that has a target", async () => {
    const element = await mountSignedIn(
      {},
      {
        default: withRow(
          '<li><a data-foxy-field="receipt" target="_blank">r</a></li>',
        ),
      },
    );
    const link = fieldOf(rows(element)[0], "receipt")!;
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.textContent).toBe("r");
  });

  it("announces the load-failure label and shows no rows when the first load fails", async () => {
    respond = () =>
      json({ _embedded: { "fx:errors": [{ message: "x" }] } }, 500);
    const element = await mountSignedIn();
    expect(live(element)).toBe(L.ordersLoadFailed);
    expect(rows(element).length).toBe(0);
    expect($(element, "empty").hidden).toBe(true);
    expect(element.hidden).toBe(false);
  });

  it("hides itself when the API says the session is not valid", async () => {
    respond = () =>
      json({ _embedded: { "fx:errors": [{ message: "no" }] } }, 401);
    const element = await mountSignedIn();
    expect(element.hidden).toBe(true);
    expect(rows(element).length).toBe(0);
  });

  it("shows nothing and logs no error when disconnected during the request", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    respond = async (url, init) => {
      await gate;
      if (init?.signal?.aborted) throw new DOMException("x", "AbortError");
      return json(page(url));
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
    orders = Array.from({ length: 12 }, (_, i) => order(i + 1));
    const element = await mountSignedIn({ pageSize: 10 });
    (element as FoxyOrders).connectedCallback();
    await Promise.resolve();
    expect(queries().length).toBe(1);
    $(element, "more").click();
    await vi.waitFor(() => expect(rows(element).length).toBe(12));
    expect(queries().length).toBe(2);
  });
});
