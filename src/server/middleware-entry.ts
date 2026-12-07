import options, { quietPrerender } from "virtual:@foxy.io/astro/members";
import { createMembersMiddleware } from "./members";

/**
 * The middleware the integration registers when its `members` option is set.
 * Not part of the package's public API: sites that need `fetch`, or their own
 * middleware around it, register `foxyMembers` themselves.
 *
 * In `astro build` the integration's build hook reports every covered
 * prerendered page in one warning, so the middleware does not also log one
 * line per page (`quietPrerender`). In `astro dev` it still does.
 */
export const onRequest = createMembersMiddleware(options, { quietPrerender });
