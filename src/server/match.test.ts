import { describe, expect, it } from "vitest";
import { matchPath, requestPaths, validatePattern } from "./match";

describe("matchPath", () => {
  it("matches a /* prefix itself and anything below it", () => {
    expect(matchPath("/members/*", "/members")).toBe(true);
    expect(matchPath("/members/*", "/members/")).toBe(true);
    expect(matchPath("/members/*", "/members/a")).toBe(true);
    expect(matchPath("/members/*", "/members/a/b")).toBe(true);
  });

  it("does not let a /* prefix match a longer segment", () => {
    expect(matchPath("/members/*", "/membership")).toBe(false);
    expect(matchPath("/members/*", "/members-area/x")).toBe(false);
    expect(matchPath("/members/*", "/")).toBe(false);
  });

  it("matches every path with /*", () => {
    expect(matchPath("/*", "/")).toBe(true);
    expect(matchPath("/*", "/anything/below")).toBe(true);
  });

  it("matches other patterns exactly, ignoring one trailing slash", () => {
    expect(matchPath("/members", "/members")).toBe(true);
    expect(matchPath("/members", "/members/")).toBe(true);
    expect(matchPath("/members/", "/members")).toBe(true);
    expect(matchPath("/members", "/members/a")).toBe(false);
    expect(matchPath("/members", "/member")).toBe(false);
    expect(matchPath("/", "/")).toBe(true);
    expect(matchPath("/", "/a")).toBe(false);
  });

  it("has no other wildcards", () => {
    expect(matchPath("/a/*/c", "/a/b/c")).toBe(false);
    expect(matchPath("/a/*/c", "/a/*/c")).toBe(true);
    expect(matchPath("/a*", "/ab")).toBe(false);
  });

  it("is case-sensitive, like Astro's routing", () => {
    expect(matchPath("/members/*", "/MEMBERS/x")).toBe(false);
    expect(matchPath("/members", "/Members")).toBe(false);
  });
});

describe("requestPaths", () => {
  it("returns a plain path unchanged", () => {
    expect(requestPaths("/members/x")).toEqual(["/members/x"]);
  });

  it("collapses repeated slashes", () => {
    expect(requestPaths("//members/x")).toEqual(["/members/x"]);
    expect(requestPaths("/members//x")).toEqual(["/members/x"]);
  });

  it("decodes percent-encoding, including encoded slashes", () => {
    expect(requestPaths("/members%2Fx")).toEqual(["/members/x"]);
    expect(requestPaths("/%6Dembers/x")).toEqual(["/members/x"]);
  });

  it("decodes repeatedly until the path stops changing", () => {
    expect(requestPaths("/%256Dembers/x")).toEqual(["/members/x"]);
  });

  it("keeps both the resolved and the unresolved form of dot segments", () => {
    expect(requestPaths("/members/%2e%2e/x")).toEqual(["/x", "/members/../x"]);
    expect(requestPaths("/members/%252e%252e/x")).toEqual([
      "/x",
      "/members/../x",
    ]);
    expect(requestPaths("/members/./x")).toEqual([
      "/members/x",
      "/members/./x",
    ]);
  });

  it("does not climb above the root", () => {
    expect(requestPaths("/%2e%2e/%2e%2e/x")[0]).toBe("/x");
  });

  it("keeps a trailing slash after a final dot segment", () => {
    expect(requestPaths("/members/x/%2e%2e")[0]).toBe("/members/");
  });

  it("treats a backslash as a slash", () => {
    expect(requestPaths("/members%5Cx")).toEqual(["/members/x"]);
  });

  it("throws when the path cannot be decoded at all", () => {
    expect(() => requestPaths("/%zz")).toThrow(URIError);
    expect(() => requestPaths("/members/%E0%A4%A")).toThrow(URIError);
  });

  it("stops at the last decodable form, as Astro's router does", () => {
    // "%2525zz" decodes to "%25zz", then "%zz", which does not decode.
    expect(requestPaths("/members/%2525zz")).toEqual(["/members/%zz"]);
  });

  it("throws when the path is still encoded after 10 decodes", () => {
    // "/a" encoded 11 times needs 11 decodes; 10 is the limit.
    let deep = "/%61";
    for (let i = 0; i < 10; i++) deep = deep.replace("%", "%25");
    expect(() => requestPaths(deep)).toThrow(URIError);
    // Encoded 10 times still decodes.
    expect(requestPaths(deep.replace("%25", "%"))).toEqual(["/a"]);
  });
});

describe("validatePattern", () => {
  it("accepts absolute paths with an optional trailing /*", () => {
    for (const pattern of ["/", "/*", "/members", "/members/", "/members/*"]) {
      expect(() => validatePattern(pattern)).not.toThrow();
    }
  });

  it("rejects anything else", () => {
    for (const pattern of [
      "",
      "members/*",
      "//members",
      "/members/*/x",
      "/members*",
      "/a?b",
      "/a#b",
      "/a/../b",
      "/a/./b",
      "/a%2Fb",
      "/a\\b",
    ]) {
      expect(() => validatePattern(pattern), pattern).toThrow(TypeError);
    }
  });
});
