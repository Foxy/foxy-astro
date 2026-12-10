import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../..");
const readme = readFileSync(resolve(root, "README.md"), "utf8");
const portalDoc = readFileSync(resolve(root, "docs/portal.md"), "utf8");
const membersDoc = readFileSync(resolve(root, "docs/members.md"), "utf8");
const docsIndex = readFileSync(resolve(root, "docs/README.md"), "utf8");

/** Every Markdown file a reader of the package meets: the README and the docs. */
const markdownFiles = [
  "README.md",
  ...readdirSync(resolve(root, "docs"))
    .filter((name) => name.endsWith(".md"))
    .sort()
    .map((name) => `docs/${name}`),
].map((file) => ({
  file,
  text: readFileSync(resolve(root, file), "utf8"),
}));
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as {
  exports: Record<string, string>;
};

/** `[specifier, named imports]` for each import statement in the README and the docs. */
const imports = markdownFiles
  .flatMap(({ text }) => [
    ...text.matchAll(
      /import\s+(?:\{([^}]*)\}\s+from\s+)?"(@foxy\.io\/astro[^"]*)"/g,
    ),
  ])
  .map(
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

describe("README and docs examples", () => {
  it("have import examples", () => {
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

/** The anchor GitHub gives a heading: lowercase, spaces to `-`, punctuation dropped except `-`. */
function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/** The anchors of a Markdown file's headings, ignoring `#` lines inside code fences. */
function anchors(text: string): Set<string> {
  const found = new Set<string>();
  let fenced = false;
  for (const line of text.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    const heading = !fenced && /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) found.add(slug(heading[1]));
  }
  return found;
}

describe("README and docs links", () => {
  it("links only to headings that exist", () => {
    let checked = 0;
    for (const { file, text } of markdownFiles) {
      const prose = text.replace(/```[\s\S]*?```/g, "");
      for (const [, target, anchor] of prose.matchAll(
        /\]\((?!https?:)([^)#\s]*)#([^)\s]+)\)/g,
      )) {
        const path = target
          ? resolve(root, file, "..", target)
          : resolve(root, file);
        const text = readFileSync(path, "utf8");
        expect(anchors(text), `${file} -> ${target}#${anchor}`).toContain(
          anchor,
        );
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(5);
  });

  it("links only to files that exist", () => {
    for (const { file, text } of markdownFiles) {
      for (const [, target] of text.matchAll(
        /\]\((?!https?:|#|mailto:)([^)#\s]+)[^)\s]*\)/g,
      )) {
        expect(
          () => readFileSync(resolve(root, file, "..", target)),
          `${file} -> ${target}`,
        ).not.toThrow();
      }
    }
  });

  it("points the README to the portal and members docs", () => {
    expect(readme).toContain("(docs/portal.md)");
    expect(readme).toContain("(docs/members.md)");
    expect(docsIndex).toContain("(portal.md)");
    expect(docsIndex).toContain("(members.md)");
  });
});

describe("README and docs setup", () => {
  it("sets the store on the integration", () => {
    expect(readme).toContain(
      'integrations: [foxy({ store: "mystore.foxycart.com" })]',
    );
  });

  it("points the portal setup to the integration", () => {
    const section = portalDoc.slice(
      portalDoc.indexOf("## Install and set up"),
      portalDoc.indexOf("## Entry points"),
    );
    expect(section).toContain("integration's `store` option");
    expect(section).not.toContain("npm install");
  });

  it("no longer sets the store by prop, option or environment variable", () => {
    for (const { file, text } of markdownFiles) {
      expect(text, file).not.toContain("PUBLIC_FOXY_STORE_DOMAIN");
      expect(text, file).not.toMatch(/store=/);
      expect(text, file).not.toMatch(/store: (?!"mystore)/);
      expect(text, file).not.toContain("members.store");
    }
  });

  it("sets up the members middleware from the integration's members option", () => {
    const setup = /foxy\(\{\s+store: "mystore\.foxycart\.com",\s+members: \{/;
    expect(readme).toMatch(setup);
    expect(membersDoc).toMatch(setup);
    expect(membersDoc).toContain("FoxyMembersOptions");
    expect(membersDoc).toContain("runs twice");
    // The adapter a deployed site needs to run the middleware: the
    // official ones, how to add one, and the on-demand rendering it enables.
    for (const adapter of [
      "@astrojs/node",
      "@astrojs/cloudflare",
      "@astrojs/vercel",
    ]) {
      expect(membersDoc).toContain(adapter);
    }
    expect(membersDoc).toContain('output: "server"');
    expect(membersDoc).toContain("export const prerender = false");
    for (const { file, text } of markdownFiles) {
      expect(text, file).not.toContain("Integration follow-up");
    }
  });
});
