import type { AstroIntegration } from "astro";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildFixture } from "./fixture.ts";

const PAGE = "---\n---\n<h1>page</h1>\n";
const MEMBERS = {
  signInUrl: "/sign-in",
  rules: [{ paths: ["/members", "/members/*"] }],
};

/** An integration that records what `astro:build:done` reports. */
function recordPages(into: string[]): AstroIntegration {
  return {
    name: "record-pages",
    hooks: {
      "astro:build:done": ({ pages }) => {
        into.push(...pages.map((page) => page.pathname));
      },
    },
  };
}

afterEach(() => vi.restoreAllMocks());

describe("members option, in a build", () => {
  it("reports the index page as an empty pathname and nested pages with a trailing slash", async () => {
    const pathnames: string[] = [];
    const site = await buildFixture({
      options: { store: "shop.example.com" },
      pages: {
        "index.astro": PAGE,
        "members/index.astro": PAGE,
        "members/gold/page.astro": PAGE,
        "sign-in.astro": PAGE,
      },
      integrations: [recordPages(pathnames)],
    });
    if (site.error) throw site.error;
    expect(pathnames.sort()).toEqual([
      "",
      "members/",
      "members/gold/page/",
      "sign-in/",
    ]);
  });

  it("reports pathnames without the base", async () => {
    const pathnames: string[] = [];
    const site = await buildFixture({
      options: { store: "shop.example.com" },
      base: "/shop",
      pages: { "index.astro": PAGE, "members/index.astro": PAGE },
      integrations: [recordPages(pathnames)],
    });
    if (site.error) throw site.error;
    expect(pathnames.sort()).toEqual(["", "members/"]);
  });

  it("runs the middleware: a covered prerendered page becomes a redirect to sign-in", async () => {
    const site = await buildFixture({
      options: { store: "shop.example.com", members: MEMBERS },
      pages: {
        "index.astro": PAGE,
        "members/index.astro": PAGE,
        "sign-in.astro": PAGE,
      },
    });
    if (site.error) throw site.error;
    expect(site.files["members/index.html"]).toContain("/sign-in?redirect=");
    expect(site.files["members/index.html"]).not.toContain("<h1>page</h1>");
    expect(site.files["index.html"]).toContain("<h1>page</h1>");
    expect(site.files["sign-in/index.html"]).toContain("<h1>page</h1>");
  });

  it("does not run it without the option", async () => {
    const site = await buildFixture({
      options: { store: "shop.example.com" },
      pages: { "members/index.astro": PAGE },
    });
    if (site.error) throw site.error;
    expect(site.files["members/index.html"]).toContain("<h1>page</h1>");
  });

  it("passes Astro's base to the middleware", async () => {
    const site = await buildFixture({
      options: {
        store: "shop.example.com",
        members: { ...MEMBERS, signInUrl: "/shop/sign-in" },
      },
      base: "/shop",
      pages: { "members/index.astro": PAGE, "sign-in.astro": PAGE },
    });
    if (site.error) throw site.error;
    expect(site.files["members/index.html"]).toContain(
      "/shop/sign-in?redirect=%2Fshop%2Fmembers%2F",
    );
  });

  it("fails the build for a bad option, with foxyMembers' message", async () => {
    const site = await buildFixture({
      options: {
        store: "shop.example.com",
        members: { signInUrl: "sign-in", rules: [] },
      },
      pages: { "index.astro": PAGE },
    });
    expect(site.error?.message).toContain(
      'Foxy members: "signInUrl" must be a path such as "/sign-in"',
    );
  });

  it("warns for a page under a base, which the pathnames leave out", async () => {
    const written: string[] = [];
    for (const stream of [process.stdout, process.stderr]) {
      vi.spyOn(stream, "write").mockImplementation(((chunk: unknown) => {
        written.push(String(chunk));
        return true;
      }) as never);
    }
    const site = await buildFixture({
      options: {
        store: "shop.example.com",
        members: { ...MEMBERS, signInUrl: "/shop/sign-in" },
      },
      base: "/shop",
      pages: { "members/index.astro": PAGE, "sign-in.astro": PAGE },
      logLevel: "warn",
    });
    vi.restoreAllMocks();
    if (site.error) throw site.error;
    const output = written.join("");
    expect(output).toContain("/members/");
    expect(output).not.toContain("/sign-in/");
  });

  it("warns once at the end of the build, without failing it", async () => {
    const written: string[] = [];
    for (const stream of [process.stdout, process.stderr]) {
      vi.spyOn(stream, "write").mockImplementation(((chunk: unknown) => {
        written.push(String(chunk));
        return true;
      }) as never);
    }
    const site = await buildFixture({
      options: { store: "shop.example.com", members: MEMBERS },
      pages: {
        "index.astro": PAGE,
        "members/index.astro": PAGE,
        "sign-in.astro": PAGE,
      },
      logLevel: "warn",
    });
    vi.restoreAllMocks();
    if (site.error) throw site.error;
    const output = written.join("");
    expect(output).toContain("/members/");
    expect(output).toContain("export const prerender = false");
    expect(output).not.toContain("/sign-in/");
  });
});
