// @vitest-environment happy-dom-ssr
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { beforeAll, describe, expect, it } from "vitest";
import { runTogether } from "../../test/inline-spacing";
import { exampleSlot } from "../../test/example-slot";
import NestedOrders from "../../test/fixtures/headless/NestedOrders.astro";
import CustomerProfileExample from "../../test/fixtures/readme/CustomerProfile.astro";
import DefaultAddressExample from "../../test/fixtures/readme/DefaultAddress.astro";
import OrderHistoryExample from "../../test/fixtures/readme/OrderHistory.astro";
import SubscriptionListExample from "../../test/fixtures/readme/SubscriptionList.astro";
import CustomerProfile from "./components/CustomerProfile.astro";
import DefaultAddress from "./components/DefaultAddress.astro";
import OrderHistory from "./components/OrderHistory.astro";
import SubscriptionList from "./components/SubscriptionList.astro";
import type { HeadlessName } from "./headless";

type Component = Parameters<AstroContainer["renderToString"]>[0];

const root = resolve(import.meta.dirname, "../..");
const portalDoc = readFileSync(resolve(root, "docs/portal.md"), "utf8");

let container: AstroContainer;

beforeAll(async () => {
  container = await AstroContainer.create();
});

/** Minimal markup that satisfies each component's required hooks. */
const MINIMAL: Record<HeadlessName, string> = {
  OrderHistory:
    '<ul data-foxy="rows"></ul><template data-foxy="row"><li></li></template>',
  CustomerProfile:
    '<form data-foxy-form="password"><input data-foxy="current-password"><input data-foxy="new-password"><input data-foxy="confirm-password"></form>',
  SubscriptionList:
    '<ul data-foxy="rows"></ul><template data-foxy="row"><li></li></template>',
  DefaultAddress:
    '<form data-foxy-form="address"><input data-foxy="address1"><input data-foxy="country"></form>',
};

/** Each row: the component's name, the component, the element it renders, its fixture. */
const COMPONENTS: [HeadlessName, Component, string, Component][] = [
  [
    "CustomerProfile",
    CustomerProfile,
    "foxy-astro-profile",
    CustomerProfileExample,
  ],
  ["OrderHistory", OrderHistory, "foxy-astro-orders", OrderHistoryExample],
  [
    "SubscriptionList",
    SubscriptionList,
    "foxy-astro-subscriptions",
    SubscriptionListExample,
  ],
  [
    "DefaultAddress",
    DefaultAddress,
    "foxy-astro-default-address",
    DefaultAddressExample,
  ],
];

/** Props a component cannot render without. */
const PROPS: Partial<Record<HeadlessName, Record<string, unknown>>> = {
  DefaultAddress: { type: "billing" },
};

/** What the element's direct children are when its slot holds only `MINIMAL`. */
const MINIMAL_CHILDREN: Record<HeadlessName, string[]> = {
  OrderHistory: ["ul", "template"],
  CustomerProfile: ["form"],
  SubscriptionList: ["ul", "template"],
  DefaultAddress: ["form"],
};

/** A hook that the build error names when the slot is empty. */
const MISSING_HOOK: Record<HeadlessName, string> = {
  OrderHistory: 'data-foxy="rows"',
  CustomerProfile: 'data-foxy-form="profile"',
  SubscriptionList: 'data-foxy="rows"',
  DefaultAddress: 'data-foxy-form="address"',
};

async function dom(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
}

describe.each(COMPONENTS)("%s", (name, component, tag, example) => {
  const render = async (
    options: Parameters<AstroContainer["renderToString"]>[1],
  ) =>
    dom(
      await container.renderToString(component, {
        ...options,
        props: { ...PROPS[name], ...options?.props },
      }),
    );

  it("puts the site's markup inside the element", async () => {
    const content = await render({ slots: { default: exampleSlot(name) } });
    const element = content.querySelector(tag)!;
    if (name === "CustomerProfile") {
      expect(
        element.querySelector('form[data-foxy-form="profile"]'),
      ).not.toBeNull();
      expect(
        element.querySelector('form[data-foxy-form="password"]'),
      ).not.toBeNull();
      expect(element.querySelector('[data-foxy="content"]')).not.toBeNull();
    } else if (name === "DefaultAddress") {
      expect(
        element.querySelector('form[data-foxy-form="address"]'),
      ).not.toBeNull();
      expect(element.getAttribute("address-type")).toBe("billing");
    } else {
      expect(element.querySelector('[data-foxy="rows"]')).not.toBeNull();
      expect(element.querySelector('template[data-foxy="row"]')).not.toBeNull();
    }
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
    expect([...element.children].map((child) => child.localName)).toEqual(
      MINIMAL_CHILDREN[name],
    );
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
    const options = { props: PROPS[name] };
    const attempt = container.renderToString(component, options);
    await expect(attempt).rejects.toThrow(`<${name}> on page `);
    await expect(container.renderToString(component, options)).rejects.toThrow(
      MISSING_HOOK[name],
    );
  });

  it("keeps words apart under compressHTML", async () => {
    const content = await dom(await container.renderToString(example));
    expect(content.querySelector(tag)).not.toBeNull();
    expect(runTogether(content)).toEqual([]);
  });

  it(`${name}'s example in docs/portal.md is the fixture, unchanged`, () => {
    const fixture = readFileSync(
      resolve(root, "test/fixtures/readme", `${name}.astro`),
      "utf8",
    );
    expect(portalDoc).toContain("```astro\n" + fixture + "```");
  });
});

describe("OrderHistory with hooks from a nested component", () => {
  it("accepts them", async () => {
    const html = await container.renderToString(NestedOrders);
    expect(html).toContain('data-foxy="row"');
    expect(html).toContain('data-foxy-field="id"');
  });
});

describe("markup passed through the slot", () => {
  it("keeps a script and a style inside the element", async () => {
    const html = await container.renderToString(OrderHistory, {
      slots: {
        default:
          MINIMAL.OrderHistory +
          "<script>window.__slotScript = 1</script><style>.x{color:red}</style>",
      },
    });
    const element = (await dom(html)).querySelector("foxy-astro-orders")!;
    expect(element.querySelector("script")?.textContent).toBe(
      "window.__slotScript = 1",
    );
    expect(element.querySelector("style")?.textContent).toBe(".x{color:red}");
  });
});
