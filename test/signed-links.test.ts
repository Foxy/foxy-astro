import { createHmac } from "node:crypto";
import { Signer } from "@foxy.io/sdk/backend";
import { describe, expect, it } from "vitest";
import { buildFixture } from "./fixture.ts";

const STORE = "mystore.foxycart.com";
const CART = "https://mystore.foxycart.com/cart";
// A fake secret, long and distinctive so that a leak can't match by chance.
const SECRET = "fake-store-secret-9f2c7e41d8b6a053";

/** Builds one page of links, with product verification on or off, and returns each link's href. */
async function builtHrefs(
  markup: string,
  productVerification: boolean,
): Promise<string[]> {
  const site = await buildFixture({
    options: { store: STORE, productVerification },
    pages: {
      "index.astro": `---
import { AddToCartLink } from "@foxy.io/astro/cart";
---
<html><body>${markup}</body></html>`,
    },
    env: { FOXY_STORE_SECRET: SECRET },
  });
  if (site.error) throw site.error;
  const html = site.files["index.html"] ?? "";
  return [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((match) =>
    match[1]!.replaceAll("&amp;", "&"),
  );
}

/** A URL's query parameters, each name and value decoded with `decode`, in order. */
function splitQuery(
  href: string,
  decode: (text: string) => string = decodeURIComponent,
): [string, string][] {
  return new URL(href).search
    .slice(1)
    .split("&")
    .map((pair) => {
      const [name, value = ""] = pair.split(/=(.*)/s);
      return [decode(name!), decode(value)];
    });
}

/** A link's query parameters, decoded, in order. Signed names keep their `||signature`. */
function queryParams(href: string): [string, string][] {
  return splitQuery(href);
}

/**
 * The SDK signer's output for an unsigned link, as decoded query parameters. The SDK returns its
 * URL partly decoded, with spaces as `+`, so it is compared after decoding. Test values avoid the
 * characters this can't tell apart in unsigned parameters: `&`, `=`, `+` and `%`.
 */
function sdkSignedParams(unsignedHref: string): [string, string][] {
  return splitQuery(new Signer(SECRET).signUrl(unsignedHref), (text) =>
    decodeURIComponent(text.replaceAll("+", " ")),
  );
}

/** Foxy's signature, worked out independently of the code under test. */
function signature(message: string): string {
  return createHmac("sha256", SECRET).update(message).digest("hex");
}

describe("signed links", () => {
  describe("match the Foxy SDK's signer", () => {
    it.each([
      [
        "a product's name, price and code",
        `<AddToCartLink name="Mug" price={10} code="MUG-1">Buy</AddToCartLink>`,
      ],
      [
        "every product prop",
        `<AddToCartLink name="Mug" price="10CAD" code="MUG-1" image="/mug.png" url="/mug" quantity={3}
          quantityMin={2} quantityMax={9} category="mugs" expires={15} weight={1.5} length={2} width={3}
          height={4} shipTo="Mom" subFrequency="1m" subStartDate={20270101} subEndDate="1y"
          discountQuantityAmount="Bulk{allunits|5-2}" discountQuantityPercentage="QP"
          discountPriceAmount="PA" discountPricePercentage="P">Buy</AddToCartLink>`,
      ],
      [
        "custom options with modifier syntax",
        `<AddToCartLink name="Mug" price={10} code="MUG-1"
          customOptions={{ gift: "Yes{p+3}", size: "Large{p+2|w+1}", color: "Red{c:-RED}", plan: "Pro{y:pro}" }}>Buy</AddToCartLink>`,
      ],
      [
        "Google Analytics parameters",
        `<AddToCartLink name="Mug" price={10} code="MUG-1" ga={{ item_id: "MUG-1", item_brand: "Acme" }}>Buy</AddToCartLink>`,
      ],
      [
        "names with spaces, and values with spaces, & and non-ASCII characters",
        `<AddToCartLink name="Tea & Mug: ünï" price={10} code="MUG-1" customOptions={{ "gift note": "Happy birthday!" }}>Buy</AddToCartLink>`,
      ],
    ])("for %s", async (_, markup) => {
      const [unsigned] = await builtHrefs(markup, false);
      const [signed] = await builtHrefs(markup, true);
      expect(queryParams(signed!)).toEqual(sdkSignedParams(unsigned!));
    });

    // The SDK's URL signer signs every parameter with the first code, and a numbered name whole.
    // Foxy reads a numbered name as that product's field, as the SDK's form signer signs it.
    it("for a child product and a product added on its own, field by field as its form signer signs them", async () => {
      const markup = `<AddToCartLink name="Mug" price={10} code="MUG-1"
        childProducts={[{ name: "Lid", price: 2, code: "LID-1", customOptions: { "gift note": "Hi{p+1}" } }, { name: "Spoon", price: 1, code: "SPOON-1", isChild: false }]}>Buy</AddToCartLink>`;
      const [unsigned] = await builtHrefs(markup, false);
      const [signed] = await builtHrefs(markup, true);
      const codes: Record<string, [code: string, parentCode: string]> = {
        "": ["MUG-1", ""],
        "2:": ["LID-1", "MUG-1"],
        "3:": ["SPOON-1", ""],
      };
      const signer = new Signer(SECRET);
      const expected = queryParams(unsigned!).map(([name, value]) => {
        const prefix = /^\d{1,3}:/.exec(name)?.[0] ?? "";
        const [code, parentCode] = codes[prefix]!;
        const field = name.slice(prefix.length);
        return [
          `${prefix}${signer.signName(field, code, parentCode, value)}`,
          value,
        ];
      });
      expect(expected.map(([name]) => name.split("||")[0])).toContain(
        "2:gift_note",
      );
      expect(queryParams(signed!)).toEqual(expected);
    });
  });

  it("leaves cart props, session variables and Foxy's excluded fields unsigned and unchanged", async () => {
    const [href] = await builtHrefs(
      `<AddToCartLink name="Mug" price={10} code="MUG-1"
        customOptions={{ customer_email: "a@example.com", shipping_city: "Oslo", "x:note": "n", __internal: "i", utm_foo: "f", _ga: "g", "H:upper": "u" }}
        cart="checkout" empty="reset" coupon={["A", "B"]} redirect="thanks.html" templateSet="eur" _ke="k"
        utm={{ utm_source: "newsletter", utm_campaign: "spring" }}
        sessionVariables={{ referrer: "blog", shipto_residential: "true" }}>Buy</AddToCartLink>`,
      true,
    );
    const params = queryParams(href!);
    expect(params.map(([name]) => name.split("||")[0])).toEqual([
      "name",
      "price",
      "code",
      "customer_email",
      "shipping_city",
      "x:note",
      "__internal",
      "utm_foo",
      "_ga",
      "H:upper",
      "cart",
      "empty",
      "coupon",
      "redirect",
      "template_set",
      "_ke",
      "utm_source",
      "utm_campaign",
      "h:referrer",
      "h:shipto_residential",
    ]);
    expect(params.slice(3)).toEqual([
      ["customer_email", "a@example.com"],
      ["shipping_city", "Oslo"],
      ["x:note", "n"],
      ["__internal", "i"],
      ["utm_foo", "f"],
      ["_ga", "g"],
      ["H:upper", "u"],
      ["cart", "checkout"],
      ["empty", "reset"],
      ["coupon", "A,B"],
      ["redirect", "thanks.html"],
      ["template_set", "eur"],
      ["_ke", "k"],
      ["utm_source", "newsletter"],
      ["utm_campaign", "spring"],
      ["h:referrer", "blog"],
      ["h:shipto_residential", "true"],
    ]);
  });

  // The SDK's URL signer mishandles these, so they are checked against Foxy's documented format:
  // the signature over the code, name and value as written, after the name; the value URL-encoded.
  it("signs values as written and URL-encodes them", async () => {
    const value = "50% off + 2=1 #1 & more/ünï";
    const [href] = await builtHrefs(
      `<AddToCartLink name="Mug" price={10} code="MUG-1" customOptions={{ deal: ${JSON.stringify(value)} }}>Buy</AddToCartLink>`,
      true,
    );
    expect(href).toContain(
      `&deal||${signature(`MUG-1deal${value}`)}=50%25%20off%20%2B%202%3D1%20%231%20%26%20more%2F%C3%BCn%C3%AF`,
    );
  });

  // Foxy's docs say nothing about spaces in codes. The SDK's URL signer turns them into
  // underscores, but its form signer and Foxy's docs use values as written.
  it("signs with a code as written, spaces included", async () => {
    const [href] = await builtHrefs(
      `<AddToCartLink name="Mug" price={10} code="MUG 1">Buy</AddToCartLink>`,
      true,
    );
    expect(queryParams(href!)).toEqual([
      [`name||${signature("MUG 1nameMug")}`, "Mug"],
      [`price||${signature("MUG 1price10")}`, "10"],
      [`code||${signature("MUG 1codeMUG 1")}`, "MUG 1"],
    ]);
  });

  // Foxy drops a parameter whose value is empty, so a link leaves it out rather than signing it.
  it("leaves out empty values instead of signing them", async () => {
    const [href] = await builtHrefs(
      `<AddToCartLink name="Mug" price={10} code="MUG-1" image="" customOptions={{ note: "" }} ga={{ item_brand: "" }} coupon="" sessionVariables={{ ref: "" }}>Buy</AddToCartLink>`,
      true,
    );
    expect(queryParams(href!).slice(3)).toEqual([["h:ref", ""]]);
  });

  it("puts the signature after the name in Foxy's format", async () => {
    const [href] = await builtHrefs(
      `<AddToCartLink name="Mug" price={10} code="MUG-1">Buy</AddToCartLink>`,
      true,
    );
    expect(href).toBe(
      `${CART}?name||${signature("MUG-1nameMug")}=Mug&price||${signature("MUG-1price10")}=10&code||${signature("MUG-1codeMUG-1")}=MUG-1`,
    );
  });

  it("signs nothing with product verification off", async () => {
    const [href] = await builtHrefs(
      `<AddToCartLink name="Mug" price={10} code="MUG-1" customOptions={{ note: "Hi" }}>Buy</AddToCartLink>`,
      false,
    );
    expect(href).toBe(`${CART}?name=Mug&price=10&code=MUG-1&note=Hi`);
  });

  it("signs a custom option that only looks like an excluded field", async () => {
    const [href] = await builtHrefs(
      `<AddToCartLink name="Mug" price={10} code="MUG-1" customOptions={{ customer_note: "c", shipping_speed: "s", _ga_extra: "g", "h_note": "h" }}>Buy</AddToCartLink>`,
      true,
    );
    expect(queryParams(href!).slice(3)).toEqual([
      [`customer_note||${signature("MUG-1customer_notec")}`, "c"],
      [`shipping_speed||${signature("MUG-1shipping_speeds")}`, "s"],
      [`_ga_extra||${signature("MUG-1_ga_extrag")}`, "g"],
      [`h_note||${signature("MUG-1h_noteh")}`, "h"],
    ]);
  });
});
