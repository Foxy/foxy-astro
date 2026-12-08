import type { AstroIntegrationLogger } from "astro";
import { cacheSecondsFrom } from "./customer-api";
import type { MembersOptions } from "./members";
import { findRules, requestPaths, resolveRules } from "./members-rules";

/**
 * The `members` option of the integration: the options of `foxyMembers`, except
 * `base`, which is Astro's configured `base`, and `fetch`, which a function in
 * the config cannot pass to the middleware.
 */
export type FoxyMembersOptions = Omit<MembersOptions, "base" | "fetch">;

export const MEMBERS_VIRTUAL_ID = "virtual:@foxy.io/astro/members";
const RESOLVED_ID = `\0${MEMBERS_VIRTUAL_ID}`;

/** What the integration needs from the `members` option, once it is valid. */
export interface MembersSetup {
  /** The module that exports the middleware as `onRequest`. */
  entrypoint: URL;
  /** Provides the options to that module as a virtual module. */
  vitePlugin: {
    name: string;
    resolveId: (id: string) => string | undefined;
    load: (id: string) => string | undefined;
  };
  /** Logs one warning for the prerendered pages a rule covers. */
  warnAboutPrerenderedPages: (
    pages: ReadonlyArray<{ pathname: string }>,
    logger: Pick<AstroIntegrationLogger, "warn">,
  ) => void;
}

/**
 * Validates the `members` option with the checks `foxyMembers` runs and
 * prepares the middleware set-up. Throws the same error `foxyMembers` would,
 * so a bad option fails `astro dev` and `astro build` at start-up. Returns
 * nothing when the option is not set. `base` is Astro's configured base;
 * `command` is Astro's (`"build"` for `astro build`).
 */
export function setUpMembers(
  members: unknown,
  base: string,
  command: string = "dev",
): MembersSetup | undefined {
  if (members === undefined) return undefined;
  // Not an object: resolveRules gives the error foxyMembers gives.
  if (typeof members !== "object" || members === null) {
    resolveRules(members as never);
  }
  rejectOptionsFromElsewhere(members as object);
  const options = members as FoxyMembersOptions;
  // Throws on a bad option, in the order foxyMembers checks them. The
  // middleware checks the same options again when it starts, and cannot fail
  // after this.
  const rules = resolveRules({ ...options, base });
  cacheSecondsFrom(options.cacheSeconds);
  // Prerendering only happens in `astro build`, and the build hook below
  // reports each covered page there, so the middleware stays quiet about them.
  const source =
    `export default ${JSON.stringify({ ...options, base })};
` + `export const quietPrerender = ${command === "build"};`;

  return {
    entrypoint: new URL("./middleware-entry.ts", import.meta.url),
    vitePlugin: {
      name: "@foxy.io/astro:members",
      resolveId: (id) => (id === MEMBERS_VIRTUAL_ID ? RESOLVED_ID : undefined),
      load: (id) => (id === RESOLVED_ID ? source : undefined),
    },
    warnAboutPrerenderedPages(pages, logger) {
      // The site's origin is not known at build time. A sign-in or denied URL
      // written as an absolute URL is on the site when the request has that
      // origin, so a page also has to be covered as served from each such origin.
      const origins = new Set(["https://site.invalid"]);
      for (const target of [options.signInUrl, options.deniedUrl]) {
        if (typeof target === "string" && /^https?:\/\//i.test(target)) {
          origins.add(new URL(target).origin);
        }
      }
      const covered: string[] = [];
      for (const { pathname } of pages) {
        // The same check the middleware makes for a request to the page.
        const isCovered = [...origins].every((origin) => {
          const url = new URL(`/${pathname}`, origin);
          try {
            const paths = requestPaths(url, url, rules.base);
            return findRules(rules, paths, url).length > 0;
          } catch {
            return false; // The middleware answers such a path with 400.
          }
        });
        // Listed as served, with the site's base.
        if (isCovered) {
          covered.push(
            (rules.base[0] ?? "") +
              new URL(`/${pathname}`, "https://site.invalid").pathname,
          );
        }
      }
      if (covered.length === 0) return;
      logger.warn(
        `Foxy members: ${covered.length === 1 ? "this page matches" : "these pages match"} a members rule but ${covered.length === 1 ? "is" : "are"} prerendered. A prerendered page cannot check the visitor, so it redirects everyone to sign-in:\n` +
          covered.map((path) => `  ${path}`).join("\n") +
          `\nAdd "export const prerender = false" to ${covered.length === 1 ? "the page" : "each page"}, or set output: "server" in your Astro config.`,
      );
    },
  };
}

/** A members option the integration cannot honour, from an untyped config. */
function rejectOptionsFromElsewhere(members: object): void {
  if ("base" in members) {
    throw new TypeError(
      `Foxy members: the integration's "members" option has no "base": it uses Astro's "base" setting.`,
    );
  }
  if ("fetch" in members) {
    throw new TypeError(
      `Foxy members: the integration's "members" option has no "fetch", because a function cannot pass from the config to the middleware. Register foxyMembers in src/middleware.ts to use it.`,
    );
  }
}
