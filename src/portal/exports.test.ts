import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../..");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));

describe("package exports", () => {
  it.each([
    ".",
    "./portal",
    "./portal/client",
    "./portal/styles.css",
    "./server",
  ])("%s points at a file that exists", (key) => {
    const target = pkg.exports[key];
    expect(typeof target).toBe("string");
    expect(existsSync(resolve(root, target))).toBe(true);
  });
});
