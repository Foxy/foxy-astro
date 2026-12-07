import { describe, expect, it } from "vitest";
import { buildFixture } from "./fixture.ts";

const PAGE = "---\n---\n<h1>page</h1>\n";
const MEMBERS = {
  signInUrl: "/sign-in",
  rules: [{ paths: ["/members", "/members/*"] }],
};

describe("members option, in a build", () => {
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
});
