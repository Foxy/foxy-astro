// Stands in for `virtual:@foxy.io/astro/members` in the "unit" test project (see
// vitest.unit.config.ts). It is what the integration would produce for
// `foxy({ store, members: { signInUrl: "/shop/sign-in", rules: [{ paths: ["/members/*"] }] } })`
// on a site with `base: "/shop"`.
export default {
  signInUrl: "/shop/sign-in",
  rules: [{ paths: ["/members/*"] }],
  base: "/shop",
};
export const quietPrerender = false;
