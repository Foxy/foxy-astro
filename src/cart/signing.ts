import type { Param } from "./params.ts";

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
  // Checkout prefill: the names in Foxy's documentation and in its SDK's signer.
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
]);

/** Prefixes of fields Foxy leaves out of product verification: never signed. */
const EXCLUDED_PREFIXES = ["h:", "x:", "__", "utm_"];

/** A multi-product prefix, such as `2:`. */
const PRODUCT_PREFIX = /^\d{1,3}:/;

/**
 * Whether Foxy leaves a field out of product verification, so that it must not be signed. Exact
 * names are matched with or without a multi-product prefix, and prefixes only at the start of the
 * name, as Foxy's SDK does: `2:coupon` is excluded, `2:utm_foo` is signed.
 */
function isExcluded(name: string): boolean {
  if (EXCLUDED_NAMES.has(name.replace(PRODUCT_PREFIX, ""))) return true;
  const lowercase = name.toLowerCase();
  return EXCLUDED_PREFIXES.some((prefix) => lowercase.startsWith(prefix));
}

/** Foxy's marker for a field value the customer enters. */
export const OPEN_MARKER = "--OPEN--";

/** A field's name as Foxy reads it, and its signature. */
export interface FieldSignature {
  /** The field's name with any spaces as underscores, as Foxy reads it. */
  name: string;
  signature: string;
  /** Whether the field is signed as open, for the customer to fill in. */
  open: boolean;
}

/**
 * Signs a product's fields. Returns the field's signature over the product's code, the field's
 * name and its value, or `undefined` for a field that Foxy leaves out of verification. A field
 * with an empty value is signed as open, with {@link OPEN_MARKER} as its value.
 */
export type ProductSigner = (
  name: string,
  value: string,
) => Promise<FieldSignature | undefined>;

/** A signer for the fields of the product with `code`, using the store's secret. */
export async function productSigner(
  code: string,
  secret: string,
): Promise<ProductSigner> {
  const key = await hmacKey(secret);
  return async (name, value) => {
    if (isExcluded(name)) return undefined;
    const fieldName = name.replaceAll(" ", "_");
    const open = value === "";
    return {
      name: fieldName,
      signature: await hmac(
        key,
        `${code}${fieldName}${open ? OPEN_MARKER : value}`,
      ),
      open,
    };
  };
}

/**
 * Signs a product's parameters with `sign`. Signed parameters get their signature, followed by
 * `||open` if they're open, and their name as Foxy reads it; the others are returned as they are.
 */
export async function signParams(
  params: readonly Param[],
  sign: ProductSigner,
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
