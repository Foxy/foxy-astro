// @vitest-environment happy-dom-ssr
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { beforeAll, describe, expect, it } from "vitest";
import { runTogether } from "../../test/inline-spacing";
import { readmeSlot } from "../../test/readme-slot";
import NestedOrders from "../../test/fixtures/headless/NestedOrders.astro";
import OrderHistoryExample from "../../test/fixtures/readme/OrderHistory.astro";
import SubscriptionListExample from "../../test/fixtures/readme/SubscriptionList.astro";
import OrderHistory from "./components/OrderHistory.astro";
import SubscriptionList from "./components/SubscriptionList.astro";
import type { HeadlessName } from "./headless";

type Component = Parameters<AstroContainer["renderToString"]>[0];

const root = resolve(import.meta.dirname, "../..");
const readme = readFileSync(resolve(root, "README.md"), "utf8");

let container: AstroContainer;

beforeAll(async () => {
  container = await AstroContainer.create();
});

/** Minimal markup that satisfies each component's required hooks. */
const MINIMAL: Record<HeadlessName, string> = {
  OrderHistory:
    '<ul data-foxy="rows"></ul><template data-foxy="row"><li></li></template>',
  CustomerProfile: "",
  SubscriptionList:
    '<ul data-foxy="rows"></ul><template data-foxy="row"><li></li></template>',
};

/** Each row: the component's name, the component, the element it renders, its README fixture. */
const COMPONENTS: [HeadlessName, Component, string, Component][] = [
  ["OrderHistory", OrderHistory, "foxy-astro-orders", OrderHistoryExample],
  [
    "SubscriptionList",
    SubscriptionList,
    "foxy-astro-subscriptions",
    SubscriptionListExample,
  ],
];

async function dom(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
}

describe.each(COMPONENTS)("%s", (name, component, tag, example) => {
  const render = async (
    options: Parameters<AstroContainer["renderToString"]>[1],
  ) => dom(await container.renderToString(component, options));

  it("puts the site's markup inside the element", async () => {
    const content = await render({ slots: { default: readmeSlot(name) } });
    const element = content.querySelector(tag)!;
    expect(element.querySelector('[data-foxy="rows"]')).not.toBeNull();
    expect(element.querySelector('template[data-foxy="row"]')).not.toBeNull();
    expect(element.hasAttribute("base")).toBe(true);
    expect(element.hasAttribute("data-foxy-cloak")).toBe(true);
    expect(element.hasAttribute("hidden")).toBe(true);
    if (name === "OrderHistory") {
      expect(element.getAttribute("page-size")).toBe("10");
    }
  });

  it("renders nothing of its own", async () => {
    const content = await render({ slots: { default: MINIMAL[name] } });
    const element = content.querySelector(tag)!;
    expect([...element.children].map((child) => child.localName)).toEqual([
      "ul",
      "template",
    ]);
    for (const any of content.querySelectorAll("*")) {
      expect(
        [...any.classList].filter((c) => c.startsWith("foxy-")),
        any.localName,
      ).toEqual([]);
    }
  });

  it("keeps the site's class", async () => {
    const content = await render({
      props: { class: "mine" },
      slots: { default: MINIMAL[name] },
    });
    const element = content.querySelector(tag)!;
    expect(element.getAttribute("class")).toBe("mine");
  });

  it("fails without the required hooks", async () => {
    const attempt = container.renderToString(component);
    await expect(attempt).rejects.toThrow(`<${name}> on page `);
    await expect(container.renderToString(component)).rejects.toThrow(
      'data-foxy="rows"',
    );
  });

  it("keeps words apart under compressHTML", async () => {
    const content = await dom(await container.renderToString(example));
    expect(content.querySelector(tag)).not.toBeNull();
    expect(runTogether(content)).toEqual([]);
  });

  it(`${name}'s README example is the fixture, unchanged`, () => {
    const fixture = readFileSync(
      resolve(root, "test/fixtures/readme", `${name}.astro`),
      "utf8",
    );
    expect(readme).toContain("```astro\n" + fixture + "```");
  });
});

describe("OrderHistory with hooks from a nested component", () => {
  it("accepts them", async () => {
    const html = await container.renderToString(NestedOrders);
    expect(html).toContain('data-foxy="row"');
  });
});
