import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../..");
const readme = readFileSync(resolve(root, "README.md"), "utf8");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as {
  exports: Record<string, string>;
};

/** `[specifier, named imports]` for each import statement in the README. */
const imports = [
  ...readme.matchAll(
    /import\s+(?:\{([^}]*)\}\s+from\s+)?"(@foxy\.io\/astro[^"]*)"/g,
  ),
].map(
  ([, names, specifier]) =>
    [
      specifier,
      (names ?? "")
        .split(",")
        .map((n) => n.trim().replace(/^type\s+/, ""))
        .filter(Boolean),
    ] as const,
);

const exportKey = (specifier: string) =>
  specifier === "@foxy.io/astro"
    ? "."
    : "./" + specifier.slice("@foxy.io/astro/".length);

describe("README examples", () => {
  it("has import examples", () => {
    expect(imports.length).toBeGreaterThan(8);
  });

  it("only import specifiers that package.json exports", () => {
    for (const [specifier] of imports) {
      expect(pkg.exports, specifier).toHaveProperty([exportKey(specifier)]);
    }
  });

  it("only import names that the entry point exports", () => {
    for (const [specifier, names] of imports) {
      if (specifier.endsWith(".css")) continue;
      const entry = readFileSync(
        resolve(root, pkg.exports[exportKey(specifier)]),
        "utf8",
      );
      for (const name of names) {
        expect(entry, `${name} from ${specifier}`).toMatch(
          new RegExp(`\\b${name}\\b`),
        );
      }
    }
  });
});
