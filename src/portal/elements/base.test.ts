// @vitest-environment happy-dom
import type { Window as HappyWindow } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getClient } from "../client/client";
import { writeSession } from "../client/cookies";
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

  it("keeps the cloak until the latest render has settled", async () => {
    const pending: Array<() => void> = [];
    const tag = `foxy-astro-probe-${++tagCount}`;
    define(
      tag,
      class extends FoxyElement {
        protected render(): Promise<void> {
          return new Promise<void>((resolve) => pending.push(resolve));
        }
      },
    );
    const element = document.createElement(tag);
    const base = `https://base-${++baseCount}.example.com/s/customer`;
    getClient({ base, fetch: vi.fn<typeof fetch>() });
    element.setAttribute("base", base);
    element.setAttribute("data-foxy-cloak", "");
    document.body.append(element);
    expect(pending).toHaveLength(1);

    // A sign-in during the first render starts a newer one.
    document.dispatchEvent(new CustomEvent("foxy:signin"));
    expect(pending).toHaveLength(2);

    pending[0]();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(element.hasAttribute("data-foxy-cloak")).toBe(true);

    pending[1]();
    await vi.waitFor(() =>
      expect(element.hasAttribute("data-foxy-cloak")).toBe(false),
    );
  });

  it("aborts a run's signal when a newer run starts, and not the newer one's", async () => {
    const signals: AbortSignal[] = [];
    let connection!: AbortSignal;
    const tag = `foxy-astro-probe-${++tagCount}`;
    define(
      tag,
      class extends FoxyElement {
        protected render(): void {
          signals.push(this.signal);
          connection = this.connectionSignal;
        }
      },
    );
    const element = document.createElement(tag);
    const base = `https://base-${++baseCount}.example.com/s/customer`;
    getClient({ base, fetch: vi.fn<typeof fetch>() });
    element.setAttribute("base", base);
    document.body.append(element);
    document.dispatchEvent(new CustomEvent("foxy:signout"));

    expect(signals).toHaveLength(2);
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
    // Work that must outlive a re-render uses the connection's signal.
    expect(connection.aborted).toBe(false);

    element.remove();
    expect(signals[1].aborted).toBe(true);
    expect(connection.aborted).toBe(true);
  });

  it("does not log the failure of a run that a newer run replaced", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const rejects: Array<(reason: unknown) => void> = [];
    const tag = `foxy-astro-probe-${++tagCount}`;
    define(
      tag,
      class extends FoxyElement {
        protected render(): Promise<void> {
          return new Promise<void>((_resolve, reject) => rejects.push(reject));
        }
      },
    );
    const element = document.createElement(tag);
    const base = `https://base-${++baseCount}.example.com/s/customer`;
    getClient({ base, fetch: vi.fn<typeof fetch>() });
    element.setAttribute("base", base);
    document.body.append(element);
    document.dispatchEvent(new CustomEvent("foxy:signin"));

    rejects[0](new Error("from the replaced run"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(error).not.toHaveBeenCalled();
  });

  it("logs a render failure only for the connection that is still current", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const rejects: Array<(reason: unknown) => void> = [];
    const tag = `foxy-astro-probe-${++tagCount}`;
    define(
      tag,
      class extends FoxyElement {
        protected render(): Promise<void> {
          return new Promise<void>((_resolve, reject) => rejects.push(reject));
        }
      },
    );
    const element = document.createElement(tag);
    const base = `https://base-${++baseCount}.example.com/s/customer`;
    getClient({ base, fetch: vi.fn<typeof fetch>() });
    element.setAttribute("base", base);
    document.body.append(element);
    expect(rejects).toHaveLength(1);

    // Disconnect and reconnect at once: the new connection's signal is live.
    element.remove();
    document.body.append(element);
    expect(rejects).toHaveLength(2);

    rejects[0](new Error("from the ended connection"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(error).not.toHaveBeenCalled();

    rejects[1](new Error("from the current connection"));
    await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(1));
    expect(error.mock.calls[0][0]).toMatchObject({
      message: "from the current connection",
    });
  });

  describe("pages shown again", () => {
    function session(token: string) {
      writeSession(
        {
          sessionToken: token,
          jwt: "j",
          start: new Date().toISOString(),
          expiresIn: 3600,
        },
        document,
      );
    }

    /** A `pageshow` event; `persisted` is true for a back/forward cache restore. */
    function pageshow(persisted: boolean) {
      const event = new Event("pageshow");
      Object.defineProperty(event, "persisted", { value: persisted });
      window.dispatchEvent(event);
    }

    function becomeVisible() {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
    }

    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

    afterEach(() => {
      for (const pair of document.cookie.split(";")) {
        const name = pair.split("=")[0].trim();
        if (name) {
          document.cookie = `${name}=; Path=/; Max-Age=0`;
          document.cookie = `${name}=; Path=/; Max-Age=0; Domain=shop.example.com`;
        }
      }
    });

    it("renders again when the page is restored from the back/forward cache", async () => {
      const element = makeProbe();
      document.body.append(element);
      await vi.waitFor(() => expect(renders).toBe(1));

      pageshow(true);
      await vi.waitFor(() => expect(renders).toBe(2));
    });

    it("does not render again for a normal page show", async () => {
      const element = makeProbe();
      document.body.append(element);
      await vi.waitFor(() => expect(renders).toBe(1));
      pageshow(false);
      await settle();
      expect(renders).toBe(1);
    });

    it("renders again on becoming visible when the session changed meanwhile", async () => {
      session("first");
      const element = makeProbe();
      document.body.append(element);
      await vi.waitFor(() => expect(renders).toBe(1));
      await settle();

      // Another tab signed in as someone else.
      session("second");
      becomeVisible();
      await vi.waitFor(() => expect(renders).toBe(2));

      // Nothing changed since: no render.
      becomeVisible();
      await settle();
      expect(renders).toBe(2);
    });

    it("does not render or call the API on becoming visible with the same session", async () => {
      session("same");
      const element = makeProbe();
      const fetchMock = vi.fn<typeof fetch>();
      const base = `https://base-${++baseCount}.example.com/s/customer`;
      getClient({ base, fetch: fetchMock });
      element.setAttribute("base", base);
      document.body.append(element);
      await vi.waitFor(() => expect(renders).toBe(1));
      await settle();
      becomeVisible();
      await settle();
      expect(renders).toBe(1);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("ignores visibilitychange while hidden", async () => {
      const element = makeProbe();
      document.body.append(element);
      await vi.waitFor(() => expect(renders).toBe(1));
      await settle();
      session("other");
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      await settle();
      expect(renders).toBe(1);
    });

    it("stops listening when disconnected", async () => {
      const element = makeProbe();
      document.body.append(element);
      await vi.waitFor(() => expect(renders).toBe(1));
      element.remove();
      session("other");
      pageshow(true);
      becomeVisible();
      await settle();
      expect(renders).toBe(1);
    });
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
