import { describe, expect, it } from "vitest";
import { matchPath, requestPath, validatePattern } from "./match";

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

describe("requestPath", () => {
  it("returns a plain path unchanged", () => {
    expect(requestPath("/members/x")).toBe("/members/x");
    expect(requestPath("/files/a.b..c/.well-known")).toBe(
      "/files/a.b..c/.well-known",
    );
  });

  it("collapses repeated slashes", () => {
    expect(requestPath("//members/x")).toBe("/members/x");
    expect(requestPath("/members//x")).toBe("/members/x");
  });

  it("decodes percent-encoding, including encoded slashes", () => {
    expect(requestPath("/members%2Fx")).toBe("/members/x");
    expect(requestPath("/%6Dembers/x")).toBe("/members/x");
  });

  it("decodes repeatedly until the path stops changing", () => {
    expect(requestPath("/%256Dembers/x")).toBe("/members/x");
  });

  it.each([
    ["literal dot-dot", "/members/../x"],
    ["literal dot", "/members/./x"],
    ["trailing dot-dot", "/members/x/.."],
    ["single-encoded dot-dot", "/members/%2e%2e/x"],
    ["single-encoded dot", "/members/%2e/x"],
    ["mixed-case escapes", "/members/%2E%2e/x"],
    ["half-encoded dot-dot", "/members/.%2E/x"],
    ["double-encoded dot-dot", "/members/%252e%252e/x"],
    ["double-encoded, mixed case", "/members/%252E%252e/x"],
    ["triple-encoded dot-dot", "/members/%25252e%25252e/x"],
    ["encoded slashes around dot-dot", "/members%2F..%2Fx"],
    ["double-encoded slashes around dot-dot", "/members%252F..%252Fx"],
    ["encoded backslash", "/members%5Cx"],
    ["double-encoded backslash", "/members%255Cx"],
    ["lower-case encoded backslash", "/members%5cx"],
    ["literal backslash", "/members\\x"],
    ["encoded backslash dot-dot", "/members%5C..%5Cx"],
    ["encoded NUL", "/members%00/x"],
    ["double-encoded NUL", "/members%2500/x"],
  ])("rejects a path with a %s", (_label, path) => {
    expect(() => requestPath(path)).toThrow(URIError);
  });

  it("throws when the path cannot be decoded at all", () => {
    expect(() => requestPath("/%zz")).toThrow(URIError);
    expect(() => requestPath("/members/%E0%A4%A")).toThrow(URIError);
  });

  it("stops at the last decodable form, as Astro's router does", () => {
    // "%2525zz" decodes to "%25zz", then "%zz", which does not decode.
    expect(requestPath("/members/%2525zz")).toBe("/members/%zz");
  });

  it("throws when the path is still encoded after 10 decodes", () => {
    // "/a" encoded 11 times needs 11 decodes; 10 is the limit.
    let deep = "/%61";
    for (let i = 0; i < 10; i++) deep = deep.replace("%", "%25");
    expect(() => requestPath(deep)).toThrow(URIError);
    // Encoded 10 times still decodes.
    expect(requestPath(deep.replace("%25", "%"))).toBe("/a");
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
