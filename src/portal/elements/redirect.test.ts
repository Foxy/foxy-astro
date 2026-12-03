import { describe, expect, it } from "vitest";
import { redirectTarget } from "./redirect";

const ORIGIN = "https://shop.example.com";
const page = (query = "") => new URL(`${ORIGIN}/sign-in${query}`);

describe("redirectTarget", () => {
  it("uses a same-site path from the redirect parameter, as an absolute URL", () => {
    expect(redirectTarget(page("?redirect=/orders"), "/account")).toBe(
      `${ORIGIN}/orders`,
    );
  });

  it("keeps the query and fragment of that path", () => {
    const url = page(`?redirect=${encodeURIComponent("/orders?page=2#top")}`);
    expect(redirectTarget(url)).toBe(`${ORIGIN}/orders?page=2#top`);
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
      `${ORIGIN}/account`,
    );
    expect(redirectTarget(page(`?redirect=${value}`))).toBeNull();
  });

  // The URL parser folds a dot segment, leaving a path that starts with "//",
  // which a later parse would read as another host.
  it.each([
    ["/.//evil.test"],
    ["/..//evil.test"],
    ["/%2e//evil.test"],
    ["/x/..//evil.test"],
  ])("ignores the dot-segment parameter %s and falls back", (value) => {
    const url = page(`?redirect=${encodeURIComponent(value)}`);
    expect(redirectTarget(url, "/account")).toBe(`${ORIGIN}/account`);
    expect(redirectTarget(url)).toBeNull();
  });

  it("returns the fallback path as an absolute URL when there is no parameter", () => {
    expect(redirectTarget(page(), "/account")).toBe(`${ORIGIN}/account`);
  });

  it("keeps a same-site absolute fallback", () => {
    expect(redirectTarget(page(), `${ORIGIN}/account?tab=orders`)).toBe(
      `${ORIGIN}/account?tab=orders`,
    );
  });

  it("refuses a same-site fallback whose path starts with //", () => {
    expect(redirectTarget(page(), "/.//evil.test")).toBeNull();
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
