import { afterEach, describe, expect, it, vi } from "vitest";
import { AstroError } from "astro/errors";
import {
  checkSlot,
  reportSlotError,
  type HeadlessName,
  type SlotContext,
} from "./headless.ts";

const SUFFIX =
  ' See "Headless components" in the @foxy.io/astro docs (docs/portal.md).';

function ctx(component: HeadlessName): SlotContext {
  return { component, page: "/a" };
}

function prefix(component: HeadlessName): string {
  return `@foxy.io/astro: <${component}> on page /a: `;
}

const ROWS = '<ul data-foxy="rows"></ul>';
const ROW = '<template data-foxy="row"><li></li></template>';
const PASSWORD_FORM =
  '<form data-foxy-form="password"><input data-foxy="current-password"><input data-foxy="new-password"><input data-foxy="confirm-password"></form>';
const PROFILE_FORM =
  '<form data-foxy-form="profile"><input data-foxy="first-name"><input data-foxy="last-name"><input data-foxy="email"><input data-foxy="profile-password"></form>';
const EDIT_FORM =
  '<template data-foxy="edit-form"><form data-foxy-form="subscription"><select data-foxy="frequency"></select></form></template>';

function expectProblem(
  html: string,
  component: HeadlessName,
  problem: string,
  hint: string,
): void {
  const error = checkSlot(html, ctx(component));
  expect(error).toBeInstanceOf(AstroError);
  expect(error?.message).toBe(prefix(component) + problem);
  expect(error?.hint).toBe(hint + SUFFIX);
}

describe("checkSlot", () => {
  it.each(["OrderHistory", "SubscriptionList"] as const)(
    "accepts the minimal valid markup for %s",
    (component) => {
      expect(checkSlot(ROWS + ROW, ctx(component))).toBeNull();
    },
  );

  it("accepts the minimal valid markup for CustomerProfile", () => {
    expect(checkSlot(PASSWORD_FORM, ctx("CustomerProfile"))).toBeNull();
    expect(checkSlot(PROFILE_FORM, ctx("CustomerProfile"))).toBeNull();
  });

  it("reports an empty slot", () => {
    expect(
      checkSlot("", { component: "OrderHistory", page: "/a" })?.message,
    ).toBe(
      '@foxy.io/astro: <OrderHistory> on page /a: has no element with data-foxy="rows".',
    );
  });

  it("ignores hooks that are only inside another template", () => {
    expectProblem(
      `<template>${ROWS}</template>${ROW}`,
      "OrderHistory",
      'has no element with data-foxy="rows".',
      'Add the element the rows go in, such as <ul data-foxy="rows"></ul>, outside any <template>.',
    );
  });

  it("1: row on a non-template", () => {
    expectProblem(
      `${ROWS}${ROW}<div data-foxy="row"></div>`,
      "OrderHistory",
      'data-foxy="row" is on a <div>; it must be on a <template>.',
      'Use <template data-foxy="row">…</template>.',
    );
  });

  it("1: edit-form on a non-template, found inside a template", () => {
    expectProblem(
      `${ROWS}${ROW}<template><section data-foxy="edit-form"></section></template>`,
      "SubscriptionList",
      'data-foxy="edit-form" is on a <section>; it must be on a <template>.',
      'Use <template data-foxy="edit-form">…</template>.',
    );
  });

  it("2: data-foxy-form on a non-form", () => {
    expectProblem(
      `${ROWS}${ROW}<div data-foxy-form="profile"></div>`,
      "OrderHistory",
      'data-foxy-form="profile" is on a <div>; it must be on a <form>.',
      'Use <form data-foxy-form="profile">…</form>.',
    );
  });

  it("2: reports the actual value, also inside templates", () => {
    expectProblem(
      `${ROWS}${ROW}<template><span data-foxy-form="subscription"></span></template>`,
      "OrderHistory",
      'data-foxy-form="subscription" is on a <span>; it must be on a <form>.',
      'Use <form data-foxy-form="subscription">…</form>.',
    );
  });

  it("3: no rows element", () => {
    expectProblem(
      ROW,
      "SubscriptionList",
      'has no element with data-foxy="rows".',
      'Add the element the rows go in, such as <ul data-foxy="rows"></ul>, outside any <template>.',
    );
  });

  it("4: no row template", () => {
    expectProblem(
      ROWS,
      "OrderHistory",
      'has no <template data-foxy="row">.',
      'Add a template for one row, such as <template data-foxy="row"><li>…</li></template>, outside any other <template>.',
    );
  });

  it("4: ignores a row template inside another template", () => {
    expectProblem(
      `${ROWS}<template>${ROW}</template>`,
      "OrderHistory",
      'has no <template data-foxy="row">.',
      'Add a template for one row, such as <template data-foxy="row"><li>…</li></template>, outside any other <template>.',
    );
  });

  it("5: row template inside the rows element", () => {
    expectProblem(
      `<ul data-foxy="rows">${ROW}</ul>`,
      "OrderHistory",
      'has its <template data-foxy="row"> inside data-foxy="rows".',
      'Move the template out: each render replaces everything inside data-foxy="rows".',
    );
  });

  it.each([
    ["no element", '<template data-foxy="row"></template>'],
    ["two elements", '<template data-foxy="row"><li></li><li></li></template>'],
    ["text", '<template data-foxy="row"><li></li>oops</template>'],
  ])("6: row template with %s", (_name, row) => {
    expectProblem(
      ROWS + row,
      "OrderHistory",
      '<template data-foxy="row"> must hold exactly one element, the row.',
      "Wrap the row's content in one element, such as <li>.",
    );
  });

  it("6: ignores comments and whitespace", () => {
    expect(
      checkSlot(
        `${ROWS}<template data-foxy="row">\n <!-- c -->\n<li></li>\n</template>`,
        ctx("OrderHistory"),
      ),
    ).toBeNull();
  });

  it("7: edit button without an edit-form template", () => {
    expectProblem(
      `${ROWS}<template data-foxy="row"><li><button data-foxy-field="edit"></button></li></template>`,
      "SubscriptionList",
      'has an edit button (data-foxy-field="edit") but no <template data-foxy="edit-form">.',
      "Add the edit form's template, or remove the edit button.",
    );
  });

  it("8: edit-form template without the form", () => {
    expectProblem(
      `${ROWS}${ROW}<template data-foxy="edit-form"><div></div></template>`,
      "SubscriptionList",
      '<template data-foxy="edit-form"> has no <form data-foxy-form="subscription">.',
      "Put the edit form inside the template.",
    );
  });

  it("9: subscription form without frequency or next date", () => {
    expectProblem(
      `${ROWS}${ROW}<template data-foxy="edit-form"><form data-foxy-form="subscription"></form></template>`,
      "SubscriptionList",
      '<form data-foxy-form="subscription"> has neither data-foxy="frequency" nor data-foxy="next-date".',
      'Add a <select data-foxy="frequency">, an <input data-foxy="next-date" type="date">, or both.',
    );
  });

  it("accepts an edit form with next-date only", () => {
    expect(
      checkSlot(
        `${ROWS}<template data-foxy="row"><li><button data-foxy-field="edit"></button></li></template><template data-foxy="edit-form"><form data-foxy-form="subscription"><input data-foxy="next-date" type="date"></form></template>`,
        ctx("SubscriptionList"),
      ),
    ).toBeNull();
    expect(
      checkSlot(ROWS + ROW + EDIT_FORM, ctx("SubscriptionList")),
    ).toBeNull();
  });

  it("10: neither profile nor password form", () => {
    expectProblem(
      `<template>${PROFILE_FORM}</template>`,
      "CustomerProfile",
      'has neither <form data-foxy-form="profile"> nor <form data-foxy-form="password">.',
      "Add at least one of the two forms.",
    );
  });

  it("11: profile form lacks an input, first missing in order", () => {
    expectProblem(
      '<form data-foxy-form="profile"><input data-foxy="first-name"><input data-foxy="last-name"></form>',
      "CustomerProfile",
      '<form data-foxy-form="profile"> has no <input data-foxy="email">.',
      "Add the input inside that form.",
    );
  });

  it("11: the hook must be on an input", () => {
    expectProblem(
      '<form data-foxy-form="profile"><div data-foxy="first-name"></div></form>',
      "CustomerProfile",
      '<form data-foxy-form="profile"> has no <input data-foxy="first-name">.',
      "Add the input inside that form.",
    );
  });

  it("12: password form lacks an input", () => {
    expectProblem(
      '<form data-foxy-form="password"><input data-foxy="current-password"></form>',
      "CustomerProfile",
      '<form data-foxy-form="password"> has no <input data-foxy="new-password">.',
      "Add the input inside that form.",
    );
  });
});

describe("checkSlot: DefaultAddress", () => {
  it("accepts a form with address1 and a country select", () => {
    expect(
      checkSlot(
        '<form data-foxy-form="address"><input data-foxy="address1"><select data-foxy="country"></select></form>',
        ctx("DefaultAddress"),
      ),
    ).toBeNull();
  });

  it("accepts a country input", () => {
    expect(
      checkSlot(
        '<form data-foxy-form="address"><input data-foxy="address1"><input data-foxy="country"></form>',
        ctx("DefaultAddress"),
      ),
    ).toBeNull();
  });

  it("13: no address form", () => {
    expectProblem(
      '<form data-foxy-form="profile"></form>',
      "DefaultAddress",
      'has no <form data-foxy-form="address">.',
      'Add the form, such as <form data-foxy-form="address">…</form>, outside any <template>.',
    );
  });

  it("14: address form lacks address1", () => {
    expectProblem(
      '<form data-foxy-form="address"><select data-foxy="country"></select></form>',
      "DefaultAddress",
      '<form data-foxy-form="address"> has no <input data-foxy="address1">.',
      "Add the input inside that form.",
    );
  });

  it("15: address form lacks a country", () => {
    expectProblem(
      '<form data-foxy-form="address"><input data-foxy="address1"><div data-foxy="country"></div></form>',
      "DefaultAddress",
      '<form data-foxy-form="address"> has no data-foxy="country" (an <input> or a <select>).',
      "Add the input or select inside that form.",
    );
  });
});

describe("reportSlotError", () => {
  afterEach(() => vi.restoreAllMocks());

  const error = new AstroError("the message", "the hint");

  it("throws the error when strict", () => {
    expect(() => reportSlotError(error, true)).toThrow(error);
  });

  it("logs the message and hint when not strict", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => reportSlotError(error, false)).not.toThrow();
    expect(spy).toHaveBeenCalledTimes(1);
    const text = String(spy.mock.calls[0]?.[0]);
    expect(text).toContain("the message");
    expect(text).toContain("the hint");
  });

  it("does nothing for null", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => reportSlotError(null, true)).not.toThrow();
    reportSlotError(null, false);
    expect(spy).not.toHaveBeenCalled();
  });
});
