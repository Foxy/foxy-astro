// @vitest-environment happy-dom-ssr
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import type { Window as HappyWindow } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getClient } from "../client/client";
import { readSession, writeSession } from "../client/cookies";
import SignOutButton from "../components/SignOutButton.astro";
import "./sign-out";

describe("SignOutButton markup", () => {
  async function rendered(props: Record<string, unknown>) {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SignOutButton, {
      props: { store: "shop.example.com", ...props },
    });
    const template = document.createElement("template");
    template.innerHTML = html;
    return template.content.querySelector("foxy-astro-sign-out")!;
  }

  it("passes redirect, and allow-external-redirect only when asked", async () => {
    const plain = await rendered({ redirect: "/bye" });
    expect(plain.getAttribute("redirect")).toBe("/bye");
    expect(plain.hasAttribute("allow-external-redirect")).toBe(false);
    const external = await rendered({
      redirect: "https://www.example.com/bye",
      allowExternalRedirect: true,
    });
    expect(external.getAttribute("allow-external-redirect")).toBe("");
  });
});

const NOW = new Date("2030-01-01T00:00:00.000Z");

let baseCount = 0;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
let base: string;
let finish: () => void;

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

function mount(attributes: Record<string, string> = {}) {
  const element = document.createElement("foxy-astro-sign-out");
  element.setAttribute("base", base);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  document.body.append(element);
  return element;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  (window as unknown as HappyWindow).happyDOM.setURL(
    "https://shop.example.com/",
  );
  base = `https://signout-${++baseCount}.example.com/s/customer`;
  fetchMock = vi.fn<typeof fetch>(
    () =>
      new Promise<Response>((resolve) => {
        finish = () => resolve(new Response(null, { status: 204 }));
      }),
  );
  getClient({ base, fetch: fetchMock });
});

afterEach(() => {
  document.body.replaceChildren();
  wipeCookies();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("foxy-astro-sign-out", () => {
  it("renders a button with the default label", () => {
    const element = mount();
    const button = element.querySelector("button")!;
    expect(button.hasAttribute("class")).toBe(false);
    expect(button.type).toBe("button");
    expect(button.textContent).toBe("Sign out");
  });

  it("uses the labels attribute for the default label", () => {
    const element = mount({ labels: '{"signOut":"Log out"}' });
    expect(element.querySelector("button")!.textContent).toBe("Log out");
  });

  it("keeps a button supplied by the page", () => {
    const element = document.createElement("foxy-astro-sign-out");
    element.setAttribute("base", base);
    element.innerHTML = '<button class="foxy-button">Leave</button>';
    document.body.append(element);
    expect(element.querySelectorAll("button")).toHaveLength(1);
    expect(element.querySelector("button")!.textContent).toBe("Leave");
  });

  it("sends one DELETE even when clicked twice quickly, and disables the button meanwhile", async () => {
    signIn();
    const element = mount();
    const button = element.querySelector("button")!;

    button.click();
    button.click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(button.disabled).toBe(true);

    const [url, init] = fetchMock.mock.calls[0];
    expect(new URL(String(url)).pathname).toBe("/s/customer/authenticate");
    expect(init?.method).toBe("DELETE");

    finish();
    await vi.waitFor(() => expect(button.disabled).toBe(false));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(readSession(document)).toBeNull();
  });

  it("announces the sign-out to the page", async () => {
    signIn();
    const heard = vi.fn();
    document.addEventListener("foxy:signout", heard);
    const element = mount();
    element.querySelector("button")!.click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    finish();
    await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
    document.removeEventListener("foxy:signout", heard);
  });

  it("navigates to the redirect after signing out", async () => {
    signIn();
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({
      href: "https://shop.example.com/account",
      assign,
    } as unknown as Location);
    const element = mount({ redirect: "/goodbye" });
    element.querySelector("button")!.click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(assign).not.toHaveBeenCalled();
    finish();
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith("https://shop.example.com/goodbye"),
    );
  });

  async function signOutWith(attributes: Record<string, string>) {
    signIn();
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({
      href: "https://shop.example.com/account",
      assign,
    } as unknown as Location);
    const element = mount(attributes);
    const button = element.querySelector("button")!;
    button.click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    finish();
    await vi.waitFor(() => expect(button.disabled).toBe(false));
    await new Promise((resolve) => setTimeout(resolve, 0));
    return assign;
  }

  it("stays when someone has signed in again before the server answered", async () => {
    signIn();
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({
      href: "https://shop.example.com/account",
      assign,
    } as unknown as Location);
    const element = mount({ redirect: "/goodbye" });
    const button = element.querySelector("button")!;
    button.click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    signIn();
    finish();
    await vi.waitFor(() => expect(button.disabled).toBe(false));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(assign).not.toHaveBeenCalled();
  });

  it("does not navigate to another site by default", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const assign = await signOutWith({ redirect: "https://evil.test/bye" });
    expect(assign).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("navigates to another site with allow-external-redirect", async () => {
    const assign = await signOutWith({
      redirect: "https://www.example.com/bye",
      "allow-external-redirect": "",
    });
    expect(assign).toHaveBeenCalledWith("https://www.example.com/bye");
  });

  it.each([
    ["//evil.test"],
    ["/\\evil.test"],
    ["/\t/evil.test"],
    ["/.//evil.test"],
  ])(
    "does not navigate to %s, even with allow-external-redirect",
    async (redirect) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const assign = await signOutWith({
        redirect,
        "allow-external-redirect": "",
      });
      expect(assign).not.toHaveBeenCalled();
    },
  );

  it("does not navigate to a javascript: redirect", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    signIn();
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({
      href: "https://shop.example.com/account",
      assign,
    } as unknown as Location);
    const element = mount({ redirect: "javascript:alert(1)" });
    const button = element.querySelector("button")!;
    button.click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    finish();
    await vi.waitFor(() => expect(button.disabled).toBe(false));
    expect(assign).not.toHaveBeenCalled();
  });
});
