import { parse, serialize, type DefaultTreeAdapterTypes } from "parse5";
import { describe, expect, it } from "vitest";
import { buildFixture } from "./fixture.ts";

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

/** Builds one page whose body is `markup`, with the Mini-cart parts imported, and returns the built files. */
async function builtSite(
  markup: string,
  store = "mystore.foxycart.com",
): Promise<Record<string, string>> {
  const site = await buildFixture({
    options: { store },
    pages: {
      "index.astro": `---
import { CartItemLabel, CartLink, CartQuantity, CartTotal } from "@foxy.io/astro/cart";
---
<html><body>${markup}</body></html>`,
    },
  });
  if (site.error) throw site.error;
  return site.files;
}

/** The HTML inside the built page's `<body>`, without the integration's scripts. */
async function builtBody(markup: string, store?: string): Promise<string> {
  const body = find(
    parse((await builtSite(markup, store))["index.html"] ?? ""),
    "body",
  );
  if (!body) throw new Error("no <body> in the built page");
  return body.childNodes
    .filter((node) => !isElement(node) || node.tagName !== "script")
    .map((node) => serialize({ ...body, childNodes: [node] }))
    .join("")
    .trim();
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
  { component: "CartQuantity", hook: "minicart-quantity" },
  { component: "CartTotal", hook: "minicart-order-total" },
])("<$component>", ({ component, hook }) => {
  it(`renders an empty span with the ${hook} hook`, async () => {
    expect(await builtBody(`<p><${component} /></p>`)).toBe(
      `<p><span data-fc-id="${hook}"></span></p>`,
    );
  });

  it("renders its slot as a placeholder", async () => {
    expect(await builtBody(`<p><${component}>0</${component}></p>`)).toBe(
      `<p><span data-fc-id="${hook}">0</span></p>`,
    );
  });

  it("passes through attributes such as class, id, data-* and aria-*", async () => {
    expect(
      await builtBody(
        `<p><${component} class="count" id="n" data-test="x" aria-hidden="true" /></p>`,
      ),
    ).toBe(
      `<p><span class="count" id="n" data-test="x" aria-hidden="true" data-fc-id="${hook}"></span></p>`,
    );
  });

  it("keeps its own hook over a passed data-fc-id", async () => {
    expect(await builtBody(`<p><${component} data-fc-id="other" /></p>`)).toBe(
      `<p><span data-fc-id="${hook}"></span></p>`,
    );
  });
});

describe("<CartItemLabel>", () => {
  it("renders the singular hidden, then the plural shown", async () => {
    expect(
      await builtBody(
        `<p><CartItemLabel singular="item" plural="items" /></p>`,
      ),
    ).toBe(
      `<p><span data-fc-id="minicart-singular" style="display:none">item</span><span data-fc-id="minicart-plural">items</span></p>`,
    );
  });

  it("escapes the wording", async () => {
    expect(
      await builtBody(`<p><CartItemLabel singular="<b>" plural="a & b" /></p>`),
    ).toBe(
      `<p><span data-fc-id="minicart-singular" style="display:none">&lt;b&gt;</span><span data-fc-id="minicart-plural">a &amp; b</span></p>`,
    );
  });

  it("renders no other attributes", async () => {
    expect(
      await builtBody(
        `<p><CartItemLabel singular="item" plural="items" class="x" id="y" data-fc-id="other" /></p>`,
      ),
    ).toBe(
      `<p><span data-fc-id="minicart-singular" style="display:none">item</span><span data-fc-id="minicart-plural">items</span></p>`,
    );
  });
});

describe("<CartLink>", () => {
  it.each([
    ["mystore.foxycart.com", "https://mystore.foxycart.com/cart?cart=view"],
    ["cart.example.com", "https://cart.example.com/cart?cart=view"],
  ])("links a %s store to its cart view", async (store, href) => {
    expect(
      await builtBody(`<CartLink>View <b>cart</b></CartLink>`, store),
    ).toBe(`<a href="${href}">View <b>cart</b></a>`);
  });

  it("passes through attributes such as class, id, data-* and aria-*", async () => {
    expect(
      await builtBody(
        `<CartLink class="cart" id="c" data-test="x" aria-label="Cart" target="_top">Cart</CartLink>`,
      ),
    ).toBe(
      `<a class="cart" id="c" data-test="x" aria-label="Cart" target="_top" href="https://mystore.foxycart.com/cart?cart=view">Cart</a>`,
    );
  });

  it("keeps its own href over a passed one", async () => {
    expect(await builtBody(`<CartLink href="/elsewhere">Cart</CartLink>`)).toBe(
      `<a href="https://mystore.foxycart.com/cart?cart=view">Cart</a>`,
    );
  });
});

it("adds no client JavaScript", async () => {
  const scripts = (files: Record<string, string>) => ({
    files: Object.keys(files).filter((path) => /\.m?js$/.test(path)),
    inPage: files["index.html"]?.match(/<script\b.*?<\/script>/gs),
  });
  const without = await builtSite("<p>Cart</p>");
  const withAll = await builtSite(
    `<CartLink><CartQuantity /> <CartItemLabel singular="item" plural="items" />, <CartTotal /></CartLink>`,
  );
  expect(scripts(withAll)).toEqual(scripts(without));
});
