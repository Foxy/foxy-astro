// @vitest-environment happy-dom-ssr
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { beforeAll, describe, expect, it } from "vitest";
import { runTogether } from "../../test/inline-spacing";
import CustomerProfile from "./components/CustomerProfile.astro";
import PaymentMethod from "./components/PaymentMethod.astro";
import Show from "./components/Show.astro";
import SignInForm from "./components/SignInForm.astro";
import SignOutButton from "./components/SignOutButton.astro";
import SignUpForm from "./components/SignUpForm.astro";

type Component = Parameters<AstroContainer["renderToString"]>[0];

let container: AstroContainer;

// The container compresses HTML like Astro's default `compressHTML`, which drops whitespace
// between adjacent elements. The components must keep a separator themselves.
async function render(component: Component, props: Record<string, unknown>) {
  const html = await container.renderToString(component, { props });
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
}

/** True when `element` is followed by a text node of whitespace only, before the next element. */
function followedBySpace(element: Element): boolean {
  const next = element.nextSibling;
  return next?.nodeType === 3 && /^\s+$/.test(next.textContent ?? "");
}

beforeAll(async () => {
  container = await AstroContainer.create();
});

describe.each([[false], [true]])("with unstyled %s", (unstyled) => {
  it("keeps a space between the profile summary's name and email", async () => {
    const content = await render(CustomerProfile, { unstyled });
    const name = content.querySelector('[data-foxy="summary-name"]')!;
    expect(followedBySpace(name)).toBe(true);
    expect(name.nextElementSibling?.getAttribute("data-foxy")).toBe(
      "summary-email",
    );
  });
});

describe.each([
  ["SignInForm", SignInForm, {}],
  ["SignUpForm", SignUpForm, {}],
  ["SignOutButton", SignOutButton, {}],
  ["CustomerProfile", CustomerProfile, {}],
  ["PaymentMethod", PaymentMethod, {}],
  ["Show", Show, { when: "signed-in" }],
] as [string, Component, Record<string, unknown>][])(
  "%s",
  (_name, component, props) => {
    it("runs no inline elements or text together, templates included", async () => {
      expect(runTogether(await render(component, props))).toEqual([]);
    });
  },
);
