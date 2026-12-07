import type { APIContext, MiddlewareNext } from "astro";
import { describe, expect, it, vi } from "vitest";
import { onRequest } from "./middleware-entry";

// The options come from test/virtual-members.ts: a rule for `/members/*` on a
// site with base `/shop` and sign-in page `/shop/sign-in`.

function context(path: string): APIContext {
  const url = new URL(path, "https://shop.example.com");
  return {
    url,
    request: new Request(url),
    cookies: { get: () => undefined },
    locals: {},
    isPrerendered: false,
    redirect: (location: string, status = 302) =>
      new Response(null, { status, headers: { Location: location } }),
  } as unknown as APIContext;
}

async function run(path: string) {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  const next = vi.fn(
    async () => new Response("page"),
  ) as unknown as MiddlewareNext;
  const response = (await onRequest(context(path), next)) as Response;
  const calls = fetchSpy.mock.calls.length;
  fetchSpy.mockRestore();
  return { response, next, calls };
}

describe("the integration's middleware entry", () => {
  it("redirects a signed-out request for a covered path to the sign-in URL, with no API call", async () => {
    const { response, next, calls } = await run("/shop/members/x");
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(
      "/shop/sign-in?redirect=%2Fshop%2Fmembers%2Fx",
    );
    expect(next).not.toHaveBeenCalled();
    expect(calls).toBe(0);
  });

  it("lets an uncovered path through", async () => {
    const { response, next } = await run("/shop/about");
    expect(await response.text()).toBe("page");
    expect(next).toHaveBeenCalled();
  });

  it("does not gate the sign-in page", async () => {
    const { response } = await run("/shop/sign-in");
    expect(await response.text()).toBe("page");
  });

  it("uses the base from the options: a doubled base is still covered", async () => {
    const { response } = await run("/shop/shop/members/x");
    expect(response.status).toBe(302);
  });
});
