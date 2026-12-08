/// <reference types="vitest/config" />
import { fileURLToPath } from "node:url";
import { getViteConfig } from "astro/config";

// The "unit" test project (see vitest.config.ts): tests next to the code in src/. They render
// `.astro` components, so they run through Astro's Vite plugins.
export default getViteConfig({
  resolve: {
    alias: {
      // The integration provides this module in a real site. Unit tests have no integration, so
      // they read a fixed config for `shop.example.com` from a fixture.
      "virtual:@foxy.io/astro/config": fileURLToPath(
        new URL("./test/virtual-config.ts", import.meta.url),
      ),
      // The integration provides this one when its `members` option is set.
      "virtual:@foxy.io/astro/members": fileURLToPath(
        new URL("./test/virtual-members.ts", import.meta.url),
      ),
      // `// @vitest-environment happy-dom-ssr` loads this file.
      "vitest-environment-happy-dom-ssr": fileURLToPath(
        new URL("./test/happy-dom-ssr.ts", import.meta.url),
      ),
    },
  },
  test: {
    name: "unit",
    include: ["src/**/*.test.ts"],
    // A zone that is neither UTC nor the developer's, so date tests can tell
    // local time from UTC and give the same result on every machine.
    env: { TZ: "America/Los_Angeles" },
  },
});
