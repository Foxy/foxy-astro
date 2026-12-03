// @vitest-environment happy-dom
import type { Window as HappyWindow } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getClient } from "../client/client";
import { FoxyElement, define } from "./base";

let baseCount = 0;
let tagCount = 0;
let renders = 0;

class Probe extends FoxyElement {
  protected render(): void {
    renders++;
  }
  get currentSignal() {
    return this.signal;
  }
  get currentLabels() {
    return this.labels;
  }
  reveal2() {
    this.reveal();
  }
  say(message: string) {
    this.announce(message);
  }
  find<T extends Element>(name: string) {
    return this.field<T>(name);
  }
}

function makeProbe(attributes: Record<string, string> = {}): Probe {
  const tag = `foxy-astro-probe-${++tagCount}`;
  define(tag, class extends Probe {});
  const element = document.createElement(tag) as Probe;
  const base = `https://base-${++baseCount}.example.com/s/customer`;
  getClient({ base, fetch: vi.fn<typeof fetch>() });
  element.setAttribute("base", base);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  return element;
}

beforeEach(() => {
  (window as unknown as HappyWindow).happyDOM.setURL(
    "https://shop.example.com/",
  );
  renders = 0;
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("define", () => {
  it("does not throw when the tag is already defined", () => {
    class A extends HTMLElement {}
    class B extends HTMLElement {}
    define("foxy-astro-twice", A);
    expect(() => define("foxy-astro-twice", B)).not.toThrow();
    expect(customElements.get("foxy-astro-twice")).toBe(A);
  });
});

describe("FoxyElement", () => {
  it("renders on connect and once per sign-in or sign-out event", async () => {
    const element = makeProbe();
    document.body.append(element);
    await vi.waitFor(() => expect(renders).toBe(1));

    document.dispatchEvent(new CustomEvent("foxy:signin"));
    await vi.waitFor(() => expect(renders).toBe(2));
    document.dispatchEvent(new CustomEvent("foxy:signout"));
    await vi.waitFor(() => expect(renders).toBe(3));
  });

  it("registers its listeners once when connected twice", async () => {
    const element = makeProbe();
    document.body.append(element);
    element.connectedCallback();
    await vi.waitFor(() => expect(renders).toBe(1));

    document.dispatchEvent(new CustomEvent("foxy:signin"));
    await vi.waitFor(() => expect(renders).toBe(2));
    // Give a second, wrongly registered listener time to run.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(renders).toBe(2);
  });

  it("aborts the signal and stops listening when disconnected", async () => {
    const element = makeProbe();
    document.body.append(element);
    await vi.waitFor(() => expect(renders).toBe(1));
    const signal = element.currentSignal;
    expect(signal.aborted).toBe(false);

    element.remove();
    expect(signal.aborted).toBe(true);
    document.dispatchEvent(new CustomEvent("foxy:signin"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(renders).toBe(1);
  });

  it("works again after a reconnect, with a fresh signal", async () => {
    const element = makeProbe();
    document.body.append(element);
    await vi.waitFor(() => expect(renders).toBe(1));
    const first = element.currentSignal;

    element.remove();
    document.body.append(element);
    await vi.waitFor(() => expect(renders).toBe(2));
    expect(element.currentSignal).not.toBe(first);
    expect(element.currentSignal.aborted).toBe(false);

    document.dispatchEvent(new CustomEvent("foxy:signin"));
    await vi.waitFor(() => expect(renders).toBe(3));
  });

  it("removes data-foxy-cloak after the first render", async () => {
    const element = makeProbe({ "data-foxy-cloak": "" });
    document.body.append(element);
    await vi.waitFor(() =>
      expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
    );
  });

  it("merges the labels attribute over the defaults", () => {
    const element = makeProbe({ labels: '{"signOut":"Log out"}' });
    document.body.append(element);
    expect(element.currentLabels.signOut).toBe("Log out");
  });

  it("falls back to the defaults and warns when labels is not valid JSON", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const element = makeProbe({ labels: "{nope" });
    document.body.append(element);
    expect(element.currentLabels.signOut).toBe("Sign out");
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("announces into the live region with text, not markup", () => {
    const element = makeProbe();
    element.innerHTML = '<div data-foxy-live></div><span data-foxy="x"></span>';
    document.body.append(element);
    element.say("<b>Saved</b>");
    const region = element.querySelector("[data-foxy-live]")!;
    expect(region.textContent).toBe("<b>Saved</b>");
    expect(region.children.length).toBe(0);
    expect(element.find("x")?.tagName).toBe("SPAN");
    expect(element.find("missing")).toBeNull();
  });
});
