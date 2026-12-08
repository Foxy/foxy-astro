import { describe, expect, it } from "vitest";
import {
  baseVariants,
  matchPath,
  normaliseBase,
  pathForms,
  stripBase,
  validatePattern,
} from "./match";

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

describe("pathForms", () => {
  it("returns a plain path unchanged", () => {
    expect(pathForms("/members/x")).toEqual(["/members/x"]);
    expect(pathForms("/files/a.b..c/.well-known")).toEqual([
      "/files/a.b..c/.well-known",
    ]);
  });

  it("collapses repeated slashes", () => {
    expect(pathForms("//members/x")).toEqual(["/members/x"]);
    expect(pathForms("/members//x")).toEqual(["/members/x"]);
  });

  it("keeps the router form with encoded slashes and adds the decoded form", () => {
    expect(pathForms("/members%2Fx")).toEqual(["/members%2Fx", "/members/x"]);
    expect(pathForms("/%6Dembers/x")).toEqual(["/members/x"]);
  });

  it("decodes repeatedly until the path stops changing", () => {
    expect(pathForms("/%256Dembers/x")).toEqual(["/members/x"]);
    expect(pathForms("/blog%252Fx")).toEqual(["/blog%2Fx", "/blog/x"]);
  });

  it("adds the path without .html or /index.html, as Astro serves it", () => {
    expect(pathForms("/members.html")).toEqual(["/members.html", "/members"]);
    expect(pathForms("/members/index.html")).toEqual([
      "/members/index.html",
      "/members/",
    ]);
    expect(pathForms("/index.html")).toEqual(["/index.html", "/"]);
    // Astro's dev router strips again until nothing changes.
    expect(pathForms("/members.html.html")).toEqual([
      "/members.html.html",
      "/members.html",
      "/members",
    ]);
    expect(pathForms("/members%2Ehtml%2Ehtml")).toEqual([
      "/members.html.html",
      "/members.html",
      "/members",
    ]);
    expect(pathForms("/members/index.html.html")).toEqual([
      "/members/index.html.html",
      "/members/index.html",
      "/members/",
    ]);
    expect(pathForms("/.html.html")).toEqual(["/.html.html", "/.html", "/"]);
    expect(pathForms("/members%2Fgold.html")).toEqual([
      "/members%2Fgold.html",
      "/members%2Fgold",
      "/members/gold.html",
      "/members/gold",
    ]);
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
    // Decoding stops at "%zz" / "%C0", leaving "%2e%2e" segments behind.
    ["dot-dot left after a malformed escape", "/members/%25zz/%252e%252e/x"],
    [
      "two dot-dots left after a malformed escape",
      "/courses/%25zz/%252e%252e/%252e%252e/premium/x",
    ],
    ["dot-dot left after a bad UTF-8 escape", "/members/%25C0/%252e%252e/x"],
    ["half-decoded dot-dot", "/members/%2e./x"],
  ])("rejects a path with a %s", (_label, path) => {
    expect(() => pathForms(path)).toThrow(URIError);
    expect(() => pathForms(path, { decoded: true })).toThrow(URIError);
  });

  it("throws when a path that was never decoded cannot be decoded", () => {
    expect(() => pathForms("/%zz")).toThrow(URIError);
    expect(() => pathForms("/members/%E0%A4%A")).toThrow(URIError);
    expect(() => pathForms("/sale/100%-off")).toThrow(URIError);
  });

  it("keeps a malformed escape literally in an already decoded path", () => {
    // Astro passes "/sale/100%25-off" to middleware as "/sale/100%-off".
    expect(pathForms("/sale/100%-off", { decoded: true })).toEqual([
      "/sale/100%-off",
    ]);
    expect(pathForms("/a%2Fb/100%-off", { decoded: true })).toEqual([
      "/a%2Fb/100%-off",
      "/a/b/100%-off",
    ]);
  });

  it("stops at the last decodable form, as Astro's router does", () => {
    // "%2525zz" decodes to "%25zz", then "%zz", which does not decode.
    expect(pathForms("/members/%2525zz")).toEqual(["/members/%zz"]);
  });

  it("throws when the path is still encoded after 10 decodes", () => {
    // "/a" encoded 11 times needs 11 decodes; 10 is the limit.
    let deep = "/%61";
    for (let i = 0; i < 10; i++) deep = deep.replace("%", "%25");
    expect(() => pathForms(deep)).toThrow(URIError);
    // Encoded 10 times still decodes.
    expect(pathForms(deep.replace("%25", "%"))).toEqual(["/a"]);
  });
});

describe("path limits", () => {
  it("throws for a path longer than 2048 characters, before decoding", () => {
    expect(() => pathForms("/" + "a".repeat(2048))).toThrow(URIError);
    expect(pathForms("/" + "a".repeat(2047))).toHaveLength(1);
  });

  it("strips at most 4 .html suffixes", () => {
    expect(pathForms("/a" + ".html".repeat(4))).toHaveLength(5);
    expect(() => pathForms("/a" + ".html".repeat(5))).toThrow(URIError);
    expect(() => pathForms("/a/index.html" + ".html".repeat(4))).toThrow(
      URIError,
    );
  });
});

describe("site base", () => {
  it("normalises a base", () => {
    expect(normaliseBase("/")).toEqual([]);
    expect(normaliseBase("/shop")).toEqual(["/shop"]);
    expect(normaliseBase("/shop/")).toEqual(["/shop"]);
    expect(normaliseBase("shop")).toEqual(["/shop"]);
    expect(normaliseBase("shop/")).toEqual(["/shop"]);
    for (const base of [
      "",
      " ",
      "//shop",
      "/shop/../x",
      "/a/%2e%2e",
      "/./shop",
      "/shop\\x",
      "/shop\0",
      "/shop%zz",
    ]) {
      expect(() => normaliseBase(base), base).toThrow(TypeError);
    }
  });

  it("keeps both the encoded and the decoded spelling", () => {
    expect(normaliseBase("/tienda-%C3%B1")).toEqual([
      "/tienda-%C3%B1",
      "/tienda-ñ",
    ]);
    expect(normaliseBase("/tienda-ñ")).toEqual(["/tienda-ñ", "/tienda-%C3%B1"]);
    expect(normaliseBase("/my%20shop/")).toEqual(["/my%20shop", "/my shop"]);
  });

  it("strips the base once, as Astro's router does", () => {
    const shop = normaliseBase("/shop");
    expect(stripBase("/shop/members", shop)).toBe("/members");
    expect(stripBase("/shop", shop)).toBe("/");
    expect(stripBase("/shop/", shop)).toBe("/");
    expect(stripBase("/shopping/x", shop)).toBe("/shopping/x");
    expect(stripBase("/members", shop)).toBe("/members");
    expect(stripBase("/shop/members", [])).toBe("/shop/members");
  });

  it("strips either spelling of an encoded base", () => {
    const base = normaliseBase("/tienda-%C3%B1");
    expect(stripBase("/tienda-ñ/members", base)).toBe("/members");
    expect(stripBase("/tienda-%C3%B1/members", base)).toBe("/members");
  });

  it("lists every step of removing the base", () => {
    const shop = normaliseBase("/shop");
    expect(baseVariants("/shop/shop/members/x", shop)).toEqual([
      "/shop/shop/members/x",
      "/shop/members/x",
      "/members/x",
    ]);
    expect(baseVariants("/members/x", shop)).toEqual(["/members/x"]);
    expect(baseVariants("/shop/x", [])).toEqual(["/shop/x"]);
  });

  it("strips at most 4 repeated bases", () => {
    const shop = normaliseBase("/shop");
    expect(baseVariants("/shop".repeat(4) + "/x", shop)).toHaveLength(5);
    expect(() => baseVariants("/shop".repeat(5) + "/x", shop)).toThrow(
      URIError,
    );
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
