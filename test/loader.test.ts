import { describe, expect, it } from "vitest";
import { buildFixture } from "./fixture.ts";

const page = (title: string) =>
  `<html><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`;

const PAGES = {
  "index.astro": page("Home"),
  "nested/page.astro": page("Nested"),
};

async function builtPages(store: string) {
  const site = await buildFixture({ options: { store }, pages: PAGES });
  if (site.error) throw site.error;
  const pages = Object.entries(site.files).filter(([path]) =>
    path.endsWith(".html"),
  );
  expect(pages.map(([path]) => path).sort()).toEqual([
    "index.html",
    "nested/page/index.html",
  ]);
  return pages;
}

function headScripts(html: string): string[] {
  const head = html.match(/<head>(.*?)<\/head>/s)?.[1] ?? "";
  return [...head.matchAll(/<script\b[^>]*>(.*?)<\/script>/gs)].map(
    (match) => match[1]!,
  );
}

function body(html: string): string {
  return html.match(/<body\b[^>]*>(.*?)<\/body>/s)?.[1] ?? "";
}

describe("loader bootstrap", () => {
  it.each([
    ["mystore.foxycart.com", "https://cdn.foxycart.com/mystore/loader.js"],
    ["cart.example.com", "https://cdn.foxycart.com/cart.example.com/loader.js"],
  ])(
    "injects one head script that adds the loader for %s",
    async (store, loaderUrl) => {
      for (const [path, html] of await builtPages(store)) {
        const bootstraps = headScripts(html).filter((script) =>
          script.includes(JSON.stringify(loaderUrl)),
        );
        expect(bootstraps, path).toHaveLength(1);
        const bootstrap = bootstraps[0]!;
        expect(bootstrap, path).toContain(
          'setAttribute("data-cfasync", "false")',
        );
        expect(bootstrap, path).toContain('"DOMContentLoaded"');
        expect(bootstrap, path).toContain('"astro:page-load"');
      }
    },
  );

  it("hard-codes no loader script tag in the body", async () => {
    for (const [path, html] of await builtPages("mystore.foxycart.com")) {
      expect(body(html), path).not.toContain("loader.js");
    }
  });
});
