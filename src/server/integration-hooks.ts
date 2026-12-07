import type { MembersOptions } from "./members";
import { resolveRules } from "./members-rules";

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
}

/**
 * Validates the `members` option with the checks `foxyMembers` runs and
 * prepares the middleware set-up. Throws the same error `foxyMembers` would,
 * so a bad option fails `astro dev` and `astro build` at start-up. Returns
 * nothing when the option is not set. `base` is Astro's configured base.
 */
export function setUpMembers(
  members: unknown,
  base: string,
): MembersSetup | undefined {
  if (members === undefined) return undefined;
  // Not an object: resolveRules gives the error foxyMembers gives.
  if (typeof members !== "object" || members === null) {
    resolveRules(members as never);
  }
  rejectOptionsFromElsewhere(members as object);
  const options = members as FoxyMembersOptions;
  // Throws on a bad option. The middleware validates the same options again
  // when it starts, which cannot fail.
  resolveRules({ ...options, base });
  const source = `export default ${JSON.stringify({ ...options, base })};`;

  return {
    entrypoint: new URL("./middleware-entry.ts", import.meta.url),
    vitePlugin: {
      name: "@foxy.io/astro:members",
      resolveId: (id) => (id === MEMBERS_VIRTUAL_ID ? RESOLVED_ID : undefined),
      load: (id) => (id === RESOLVED_ID ? source : undefined),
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
