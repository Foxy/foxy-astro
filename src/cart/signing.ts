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

/**
 * Signs a product's parameters for a link, with the product's code and the store's secret. Each
 * parameter gets a signature over the code, its name and its value, except those Foxy leaves out
 * of verification, which are returned as they are. Spaces in a signed name become underscores, as
 * Foxy reads them.
 */
export async function signLinkParams(
  params: readonly Param[],
  code: string,
  secret: string,
): Promise<Param[]> {
  const key = await hmacKey(secret);
  const signed: Param[] = [];
  for (const [name, value] of params) {
    if (isExcluded(name)) {
      signed.push([name, value]);
      continue;
    }
    const fieldName = name.replaceAll(" ", "_");
    signed.push([
      fieldName,
      value,
      await hmac(key, `${code}${fieldName}${value}`),
    ]);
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
