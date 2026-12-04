import { defineConfig } from "vitest/config";

// Plain Vitest config: tests build fixture sites with Astro's own build API, so they must not
// run through Astro's Vite plugins (which remap the `astro` import).
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    passWithNoTests: true,
    // Each fixture build runs a full Astro build.
    testTimeout: 60_000,
    env: { ASTRO_TELEMETRY_DISABLED: "1" },
  },
});
