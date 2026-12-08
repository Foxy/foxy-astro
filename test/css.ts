import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface Block {
  selector: string;
  body: string;
}

/** The portal stylesheet's text, as shipped. */
export const css = readFileSync(
  resolve(import.meta.dirname, "../src/portal/styles.css"),
  "utf8",
);

/** The stylesheet without comments. */
export const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");

/** Style rules and `@property` blocks, with `@media` blocks flattened. */
export function parse(source: string): {
  rules: Block[];
  properties: Block[];
} {
  const rules: Block[] = [];
  const properties: Block[] = [];
  const stack: string[] = [];
  let start = 0;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === "{") {
      stack.push(source.slice(start, i).trim());
      start = i + 1;
    } else if (ch === "}") {
      const selector = stack.pop() ?? "";
      const body = source.slice(start, i).trim();
      if (!selector.startsWith("@media")) {
        (selector.startsWith("@property") ? properties : rules).push({
          selector,
          body,
        });
      }
      start = i + 1;
    } else if (ch === ";" && stack.length === 0) {
      start = i + 1;
    }
  }
  return { rules, properties };
}

/** The `[name, value]` pairs of a declaration block. */
export function declarations(body: string): [string, string][] {
  return body
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean)
    .map((d) => [
      d.slice(0, d.indexOf(":")).trim(),
      d.slice(d.indexOf(":") + 1).trim(),
    ]);
}
