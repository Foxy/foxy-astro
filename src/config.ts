import { AstroError } from "astro/errors";

/** The environment variable that holds the store's secret for product verification. */
export const SECRET_VARIABLE = "FOXY_STORE_SECRET";

/**
 * Configuration the integration exposes to components through the config virtual module. Never
 * the secret: a client script that imports the module would put it in public JavaScript.
 */
export interface FoxyConfig {
  /** The Foxy store domain, e.g. `mystore.foxycart.com` or `cart.example.com`. */
  storeDomain: string;
  /** URL of Foxy's loader script for the store. */
  loaderUrl: string;
  /** URL of the store's hosted cart, which add-to-cart forms and links target. */
  hostedCartUrl: string;
  /** Whether add-to-cart forms and links are signed for product verification. */
  productVerification: boolean;
}

const FOXY_SUFFIX = ".foxycart.com";
// One dot-separated part of a domain: letters, digits and inner hyphens.
const LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;

const HINT =
  'Give the bare store domain, such as "mystore.foxycart.com" or "cart.example.com".';

/** Validates the integration's options and works out what components need. Throws on a bad value. */
export function resolveConfig({
  store,
  productVerification = true,
}: {
  store?: unknown;
  productVerification?: unknown;
}): FoxyConfig {
  // Checked at runtime too: `astro.config.mjs` is often not type-checked.
  if (store === undefined) throw storeError("The `store` option is missing.");
  if (typeof store !== "string") {
    throw storeError(
      `The \`store\` option must be a string, not ${typeof store}.`,
    );
  }
  const problem = findProblem(store);
  if (problem) throw storeError(`The \`store\` option "${store}" ${problem}.`);
  if (typeof productVerification !== "boolean") {
    throw new AstroError(
      `@foxy.io/astro: The \`productVerification\` option must be \`true\` or \`false\`, not ${JSON.stringify(productVerification) ?? typeof productVerification}.`,
      "Leave it out or use productVerification: true to sign forms and links, or use productVerification: false to turn signing off.",
    );
  }
  const domain = store.toLowerCase();
  const loaderPath = domain.endsWith(FOXY_SUFFIX)
    ? domain.slice(0, -FOXY_SUFFIX.length)
    : domain;
  return {
    storeDomain: domain,
    loaderUrl: `https://cdn.foxycart.com/${loaderPath}/loader.js`,
    hostedCartUrl: `https://${domain}/cart`,
    productVerification,
  };
}

function storeError(message: string): AstroError {
  return new AstroError(`@foxy.io/astro: ${message}`, HINT);
}

function findProblem(store: string): string | undefined {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(store)) return "includes a protocol";
  if (/^[^/]+\/$/.test(store)) return "ends with a slash";
  if (store.includes("/")) return "includes a path";
  if (/:\d*$/.test(store)) return "includes a port";
  const invalid = [...new Set(store.match(/[^a-z0-9.-]/gi))];
  if (invalid.length > 0) {
    return `contains characters a domain can't have: ${invalid.map((c) => `"${c}"`).join(", ")}`;
  }
  const labels = store.split(".");
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) {
    return "is not a full domain name";
  }
  return undefined;
}
