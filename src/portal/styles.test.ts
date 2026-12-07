import { describe, expect, it } from "vitest";
import { bare, css, declarations, parse, type Block } from "../../test/css";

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

const { rules, properties } = parse(bare);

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
        .replace(/[*(),>+~]/g, " ")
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

  it("has no @import or url()", () => {
    expect(bare).not.toMatch(/@import/i);
    expect(bare).not.toMatch(/url\(/i);
  });

  it("uses !important only on `display: none` in rules that target [hidden]", () => {
    for (const rule of rules) {
      for (const [name, value] of declarations(rule.body)) {
        if (!/!\s*important/i.test(value)) continue;
        expect(`${name}: ${value}`, rule.selector).toBe(
          "display: none !important",
        );
        expect(rule.selector, rule.selector).toContain("[hidden]");
      }
    }
    // Every rule that hides with [hidden] carries it, or site CSS such as
    // `section { display: block }` would show the hidden views again.
    for (const rule of rules.filter((r) => r.selector.includes("[hidden]"))) {
      expect(rule.body, rule.selector).toMatch(/display:\s*none !important/);
    }
  });

  it("gives every var(--foxy-*) the default of its registered token", () => {
    const initial = (token: string) =>
      declarations(property(token)[0].body).find(
        ([name]) => name === "initial-value",
      )![1];
    const uses = [
      ...bare.matchAll(/var\((--foxy-[a-z-]+)(?:,\s*([^()]*))?\)/g),
    ];
    expect(uses.length).toBeGreaterThan(20);
    for (const [, token, fallback] of uses) {
      expect(TOKENS, token).toContain(token);
      expect(fallback?.trim(), `var(${token})`).toBe(initial(token));
    }
    expect(bare.match(/var\(--foxy-[a-z-]+\)/g)).toBeNull();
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
          (name === "display" && value === "none !important") ||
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
    const error = rules.find(
      (r) =>
        /\.foxy-error:not\(/.test(r.selector) && !r.body.includes("content:"),
    )!;
    expect(error.body).toMatch(/border-inline-start/);
    expect(bare).toMatch(/\.foxy-error[^{]*\)::before\s*\{[^}]*content:/);
  });

  describe("rows and the payment method", () => {
    const rule = (needle: string) =>
      rules.filter((r) => r.selector.includes(needle));
    const value = (needle: string, name: string) =>
      rule(needle)
        .flatMap((r) => declarations(r.body))
        .find(([n]) => n === name)?.[1];

    it.each([
      "foxy-subscription-status",
      "foxy-subscription-frequency",
      "foxy-subscription-next",
      "foxy-subscription-total",
      "foxy-subscription-actions",
    ])(
      "gives .%s no browser margin, so the row's gap sets the rhythm",
      (cls) => {
        expect(value(`.${cls}`, "margin")).toBe("0");
      },
    );

    it("keeps the row's gap on the space token", () => {
      expect(value(".foxy-list-item", "gap")).toContain("--foxy-space");
    });

    it("mutes the term and the email", () => {
      expect(value(".foxy-subscription-term", "color")).toContain(
        "--foxy-color-muted",
      );
      expect(value(".foxy-summary-email", "color")).toContain(
        "--foxy-color-muted",
      );
    });

    it("sizes Remove card to its text, like Update card, instead of stretching it", () => {
      const remove = rules.filter(
        (r) =>
          r.selector.includes('[data-foxy-form="remove"]') &&
          r.selector.includes(".foxy-button"),
      );
      expect(remove.length).toBeGreaterThan(0);
      expect(
        remove
          .flatMap((r) => declarations(r.body))
          .map(([n, v]) => `${n}: ${v}`),
      ).toContain("justify-self: start");
    });
  });
});
