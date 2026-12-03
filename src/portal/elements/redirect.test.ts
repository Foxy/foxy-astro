import { describe, expect, it } from "vitest";
import { redirectTarget } from "./redirect";

const page = (query = "") =>
  new URL(`https://shop.example.com/sign-in${query}`);

describe("redirectTarget", () => {
  it("uses a same-site path from the redirect parameter", () => {
    expect(redirectTarget(page("?redirect=/orders"), "/account")).toBe(
      "/orders",
    );
  });

  it("keeps the query and fragment of that path", () => {
    const url = page(`?redirect=${encodeURIComponent("/orders?page=2#top")}`);
    expect(redirectTarget(url)).toBe("/orders?page=2#top");
  });

  it.each([
    ["protocol-relative", "//evil.test"],
    ["encoded protocol-relative", "%2F%2Fevil.test"],
    ["absolute", "https://evil.test"],
    ["backslash", "/\\evil.test"],
    ["encoded backslash", "/%5Cevil.test"],
    ["tab that the URL parser drops", "/%09/evil.test"],
    ["script", "javascript:alert(1)"],
    ["relative without a slash", "orders"],
    ["empty", ""],
  ])("ignores a %s parameter and falls back", (_name, value) => {
    expect(redirectTarget(page(`?redirect=${value}`), "/account")).toBe(
      "/account",
    );
    expect(redirectTarget(page(`?redirect=${value}`))).toBeNull();
  });

  it("returns the fallback path when there is no parameter", () => {
    expect(redirectTarget(page(), "/account")).toBe("/account");
  });

  it("turns a same-site absolute fallback into a path", () => {
    expect(
      redirectTarget(page(), "https://shop.example.com/account?tab=orders"),
    ).toBe("/account?tab=orders");
  });

  it("keeps an http(s) fallback on another site, which the page author chose", () => {
    expect(redirectTarget(page(), "https://www.example.com/welcome")).toBe(
      "https://www.example.com/welcome",
    );
  });

  it("refuses a fallback that is not http(s)", () => {
    expect(redirectTarget(page(), "javascript:alert(1)")).toBeNull();
    expect(redirectTarget(page(), "data:text/html,hi")).toBeNull();
  });

  it("returns null with neither a parameter nor a fallback", () => {
    expect(redirectTarget(page())).toBeNull();
  });
});
