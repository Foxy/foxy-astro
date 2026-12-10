import { AstroError } from "astro/errors";

/**
 * A product's data, given as props to the cart components. Each prop is one of Foxy's built-in
 * product parameters, in camelCase.
 */
export interface ProductProps {
  /** `name`: shown in the cart. Required. */
  name: string;
  /**
   * `price`: a number, or a string with a currency code appended for multicurrency stores, such as
   * `"10CAD"`. Required: optional in the type only so that a component can take it from elsewhere,
   * and checked when the page is built.
   */
  price?: number | string;
  /** `code`: the product's SKU. */
  code?: string;
  /** `image`: an image URL, or a path relative to the store domain. */
  image?: string;
  /** `url`: the product's page, a full URL or a path. */
  url?: string;
  /** `quantity`: a whole number, default 1. */
  quantity?: number;
  /** `quantity_min`: the minimum of this product a cart can hold. */
  quantityMin?: number;
  /** `quantity_max`: the maximum of this product a cart can hold. */
  quantityMax?: number;
  /** `category`: the code of a category set up in the store. */
  category?: string;
  /** `expires`: minutes until the product expires from the cart, or a future Unix timestamp. */
  expires?: number;
  /** `weight`: in the category's weight unit. */
  weight?: number;
  /** `length`: stored with the product. */
  length?: number;
  /** `width`: stored with the product. */
  width?: number;
  /** `height`: stored with the product. */
  height?: number;
  /** `shipto`: the name of the shipping address, for multiship stores. */
  shipTo?: string;
  /** `sub_frequency`: how often a subscription renews, such as `"1m"` or `"2w"`. */
  subFrequency?: string;
  /** `sub_startdate`: `YYYYMMDD`, a day of the month, or relative, such as `"7d"`. */
  subStartDate?: string | number;
  /** `sub_enddate`: `YYYYMMDD`, or relative, such as `"1y"`. */
  subEndDate?: string | number;
  /** `discount_quantity_amount`: a quantity discount, such as `"Bulk{allunits|5-2}"`. */
  discountQuantityAmount?: string;
  /** `discount_quantity_percentage`: a quantity discount in percent. */
  discountQuantityPercentage?: string;
  /** `discount_price_amount`: a discount based on the product's total price. */
  discountPriceAmount?: string;
  /** `discount_price_percentage`: a discount in percent based on the product's total price. */
  discountPricePercentage?: string;
  /**
   * Google Analytics item parameters, keyed by GA4's own item parameter names, such as
   * `{ item_id: "MUG-1", item_brand: "Acme" }`. Each is sent as `_ga_` plus the key, such as
   * `_ga_item_id`, and is hidden from customers. Values are at most 255 characters.
   */
  ga?: GaItemParams;
  /**
   * Fixed custom options: product fields that aren't Foxy's built-in parameters, such as
   * `{ color: "Red" }`. Each key is sent exactly as written. Values may use Foxy's product option
   * modifiers, such as `"Yes{p+3}"`.
   */
  customOptions?: CustomOptions;
}

/**
 * A further product added with the main product, given in its `childProducts` prop: the same props
 * as the main product, plus `isChild`.
 */
export interface ChildProductProps extends ProductProps {
  /**
   * Whether the product is a child product of the main product, which Foxy removes from the cart
   * with it: `true` (the default) sets its `parent_code` to the main product's code, which the main
   * product then needs. `false` adds it on its own.
   */
  isChild?: boolean;
}

/** Whether a product in `childProducts` is a child product of the main product. */
export function isChildProduct({
  isChild,
}: Pick<ChildProductProps, "isChild">): boolean {
  return isChild !== false;
}

/** Why a child product needs its parent's code, for build error hints. */
export const PARENT_CODE_REASON =
  "A child product's `parent_code` is its parent's code";

/** The main product's further products, added with it. */
export interface ChildProductsProps {
  /**
   * Further products, added with this one in array order: child products of this one unless they
   * have `isChild: false`. Each takes the same props as this one, except session variables and the
   * cart props, which apply to the whole cart.
   */
  childProducts?: readonly ChildProductProps[];
}

/** Fixed custom options for one product, keyed by the field name Foxy stores them under. */
export type CustomOptions = Readonly<
  Record<string, string | number | null | undefined>
>;

/** GA4 item parameters that Foxy accepts as `_ga_` product parameters, in the order they are output. */
const GA_ITEM_KEYS = [
  "item_id",
  "item_name",
  "affiliation",
  "item_brand",
  "item_category",
  "item_category2",
  "item_category3",
  "item_category4",
  "item_category5",
  "item_list_id",
  "item_list_name",
  "item_variant",
  "location_id",
] as const;

/** Foxy's limit on a `_ga_` parameter's value. */
const GA_MAX_LENGTH = 255;

/** Google Analytics item parameters for one product, keyed by GA4's own names. */
export type GaItemParams = {
  [Key in (typeof GA_ITEM_KEYS)[number]]?: string;
};

/**
 * Each product prop except `ga` and `customOptions`, and the Foxy parameter it sets, in the order
 * they are output. The `ga` parameters follow them, then the custom options.
 */
export const PRODUCT_PARAMETERS = {
  name: "name",
  price: "price",
  code: "code",
  image: "image",
  url: "url",
  quantity: "quantity",
  quantityMin: "quantity_min",
  quantityMax: "quantity_max",
  category: "category",
  expires: "expires",
  weight: "weight",
  length: "length",
  width: "width",
  height: "height",
  shipTo: "shipto",
  subFrequency: "sub_frequency",
  subStartDate: "sub_startdate",
  subEndDate: "sub_enddate",
  discountQuantityAmount: "discount_quantity_amount",
  discountQuantityPercentage: "discount_quantity_percentage",
  discountPriceAmount: "discount_price_amount",
  discountPricePercentage: "discount_price_percentage",
} as const satisfies Record<
  Exclude<keyof ProductProps, "ga" | "customOptions">,
  string
>;

const PRODUCT_PROPS = new Set<string>([
  ...Object.keys(PRODUCT_PARAMETERS),
  "ga",
  "customOptions",
]);

/** The `cart` values that still add the product. */
const ADDING_CART_VALUES = [
  "add",
  "checkout",
  "checkout_paypal_express",
] as const;

/**
 * Options for the whole cart rather than one product, given as props alongside the product's. Each
 * prop is one of Foxy's non-product cart parameters, in camelCase. None is ever signed.
 */
export interface CartProps {
  /**
   * `cart`: what happens after the product is added: `"add"` (Foxy's default) shows the cart,
   * `"checkout"` goes straight to checkout, `"checkout_paypal_express"` to PayPal Express.
   */
  cart?: (typeof ADDING_CART_VALUES)[number];
  /**
   * `empty`: `true` empties the Cart before adding the product; `"reset"` also resets the session
   * cookie. `false` sends nothing.
   */
  empty?: boolean | "reset";
  /** `coupon`: one coupon code, or several. */
  coupon?: string | readonly string[];
  /** `redirect`: a path on the store domain to go to after adding, such as `"thanks.html"`. */
  redirect?: string;
  /** `template_set`: the code of a template set to apply to the cart. */
  templateSet?: string;
  /**
   * UTM tags, keyed by their full names, such as `{ utm_source: "newsletter" }`. Each is sent
   * under its own name, for Foxy to pass on to analytics.
   */
  utm?: UtmParams;
  /** `_ke`: passed on to Klaviyo. */
  _ke?: string;
  /**
   * Session variables, stored on the whole cart rather than on the product, such as
   * `{ referrer: "newsletter" }`. Each is sent as `h:` plus the key, such as `h:referrer`. They are
   * never verified, so customers can change them: never trust them.
   */
  sessionVariables?: SessionVariables;
}

/** Session variables for the cart, keyed by their names without the `h:` prefix. */
export type SessionVariables = Readonly<
  Record<string, string | number | boolean | null | undefined>
>;

/** The UTM tags Foxy accepts, in the order they are output. */
const UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
] as const;

/** UTM tags for the cart, keyed by their full names. */
export type UtmParams = { [Key in (typeof UTM_KEYS)[number]]?: string };

/**
 * Each cart prop except `utm` and `sessionVariables`, and the Foxy parameter it sets, in the order
 * they are output. The UTM tags follow them, then the session variables.
 */
export const CART_PARAMETERS = {
  cart: "cart",
  empty: "empty",
  coupon: "coupon",
  redirect: "redirect",
  templateSet: "template_set",
  _ke: "_ke",
} as const satisfies Record<
  Exclude<keyof CartProps, "utm" | "sessionVariables">,
  string
>;

const CART_PROPS = new Set<string>([
  ...Object.keys(CART_PARAMETERS),
  "utm",
  "sessionVariables",
]);

/**
 * A parameter to send to the hosted cart: a Foxy parameter name and its value, and its product
 * verification signature once signed.
 */
export type Param = readonly [name: string, value: string, signature?: string];

/**
 * Splits a component's props into the product's props, the cart's props and the attributes for
 * its element. Drops the `owned` attributes, which the component sets itself: browsers keep the
 * first of two same-named attributes, so a passed-through one would win.
 */
export function splitProps<
  T extends ProductProps & ChildProductsProps & CartProps,
  Owned extends string = never,
>(
  props: T,
  owned: readonly Owned[] = [],
): {
  product: ProductProps;
  childProducts: readonly ChildProductProps[];
  cart: CartProps;
  attributes: Omit<
    T,
    keyof ProductProps | keyof ChildProductsProps | keyof CartProps | Owned
  >;
} {
  const product: Record<string, unknown> = {};
  const cart: Record<string, unknown> = {};
  const attributes: Record<string, unknown> = {};
  let childProducts: readonly ChildProductProps[] = [];
  for (const [key, value] of Object.entries(props)) {
    // Checked at runtime: props in `.astro` files are only type-checked by `astro check`.
    if ((owned as readonly string[]).includes(key)) continue;
    if (key === "childProducts") {
      childProducts = (value as readonly ChildProductProps[] | null) ?? [];
      continue;
    }
    const target = PRODUCT_PROPS.has(key)
      ? product
      : CART_PROPS.has(key)
        ? cart
        : attributes;
    target[key] = value;
  }
  return {
    product: product as unknown as ProductProps,
    childProducts,
    cart: cart as CartProps,
    attributes: attributes as Omit<
      T,
      keyof ProductProps | keyof ChildProductsProps | keyof CartProps | Owned
    >,
  };
}

/** Where a product is rendered, for build error messages. */
export interface ProductContext {
  /** The component rendering the product, such as `<AddToCartLink>`. */
  component: string;
  /** The page's path, such as `/shop/mug/`. */
  page: string;
  /** For a product in the main product's `childProducts`, its index there. */
  childIndex?: number;
}

/**
 * Turns a product's props into the parameters Foxy expects, in a fixed order. Props left out (or
 * `undefined` or `null`) produce no parameter. Throws a build error when `name` is missing, `price`
 * is missing and not `priceInSlot`, or `code` is missing and not `codeInSlot` with
 * `productVerification` on.
 */
export function productParams(
  product: ProductProps,
  context: ProductContext,
  {
    priceInSlot = false,
    codeInSlot = false,
    productVerification = false,
    parentCode,
  }: {
    /** Whether a form field sets the price, so that the `price` prop may be left out. */
    priceInSlot?: boolean;
    /** Whether a form field sets the code with a fixed value, so that the `code` prop may be left out. */
    codeInSlot?: boolean;
    /** Whether products are signed, which needs their code. */
    productVerification?: boolean;
    /** The main product's code, for a child product: sent as `parent_code`, after `code`. */
    parentCode?: string;
  } = {},
): Param[] {
  // Checked at runtime: props in `.astro` files are only type-checked by `astro check`.
  if (isBlank(product.name)) throw missingError(product, "name", context);
  if (isBlank(product.price) && !priceInSlot) {
    throw missingError(product, "price", context);
  }
  if (isBlank(product.code) && !codeInSlot && productVerification) {
    throw missingError(product, "code", context);
  }
  const params: Param[] = [];
  for (const [prop, parameter] of Object.entries(PRODUCT_PARAMETERS)) {
    const value = product[prop as keyof ProductProps];
    if (value !== undefined && value !== null) {
      params.push([parameter, String(value)]);
    }
    if (parameter === "code" && parentCode !== undefined) {
      params.push(["parent_code", parentCode]);
    }
  }
  if (product.ga != null) {
    params.push(
      ...keyedParams(product, context, {
        prop: "ga",
        value: product.ga,
        keys: GA_ITEM_KEYS,
        parameter: (key) => `_ga_${key}`,
        maxLength: GA_MAX_LENGTH,
        keysHint: "Use GA4's item parameter names",
      }),
    );
  }
  params.push(...customOptionParams(product, context));
  return params;
}

/**
 * One product of a form or link, numbered: its props, its prefix and codes, and its parameters, each
 * name starting with its prefix.
 */
export interface NumberedProduct {
  product: ProductProps;
  /** The product's multi-product prefix, such as `2:`: empty for the main product. */
  prefix: string;
  /** The product's code, if it has one: for the main product, its `code` prop or else `slotCode`. */
  code: string | undefined;
  /** For a child product, the main product's code, sent as its `parent_code`. */
  parentCode: string | undefined;
  /** For a product in `childProducts`, its index there. */
  childIndex?: number;
  params: Param[];
}

/**
 * Turns the main product's props and each of its child products' props into parameters (see
 * {@link productParams}), numbered with Foxy's multi-product prefixes: the main product unprefixed,
 * then `2:`, `3:` and so on in array order. A child product (one without `isChild: false`) gets
 * `parent_code`, the main product's code, which is its `code` prop or else `slotCode`. Throws a build
 * error for each product's own errors, for a prop of a product in `childProducts` that isn't a
 * product prop, for a child product when the main product has no code, for a custom option numbered
 * for no product, or that applies to the whole cart and is numbered for a product, and for a field
 * that two products set.
 */
export function numberedProducts(
  product: ProductProps,
  childProducts: readonly ChildProductProps[],
  context: ProductContext,
  {
    priceInSlot = () => false,
    slotCode,
    productVerification = false,
  }: {
    /**
     * Whether a form field sets the price of the product with the given prefix (empty for the main
     * product), so that its `price` prop may be left out.
     */
    priceInSlot?: (prefix: string) => boolean;
    /** The main product's code, set by a form field with a fixed value, if it has no `code` prop. */
    slotCode?: string;
    /** Whether products are signed, which needs their code. */
    productVerification?: boolean;
  } = {},
): NumberedProduct[] {
  const mainCode = isBlank(product.code) ? slotCode : String(product.code);
  const products: NumberedProduct[] = [
    {
      product,
      prefix: "",
      code: mainCode,
      parentCode: undefined,
      params: productParams(product, context, {
        priceInSlot: priceInSlot(""),
        codeInSlot: slotCode !== undefined,
        productVerification,
      }),
    },
  ];
  // Checked at runtime: props in `.astro` files are only type-checked by `astro check`.
  for (const [index, { isChild, ...child }] of childProducts.entries()) {
    const parentCode = isChildProduct({ isChild }) ? mainCode : undefined;
    const childContext = { ...context, childIndex: index };
    for (const key of Object.keys(child)) {
      if (PRODUCT_PROPS.has(key)) continue;
      throw productError(
        child,
        childContext,
        `in \`childProducts\` has the prop "${key}", which it can't take.`,
        CART_PROPS.has(key) || key === "childProducts"
          ? `Give \`${key}\` to the main product: it applies to the whole cart.`
          : "Products in `childProducts` take the main product's product props, and `isChild`.",
      );
    }
    if (isChildProduct({ isChild }) && parentCode === undefined) {
      throw productError(
        product,
        context,
        "has no `code`, which its child products need.",
        `${PARENT_CODE_REASON}. Give the product a code, such as code="MUG-1", or give each product in \`childProducts\` that you add on its own \`isChild: false\`.`,
      );
    }
    const prefix = childPrefix(index);
    products.push({
      product: child,
      prefix,
      code: isBlank(child.code) ? undefined : String(child.code),
      parentCode,
      childIndex: index,
      params: productParams(child, childContext, {
        priceInSlot: priceInSlot(prefix),
        productVerification,
        parentCode,
      }).map(([name, value]) => [`${prefix}${name}`, value]),
    });
  }
  const childPrefixes = new Set(
    products.flatMap(({ prefix }) => (prefix === "" ? [] : [prefix])),
  );
  for (const owner of products) {
    for (const key of Object.keys(owner.product.customOptions ?? {})) {
      checkCustomOptionNumber(key, owner, childPrefixes, context);
    }
  }
  // A custom option named with a prefix, such as `2:color`, can clash with another product's field.
  const owners = new Map<string, ProductProps>();
  for (const { product: owner, params } of products) {
    for (const [name] of params) {
      const other = owners.get(name);
      if (other !== undefined) {
        throw productError(
          owner,
          context,
          `has the field "${name}", which ${describeProduct(other)} also sets.`,
          'Fields are numbered for you: name custom options without a prefix such as "2:".',
        );
      }
      owners.set(name, owner);
    }
  }
  return products;
}

/**
 * Throws a build error for a custom option of `owner` that applies to the whole cart, numbered for
 * a product: any on a product in `childProducts`, or one numbered by hand on the main product, such
 * as `2:customer_email`. Also for a custom option of the main product numbered for a product that
 * isn't one of its child products (whose prefixes are `childPrefixes`), such as `2:color` with no
 * child products.
 */
function checkCustomOptionNumber(
  key: string,
  { product, prefix, childIndex }: NumberedProduct,
  childPrefixes: ReadonlySet<string>,
  context: ProductContext,
): void {
  const where = { ...context, childIndex };
  if (prefix !== "") {
    if (!isCartField(key)) return;
    throw productError(
      product,
      where,
      `has a custom option named "${key}", which applies to the whole cart.`,
      `Give it to the main product: Foxy only applies "${key}" to the cart when it isn't numbered for a product.`,
    );
  }
  const written = PRODUCT_PREFIX.exec(key)?.[0];
  if (written === undefined) return;
  if (!childPrefixes.has(written)) {
    throw productError(
      product,
      where,
      `has a custom option named "${key}", numbered for no product.`,
      "Products are numbered for you: give the custom option to the product in `childProducts` it's for, without the prefix.",
    );
  }
  const bare = key.slice(written.length);
  if (isCartField(bare)) {
    throw productError(
      product,
      where,
      `has a custom option named "${key}", but "${bare}" applies to the whole cart.`,
      `Remove the "${written}" prefix: Foxy only applies "${bare}" to the cart when it isn't numbered for a product.`,
    );
  }
}

/**
 * Checkout prefill fields: the names in Foxy's product verification documentation and in its SDK's
 * signer. They fill in the checkout, and apply to the whole cart.
 */
export const CHECKOUT_PREFILL_NAMES = [
  "customer_email",
  "customer_first_name",
  "customer_last_name",
  "customer_address1",
  "customer_address2",
  "customer_city",
  "customer_state",
  "customer_postal_code",
  "customer_country",
  "customer_phone",
  "customer_company",
  "billing_first_name",
  "billing_last_name",
  "billing_address1",
  "billing_address2",
  "billing_city",
  "billing_state",
  "billing_region",
  "billing_postal_code",
  "billing_country",
  "billing_phone",
  "billing_company",
  "shipping_first_name",
  "shipping_last_name",
  "shipping_address1",
  "shipping_address2",
  "shipping_city",
  "shipping_state",
  "shipping_region",
  "shipping_postal_code",
  "shipping_country",
  "shipping_phone",
  "shipping_company",
];

/**
 * Fields that apply to the whole cart rather than one product, besides session variables: Foxy's
 * cart options, the UTM tags, the analytics fields and the checkout prefill fields.
 */
const CART_FIELD_NAMES = new Set<string>([
  ...Object.values(CART_PARAMETERS),
  ...UTM_KEYS,
  "fcsid",
  "output",
  "sub_token",
  "callback",
  "_",
  "locale",
  "fc_auth_token",
  "_ga",
  ...CHECKOUT_PREFILL_NAMES,
]);

/**
 * Whether the field `name`, without a multi-product prefix, applies to the whole cart, such as
 * `coupon`, `customer_email` or a session variable. Foxy applies it to the cart only when it isn't
 * numbered for a product.
 */
export function isCartField(name: string): boolean {
  return (
    CART_FIELD_NAMES.has(name) ||
    name.toLowerCase().startsWith(SESSION_VARIABLE_PREFIX)
  );
}

/** A multi-product prefix at the start of a field name, such as `2:`. */
export const PRODUCT_PREFIX = /^\d{1,3}:/;

/** The multi-product prefix of the product at `index` in `childProducts`: `2:` for the first. */
export function childPrefix(index: number): string {
  return `${index + 2}:`;
}

/** Foxy's built-in product and cart parameters that no prop sets. */
const PARAMETERS_WITHOUT_PROPS = [
  "parent_code",
  "id",
  "sub_token",
  "sub_cancel",
  "sub_modify",
  "sub_restart",
  "fcsid",
  "output",
  "callback",
  "_",
  "locale",
  "fc_auth_token",
];

/**
 * Each of Foxy's built-in product and cart parameters, which a custom option can't be named, and
 * how to set it with props instead, if a prop sets it.
 */
const BUILT_IN_PARAMETERS = new Map<string, string | undefined>([
  ...Object.entries(PRODUCT_PARAMETERS).map(
    ([prop, parameter]) => [parameter, prop] as const,
  ),
  ...GA_ITEM_KEYS.map((key) => [`_ga_${key}`, `ga={{ ${key}: … }}`] as const),
  ...Object.entries(CART_PARAMETERS).map(
    ([prop, parameter]) => [parameter, prop] as const,
  ),
  ...UTM_KEYS.map((key) => [key, `utm={{ ${key}: … }}`] as const),
  ...PARAMETERS_WITHOUT_PROPS.map((name) => [name, undefined] as const),
]);

/** Whether `name` is one of Foxy's built-in product or cart parameters, rather than a custom option. */
export function isBuiltInParameter(name: string): boolean {
  return BUILT_IN_PARAMETERS.has(name);
}

/** The prop that sets the built-in parameter `name`, if one does. */
export function builtInProp(name: string): string | undefined {
  return BUILT_IN_PARAMETERS.get(name);
}

/** The prefix Foxy gives session variables. */
const SESSION_VARIABLE_PREFIX = "h:";

/** Foxy's limits on one product's custom options. */
const CUSTOM_OPTION_LIMITS = { count: 100, nameLength: 100, valueLength: 1024 };

/**
 * Turns a product's custom options into parameters, in the order given. Throws a build error for a
 * built-in parameter's or a session variable's name, or for going over Foxy's limits.
 */
function customOptionParams(
  product: ProductProps,
  context: ProductContext,
): Param[] {
  const { count, nameLength, valueLength } = CUSTOM_OPTION_LIMITS;
  const params: Param[] = [];
  // Checked at runtime: props in `.astro` files are only type-checked by `astro check`.
  for (const [key, value] of Object.entries(product.customOptions ?? {})) {
    if (BUILT_IN_PARAMETERS.has(key)) {
      const prop = BUILT_IN_PARAMETERS.get(key);
      throw productError(
        product,
        context,
        `has a custom option named "${key}", which is a built-in Foxy parameter.`,
        prop
          ? `Use \`${prop}\` instead, or rename the custom option.`
          : "Rename the custom option.",
      );
    }
    if (key.startsWith(SESSION_VARIABLE_PREFIX)) {
      const name = key.slice(SESSION_VARIABLE_PREFIX.length);
      throw productError(
        product,
        context,
        `has a custom option named "${key}", which is a session variable.`,
        `Use \`sessionVariables={{ ${name}: … }}\` instead, or rename the custom option.`,
      );
    }
    if (key.length > nameLength) {
      throw productError(
        product,
        context,
        `has a custom option named "${key}", a name over ${nameLength} characters (${key.length}).`,
        `Foxy accepts custom option names of up to ${nameLength} characters.`,
      );
    }
    if (value === undefined || value === null) continue;
    const text = String(value);
    if (text.length > valueLength) {
      throw productError(
        product,
        context,
        `has a custom option named "${key}", a value over ${valueLength} characters (${text.length}).`,
        `Foxy accepts custom option values of up to ${valueLength} characters.`,
      );
    }
    params.push([key, text]);
  }
  if (params.length > count) {
    throw productError(
      product,
      context,
      `has ${params.length} custom options, over Foxy's limit of ${count}.`,
      `Foxy accepts up to ${count} custom options on one product.`,
    );
  }
  return params;
}

/** An object prop whose keys are a fixed set of names, each sent as one parameter. */
interface KeyedProp {
  /** The prop's name, for error messages. */
  prop: string;
  value: Readonly<Record<string, unknown>>;
  /** The allowed keys, in the order they are output. */
  keys: readonly string[];
  /** The Foxy parameter a key is sent as. */
  parameter: (key: string) => string;
  /** The longest value Foxy accepts, if it has a limit. */
  maxLength?: number;
  /** The start of the hint for an unknown key, followed by the allowed keys. */
  keysHint: string;
}

function keyedParams(
  product: ProductProps,
  context: ProductContext,
  { prop, value: object, keys, parameter, maxLength, keysHint }: KeyedProp,
): Param[] {
  // Checked at runtime: props in `.astro` files are only type-checked by `astro check`.
  for (const [key, value] of Object.entries(object)) {
    if (!keys.includes(key)) {
      throw productError(
        product,
        context,
        `has an unknown \`${prop}\` key "${key}".`,
        `${keysHint}: ${keys.join(", ")}.`,
      );
    }
    const length = value == null ? 0 : String(value).length;
    if (maxLength !== undefined && length > maxLength) {
      throw productError(
        product,
        context,
        `has a \`${prop}.${key}\` over ${maxLength} characters (${length}).`,
        `Foxy accepts values of up to ${maxLength} characters here.`,
      );
    }
  }
  const params: Param[] = [];
  for (const key of keys) {
    const value = object[key];
    if (value === undefined || value === null) continue;
    params.push([parameter(key), String(value)]);
  }
  return params;
}

/**
 * Turns the cart's props into the parameters Foxy expects, in a fixed order. Props left out (or
 * `undefined`, `null` or `empty={false}`) produce no parameter. Throws a build error for a `cart` value
 * that would not add the product, or a session variable named with its `h:` prefix. `product` is only
 * used to name it in errors.
 */
export function cartParams(
  cart: CartProps,
  product: ProductProps,
  context: ProductContext,
): Param[] {
  // Checked at runtime: props in `.astro` files are only type-checked by `astro check`.
  if (
    cart.cart != null &&
    !(ADDING_CART_VALUES as readonly string[]).includes(cart.cart)
  ) {
    throw productError(
      product,
      context,
      `has \`cart="${cart.cart}"\`, which adds nothing. Use "add", "checkout" or "checkout_paypal_express".`,
      "To show the cart without adding a product, link to the hosted cart with `?cart=view`.",
    );
  }
  const params: Param[] = [];
  for (const [prop, parameter] of Object.entries(CART_PARAMETERS)) {
    const value = cart[prop as keyof CartProps];
    if (value === undefined || value === null || value === false) continue;
    params.push([
      parameter,
      Array.isArray(value) ? value.join(",") : String(value),
    ]);
  }
  if (cart.utm != null) {
    params.push(
      ...keyedParams(product, context, {
        prop: "utm",
        value: cart.utm,
        keys: UTM_KEYS,
        parameter: (key) => key,
        keysHint: "Use the full UTM tag names",
      }),
    );
  }
  if (cart.sessionVariables != null) {
    for (const [key, value] of Object.entries(cart.sessionVariables)) {
      if (key.startsWith(SESSION_VARIABLE_PREFIX)) {
        const name = key.slice(SESSION_VARIABLE_PREFIX.length);
        throw productError(
          product,
          context,
          `has a session variable named "${key}", which already has the h: prefix.`,
          `Use \`sessionVariables={{ ${name}: … }}\`: the prefix is added for you.`,
        );
      }
      if (value === undefined || value === null) continue;
      params.push([`${SESSION_VARIABLE_PREFIX}${key}`, String(value)]);
    }
  }
  return params;
}

export function isBlank(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim() === "")
  );
}

const MISSING_HINTS = {
  name: 'Give the product a name, such as name="Mug".',
  price: 'Give the product a price, such as price={10} or price="10CAD".',
  code: 'Product verification signs each product with its code. Give the product a code, such as code="MUG-1".',
};

function missingError(
  product: ProductProps,
  prop: keyof typeof MISSING_HINTS,
  context: ProductContext,
): AstroError {
  return productError(
    product,
    context,
    `has no \`${prop}\`.`,
    MISSING_HINTS[prop],
  );
}

/**
 * How to set the given parameter with props, for error messages: the prop's name, or the object
 * prop and key that set it, such as `ga={{ item_brand: … }}`. Assumes a prop sets it: a name that
 * isn't a built-in parameter or a session variable is taken for a custom option.
 */
export function propFor(parameter: string): string {
  const builtIn = BUILT_IN_PARAMETERS.get(parameter);
  if (builtIn) return builtIn;
  if (parameter.startsWith(SESSION_VARIABLE_PREFIX)) {
    const name = parameter.slice(SESSION_VARIABLE_PREFIX.length);
    return `sessionVariables={{ ${objectKey(name)}: … }}`;
  }
  return `customOptions={{ ${objectKey(parameter)}: … }}`;
}

/** An object key as written in JavaScript: bare if it can be, quoted otherwise. */
function objectKey(key: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
}

/** A build error about one product, naming the component, the page and the product. */
export function productError(
  product: ProductProps,
  { component, page, childIndex }: ProductContext,
  problem: string,
  hint: string,
): AstroError {
  return new AstroError(
    `@foxy.io/astro: ${component} on page ${page}: ${describeProduct(product, childIndex)} ${problem}`,
    hint,
  );
}

/**
 * Names a product in build errors by its name or code, whichever it has, or else by its index in
 * `childProducts`.
 */
function describeProduct(product: ProductProps, childIndex?: number): string {
  if (!isBlank(product.name)) return `product "${product.name}"`;
  if (!isBlank(product.code)) return `product with code "${product.code}"`;
  if (childIndex !== undefined) {
    return `the product at childProducts[${childIndex}], with no name or code,`;
  }
  return "a product with no name or code";
}

/** Leaves out parameters whose value is empty, which Foxy drops. Session variables are kept. */
export function omitEmptyParams(params: readonly Param[]): Param[] {
  return params.filter(
    ([name, value]) => value !== "" || name.startsWith(SESSION_VARIABLE_PREFIX),
  );
}

/**
 * Builds a hosted cart URL that adds the given parameters. A signed parameter's signature follows
 * its name after `||`.
 */
export function cartUrl(hostedCartUrl: string, params: Param[]): string {
  const query = params
    .map(
      ([name, value, signature]) =>
        `${encodeURIComponent(name)}${signature ? `||${signature}` : ""}=${encodeURIComponent(value)}`,
    )
    .join("&");
  return `${hostedCartUrl}?${query}`;
}
