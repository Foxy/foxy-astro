import { defineConfig } from "vitest/config";

// Two test projects, because they need different Vite setups:
// - "integration" (test/): builds fixture sites with Astro's own build API, so it must not run
//   through Astro's Vite plugins (which remap the `astro` import).
// - "unit" (src/, next to the code): renders components through Astro's Vite plugins; its config
//   is vitest.unit.config.ts.
export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: "integration",
          include: ["test/**/*.test.ts"],
          // Each fixture build runs a full Astro build.
          testTimeout: 60_000,
          env: { ASTRO_TELEMETRY_DISABLED: "1" },
        },
      },
      "./vitest.unit.config.ts",
    ],
  },
});
