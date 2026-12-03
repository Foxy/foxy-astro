import { PortalError } from "../client/errors";
import { FoxyElement, define } from "./base";

interface Item {
  code?: unknown;
}
interface Subscription {
  _embedded?: {
    "fx:transaction_template"?: { _embedded?: { "fx:items"?: unknown } };
  };
}
interface Attribute {
  name?: unknown;
  value?: unknown;
}

function list<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/**
 * Shows its content only when a condition holds. This only changes what the
 * page displays: the content is still in the page's HTML.
 */
export class FoxyShow extends FoxyElement {
  #renders = 0;

  protected async render(): Promise<void> {
    const signal = this.signal;
    const id = ++this.#renders;
    let visible = false;
    let failure: unknown;
    try {
      visible = await this.#condition(signal);
    } catch (error) {
      if (signal.aborted) return;
      // Fail closed: the content stays hidden when the answer is unknown.
      if (!(error instanceof PortalError)) failure = error;
    }
    // A newer render (after a sign-in or sign-out) is on its way.
    if (id !== this.#renders || signal.aborted) return;
    this.hidden = !visible;
    if (failure) throw failure;
  }

  async #condition(signal: AbortSignal): Promise<boolean> {
    const when = this.getAttribute("when");
    const signedIn = this.client.isSignedIn();
    if (when === "signed-in") return signedIn;
    if (when === "signed-out") return !signedIn;
    if (!signedIn) return false;
    if (when === "subscribed") return this.#subscribed(signal);
    if (when === "attribute") return this.#hasAttribute(signal);
    return false;
  }

  async #subscribed(signal: AbortSignal): Promise<boolean> {
    const data = await this.client.get<{
      _embedded?: { "fx:subscriptions"?: unknown };
    }>("/subscriptions", {
      query: { is_active: "true", zoom: "transaction_template:items" },
      signal,
    });
    const subscriptions = list<Subscription>(
      data?._embedded?.["fx:subscriptions"],
    );
    const code = this.getAttribute("code");
    if (code === null) return subscriptions.length > 0;
    return subscriptions.some((subscription) =>
      list<Item>(
        subscription?._embedded?.["fx:transaction_template"]?._embedded?.[
          "fx:items"
        ],
      ).some((item) => item?.code === code),
    );
  }

  async #hasAttribute(signal: AbortSignal): Promise<boolean> {
    const name = this.getAttribute("name");
    if (!name) return false;
    const data = await this.client.get<{
      _embedded?: { "fx:attributes"?: unknown };
    }>("/attributes", { signal });
    const value = this.getAttribute("value");
    return list<Attribute>(data?._embedded?.["fx:attributes"]).some(
      (attribute) =>
        attribute?.name === name &&
        (value === null || attribute.value === value),
    );
  }
}

define("foxy-astro-show", FoxyShow);
