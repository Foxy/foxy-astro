import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import foxy from "../integration";
import { foxyMembers } from "./members";
import { setUpMembers, type FoxyMembersOptions } from "./integration-hooks";

const MEMBERS: FoxyMembersOptions = {
  signInUrl: "/sign-in",
  rules: [{ paths: ["/members/*"] }],
};

type Hook = (args: Record<string, unknown>) => unknown;

/** Runs the integration's `astro:config:setup` hook with stand-ins for Astro's helpers. */
function runSetup(
  options: Parameters<typeof foxy>[0],
  base = "/",
): {
  addMiddleware: ReturnType<typeof vi.fn>;
  plugins: Array<{
    name: string;
    resolveId: (id: string) => string | undefined;
    load: (id: string) => string | undefined;
  }>;
  integration: ReturnType<typeof foxy>;
} {
  const addMiddleware = vi.fn();
  let plugins: never[] = [];
  const integration = foxy(options);
  (integration.hooks["astro:config:setup"] as unknown as Hook)({
    config: { base },
    addMiddleware,
    injectScript: vi.fn(),
    updateConfig: (config: { vite: { plugins: never[] } }) => {
      plugins = config.vite.plugins;
    },
  });
  return { addMiddleware, plugins, integration };
}

/** The source of the virtual module `id` from the plugins the integration added. */
function virtualModule(
  plugins: ReturnType<typeof runSetup>["plugins"],
  id: string,
): string {
  for (const plugin of plugins) {
    const resolved = plugin.resolveId(id);
    const source = resolved === undefined ? undefined : plugin.load(resolved);
    if (source !== undefined) return source;
  }
  throw new Error(`No plugin provides ${id}`);
}

function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("Expected a throw");
}

describe("the members option", () => {
  it("registers the middleware before the site's own, from a module in the package", () => {
    const { addMiddleware } = runSetup({
      store: "shop.example.com",
      members: MEMBERS,
    });
    expect(addMiddleware).toHaveBeenCalledTimes(1);
    const [{ order, entrypoint }] = addMiddleware.mock.calls[0] as [
      { order: string; entrypoint: string | URL },
    ];
    expect(order).toBe("pre");
    const path =
      entrypoint instanceof URL ? fileURLToPath(entrypoint) : entrypoint;
    expect(existsSync(path)).toBe(true);
  });

  it("registers no middleware without it", () => {
    const { addMiddleware, plugins } = runSetup({ store: "shop.example.com" });
    expect(addMiddleware).not.toHaveBeenCalled();
    expect(() =>
      virtualModule(plugins, "virtual:@foxy.io/astro/members"),
    ).toThrow("No plugin provides");
  });

  it("gives the middleware its options and Astro's base through a virtual module", () => {
    const { plugins } = runSetup(
      {
        store: "shop.example.com",
        members: { ...MEMBERS, deniedUrl: "/upgrade", cacheSeconds: 5 },
      },
      "/shop",
    );
    const source = virtualModule(plugins, "virtual:@foxy.io/astro/members");
    expect(source.startsWith("export default ")).toBe(true);
    expect(JSON.parse(source.slice("export default ".length, -1))).toEqual({
      signInUrl: "/sign-in",
      deniedUrl: "/upgrade",
      cacheSeconds: 5,
      rules: [{ paths: ["/members/*"] }],
      base: "/shop",
    });
  });

  it("keeps the config module the same", () => {
    const { plugins } = runSetup({
      store: "shop.example.com",
      members: MEMBERS,
    });
    expect(virtualModule(plugins, "virtual:@foxy.io/astro/config")).toContain(
      '"storeDomain":"shop.example.com"',
    );
  });

  it.each([
    ["a sign-in URL that is not a path", { ...MEMBERS, signInUrl: "sign-in" }],
    ["no rules", { signInUrl: "/sign-in" }],
    ["a rule without paths", { ...MEMBERS, rules: [{ paths: [] }] }],
    [
      "a bad path pattern",
      { ...MEMBERS, rules: [{ paths: ["/members/*/x"] }] },
    ],
    [
      "a bad condition",
      { ...MEMBERS, rules: [{ paths: ["/a"], activeSubscription: "yes" }] },
    ],
    ["options that are not an object", "nope"],
  ])("fails at config time with %s, with foxyMembers' message", (_, bad) => {
    const expected = messageOf(() => foxyMembers(bad as never));
    expect(expected).toMatch(/^Foxy members: /);
    expect(
      messageOf(() =>
        runSetup({ store: "shop.example.com", members: bad as never }),
      ),
    ).toBe(expected);
  });

  it.each(["base", "fetch"])(
    "rejects `%s`, which the middleware reads from elsewhere",
    (name) => {
      const message = messageOf(() =>
        runSetup({
          store: "shop.example.com",
          members: { ...MEMBERS, [name]: name === "base" ? "/x" : () => {} },
        }),
      );
      expect(message).toContain(`"${name}"`);
      expect(message).toMatch(/^Foxy members: /);
    },
  );

  it("validates the URLs against the site's base", () => {
    expect(() =>
      setUpMembers({ ...MEMBERS, signInUrl: "/a%zz" }, "/shop"),
    ).toThrow(/signInUrl/);
  });
});
