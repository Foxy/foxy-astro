import { parse, serialize, type DefaultTreeAdapterTypes } from "parse5";
import { describe, expect, it } from "vitest";
import { buildFixture } from "./fixture.ts";

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

const STORE = "mystore.foxycart.com";
const CART = "https://mystore.foxycart.com/cart";

/** A component the pages can use in a form's slot: a color select, with a scoped style. */
const COLOR_PICKER = `<select name="color"><option>Red</option></select>
<style>select { color: red; }</style>`;

/**
 * Builds one page whose body is `markup`, with `<AddToCartForm>` imported, and `<ColorPicker>`
 * (see {@link COLOR_PICKER}).
 */
async function buildPage(markup: string) {
  return buildFixture({
    options: { store: STORE, productVerification: false },
    pages: {
      "index.astro": `---
import { AddToCartForm } from "@foxy.io/astro/cart";
import ColorPicker from "./_ColorPicker.astro";
---
<html><body>${markup}</body></html>`,
      // Pages starting with an underscore aren't routed.
      "_ColorPicker.astro": COLOR_PICKER,
    },
  });
}

/** One built `<form>`: its attributes, its hidden fields, and its children as HTML after them. */
interface BuiltForm {
  attributes: Record<string, string>;
  /** `[name, value]` of each hidden input before the first other child. */
  hiddenFields: [string, string][];
  /** The form's children after those hidden inputs, serialized. */
  rest: string;
}

async function builtForms(markup: string): Promise<BuiltForm[]> {
  const site = await buildPage(markup);
  if (site.error) throw site.error;
  const document = parse(site.files["index.html"] ?? "");
  return findElements(document, "form").map((form) => {
    const children = form.childNodes.filter(
      (node) => !("value" in node && node.value.trim() === ""),
    );
    const hidden: Element[] = [];
    for (const child of children) {
      if (!isElement(child) || child.tagName !== "input") break;
      if (attributesOf(child).type !== "hidden") break;
      hidden.push(child);
    }
    const restFragment = {
      ...form,
      childNodes: children.slice(hidden.length),
    } as ParentNode;
    return {
      attributes: attributesOf(form),
      hiddenFields: hidden.map((input) => {
        const { name = "", value = "" } = attributesOf(input);
        return [name, value];
      }),
      rest: serialize(restFragment),
    };
  });
}

async function builtForm(markup: string): Promise<BuiltForm> {
  const forms = await builtForms(markup);
  expect(forms).toHaveLength(1);
  return forms[0]!;
}

function isElement(node: unknown): node is Element {
  return typeof node === "object" && node !== null && "tagName" in node;
}

function attributesOf(element: Element): Record<string, string> {
  return Object.fromEntries(
    element.attrs.map(({ name, value }) => [name, value]),
  );
}

function findElements(node: ParentNode, tagName: string): Element[] {
  const found: Element[] = [];
  for (const child of node.childNodes) {
    if (!isElement(child)) continue;
    if (child.tagName === tagName) found.push(child);
    found.push(...findElements(child, tagName));
  }
  return found;
}

describe("<AddToCartForm>", () => {
  it("posts to the hosted cart with name and price as hidden fields", async () => {
    const form = await builtForm(
      `<AddToCartForm name="Mug" price={10}><button>Add</button></AddToCartForm>`,
    );
    expect(form.attributes).toEqual({ action: CART, method: "post" });
    expect(form.hiddenFields).toEqual([
      ["name", "Mug"],
      ["price", "10"],
    ]);
  });

  it("renders every kind of prop as hidden fields, in the link's order", async () => {
    const form = await builtForm(`<AddToCartForm
      sessionVariables={{ referrer: "fair" }}
      utm={{ utm_source: "news" }}
      coupon={["A", "B"]}
      cart="checkout"
      customOptions={{ color: "Red", "Gift Wrap": "Yes{p+3}" }}
      ga={{ item_brand: "Acme" }}
      quantityMin={2}
      shipTo="Mom"
      code="MUG-1"
      price="10CAD"
      name="Mug"
    ><button>Add</button></AddToCartForm>`);
    expect(form.hiddenFields).toEqual([
      ["name", "Mug"],
      ["price", "10CAD"],
      ["code", "MUG-1"],
      ["quantity_min", "2"],
      ["shipto", "Mom"],
      ["_ga_item_brand", "Acme"],
      ["color", "Red"],
      ["Gift Wrap", "Yes{p+3}"],
      ["cart", "checkout"],
      ["coupon", "A,B"],
      ["utm_source", "news"],
      ["h:referrer", "fair"],
    ]);
  });

  // Foxy drops an empty field, as the link leaves it out.
  it("leaves out props with an empty value", async () => {
    const form = await builtForm(
      `<AddToCartForm name="Mug" price={10} image="" customOptions={{ gift: "" }} coupon="" sessionVariables={{ ref: "" }} />`,
    );
    expect(form.hiddenFields).toEqual([
      ["name", "Mug"],
      ["price", "10"],
      ["h:ref", ""],
    ]);
  });

  it("escapes special characters in hidden field values", async () => {
    const form = await builtForm(
      `<AddToCartForm name={'Mug "Large" <b> & co'} price={10} />`,
    );
    expect(form.hiddenFields[0]).toEqual(["name", 'Mug "Large" <b> & co']);
  });

  it("passes other attributes through to the form, and keeps its own action and method", async () => {
    const form = await builtForm(
      `<AddToCartForm name="Mug" price={10} class="buy" id="mug-form" data-x="1" {...{ action: "/x", method: "get" }} />`,
    );
    expect(form.attributes).toEqual({
      class: "buy",
      id: "mug-form",
      "data-x": "1",
      action: CART,
      method: "post",
    });
  });

  it("renders the slot after the hidden fields, with its markup unchanged", async () => {
    const slot = [
      `<label>Size <select name="size"><option value="S" selected>Small</option><option value="M">M &amp; L</option></select></label>`,
      `<fieldset><legend>Color</legend><input type="radio" name="color" value="Red" checked><input type="radio" name="color" value="Blue"></fieldset>`,
      `<label><input type="checkbox" name="gift_wrap" value="Yes{p+3}"> Gift wrap</label>`,
      `<input type="text" name="engraving" value="" maxlength="20" placeholder='Say "hi"'>`,
      `<input type="number" name="quantity" value="1" min="1">`,
      `<textarea name="note" rows="2">Dear &lt;you&gt;</textarea>`,
      `<input type="hidden" name="h:source" value="ad"><input type="email" name="customer_email">`,
      `<button type="submit" class="add">Add to cart</button>`,
    ].join("");
    const form = await builtForm(
      `<AddToCartForm name="Mug" price={10}>${slot}</AddToCartForm>`,
    );
    expect(form.hiddenFields).toEqual([
      ["name", "Mug"],
      ["price", "10"],
    ]);
    expect(form.rest).toBe(
      [
        `<label>Size <select name="size"><option value="S" selected="">Small</option><option value="M">M &amp; L</option></select></label>`,
        `<fieldset><legend>Color</legend><input type="radio" name="color" value="Red" checked=""><input type="radio" name="color" value="Blue"></fieldset>`,
        `<label><input type="checkbox" name="gift_wrap" value="Yes{p+3}"> Gift wrap</label>`,
        `<input type="text" name="engraving" value="" maxlength="20" placeholder="Say &quot;hi&quot;">`,
        `<input type="number" name="quantity" value="1" min="1">`,
        `<textarea name="note" rows="2">Dear &lt;you&gt;</textarea>`,
        `<input type="hidden" name="h:source" value="ad"><input type="email" name="customer_email">`,
        `<button type="submit" class="add">Add to cart</button>`,
      ].join(""),
    );
  });

  it.each(["textarea", "pre"])(
    "keeps a blank first line in a %s",
    async (tagName) => {
      const site = await buildPage(
        `<AddToCartForm name="Mug" price={10}><${tagName}>\n\nDear you</${tagName}></AddToCartForm>`,
      );
      if (site.error) throw site.error;
      const [element] = findElements(parse(site.files["index.html"]!), tagName);
      const [text] = element!.childNodes;
      expect(text && "value" in text ? text.value : "").toBe("\nDear you");
    },
  );

  it("renders components and inline scripts in the slot", async () => {
    const form = await builtForm(
      `<AddToCartForm name="Mug" price={10}><ColorPicker /><script is:inline>if (1 < 2 && true) {}</script></AddToCartForm>`,
    );
    expect(form.rest).toMatch(
      /^<select name="color" data-astro-cid-\w+=""><option data-astro-cid-\w+="">Red<\/option><\/select><script>if \(1 < 2 && true\) \{\}<\/script>$/,
    );
  });

  it("renders a form with no slot", async () => {
    const form = await builtForm(`<AddToCartForm name="Mug" price={10} />`);
    expect(form.rest).toBe("");
  });

  describe("a field set both by a prop and in the slot", () => {
    it.each([
      [
        "price",
        `price={10}`,
        `<input type="text" name="price" value="12">`,
        "`price`",
      ],
      [
        "quantity",
        `price={10} quantity={2}`,
        `<label>Qty <input type="number" name="quantity" value="1"></label>`,
        "`quantity`",
      ],
      [
        "_ga_item_brand",
        `price={10} ga={{ item_brand: "Acme" }}`,
        `<input type="hidden" name="_ga_item_brand" value="Other">`,
        "`ga={{ item_brand: … }}`",
      ],
      [
        "Gift Wrap",
        `price={10} customOptions={{ "Gift Wrap": "Yes" }}`,
        `<div><select name="Gift Wrap"><option>No</option></select></div>`,
        '`customOptions={{ "Gift Wrap": … }}`',
      ],
      [
        "h:referrer",
        `price={10} sessionVariables={{ referrer: "fair" }}`,
        `<input type="hidden" name="h:referrer" value="ad">`,
        "`sessionVariables={{ referrer: … }}`",
      ],
      [
        "coupon",
        `price={10} coupon="A"`,
        `<textarea name="coupon"></textarea>`,
        "`coupon`",
      ],
      [
        "utm_source",
        `price={10} utm={{ utm_source: "news" }}`,
        `<button name="utm_source" value="btn">Add</button>`,
        "`utm={{ utm_source: … }}`",
      ],
    ])(
      "fails the build for %s, naming the field, the product and the prop",
      async (field, props, slot, prop) => {
        const site = await buildPage(
          `<AddToCartForm name="Mug" ${props}>${slot}</AddToCartForm>`,
        );
        expect(site.error?.message).toBe(
          `@foxy.io/astro: <AddToCartForm> on page /: product "Mug" has the field "${field}" set both by a prop and in the slot.`,
        );
        expect(site.error?.hint).toBe(
          `Remove ${prop} or the slot's "${field}" field.`,
        );
      },
    );

    it("fails the build for a field rendered by a component in the slot", async () => {
      const site = await buildPage(
        `<AddToCartForm name="Mug" price={10} customOptions={{ color: "Blue" }}><ColorPicker /></AddToCartForm>`,
      );
      expect(site.error?.message).toContain(
        'product "Mug" has the field "color" set both by a prop and in the slot.',
      );
    });

    it("is not an error when the prop is left out or undefined", async () => {
      const form = await builtForm(
        `<AddToCartForm name="Mug" price={10} quantity={undefined}><input type="number" name="quantity" value="1"></AddToCartForm>`,
      );
      expect(form.hiddenFields).toEqual([
        ["name", "Mug"],
        ["price", "10"],
      ]);
    });

    it.each([
      [
        "a button that doesn't submit",
        `<button type="button" name="price">x</button>`,
      ],
      ["a reset input", `<input type="reset" name="price">`],
      [
        "an input inside a template",
        `<template><input name="price"></template>`,
      ],
      ["an element that isn't a form field", `<div name="price"></div>`],
    ])("is not an error for %s", async (_, slot) => {
      const site = await buildPage(
        `<AddToCartForm name="Mug" price={10}>${slot}</AddToCartForm>`,
      );
      expect(site.error).toBeUndefined();
    });
  });

  describe("the --OPEN-- marker", () => {
    it("is removed from slot inputs and textareas", async () => {
      const form = await builtForm(
        `<AddToCartForm name="Mug" price={10}><input type="text" name="engraving" value="--OPEN--" maxlength="20"><input type="hidden" name="note" value="--OPEN--"><textarea name="message">--OPEN--</textarea></AddToCartForm>`,
      );
      expect(form.rest).toBe(
        `<input type="text" name="engraving" value="" maxlength="20"><input type="hidden" name="note" value=""><textarea name="message"></textarea>`,
      );
    });

    it("is removed inside a template", async () => {
      const form = await builtForm(
        `<AddToCartForm name="Mug" price={10}><template><input name="engraving" value="--OPEN--"></template></AddToCartForm>`,
      );
      expect(form.rest).toBe(
        `<template><input name="engraving" value=""></template>`,
      );
    });

    it.each([
      ["a value that only contains it", `value="Hi --OPEN--"`],
      ["a value in another case", `value="--open--"`],
      ["another attribute", `value="" placeholder="--OPEN--"`],
    ])("is kept in %s", async (_, attributes) => {
      const slot = `<input type="text" name="engraving" ${attributes}>`;
      const form = await builtForm(
        `<AddToCartForm name="Mug" price={10}>${slot}</AddToCartForm>`,
      );
      expect(form.rest).toBe(slot);
    });
  });

  describe("a price from the slot", () => {
    it("can come from a slot input marked --OPEN-- instead of the price prop", async () => {
      const form = await builtForm(
        `<AddToCartForm name="Donation"><label>Amount <input type="number" name="price" value="--OPEN--" min="1"></label></AddToCartForm>`,
      );
      expect(form.hiddenFields).toEqual([["name", "Donation"]]);
      expect(form.rest).toBe(
        `<label>Amount <input type="number" name="price" value="" min="1"></label>`,
      );
    });

    it.each([
      ["an empty input", `<input type="number" name="price">`],
      [
        "radios",
        `<input type="radio" name="price" value="10" checked><input type="radio" name="price" value="25">`,
      ],
      [
        "a select",
        `<select name="price"><option>10</option><option>25</option></select>`,
      ],
      ["a hidden input", `<input type="hidden" name="price" value="10">`],
    ])("can come from %s, with product verification off", async (_, slot) => {
      const site = await buildPage(
        `<AddToCartForm name="Donation">${slot}</AddToCartForm>`,
      );
      expect(site.error).toBeUndefined();
    });

    it.each([
      [
        "a marked input with another name",
        `<input type="number" name="amount" value="--OPEN--">`,
      ],
      [
        "a price input that doesn't submit",
        `<input type="button" name="price" value="10">`,
      ],
      [
        "a price input inside a template",
        `<template><input name="price"></template>`,
      ],
    ])(
      "is missing, failing the build, with no price prop and %s",
      async (_, slot) => {
        const site = await buildPage(
          `<AddToCartForm name="Donation">${slot}</AddToCartForm>`,
        );
        expect(site.error?.message).toBe(
          '@foxy.io/astro: <AddToCartForm> on page /: product "Donation" has no `price`.',
        );
      },
    );

    it("can't also be given as the price prop", async () => {
      const site = await buildPage(
        `<AddToCartForm name="Donation" price={10}><input type="number" name="price" value="--OPEN--"></AddToCartForm>`,
      );
      expect(site.error?.message).toBe(
        '@foxy.io/astro: <AddToCartForm> on page /: product "Donation" has the field "price" set both by a prop and in the slot.',
      );
    });
  });

  it.each([
    ["no name", `price={10}`, "has no `name`"],
    ["no price", `name="Mug"`, "has no `price`"],
    [
      "a custom option named like a built-in parameter",
      `name="Mug" price={10} customOptions={{ weight: 2 }}`,
      'has a custom option named "weight"',
    ],
    [
      "a session variable with the h: prefix",
      `name="Mug" price={10} sessionVariables={{ "h:ref": "x" }}`,
      'has a session variable named "h:ref"',
    ],
  ])("fails the build for %s, as the link does", async (_, props, problem) => {
    const site = await buildPage(`<AddToCartForm ${props} />`);
    expect(site.error?.message).toContain(
      "@foxy.io/astro: <AddToCartForm> on page /:",
    );
    expect(site.error?.message).toContain(problem);
  });
});
