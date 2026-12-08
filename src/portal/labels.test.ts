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

describe("defaultLabels", () => {
  it("has no label that nothing uses", () => {
    const text = sources(src)
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
    const unused = Object.keys(defaultLabels).filter(
      (key) =>
        !builtAtRuntime.includes(key) && !new RegExp(`\\b${key}\\b`).test(text),
    );
    expect(unused).toEqual([]);
  });
});
