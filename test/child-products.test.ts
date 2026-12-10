import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { describe, expect, it } from "vitest";
import { buildFixture } from "./fixture.ts";

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

const STORE = "mystore.foxycart.com";
const SECRET = "fake-store-secret-9f2c7e41d8b6a053";

/** Builds one page whose body is `markup`, with both cart components imported. */
async function buildPage(markup: string, { productVerification = false } = {}) {
  return buildFixture({
    options: { store: STORE, productVerification },
    pages: {
      "index.astro": `---
import { AddToCartForm, AddToCartLink } from "@foxy.io/astro/cart";
---
<html><body>${markup}</body></html>`,
    },
    env: productVerification ? { FOXY_STORE_SECRET: SECRET } : {},
  });
}

/** The `[name, value]` pairs of the one link's query string, decoded. */
async function linkParams(markup: string): Promise<[string, string][]> {
  const site = await buildPage(markup);
  if (site.error) throw site.error;
  const [link, ...others] = findElements(
    parse(site.files["index.html"] ?? ""),
    "a",
  );
  expect(others).toHaveLength(0);
  const href = attributesOf(link!).href ?? "";
  return [...new URL(href).searchParams];
}

/** The page's one form. */
async function builtForm(markup: string): Promise<Element> {
  const site = await buildPage(markup);
  if (site.error) throw site.error;
  const [form, ...others] = findElements(
    parse(site.files["index.html"] ?? ""),
    "form",
  );
  expect(others).toHaveLength(0);
  return form!;
}

/** The `[name, value]` pairs of the one form's hidden fields. */
async function formFields(markup: string): Promise<[string, string][]> {
  return findElements(await builtForm(markup), "input")
    .map(attributesOf)
    .filter(({ type }) => type === "hidden")
    .map(({ name = "", value = "" }) => [name, value]);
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
    if (child.tagName === tagName) found.push(child);
    found.push(...findElements(child, tagName));
  }
  return found;
}

describe("childProducts", () => {
  it("numbers a link's products in order, as child products of the main product", async () => {
    expect(
      await linkParams(`<AddToCartLink
        name="Mug" price={10} code="MUG-1"
        childProducts={[
          { name: "Lid", price: 2, code: "LID-1" },
          { name: "Spoon", price: 1 },
        ]}
      >Buy</AddToCartLink>`),
    ).toEqual([
      ["name", "Mug"],
      ["price", "10"],
      ["code", "MUG-1"],
      ["2:name", "Lid"],
      ["2:price", "2"],
      ["2:code", "LID-1"],
      ["2:parent_code", "MUG-1"],
      ["3:name", "Spoon"],
      ["3:price", "1"],
      ["3:parent_code", "MUG-1"],
    ]);
  });

  it("numbers every field of a form's products, with the cart props after them all", async () => {
    expect(
      await formFields(`<AddToCartForm
        name="Mug" price={10} code="MUG-1" coupon="A" sessionVariables={{ ref: "fair" }}
        childProducts={[
          {
            name: "Lid",
            price: "2CAD",
            quantityMax: 1,
            ga: { item_brand: "Acme" },
            customOptions: { color: "Red", "2:size": "S" },
          },
        ]}
      ><button>Add</button></AddToCartForm>`),
    ).toEqual([
      ["name", "Mug"],
      ["price", "10"],
      ["code", "MUG-1"],
      ["2:name", "Lid"],
      ["2:price", "2CAD"],
      ["2:parent_code", "MUG-1"],
      ["2:quantity_max", "1"],
      ["2:_ga_item_brand", "Acme"],
      ["2:color", "Red"],
      ["2:2:size", "S"],
      ["coupon", "A"],
      ["h:ref", "fair"],
    ]);
  });

  it("adds a product with isChild: false on its own, with no parent code", async () => {
    expect(
      await linkParams(`<AddToCartLink
        name="Mug" price={10}
        childProducts={[{ name: "Coasters", price: 3, code: "COASTERS", isChild: false }]}
      >Buy</AddToCartLink>`),
    ).toEqual([
      ["name", "Mug"],
      ["price", "10"],
      ["2:name", "Coasters"],
      ["2:price", "3"],
      ["2:code", "COASTERS"],
    ]);
  });

  it("mixes child products and products added on their own, in array order", async () => {
    expect(
      await formFields(`<AddToCartForm
        name="Mug" price={10} code="MUG-1"
        childProducts={[
          { name: "Coasters", price: 3, isChild: false },
          { name: "Lid", price: 2, isChild: true },
          { name: "Spoon", price: 1 },
        ]}
      />`),
    ).toEqual([
      ["name", "Mug"],
      ["price", "10"],
      ["code", "MUG-1"],
      ["2:name", "Coasters"],
      ["2:price", "3"],
      ["3:name", "Lid"],
      ["3:price", "2"],
      ["3:parent_code", "MUG-1"],
      ["4:name", "Spoon"],
      ["4:price", "1"],
      ["4:parent_code", "MUG-1"],
    ]);
  });

  describe("a main product with no code", () => {
    const children = `childProducts={[{ name: "Coasters", price: 3, isChild: false }, { name: "Lid", price: 2 }]}`;

    it.each([
      [
        "<AddToCartLink>",
        `<AddToCartLink name="Mug" price={10} ${children}>Buy</AddToCartLink>`,
      ],
      [
        "<AddToCartForm>",
        `<AddToCartForm name="Mug" price={10} ${children} />`,
      ],
    ])(
      "fails the build for %s with a child product, naming the main product",
      async (component, markup) => {
        const site = await buildPage(markup);
        expect(site.error?.message).toBe(
          `@foxy.io/astro: ${component} on page /: product "Mug" has no \`code\`, which its child products need.`,
        );
        expect(site.error?.hint).toContain("isChild: false");
      },
    );

    it("fails the build with product verification on too", async () => {
      const site = await buildPage(
        `<AddToCartLink name="Mug" price={10} childProducts={[{ name: "Lid", price: 2, code: "LID-1" }]}>Buy</AddToCartLink>`,
        { productVerification: true },
      );
      expect(site.error?.message).toBe(
        '@foxy.io/astro: <AddToCartLink> on page /: product "Mug" has no `code`.',
      );
    });

    it("is not an error when every product has isChild: false", async () => {
      const site = await buildPage(
        `<AddToCartLink name="Mug" price={10} childProducts={[{ name: "Coasters", price: 3, isChild: false }]}>Buy</AddToCartLink>`,
      );
      expect(site.error).toBeUndefined();
    });

    it("can take the code from a fixed slot field, as child products' parent code", async () => {
      expect(
        await formFields(
          `<AddToCartForm name="Mug" price={10} childProducts={[{ name: "Lid", price: 2 }]}><input type="hidden" name="code" value="MUG-1"></AddToCartForm>`,
        ),
      ).toEqual([
        ["name", "Mug"],
        ["price", "10"],
        ["2:name", "Lid"],
        ["2:price", "2"],
        ["2:parent_code", "MUG-1"],
        ["code", "MUG-1"],
      ]);
    });

    it.each([
      [
        "a select",
        `<select name="code"><option>MUG-1</option></select>`,
        `has a "code" field in the slot that isn't a fixed value.`,
      ],
      [
        "two hidden inputs",
        `<input type="hidden" name="code" value="A"><input type="hidden" name="code" value="B">`,
        `has more than one "code" field in the slot.`,
      ],
      [
        "an empty hidden input",
        `<input type="hidden" name="code" value="">`,
        "has no `code`, which its child products need.",
      ],
    ])(
      "fails the build with a child product and %s as its code",
      async (_, slot, problem) => {
        const site = await buildPage(
          `<AddToCartForm name="Mug" price={10} childProducts={[{ name: "Lid", price: 2 }]}>${slot}</AddToCartForm>`,
        );
        expect(site.error?.message).toBe(
          `@foxy.io/astro: <AddToCartForm> on page /: product "Mug" ${problem}`,
        );
      },
    );

    it("doesn't check slot code fields when no product is a child", async () => {
      const site = await buildPage(
        `<AddToCartForm name="Mug" price={10} childProducts={[{ name: "Coasters", price: 3, isChild: false }]}><select name="code"><option>MUG-1</option></select></AddToCartForm>`,
      );
      expect(site.error).toBeUndefined();
    });
  });

  describe("a child product's errors", () => {
    it.each([
      [
        "no name",
        `{ price: 2, code: "LID-1" }`,
        'product with code "LID-1" has no `name`.',
      ],
      [
        "no name or code",
        `{ price: 2 }`,
        "the product at childProducts[1], with no name or code, has no `name`.",
      ],
      ["no price", `{ name: "Lid" }`, 'product "Lid" has no `price`.'],
      [
        "a custom option named like a built-in parameter",
        `{ name: "Lid", price: 2, customOptions: { parent_code: "X" } }`,
        'product "Lid" has a custom option named "parent_code", which is a built-in Foxy parameter.',
      ],
      [
        "a cart prop",
        `{ name: "Lid", price: 2, coupon: "A" }`,
        'product "Lid" in `childProducts` has the prop "coupon", which it can\'t take.',
      ],
      [
        "session variables",
        `{ name: "Lid", price: 2, sessionVariables: { ref: "x" } }`,
        'product "Lid" in `childProducts` has the prop "sessionVariables", which it can\'t take.',
      ],
      [
        "a prop that isn't a product prop",
        `{ name: "Lid", price: 2, parentCode: "X" }`,
        'product "Lid" in `childProducts` has the prop "parentCode", which it can\'t take.',
      ],
    ])(
      "fails the build for %s, naming the product",
      async (_, child, problem) => {
        const site = await buildPage(
          `<AddToCartLink name="Mug" price={10} code="MUG-1" childProducts={[{ name: "Coasters", price: 3 }, ${child}]}>Buy</AddToCartLink>`,
        );
        expect(site.error?.message).toBe(
          `@foxy.io/astro: <AddToCartLink> on page /: ${problem}`,
        );
      },
    );

    it("fails the build for a field set both by a child product's prop and in the slot", async () => {
      const site = await buildPage(
        `<AddToCartForm name="Mug" price={10} code="MUG-1" childProducts={[{ name: "Lid", price: 2, customOptions: { color: "Red" } }]}><input type="hidden" name="2:color" value="Blue"></AddToCartForm>`,
      );
      expect(site.error?.message).toBe(
        '@foxy.io/astro: <AddToCartForm> on page /: product "Lid" has the field "2:color" set both by a prop and in the slot.',
      );
      expect(site.error?.hint).toBe(
        'Remove `customOptions={{ color: … }}` or the slot\'s "2:color" field.',
      );
    });

    it("is not a duplicate when the main product and a child product set the same field", async () => {
      const site = await buildPage(
        `<AddToCartForm name="Mug" price={10} code="MUG-1" childProducts={[{ name: "Lid", price: 2, quantity: 1, customOptions: { color: "Blue" } }]}><input type="number" name="quantity" value="1"><input type="hidden" name="color" value="Red"></AddToCartForm>`,
      );
      expect(site.error).toBeUndefined();
    });
  });

  it("fails the build for a prefixed custom option that clashes with a child product's field", async () => {
    const site = await buildPage(
      `<AddToCartLink name="Mug" price={10} code="MUG-1" customOptions={{ "2:color": "Red" }} childProducts={[{ name: "Lid", price: 2, customOptions: { color: "Blue" } }]}>Buy</AddToCartLink>`,
    );
    expect(site.error?.message).toBe(
      '@foxy.io/astro: <AddToCartLink> on page /: product "Lid" has the field "2:color", which product "Mug" also sets.',
    );
  });
});

/** The attributes of each of the one form's inputs that aren't hidden, selects and textareas. */
async function formElements(markup: string): Promise<Record<string, string>[]> {
  const form = await builtForm(markup);
  return ["input", "select", "textarea"]
    .flatMap((tagName) => findElements(form, tagName))
    .map(attributesOf)
    .filter(({ type }) => type !== "hidden");
}

describe("data-foxy-product", () => {
  const products = `name="Mug" price={10} code="MUG-1" childProducts={[{ name: "Lid", price: 2, code: "LID-1" }, { name: "Spoon", price: 1, code: "SPOON-1", isChild: false }]}`;

  it("gives a slot field the prefix of the product whose code it names, and removes the attribute", async () => {
    expect(
      await formElements(
        `<AddToCartForm ${products}><select name="color" data-foxy-product="SPOON-1"><option>Red</option></select></AddToCartForm>`,
      ),
    ).toEqual([{ name: "3:color" }]);
  });

  it("leaves a slot field without the attribute to the main product", async () => {
    expect(
      await formElements(
        `<AddToCartForm ${products}><input name="engraving"><input type="number" name="quantity" value="1" data-foxy-product="LID-1"></AddToCartForm>`,
      ),
    ).toEqual([
      { name: "engraving" },
      { type: "number", name: "2:quantity", value: "1" },
    ]);
  });

  it("can name the main product's code, which leaves the field unprefixed", async () => {
    expect(
      await formElements(
        `<AddToCartForm ${products}><input name="engraving" data-foxy-product="MUG-1"></AddToCartForm>`,
      ),
    ).toEqual([{ name: "engraving" }]);
  });

  it("targets a field inside a template, which a script can add to the form", async () => {
    const site = await buildPage(
      `<AddToCartForm ${products}><template><input name="color" data-foxy-product="LID-1"></template></AddToCartForm>`,
    );
    expect(site.files?.["index.html"]).toContain(
      '<template><input name="2:color"></template>',
    );
  });

  it("leaves the attribute on an element that isn't a form field", async () => {
    const site = await buildPage(
      `<AddToCartForm ${products}><fieldset data-foxy-product="LID-1"></fieldset></AddToCartForm>`,
    );
    expect(site.files?.["index.html"]).toContain(
      '<fieldset data-foxy-product="LID-1"></fieldset>',
    );
  });

  it.each([
    [
      "matches no product",
      products,
      "CUP-1",
      "which matches no product's `code`.",
      'Use the code of a product in the form: "MUG-1", "LID-1", "SPOON-1".',
    ],
    [
      "is empty",
      products,
      "",
      "which matches no product's `code`.",
      'Use the code of a product in the form: "MUG-1", "LID-1", "SPOON-1".',
    ],
    [
      "matches a product with no code",
      `name="Mug" price={10} childProducts={[{ name: "Lid", price: 2, isChild: false }]}`,
      "Lid",
      "which matches no product's `code`.",
      'Give the product it\'s for a code, such as code="LID-1".',
    ],
    [
      "matches both the main product and a child product",
      `name="Mug" price={10} code="MUG-1" childProducts={[{ name: "Lid", price: 2, code: "MUG-1" }]}`,
      "MUG-1",
      "which matches more than one product's `code`.",
      "Give each product in the form its own code.",
    ],
    [
      "matches two child products",
      `name="Mug" price={10} code="MUG-1" childProducts={[{ name: "Lid", price: 2, code: "LID-1" }, { name: "Spare lid", price: 2, code: "LID-1" }]}`,
      "LID-1",
      "which matches more than one product's `code`.",
      "Give each product in the form its own code.",
    ],
  ])(
    "fails the build for a code that %s",
    async (_, props, target, problem, hint) => {
      const site = await buildPage(
        `<AddToCartForm ${props}><select name="color" data-foxy-product="${target}"><option>Red</option></select></AddToCartForm>`,
      );
      expect(site.error?.message).toBe(
        `@foxy.io/astro: <AddToCartForm> on page /: product "Mug" has a "color" field in the slot with data-foxy-product="${target}", ${problem}`,
      );
      expect(site.error?.hint).toBe(hint);
    },
  );

  it.each([false, true])(
    "fails the build for a targeted field that duplicates that product's prop, naming the product, with product verification %s",
    async (productVerification) => {
      const site = await buildPage(
        `<AddToCartForm name="Mug" price={10} code="MUG-1" childProducts={[{ name: "Lid", price: 2, code: "LID-1", quantity: 1 }]}><input type="number" name="quantity" value="1" data-foxy-product="LID-1"></AddToCartForm>`,
        { productVerification },
      );
      expect(site.error?.message).toBe(
        '@foxy.io/astro: <AddToCartForm> on page /: product "Lid" has the field "2:quantity" set both by a prop and in the slot.',
      );
      expect(site.error?.hint).toBe(
        'Remove `quantity` or the slot\'s "2:quantity" field.',
      );
    },
  );

  it("is not a duplicate when the targeted field duplicates another product's prop", async () => {
    const site = await buildPage(
      `<AddToCartForm name="Mug" price={10} code="MUG-1" quantity={1} childProducts={[{ name: "Lid", price: 2, code: "LID-1" }]}><input type="number" name="quantity" value="1" data-foxy-product="LID-1"></AddToCartForm>`,
    );
    expect(site.error).toBeUndefined();
  });

  it("takes a product's price from a targeted price field", async () => {
    const markup = `<AddToCartForm name="Mug" price={10} code="MUG-1" childProducts={[{ name: "Donation", code: "GIVE" }]}><input type="number" name="price" data-foxy-product="GIVE"></AddToCartForm>`;
    expect(await formElements(markup)).toEqual([
      { type: "number", name: "2:price" },
    ]);
  });

  it("doesn't take the main product's price from a field targeted at another product", async () => {
    const site = await buildPage(
      `<AddToCartForm name="Mug" code="MUG-1" childProducts={[{ name: "Lid", code: "LID-1" }]}><input type="number" name="price" data-foxy-product="LID-1"></AddToCartForm>`,
    );
    expect(site.error?.message).toBe(
      '@foxy.io/astro: <AddToCartForm> on page /: product "Mug" has no `price`.',
    );
  });

  it("signs a field targeted at the main product, with product verification on", async () => {
    const site = await buildPage(
      `<AddToCartForm name="Mug" price={10} code="MUG-1"><input type="hidden" name="color" value="Red" data-foxy-product="MUG-1"></AddToCartForm>`,
      { productVerification: true },
    );
    expect(site.files?.["index.html"]).toMatch(
      /<input type="hidden" name="color\|\|[0-9a-f]{64}" value="Red">/,
    );
  });

  it("lets a checkbox make a child product optional, after a hidden quantity of 0", async () => {
    const site = await buildPage(
      `<AddToCartForm name="Mug" price={10} code="MUG-1" childProducts={[{ name: "Lid", price: 2, code: "LID-1" }]}><input type="hidden" name="quantity" value="0" data-foxy-product="LID-1"><input type="checkbox" name="quantity" value="1" data-foxy-product="LID-1"></AddToCartForm>`,
    );
    expect(site.files?.["index.html"]).toContain(
      '<input type="hidden" name="2:quantity" value="0"><input type="checkbox" name="2:quantity" value="1">',
    );
  });

  it("can name the main product's code set by a fixed slot field", async () => {
    expect(
      await formElements(
        `<AddToCartForm name="Mug" price={10} childProducts={[{ name: "Lid", price: 2, code: "LID-1", isChild: false }]}><input type="hidden" name="code" value="MUG-1"><input name="engraving" data-foxy-product="MUG-1"></AddToCartForm>`,
      ),
    ).toEqual([{ name: "engraving" }]);
  });

  it("fails the build when a fixed slot field's code matches a child product's code too", async () => {
    const site = await buildPage(
      `<AddToCartForm name="Mug" price={10} childProducts={[{ name: "Lid", price: 2, code: "MUG-1", isChild: false }]}><input type="hidden" name="code" value="MUG-1"><input name="engraving" data-foxy-product="MUG-1"></AddToCartForm>`,
    );
    expect(site.error?.message).toBe(
      '@foxy.io/astro: <AddToCartForm> on page /: product "Mug" has a "engraving" field in the slot with data-foxy-product="MUG-1", which matches more than one product\'s `code`.',
    );
  });

  it("doesn't number again a field already numbered for the product it names", async () => {
    expect(
      await formElements(
        `<AddToCartForm ${products}><input type="number" name="2:quantity" value="1" data-foxy-product="LID-1"></AddToCartForm>`,
      ),
    ).toEqual([{ type: "number", name: "2:quantity", value: "1" }]);
  });

  it.each([
    ["a child product", "3:color", "LID-1"],
    ["the main product", "2:color", "MUG-1"],
  ])(
    "fails the build for a field whose prefix isn't that of the product it names, %s",
    async (_, name, target) => {
      const site = await buildPage(
        `<AddToCartForm ${products}><input name="${name}" data-foxy-product="${target}"></AddToCartForm>`,
      );
      expect(site.error?.message).toBe(
        `@foxy.io/astro: <AddToCartForm> on page /: product "Mug" has a "${name}" field in the slot with data-foxy-product="${target}", but its prefix is another product's.`,
      );
      expect(site.error?.hint).toBe(
        `Remove the "${name.split(":")[0]}:" prefix: the field is numbered for the product it names.`,
      );
    },
  );

  it.each([
    ["a cart parameter", "coupon"],
    ["a session variable", "h:ref"],
    ["a checkout prefill field", "customer_email"],
    ["a UTM tag", "utm_source"],
    ["a cart parameter with the product's prefix", "2:coupon"],
  ])("fails the build for %s pointed at another product", async (_, name) => {
    const site = await buildPage(
      `<AddToCartForm ${products}><input type="hidden" name="${name}" value="x" data-foxy-product="LID-1"></AddToCartForm>`,
    );
    const bare = name.replace("2:", "");
    const prefix = name === bare ? "" : ' and the "2:" prefix';
    expect(site.error?.message).toBe(
      `@foxy.io/astro: <AddToCartForm> on page /: product "Mug" has a "${name}" field in the slot with data-foxy-product="LID-1", but "${bare}" applies to the whole cart.`,
    );
    expect(site.error?.hint).toBe(
      `Remove data-foxy-product${prefix}: Foxy only applies "${bare}" to the cart when it isn't numbered for a product.`,
    );
  });

  it("allows a cart field pointed at the main product", async () => {
    expect(
      await formElements(
        `<AddToCartForm ${products}><input name="coupon" data-foxy-product="MUG-1"></AddToCartForm>`,
      ),
    ).toEqual([{ name: "coupon" }]);
  });
});

describe("fields numbered by hand", () => {
  const products = `name="Mug" price={10} code="MUG-1" childProducts={[{ name: "Lid", price: 2, code: "LID-1" }, { name: "Spoon", price: 1, code: "SPOON-1", isChild: false }]}`;

  it.each([false, true])(
    "fail the build for a slot field numbered for no product in the form, with product verification %s",
    async (productVerification) => {
      const site = await buildPage(
        `<AddToCartForm ${products}><input name="4:color"></AddToCartForm>`,
        { productVerification },
      );
      expect(site.error?.message).toBe(
        '@foxy.io/astro: <AddToCartForm> on page /: product "Mug" has a "4:color" field in the slot, numbered for no product in the form.',
      );
      expect(site.error?.hint).toBe(
        'Products are numbered for you: remove the "4:" prefix, and point the field at a product with data-foxy-product and its code.',
      );
    },
  );

  it.each([false, true])(
    "fail the build for a slot field that applies to the whole cart, numbered for a product, with product verification %s",
    async (productVerification) => {
      const site = await buildPage(
        `<AddToCartForm ${products}><template><input type="hidden" name="2:coupon" value="x"></template></AddToCartForm>`,
        { productVerification },
      );
      expect(site.error?.message).toBe(
        '@foxy.io/astro: <AddToCartForm> on page /: product "Mug" has a "2:coupon" field in the slot, but "coupon" applies to the whole cart.',
      );
      expect(site.error?.hint).toBe(
        'Remove the "2:" prefix: Foxy only applies "coupon" to the cart when it isn\'t numbered for a product.',
      );
    },
  );

  // Foxy reads `1:` as a product of its own, not as the unprefixed main product.
  it("fail the build for a slot field numbered 1:, which is no product in the form", async () => {
    const site = await buildPage(
      `<AddToCartForm ${products}><input name="1:color"></AddToCartForm>`,
    );
    expect(site.error?.message).toBe(
      '@foxy.io/astro: <AddToCartForm> on page /: product "Mug" has a "1:color" field in the slot, numbered for no product in the form.',
    );
  });

  it("allow a slot field numbered for a product in the form", async () => {
    expect(
      await formElements(
        `<AddToCartForm ${products}><input name="3:color"></AddToCartForm>`,
      ),
    ).toEqual([{ name: "3:color" }]);
  });

  it.each([
    [
      "numbered for no product",
      `name="Mug" price={10} code="MUG-1" customOptions={{ "2:color": "Red" }}`,
      'product "Mug" has a custom option named "2:color", numbered for no product.',
      "Products are numbered for you: give the custom option to the product in `childProducts` it's for, without the prefix.",
    ],
    [
      "that applies to the whole cart, on a product in childProducts",
      `name="Mug" price={10} code="MUG-1" childProducts={[{ name: "Lid", price: 2, customOptions: { customer_email: "a@example.com" } }]}`,
      'product "Lid" has a custom option named "customer_email", which applies to the whole cart.',
      'Give it to the main product: Foxy only applies "customer_email" to the cart when it isn\'t numbered for a product.',
    ],
    [
      "that applies to the whole cart, numbered for a product",
      `name="Mug" price={10} code="MUG-1" customOptions={{ "2:customer_email": "a@example.com" }} childProducts={[{ name: "Lid", price: 2 }]}`,
      'product "Mug" has a custom option named "2:customer_email", but "customer_email" applies to the whole cart.',
      'Remove the "2:" prefix: Foxy only applies "customer_email" to the cart when it isn\'t numbered for a product.',
    ],
  ])(
    "fail the build for a custom option %s",
    async (_, props, problem, hint) => {
      const site = await buildPage(
        `<AddToCartLink ${props}>Buy</AddToCartLink>`,
      );
      expect(site.error?.message).toBe(
        `@foxy.io/astro: <AddToCartLink> on page /: ${problem}`,
      );
      expect(site.error?.hint).toBe(hint);
    },
  );
});
