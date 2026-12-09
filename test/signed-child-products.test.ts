import { createHmac } from "node:crypto";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { describe, expect, it } from "vitest";
import { buildFixture } from "./fixture.ts";

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

const STORE = "mystore.foxycart.com";
// A fake secret, long and distinctive so that a leak can't match by chance.
const SECRET = "fake-store-secret-9f2c7e41d8b6a053";

/** Builds one page whose body is `markup`, with product verification on, and returns its HTML. */
async function builtPage(markup: string): Promise<string> {
  const site = await buildFixture({
    options: { store: STORE, productVerification: true },
    pages: {
      "index.astro": `---
import { AddToCartForm, AddToCartLink } from "@foxy.io/astro/cart";
---
<html><body>${markup}</body></html>`,
    },
    env: { FOXY_STORE_SECRET: SECRET },
  });
  if (site.error) throw site.error;
  return site.files["index.html"] ?? "";
}

/** The build error for one page whose body is `markup`, with product verification on. */
async function buildError(markup: string) {
  const site = await buildFixture({
    options: { store: STORE, productVerification: true },
    pages: {
      "index.astro": `---
import { AddToCartForm } from "@foxy.io/astro/cart";
---
<html><body>${markup}</body></html>`,
    },
    env: { FOXY_STORE_SECRET: SECRET },
  });
  return site.error;
}

/** Foxy's signature, worked out independently of the code under test. */
function signature(message: string): string {
  return createHmac("sha256", SECRET).update(message).digest("hex");
}

/** The one link's query parameters, decoded. Signed names keep their `||signature`. */
async function linkParams(markup: string): Promise<[string, string][]> {
  const [link] = findElements(parse(await builtPage(markup)), "a");
  return [...new URL(attributesOf(link!).href!).searchParams];
}

/** The `name` and `value` of each field of the one form, in document order. */
async function formFields(markup: string): Promise<[string, string][]> {
  const [form] = findElements(parse(await builtPage(markup)), "form");
  return findElements(form!, "*").flatMap((element): [string, string][] => {
    const { name, value = "" } = attributesOf(element);
    if (element.tagName === "option") return [["option", value]];
    return name === undefined ? [] : [[name, value]];
  });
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

const MUG_LID_SPOON = `name="Mug" price={10} code="MUG-1" childProducts={[{ name: "Lid", price: 2, code: "LID-1" }, { name: "Spoon", price: 1, code: "SPOON-1", isChild: false }]}`;

describe("signed childProducts", () => {
  it("signs a link's products each with its own code, and a child product's with the main product's code after it", async () => {
    expect(
      await linkParams(`<AddToCartLink ${MUG_LID_SPOON}>Buy</AddToCartLink>`),
    ).toEqual([
      [`name||${signature("MUG-1nameMug")}`, "Mug"],
      [`price||${signature("MUG-1price10")}`, "10"],
      [`code||${signature("MUG-1codeMUG-1")}`, "MUG-1"],
      [`2:name||${signature("LID-1MUG-1nameLid")}`, "Lid"],
      [`2:price||${signature("LID-1MUG-1price2")}`, "2"],
      [`2:code||${signature("LID-1MUG-1codeLID-1")}`, "LID-1"],
      [`2:parent_code||${signature("LID-1MUG-1parent_codeMUG-1")}`, "MUG-1"],
      [`3:name||${signature("SPOON-1nameSpoon")}`, "Spoon"],
      [`3:price||${signature("SPOON-1price1")}`, "1"],
      [`3:code||${signature("SPOON-1codeSPOON-1")}`, "SPOON-1"],
    ]);
  });

  it("signs a form's props and slot fields for the product each is numbered for", async () => {
    expect(
      await formFields(
        `<AddToCartForm ${MUG_LID_SPOON}>
          <select name="size" data-foxy-product="LID-1"><option>S</option></select>
          <input type="radio" name="color" value="Red" data-foxy-product="SPOON-1">
          <input type="hidden" name="2:gift" value="Yes">
          <input type="checkbox" name="engraved" value="Yes">
        </AddToCartForm>`,
      ),
    ).toEqual([
      [`name||${signature("MUG-1nameMug")}`, "Mug"],
      [`price||${signature("MUG-1price10")}`, "10"],
      [`code||${signature("MUG-1codeMUG-1")}`, "MUG-1"],
      [`2:name||${signature("LID-1MUG-1nameLid")}`, "Lid"],
      [`2:price||${signature("LID-1MUG-1price2")}`, "2"],
      [`2:code||${signature("LID-1MUG-1codeLID-1")}`, "LID-1"],
      [`2:parent_code||${signature("LID-1MUG-1parent_codeMUG-1")}`, "MUG-1"],
      [`3:name||${signature("SPOON-1nameSpoon")}`, "Spoon"],
      [`3:price||${signature("SPOON-1price1")}`, "1"],
      [`3:code||${signature("SPOON-1codeSPOON-1")}`, "SPOON-1"],
      ["2:size", ""],
      ["option", `S||${signature("LID-1MUG-1sizeS")}`],
      ["3:color", `Red||${signature("SPOON-1colorRed")}`],
      [`2:gift||${signature("LID-1MUG-1giftYes")}`, "Yes"],
      [`engraved||${signature("MUG-1engravedYes")}`, "Yes"],
    ]);
  });

  describe("editable slot fields for another product", () => {
    it("sign as open with that product's code, a quantity with a default value or a field marked --OPEN--", async () => {
      const fields = await formFields(
        `<AddToCartForm name="Mug" price={10} code="MUG-1" childProducts={[{ name: "Donation", code: "GIVE" }]}>
          <input type="number" name="quantity" value="1" data-foxy-product="GIVE">
          <input type="text" name="price" value="--OPEN--" data-foxy-product="GIVE">
          <input type="text" name="2:note">
        </AddToCartForm>`,
      );
      expect(fields.slice(-3)).toEqual([
        [`2:quantity||${signature("GIVEMUG-1quantity--OPEN--")}||open`, "1"],
        [`2:price||${signature("GIVEMUG-1price--OPEN--")}||open`, ""],
        [`2:note||${signature("GIVEMUG-1note--OPEN--")}||open`, ""],
      ]);
    });

    it.each([
      [
        "targeted at it",
        `<input type="text" name="weight" value="2" data-foxy-product="LID-1">`,
      ],
      ["numbered for it", `<input type="text" name="2:weight" value="2">`],
    ])(
      "fail the build for a built-in parameter customers can set, %s, naming the product",
      async (_, slot) => {
        const error = await buildError(
          `<AddToCartForm ${MUG_LID_SPOON}>${slot}</AddToCartForm>`,
        );
        expect(error?.message).toBe(
          '@foxy.io/astro: <AddToCartForm> on page /: product "Lid" with code "LID-1" has a "weight" field in the slot that customers can set, and "weight" is a built-in Foxy parameter.',
        );
        expect(error?.hint).toBe(
          'To let customers set it on purpose, give the field the value "--OPEN--". Otherwise, set it with `weight` and remove the field, or give the field a fixed value, such as a hidden input.',
        );
      },
    );
  });

  it("signs a main product's custom option numbered for a product in childProducts for that product", async () => {
    const params = await linkParams(
      `<AddToCartLink name="Mug" price={10} code="MUG-1" customOptions={{ "2:color": "Red" }} childProducts={[{ name: "Lid", price: 2, code: "LID-1" }]}>Buy</AddToCartLink>`,
    );
    expect(params[3]).toEqual([
      `2:color||${signature("LID-1MUG-1colorRed")}`,
      "Red",
    ]);
  });

  it("fails the build for a product in childProducts with no code, naming it", async () => {
    const error = await buildError(
      `<AddToCartForm name="Mug" price={10} code="MUG-1" childProducts={[{ name: "Spoon", price: 1, isChild: false }]} />`,
    );
    expect(error?.message).toBe(
      '@foxy.io/astro: <AddToCartForm> on page /: product "Spoon" has no `code`.',
    );
  });
});
