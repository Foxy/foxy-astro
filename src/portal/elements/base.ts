import { getClient, type PortalClient } from "../client/client";
import { mergeLabels } from "../labels";

const REFRESH_EVENTS = ["foxy:signin", "foxy:signout"];

/** No session key read yet for the latest render. */
const UNKNOWN = Symbol("unknown");

/**
 * Base class of the portal's custom elements. Renders in the light DOM.
 * It connects the element to the Customer API client, merges the labels and
 * calls `render` on connect, whenever the customer signs in or out, when the
 * page is restored from the back/forward cache, and when the page becomes
 * visible with a session other than the one the last render saw (a sign-in
 * or sign-out in another tab).
 */
export abstract class FoxyElement extends HTMLElement {
  protected client!: PortalClient;
  protected labels: Record<string, string> = mergeLabels();
  /**
   * Aborted when the element is disconnected; a reconnect gets a fresh one.
   * For work that must outlive a re-render, such as a form submit.
   */
  protected connectionSignal!: AbortSignal;

  /**
   * The signal of the render run being started: aborted when a newer run
   * starts (a sign-in or sign-out) and when the element is disconnected.
   * `render` takes it at its top and must keep using that one after every
   * `await`; reading it later returns the signal of a newer run.
   */
  protected get signal(): AbortSignal {
    return this.#runController!.signal;
  }

  #controller: AbortController | null = null;
  #runController: AbortController | null = null;
  /** Number of renders started, to tell the latest one apart. */
  #runs = 0;
  /** The session key (see `PortalClient.sessionKey`) the latest render started with. */
  #renderedKey: string | null | typeof UNKNOWN = UNKNOWN;

  protected abstract render(): void | Promise<void>;

  connectedCallback(): void {
    if (this.#controller && !this.#controller.signal.aborted) return;
    const base = this.getAttribute("base");
    if (!base) {
      console.error(`<${this.localName}> needs a "base" attribute.`);
      return;
    }
    const storage =
      this.getAttribute("storage") === "local" ? "local" : "cookie";
    this.client = getClient({ base, storage });
    this.labels = mergeLabels(this.#parseLabels());

    const controller = new AbortController();
    this.#controller = controller;
    this.connectionSignal = controller.signal;
    const refresh = () => void this.#run(controller.signal);
    for (const name of REFRESH_EVENTS) {
      document.addEventListener(name, refresh, { signal: controller.signal });
    }
    // A page restored from the back/forward cache shows what it showed when
    // it was left, possibly another customer's data.
    window.addEventListener(
      "pageshow",
      (event) => {
        if ((event as PageTransitionEvent).persisted) refresh();
      },
      { signal: controller.signal },
    );
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "visible") {
          void this.#refreshIfSessionChanged(controller.signal);
        }
      },
      { signal: controller.signal },
    );
    void this.#run(controller.signal);
  }

  disconnectedCallback(): void {
    this.#controller?.abort();
    this.#controller = null;
    this.#runController?.abort();
  }

  /** Shows the element's content, which stays hidden until the first render. */
  protected reveal(): void {
    this.removeAttribute("data-foxy-cloak");
  }

  /** Writes `message` to the element's live region, for screen readers. */
  protected announce(message: string): void {
    const region = this.querySelector("[data-foxy-live]");
    if (region) region.textContent = message;
  }

  protected field<T extends Element>(name: string): T | null {
    return this.querySelector<T>(`[data-foxy="${name}"]`);
  }

  /**
   * Renders with a signal of its own, and logs a failure unless that run was
   * aborted. Starting a run aborts the one before it. Reveals the element only
   * when this is the latest run started, so an older run cannot uncloak
   * content a newer one has yet to decide on.
   */
  async #run(connection: AbortSignal): Promise<void> {
    const id = ++this.#runs;
    this.#runController?.abort();
    const controller = new AbortController();
    this.#runController = controller;
    // Read now, before the render, so it names the session the render sees.
    this.#renderedKey = UNKNOWN;
    void this.#sessionKey().then((key) => {
      if (id === this.#runs) this.#renderedKey = key;
    });
    try {
      await this.render();
    } catch (error) {
      if (!controller.signal.aborted) console.error(error);
    }
    if (id === this.#runs && !connection.aborted) this.reveal();
  }

  /**
   * Renders again when the session is not the one the latest render started
   * with. Reads the browser's own storage only; no request when nothing
   * changed.
   */
  async #refreshIfSessionChanged(connection: AbortSignal): Promise<void> {
    const runs = this.#runs;
    const before = this.#renderedKey;
    if (before === UNKNOWN) return;
    const now = await this.#sessionKey();
    // A render that started meanwhile has already seen the current session.
    if (connection.aborted || runs !== this.#runs || now === before) return;
    void this.#run(connection);
  }

  /** The client's session key; without `crypto.subtle`, whether there is a session. */
  async #sessionKey(): Promise<string | null> {
    try {
      return await this.client.sessionKey();
    } catch {
      return this.client.isSignedIn() ? "signed-in" : null;
    }
  }

  #parseLabels(): Record<string, string> | undefined {
    const raw = this.getAttribute("labels");
    if (!raw) return undefined;
    try {
      const value: unknown = JSON.parse(raw);
      if (value && typeof value === "object" && !Array.isArray(value)) {
        return value as Record<string, string>;
      }
    } catch {
      // Falls through to the warning.
    }
    console.warn(
      `<${this.localName}> ignored its "labels" attribute: it is not a JSON object.`,
    );
    return undefined;
  }
}

/** Registers a custom element unless the tag is already taken. */
export function define(tag: string, ctor: CustomElementConstructor): void {
  if (!customElements.get(tag)) customElements.define(tag, ctor);
}
