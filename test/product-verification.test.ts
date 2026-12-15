import { describe, expect, it } from "vitest";
import type { FoxyOptions } from "@foxy.io/astro";
import { buildFixture, type Fixture } from "./fixture.ts";

const STORE = "mystore.foxycart.com";
// A fake secret, long and distinctive so that a leak can't match by chance.
const SECRET = "fake-store-secret-9f2c7e41d8b6a053";

const LINK = `<AddToCartLink name="Mug" price={10} code="MUG-1">Buy</AddToCartLink>`;
const FORM = `<AddToCartForm name="Mug" price={10} code="MUG-1"><button>Add</button></AddToCartForm>`;

/** A page whose body is `markup`, with both cart components imported. */
function page(markup: string, head = ""): string {
  return `---
import { AddToCartForm, AddToCartLink } from "@foxy.io/astro/cart";
---
<html><head>${head}</head><body>${markup}</body></html>`;
}

/** Builds one page with product verification on, and the secret set unless `env` says otherwise. */
async function buildVerified(
  markup: string,
  { env = { FOXY_STORE_SECRET: SECRET } }: Pick<Fixture, "env"> = {},
) {
  return buildFixture({
    options: { store: STORE, productVerification: true },
    pages: { "index.astro": page(markup) },
    env,
  });
}

describe("product verification", () => {
  it("is on when the option is left out", async () => {
    const site = await buildFixture({
      options: { store: STORE },
      pages: { "index.astro": page(LINK) },
    });
    expect(site.error?.message).toContain(
      "Product verification is on, but the FOXY_STORE_SECRET environment variable isn't set.",
    );
  });

  describe("without the secret", () => {
    it.each([
      ["<AddToCartLink>", LINK],
      ["<AddToCartForm>", FORM],
    ])("fails the build for %s, naming the variable", async (_, markup) => {
      const site = await buildVerified(markup, { env: {} });
      expect(site.error).toBeInstanceOf(Error);
      expect(site.error?.message).toContain(
        "Product verification is on, but the FOXY_STORE_SECRET environment variable isn't set.",
      );
      expect(site.error?.hint).toContain("FOXY_STORE_SECRET");
    });

    it("treats an empty variable as not set", async () => {
      const site = await buildVerified(LINK, {
        env: { FOXY_STORE_SECRET: "" },
      });
      expect(site.error?.message).toContain(
        "the FOXY_STORE_SECRET environment variable isn't set",
      );
    });
  });

  describe("product code", () => {
    it.each([
      [
        "<AddToCartLink>",
        `<AddToCartLink name="Mug" price={10}>Buy</AddToCartLink>`,
      ],
      [
        "<AddToCartForm>",
        `<AddToCartForm name="Mug" price={10}><button>Add</button></AddToCartForm>`,
      ],
    ])("is required by %s", async (component, markup) => {
      const site = await buildVerified(markup);
      expect(site.error).toBeInstanceOf(Error);
      expect(site.error?.message).toContain(
        `${component} on page /: product "Mug" has no \`code\`.`,
      );
      expect(site.error?.hint).toContain('code="MUG-1"');
    });

    // A form's code may come from its slot instead, if customers can't change it: every field is
    // signed with the one code.
    it.each([
      ["a hidden input", `<input type="hidden" name="code" value="MUG-1" />`],
      [
        "a read-only text input",
        `<input type="text" name="code" value="MUG-1" readonly />`,
      ],
      [
        "a read-only input with no type",
        `<input name="code" value="MUG-1" readonly />`,
      ],
      [
        "a read-only textarea",
        `<textarea name="code" readonly>MUG-1</textarea>`,
      ],
    ])("can be %s in a form's slot", async (_, field) => {
      const site = await buildVerified(
        `<AddToCartForm name="Mug" price={10}>${field}<button>Add</button></AddToCartForm>`,
      );
      expect(site.error).toBeUndefined();
      expect(site.files?.["index.html"]).toContain("MUG-1");
    });

    it.each([
      ["a text input", `<input type="text" name="code" value="MUG-1" />`],
      ["an empty text input", `<input type="text" name="code" />`],
      [
        "a select",
        `<select name="code"><option>MUG-1</option><option>MUG-2</option></select>`,
      ],
      [
        "radios",
        `<input type="radio" name="code" value="MUG-1" /><input type="radio" name="code" value="MUG-2" />`,
      ],
      ["a textarea", `<textarea name="code">MUG-1</textarea>`],
      [
        "a hidden input marked open",
        `<input type="hidden" name="code" value="--OPEN--" />`,
      ],
      [
        "a disabled hidden input",
        `<input type="hidden" name="code" value="MUG-1" disabled />`,
      ],
    ])(
      // Customers can change these, or (disabled) they aren't sent.
      "can't be %s in a form's slot",
      async (_, field) => {
        const site = await buildVerified(
          `<AddToCartForm name="Mug" price={10}>${field}</AddToCartForm>`,
        );
        expect(site.error).toBeInstanceOf(Error);
        expect(site.error?.message).toContain(
          `<AddToCartForm> on page /: product "Mug" has a "code" field in the slot that isn't a fixed value.`,
        );
        expect(site.error?.hint).toContain('code="MUG-1"');
      },
    );

    it("can't be in a form's slot twice", async () => {
      const site = await buildVerified(
        `<AddToCartForm name="Mug" price={10}><input type="hidden" name="code" value="MUG-1" /><input type="hidden" name="code" value="MUG-2" /></AddToCartForm>`,
      );
      expect(site.error?.message).toContain(
        `<AddToCartForm> on page /: product "Mug" has more than one "code" field in the slot.`,
      );
    });

    it.each([
      ["an empty hidden input", `<input type="hidden" name="code" value="" />`],
      [
        "a blank read-only textarea",
        `<textarea name="code" readonly>\n  \n</textarea>`,
      ],
    ])("isn't satisfied by %s in a form's slot", async (_, field) => {
      const site = await buildVerified(
        `<AddToCartForm name="Mug" price={10}>${field}</AddToCartForm>`,
      );
      expect(site.error?.message).toContain(
        `<AddToCartForm> on page /: product "Mug" has no \`code\`.`,
      );
    });

    it("can't be both a prop and in a form's slot", async () => {
      const site = await buildVerified(
        `<AddToCartForm name="Mug" price={10} code="MUG-1"><input type="hidden" name="code" value="MUG-1" /></AddToCartForm>`,
      );
      expect(site.error?.message).toContain(
        `has the field "code" set both by a prop and in the slot.`,
      );
    });

    it("isn't required, nor checked in a form's slot, with product verification off", async () => {
      const site = await buildFixture({
        options: { store: STORE, productVerification: false },
        pages: {
          "index.astro": page(
            `<AddToCartLink name="Mug" price={10}>Buy</AddToCartLink>
<AddToCartForm name="Mug" price={10}><button>Add</button></AddToCartForm>
<AddToCartForm name="Mug" price={10}><select name="code"><option>MUG-1</option><option>MUG-2</option></select></AddToCartForm>`,
          ),
        },
      });
      expect(site.error).toBeUndefined();
    });
  });

  it("builds products with a code when the secret is set", async () => {
    const site = await buildVerified(LINK + FORM);
    expect(site.error).toBeUndefined();
  });

  it("is shown to components by the config module, without the secret", async () => {
    const site = await buildFixture({
      options: { store: STORE, productVerification: true },
      pages: {
        "index.astro": `---
import config from "virtual:@foxy.io/astro/config";
---
<script is:inline type="application/json" id="config" set:html={JSON.stringify(config)} />`,
      },
      env: { FOXY_STORE_SECRET: SECRET },
    });
    if (site.error) throw site.error;
    const json = site.files["index.html"]?.match(
      /<script[^>]*id="config"[^>]*>(.*?)<\/script>/s,
    )?.[1];
    expect(JSON.parse(json ?? "null")).toEqual({
      storeDomain: STORE,
      loaderUrl: "https://cdn.foxycart.com/mystore/loader.js",
      hostedCartUrl: "https://mystore.foxycart.com/cart",
      productVerification: true,
    });
  });

  // `astro.config.mjs` is often not type-checked, so wrong types reach the integration at runtime.
  it.each([
    ["true", '"true"'],
    [1, "1"],
    [null, "null"],
  ])("fails the build for the option %j", async (value, shown) => {
    const site = await buildFixture({
      options: {
        store: STORE,
        productVerification: value,
      } as unknown as FoxyOptions,
      pages: { "index.astro": "<p>Hi</p>" },
    });
    expect(site.error?.message).toContain(
      `The \`productVerification\` option must be \`true\` or \`false\`, not ${shown}.`,
    );
  });

  describe("secret containment", () => {
    it("fails the build when a client script imports the secret", async () => {
      const site = await buildFixture({
        options: { store: STORE, productVerification: true },
        pages: {
          "index.astro": page(
            LINK,
            `<script>
  import { FOXY_STORE_SECRET } from "astro:env/server";
  console.log(FOXY_STORE_SECRET);
</script>`,
          ),
        },
        env: { FOXY_STORE_SECRET: SECRET },
      });
      expect(site.error).toBeInstanceOf(Error);
      expect(site.error?.message).toContain("astro:env/server");
      expect(`${site.error?.message} ${site.error?.hint}`).not.toContain(
        SECRET,
      );
    });

    it("declares the secret in Astro's env schema for server code", async () => {
      // Astro only exports variables declared in the schema from `astro:env/server`.
      const site = await buildFixture({
        options: { store: STORE },
        pages: {
          "index.astro": `---
import { FOXY_STORE_SECRET } from "astro:env/server";
---
<p>{FOXY_STORE_SECRET === "${SECRET}" ? "read" : "not read"}</p>`,
        },
        env: { FOXY_STORE_SECRET: SECRET },
      });
      if (site.error) throw site.error;
      expect(site.files["index.html"]).toContain("<p>read</p>");
    });

    it("keeps the secret out of every built file", async () => {
      // A client script that imports the config module, which ends up in a client bundle.
      const clientScript = `<script>
  import config from "virtual:@foxy.io/astro/config";
  console.log(JSON.stringify(config));
</script>`;
      const site = await buildFixture({
        options: { store: STORE, productVerification: true },
        pages: {
          "index.astro": page(LINK + FORM, clientScript),
          "other.astro": page(FORM, clientScript),
        },
        env: { FOXY_STORE_SECRET: SECRET },
      });
      if (site.error) throw site.error;
      const paths = Object.keys(site.files);
      // The client bundle is there, so the check below covers it.
      expect(paths.some((path) => path.endsWith(".js"))).toBe(true);
      for (const path of paths) {
        expect(site.files[path], path).not.toContain(SECRET);
      }
    });
  });
});
