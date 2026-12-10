import { parse, serialize, type DefaultTreeAdapterTypes } from "parse5";
import { describe, expect, it } from "vitest";
import { buildFixture } from "./fixture.ts";

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

/** One built element: its tag, its attributes and its content as HTML. */
interface BuiltElement {
  tag: string;
  attributes: Record<string, string>;
  content: string;
}

/**
 * Builds one page whose body is `markup`, with `<CartNotEmpty>` and `<CartEmpty>` imported, and
 * returns the body's element children.
 */
async function builtBody(markup: string): Promise<BuiltElement[]> {
  const body = find(
    parse((await builtSite(markup))["index.html"] ?? ""),
    "body",
  );
  if (!body) throw new Error("no <body> in the built page");
  return body.childNodes
    .filter(isElement)
    .filter((el) => el.tagName !== "script")
    .map((el) => ({
      tag: el.tagName,
      attributes: Object.fromEntries(
        el.attrs.map(({ name, value }) => [name, value]),
      ),
      content: serialize(el).trim(),
    }));
}

/** Builds one page whose body is `markup` and returns the built files. */
async function builtSite(markup: string): Promise<Record<string, string>> {
  const site = await buildFixture({
    options: { store: "mystore.foxycart.com" },
    pages: {
      "index.astro": `---
import { CartEmpty, CartNotEmpty } from "@foxy.io/astro/cart";
---
<html><body>${markup}</body></html>`,
    },
  });
  if (site.error) throw site.error;
  return site.files;
}

/** The single element `markup` builds to. */
async function builtElement(markup: string): Promise<BuiltElement> {
  const elements = await builtBody(markup);
  expect(elements).toHaveLength(1);
  return elements[0]!;
}

function isElement(node: DefaultTreeAdapterTypes.Node): node is Element {
  return "tagName" in node;
}

function find(parent: ParentNode, tag: string): Element | undefined {
  for (const child of parent.childNodes) {
    if (!isElement(child)) continue;
    if (child.tagName === tag) return child;
    const found = find(child, tag);
    if (found) return found;
  }
  return undefined;
}

describe.each([
  { component: "CartNotEmpty", hook: "minicart" },
  { component: "CartEmpty", hook: "minicart-empty" },
])("<$component>", ({ component, hook }) => {
  /** `<component …attributes>content</component>`. */
  const markup = (attributes: string, content = "") =>
    `<${component} ${attributes}>${content}</${component}>`;

  it(`renders a hidden div with the ${hook} hook around its slot`, async () => {
    expect(await builtElement(markup("", "<b>Cart</b> text"))).toEqual({
      tag: "div",
      attributes: { "data-fc-id": hook, style: "display:none" },
      content: "<b>Cart</b> text",
    });
  });

  it('renders a span with as="span"', async () => {
    expect(
      await builtElement(`<p>${markup('as="span"', "<b>Cart</b>")}</p>`),
    ).toMatchObject({
      tag: "p",
      content: `<span data-fc-id="${hook}" style="display:none"><b>Cart</b></span>`,
    });
  });

  it('renders a div with as="div"', async () => {
    expect(await builtElement(markup('as="div"'))).toEqual({
      tag: "div",
      attributes: { "data-fc-id": hook, style: "display:none" },
      content: "",
    });
  });

  it("passes through attributes such as class, id, data-* and aria-*", async () => {
    expect(
      await builtElement(
        markup('class="summary" id="cart" data-test="x" aria-label="Cart"'),
      ),
    ).toEqual({
      tag: "div",
      attributes: {
        class: "summary",
        id: "cart",
        "data-test": "x",
        "aria-label": "Cart",
        "data-fc-id": hook,
        style: "display:none",
      },
      content: "",
    });
  });

  it("passes through class:list as class", async () => {
    expect(
      await builtElement(markup(`class:list={["a", { b: true, c: false }]}`)),
    ).toMatchObject({ attributes: { class: "a b" } });
  });

  it.each([
    { style: `"color:red"`, built: "color:red;display:none" },
    { style: `"color: red; "`, built: "color: red;display:none" },
    { style: `"display:flex"`, built: "display:flex;display:none" },
    { style: `""`, built: "display:none" },
    { style: `{{ color: "red" }}`, built: "color:red;display:none" },
    {
      style: `{{ display: "flex", fontSize: "2rem" }}`,
      built: "font-size:2rem;display:none",
    },
    { style: `{{ "display": "flex" }}`, built: "display:none" },
  ])("merges style=$style with display:none last", async ({ style, built }) => {
    expect(
      (await builtElement(markup(`style=${style}`))).attributes.style,
    ).toBe(built);
  });

  it("keeps its own hook over a passed data-fc-id", async () => {
    expect(
      (await builtElement(`<p>${markup('data-fc-id="other" as="span"')}</p>`))
        .content,
    ).toBe(`<span data-fc-id="${hook}" style="display:none"></span>`);
  });
});

it("adds no client JavaScript", async () => {
  const scripts = (files: Record<string, string>) => ({
    files: Object.keys(files).filter((path) => /\.m?js$/.test(path)),
    inPage: files["index.html"]?.match(/<script\b.*?<\/script>/gs),
  });
  const without = await builtSite("<p>Cart</p>");
  const withBoth = await builtSite(
    `<CartNotEmpty>Items</CartNotEmpty><CartEmpty as="span">Empty</CartEmpty>`,
  );
  expect(scripts(withBoth)).toEqual(scripts(without));
});
