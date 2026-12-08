import { builtinEnvironments, type Environment } from "vitest/runtime";

/**
 * happy-dom globals with server-side module transforms. A test file that
 * opts in with `// @vitest-environment happy-dom-ssr` can render an
 * `.astro` component with Astro's container API and then test the custom
 * element on that exact markup.
 */
const environment: Environment = {
  ...builtinEnvironments["happy-dom"],
  name: "happy-dom-ssr",
  viteEnvironment: "ssr",
};

export default environment;
