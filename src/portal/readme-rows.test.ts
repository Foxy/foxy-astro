// @vitest-environment happy-dom-ssr
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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
import OrderHistoryRow from "../../test/fixtures/readme/OrderHistoryRow.astro";
import SubscriptionListRow from "../../test/fixtures/readme/SubscriptionListRow.astro";
import { getClient } from "./client/client";
import { writeSession } from "./client/cookies";
import "./elements/orders";
import "./elements/subscriptions";

// The README's custom-row examples, rendered as written. Each fixture is a
// copy of one README code block; the first test keeps them identical.
const root = resolve(import.meta.dirname, "../..");
const readme = readFileSync(resolve(root, "README.md"), "utf8");
const fixture = (name: string) =>
  readFileSync(resolve(root, "test/fixtures/readme", name), "utf8");

const NOW = new Date("2030-01-01T00:00:00.000Z");
let container: AstroContainer;
let count = 0;

async function mount(
  component: Parameters<AstroContainer["renderToString"]>[0],
  tag: string,
) {
  const html = await container.renderToString(component);
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const script of template.content.querySelectorAll("script")) {
    script.remove();
  }
  const rendered = template.content.querySelector(tag);
  if (!rendered) throw new Error(`No ${tag} in the markup.`);
  return rendered;
}

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
  });
}

/** Connects `element` to a fake API that answers every GET with `body`, signed in. */
async function connect(element: Element, body: unknown) {
  const base = `https://readme-${++count}.example.com/s/customer`;
  getClient({ base, fetch: vi.fn<typeof fetch>(async () => json(body)) });
  writeSession(
    { sessionToken: "t", jwt: "j", start: NOW.toISOString(), expiresIn: 3600 },
    document,
    NOW,
  );
  const live = document.importNode(element, true) as HTMLElement;
  live.setAttribute("base", base);
  document.body.append(live);
  await vi.waitFor(() =>
    expect(live.hasAttribute("data-foxy-cloak")).toBe(false),
  );
  return live;
}

const rows = (element: Element) =>
  [...element.querySelector('[data-foxy="rows"]')!.children] as HTMLElement[];

beforeAll(async () => {
  container = await AstroContainer.create();
});

beforeEach(() => {
  vi.stubEnv("PUBLIC_FOXY_STORE_DOMAIN", "shop.example.com");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  document.body.replaceChildren();
  for (const pair of document.cookie.split(";")) {
    const name = pair.split("=")[0].trim();
    if (name) document.cookie = `${name}=; Path=/; Max-Age=0`;
  }
  vi.advanceTimersByTime(5);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("README custom-row examples", () => {
  it("are the README's code blocks, unchanged", () => {
    for (const name of ["OrderHistoryRow.astro", "SubscriptionListRow.astro"]) {
      expect(readme, name).toContain("```astro\n" + fixture(name) + "```");
    }
  });

  it("OrderHistory renders each order with the custom row", async () => {
    const element = await mount(OrderHistoryRow, "foxy-astro-orders");
    const first = element.querySelector<HTMLTemplateElement>(
      'template[data-foxy="row"]',
    )!;
    expect(first.content.firstElementChild?.className).toBe("my-order");
    const live = await connect(element, {
      total_items: 1,
      returned_items: 1,
      offset: 0,
      limit: 10,
      _embedded: {
        "fx:transactions": [
          {
            id: 1001,
            display_id: 501,
            transaction_date: "2029-12-15T10:30:00-08:00",
            total_order: 12.5,
            currency_code: "USD",
            status: "completed",
          },
        ],
      },
    });
    const [row] = rows(live);
    expect(rows(live)).toHaveLength(1);
    expect(row.className).toBe("my-order");
    expect(row.querySelector('[data-foxy-field="id"]')?.textContent).not.toBe(
      "",
    );
    expect(
      row.querySelector('[data-foxy-field="total"]')?.textContent,
    ).not.toBe("");
  });

  it("SubscriptionList renders each subscription with the custom row", async () => {
    const element = await mount(
      SubscriptionListRow,
      "foxy-astro-subscriptions",
    );
    const first = element.querySelector<HTMLTemplateElement>(
      'template[data-foxy="row"]',
    )!;
    expect(first.content.firstElementChild?.className).toBe("my-subscription");
    const live = await connect(element, {
      total_items: 1,
      returned_items: 1,
      offset: 0,
      limit: 300,
      _embedded: {
        "fx:subscriptions": [
          {
            _links: { self: { href: "https://example.test/subscriptions/7" } },
            frequency: "1m",
            is_active: true,
            next_transaction_date: "2030-02-01",
          },
        ],
      },
    });
    const [row] = rows(live);
    expect(rows(live)).toHaveLength(1);
    expect(row.className).toBe("my-subscription");
    expect(
      row.querySelector('[data-foxy-field="frequency"]')?.textContent,
    ).not.toBe("");
  });
});
