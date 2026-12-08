// @vitest-environment happy-dom
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { exampleSlot } from "../../test/example-slot";

const root = resolve(import.meta.dirname, "../..");
const portalDoc = readFileSync(resolve(root, "docs/portal.md"), "utf8");

/** The portal guide text from the heading `from` up to the heading `to`. */
function between(from: string, to: string): string {
  const start = portalDoc.indexOf(from);
  const end = portalDoc.indexOf(to, start);
  expect(start, from).toBeGreaterThanOrEqual(0);
  expect(end, to).toBeGreaterThan(start);
  return portalDoc.slice(start, end);
}

const elementsDir = resolve(import.meta.dirname, "elements");
const codeThatReadsHooks = [
  ...readdirSync(elementsDir)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .map((name) => resolve(elementsDir, name)),
  resolve(import.meta.dirname, "headless.ts"),
]
  .map((file) => readFileSync(file, "utf8"))
  .join("\n");

describe("portal guide hook tables", () => {
  it("documents only hooks the code reads", () => {
    const tables = between("### CustomerProfile", "### PaymentMethod");
    const hooks: string[] = [];
    for (const line of tables.split("\n")) {
      if (!line.startsWith("| `")) continue;
      const cell = line.split("|")[1];
      for (const [, attribute, value] of cell.matchAll(
        /(data-foxy(?:-field|-form|-live)?)(?:="([^"]*)")?/g,
      )) {
        hooks.push(attribute);
        // `data-foxy="<input>-error"` stands for many names.
        if (value && !value.includes("<")) hooks.push(value);
      }
    }
    expect(hooks.length).toBeGreaterThan(40);
    // An error element is found by the input's hook plus "-error", so the code never spells it.
    const reads = (hook: string) =>
      new RegExp(`\\b${hook}\\b`).test(codeThatReadsHooks);
    const unread = hooks.filter((hook) =>
      hook.endsWith("-error")
        ? !reads(hook.slice(0, -"-error".length)) ||
          !codeThatReadsHooks.includes("-error")
        : !reads(hook),
    );
    expect(unread).toEqual([]);
  });

  it("no longer documents unstyled or the row slot for the headless components", () => {
    expect(portalDoc).not.toContain('slot="row"');
    expect(portalDoc).not.toContain("custom-row");
    const takes = portalDoc
      .split("\n")
      .find((line) => line.startsWith("- Every component takes"));
    expect(takes).toBeDefined();
    expect(takes).not.toContain("unstyled");
  });

  it("keeps the portal guide profile example's input attributes", () => {
    const template = document.createElement("template");
    template.innerHTML = exampleSlot("CustomerProfile");
    const attributes = (hook: string) => {
      const input = template.content.querySelector(
        `input[data-foxy="${hook}"]`,
      );
      expect(input, hook).not.toBeNull();
      return {
        type: input!.getAttribute("type"),
        autocomplete: input!.getAttribute("autocomplete"),
        maxlength: input!.getAttribute("maxlength"),
      };
    };
    expect({
      "first-name": attributes("first-name"),
      "last-name": attributes("last-name"),
      email: attributes("email"),
      "profile-password": attributes("profile-password"),
      "current-password": attributes("current-password"),
      "new-password": attributes("new-password"),
      "confirm-password": attributes("confirm-password"),
    }).toEqual({
      "first-name": {
        type: "text",
        autocomplete: "given-name",
        maxlength: "50",
      },
      "last-name": {
        type: "text",
        autocomplete: "family-name",
        maxlength: "50",
      },
      email: { type: "email", autocomplete: "email", maxlength: "100" },
      "profile-password": {
        type: "password",
        autocomplete: "current-password",
        maxlength: "50",
      },
      "current-password": {
        type: "password",
        autocomplete: "current-password",
        maxlength: "50",
      },
      "new-password": {
        type: "password",
        autocomplete: "new-password",
        maxlength: "50",
      },
      "confirm-password": {
        type: "password",
        autocomplete: "new-password",
        maxlength: "50",
      },
    });
  });
});

describe("portal guide overview", () => {
  it("has the Headless components section the build errors point to", () => {
    expect(portalDoc).toContain("\n## Headless components\n");
  });
});
