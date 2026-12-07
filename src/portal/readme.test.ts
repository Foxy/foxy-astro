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

/** Names an entry file exports with `export { a, b as c }` or `export function a`. */
function exportedNames(source: string): string[] {
  const names: string[] = [];
  for (const [, list] of source.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/g)) {
    for (const item of list.split(",")) {
      const name = item
        .trim()
        .replace(/^type\s+/, "")
        .split(/\s+as\s+/)
        .pop();
      if (name) names.push(name);
    }
  }
  for (const [, name] of source.matchAll(
    /export\s+(?:async\s+)?(?:function|const|class|interface|type)\s+(\w+)/g,
  )) {
    names.push(name);
  }
  return names;
}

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
      const exported = exportedNames(entry);
      for (const name of names) {
        expect(exported, `${name} from ${specifier}`).toContain(name);
      }
    }
  });
});

describe("README setup", () => {
  it("sets the store on the integration", () => {
    expect(readme).toContain(
      'integrations: [foxy({ store: "mystore.foxycart.com" })]',
    );
  });

  it("points the portal setup to the integration", () => {
    const section = readme.slice(
      readme.indexOf("### Install and set up"),
      readme.indexOf("### Entry points"),
    );
    expect(section).toContain("integration's `store` option");
    expect(section).not.toContain("npm install");
  });

  it("no longer sets the store by prop, option or environment variable", () => {
    expect(readme).not.toContain("PUBLIC_FOXY_STORE_DOMAIN");
    expect(readme).not.toMatch(/store=/);
    expect(readme).not.toMatch(/store: (?!"mystore)/);
    expect(readme).not.toContain("members.store");
  });

  it("sets up the members middleware from the integration's members option", () => {
    expect(readme).toMatch(
      /foxy\(\{\s+store: "mystore\.foxycart\.com",\s+members: \{/,
    );
    expect(readme).toContain("FoxyMembersOptions");
    expect(readme).toContain("runs twice");
    expect(readme).not.toContain("Integration follow-up");
  });
});
