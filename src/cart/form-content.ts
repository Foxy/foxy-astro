import {
  defaultTreeAdapter,
  html,
  parseFragment,
  serialize,
  type DefaultTreeAdapterTypes,
} from "parse5";
import {
  builtInProp,
  cartParams,
  isBlank,
  isBuiltInParameter,
  omitEmptyParams,
  productError,
  productParams,
  propFor,
  type CartProps,
  type Param,
  type ProductContext,
  type ProductProps,
} from "./params.ts";
import {
  OPEN_MARKER,
  productSigner,
  signParams,
  type FieldSignature,
  type ProductSigner,
} from "./signing.ts";

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type Template = DefaultTreeAdapterTypes.Template;

/** A form's product props and cart props, split from its attributes, and where it's rendered. */
export interface FormProps {
  product: ProductProps;
  cart: CartProps;
  context: ProductContext;
  /**
   * The store's secret when product verification is on, which the form's fields are signed with;
   * `undefined` when it's off.
   */
  secret: string | undefined;
}

/**
 * What goes inside a form: the hidden fields rendered from props, with their signatures when
 * they're signed, and the slot's HTML.
 */
export interface FormContent {
  fields: Param[];
  slot: string;
}

/**
 * Renders a form's props as hidden fields and checks its rendered slot against them. The main
 * product's price may come from a slot field instead of the `price` prop, and its code from a slot
 * field with a fixed value instead of the `code` prop. Removes
 * {@link OPEN_MARKER} from the slot's values. With product verification on, signs the fields with
 * the main product's code. Throws a build error for a field set both by a prop and in the slot, and
 * for the props' own errors.
 */
export async function formContent(
  slotHtml: string,
  { product, cart, context, secret }: FormProps,
): Promise<FormContent> {
  const productVerification = secret !== undefined;
  const fragment = parseFragment(slotHtml);
  const slotFields = [...submittedFields(fragment)];
  const priceInSlot = slotFields.some(({ name }) => name === "price");
  // Only checked when it's needed: with product verification off, a code field is like any other.
  const codeInSlot =
    productVerification && isBlank(product.code)
      ? fixedCode(slotFields, product, context)
      : undefined;
  const fields = [
    ...productParams(product, context, {
      priceInSlot,
      codeInSlot: codeInSlot !== undefined,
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
  // Foxy drops an empty field, so a prop with an empty value is left out, as in links.
  let sentFields = omitEmptyParams(fields);
  if (secret !== undefined) {
    // With product verification on, `productParams` has checked that the product has a code.
    const code = codeInSlot ?? String(product.code);
    const sign = await productSigner(code, secret);
    // Signed before the markers are removed, to tell a field marked open from an empty one.
    await signSlot(fragment, sign, (name, element) => {
      throw accidentallyOpenError(name, element, code, product, context);
    });
    sentFields = await signParams(sentFields, sign);
  }
  removeOpenMarkers(fragment);
  keepLeadingNewlines(fragment);
  return { fields: sentFields, slot: serialize(fragment) };
}

/**
 * The build error for a slot field of a built-in parameter that's signed as open, so that
 * customers can set it, without being marked {@link OPEN_MARKER}.
 */
function accidentallyOpenError(
  name: string,
  element: Element,
  code: string,
  product: ProductProps,
  context: ProductContext,
) {
  const prop = builtInProp(name);
  const fixed = prop
    ? `set it with \`${prop}\` and remove the field, or give the field a fixed value`
    : "give the field a fixed value";
  const where = signedOn(element);
  const hint =
    where === "text" || (where === "name" && inputType(element) === "hidden")
      ? `To let customers set it on purpose${name === "price" ? ", such as for a donation" : ""}, give the field the value "${OPEN_MARKER}". Otherwise, ${fixed}`
      : where === "name"
        ? `Give it a value. Otherwise, ${fixed}`
        : `Give each of its choices a value. Otherwise, ${fixed}`;
  return productError(
    product,
    context,
    `with code "${code}" has a "${name}" field in the slot that customers can set, and "${name}" is a built-in Foxy parameter.`,
    `${hint}, such as a hidden input.`,
  );
}

/**
 * The product's code, if the slot sets it with one fixed, non-blank value, which every field can be
 * signed with. Throws a build error for a code field that customers can change, or that isn't sent,
 * and for more than one code field.
 */
function fixedCode(
  slotFields: SubmittedField[],
  product: ProductProps,
  context: ProductContext,
): string | undefined {
  const codeFields = slotFields.filter(({ name }) => name === "code");
  if (codeFields.length === 0) return undefined;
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
  const code =
    element.tagName === "textarea"
      ? textOf(element)
      : attribute(element, "value");
  return isBlank(code) ? undefined : code;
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
      const type = inputType(element);
      return type === "hidden" || (type === "text" && readonly);
    }
    case "textarea":
      return readonly;
    default:
      return false;
  }
}

/**
 * Signs the slot's fields, template contents included: select options and radios on the value, as
 * `value||signature`; other fields on the name, as `name||signature`. Signs as open a field that
 * customers can type into (see {@link isEditable}), and a field whose value is empty or
 * {@link OPEN_MARKER}, except an option with an empty value, which is left unsigned. Calls `rejectOpen` for a built-in parameter other than `quantity` signed as
 * open without the marker. Fields the signer leaves unsigned are unchanged.
 */
async function signSlot(
  fragment: ParentNode,
  sign: ProductSigner,
  rejectOpen: (name: string, element: Element) => never,
): Promise<void> {
  for (const { name, element } of [
    ...submittedFields(fragment, { templates: true }),
  ]) {
    const markedOpen = isOpen(element);
    const signOpenable = async (value: string) => {
      const field = await sign(name, markedOpen ? "" : value);
      // Checked on the name as Foxy reads it, so that spaces can't hide a built-in parameter.
      if (
        field?.open &&
        !markedOpen &&
        field.name !== "quantity" &&
        isBuiltInParameter(field.name)
      ) {
        rejectOpen(field.name, element);
      }
      return field;
    };
    switch (signedOn(element)) {
      case "name":
        signName(element, await signOpenable(submittedValue(element)));
        break;
      case "text":
        signName(
          element,
          await signOpenable(isEditable(element) ? "" : textValue(element)),
        );
        break;
      case "value": {
        const value = submittedValue(element);
        signValue(element, value, await signOpenable(value));
        break;
      }
      case "options":
        for (const option of elements(element)) {
          if (option.tagName !== "option") continue;
          const value = optionValue(option);
          // Left unsigned: Foxy drops an empty value, and signed as open, a placeholder option
          // would let customers send any value.
          if (value === "") continue;
          signValue(option, value, await signOpenable(value));
        }
        break;
    }
  }
}

/** Sets `element`'s name to `name||signature`, or `name||signature||open`, if it's signed. */
function signName(element: Element, field: FieldSignature | undefined): void {
  if (!field) return;
  const open = field.open ? "||open" : "";
  setAttribute(element, "name", `${field.name}||${field.signature}${open}`);
}

/** Sets `element`'s value to `value||signature`, or `||open||signature`, if it's signed. */
function signValue(
  element: Element,
  value: string,
  field: FieldSignature | undefined,
): void {
  if (!field) return;
  const signed = field.open ? "||open" : value;
  setAttribute(element, "value", `${signed}||${field.signature}`);
}

/**
 * Where a slot field is signed: on its `name`, on its `value`, or on the value of each of its
 * options. `text` for text-like inputs and textareas, also signed on the name, whose value
 * customers may be able to change. `undefined` for file inputs, which aren't signed.
 */
function signedOn(
  element: Element,
): "name" | "text" | "value" | "options" | undefined {
  switch (element.tagName) {
    case "select":
      return "options";
    case "button":
      return "name";
    case "textarea":
      return "text";
    case "input":
      switch (inputType(element)) {
        case "radio":
          return "value";
        case "checkbox":
        case "hidden":
        case "submit":
          return "name";
        case "file":
          return undefined;
        default:
          return "text";
      }
  }
  return undefined;
}

/** Input types whose value the `readonly` attribute stops customers from changing. */
const READONLY_INPUT_TYPES = new Set([
  "text",
  "search",
  "url",
  "tel",
  "email",
  "password",
  "date",
  "month",
  "week",
  "time",
  "datetime-local",
  "number",
]);

/**
 * Whether customers can change the value of a text-like input or textarea: it isn't disabled, and
 * it isn't `readonly` (which doesn't apply to inputs such as ranges and colour pickers).
 */
function isEditable(element: Element): boolean {
  if (attribute(element, "disabled") !== undefined) return false;
  const readonly = attribute(element, "readonly") !== undefined;
  return element.tagName === "textarea"
    ? !readonly
    : !(readonly && READONLY_INPUT_TYPES.has(inputType(element)));
}

/** The value a text-like input or textarea starts with. */
function textValue(element: Element): string {
  return (
    (element.tagName === "textarea"
      ? textOf(element)
      : attribute(element, "value")) ?? ""
  );
}

/** The value a button or input submits: its `value`, or "on" for a checkbox or radio without one. */
function submittedValue(element: Element): string {
  const value = attribute(element, "value");
  if (value !== undefined) return value;
  const type = inputType(element);
  return element.tagName === "input" &&
    (type === "checkbox" || type === "radio")
    ? "on"
    : "";
}

/** The input types browsers know. Any other type, or none, is a text input. */
const INPUT_TYPES = new Set([
  ...READONLY_INPUT_TYPES,
  "hidden",
  "range",
  "color",
  "checkbox",
  "radio",
  "file",
  "submit",
  "image",
  "reset",
  "button",
]);

/** An input's type as browsers read it: lowercase, and "text" when it's missing or unknown. */
function inputType(element: Element): string {
  const type = attribute(element, "type")?.toLowerCase();
  return type !== undefined && INPUT_TYPES.has(type) ? type : "text";
}

/**
 * The value an option submits: its `value`, or else its text, with whitespace collapsed and
 * trimmed, as browsers read it.
 */
function optionValue(option: Element): string {
  return (
    attribute(option, "value") ??
    descendantText(option)
      .replace(/[\t\n\f\r ]+/g, " ")
      .replace(/^ | $/g, "")
  );
}

/** The text under `node`, scripts left out. */
function descendantText(node: ParentNode): string {
  return node.childNodes
    .map((child) => {
      if (defaultTreeAdapter.isTextNode(child)) return child.value;
      if (!("tagName" in child) || child.tagName === "script") return "";
      return descendantText(child);
    })
    .join("");
}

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
 * The form fields under `node` that can submit a value under their name, in document order. With
 * `templates`, the fields inside `template` elements too, which a script can add to the form.
 */
function* submittedFields(
  node: ParentNode,
  { templates = false }: { templates?: boolean } = {},
): Generator<SubmittedField> {
  for (const element of elements(node, { templates })) {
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

/** Sets `element`'s attribute `name` to `value`, keeping its place, or adding it at the end. */
function setAttribute(element: Element, name: string, value: string): void {
  const attr = element.attrs.find((attr) => attr.name === name);
  if (attr) attr.value = value;
  else element.attrs.push({ name, value });
}

/** Whether `element` is an HTML `template`, whose contents are kept apart from its children. */
function isTemplate(element: Element): element is Template {
  return (
    element.namespaceURI === html.NS.HTML && element.tagName === "template"
  );
}
