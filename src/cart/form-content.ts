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
  childPrefix,
  isBlank,
  isBuiltInParameter,
  isCartField,
  isChildProduct,
  numberedProducts,
  PARENT_CODE_REASON,
  omitEmptyParams,
  PRODUCT_PREFIX,
  productError,
  propFor,
  type CartProps,
  type ChildProductProps,
  type NumberedProduct,
  type Param,
  type ProductContext,
  type ProductProps,
} from "./params.ts";
import {
  fieldSigner,
  OPEN_MARKER,
  signParams,
  type FieldSignature,
  type FieldSigner,
} from "./signing.ts";

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type Template = DefaultTreeAdapterTypes.Template;

/**
 * A form's product props, its child products and cart props, split from its attributes, and where
 * it's rendered.
 */
export interface FormProps {
  product: ProductProps;
  childProducts: readonly ChildProductProps[];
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
 * Renders a form's props as hidden fields, its child products numbered after the main product, and
 * checks its rendered slot against them. A slot field belongs to the main product, or to the product
 * whose `code` prop its `data-foxy-product` attribute names, and is numbered for it. A product's
 * price may come from a slot field instead of the `price` prop, and the main product's code from a
 * slot field with a fixed value instead of the `code` prop. Removes {@link OPEN_MARKER} from the
 * slot's values. With product verification on, signs each field for the product it's numbered for,
 * or else for the main product. Throws a build error for a field set both by a
 * prop and in the slot, for a `data-foxy-product` code that matches no product or more than one, and
 * for the props' own errors.
 */
export async function formContent(
  slotHtml: string,
  { product, childProducts, cart, context, secret }: FormProps,
): Promise<FormContent> {
  const productVerification = secret !== undefined;
  const fragment = parseFragment(slotHtml);
  // First, so that the checks below see each field under the name it's sent with.
  targetProducts(fragment, product, childProducts, context);
  const slotFields = [...submittedFields(fragment)];
  const slotNames = new Set(slotFields.map(({ name }) => name));
  // Only checked when the main product's code is needed: to sign it, or as its child products'
  // parent code. Otherwise, a code field is like any other.
  const slotCode =
    (productVerification || childProducts.some(isChildProduct)) &&
    isBlank(product.code)
      ? fixedCode(slotFields, product, context, productVerification)
      : undefined;
  const products = numberedProducts(product, childProducts, context, {
    priceInSlot: (prefix) => slotNames.has(`${prefix}price`),
    slotCode,
    productVerification,
  });
  const cartFields = cartParams(cart, product, context);
  const fields = [...products.flatMap(({ params }) => params), ...cartFields];
  // The product, and its prefix, that each prop field belongs to. Cart fields count as the main
  // product's, which takes the cart props.
  const owners = new Map<string, Pick<NumberedProduct, "product" | "prefix">>();
  for (const { params, ...owner } of [
    ...products,
    { product, prefix: "", params: cartFields },
  ]) {
    for (const [name] of params) owners.set(name, owner);
  }
  for (const { name } of slotFields) {
    const owner = owners.get(name);
    if (owner === undefined) continue;
    const parameter = name.slice(owner.prefix.length);
    throw productError(
      owner.product,
      context,
      `has the field "${name}" set both by a prop and in the slot.`,
      parameter === "parent_code"
        ? `Remove the slot's "${name}" field: a child product's parent code is set for you.`
        : `Remove \`${propFor(parameter)}\` or the slot's "${name}" field.`,
    );
  }
  // Foxy drops an empty field, so a prop with an empty value is left out, as in links.
  let sentFields = omitEmptyParams(fields);
  if (secret !== undefined) {
    // With product verification on, `numberedProducts` has checked that every product has a code.
    const sign = await fieldSigner(products, secret);
    // Signed before the markers are removed, to tell a field marked open from an empty one.
    const ownerOf = (field: FieldSignature) =>
      products.find(({ prefix }) => prefix === field.prefix)!;
    await signSlot(fragment, sign, {
      accidentallyOpen: (field, element) => {
        throw accidentallyOpenError(field, element, ownerOf(field), context);
      },
      openRadio: (field) => {
        throw openRadioError(field, ownerOf(field), context);
      },
    });
    sentFields = await signParams(sentFields, sign);
  }
  removeOpenMarkers(fragment);
  keepLeadingNewlines(fragment);
  return { fields: sentFields, slot: serialize(fragment) };
}

/** The attribute that points a slot field at a product in the form, by the product's code. */
const TARGET_ATTRIBUTE = "data-foxy-product";

/**
 * Gives each slot field with a {@link TARGET_ATTRIBUTE} attribute, template contents included, the
 * multi-product prefix of the product whose code it names, and removes the attribute. The code is a
 * `code` prop, or the main product's code set by a fixed slot field. A field already numbered for
 * that product keeps its name. A field without the attribute belongs to the main product, or to
 * the product it's numbered for. Throws a build error for a code that matches no product or more
 * than one, for a field numbered for another product than the one it names, for a field numbered
 * for no product in the form, and for a field that applies to the whole cart pointed at, or
 * numbered for, another product.
 */
function targetProducts(
  fragment: ParentNode,
  product: ProductProps,
  childProducts: readonly ChildProductProps[],
  context: ProductContext,
): void {
  const mainCode = isBlank(product.code)
    ? soleFixedCode(fragment)
    : product.code;
  const prefixes = new Set(childProducts.map((_, index) => childPrefix(index)));
  const codes = [
    { code: mainCode, prefix: "" },
    ...childProducts.map(({ code }, index) => ({
      code,
      prefix: childPrefix(index),
    })),
  ].filter(({ code }) => !isBlank(code));
  for (const { name, element } of [
    ...submittedFields(fragment, { templates: true }),
  ]) {
    const target = attribute(element, TARGET_ATTRIBUTE);
    if (target === undefined) {
      checkNumberedField(name, prefixes, product, context);
      continue;
    }
    const matches = codes.filter(({ code }) => String(code) === target);
    const field = `has a "${name}" field in the slot with ${TARGET_ATTRIBUTE}="${target}"`;
    if (matches.length === 0) {
      throw productError(
        product,
        context,
        `${field}, which matches no product's \`code\`.`,
        codes.length === 0
          ? `Give the product it's for a code, such as code="LID-1".`
          : `Use the code of a product in the form: ${codes.map(({ code }) => `"${code}"`).join(", ")}.`,
      );
    }
    if (matches.length > 1) {
      throw productError(
        product,
        context,
        `${field}, which matches more than one product's \`code\`.`,
        "Give each product in the form its own code.",
      );
    }
    const { prefix } = matches[0]!;
    // A field already numbered for the product keeps its name: Foxy reads `2:2:price` as the
    // field `2:price` of product 2, not as its price.
    const written = PRODUCT_PREFIX.exec(name)?.[0];
    const bare = name.slice(written?.length ?? 0);
    // Numbered for a product, Foxy stores such a field as a product option, or drops it.
    if (prefix !== "" && isCartField(bare)) {
      throw productError(
        product,
        context,
        `${field}, but "${bare}" applies to the whole cart.`,
        `Remove ${TARGET_ATTRIBUTE}${written ? ` and the "${written}" prefix` : ""}: Foxy only applies "${bare}" to the cart when it isn't numbered for a product.`,
      );
    }
    if (written === undefined) {
      setAttribute(element, "name", `${prefix}${name}`);
    } else if (written !== prefix) {
      throw productError(
        product,
        context,
        `${field}, but its prefix is another product's.`,
        `Remove the "${written}" prefix: the field is numbered for the product it names.`,
      );
    }
    removeAttribute(element, TARGET_ATTRIBUTE);
  }
}

/**
 * Throws a build error for a slot field numbered by hand, such as `2:color`, for a product that
 * isn't in the form (`prefixes` holds those of the main product's child products), or for a field
 * that applies to the whole cart numbered for a product, such as `2:coupon`.
 */
function checkNumberedField(
  name: string,
  prefixes: ReadonlySet<string>,
  product: ProductProps,
  context: ProductContext,
): void {
  const written = PRODUCT_PREFIX.exec(name)?.[0];
  if (written === undefined) return;
  if (!prefixes.has(written)) {
    throw productError(
      product,
      context,
      `has a "${name}" field in the slot, numbered for no product in the form.`,
      `Products are numbered for you: remove the "${written}" prefix, and point the field at a product with ${TARGET_ATTRIBUTE} and its code.`,
    );
  }
  const bare = name.slice(written.length);
  // Numbered for a product, Foxy stores such a field as a product option, or drops it.
  if (isCartField(bare)) {
    throw productError(
      product,
      context,
      `has a "${name}" field in the slot, but "${bare}" applies to the whole cart.`,
      `Remove the "${written}" prefix: Foxy only applies "${bare}" to the cart when it isn't numbered for a product.`,
    );
  }
}

/**
 * The main product's code if the slot sets it with exactly one fixed, non-blank `code` field that
 * isn't pointed at another product. Unlike {@link fixedCode}, never throws: that check runs later,
 * where the code is needed.
 */
function soleFixedCode(fragment: ParentNode): string | undefined {
  const codeFields = [...submittedFields(fragment)].filter(
    ({ name, element }) =>
      name === "code" && attribute(element, TARGET_ATTRIBUTE) === undefined,
  );
  if (codeFields.length !== 1) return undefined;
  const [{ element }] = codeFields as [SubmittedField];
  if (!isFixedValue(element)) return undefined;
  const code = fieldCode(element);
  return isBlank(code) ? undefined : code;
}

/** The value a `code` field with a fixed value sends. */
function fieldCode(element: Element): string | undefined {
  return element.tagName === "textarea"
    ? textOf(element)
    : attribute(element, "value");
}

/**
 * The build error for a slot field of a built-in parameter that's signed as open, so that
 * customers can set it, without being marked {@link OPEN_MARKER}.
 */
function accidentallyOpenError(
  field: FieldSignature,
  element: Element,
  { product, code, childIndex }: NumberedProduct,
  context: ProductContext,
) {
  const name = field.parameter;
  const prop = builtInProp(name);
  const fixed = prop
    ? `set it with \`${prop}\` and remove the field, or give the field a fixed value`
    : "give the field a fixed value";
  // Only text-like fields and fields signed on the name can be open: a radio with an empty value
  // is left unsigned, and one marked open fails the build on its own.
  const where = signedOn(element);
  const hint =
    where === "text" || (where === "name" && inputType(element) === "hidden")
      ? `To let customers set it on purpose${name === "price" ? ", such as for a donation" : ""}, give the field the value "${OPEN_MARKER}". Otherwise, ${fixed}`
      : `Give it a value. Otherwise, ${fixed}`;
  return productError(
    product,
    { ...context, childIndex },
    `with code "${code}" has a "${name}" field in the slot that customers can set, and "${name}" is a built-in Foxy parameter.`,
    `${hint}, such as a hidden input.`,
  );
}

/**
 * The product's code, if the slot sets it with one fixed, non-blank value, which every field can be
 * signed with, and child products can name as their parent code. Throws a build error for a code
 * field that customers can change, or that isn't sent, and for more than one code field. The error
 * explains why the code must be fixed: for `productVerification`, or else for child products.
 */
function fixedCode(
  slotFields: SubmittedField[],
  product: ProductProps,
  context: ProductContext,
  productVerification: boolean,
): string | undefined {
  const codeFields = slotFields.filter(({ name }) => name === "code");
  if (codeFields.length === 0) return undefined;
  if (!codeFields.every(({ element }) => isFixedValue(element))) {
    throw productError(
      product,
      context,
      `has a "code" field in the slot that isn't a fixed value.`,
      productVerification
        ? 'Product verification signs every field with one product code. Give the product a code prop, such as code="MUG-1", or use a hidden input. To change the code with an option, use a code modifier in the option\'s value.'
        : `${PARENT_CODE_REASON}, which must be fixed. Give the product a code prop, such as code="MUG-1", or use a hidden input.`,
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
  const code = fieldCode(element);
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
 * The build error for a radio marked {@link OPEN_MARKER}: a radio is signed on its value, and Foxy
 * accepts an open signature only on a field's name.
 */
function openRadioError(
  field: FieldSignature,
  { product, code, childIndex }: NumberedProduct,
  context: ProductContext,
) {
  return productError(
    product,
    { ...context, childIndex },
    `with code "${code}" has a "${field.parameter}" radio marked "${OPEN_MARKER}" in the slot, and Foxy accepts no open radio.`,
    `Customers can't type into a radio. Give it a fixed value, or use a text input with the value "${OPEN_MARKER}".`,
  );
}

/** What {@link signSlot} does with a slot field that can't be signed as written. */
interface SlotRejections {
  /** A built-in parameter other than `quantity`, signed as open without {@link OPEN_MARKER}. */
  accidentallyOpen: (field: FieldSignature, element: Element) => never;
  /** A radio marked {@link OPEN_MARKER}. */
  openRadio: (field: FieldSignature) => never;
}

/**
 * Signs the slot's fields, template contents included: select options and radios on the value, as
 * `value||signature`; other fields on the name, as `name||signature`. Signs as open a field that
 * customers can type into (see {@link isEditable}), and a field whose value is empty or
 * {@link OPEN_MARKER}. Foxy accepts an open signature only on the name, so an option or a radio
 * with an empty value is left unsigned, and a radio marked open is rejected. Rejects a built-in
 * parameter other than `quantity` signed as open without the marker, whichever product it's for.
 * Fields the signer leaves unsigned are unchanged.
 */
async function signSlot(
  fragment: ParentNode,
  sign: FieldSigner,
  reject: SlotRejections,
): Promise<void> {
  for (const { name, element } of [
    ...submittedFields(fragment, { templates: true }),
  ]) {
    const markedOpen = isOpen(element);
    const signOpenable = async (value: string) => {
      const field = await sign(name, markedOpen ? "" : value);
      // Checked on the name as Foxy reads it, without the product's prefix, so that neither spaces
      // nor a prefix can hide a built-in parameter.
      if (
        field?.open &&
        !markedOpen &&
        field.parameter !== "quantity" &&
        isBuiltInParameter(field.parameter)
      ) {
        reject.accidentallyOpen(field, element);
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
        // A radio. Foxy rejects an open signature on a value, and drops an empty value.
        if (markedOpen) {
          const field = await sign(name, "");
          if (field) reject.openRadio(field);
          break;
        }
        const value = submittedValue(element);
        if (value === "") break;
        signValue(element, value, await signOpenable(value));
        break;
      }
      case "options":
        for (const option of elements(element)) {
          if (option.tagName !== "option") continue;
          const value = optionValue(option);
          // Left unsigned: Foxy drops an empty value, and rejects an open signature on a value.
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

/** Sets `element`'s value to `value||signature`, if it's signed. */
function signValue(
  element: Element,
  value: string,
  field: FieldSignature | undefined,
): void {
  if (!field) return;
  setAttribute(element, "value", `${value}||${field.signature}`);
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

/** Removes `element`'s attribute `name`, if it has it. */
function removeAttribute(element: Element, name: string): void {
  element.attrs = element.attrs.filter((attr) => attr.name !== name);
}

/** Whether `element` is an HTML `template`, whose contents are kept apart from its children. */
function isTemplate(element: Element): element is Template {
  return (
    element.namespaceURI === html.NS.HTML && element.tagName === "template"
  );
}
