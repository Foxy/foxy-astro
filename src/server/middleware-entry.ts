import options from "virtual:@foxy.io/astro/members";
import { foxyMembers } from "./members";

/**
 * The middleware the integration registers when its `members` option is set.
 * Not part of the package's public API: sites that need `fetch`, or their own
 * middleware around it, register `foxyMembers` themselves.
 */
export const onRequest = foxyMembers(options);
