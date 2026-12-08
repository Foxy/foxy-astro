import { describe, expect, it } from "vitest";
import { buildFixture } from "./fixture.ts";

const STORE = "mystore.foxycart.com";
const CART = "https://mystore.foxycart.com/cart";

/** Builds one page whose body is `markup`, with `<AddToCartLink>` imported. */
async function buildPage(markup: string) {
  return buildFixture({
    options: { store: STORE },
    pages: {
      "index.astro": `---
import { AddToCartLink } from "@foxy.io/astro/cart";
---
<html><body>${markup}</body></html>`,
    },
  });
}

/** The `<a>` elements in the built page, as their attributes plus inner HTML. */
async function builtLinks(markup: string) {
  const site = await buildPage(markup);
  if (site.error) throw site.error;
  const html = site.files["index.html"] ?? "";
  return [...html.matchAll(/<a\b([^>]*)>(.*?)<\/a>/gs)].map((match) => {
    const attributes: Record<string, string> = {};
    for (const attr of match[1]!.matchAll(/([^\s=]+)(?:="([^"]*)")?/g)) {
      // Browsers keep the first of two same-named attributes.
      attributes[attr[1]!] ??= decodeEntities(attr[2] ?? "");
    }
    return { attributes, content: match[2]! };
  });
}

function decodeEntities(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

async function builtHref(markup: string) {
  const links = await builtLinks(markup);
  expect(links).toHaveLength(1);
  return links[0]!.attributes.href!;
}

describe("<AddToCartLink>", () => {
  it("links to the hosted cart with name and price as query parameters", async () => {
    expect(
      await builtHref(
        `<AddToCartLink name="Mug" price={10}>Buy</AddToCartLink>`,
      ),
    ).toBe(`${CART}?name=Mug&price=10`);
  });

  it("maps every product prop to its Foxy parameter", async () => {
    const href = await builtHref(`<AddToCartLink
      discountPricePercentage="P"
      discountPriceAmount="PA"
      discountQuantityPercentage="QP"
      discountQuantityAmount="QA"
      subEndDate="1y"
      subStartDate={20270101}
      subFrequency="1m"
      shipTo="Mom"
      height={4}
      width={3}
      length={2}
      weight={1.5}
      expires={15}
      category="mugs"
      quantityMax={9}
      quantityMin={2}
      quantity={3}
      url="/mug"
      image="/mug.png"
      code="MUG-1"
      price={10}
      name="Mug"
    >Buy</AddToCartLink>`);
    expect([...new URL(href).searchParams]).toEqual([
      ["name", "Mug"],
      ["price", "10"],
      ["code", "MUG-1"],
      ["image", "/mug.png"],
      ["url", "/mug"],
      ["quantity", "3"],
      ["quantity_min", "2"],
      ["quantity_max", "9"],
      ["category", "mugs"],
      ["expires", "15"],
      ["weight", "1.5"],
      ["length", "2"],
      ["width", "3"],
      ["height", "4"],
      ["shipto", "Mom"],
      ["sub_frequency", "1m"],
      ["sub_startdate", "20270101"],
      ["sub_enddate", "1y"],
      ["discount_quantity_amount", "QA"],
      ["discount_quantity_percentage", "QP"],
      ["discount_price_amount", "PA"],
      ["discount_price_percentage", "P"],
    ]);
  });

  it.each([
    ["a number", "{12.5}", "12.5"],
    ["a string", '"12.50"', "12.50"],
    ["a currency-suffixed string", '"10CAD"', "10CAD"],
  ])("accepts price as %s", async (_, price, sent) => {
    const href = await builtHref(
      `<AddToCartLink name="Mug" price=${price}>Buy</AddToCartLink>`,
    );
    expect(new URL(href).searchParams.get("price")).toBe(sent);
  });

  it("leaves out props that are undefined", async () => {
    expect(
      await builtHref(
        `<AddToCartLink name="Mug" price={10} code={undefined} quantity={undefined}>Buy</AddToCartLink>`,
      ),
    ).toBe(`${CART}?name=Mug&price=10`);
  });

  // Foxy drops a parameter whose value is empty. Session variables are still sent.
  it("leaves out props whose value is empty", async () => {
    const href = await builtHref(
      `<AddToCartLink name="Mug" price={10} code="" image="" customOptions={{ note: "" }} ga={{ item_brand: "" }} coupon={[]} redirect="" utm={{ utm_source: "" }} sessionVariables={{ ref: "" }}>Buy</AddToCartLink>`,
    );
    expect([...new URL(href).searchParams]).toEqual([
      ["name", "Mug"],
      ["price", "10"],
      ["h:ref", ""],
    ]);
  });

  it("URL-encodes special characters", async () => {
    expect(
      await builtHref(
        `<AddToCartLink name={"Tea & Mug = #1? 50% off+more/ünï"} price="10" code="A B">Buy</AddToCartLink>`,
      ),
    ).toBe(
      `${CART}?name=Tea%20%26%20Mug%20%3D%20%231%3F%2050%25%20off%2Bmore%2F%C3%BCn%C3%AF&price=10&code=A%20B`,
    );
  });

  it("passes other attributes through to the link, and keeps its own href", async () => {
    const [link] = await builtLinks(
      `<AddToCartLink name="Mug" price={10} class="buy" rel="nofollow" target="_top" data-sku="m1" aria-label="Buy Mug" href="/ignored">Buy</AddToCartLink>`,
    );
    expect(link!.attributes).toEqual({
      class: "buy",
      rel: "nofollow",
      target: "_top",
      "data-sku": "m1",
      "aria-label": "Buy Mug",
      href: `${CART}?name=Mug&price=10`,
    });
  });

  it("renders the slot as the link's content", async () => {
    const [link] = await builtLinks(
      `<AddToCartLink name="Mug" price={10}><img src="/mug.png" alt=""> Buy <strong>now</strong></AddToCartLink>`,
    );
    expect(link!.content).toBe(
      `<img src="/mug.png" alt=""> Buy <strong>now</strong>`,
    );
  });

  it.each([
    [
      "name",
      `<AddToCartLink price={10} code="MUG-1">Buy</AddToCartLink>`,
      'product with code "MUG-1" has no `name`',
    ],
    [
      "name",
      `<AddToCartLink name="  " price={10}>Buy</AddToCartLink>`,
      "a product with no name or code has no `name`",
    ],
    [
      "price",
      `<AddToCartLink name="Mug">Buy</AddToCartLink>`,
      'product "Mug" has no `price`',
    ],
    [
      "price",
      `<AddToCartLink name="Mug" price="">Buy</AddToCartLink>`,
      'product "Mug" has no `price`',
    ],
  ])(
    "fails the build when %s is missing: %s",
    async (prop, markup, problem) => {
      const site = await buildPage(markup);
      expect(site.error).toBeInstanceOf(Error);
      expect(site.error?.message).toContain(
        `<AddToCartLink> on page /: ${problem}.`,
      );
      expect(site.error?.hint).toContain(`Give the product a ${prop}`);
    },
  );

  describe("Google Analytics parameters", () => {
    it("sends each `ga` key as a _ga_ parameter, after the other product parameters", async () => {
      const href = await builtHref(`<AddToCartLink
        ga={{
          location_id: "L",
          item_variant: "V",
          item_list_name: "LN",
          item_list_id: "LI",
          item_category5: "C5",
          item_category4: "C4",
          item_category3: "C3",
          item_category2: "C2",
          item_category: "C1",
          item_brand: "Acme",
          affiliation: "Shop",
          item_name: "Mug & Co",
          item_id: "MUG-1",
        }}
        coupon="SAVE10"
        code="MUG-1"
        price={10}
        name="Mug"
      >Buy</AddToCartLink>`);
      expect([...new URL(href).searchParams]).toEqual([
        ["name", "Mug"],
        ["price", "10"],
        ["code", "MUG-1"],
        ["_ga_item_id", "MUG-1"],
        ["_ga_item_name", "Mug & Co"],
        ["_ga_affiliation", "Shop"],
        ["_ga_item_brand", "Acme"],
        ["_ga_item_category", "C1"],
        ["_ga_item_category2", "C2"],
        ["_ga_item_category3", "C3"],
        ["_ga_item_category4", "C4"],
        ["_ga_item_category5", "C5"],
        ["_ga_item_list_id", "LI"],
        ["_ga_item_list_name", "LN"],
        ["_ga_item_variant", "V"],
        ["_ga_location_id", "L"],
        ["coupon", "SAVE10"],
      ]);
    });

    it("leaves out `ga` keys that are undefined", async () => {
      expect(
        await builtHref(
          `<AddToCartLink name="Mug" price={10} ga={{ item_id: undefined, item_brand: "Acme" }}>Buy</AddToCartLink>`,
        ),
      ).toBe(`${CART}?name=Mug&price=10&_ga_item_brand=Acme`);
    });

    it.each([
      [
        "an unknown key",
        `ga={{ item_sku: "X" }}`,
        'has an unknown `ga` key "item_sku".',
      ],
      [
        "a value over 255 characters",
        `ga={{ item_name: "x".repeat(256) }}`,
        "has a `ga.item_name` over 255 characters (256).",
      ],
    ])("fails the build for %s", async (_, prop, problem) => {
      const site = await buildPage(
        `<AddToCartLink name="Mug" price={10} ${prop}>Buy</AddToCartLink>`,
      );
      expect(site.error).toBeInstanceOf(Error);
      expect(site.error?.message).toContain(
        `<AddToCartLink> on page /: product "Mug" ${problem}`,
      );
    });
  });

  describe("custom options", () => {
    it("sends each custom option under its key as written, after the product's other parameters", async () => {
      const href = await builtHref(`<AddToCartLink
        customOptions={{ "Gift Wrap": "Yes{p+3}", color: "Red", size: 12 }}
        ga={{ item_id: "MUG-1" }}
        coupon="SAVE10"
        price={10}
        name="Mug"
      >Buy</AddToCartLink>`);
      expect([...new URL(href).searchParams]).toEqual([
        ["name", "Mug"],
        ["price", "10"],
        ["_ga_item_id", "MUG-1"],
        ["Gift Wrap", "Yes{p+3}"],
        ["color", "Red"],
        ["size", "12"],
        ["coupon", "SAVE10"],
      ]);
    });

    it.each([
      ["price", "Use `price` instead"],
      ["quantity", "Use `quantity` instead"],
      ["sub_frequency", "Use `subFrequency` instead"],
      ["_ga_item_brand", "Use `ga={{ item_brand: … }}` instead"],
      ["parent_code", "Rename the custom option."],
      ["coupon", "Use `coupon` instead"],
      ["template_set", "Use `templateSet` instead"],
      ["_ke", "Use `_ke` instead"],
      ["utm_source", "Use `utm={{ utm_source: … }}` instead"],
      ["output", "Rename the custom option."],
    ])(
      "fails the build for a custom option named %j, a built-in parameter",
      async (key, hint) => {
        const site = await buildPage(
          `<AddToCartLink name="Mug" price={10} customOptions={{ color: "Red", "${key}": "X" }}>Buy</AddToCartLink>`,
        );
        expect(site.error).toBeInstanceOf(Error);
        expect(site.error?.message).toContain(
          `<AddToCartLink> on page /: product "Mug" has a custom option named "${key}", which is a built-in Foxy parameter.`,
        );
        expect(site.error?.hint).toContain(hint);
      },
    );

    it("fails the build for a custom option named like a session variable", async () => {
      const site = await buildPage(
        `<AddToCartLink name="Mug" price={10} customOptions={{ "h:ref": "fair" }}>Buy</AddToCartLink>`,
      );
      expect(site.error).toBeInstanceOf(Error);
      expect(site.error?.message).toContain(
        '<AddToCartLink> on page /: product "Mug" has a custom option named "h:ref", which is a session variable.',
      );
      expect(site.error?.hint).toContain(
        "Use `sessionVariables={{ ref: … }}` instead",
      );
    });

    it("sends keys that only look like Foxy's, such as a product prefix or an unknown UTM tag, as written", async () => {
      const href = await builtHref(
        `<AddToCartLink name="Mug" price={10} customOptions={{ "2:color": "Red", utm_foo: "x" }}>Buy</AddToCartLink>`,
      );
      expect([...new URL(href).searchParams]).toEqual([
        ["name", "Mug"],
        ["price", "10"],
        ["2:color", "Red"],
        ["utm_foo", "x"],
      ]);
    });

    const hundredOptions = `Object.fromEntries(Array.from({ length: 100 }, (_, i) => ["option" + i, "x"]))`;

    it("accepts custom options at Foxy's limits", async () => {
      const href = await builtHref(`<AddToCartLink
        customOptions={{ ...${hundredOptions}, option0: undefined, ["n".repeat(100)]: "v".repeat(1024) }}
        price={10}
        name="Mug"
      >Buy</AddToCartLink>`);
      const params = [...new URL(href).searchParams];
      expect(params).toHaveLength(2 + 100);
      expect(params.at(-1)).toEqual(["n".repeat(100), "v".repeat(1024)]);
    });

    it.each([
      [
        "more than 100 custom options",
        `{ ...${hundredOptions}, extra: "x" }`,
        "has 101 custom options, over Foxy's limit of 100.",
      ],
      [
        "a name over 100 characters",
        `{ ["n".repeat(101)]: "x" }`,
        `has a custom option named "${"n".repeat(101)}", a name over 100 characters (101).`,
      ],
      [
        "a value over 1024 characters",
        `{ engraving: "v".repeat(1025) }`,
        'has a custom option named "engraving", a value over 1024 characters (1025).',
      ],
    ])("fails the build for %s", async (_, options, problem) => {
      const site = await buildPage(
        `<AddToCartLink name="Mug" price={10} customOptions={${options}}>Buy</AddToCartLink>`,
      );
      expect(site.error).toBeInstanceOf(Error);
      expect(site.error?.message).toContain(
        `<AddToCartLink> on page /: product "Mug" ${problem}`,
      );
    });
  });

  describe("session variables", () => {
    it("fails the build for a key that already has the h: prefix", async () => {
      const site = await buildPage(
        `<AddToCartLink name="Mug" price={10} sessionVariables={{ "h:ref": "fair" }}>Buy</AddToCartLink>`,
      );
      expect(site.error).toBeInstanceOf(Error);
      expect(site.error?.message).toContain(
        '<AddToCartLink> on page /: product "Mug" has a session variable named "h:ref", which already has the h: prefix.',
      );
      expect(site.error?.hint).toContain("Use `sessionVariables={{ ref: … }}`");
    });

    it("sends each session variable with an h: prefix, after the cart parameters", async () => {
      const href = await builtHref(`<AddToCartLink
        sessionVariables={{ referrer: "Spring Fair", shipto_residential: true, visits: 3, unused: undefined }}
        utm={{ utm_source: "newsletter" }}
        customOptions={{ color: "Red" }}
        price={10}
        name="Mug"
      >Buy</AddToCartLink>`);
      expect([...new URL(href).searchParams]).toEqual([
        ["name", "Mug"],
        ["price", "10"],
        ["color", "Red"],
        ["utm_source", "newsletter"],
        ["h:referrer", "Spring Fair"],
        ["h:shipto_residential", "true"],
        ["h:visits", "3"],
      ]);
    });
  });

  describe("cart parameters", () => {
    it("maps every cart prop to its Foxy parameter, after the product's fields", async () => {
      const href = await builtHref(`<AddToCartLink
        _ke="KE"
        utm={{
          utm_content: "hero",
          utm_term: "mugs",
          utm_campaign: "winter",
          utm_medium: "email",
          utm_source: "newsletter",
        }}
        templateSet="eur"
        redirect="thanks.html"
        coupon="SAVE10"
        empty
        cart="checkout"
        name="Mug"
        price={10}
      >Buy</AddToCartLink>`);
      expect([...new URL(href).searchParams]).toEqual([
        ["name", "Mug"],
        ["price", "10"],
        ["cart", "checkout"],
        ["empty", "true"],
        ["coupon", "SAVE10"],
        ["redirect", "thanks.html"],
        ["template_set", "eur"],
        ["_ke", "KE"],
        ["utm_source", "newsletter"],
        ["utm_medium", "email"],
        ["utm_campaign", "winter"],
        ["utm_term", "mugs"],
        ["utm_content", "hero"],
      ]);
    });

    it.each([
      ["{false}", null],
      ['"reset"', "reset"],
    ])("sends empty=%s as %j", async (prop, sent) => {
      const href = await builtHref(
        `<AddToCartLink name="Mug" price={10} empty=${prop}>Buy</AddToCartLink>`,
      );
      expect(new URL(href).searchParams.get("empty")).toBe(sent);
    });

    it("leaves out `utm` keys that are undefined", async () => {
      expect(
        await builtHref(
          `<AddToCartLink name="Mug" price={10} utm={{ utm_source: "newsletter", utm_term: undefined }}>Buy</AddToCartLink>`,
        ),
      ).toBe(`${CART}?name=Mug&price=10&utm_source=newsletter`);
    });

    it("fails the build for an unknown `utm` key", async () => {
      const site = await buildPage(
        `<AddToCartLink name="Mug" price={10} utm={{ source: "newsletter" }}>Buy</AddToCartLink>`,
      );
      expect(site.error).toBeInstanceOf(Error);
      expect(site.error?.message).toContain(
        '<AddToCartLink> on page /: product "Mug" has an unknown `utm` key "source".',
      );
      expect(site.error?.hint).toContain("utm_source, utm_medium");
    });

    it("joins several coupons with commas", async () => {
      const href = await builtHref(
        `<AddToCartLink name="Mug" price={10} coupon={["SAVE10", "FREESHIP"]}>Buy</AddToCartLink>`,
      );
      expect(href).toBe(`${CART}?name=Mug&price=10&coupon=SAVE10%2CFREESHIP`);
    });

    it("URL-encodes a redirect path with its own query string", async () => {
      const href = await builtHref(
        `<AddToCartLink name="Mug" price={10} redirect="thanks.html?a=1&b=2">Buy</AddToCartLink>`,
      );
      expect(href).toBe(
        `${CART}?name=Mug&price=10&redirect=thanks.html%3Fa%3D1%26b%3D2`,
      );
    });

    it.each(["view", "updateinfo", "empty"])(
      "fails the build for cart=%j, which adds nothing",
      async (cart) => {
        const site = await buildPage(
          `<AddToCartLink name="Mug" price={10} cart="${cart}">Buy</AddToCartLink>`,
        );
        expect(site.error).toBeInstanceOf(Error);
        expect(site.error?.message).toContain(
          `<AddToCartLink> on page /: product "Mug" has \`cart="${cart}"\`, which adds nothing. Use "add", "checkout" or "checkout_paypal_express".`,
        );
      },
    );
  });
});
