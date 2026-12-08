// @vitest-environment happy-dom
import type { Window as HappyWindow } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getClient } from "../client/client";
import { writeSession } from "../client/cookies";
import "./show";

const NOW = new Date("2030-01-01T00:00:00.000Z");

let baseCount = 0;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
let base: string;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function signIn() {
  writeSession(
    {
      sessionToken: "t",
      jwt: "j",
      start: NOW.toISOString(),
      expiresIn: 3600,
    },
    document,
    NOW,
  );
}

function wipeCookies() {
  for (const pair of document.cookie.split(";")) {
    const name = pair.split("=")[0].trim();
    if (name) {
      document.cookie = `${name}=; Path=/; Max-Age=0`;
      document.cookie = `${name}=; Path=/; Max-Age=0; Domain=shop.example.com`;
    }
  }
  vi.advanceTimersByTime(5);
}

function mount(attributes: Record<string, string>) {
  const element = document.createElement("foxy-astro-show");
  element.setAttribute("base", base);
  element.setAttribute("data-foxy-cloak", "");
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  const child = document.createElement("p");
  child.textContent = "Secret";
  element.append(child);
  document.body.append(element);
  return { element, child };
}

function subscriptions(...codeLists: string[][]) {
  return json({
    _embedded: {
      "fx:subscriptions": codeLists.map((codes) => ({
        _embedded: {
          "fx:transaction_template": {
            _embedded: { "fx:items": codes.map((code) => ({ code })) },
          },
        },
      })),
    },
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  (window as unknown as HappyWindow).happyDOM.setURL(
    "https://shop.example.com/",
  );
  base = `https://show-${++baseCount}.example.com/s/customer`;
  fetchMock = vi.fn<typeof fetch>();
  getClient({ base, fetch: fetchMock });
});

afterEach(() => {
  document.body.replaceChildren();
  wipeCookies();
  vi.useRealTimers();
});

describe("foxy-astro-show when signed-in / signed-out", () => {
  it("hides signed-in content when signed out, then shows it after sign-in", async () => {
    const { element } = mount({ when: "signed-in" });
    await vi.waitFor(() =>
      expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
    );
    expect(element.hidden).toBe(true);

    signIn();
    document.dispatchEvent(new CustomEvent("foxy:signin"));
    await vi.waitFor(() => expect(element.hidden).toBe(false));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows signed-out content when signed out and hides it after sign-in", async () => {
    const { element } = mount({ when: "signed-out" });
    await vi.waitFor(() => expect(element.hidden).toBe(false));

    signIn();
    document.dispatchEvent(new CustomEvent("foxy:signin"));
    await vi.waitFor(() => expect(element.hidden).toBe(true));
  });

  it("hides signed-in content again on sign-out", async () => {
    signIn();
    const { element } = mount({ when: "signed-in" });
    await vi.waitFor(() => expect(element.hidden).toBe(false));

    wipeCookies();
    document.dispatchEvent(new CustomEvent("foxy:signout"));
    await vi.waitFor(() => expect(element.hidden).toBe(true));
  });

  it("keeps content hidden for an unknown condition", async () => {
    const { element } = mount({ when: "nonsense" });
    await vi.waitFor(() =>
      expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
    );
    expect(element.hidden).toBe(true);
  });
});

describe("foxy-astro-show when subscribed", () => {
  it("makes no request and hides the content when signed out", async () => {
    const { element } = mount({ when: "subscribed" });
    await vi.waitFor(() =>
      expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
    );
    expect(element.hidden).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks for active subscriptions with their items", async () => {
    signIn();
    fetchMock.mockImplementation(async () => subscriptions(["silver"]));
    const { element } = mount({ when: "subscribed" });
    await vi.waitFor(() => expect(element.hidden).toBe(false));

    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.pathname).toBe("/s/customer/subscriptions");
    expect(url.searchParams.get("is_active")).toBe("true");
    expect(url.searchParams.get("zoom")).toBe("transaction_template:items");
  });

  it("shows with a code only when a subscription has an item with that code", async () => {
    signIn();
    fetchMock.mockImplementation(async () =>
      subscriptions(["silver"], ["bronze", "gold"]),
    );
    const match = mount({ when: "subscribed", code: "gold" });
    await vi.waitFor(() => expect(match.element.hidden).toBe(false));

    fetchMock.mockImplementation(async () => subscriptions(["silver"]));
    const miss = mount({ when: "subscribed", code: "gold" });
    await vi.waitFor(() =>
      expect(miss.element.hasAttribute("data-foxy-cloak")).toBe(false),
    );
    expect(miss.element.hidden).toBe(true);
  });

  it("hides the content when there are no subscriptions", async () => {
    signIn();
    fetchMock.mockImplementation(async () => json({ total: 0 }));
    const { element } = mount({ when: "subscribed" });
    await vi.waitFor(() =>
      expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
    );
    expect(element.hidden).toBe(true);
  });

  it("keeps the content hidden when the request fails", async () => {
    signIn();
    fetchMock.mockImplementation(async () => json({}, 500));
    const { element } = mount({ when: "subscribed" });
    await vi.waitFor(() =>
      expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
    );
    expect(element.hidden).toBe(true);
  });

  it("passes the element's signal, which aborts on disconnect", async () => {
    signIn();
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );
    const { element } = mount({ when: "subscribed" });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const signal = fetchMock.mock.calls[0][1]?.signal;
    expect(signal?.aborted).toBe(false);

    element.remove();
    expect(signal?.aborted).toBe(true);
  });
});

describe("foxy-astro-show when attribute", () => {
  const attributes = json({
    _embedded: {
      "fx:attributes": [
        { name: "tier", value: "vip" },
        { name: "beta", value: "yes" },
      ],
    },
  });

  it("shows when an attribute with that name exists", async () => {
    signIn();
    fetchMock.mockImplementation(async () => attributes.clone());
    const { element } = mount({ when: "attribute", name: "beta" });
    await vi.waitFor(() => expect(element.hidden).toBe(false));
    expect(new URL(String(fetchMock.mock.calls[0][0])).pathname).toBe(
      "/s/customer/attributes",
    );
  });

  it("compares the value when one is given", async () => {
    signIn();
    fetchMock.mockImplementation(async () => attributes.clone());
    const hit = mount({ when: "attribute", name: "tier", value: "vip" });
    await vi.waitFor(() => expect(hit.element.hidden).toBe(false));

    const miss = mount({ when: "attribute", name: "tier", value: "basic" });
    await vi.waitFor(() =>
      expect(miss.element.hasAttribute("data-foxy-cloak")).toBe(false),
    );
    expect(miss.element.hidden).toBe(true);
  });

  it("makes no request when signed out", async () => {
    const { element } = mount({ when: "attribute", name: "beta" });
    await vi.waitFor(() =>
      expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
    );
    expect(element.hidden).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("foxy-astro-show host and failure handling", () => {
  it("hides bare text through the host", async () => {
    const element = document.createElement("foxy-astro-show");
    element.setAttribute("base", base);
    element.setAttribute("when", "signed-in");
    element.setAttribute("data-foxy-cloak", "");
    element.append("Welcome back, member");
    document.body.append(element);
    await vi.waitFor(() =>
      expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
    );
    expect(element.hidden).toBe(true);

    signIn();
    document.dispatchEvent(new CustomEvent("foxy:signin"));
    await vi.waitFor(() => expect(element.hidden).toBe(false));
  });

  it("leaves a child the page marked hidden alone", async () => {
    const { element, child } = mount({ when: "signed-out" });
    child.hidden = true;
    await vi.waitFor(() => expect(element.hidden).toBe(false));
    expect(child.hidden).toBe(true);
    expect(element.getAttribute("hidden")).toBeNull();
  });

  it("keeps the host hidden when fx:subscriptions is not an array", async () => {
    signIn();
    fetchMock.mockImplementation(async () =>
      json({ _embedded: { "fx:subscriptions": { oops: true } } }),
    );
    const { element } = mount({ when: "subscribed", code: "gold" });
    await vi.waitFor(() =>
      expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
    );
    expect(element.hidden).toBe(true);
  });

  it("keeps the host hidden when fx:items is not an array", async () => {
    signIn();
    fetchMock.mockImplementation(async () =>
      json({
        _embedded: {
          "fx:subscriptions": [
            {
              _embedded: {
                "fx:transaction_template": {
                  _embedded: { "fx:items": "gold" },
                },
              },
            },
          ],
        },
      }),
    );
    const { element } = mount({ when: "subscribed", code: "gold" });
    await vi.waitFor(() =>
      expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
    );
    expect(element.hidden).toBe(true);
  });

  it("logs nothing and ends in the right state when moved while a request is pending", async () => {
    signIn();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let calls = 0;
    fetchMock.mockImplementation((_url, init) => {
      if (++calls > 1) return Promise.resolve(subscriptions(["gold"]));
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      });
    });
    const { element } = mount({ when: "subscribed", code: "gold" });
    // Starts hidden, so the wait below proves the second render showed it.
    element.hidden = true;
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    element.remove();
    document.body.append(element);
    await vi.waitFor(() => expect(element.hidden).toBe(false));
    await vi.waitFor(() =>
      expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(error).not.toHaveBeenCalled();
  });

  it("keeps the host hidden and logs once when the client throws a plain Error", async () => {
    signIn();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    // The client turns a failed fetch into a PortalError, so reject from the
    // client itself to reach the path for errors that are not PortalErrors.
    const get = vi
      .spyOn(getClient({ base }), "get")
      .mockRejectedValue(new Error("boom"));
    const { element } = mount({ when: "subscribed" });
    await vi.waitFor(() =>
      expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
    );
    expect(element.hidden).toBe(true);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toMatchObject({ message: "boom" });
    get.mockRestore();
    error.mockRestore();
  });

  it("does not let a stale render overwrite a newer result", async () => {
    signIn();
    const pending: Array<(response: Response) => void> = [];
    fetchMock.mockImplementation(
      () => new Promise<Response>((resolve) => pending.push(resolve)),
    );
    const { element } = mount({ when: "subscribed" });
    // Starts hidden, so the wait below proves the newer render showed it.
    element.hidden = true;
    await vi.waitFor(() => expect(pending).toHaveLength(1));

    document.dispatchEvent(new CustomEvent("foxy:signin"));
    await vi.waitFor(() => expect(pending).toHaveLength(2));

    pending[1](subscriptions(["gold"]));
    await vi.waitFor(() => expect(element.hidden).toBe(false));

    pending[0](json({ total: 0 }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(element.hidden).toBe(false);
  });
});
