import {
  CHECKOUT_PREFILL_NAMES,
  PRODUCT_PREFIX,
  type Param,
} from "./params.ts";

/**
 * Fields Foxy leaves out of product verification, by exact name: its cart options and checkout
 * prefill fields, `_ke`, and the `_ga` cookie linker. Never signed.
 */
const EXCLUDED_NAMES = new Set([
  // Cart options.
  "cart",
  "fcsid",
  "empty",
  "coupon",
  "output",
  "sub_token",
  "redirect",
  "callback",
  "_",
  "locale",
  "template_set",
  // Passed on to analytics: Google's cookie linker and Klaviyo.
  "_ga",
  "_ke",
  ...CHECKOUT_PREFILL_NAMES,
]);

/** Prefixes of fields Foxy leaves out of product verification: never signed. */
const EXCLUDED_PREFIXES = ["h:", "x:", "__", "utm_"];

/**
 * Whether Foxy leaves a field out of product verification, so that it must not be signed. Exact
 * names are matched with or without a multi-product prefix, and prefixes only at the start of the
 * name, as Foxy's SDK does: `2:coupon` is excluded, `2:utm_foo` is signed. A field that applies to
 * the whole cart, numbered for a product, fails the build before it's signed.
 */
function isExcluded(name: string): boolean {
  if (EXCLUDED_NAMES.has(name.replace(PRODUCT_PREFIX, ""))) return true;
  const lowercase = name.toLowerCase();
  return EXCLUDED_PREFIXES.some((prefix) => lowercase.startsWith(prefix));
}

/** Foxy's marker for a field value the customer enters. */
export const OPEN_MARKER = "--OPEN--";

/** A field's name as Foxy reads it, its signature, and the product it's signed for. */
export interface FieldSignature {
  /** The field's name with any spaces as underscores, as Foxy reads it. */
  name: string;
  /**
   * The multi-product prefix of the product the field is signed for, such as `2:`: empty for the
   * main product.
   */
  prefix: string;
  /** The field's name as Foxy reads it, without that prefix, such as `price`. */
  parameter: string;
  signature: string;
  /** Whether the field is signed as open, for the customer to fill in. */
  open: boolean;
}

/**
 * Signs the fields of a form's or link's products. Returns the field's signature, or `undefined`
 * for a field that Foxy leaves out of verification. A field with an empty value is signed as open,
 * with {@link OPEN_MARKER} as its value.
 */
export type FieldSigner = (
  name: string,
  value: string,
) => Promise<FieldSignature | undefined>;

/** A product to sign fields for. */
export interface SignedProduct {
  /** The product's multi-product prefix, such as `2:`: empty for the main product. */
  prefix: string;
  /** The product's code: with product verification on, the props' checks make sure it has one. */
  code: string | undefined;
  /** For a child product, the main product's code. */
  parentCode?: string | undefined;
}

/**
 * A signer for the fields of `products`, using the store's secret. A field numbered for one of the
 * products, such as `2:color`, is signed for that product; any other field for the main product,
 * whose prefix is empty. Foxy's format: an HMAC-SHA256 over the product's code, followed by its
 * parent's code for a child product, then the field's name without the product's prefix, then its
 * value.
 */
export async function fieldSigner(
  products: readonly SignedProduct[],
  secret: string,
): Promise<FieldSigner> {
  // Each product's code, followed by its parent's code for a child product, by prefix.
  const signedCodes = new Map<string, string>();
  for (const { prefix, code, parentCode = "" } of products) {
    if (code === undefined) {
      throw new Error(
        "@foxy.io/astro: every product needs a code to be signed.",
      );
    }
    signedCodes.set(prefix, `${code}${parentCode}`);
  }
  if (!signedCodes.has("")) {
    throw new Error("@foxy.io/astro: no main product to sign for.");
  }
  const key = await hmacKey(secret);
  return async (name, value) => {
    if (isExcluded(name)) return undefined;
    const numbered = PRODUCT_PREFIX.exec(name)?.[0] ?? "";
    const prefix = signedCodes.has(numbered) ? numbered : "";
    const parameter = name.slice(prefix.length).replaceAll(" ", "_");
    const open = value === "";
    return {
      name: `${prefix}${parameter}`,
      prefix,
      parameter,
      signature: await hmac(
        key,
        `${signedCodes.get(prefix)}${parameter}${open ? OPEN_MARKER : value}`,
      ),
      open,
    };
  };
}

/**
 * Signs parameters with `sign`. Signed parameters get their signature, followed by
 * `||open` if they're open, and their name as Foxy reads it; the others are returned as they are.
 */
export async function signParams(
  params: readonly Param[],
  sign: FieldSigner,
): Promise<Param[]> {
  const signed: Param[] = [];
  for (const [name, value] of params) {
    const field = await sign(name, value);
    signed.push(
      field
        ? [
            field.name,
            value,
            field.open ? `${field.signature}||open` : field.signature,
          ]
        : [name, value],
    );
  }
  return signed;
}

const encoder = new TextEncoder();

/** The store's secret as a Web Crypto key for HMAC-SHA256. */
function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

/** The message's HMAC-SHA256, in lowercase hex. */
async function hmac(key: CryptoKey, message: string): Promise<string> {
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
