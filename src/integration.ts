import type { AstroIntegration } from "astro";
import { resolveConfig } from "./config.ts";
import { loaderBootstrap } from "./loader.ts";

export interface FoxyOptions {
  /**
   * Your Foxy store's `foxycart.com` domain or custom domain as a bare domain, with no protocol,
   * path, port or trailing slash. Either its `foxycart.com` domain (`mystore.foxycart.com`) or
   * a custom domain (`cart.example.com`).
   */
  store: string;
}

const VIRTUAL_ID = "virtual:@foxy.io/astro/config";
const RESOLVED_ID = `\0${VIRTUAL_ID}`;

export default function foxy(options: FoxyOptions): AstroIntegration {
  return {
    name: "@foxy.io/astro",
    hooks: {
      "astro:config:setup": ({ updateConfig, injectScript }) => {
        // `options` can be missing in an untyped config, e.g. `foxy()` as written by `astro add`.
        const config = resolveConfig(options?.store);
        injectScript("head-inline", loaderBootstrap(config.loaderUrl));
        updateConfig({
          vite: {
            plugins: [
              {
                name: "@foxy.io/astro:config",
                resolveId: (id) =>
                  id === VIRTUAL_ID ? RESOLVED_ID : undefined,
                load: (id) =>
                  id === RESOLVED_ID
                    ? `export default ${JSON.stringify(config)};`
                    : undefined,
              },
            ],
          },
        });
      },
    },
  };
}
