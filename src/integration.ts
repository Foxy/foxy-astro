import type { AstroIntegration } from "astro";
import { resolveConfig } from "./config.ts";
import { loaderBootstrap } from "./loader.ts";
import {
  setUpMembers,
  type FoxyMembersOptions,
} from "./server/integration-hooks.ts";

export interface FoxyOptions {
  /**
   * Your Foxy store's `foxycart.com` domain or custom domain as a bare domain, with no protocol,
   * path, port or trailing slash. Either its `foxycart.com` domain (`mystore.foxycart.com`) or
   * a custom domain (`cart.example.com`).
   */
  store: string;
  /**
   * Protects pages on the server. Takes the options of `foxyMembers` from
   * `@foxy.io/astro/server`, except `base` (Astro's `base` setting is used) and
   * `fetch`, and registers that middleware for you. See the members middleware
   * guide (docs/members.md). Do not also register `foxyMembers` yourself: it would run twice.
   * At build time, it warns about prerendered pages that a rule covers.
   */
  members?: FoxyMembersOptions;
}

const VIRTUAL_ID = "virtual:@foxy.io/astro/config";
const RESOLVED_ID = `\0${VIRTUAL_ID}`;

export default function foxy(options: FoxyOptions): AstroIntegration {
  let members: ReturnType<typeof setUpMembers>;
  return {
    name: "@foxy.io/astro",
    hooks: {
      "astro:config:setup": ({
        config: astroConfig,
        command,
        updateConfig,
        injectScript,
        addMiddleware,
      }) => {
        // `options` can be missing in an untyped config, e.g. `foxy()` as written by `astro add`.
        const config = resolveConfig(options?.store);
        // Validated here so a bad option fails the start-up, not the first request.
        members = setUpMembers(options?.members, astroConfig.base, command);
        if (members) {
          addMiddleware({ order: "pre", entrypoint: members.entrypoint });
        }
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
              ...(members ? [members.vitePlugin] : []),
            ],
          },
        });
      },
      "astro:build:done": ({ pages, logger }) => {
        members?.warnAboutPrerenderedPages(pages, logger);
      },
    },
  };
}
