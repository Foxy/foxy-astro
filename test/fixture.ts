import { build, type AstroIntegration } from "astro";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import foxy, { type FoxyOptions } from "@foxy.io/astro";

// Inside the package so fixture sites resolve `astro`, and Vite resolves `@foxy.io/astro` (self-reference),
// and inside node_modules so they stay out of git.
const FIXTURES_DIR = fileURLToPath(
  new URL("../node_modules/.cache/fixtures/", import.meta.url),
);

export interface Fixture {
  /** Options passed to the integration. */
  options: FoxyOptions;
  /** Source files by path relative to `src/pages/`, e.g. `{ "index.astro": "..." }`. */
  pages: Record<string, string>;
  /** Astro's `base`. Default: none. */
  base?: string;
  /** Integrations that run after the Foxy one, e.g. to observe a hook. */
  integrations?: AstroIntegration[];
  /** Astro's log level. Default: `"silent"`. */
  logLevel?: "debug" | "info" | "warn" | "error" | "silent";
  /** Environment variables, written to the site's `.env` file. */
  env?: Record<string, string>;
}

/** An error that failed the build; Astro errors carry a `hint` the CLI shows under the message. */
export type BuildError = Error & { hint?: string };

/** Generated files by path relative to the output directory, or the error that failed the build. */
export type FixtureResult =
  | { files: Record<string, string>; error?: undefined }
  | { files?: undefined; error: BuildError };

/** Builds a small static Astro site that uses the integration. */
export async function buildFixture({
  options,
  pages,
  base,
  integrations = [],
  logLevel = "silent",
  env = {},
}: Fixture): Promise<FixtureResult> {
  await mkdir(FIXTURES_DIR, { recursive: true });
  const root = await mkdtemp(join(FIXTURES_DIR, "site-"));
  try {
    for (const [path, content] of Object.entries(pages)) {
      const file = join(root, "src", "pages", path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content);
    }
    await writeFile(
      join(root, ".env"),
      Object.entries(env)
        .map(([name, value]) => `${name}=${value}\n`)
        .join(""),
    );
    // Astro copies the `.env` file into `process.env` during a build and leaves it there, so restore
    // `process.env` afterwards. A `FOXY_STORE_SECRET` set in the shell running the tests is left out.
    const savedEnv = { ...process.env };
    delete process.env.FOXY_STORE_SECRET;
    try {
      await build({
        root,
        configFile: false,
        output: "static",
        logLevel,
        ...(base === undefined ? {} : { base }),
        integrations: [foxy(options), ...integrations],
      });
    } catch (error) {
      return {
        error: error instanceof Error ? error : new Error(String(error)),
      };
    } finally {
      for (const name of Object.keys(process.env)) {
        if (!(name in savedEnv)) delete process.env[name];
      }
      Object.assign(process.env, savedEnv);
    }
    return { files: await readFiles(join(root, "dist")) };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function readFiles(dir: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const entry of await readdir(dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files[relative(dir, path)] = await readFile(path, "utf8");
  }
  return files;
}
