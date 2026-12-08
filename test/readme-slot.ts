import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { HeadlessName } from "../src/portal/headless";

/**
 * The README example of `component`: the text between its opening tag and its closing tag, as a
 * slot string. The examples live in `test/fixtures/readme`, and a test keeps the README identical.
 */
export function readmeSlot(component: HeadlessName): string {
  const file = resolve(
    import.meta.dirname,
    "fixtures/readme",
    `${component}.astro`,
  );
  const source = readFileSync(file, "utf8");
  const start = source.indexOf(`<${component}`);
  const end = source.indexOf(">", start);
  const close = source.lastIndexOf(`</${component}>`);
  if (start < 0 || end < 0 || close < 0) {
    throw new Error(`No <${component}> in ${file}.`);
  }
  return source.slice(end + 1, close);
}
