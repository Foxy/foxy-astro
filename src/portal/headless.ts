import { AstroError } from "astro/errors";
import {
  defaultTreeAdapter,
  html,
  parseFragment,
  type DefaultTreeAdapterTypes,
} from "parse5";

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type Template = DefaultTreeAdapterTypes.Template;

/** The components that render only the site's own markup. */
export type HeadlessName =
  | "CustomerProfile"
  | "DefaultAddress"
  | "OrderHistory"
  | "SubscriptionList";

/** The component being checked and the page it is on, for error messages. */
export interface SlotContext {
  component: HeadlessName;
  page: string;
}

const DOCS_SUFFIX =
  ' See "Headless components" in the @foxy.io/astro docs (docs/portal.md).';

/**
 * Checks a rendered slot for the hooks its component needs. Returns the first problem found, or
 * `null`. Lookups follow what `querySelector` on the component's element would find: elements
 * inside a `<template>` don't count, unless a rule says "in a template".
 */
export function checkSlot(
  slotHtml: string,
  context: SlotContext,
): AstroError | null {
  const fragment = parseFragment(slotHtml);
  const problem =
    misplacedHook(fragment) ??
    (context.component === "CustomerProfile"
      ? profileProblem(fragment)
      : context.component === "DefaultAddress"
        ? addressProblem(fragment)
        : listProblem(fragment, context.component === "SubscriptionList"));
  return problem
    ? new AstroError(
        `@foxy.io/astro: <${context.component}> on page ${context.page}: ${problem.message}`,
        problem.hint + DOCS_SUFFIX,
      )
    : null;
}

/**
 * Throws `error` when `strict`. Otherwise logs it and returns, so that a page rendered on demand
 * still renders.
 */
export function reportSlotError(
  error: AstroError | null,
  strict: boolean,
): void {
  if (!error) return;
  if (strict) throw error;
  console.error(`${error.message}\n${error.hint ?? ""}`);
}

interface Problem {
  message: string;
  hint: string;
}

/** Rules 1 and 2: hooks that must be on a `template` or a `form`, anywhere in the slot. */
function misplacedHook(fragment: ParentNode): Problem | undefined {
  for (const element of elements(fragment, { templates: true })) {
    const hook = attribute(element, "data-foxy");
    if ((hook === "row" || hook === "edit-form") && !isTemplate(element)) {
      return {
        message: `data-foxy="${hook}" is on a <${element.tagName}>; it must be on a <template>.`,
        hint: `Use <template data-foxy="${hook}">…</template>.`,
      };
    }
  }
  for (const element of elements(fragment, { templates: true })) {
    const form = attribute(element, "data-foxy-form");
    if (form !== undefined && !isHtml(element, "form")) {
      return {
        message: `data-foxy-form="${form}" is on a <${element.tagName}>; it must be on a <form>.`,
        hint: `Use <form data-foxy-form="${form}">…</form>.`,
      };
    }
  }
  return undefined;
}

/** Rules 3 to 9, for OrderHistory and SubscriptionList. */
function listProblem(
  fragment: ParentNode,
  subscriptions: boolean,
): Problem | undefined {
  const rows = find(fragment, (e) => attribute(e, "data-foxy") === "rows");
  if (!rows) {
    return {
      message: 'has no element with data-foxy="rows".',
      hint: 'Add the element the rows go in, such as <ul data-foxy="rows"></ul>, outside any <template>.',
    };
  }
  const row = find(
    fragment,
    (e) => isTemplate(e) && attribute(e, "data-foxy") === "row",
  ) as Template | undefined;
  if (!row) {
    return {
      message: 'has no <template data-foxy="row">.',
      hint: 'Add a template for one row, such as <template data-foxy="row"><li>…</li></template>, outside any other <template>.',
    };
  }
  if (contains(rows, row)) {
    return {
      message: 'has its <template data-foxy="row"> inside data-foxy="rows".',
      hint: 'Move the template out: each render replaces everything inside data-foxy="rows".',
    };
  }
  const content = defaultTreeAdapter.getTemplateContent(row);
  if (!holdsOneElement(content)) {
    return {
      message:
        '<template data-foxy="row"> must hold exactly one element, the row.',
      hint: "Wrap the row's content in one element, such as <li>.",
    };
  }
  return subscriptions ? editProblem(fragment, content) : undefined;
}

/** Rules 7 to 9: the subscription edit form. */
function editProblem(
  fragment: ParentNode,
  rowContent: ParentNode,
): Problem | undefined {
  const editForm = find(
    fragment,
    (e) => isTemplate(e) && attribute(e, "data-foxy") === "edit-form",
  ) as Template | undefined;
  if (!editForm) {
    return find(rowContent, (e) => attribute(e, "data-foxy-field") === "edit")
      ? {
          message:
            'has an edit button (data-foxy-field="edit") but no <template data-foxy="edit-form">.',
          hint: "Add the edit form's template, or remove the edit button.",
        }
      : undefined;
  }
  const form = find(
    defaultTreeAdapter.getTemplateContent(editForm),
    (e) =>
      isHtml(e, "form") && attribute(e, "data-foxy-form") === "subscription",
  );
  if (!form) {
    return {
      message:
        '<template data-foxy="edit-form"> has no <form data-foxy-form="subscription">.',
      hint: "Put the edit form inside the template.",
    };
  }
  if (
    !find(form, (e) => {
      const hook = attribute(e, "data-foxy");
      return hook === "frequency" || hook === "next-date";
    })
  ) {
    return {
      message:
        '<form data-foxy-form="subscription"> has neither data-foxy="frequency" nor data-foxy="next-date".',
      hint: 'Add a <select data-foxy="frequency">, an <input data-foxy="next-date" type="date">, or both.',
    };
  }
  return undefined;
}

/** The inputs each CustomerProfile form needs, in the order they are checked. */
const PROFILE_INPUTS = ["first-name", "last-name", "email", "profile-password"];
const PASSWORD_INPUTS = [
  "current-password",
  "new-password",
  "confirm-password",
];

/** Rules 10 to 12, for CustomerProfile. */
function profileProblem(fragment: ParentNode): Problem | undefined {
  const forms = [
    ["profile", PROFILE_INPUTS],
    ["password", PASSWORD_INPUTS],
  ] as const;
  const found = forms.map(([name, inputs]) => ({
    name,
    inputs,
    form: find(
      fragment,
      (e) => isHtml(e, "form") && attribute(e, "data-foxy-form") === name,
    ),
  }));
  if (found.every(({ form }) => !form)) {
    return {
      message:
        'has neither <form data-foxy-form="profile"> nor <form data-foxy-form="password">.',
      hint: "Add at least one of the two forms.",
    };
  }
  for (const { name, inputs, form } of found) {
    if (!form) continue;
    const missing = inputs.find(
      (hook) =>
        !find(
          form,
          (e) => isHtml(e, "input") && attribute(e, "data-foxy") === hook,
        ),
    );
    if (missing) {
      return {
        message: `<form data-foxy-form="${name}"> has no <input data-foxy="${missing}">.`,
        hint: "Add the input inside that form.",
      };
    }
  }
  return undefined;
}

/** Rules 13 to 15, for DefaultAddress. */
function addressProblem(fragment: ParentNode): Problem | undefined {
  const form = find(
    fragment,
    (e) => isHtml(e, "form") && attribute(e, "data-foxy-form") === "address",
  );
  if (!form) {
    return {
      message: 'has no <form data-foxy-form="address">.',
      hint: 'Add the form, such as <form data-foxy-form="address">…</form>, outside any <template>.',
    };
  }
  if (
    !find(
      form,
      (e) => isHtml(e, "input") && attribute(e, "data-foxy") === "address1",
    )
  ) {
    return {
      message:
        '<form data-foxy-form="address"> has no <input data-foxy="address1">.',
      hint: "Add the input inside that form.",
    };
  }
  if (
    !find(
      form,
      (e) =>
        (isHtml(e, "input") || isHtml(e, "select")) &&
        attribute(e, "data-foxy") === "country",
    )
  ) {
    return {
      message:
        '<form data-foxy-form="address"> has no data-foxy="country" (an <input> or a <select>).',
      hint: "Add the input or select inside that form.",
    };
  }
  return undefined;
}

/** Whether `content` holds one element, ignoring comments and whitespace-only text. */
function holdsOneElement(content: ParentNode): boolean {
  let count = 0;
  for (const child of content.childNodes) {
    if (defaultTreeAdapter.isCommentNode(child)) continue;
    if (defaultTreeAdapter.isTextNode(child)) {
      if (child.value.trim() === "") continue;
      return false;
    }
    count += 1;
  }
  return count === 1;
}

/** The first element under `node`, outside templates, that `test` accepts. */
function find(
  node: ParentNode,
  test: (element: Element) => boolean,
): Element | undefined {
  for (const element of elements(node)) {
    if (test(element)) return element;
  }
  return undefined;
}

/** Whether `inner` is under `outer`, outside templates. */
function contains(outer: Element, inner: Element): boolean {
  return find(outer, (e) => e === inner) !== undefined;
}

/**
 * The elements under `node`, in document order. With `templates`, the contents of `template`
 * elements too.
 */
function* elements(
  node: ParentNode,
  { templates = false }: { templates?: boolean } = {},
): Generator<Element> {
  for (const child of node.childNodes) {
    if (!("tagName" in child)) continue;
    yield child;
    yield* elements(child, { templates });
    if (templates && isTemplate(child)) {
      yield* elements(defaultTreeAdapter.getTemplateContent(child), {
        templates,
      });
    }
  }
}

/** The value of `element`'s attribute `name`, if it has it. */
function attribute(element: Element, name: string): string | undefined {
  return element.attrs.find((attr) => attr.name === name)?.value;
}

function isHtml(element: Element, tagName: string): boolean {
  return element.namespaceURI === html.NS.HTML && element.tagName === tagName;
}

/** Whether `element` is an HTML `template`, whose contents are kept apart from its children. */
function isTemplate(element: Element): element is Template {
  return isHtml(element, "template");
}
