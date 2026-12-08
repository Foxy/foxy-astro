// @vitest-environment happy-dom-ssr
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { bare, parse } from "../../test/css";
import PaymentMethod from "./components/PaymentMethod.astro";
import Show from "./components/Show.astro";
import SignInForm from "./components/SignInForm.astro";
import SignOutButton from "./components/SignOutButton.astro";
import SignUpForm from "./components/SignUpForm.astro";

type Component = Parameters<AstroContainer["renderToString"]>[0];

const COMPONENTS: [string, Component, string, Record<string, unknown>][] = [
  ["SignInForm", SignInForm, "foxy-astro-sign-in", {}],
  ["SignUpForm", SignUpForm, "foxy-astro-sign-up", {}],
  ["SignOutButton", SignOutButton, "foxy-astro-sign-out", {}],
  ["PaymentMethod", PaymentMethod, "foxy-astro-payment-method", {}],
  ["Show", Show, "foxy-astro-show", { when: "signed-in" }],
];

/** Show and SignOutButton keep no default look, only what keeps them working. */
const STYLED = new Set([
  "foxy-astro-sign-in",
  "foxy-astro-sign-up",
  "foxy-astro-payment-method",
]);

let container: AstroContainer;

async function render(component: Component, props: Record<string, unknown>) {
  const html = await container.renderToString(component, {
    props,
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
    expect(root.classList.contains("foxy-portal")).toBe(STYLED.has(tag));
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
    expect(root.classList.contains("foxy-portal")).toBe(STYLED.has(tag));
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

describe("Show and SignOutButton", () => {
  it("gives the sign-out button no foxy- classes", async () => {
    const content = await render(SignOutButton, {});
    const button = content.querySelector("foxy-astro-sign-out button")!;
    expect(button.hasAttribute("class")).toBe(false);
  });

  it("gives Show no foxy- classes of its own", async () => {
    const root = (await render(Show, { when: "signed-in" })).querySelector(
      "foxy-astro-show",
    )!;
    expect(root.hasAttribute("class")).toBe(false);
  });
});

describe("unstyled inside another component", () => {
  const presentational = parse(bare)
    .rules.filter(
      (rule) =>
        !rule.selector.includes("[hidden]") &&
        !rule.selector.includes("[data-foxy-cloak]"),
    )
    .flatMap((rule) => rule.selector.split(/,\s*(?=:where\()/))
    .flatMap((selector) =>
      // happy-dom has no :where(); its specificity does not matter here.
      selector
        .replace(/::before$/, "")
        .replace(/^:where\(([\s\S]*)\)$/, "$1")
        .split(/,\s*(?=\.foxy-portal|foxy-astro-)/),
    )
    .map((selector) => selector.replace(/\s+/g, " ").trim());

  // happy-dom cannot evaluate `:not(<complex selector>)`. The stylesheet's
  // `:not([data-foxy-unstyled] *)` means "no ancestor is unstyled", so the test
  // takes it off the selector and checks the ancestors itself.
  const NO_UNSTYLED_ANCESTOR = ":not([data-foxy-unstyled] *)";
  const matching = (element: Element) =>
    presentational.filter((selector) => {
      const plain = selector.split(NO_UNSTYLED_ANCESTOR).join("");
      if (!element.matches(plain)) return false;
      return !(
        selector.includes(NO_UNSTYLED_ANCESTOR) &&
        element.parentElement?.closest("[data-foxy-unstyled]")
      );
    });

  async function nested(wrapperProps: Record<string, unknown> = {}) {
    const unstyled = await container.renderToString(SignInForm, {
      props: { unstyled: true },
    });
    const styled = await container.renderToString(SignInForm, {
      props: {},
    });
    const html = await container.renderToString(Show, {
      props: { when: "signed-out", ...wrapperProps },
      slots: { default: unstyled + styled },
    });
    const host = document.createElement("div");
    host.innerHTML = html;
    document.body.append(host);
    return host;
  }

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("has presentational selectors to test", () => {
    expect(presentational.length).toBeGreaterThan(15);
  });

  it("is not matched by any presentational selector, whatever wraps it", async () => {
    const host = await nested();
    const [unstyled, styled] = host.querySelectorAll("foxy-astro-sign-in");
    expect(unstyled.hasAttribute("data-foxy-unstyled")).toBe(true);
    expect(matching(unstyled)).toEqual([]);
    for (const element of unstyled.querySelectorAll("*")) {
      expect(matching(element), element.outerHTML.slice(0, 60)).toEqual([]);
    }
    // The styled sibling in the same wrapper still gets the default look.
    expect(matching(styled).length).toBeGreaterThan(0);
    expect(
      matching(styled.querySelector(".foxy-input")!).length,
    ).toBeGreaterThan(0);
    expect(
      matching(styled.querySelector(".foxy-button")!).length,
    ).toBeGreaterThan(0);
  });

  it("leaves everything inside an unstyled wrapper unstyled", async () => {
    const host = await nested({ unstyled: true });
    const [, styled] = host.querySelectorAll("foxy-astro-sign-in");
    expect(matching(styled)).toEqual([]);
    expect(matching(styled.querySelector(".foxy-input")!)).toEqual([]);
  });
});
