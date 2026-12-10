import { resolveConfig } from "../src/config.ts";

// Stands in for `virtual:@foxy.io/astro/config` in the "unit" test project (see
// vitest.unit.config.ts), where no Astro integration is registered. It is what the integration
// would produce for `foxy({ store: "shop.example.com" })`.
export default resolveConfig({ store: "shop.example.com" });
