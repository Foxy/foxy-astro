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
    expect(
      JSON.parse(source.slice("export default ".length, source.indexOf(";\n"))),
    ).toEqual({
      signInUrl: "/sign-in",
      deniedUrl: "/upgrade",
      cacheSeconds: 5,
      rules: [{ paths: ["/members/*"] }],
      base: "/shop",
    });
  });

  it.each([
    ["build", true],
    ["dev", false],
  ])(
    "tells the middleware to stay quiet about prerendered pages only in %s: %s",
    (command, quiet) => {
      const setup = setUpMembers(MEMBERS, "/", command)!;
      const source = setup.vitePlugin.load("\0virtual:@foxy.io/astro/members")!;
      expect(source).toContain(`export const quietPrerender = ${quiet};`);
    },
  );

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

  it.each([
    ["negative", -1],
    ["not a number", "abc"],
    ["NaN", NaN],
    ["Infinity", Infinity],
  ])(
    "fails at config time with a cacheSeconds that is %s, as foxyMembers does",
    (_, cacheSeconds) => {
      const members = { ...MEMBERS, cacheSeconds } as never;
      const expected = messageOf(() => foxyMembers(members));
      expect(expected).toContain('"cacheSeconds"');
      expect(
        messageOf(() => runSetup({ store: "shop.example.com", members })),
      ).toBe(expected);
    },
  );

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

const logger = () => ({ warn: vi.fn() });

describe("the build warning for prerendered pages", () => {
  const options: FoxyMembersOptions = {
    signInUrl: "/sign-in",
    rules: [{ paths: ["/members", "/members/*"] }],
  };

  function warnings(
    pages: string[],
    members: FoxyMembersOptions = options,
    base = "/",
  ): string[] {
    const log = logger();
    setUpMembers(members, base)!.warnAboutPrerenderedPages(
      pages.map((pathname) => ({ pathname })),
      log,
    );
    return log.warn.mock.calls.map(([message]) => message as string);
  }

  it("names each covered page once, with the fix", () => {
    const [message, ...rest] = warnings([
      "",
      "about/",
      "members/",
      "members/gold/",
    ]);
    expect(rest).toEqual([]);
    expect(message).toContain("/members/");
    expect(message).toContain("/members/gold/");
    expect(message).not.toContain("/about");
    expect(message).toContain("export const prerender = false");
    expect(message).toContain('output: "server"');
  });

  it("stays quiet when no page is covered", () => {
    expect(warnings(["", "about/", "blog/post/"])).toEqual([]);
  });

  it("never counts the sign-in or denied page", () => {
    const members = {
      signInUrl: "/sign-in",
      deniedUrl: "/upgrade",
      rules: [{ paths: ["/*"] }],
    };
    const [message] = warnings(["sign-in/", "upgrade/", "about/"], members);
    expect(message).toContain("/about/");
    expect(message).not.toContain("/sign-in");
    expect(message).not.toContain("/upgrade");
  });

  it("handles the index page", () => {
    const members = { signInUrl: "/sign-in", rules: [{ paths: ["/"] }] };
    const [message] = warnings(["", "about/"], members);
    expect(message).toMatch(/^ {2}\/$/m);
    expect(message).not.toContain("/about");
  });

  it("writes a flat file page by its URL", () => {
    const [message] = warnings(["members.html", "members/index.html"]);
    expect(message).toContain("/members.html");
  });

  it("honours the site's base", () => {
    const members = {
      signInUrl: "/shop/sign-in",
      rules: [{ paths: ["/members/*"] }],
    };
    const [message] = warnings(["members/x/", "sign-in/"], members, "/shop");
    expect(message).toContain("  /shop/members/x/\n");
    expect(message).not.toContain("sign-in/");
  });

  it("lists the page as served, with the base, for the index too", () => {
    const members = { signInUrl: "/shop/sign-in", rules: [{ paths: ["/*"] }] };
    const [message] = warnings([""], members, "/shop");
    expect(message).toMatch(/^ {2}\/shop\/$/m);
  });

  it.each([
    ["sign-in", "https://shop.example.com/sign-in", undefined],
    ["denied", "/sign-in", "https://shop.example.com/upgrade"],
  ])(
    "never counts an absolute %s URL on the site",
    (_, signInUrl, deniedUrl) => {
      const members = { signInUrl, deniedUrl, rules: [{ paths: ["/*"] }] };
      const [message] = warnings(["sign-in/", "upgrade/", "about/"], members);
      expect(message).toContain("  /about/");
      expect(message).not.toContain("  /sign-in/");
      if (deniedUrl) expect(message).not.toContain("  /upgrade/");
    },
  );

  it("is not called for a site without the option", () => {
    expect(setUpMembers(undefined, "/")).toBeUndefined();
  });

  it("runs from the integration's build hook, only with the option", () => {
    const withMembers = runSetup({
      store: "shop.example.com",
      members: options,
    });
    const log = logger();
    (withMembers.integration.hooks["astro:build:done"] as unknown as Hook)({
      pages: [{ pathname: "members/" }],
      logger: log,
    });
    expect(log.warn).toHaveBeenCalledTimes(1);

    const without = runSetup({ store: "shop.example.com" });
    const quiet = logger();
    (
      without.integration.hooks["astro:build:done"] as unknown as
        Hook | undefined
    )?.({
      pages: [{ pathname: "members/" }],
      logger: quiet,
    });
    expect(quiet.warn).not.toHaveBeenCalled();
  });
});
