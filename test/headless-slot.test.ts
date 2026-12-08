import { beforeAll, describe, expect, it } from "vitest";
import { buildFixture } from "./fixture.ts";

/** A component that fills a headless component's slot: the hooks, a script and a style. */
const ROWS = `<ul data-foxy="rows" class="rows"></ul>
<template data-foxy="row">
  <li class="row"><span data-foxy-field="id"></span></li>
</template>

<script>
  import { mark } from "./mark.ts";
  mark();
</script>

<style>
  .rows {
    border-top: 7px solid #010203;
  }
</style>`;

const MARK = `export function mark(): void {
  document.documentElement.dataset.rowsScript = "1";
}`;

let html: string;
let files: Record<string, string>;

beforeAll(async () => {
  const site = await buildFixture({
    options: { store: "mystore.foxycart.com" },
    pages: {
      "index.astro": `---
import { OrderHistory } from "@foxy.io/astro/portal";
import Rows from "../components/Rows.astro";
---
<html><body><OrderHistory><Rows /></OrderHistory></body></html>`,
      "../components/Rows.astro": ROWS,
      "../components/mark.ts": MARK,
    },
  });
  if (site.error) throw site.error;
  files = site.files;
  html = site.files["index.html"];
});

describe("a nested component in a headless component's slot", () => {
  it("renders its markup inside the component's element", () => {
    const inside =
      /<foxy-astro-orders\b[^>]*>([\s\S]*)<\/foxy-astro-orders>/.exec(
        html,
      )?.[1];
    expect(inside).toBeDefined();
    expect(inside).toMatch(/<ul\b[^>]*data-foxy="rows"/);
    expect(inside).toMatch(/<template\b[^>]*data-foxy="row"/);
    expect(inside).toMatch(/<li\b[^>]*class="row"/);
  });

  it("has its script bundled by Astro", () => {
    // Astro inlines a small bundle as a module script, or links an emitted
    // file; either way the TypeScript import must be resolved and compiled.
    const inline = [
      ...html.matchAll(
        /<script\b[^>]*type="module"[^>]*>([\s\S]*?)<\/script>/g,
      ),
    ].map((m) => m[1]);
    const linked = [
      ...html.matchAll(/<script\b[^>]*type="module"[^>]*src="\/([^"]+)"/g),
    ].map((m) => files[m[1]] ?? "");
    const bundled = [...inline, ...linked].filter((js) =>
      js.includes("rowsScript"),
    );
    expect(bundled, "a module script holds the statement").toHaveLength(1);
    expect(bundled[0]).not.toContain("mark.ts");
    expect(bundled[0]).not.toContain("function mark(): void");
  });

  it("has its style scoped and emitted", () => {
    const css = [
      ...Object.entries(files)
        .filter(([path]) => path.endsWith(".css"))
        .map(([, text]) => text),
      ...[...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map(
        (m) => m[1],
      ),
    ].join("\n");
    const cid = /\.rows\[data-astro-cid-([a-z0-9]+)\]\s*\{[^}]*#010203/.exec(
      css,
    )?.[1];
    expect(cid, "a scoped .rows rule reached the output").toBeDefined();
    expect(html).toMatch(
      new RegExp(String.raw`<ul\b[^>]*data-astro-cid-${cid}`),
    );
  });
});
