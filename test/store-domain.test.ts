import { describe, expect, it } from "vitest";
import type { FoxyOptions } from "@foxy.io/astro";
import { buildFixture } from "./fixture.ts";

// A page that renders the config virtual module as JSON, so tests see exactly what components see.
const CONFIG_PAGE = `---
import config from "virtual:@foxy.io/astro/config";
---
<script is:inline type="application/json" id="config" set:html={JSON.stringify(config)} />
`;

async function renderedConfig(store: string) {
  const site = await buildFixture({
    options: { store },
    pages: { "index.astro": CONFIG_PAGE },
  });
  if (site.error) throw site.error;
  const json = site.files["index.html"]?.match(
    /<script[^>]*id="config"[^>]*>(.*?)<\/script>/s,
  )?.[1];
  if (json === undefined)
    throw new Error("Config script not found in index.html");
  return JSON.parse(json);
}

describe("store domain", () => {
  it("accepts a foxycart.com domain: loader URL uses the subdomain only", async () => {
    expect(await renderedConfig("mystore.foxycart.com")).toEqual({
      storeDomain: "mystore.foxycart.com",
      loaderUrl: "https://cdn.foxycart.com/mystore/loader.js",
      hostedCartUrl: "https://mystore.foxycart.com/cart",
      productVerification: false,
    });
  });

  it("accepts a custom domain: loader URL uses the full domain", async () => {
    expect(await renderedConfig("cart.example.com")).toEqual({
      storeDomain: "cart.example.com",
      loaderUrl: "https://cdn.foxycart.com/cart.example.com/loader.js",
      hostedCartUrl: "https://cart.example.com/cart",
      productVerification: false,
    });
  });

  it("treats the domain case-insensitively", async () => {
    expect(await renderedConfig("MyStore.FoxyCart.com")).toEqual({
      storeDomain: "mystore.foxycart.com",
      loaderUrl: "https://cdn.foxycart.com/mystore/loader.js",
      hostedCartUrl: "https://mystore.foxycart.com/cart",
      productVerification: false,
    });
  });

  it.each([
    ["https://mystore.foxycart.com", "includes a protocol"],
    ["mystore.foxycart.com/cart", "includes a path"],
    ["mystore.foxycart.com/", "ends with a slash"],
    ["mystore.foxycart.com:443", "includes a port"],
    ["my_store.foxycart.com", 'contains characters a domain can\'t have: "_"'],
    ["my store.foxycart.com", 'contains characters a domain can\'t have: " "'],
    ["", "is not a full domain name"],
    ["mystore", "is not a full domain name"],
    ["mystore..foxycart.com", "is not a full domain name"],
    ["-mystore.foxycart.com", "is not a full domain name"],
  ])("fails the build for %j: %s", async (store, problem) => {
    const site = await buildFixture({
      options: { store },
      pages: { "index.astro": "<p>Hi</p>" },
    });
    expect(site.error).toBeInstanceOf(Error);
    expect(site.error?.message).toContain(`"${store}" ${problem}`);
    expect(site.error?.hint).toContain(
      '"mystore.foxycart.com" or "cart.example.com"',
    );
  });

  // `astro.config.mjs` is often not type-checked, so wrong types reach the integration at runtime.
  // `astro add` writes `foxy()` with no options.
  it.each([
    [undefined, "The `store` option is missing"],
    [{}, "The `store` option is missing"],
    [{ store: 42 }, "The `store` option must be a string, not number"],
  ])("fails the build for untyped options %j", async (options, message) => {
    const site = await buildFixture({
      options: options as unknown as FoxyOptions,
      pages: { "index.astro": "<p>Hi</p>" },
    });
    expect(site.error).toBeInstanceOf(Error);
    expect(site.error?.message).toContain(message);
    expect(site.error?.hint).toContain(
      '"mystore.foxycart.com" or "cart.example.com"',
    );
  });
});
