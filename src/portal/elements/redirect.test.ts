import { afterEach, describe, expect, it, vi } from "vitest";
import { propTarget, redirectTarget } from "./redirect";

afterEach(() => {
  vi.restoreAllMocks();
});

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
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(redirectTarget(page(), "/.//evil.test")).toBeNull();
  });

  it("refuses an http(s) fallback on another site by default, and warns", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(
      redirectTarget(page(), "https://www.example.com/welcome"),
    ).toBeNull();
    expect(redirectTarget(page(), "http://shop.example.com/x")).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[0][0])).toContain("allowExternalRedirect");
  });

  it("keeps an http(s) fallback on another site with allowExternal", () => {
    expect(
      redirectTarget(page(), "https://www.example.com/welcome", true),
    ).toBe("https://www.example.com/welcome");
  });

  it.each([
    ["protocol-relative", "//evil.test/x"],
    ["backslash after the scheme", "https:\\\\evil.test/x"],
    ["backslash path", "/\\evil.test"],
    ["leading tab", "\t//evil.test"],
    ["tab in the scheme", "ht\ttps://evil.test"],
    ["newline in a path", "/\n/evil.test"],
    ["dot segment", "/.//evil.test"],
    ["host without a scheme", "evil.test"],
    ["relative without a slash", "account"],
    ["script", "javascript:alert(1)"],
    ["data", "data:text/html,hi"],
  ])("refuses a %s fallback, also with allowExternal", (_name, value) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(redirectTarget(page(), value)).toBeNull();
    expect(redirectTarget(page(), value, true)).toBeNull();
  });

  it.each([
    ["absolute", "https://evil.test/x"],
    ["protocol-relative", "//evil.test"],
    ["backslash", "/\\evil.test"],
  ])(
    "never takes a %s redirect parameter, even with allowExternal",
    (_name, value) => {
      const url = page(`?redirect=${encodeURIComponent(value)}`);
      expect(redirectTarget(url, "/account", true)).toBe(`${ORIGIN}/account`);
      expect(redirectTarget(url, undefined, true)).toBeNull();
    },
  );

  it("returns null with neither a parameter nor a fallback", () => {
    expect(redirectTarget(page())).toBeNull();
  });
});

describe("propTarget", () => {
  const here = page();

  it("takes a path or a same-origin URL by default", () => {
    expect(propTarget("/account?x=1", here)).toBe(`${ORIGIN}/account?x=1`);
    expect(propTarget(`${ORIGIN}/account`, here)).toBe(`${ORIGIN}/account`);
  });

  it("refuses another origin by default and takes it with allowExternal", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(propTarget("https://other.example/x", here)).toBeNull();
    expect(propTarget("https://other.example/x", here, true)).toBe(
      "https://other.example/x",
    );
  });
});
