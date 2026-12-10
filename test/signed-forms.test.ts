import { createHmac } from "node:crypto";
import { Signer } from "@foxy.io/sdk/backend";
import { parse, serialize, type DefaultTreeAdapterTypes } from "parse5";
import { describe, expect, it } from "vitest";
import { buildFixture } from "./fixture.ts";

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

const STORE = "mystore.foxycart.com";
// A fake secret, long and distinctive so that a leak can't match by chance.
const SECRET = "fake-store-secret-9f2c7e41d8b6a053";

/** Builds one page with product verification on or off, and returns its first form's content. */
async function builtForm(
  markup: string,
  productVerification = true,
): Promise<string> {
  const site = await buildFixture({
    options: { store: STORE, productVerification },
    pages: {
      "index.astro": `---
import { AddToCartForm } from "@foxy.io/astro/cart";
---
<html><body>${markup}</body></html>`,
    },
    env: { FOXY_STORE_SECRET: SECRET },
  });
  if (site.error) throw site.error;
  const [form] = findElements(parse(site.files["index.html"] ?? ""), "form");
  if (!form) throw new Error("No form was built.");
  return serialize(form);
}

/** Foxy's signature, worked out independently of the code under test. */
function signature(message: string): string {
  return createHmac("sha256", SECRET).update(message).digest("hex");
}

/**
 * The `name` and `value` of each form field in a form's content, select options included (an
 * option without a value with its text, trimmed), in document order.
 */
function fieldsOf(
  formHtml: string,
): [tag: string, name: string, value: string][] {
  const fragment = parse(`<form>${formHtml}</form>`);
  const fields: [string, string, string][] = [];
  for (const element of findElements(fragment, "*")) {
    const { name, value } = attributesOf(element);
    if (element.tagName === "option") {
      fields.push(["option", "", value ?? textOf(element).trim()]);
    } else if (name !== undefined) {
      fields.push([element.tagName, name, value ?? ""]);
    }
  }
  return fields;
}

function textOf(node: ParentNode): string {
  return node.childNodes
    .map((child) =>
      "value" in child && typeof child.value === "string"
        ? child.value
        : "childNodes" in child
          ? textOf(child)
          : "",
    )
    .join("");
}

function attributesOf(element: Element): Record<string, string> {
  return Object.fromEntries(
    element.attrs.map(({ name, value }) => [name, value]),
  );
}

function findElements(node: ParentNode, tagName: string): Element[] {
  const found: Element[] = [];
  for (const child of node.childNodes) {
    if (!("tagName" in child)) continue;
    if (tagName === "*" || child.tagName === tagName) found.push(child);
    found.push(...findElements(child, tagName));
  }
  return found;
}

/**
 * The SDK signer's output for an unsigned form, as {@link fieldsOf} reads it. The SDK puts `0:` in
 * front of every unprefixed name, and the product's prefix, such as `0:` or `2:`, in front of every
 * option's and radio's value, which are left out to compare. Test values don't start with a prefix.
 */
function sdkSignedFields(unsignedForm: string): ReturnType<typeof fieldsOf> {
  const signedHtml = new Signer(SECRET).signHtml(
    `<!DOCTYPE html><html><body><form>${unsignedForm}</form></body></html>`,
  );
  const [form] = findElements(parse(signedHtml), "form");
  return fieldsOf(serialize(form!)).map(([tag, name, value]) => [
    tag,
    name.replace(/^0:/, ""),
    value.replace(/^\d{1,3}:/, ""),
  ]);
}

describe("signed forms", () => {
  // The SDK's form signer fails on `h:` and `x:` names and on options in an optgroup, and leaves
  // buttons out, so these cases leave them out.
  describe("match the Foxy SDK's signer", () => {
    it.each([
      [
        "every product prop",
        `<AddToCartForm name="Mug" price="10CAD" code="MUG-1" image="/mug.png" url="/mug" quantity={3}
          quantityMin={2} quantityMax={9} category="mugs" expires={15} weight={1.5} length={2} width={3}
          height={4} shipTo="Mom" subFrequency="1m" subStartDate={20270101} subEndDate="1y"
          discountQuantityAmount="Bulk{allunits|5-2}" discountQuantityPercentage="QP"
          discountPriceAmount="PA" discountPricePercentage="P" />`,
      ],
      [
        "custom options with modifier syntax, Google Analytics parameters and cart props",
        `<AddToCartForm name="Tea & Mug: ünï" price={10} code="MUG 1"
          customOptions={{ gift: "Yes{p+3}", size: "Large{p+2|w+1}", color: "Red{c:-RED}", plan: "Pro{y:pro}", "gift note": "50% off + 2=1 & more", customer_note: "c" }}
          ga={{ item_id: "MUG-1", item_brand: "Acme" }}
          cart="checkout" empty="reset" coupon={["A", "B"]} redirect="thanks.html" templateSet="eur" _ke="k"
          utm={{ utm_source: "newsletter" }} />`,
      ],
      [
        "select options, radios, checkboxes, hidden inputs and excluded fields in the slot",
        `<AddToCartForm name="Mug" price={10} code="MUG-1">
          <select name="size"><option value="S" selected>Small</option><option>  Large
            mug </option><option value="XL{p+4}">XL</option></select>
          <select name="gift box" multiple><option>Red</option><option>Blue</option></select>
          <input type="radio" name="color" value="Red" checked><input type="radio" name="color">
          <input type="checkbox" name="gift_wrap" value="Yes{p+3}"><input type="checkbox" name="mug box">
          <input type="hidden" name="gift note" value="Hi"><input type="submit" name="plan" value="Pro">
          <input type="hidden" name="customer_email" value="a@example.com"><input type="checkbox" name="utm_foo" value="f">
          <input type="radio" name="shipping_country" value="NO"><select name="template_set"><option>eur</option></select>
          <button>Add</button>
        </AddToCartForm>`,
      ],
      // The SDK signs an option or a radio with an empty value as open; they're left unsigned
      // here, so they're left out.
      [
        "empty and --OPEN-- values in the slot",
        `<AddToCartForm name="Mug" price={10} code="MUG-1">
          <select name="size" required><option>S</option></select>
          <input type="checkbox" name="gift" value="">
          <input type="hidden" name="note" value=""><input type="hidden" name="gift note" value="--OPEN--">
        </AddToCartForm>`,
      ],
      // Foxy's own rules for fields customers type into: an empty or --OPEN-- value is open, and a
      // read-only value is fixed. The SDK signs every textarea as open, so only empty ones are here.
      [
        "empty, --OPEN-- and read-only values in fields customers type into",
        `<AddToCartForm name="Mug" code="MUG-1">
          <input type="text" name="engraving" value=""><input name="gift note"><textarea name="message"></textarea>
          <input type="number" name="quantity" value=""><input type="text" name="price" value="--OPEN--">
          <input type="email" name="note" value="--OPEN--"><input name="color" value="Red" readonly>
          <input name="size" readonly><input type="email" name="customer_email" value="">
        </AddToCartForm>`,
      ],
      [
        "a child product and a product added on its own, with slot fields for each",
        `<AddToCartForm name="Mug" price={10} code="MUG-1"
          childProducts={[{ name: "Lid", price: 2, code: "LID-1", customOptions: { color: "Red{p+1}" } }, { name: "Spoon", price: 1, code: "SPOON-1", isChild: false }]}>
          <select name="size" data-foxy-product="LID-1"><option>S</option><option value="M{p+1}">M</option></select>
          <input type="radio" name="finish" value="Matte" data-foxy-product="SPOON-1">
          <input type="checkbox" name="gift wrap" value="Yes" data-foxy-product="LID-1">
          <input type="text" name="engraving" value="" data-foxy-product="SPOON-1">
          <input type="hidden" name="note" value="Hi"><input type="hidden" name="2:extra" value="E">
        </AddToCartForm>`,
      ],
    ])("for %s", async (_, markup) => {
      const unsigned = await builtForm(markup, false);
      const signed = await builtForm(markup, true);
      expect(fieldsOf(signed)).toEqual(sdkSignedFields(unsigned));
    });
  });

  it("sign the hidden fields rendered from props on the name", async () => {
    const form = await builtForm(
      `<AddToCartForm name="Mug" price={10} code="MUG-1" customOptions={{ color: "Red{p+2}", "gift note": "Hi" }} />`,
    );
    expect(fieldsOf(form)).toEqual([
      ["input", `name||${signature("MUG-1nameMug")}`, "Mug"],
      ["input", `price||${signature("MUG-1price10")}`, "10"],
      ["input", `code||${signature("MUG-1codeMUG-1")}`, "MUG-1"],
      ["input", `color||${signature("MUG-1colorRed{p+2}")}`, "Red{p+2}"],
      ["input", `gift_note||${signature("MUG-1gift_noteHi")}`, "Hi"],
    ]);
  });

  it("sign the slot's select options and radios on the value, and its checkboxes and hidden inputs on the name", async () => {
    const form = await builtForm(
      `<AddToCartForm name="Mug" price={10} code="MUG-1">
        <select name="size"><option value="S" selected>Small</option><optgroup label="Big"><option>  Large
          mug </option></optgroup></select>
        <input type="radio" name="color" value="Red" checked><input type="radio" name="color">
        <input type="checkbox" name="gift_wrap" value="Yes{p+3}"><input type="checkbox" name="mug_box">
        <input type="hidden" name="gift note" value="Hi">
      </AddToCartForm>`,
    );
    expect(fieldsOf(form).slice(3)).toEqual([
      ["select", "size", ""],
      ["option", "", `S||${signature("MUG-1sizeS")}`],
      ["option", "", `Large mug||${signature("MUG-1sizeLarge mug")}`],
      ["input", "color", `Red||${signature("MUG-1colorRed")}`],
      // A radio or checkbox without a value submits "on".
      ["input", "color", `on||${signature("MUG-1coloron")}`],
      [
        "input",
        `gift_wrap||${signature("MUG-1gift_wrapYes{p+3}")}`,
        "Yes{p+3}",
      ],
      ["input", `mug_box||${signature("MUG-1mug_boxon")}`, ""],
      ["input", `gift_note||${signature("MUG-1gift_noteHi")}`, "Hi"],
    ]);
    // Options keep their other attributes and their text: an option without a value gets one.
    expect(form).toContain(
      `<option value="S||${signature("MUG-1sizeS")}" selected="">Small</option>`,
    );
    expect(form).toContain(
      `<option value="Large mug||${signature("MUG-1sizeLarge mug")}">  Large mug </option>`,
    );
  });

  it("sign named submit buttons on the name", async () => {
    const form = await builtForm(
      `<AddToCartForm name="Mug" price={10} code="MUG-1"><button name="gift" value="Yes">Gift</button><input type="submit" name="plan" value="Pro"></AddToCartForm>`,
    );
    expect(fieldsOf(form).slice(3)).toEqual([
      ["button", `gift||${signature("MUG-1giftYes")}`, "Yes"],
      ["input", `plan||${signature("MUG-1planPro")}`, "Pro"],
    ]);
  });

  it("leave Foxy's excluded fields, session variables and cart props unsigned and unchanged", async () => {
    const slot = [
      `<input type="hidden" name="h:source" value="ad"><input type="hidden" name="H:upper" value="u">`,
      `<input type="hidden" name="x:note" value="n"><input type="hidden" name="__internal" value="i">`,
      `<input type="checkbox" name="utm_foo" value="f"><input type="radio" name="customer_country" value="NO">`,
      `<select name="template_set"><option>eur</option></select>`,
      `<button name="cart" value="checkout">Buy now</button><input type="hidden" name="_ke" value="k">`,
    ].join("");
    const form = await builtForm(
      `<AddToCartForm name="Mug" price={10} code="MUG-1" coupon="A" sessionVariables={{ ref: "blog" }} utm={{ utm_source: "news" }}>${slot}</AddToCartForm>`,
    );
    expect(fieldsOf(form).slice(3, 6)).toEqual([
      ["input", "coupon", "A"],
      ["input", "utm_source", "news"],
      ["input", "h:ref", "blog"],
    ]);
    expect(form).toContain(slot);
  });

  // Foxy's rule, as its SDK applies it: an empty value is signed as `--OPEN--`, for the customer
  // to fill in.
  it("sign the slot's fields with an empty value as open", async () => {
    const form = await builtForm(
      `<AddToCartForm name="Mug" price={10} code="MUG-1"><input type="checkbox" name="gift" value=""><input type="hidden" name="note" value=""><input type="hidden" name="message" value="--OPEN--"></AddToCartForm>`,
    );
    expect(fieldsOf(form).slice(3)).toEqual([
      ["input", `gift||${signature("MUG-1gift--OPEN--")}||open`, ""],
      ["input", `note||${signature("MUG-1note--OPEN--")}||open`, ""],
      ["input", `message||${signature("MUG-1message--OPEN--")}||open`, ""],
    ]);
  });

  // Foxy drops a field with an empty value. Signed as open, a placeholder option would let
  // customers send any value, and would no longer stop a `required` select.
  it.each([
    ["a custom option", "size", "Choose a size"],
    ["a built-in parameter", "sub_frequency", "One time"],
  ])(
    "leave an option with an empty value unsigned, for %s",
    async (_, name, text) => {
      const form = await builtForm(
        `<AddToCartForm name="Mug" price={10} code="MUG-1"><select name="${name}" required><option value="">${text}</option><option>1m</option></select></AddToCartForm>`,
      );
      expect(form).toContain(
        `<select name="${name}" required=""><option value="">${text}</option><option value="1m||${signature(`MUG-1${name}1m`)}">1m</option></select>`,
      );
    },
  );

  // Foxy accepts an open signature only on a field's name: on a radio's value, it rejects the add.
  // An empty radio sends nothing, as Foxy drops an empty value.
  it.each([
    ["a custom option", "color"],
    ["a built-in parameter", "weight"],
  ])("leave a radio with an empty value unsigned, for %s", async (_, name) => {
    const form = await builtForm(
      `<AddToCartForm name="Mug" price={10} code="MUG-1"><input type="radio" name="${name}" value="" checked><input type="radio" name="${name}" value="1"></AddToCartForm>`,
    );
    expect(fieldsOf(form).slice(3)).toEqual([
      ["input", name, ""],
      ["input", name, `1||${signature(`MUG-1${name}1`)}`],
    ]);
  });

  it("fail the build for a radio marked --OPEN--, which Foxy can't accept", async () => {
    const markup = `<AddToCartForm name="Mug" price={10} code="MUG-1"><input type="radio" name="color" value="--OPEN--"></AddToCartForm>`;
    const error = await builtForm(markup).catch((error: unknown) => error);
    expect(error).toMatchObject({
      message: expect.stringContaining(
        `product "Mug" with code "MUG-1" has a "color" radio marked "--OPEN--" in the slot, and Foxy accepts no open radio.`,
      ),
      hint: 'Customers can\'t type into a radio. Give it a fixed value, or use a text input with the value "--OPEN--".',
    });
    await expect(builtForm(markup, false)).resolves.toContain(
      `<input type="radio" name="color" value="">`,
    );
  });

  it("leave out props with an empty value", async () => {
    const form = await builtForm(
      `<AddToCartForm name="Mug" price={10} code="MUG-1" image="" customOptions={{ gift: "" }} ga={{ item_brand: "" }} coupon="" />`,
    );
    expect(fieldsOf(form).map(([, name]) => name.split("||")[0])).toEqual([
      "name",
      "price",
      "code",
    ]);
  });

  it("sign the fields inside a template in the slot, which a script can add to the form", async () => {
    const form = await builtForm(
      `<AddToCartForm name="Mug" price={10} code="MUG-1"><template><input type="hidden" name="gift" value="Yes"><select name="size"><option>S</option></select></template></AddToCartForm>`,
    );
    expect(form).toContain(
      `<template><input type="hidden" name="gift||${signature("MUG-1giftYes")}" value="Yes"><select name="size"><option value="S||${signature("MUG-1sizeS")}">S</option></select></template>`,
    );
  });

  it.each([
    ["a hidden input", `<input type="hidden" name="code" value="MUG 1">`],
    ["a read-only textarea", `<textarea name="code" readonly>MUG 1</textarea>`],
  ])(
    "sign with the code from %s in the slot, when there's no code prop",
    async (_, codeField) => {
      const form = await builtForm(
        `<AddToCartForm name="Mug" price={10}>${codeField}<input type="checkbox" name="gift" value="Yes"></AddToCartForm>`,
      );
      expect(fieldsOf(form)).toContainEqual([
        "input",
        `name||${signature("MUG 1nameMug")}`,
        "Mug",
      ]);
      expect(fieldsOf(form)).toContainEqual([
        "input",
        `gift||${signature("MUG 1giftYes")}`,
        "Yes",
      ]);
    },
  );

  it("sign a hidden code field in the slot", async () => {
    const form = await builtForm(
      `<AddToCartForm name="Mug" price={10}><input type="hidden" name="code" value="MUG-1"></AddToCartForm>`,
    );
    expect(fieldsOf(form).at(-1)).toEqual([
      "input",
      `code||${signature("MUG-1codeMUG-1")}`,
      "MUG-1",
    ]);
  });

  it("sign nothing with product verification off", async () => {
    const slot = `<select name="size"><option>S</option></select><input type="radio" name="color" value="Red"><input type="checkbox" name="gift"><input type="hidden" name="note" value="Hi"><button name="plan" value="Pro">Add</button>`;
    const form = await builtForm(
      `<AddToCartForm name="Mug" price={10} code="MUG-1">${slot}</AddToCartForm>`,
      false,
    );
    expect(form).toBe(
      `<input type="hidden" name="name" value="Mug"><input type="hidden" name="price" value="10"><input type="hidden" name="code" value="MUG-1">${slot}`,
    );
  });

  describe("editable fields", () => {
    // The README's examples: code MUG-1, with name and price as props.
    it.each([
      [
        "a text input with an empty value",
        `<input type="text" name="engraving" value="">`,
        `<input type="text" name="engraving||${signature("MUG-1engraving--OPEN--")}||open" value="">`,
      ],
      [
        "a text input with the --OPEN-- value, which is removed",
        `<input type="text" name="engraving" value="--OPEN--">`,
        `<input type="text" name="engraving||${signature("MUG-1engraving--OPEN--")}||open" value="">`,
      ],
      [
        "a quantity input with a default value",
        `<input type="number" name="quantity" value="1" min="1">`,
        `<input type="number" name="quantity||${signature("MUG-1quantity--OPEN--")}||open" value="1" min="1">`,
      ],
      [
        "a custom option text input with a default value",
        `<input type="text" name="color" value="Red">`,
        `<input type="text" name="color||${signature("MUG-1color--OPEN--")}||open" value="Red">`,
      ],
      [
        "a price input with the --OPEN-- value, without a price prop",
        `<input type="text" name="price" value="--OPEN--">`,
        `<input type="text" name="price||${signature("MUG-1price--OPEN--")}||open" value="">`,
        `<AddToCartForm name="Mug" code="MUG-1">`,
      ],
    ])(
      "sign %s as editable",
      async (
        _,
        field,
        signed,
        open = `<AddToCartForm name="Mug" price={10} code="MUG-1">`,
      ) => {
        const form = await builtForm(`${open}${field}</AddToCartForm>`);
        expect(form).toContain(signed);
      },
    );

    it.each([
      [
        "a read-only text input with a value",
        `<input type="text" name="color" value="Red" readonly>`,
        `<input type="text" name="color||${signature("MUG-1colorRed")}" value="Red" readonly="">`,
      ],
      [
        "a read-only textarea, by its text",
        `<textarea name="message" readonly>Dear you</textarea>`,
        `<textarea name="message||${signature("MUG-1messageDear you")}" readonly="">Dear you</textarea>`,
      ],
      [
        "a disabled text input, which a script can enable",
        `<input name="color" value="Red" disabled>`,
        `<input name="color||${signature("MUG-1colorRed")}" value="Red" disabled="">`,
      ],
    ])("sign %s as fixed", async (_, field, signed) => {
      const form = await builtForm(
        `<AddToCartForm name="Mug" price={10} code="MUG-1">${field}</AddToCartForm>`,
      );
      expect(form).toContain(signed);
    });

    it.each([
      [
        "a textarea",
        `<textarea name="message">Dear you</textarea>`,
        `<textarea name="message||${signature("MUG-1message--OPEN--")}||open">Dear you</textarea>`,
      ],
      [
        "a read-only colour picker, which readonly doesn't stop",
        `<input type="color" name="color" value="#ff0000" readonly>`,
        `<input type="color" name="color||${signature("MUG-1color--OPEN--")}||open" value="#ff0000" readonly="">`,
      ],
      [
        "an input of a type browsers don't know, which is a text input",
        `<input type="fancy" name="note" value="Hi">`,
        `<input type="fancy" name="note||${signature("MUG-1note--OPEN--")}||open" value="Hi">`,
      ],
      [
        "a read-only text input with an empty value",
        `<input name="note" value="" readonly>`,
        `<input name="note||${signature("MUG-1note--OPEN--")}||open" value="" readonly="">`,
      ],
    ])("sign %s as editable", async (_, field, signed) => {
      const form = await builtForm(
        `<AddToCartForm name="Mug" price={10} code="MUG-1">${field}</AddToCartForm>`,
      );
      expect(form).toContain(signed);
    });

    it.each([
      ["a read-only text input", `<input name="code" value="MUG-1" readonly>`],
      [
        "a read-only textarea",
        `<textarea name="code" readonly>MUG-1</textarea>`,
      ],
    ])("sign a code field in the slot that's %s", async (_, codeField) => {
      const form = await builtForm(
        `<AddToCartForm name="Mug" price={10}>${codeField}</AddToCartForm>`,
      );
      expect(form).toContain(`name="code||${signature("MUG-1codeMUG-1")}"`);
    });

    it("leave excluded fields and session variables that customers type into unchanged", async () => {
      const slot = `<input type="email" name="customer_email" value=""><input name="h:note"><textarea name="coupon"></textarea><input type="file" name="photo">`;
      const form = await builtForm(
        `<AddToCartForm name="Mug" price={10} code="MUG-1">${slot}</AddToCartForm>`,
      );
      expect(form).toContain(slot);
    });

    describe("of built-in parameters other than quantity, unless marked --OPEN--", () => {
      const accidents = [
        [
          "a weight input with a value",
          `<input name="weight" value="2">`,
          "weight",
        ],
        [
          "a weight input with an empty value",
          `<input name="weight" value="">`,
          "weight",
        ],
        ["a weight textarea", `<textarea name="weight"></textarea>`, "weight"],
        [
          "a hidden weight input with an empty value",
          `<input type="hidden" name="weight" value="">`,
          "weight",
        ],
        [
          "a read-only discount input with an empty value",
          `<input name="discount_price_amount" readonly>`,
          "discount_price_amount",
        ],
        [
          "an editable parent_code input",
          `<input name="parent_code" value="KIT-1">`,
          "parent_code",
        ],
        [
          "an editable Google Analytics input",
          `<input name="_ga_item_brand" value="Acme">`,
          "_ga_item_brand",
        ],
        [
          "a name with spaces, which Foxy reads with underscores",
          `<input name="discount price amount" value="">`,
          "discount_price_amount",
        ],
      ] as const;

      it.each(accidents)(
        "fail the build for %s, naming the field, the code and the page",
        async (_, field, name) => {
          const site = await buildFixture({
            options: { store: STORE, productVerification: true },
            pages: {
              "shop/mug.astro": `---
import { AddToCartForm } from "@foxy.io/astro/cart";
---
<AddToCartForm name="Mug" price={10} code="MUG-1">${field}</AddToCartForm>`,
            },
            env: { FOXY_STORE_SECRET: SECRET },
          });
          expect(site.error).toBeInstanceOf(Error);
          expect(site.error?.message).toContain(
            `<AddToCartForm> on page /shop/mug/: product "Mug" with code "MUG-1" has a "${name}" field in the slot that customers can set, and "${name}" is a built-in Foxy parameter.`,
          );
        },
      );

      it.each(accidents)(
        "build %s with product verification off",
        async (_, field) => {
          await expect(
            builtForm(
              `<AddToCartForm name="Mug" price={10} code="MUG-1">${field}</AddToCartForm>`,
              false,
            ),
          ).resolves.toContain('name="');
        },
      );

      it("fail the build for an empty price input, with a hint to mark it --OPEN--", async () => {
        const markup = `<AddToCartForm name="Mug" code="MUG-1"><input name="price" value=""></AddToCartForm>`;
        await expect(builtForm(markup, false)).resolves.toContain(
          `<input name="price" value="">`,
        );
        const error = await builtForm(markup).catch((error: unknown) => error);
        expect(error).toMatchObject({
          message: expect.stringContaining(
            `has a "price" field in the slot that customers can set`,
          ),
          hint: expect.stringContaining(
            `To let customers set it on purpose, such as for a donation, give the field the value "--OPEN--".`,
          ),
        });
      });

      it("hint at giving a button a value", async () => {
        const error = await builtForm(
          `<AddToCartForm name="Mug" price={10} code="MUG-1"><button name="weight">Add</button></AddToCartForm>`,
        ).catch((error: unknown) => error);
        expect(error).toMatchObject({
          hint: "Give it a value. Otherwise, set it with `weight` and remove the field, or give the field a fixed value, such as a hidden input.",
        });
      });

      it.each([
        [
          "a hidden weight input",
          `<input type="hidden" name="weight" value="--OPEN--">`,
          `name="weight||${signature("MUG-1weight--OPEN--")}||open" value=""`,
        ],
        [
          "an empty hidden quantity input",
          `<input type="hidden" name="quantity" value="">`,
          `name="quantity||${signature("MUG-1quantity--OPEN--")}||open" value=""`,
        ],
      ])("sign %s as editable", async (_, field, signed) => {
        const form = await builtForm(
          `<AddToCartForm name="Mug" price={10} code="MUG-1">${field}</AddToCartForm>`,
        );
        expect(form).toContain(signed);
      });
    });

    it("sign editable fields with the main product's code from the slot", async () => {
      const form = await builtForm(
        `<AddToCartForm name="Mug" price={10}><input type="hidden" name="code" value="MUG 1"><input name="quantity" value="1"></AddToCartForm>`,
      );
      expect(form).toContain(
        `name="quantity||${signature("MUG 1quantity--OPEN--")}||open"`,
      );
    });
  });
});
