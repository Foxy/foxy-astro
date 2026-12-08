import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultLabels } from "./labels";

const src = resolve(import.meta.dirname, "..");

/** Every `.ts` and `.astro` file under `dir`, leaving out `labels.ts` and test files. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    const wanted =
      /\.(ts|astro)$/.test(entry.name) &&
      entry.name !== "labels.ts" &&
      !entry.name.endsWith(".test.ts");
    return wanted ? [path] : [];
  });
}

/** Keys the subscription list builds from a unit key plus an "s", so no source file spells them. */
const builtAtRuntime = [
  "frequencyDays",
  "frequencyWeeks",
  "frequencyMonths",
  "frequencyYears",
];

/**
 * Whether `text` reads `key` as a label: `labels.key`, `l.key`, `labels["key"]`, or the key as a
 * string literal that is not an argument or a compared value (`slot("key")`, `hook === "key"`),
 * such as one a rule function returns. A method, a hook name or a data field of the same name
 * does not count.
 */
function readsLabel(text: string, key: string): boolean {
  const access = new RegExp(String.raw`\b(?:labels|l)(?:\.|\[\s*["'])${key}\b`);
  const literal = new RegExp(
    String.raw`(?<!\(\s*|[!=]==\s*|data-foxy[a-z-]*=)["']${key}["']`,
  );
  return access.test(text) || literal.test(text);
}

describe("defaultLabels", () => {
  it("has no label that nothing uses", () => {
    const text = sources(src)
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
    const unused = Object.keys(defaultLabels).filter(
      (key) => !builtAtRuntime.includes(key) && !readsLabel(text, key),
    );
    expect(unused).toEqual([]);
  });
});
