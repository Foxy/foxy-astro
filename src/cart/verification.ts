import { getSecret } from "astro:env/server";
import { AstroError } from "astro/errors";
import { SECRET_VARIABLE } from "../config.ts";

/**
 * The store's secret for product verification, read at render time: during the build for
 * prerendered pages, and on each request for on-demand pages. Throws if it isn't set.
 */
export function storeSecret(): string {
  const secret = getSecret(SECRET_VARIABLE);
  if (secret === undefined || secret === "") {
    throw new AstroError(
      `@foxy.io/astro: Product verification is on, but the ${SECRET_VARIABLE} environment variable isn't set.`,
      `Set ${SECRET_VARIABLE} to your store's secret, for example in a .env file that you keep out of version control, or turn off the \`productVerification\` option.`,
    );
  }
  return secret;
}
