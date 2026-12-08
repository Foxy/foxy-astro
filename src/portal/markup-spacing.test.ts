// @vitest-environment happy-dom-ssr
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { beforeAll, describe, expect, it } from "vitest";
import { runTogether } from "../../test/inline-spacing";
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

beforeAll(async () => {
  container = await AstroContainer.create();
});

describe.each([
  ["SignInForm", SignInForm, {}],
  ["SignUpForm", SignUpForm, {}],
  ["SignOutButton", SignOutButton, {}],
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
