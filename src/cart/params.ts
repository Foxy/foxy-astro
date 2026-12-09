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
  T extends ProductProps & CartProps,
  Owned extends string = never,
>(
  props: T,
  owned: readonly Owned[] = [],
): {
  product: ProductProps;
  cart: CartProps;
  attributes: Omit<T, keyof ProductProps | keyof CartProps | Owned>;
} {
  const product: Record<string, unknown> = {};
  const cart: Record<string, unknown> = {};
  const attributes: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    // Checked at runtime: props in `.astro` files are only type-checked by `astro check`.
    if ((owned as readonly string[]).includes(key)) continue;
    const target = PRODUCT_PROPS.has(key)
      ? product
      : CART_PROPS.has(key)
        ? cart
        : attributes;
    target[key] = value;
  }
  return {
    product: product as unknown as ProductProps,
    cart: cart as CartProps,
    attributes: attributes as Omit<
      T,
      keyof ProductProps | keyof CartProps | Owned
    >,
  };
}

/** Where a product is rendered, for build error messages. */
export interface ProductContext {
  /** The component rendering the product, such as `<AddToCartLink>`. */
  component: string;
  /** The page's path, such as `/shop/mug/`. */
  page: string;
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
  }: {
    /** Whether a form field sets the price, so that the `price` prop may be left out. */
    priceInSlot?: boolean;
    /** Whether a form field sets the code with a fixed value, so that the `code` prop may be left out. */
    codeInSlot?: boolean;
    /** Whether products are signed, which needs their code. */
    productVerification?: boolean;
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
    if (value === undefined || value === null) continue;
    params.push([parameter, String(value)]);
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
  { component, page }: ProductContext,
  problem: string,
  hint: string,
): AstroError {
  return new AstroError(
    `@foxy.io/astro: ${component} on page ${page}: ${describeProduct(product)} ${problem}`,
    hint,
  );
}

/** Names a product in build errors by its name or code, whichever it has. */
function describeProduct(product: ProductProps): string {
  if (!isBlank(product.name)) return `product "${product.name}"`;
  if (!isBlank(product.code)) return `product with code "${product.code}"`;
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
