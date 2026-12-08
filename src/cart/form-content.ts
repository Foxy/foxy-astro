import {
  defaultTreeAdapter,
  html,
  parseFragment,
  serialize,
  type DefaultTreeAdapterTypes,
} from "parse5";
import {
  cartParams,
  isBlank,
  productError,
  productParams,
  propFor,
  type CartProps,
  type Param,
  type ProductContext,
  type ProductProps,
} from "./params.ts";

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type Template = DefaultTreeAdapterTypes.Template;

/** A form's product props and cart props, split from its attributes, and where it's rendered. */
export interface FormProps {
  product: ProductProps;
  cart: CartProps;
  context: ProductContext;
  /** Whether products are signed for product verification. */
  productVerification: boolean;
}

/** What goes inside a form: the hidden fields rendered from props, and the slot's HTML. */
export interface FormContent {
  fields: Param[];
  slot: string;
}

/**
 * Renders a form's props as hidden fields and checks its rendered slot against them. The main
 * product's price may come from a slot field instead of the `price` prop, and its code from a slot
 * field with a fixed value instead of the `code` prop. Removes
 * {@link OPEN_MARKER} from the slot's values. Throws a build error for a field set both by a prop
 * and in the slot, and for the props' own errors.
 */
export function formContent(
  slotHtml: string,
  { product, cart, context, productVerification }: FormProps,
): FormContent {
  const fragment = parseFragment(slotHtml);
  const slotFields = [...submittedFields(fragment)];
  const priceInSlot = slotFields.some(({ name }) => name === "price");
  // Only checked when it's needed: with product verification off, a code field is like any other.
  const codeInSlot =
    productVerification &&
    isBlank(product.code) &&
    hasFixedCode(slotFields, product, context);
  const fields = [
    ...productParams(product, context, {
      priceInSlot,
      codeInSlot,
      productVerification,
    }),
    ...cartParams(cart, product, context),
  ];
  const propFields = new Set(fields.map(([name]) => name));
  for (const { name } of slotFields) {
    if (propFields.has(name)) {
      throw productError(
        product,
        context,
        `has the field "${name}" set both by a prop and in the slot.`,
        `Remove \`${propFor(name)}\` or the slot's "${name}" field.`,
      );
    }
  }
  removeOpenMarkers(fragment);
  keepLeadingNewlines(fragment);
  return { fields, slot: serialize(fragment) };
}

/**
 * Whether the slot sets the product's code with one fixed, non-blank value, which every field can
 * be signed with. Throws a build error for a code field that customers can change, or that isn't
 * sent, and for more than one code field.
 */
function hasFixedCode(
  slotFields: SubmittedField[],
  product: ProductProps,
  context: ProductContext,
): boolean {
  const codeFields = slotFields.filter(({ name }) => name === "code");
  if (codeFields.length === 0) return false;
  if (!codeFields.every(({ element }) => isFixedValue(element))) {
    throw productError(
      product,
      context,
      `has a "code" field in the slot that isn't a fixed value.`,
      'Product verification signs every field with one product code. Give the product a code prop, such as code="MUG-1", or use a hidden input. To change the code with an option, use a code modifier in the option\'s value.',
    );
  }
  if (codeFields.length > 1) {
    throw productError(
      product,
      context,
      `has more than one "code" field in the slot.`,
      'Keep one, or give the product a code prop, such as code="MUG-1".',
    );
  }
  const [{ element }] = codeFields as [SubmittedField];
  return !isBlank(
    element.tagName === "textarea"
      ? textOf(element)
      : attribute(element, "value"),
  );
}

/**
 * Whether `element` submits a value customers can't change: a hidden input, a read-only text input
 * or a read-only textarea, that isn't disabled and doesn't hold {@link OPEN_MARKER}.
 */
function isFixedValue(element: Element): boolean {
  if (isOpen(element) || attribute(element, "disabled") !== undefined) {
    return false;
  }
  const readonly = attribute(element, "readonly") !== undefined;
  switch (element.tagName) {
    case "input": {
      const type = attribute(element, "type")?.toLowerCase() ?? "text";
      return type === "hidden" || (type === "text" && readonly);
    }
    case "textarea":
      return readonly;
    default:
      return false;
  }
}

/** Foxy's marker for a field value the customer enters. */
const OPEN_MARKER = "--OPEN--";

/** Whether `element` is an input or textarea whose value is exactly {@link OPEN_MARKER}. */
function isOpen(element: Element): boolean {
  if (element.namespaceURI !== html.NS.HTML) return false;
  switch (element.tagName) {
    case "input":
      return attribute(element, "value") === OPEN_MARKER;
    case "textarea":
      return textOf(element) === OPEN_MARKER;
    default:
      return false;
  }
}

/**
 * Empties each input and textarea under `node` whose value is exactly {@link OPEN_MARKER}, so that
 * customers never see the marker. Template contents too: a script can add them to the page.
 */
function removeOpenMarkers(node: ParentNode): void {
  for (const element of elements(node, { templates: true })) {
    if (!isOpen(element)) continue;
    if (element.tagName === "textarea") element.childNodes = [];
    else setAttribute(element, "value", "");
  }
}

/** The text of `element`, if its only child is a text node. */
function textOf(element: Element): string | undefined {
  const [first, ...others] = element.childNodes;
  return first !== undefined &&
    others.length === 0 &&
    defaultTreeAdapter.isTextNode(first)
    ? first.value
    : undefined;
}

/** Elements whose first newline the HTML parser drops, and the serializer doesn't put back. */
const LEADING_NEWLINE_ELEMENTS = new Set(["pre", "textarea", "listing"]);

/**
 * Puts back the newline that parsing dropped at the start of each `pre`, `textarea` and `listing`
 * under `node`, template contents included, so that text starting with a blank line keeps it when
 * the browser parses the output.
 */
function keepLeadingNewlines(node: ParentNode): void {
  for (const element of elements(node, { templates: true })) {
    const [first] = element.childNodes;
    if (
      element.namespaceURI === html.NS.HTML &&
      LEADING_NEWLINE_ELEMENTS.has(element.tagName) &&
      first !== undefined &&
      defaultTreeAdapter.isTextNode(first) &&
      first.value.startsWith("\n")
    ) {
      first.value = `\n${first.value}`;
    }
  }
}

/**
 * The elements under `node`, in document order. With `templates`, the contents of `template`
 * elements too. An element's children are read after it is yielded, so the caller may replace them.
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

/** Input types that submit no value under their name. */
const NON_SUBMITTING_INPUT_TYPES = new Set(["button", "reset", "image"]);

/** Button types that don't submit the form. */
const NON_SUBMITTING_BUTTON_TYPES = new Set(["button", "reset"]);

/** A form field that can submit a value, and the name it submits it under. */
interface SubmittedField {
  name: string;
  element: Element;
}

/**
 * The form fields under `node` that can submit a value under their name, in document order.
 * Template contents are left out: they aren't part of the form until a script adds them.
 */
function* submittedFields(node: ParentNode): Generator<SubmittedField> {
  for (const element of elements(node)) {
    const name = submittedName(element);
    if (name) yield { name, element };
  }
}

/**
 * The name `element` submits a value under, if it's a form field that can. Disabled fields and
 * fields with a `form` attribute count too: a script can enable them, or the attribute can name
 * this form.
 */
function submittedName(element: Element): string | undefined {
  if (element.namespaceURI !== html.NS.HTML) return undefined;
  const name = attribute(element, "name");
  if (!name) return undefined;
  const type = attribute(element, "type")?.toLowerCase();
  switch (element.tagName) {
    case "input":
      return NON_SUBMITTING_INPUT_TYPES.has(type ?? "") ? undefined : name;
    case "button":
      return NON_SUBMITTING_BUTTON_TYPES.has(type ?? "") ? undefined : name;
    case "select":
    case "textarea":
      return name;
    default:
      return undefined;
  }
}

/** The value of `element`'s attribute `name`, if it has it. */
function attribute(element: Element, name: string): string | undefined {
  return element.attrs.find((attr) => attr.name === name)?.value;
}

/** Sets `element`'s existing attribute `name` to `value`, keeping its place. */
function setAttribute(element: Element, name: string, value: string): void {
  const attr = element.attrs.find((attr) => attr.name === name);
  if (attr) attr.value = value;
}

/** Whether `element` is an HTML `template`, whose contents are kept apart from its children. */
function isTemplate(element: Element): element is Template {
  return (
    element.namespaceURI === html.NS.HTML && element.tagName === "template"
  );
}
