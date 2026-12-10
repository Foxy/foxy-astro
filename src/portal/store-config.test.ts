// @vitest-environment happy-dom-ssr
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import type { ComponentProps } from "astro/types";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { exampleSlot } from "../../test/example-slot";
import CustomerProfile from "./components/CustomerProfile.astro";
import DefaultAddress from "./components/DefaultAddress.astro";
import OrderHistory from "./components/OrderHistory.astro";
import PaymentMethod from "./components/PaymentMethod.astro";
import Show from "./components/Show.astro";
import SignInForm from "./components/SignInForm.astro";
import SignOutButton from "./components/SignOutButton.astro";
import SignUpForm from "./components/SignUpForm.astro";
import SubscriptionList from "./components/SubscriptionList.astro";

type Component = Parameters<AstroContainer["renderToString"]>[0];

// The store domain is the integration's `store` option. Unit tests replace the integration's
// config module with test/virtual-config.ts, whose store is `shop.example.com`.
const BASE = "https://shop.example.com/s/customer";

const COMPONENTS: [
  string,
  Component,
  string,
  Record<string, unknown>,
  string?,
][] = [
  ["SignInForm", SignInForm, "foxy-astro-sign-in", {}],
  ["SignUpForm", SignUpForm, "foxy-astro-sign-up", {}],
  ["SignOutButton", SignOutButton, "foxy-astro-sign-out", {}],
  [
    "CustomerProfile",
    CustomerProfile,
    "foxy-astro-profile",
    {},
    exampleSlot("CustomerProfile"),
  ],
  [
    "DefaultAddress",
    DefaultAddress,
    "foxy-astro-default-address",
    { type: "billing" },
    exampleSlot("DefaultAddress"),
  ],
  [
    "OrderHistory",
    OrderHistory,
    "foxy-astro-orders",
    {},
    exampleSlot("OrderHistory"),
  ],
  [
    "SubscriptionList",
    SubscriptionList,
    "foxy-astro-subscriptions",
    {},
    exampleSlot("SubscriptionList"),
  ],
  ["PaymentMethod", PaymentMethod, "foxy-astro-payment-method", {}],
  ["Show", Show, "foxy-astro-show", { when: "signed-in" }],
];

let container: AstroContainer;

beforeAll(async () => {
  container = await AstroContainer.create();
});

async function base(
  component: Component,
  tag: string,
  props: Record<string, unknown>,
  slot?: string,
) {
  const html = await container.renderToString(component, {
    props,
    slots: slot === undefined ? undefined : { default: slot },
  });
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content.querySelector(tag)?.getAttribute("base");
}

describe.each(COMPONENTS)("%s", (_name, component, tag, props, slot) => {
  it("calls the Customer API of the integration's store", async () => {
    expect(await base(component, tag, props, slot)).toBe(BASE);
  });

  it("has no `store` prop: a leftover one is ignored", async () => {
    const stale = { ...props, store: "other.example.com" };
    expect(await base(component, tag, stale, slot)).toBe(BASE);
  });

  it("does not read PUBLIC_FOXY_STORE_DOMAIN", async () => {
    vi.stubEnv("PUBLIC_FOXY_STORE_DOMAIN", "env.example.com");
    try {
      expect(await base(component, tag, props, slot)).toBe(BASE);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("props types", () => {
  it("do not include `store`", () => {
    const rejected: ComponentProps<typeof SignInForm> = {
      // @ts-expect-error the store comes from the integration.
      store: "shop.example.com",
    };
    expect(rejected).toBeDefined();
  });
});
