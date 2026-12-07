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

  it("warns once for a covered page, from the build hook only", async () => {
    const { text, site } = await buildCapturingLogs({
      options: { store: "shop.example.com", members: MEMBERS },
      pages: {
        "index.astro": PAGE,
        "members/index.astro": PAGE,
        "sign-in.astro": PAGE,
      },
    });
    if (site.error) throw site.error;
    // The summary, listing the page once; not the middleware's per-page line.
    expect(count(text, "a members rule but")).toBe(1);
    expect(count(text, "  /members/")).toBe(1);
    expect(count(text, "is protected but prerendered")).toBe(0);
    expect(count(text, "export const prerender = false")).toBe(1);
    expect(text).not.toContain("/sign-in/");
  });

  it("lists a page under a base as served", async () => {
    const { text, site } = await buildCapturingLogs({
      options: {
        store: "shop.example.com",
        members: { ...MEMBERS, signInUrl: "/shop/sign-in" },
      },
      base: "/shop",
      pages: { "members/index.astro": PAGE, "sign-in.astro": PAGE },
    });
    if (site.error) throw site.error;
    expect(count(text, "  /shop/members/")).toBe(1);
    expect(count(text, "is protected but prerendered")).toBe(0);
    expect(text).not.toContain("sign-in/");
  });

  it("keeps the middleware's own warning for a site that registers it itself", async () => {
    // Not through the integration's option: the middleware is the site's.
    const { text, site } = await buildCapturingLogs({
      options: { store: "shop.example.com" },
      pages: { "members/index.astro": PAGE },
      integrations: [
        {
          name: "own-middleware",
          hooks: {
            "astro:config:setup": ({ addMiddleware }) => {
              addMiddleware({
                order: "pre",
                entrypoint: new URL("./own-middleware.ts", import.meta.url),
              });
            },
          },
        },
      ],
    });
    if (site.error) throw site.error;
    expect(count(text, "is protected but prerendered")).toBe(1);
    expect(count(text, "a members rule but")).toBe(0);
  });
});

function count(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

/** Builds a fixture and returns everything it logged, from Astro's logger and `console`. */
async function buildCapturingLogs(fixture: Parameters<typeof buildFixture>[0]) {
  const written: string[] = [];
  const keep = (chunk: unknown) => {
    written.push(String(chunk));
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(keep as never);
  vi.spyOn(process.stderr, "write").mockImplementation(keep as never);
  vi.spyOn(console, "warn").mockImplementation((...args) => {
    written.push(args.join(" ") + "\n");
  });
  const site = await buildFixture({ ...fixture, logLevel: "warn" });
  vi.restoreAllMocks();
  return { text: written.join(""), site };
}
