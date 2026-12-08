import { foxyMembers } from "@foxy.io/astro/server";

// A site's own `src/middleware.ts` equivalent, for the fixture build that checks the
// middleware's runtime warning is kept when the site registers it itself.
export const onRequest = foxyMembers({
  signInUrl: "/sign-in",
  rules: [{ paths: ["/members/*"] }],
});
