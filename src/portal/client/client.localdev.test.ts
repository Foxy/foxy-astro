// @vitest-environment node
//
// Runs against a real Customer API. Skipped unless LOCALDEV=1. Needs:
//   FOXY_TEST_STORE     store domain
//   FOXY_TEST_EMAIL     customer email
//   FOXY_TEST_PASSWORD  a temporary password (sign-in must ask for a reset)
// and NODE_EXTRA_CA_CERTS when the store uses a private certificate authority.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { baseFor, getClient, type PortalClient } from "./client";
import type { PortalSettings } from "./types";

const enabled = process.env.LOCALDEV === "1";

/** A minimal in-memory Storage for `storage: 'local'` in Node. */
function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, String(value)),
  };
}

describe.skipIf(!enabled)("portal client against a live Customer API", () => {
  const storage = memoryStorage();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let api: PortalClient;
  let email: string;
  let password: string;
  let settings: PortalSettings;

  beforeAll(() => {
    const store = process.env.FOXY_TEST_STORE;
    email = process.env.FOXY_TEST_EMAIL ?? "";
    password = process.env.FOXY_TEST_PASSWORD ?? "";
    if (!store || !email || !password) {
      throw new Error(
        "Set FOXY_TEST_STORE, FOXY_TEST_EMAIL and FOXY_TEST_PASSWORD.",
      );
    }
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
      writable: true,
    });
    api = getClient({ base: baseFor(store), storage: "local" });
  });

  afterAll(async () => {
    if (api?.isSignedIn()) await api.signOut();
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete (globalThis as { localStorage?: Storage }).localStorage;
  });

  it("has no document in this environment", () => {
    expect(typeof document).toBe("undefined");
  });

  it("reads the public portal settings", async () => {
    settings = await api.settings();
    expect(Array.isArray(settings.allowed_origins)).toBe(true);
    expect(typeof settings.session_lifespan_in_minutes).toBe("number");
    expect(settings.subscriptions).toHaveProperty(
      "allow_frequency_modification",
    );
  });

  it("signs in with a temporary password", async () => {
    await expect(api.signIn(email, password)).resolves.toEqual({
      forcePasswordReset: true,
    });
    expect(api.isSignedIn()).toBe(true);
    const stored = JSON.parse(storage.getItem("session") ?? "null");
    expect(stored).toMatchObject({
      session_token: expect.any(String),
      jwt: expect.any(String),
      date_created: expect.any(String),
      force_password_reset: true,
    });
    expect(stored.expires_in).toBe(settings.session_lifespan_in_minutes * 60);
  });

  it("reads the signed-in customer", async () => {
    const customer = await api.get<{ email: string }>("/", { fresh: true });
    expect(customer.email.toLowerCase()).toBe(email.toLowerCase());
  });

  it("signs out, after which the API refuses the customer", async () => {
    const oldToken = JSON.parse(storage.getItem("session") ?? "{}")
      .session_token as string;
    await expect(api.signOut()).resolves.toBeUndefined();
    expect(api.isSignedIn()).toBe(false);
    expect(storage.getItem("session")).toBeNull();
    await expect(api.get("/", { fresh: true })).rejects.toMatchObject({
      code: "unauthorized",
      status: 401,
    });

    // The server ended the session too: the old token no longer works.
    const response = await fetch(`${api.base}/`, {
      headers: { "FOXY-API-VERSION": "1", Authorization: `Bearer ${oldToken}` },
    });
    expect(response.status).toBe(401);
  });
});
