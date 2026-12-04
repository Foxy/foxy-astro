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
}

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
 * Each product prop except `ga` and the Foxy parameter it sets, in the order they are output. The
 * `ga` parameters follow them.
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
} as const satisfies Record<Exclude<keyof ProductProps, "ga">, string>;

const PRODUCT_PROPS = new Set<string>([
  ...Object.keys(PRODUCT_PARAMETERS),
  "ga",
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
}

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

/** Each cart prop and the Foxy parameter it sets, in the order they are output. */
export const CART_PARAMETERS = {
  cart: "cart",
  empty: "empty",
  coupon: "coupon",
  redirect: "redirect",
  templateSet: "template_set",
  _ke: "_ke",
} as const satisfies Record<Exclude<keyof CartProps, "utm">, string>;

const CART_PROPS = new Set<string>([...Object.keys(CART_PARAMETERS), "utm"]);

/** A parameter to send to the hosted cart: a Foxy parameter name and its value. */
export type Param = readonly [name: string, value: string];

/**
 * Splits a component's props into the product's props, the cart's props and the attributes for
 * its element.
 */
export function splitProps<T extends ProductProps & CartProps>(
  props: T,
): {
  product: ProductProps;
  cart: CartProps;
  attributes: Omit<T, keyof ProductProps | keyof CartProps>;
} {
  const product: Record<string, unknown> = {};
  const cart: Record<string, unknown> = {};
  const attributes: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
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
    attributes: attributes as Omit<T, keyof ProductProps | keyof CartProps>,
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
 * `undefined` or `null`) produce no parameter. Throws a build error when `name` or `price` is missing.
 */
export function productParams(
  product: ProductProps,
  context: ProductContext,
): Param[] {
  // Checked at runtime: props in `.astro` files are only type-checked by `astro check`.
  if (isBlank(product.name)) throw missingError(product, "name", context);
  if (isBlank(product.price)) throw missingError(product, "price", context);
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
 * that would not add the product. `product` is only used to name it in errors.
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
  return params;
}

function isBlank(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim() === "")
  );
}

const MISSING_HINTS = {
  name: 'Give the product a name, such as name="Mug".',
  price: 'Give the product a price, such as price={10} or price="10CAD".',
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

/** A build error about one product, naming the component, the page and the product. */
function productError(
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

/** Builds a hosted cart URL that adds the given parameters. */
export function cartUrl(hostedCartUrl: string, params: Param[]): string {
  const query = params
    .map(
      ([name, value]) =>
        `${encodeURIComponent(name)}=${encodeURIComponent(value)}`,
    )
    .join("&");
  return `${hostedCartUrl}?${query}`;
}
