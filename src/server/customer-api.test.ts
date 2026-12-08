import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cacheKeysForTests,
  clearCacheForTests,
  customerApiBase,
  fetchAs,
} from "./customer-api";

const STORE = "example.foxycart.com";
const TOKEN = "token-abc";

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>;
let fetchMock: FetchMock;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function options(extra: { cacheSeconds?: number } = {}) {
  return { store: STORE, fetch: fetchMock, ...extra };
}

beforeEach(() => {
  clearCacheForTests();
  fetchMock = vi.fn<typeof fetch>(async () => json({ id: 1 }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("customerApiBase", () => {
  it("builds the Customer API URL from a store domain", () => {
    expect(customerApiBase("example.foxycart.com")).toBe(
      "https://example.foxycart.com/s/customer",
    );
    expect(customerApiBase(" https://Example.foxycart.com/ ")).toBe(
      "https://example.foxycart.com/s/customer",
    );
  });

  it("rejects anything that is not a bare domain", () => {
    for (const store of [
      "",
      "example.foxycart.com/path",
      "user@example.foxycart.com",
      "example.foxycart.com?x=1",
      "example.foxycart.com#x",
      "http://example.foxycart.com",
      "exa mple.com",
    ]) {
      expect(() => customerApiBase(store), store).toThrow(TypeError);
    }
  });
});

describe("fetchAs", () => {
  it("sends the token and API version to the store's Customer API", async () => {
    const result = await fetchAs(TOKEN, "/attributes?limit=300", options());
    expect(result).toEqual({ status: "ok", data: { id: 1 } });

    const [url, init = {}] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(
      "https://example.foxycart.com/s/customer/attributes?limit=300",
    );
    const headers = new Headers(init.headers);
    expect(headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
    expect(headers.get("FOXY-API-VERSION")).toBe("1");
    expect(init.method).toBe("GET");
    expect(init.redirect).toBe("manual");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("rejects a path that does not start with a slash", async () => {
    await expect(fetchAs(TOKEN, "attributes", options())).rejects.toThrow(
      TypeError,
    );
  });

  it("caches a successful answer for cacheSeconds", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    await fetchAs(TOKEN, "/", options());
    now.mockReturnValue(1_000_000 + 59_000);
    expect(await fetchAs(TOKEN, "/", options())).toEqual({
      status: "ok",
      data: { id: 1 },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    now.mockReturnValue(1_000_000 + 60_001);
    await fetchAs(TOKEN, "/", options());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("honours a custom cacheSeconds, and 0 turns caching off", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    await fetchAs(TOKEN, "/", options({ cacheSeconds: 5 }));
    now.mockReturnValue(1_000_000 + 6_000);
    await fetchAs(TOKEN, "/", options({ cacheSeconds: 5 }));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await fetchAs(TOKEN, "/x", options({ cacheSeconds: 0 }));
    await fetchAs(TOKEN, "/x", options({ cacheSeconds: 0 }));
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("keys the cache by a SHA-256 hash of the token, never the token", async () => {
    await fetchAs(TOKEN, "/", options());
    const keys = cacheKeysForTests();
    expect(keys).toHaveLength(1);
    expect(keys[0]).not.toContain(TOKEN);
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(TOKEN),
    );
    const hex = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    expect(keys[0].startsWith(hex)).toBe(true);
  });

  it("never shares cached answers between tokens or stores", async () => {
    fetchMock.mockImplementation(async (_url, init) =>
      json({ auth: new Headers(init?.headers).get("Authorization") }),
    );
    const a = await fetchAs("token-a", "/", options());
    const b = await fetchAs("token-b", "/", options());
    const c = await fetchAs("token-a", "/", {
      ...options(),
      store: "other.foxycart.com",
    });
    expect(a).toEqual({ status: "ok", data: { auth: "Bearer token-a" } });
    expect(b).toEqual({ status: "ok", data: { auth: "Bearer token-b" } });
    expect(c).toEqual({ status: "ok", data: { auth: "Bearer token-a" } });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("returns a copy, so callers cannot change the cached answer", async () => {
    const first = await fetchAs(TOKEN, "/", options());
    if (first.status !== "ok") throw new Error("expected ok");
    (first.data as { id: number }).id = 99;
    expect(await fetchAs(TOKEN, "/", options())).toEqual({
      status: "ok",
      data: { id: 1 },
    });
  });

  it("treats a 401 as unauthorized and evicts that token's answers", async () => {
    await fetchAs(TOKEN, "/attributes", options());
    await fetchAs("other-token", "/attributes", options());
    fetchMock.mockResolvedValueOnce(json({}, 401));
    expect(await fetchAs(TOKEN, "/", options())).toEqual({
      status: "unauthorized",
    });
    expect(cacheKeysForTests()).toHaveLength(1);

    // The refused token gets no cached answer for any path.
    expect(await fetchAs(TOKEN, "/attributes", options())).toEqual({
      status: "unauthorized",
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await fetchAs("other-token", "/attributes", options());
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  describe("a refused token", () => {
    it("is answered from the cache for any path, without another upstream call", async () => {
      fetchMock.mockResolvedValueOnce(json({}, 401));
      await fetchAs("bad-token", "/", options());
      expect(await fetchAs("bad-token", "/", options())).toEqual({
        status: "unauthorized",
      });
      expect(await fetchAs("bad-token", "/attributes", options())).toEqual({
        status: "unauthorized",
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(cacheKeysForTests()).toHaveLength(0);
    });

    it("does not affect another token", async () => {
      fetchMock.mockResolvedValueOnce(json({}, 401));
      await fetchAs("bad-token", "/", options());
      expect(await fetchAs("good-token", "/", options())).toEqual({
        status: "ok",
        data: { id: 1 },
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("does not affect the same token on another store", async () => {
      fetchMock.mockResolvedValueOnce(json({}, 401));
      await fetchAs("bad-token", "/", options());
      await fetchAs("bad-token", "/", {
        ...options(),
        store: "other.foxycart.com",
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("is asked about again once cacheSeconds have passed", async () => {
      const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
      fetchMock.mockResolvedValueOnce(json({}, 401));
      await fetchAs("bad-token", "/", options({ cacheSeconds: 30 }));
      now.mockReturnValue(1_000_000 + 29_000);
      await fetchAs("bad-token", "/", options({ cacheSeconds: 30 }));
      expect(fetchMock).toHaveBeenCalledTimes(1);

      now.mockReturnValue(1_000_000 + 30_001);
      expect(
        await fetchAs("bad-token", "/", options({ cacheSeconds: 30 })),
      ).toEqual({ status: "ok", data: { id: 1 } });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("is not remembered with cacheSeconds 0", async () => {
      fetchMock.mockResolvedValueOnce(json({}, 401));
      await fetchAs("bad-token", "/", options({ cacheSeconds: 0 }));
      await fetchAs("bad-token", "/", options({ cacheSeconds: 0 }));
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("never holds more than 500 refusals, dropping the oldest", async () => {
      fetchMock.mockImplementation(async () => json({}, 401));
      for (let i = 0; i < 501; i++) {
        await fetchAs(`bad-${i}`, "/", options());
      }
      expect(fetchMock).toHaveBeenCalledTimes(501);
      await fetchAs("bad-500", "/", options());
      await fetchAs("bad-1", "/", options());
      expect(fetchMock).toHaveBeenCalledTimes(501);
      await fetchAs("bad-0", "/", options());
      expect(fetchMock).toHaveBeenCalledTimes(502);
    });
  });

  it("does not cache a 200 that was in flight when the token was refused", async () => {
    let release: (response: Response) => void = () => {};
    fetchMock.mockImplementationOnce(
      () => new Promise<Response>((resolve) => (release = resolve)),
    );
    const slow = fetchAs(TOKEN, "/", options());
    // Let the slow request reach fetch before the 401 arrives.
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    fetchMock.mockResolvedValueOnce(json({}, 401));
    expect(await fetchAs(TOKEN, "/attributes", options())).toEqual({
      status: "unauthorized",
    });

    release(json({ id: 1 }));
    expect(await slow).toEqual({ status: "ok", data: { id: 1 } });
    expect(cacheKeysForTests()).toHaveLength(0);

    // A request that starts once the refusal has expired caches again.
    const later = Date.now() + 61_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    await fetchAs(TOKEN, "/", options());
    expect(cacheKeysForTests()).toHaveLength(1);
    // Other tokens are not affected by the eviction.
    let releaseOther: (response: Response) => void = () => {};
    fetchMock.mockImplementationOnce(
      () => new Promise<Response>((resolve) => (releaseOther = resolve)),
    );
    const other = fetchAs("other-token", "/", options());
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    fetchMock.mockResolvedValueOnce(json({}, 401));
    await fetchAs(TOKEN, "/x", options());
    releaseOther(json({ id: 2 }));
    await other;
    // TOKEN's entries are gone; the other token's answer was cached.
    expect(cacheKeysForTests()).toHaveLength(1);
    expect(await fetchAs("other-token", "/", options())).toEqual({
      status: "ok",
      data: { id: 2 },
    });
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it.each([500, 503, 403, 404, 302])(
    "treats HTTP %i as unavailable and does not cache it",
    async (status) => {
      fetchMock.mockResolvedValueOnce(
        new Response(null, { status, headers: { Location: "/x" } }),
      );
      expect(await fetchAs(TOKEN, "/", options())).toEqual({
        status: "unavailable",
      });
      expect(cacheKeysForTests()).toHaveLength(0);
      expect(await fetchAs(TOKEN, "/", options())).toEqual({
        status: "ok",
        data: { id: 1 },
      });
    },
  );

  it("treats a network error or timeout as unavailable", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await fetchAs(TOKEN, "/", options())).toEqual({
      status: "unavailable",
    });
    fetchMock.mockRejectedValueOnce(
      new DOMException("The operation timed out.", "TimeoutError"),
    );
    expect(await fetchAs(TOKEN, "/", options())).toEqual({
      status: "unavailable",
    });
  });

  it("gives up after 5 seconds", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    await fetchAs(TOKEN, "/", options());
    expect(timeout).toHaveBeenCalledWith(5000);
    expect(fetchMock.mock.calls[0][1]?.signal).toBe(
      timeout.mock.results[0].value,
    );
  });

  it("treats a body that is not a JSON object as unavailable", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<html>", { status: 200 }));
    expect(await fetchAs(TOKEN, "/", options())).toEqual({
      status: "unavailable",
    });
    fetchMock.mockResolvedValueOnce(json([1, 2]));
    expect(await fetchAs(TOKEN, "/", options())).toEqual({
      status: "unavailable",
    });
    expect(cacheKeysForTests()).toHaveLength(0);
  });

  it("never holds more than 500 entries, dropping the oldest", async () => {
    for (let i = 0; i < 501; i++) {
      await fetchAs(TOKEN, `/p${i}`, options());
    }
    const keys = cacheKeysForTests();
    expect(keys).toHaveLength(500);
    expect(keys.some((key) => key.endsWith("/p0"))).toBe(false);
    expect(keys.some((key) => key.endsWith("/p500"))).toBe(true);

    await fetchAs(TOKEN, "/p1", options());
    expect(fetchMock).toHaveBeenCalledTimes(501);
    await fetchAs(TOKEN, "/p0", options());
    expect(fetchMock).toHaveBeenCalledTimes(502);
  });

  it("uses the global fetch when none is given", async () => {
    const global = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(json({ id: 2 }));
    expect(await fetchAs(TOKEN, "/", { store: STORE })).toEqual({
      status: "ok",
      data: { id: 2 },
    });
    expect(global).toHaveBeenCalledTimes(1);
  });
});
