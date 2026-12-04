// @vitest-environment happy-dom-ssr
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { beforeAll, describe, expect, it } from "vitest";
import CustomerProfile from "./components/CustomerProfile.astro";
import OrderHistory from "./components/OrderHistory.astro";
import PaymentMethod from "./components/PaymentMethod.astro";
import Show from "./components/Show.astro";
import SignInForm from "./components/SignInForm.astro";
import SignOutButton from "./components/SignOutButton.astro";
import SignUpForm from "./components/SignUpForm.astro";
import SubscriptionList from "./components/SubscriptionList.astro";

type Component = Parameters<AstroContainer["renderToString"]>[0];

const COMPONENTS: [string, Component, string, Record<string, unknown>][] = [
  ["SignInForm", SignInForm, "foxy-astro-sign-in", {}],
  ["SignUpForm", SignUpForm, "foxy-astro-sign-up", {}],
  ["SignOutButton", SignOutButton, "foxy-astro-sign-out", {}],
  ["CustomerProfile", CustomerProfile, "foxy-astro-profile", {}],
  ["OrderHistory", OrderHistory, "foxy-astro-orders", {}],
  ["SubscriptionList", SubscriptionList, "foxy-astro-subscriptions", {}],
  ["PaymentMethod", PaymentMethod, "foxy-astro-payment-method", {}],
  ["Show", Show, "foxy-astro-show", { when: "signed-in" }],
];

let container: AstroContainer;

async function render(component: Component, props: Record<string, unknown>) {
  const html = await container.renderToString(component, {
    props: { store: "shop.example.com", ...props },
  });
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
}

beforeAll(async () => {
  container = await AstroContainer.create();
});

describe.each(COMPONENTS)("%s", (_name, component, tag, props) => {
  it("has the default look unless told otherwise", async () => {
    const root = (await render(component, props)).querySelector(tag)!;
    expect(root.classList.contains("foxy-portal")).toBe(true);
    expect(root.hasAttribute("data-foxy-unstyled")).toBe(false);
  });

  it("marks itself with data-foxy-unstyled for `unstyled`", async () => {
    const content = await render(component, { ...props, unstyled: true });
    expect(content.querySelector(tag)!.hasAttribute("data-foxy-unstyled")).toBe(
      true,
    );
  });

  it("keeps the site's own class", async () => {
    const content = await render(component, { ...props, class: "mine" });
    const root = content.querySelector(tag)!;
    expect(root.classList.contains("mine")).toBe(true);
    expect(root.classList.contains("foxy-portal")).toBe(true);
  });
});

describe("class hooks", () => {
  const find = (name: string) => COMPONENTS.find(([n]) => n === name)!;

  it("gives field errors foxy-error and titles foxy-heading", async () => {
    const [, component, , props] = find("SignInForm");
    const content = await render(component, props);
    expect(
      content.querySelector(".foxy-field-error.foxy-error"),
    ).not.toBeNull();
    expect(
      content.querySelector(".foxy-field-error:not(.foxy-error)"),
    ).toBeNull();
    expect(content.querySelector("h2.foxy-title.foxy-heading")).not.toBeNull();
  });

  it("gives lists foxy-list and rows foxy-list-item", async () => {
    for (const name of ["OrderHistory", "SubscriptionList"]) {
      const [, component, , props] = find(name);
      const content = await render(component, props);
      expect(content.querySelector("ul.foxy-list"), name).not.toBeNull();
      const row = content.querySelector(
        "template[data-foxy='row']",
      ) as HTMLTemplateElement;
      expect(
        row.content.querySelector("li.foxy-list-item"),
        name,
      ).not.toBeNull();
    }
  });

  it("makes submit buttons primary and other buttons foxy-button--secondary", async () => {
    for (const [name, component, , props] of COMPONENTS) {
      const content = await render(component, props);
      const templates = [...content.querySelectorAll("template")].map(
        (t) => t.content,
      );
      for (const scope of [content, ...templates]) {
        for (const button of scope.querySelectorAll("button.foxy-button")) {
          const submit = button.getAttribute("type") === "submit";
          expect(
            button.classList.contains("foxy-button--secondary"),
            `${name}: ${button.textContent?.trim()}`,
          ).toBe(!submit);
        }
      }
    }
  });
});
