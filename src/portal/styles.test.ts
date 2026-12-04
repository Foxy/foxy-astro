import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(import.meta.dirname, "styles.css"), "utf8");
const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");

const TOKENS = [
  "--foxy-color-primary",
  "--foxy-color-primary-contrast",
  "--foxy-color-text",
  "--foxy-color-muted",
  "--foxy-color-surface",
  "--foxy-color-border",
  "--foxy-color-danger",
  "--foxy-radius",
  "--foxy-space",
  "--foxy-font",
];

/** Tokens the card form receives: their defaults must be absolute values. */
const FORWARDED = [
  "--foxy-color-text",
  "--foxy-color-muted",
  "--foxy-color-surface",
  "--foxy-color-primary",
  "--foxy-color-danger",
  "--foxy-radius",
  "--foxy-space",
];

interface Block {
  selector: string;
  body: string;
}

/** Style rules and `@property` blocks, with `@media` blocks flattened. */
function parse(source: string): { rules: Block[]; properties: Block[] } {
  const rules: Block[] = [];
  const properties: Block[] = [];
  const stack: string[] = [];
  let start = 0;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === "{") {
      stack.push(source.slice(start, i).trim());
      start = i + 1;
    } else if (ch === "}") {
      const selector = stack.pop() ?? "";
      const body = source.slice(start, i).trim();
      if (!selector.startsWith("@media")) {
        (selector.startsWith("@property") ? properties : rules).push({
          selector,
          body,
        });
      }
      start = i + 1;
    } else if (ch === ";" && stack.length === 0) {
      start = i + 1;
    }
  }
  return { rules, properties };
}

const { rules, properties } = parse(bare);

function declarations(body: string): [string, string][] {
  return body
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean)
    .map((d) => [
      d.slice(0, d.indexOf(":")).trim(),
      d.slice(d.indexOf(":") + 1).trim(),
    ]);
}

function property(token: string): Block[] {
  return properties.filter((p) => p.selector === `@property ${token}`);
}

describe("styles.css", () => {
  it("parses into rules", () => {
    expect(rules.length).toBeGreaterThan(10);
  });

  it("defines each of the ten tokens once, with a default", () => {
    for (const token of TOKENS) {
      const found = property(token);
      expect(found, token).toHaveLength(1);
      const decls = declarations(found[0].body);
      expect(
        decls.find(([name]) => name === "initial-value")?.[1],
        token,
      ).toBeTruthy();
      expect(decls, token).toContainEqual(["inherits", "true"]);
    }
    expect(properties).toHaveLength(TOKENS.length);
  });

  it("gives the tokens the card form receives absolute defaults", () => {
    for (const token of FORWARDED) {
      const value = declarations(property(token)[0].body).find(
        ([name]) => name === "initial-value",
      )![1];
      expect(value, token).toMatch(/^(#[0-9a-f]{6}|\d+(\.\d+)?px)$/i);
    }
  });

  it("starts every selector with :where( so its specificity is zero", () => {
    for (const rule of rules) {
      expect(rule.selector, rule.selector).toMatch(/^:where\(/);
    }
  });

  it("scopes every selector to foxy- classes and foxy-astro- tags", () => {
    for (const rule of rules) {
      const names = rule.selector
        .replace(/\[[^\]]*\]/g, "")
        .replace(/::?[a-z-]+/g, " ")
        .replace(/[(),>+~]/g, " ")
        .split(/\s+/)
        .filter(Boolean);
      expect(names.length, rule.selector).toBeGreaterThan(0);
      for (const name of names) {
        expect(name, rule.selector).toMatch(
          /^(\.foxy-[a-z-]+|foxy-astro-[a-z-]+)$/,
        );
      }
    }
  });

  it("has no !important, @import or url()", () => {
    expect(bare).not.toMatch(/!\s*important/i);
    expect(bare).not.toMatch(/@import/i);
    expect(bare).not.toMatch(/url\(/i);
  });

  it("styles each class hook", () => {
    for (const hook of [
      "foxy-form",
      "foxy-field",
      "foxy-label",
      "foxy-input",
      "foxy-button",
      "foxy-button--secondary",
      "foxy-error",
      "foxy-list",
      "foxy-list-item",
      "foxy-heading",
    ]) {
      expect(
        rules.some((r) => r.selector.includes(`.${hook}`)),
        hook,
      ).toBe(true);
    }
  });

  it("leaves an unstyled component alone, except for what keeps it working", () => {
    for (const rule of rules) {
      if (rule.selector.includes(":not([data-foxy-unstyled])")) continue;
      // A rule that skips the exclusion may only hide things.
      for (const [name, value] of declarations(rule.body)) {
        const hides =
          (name === "display" && value === "none") ||
          (name === "visibility" && value === "hidden");
        expect(hides, `${rule.selector} { ${name}: ${value} }`).toBe(true);
      }
    }
  });

  it("keeps hidden elements hidden after every display rule", () => {
    const lastDisplay = rules.findLastIndex(
      (r) => /\bdisplay\s*:/.test(r.body) && !/display:\s*none/.test(r.body),
    );
    const firstHidden = rules.findIndex((r) => r.selector.includes("[hidden]"));
    expect(firstHidden).toBeGreaterThan(lastDisplay);
    for (const tag of [
      "foxy-astro-show",
      "foxy-astro-sign-up",
      "foxy-astro-profile",
      "foxy-astro-orders",
      "foxy-astro-subscriptions",
      "foxy-astro-payment-method",
    ]) {
      expect(css).toContain(`${tag}[hidden]`);
    }
    expect(css).toContain("foxy-astro-payment-method [hidden]");
  });

  it("honours prefers-reduced-motion and shows keyboard focus", () => {
    expect(rules.some((r) => /\btransition\s*:/.test(r.body))).toBe(true);
    const reduced = bare.slice(
      bare.indexOf("@media (prefers-reduced-motion: reduce)"),
    );
    expect(reduced).toMatch(/transition:\s*none/);
    expect(bare).toMatch(/:focus-visible/);
    expect(bare).toMatch(/outline:\s*2px solid/);
  });

  it("marks errors with more than colour", () => {
    const error = rules.find((r) => r.selector.endsWith(".foxy-error)"))!;
    expect(error.body).toMatch(/border-inline-start/);
    expect(bare).toMatch(/\.foxy-error\)::before\s*\{[^}]*content:/);
  });
});
