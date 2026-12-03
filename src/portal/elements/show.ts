import { PortalError } from "../client/errors";
import { FoxyElement, define } from "./base";

interface Item {
  code?: unknown;
}
interface Subscription {
  _embedded?: {
    "fx:transaction_template"?: { _embedded?: { "fx:items"?: Item[] } };
  };
}
interface Attribute {
  name?: unknown;
  value?: unknown;
}

/**
 * Shows its content only when a condition holds. This only changes what the
 * page displays: the content is still in the page's HTML.
 */
export class FoxyShow extends FoxyElement {
  #renders = 0;

  protected async render(): Promise<void> {
    const id = ++this.#renders;
    let visible = false;
    try {
      visible = await this.#condition();
    } catch (error) {
      if (this.signal.aborted) return;
      // Keep the content hidden when the answer is unknown.
      if (!(error instanceof PortalError)) throw error;
    }
    // A newer render (after a sign-in or sign-out) is on its way.
    if (id !== this.#renders || this.signal.aborted) return;
    for (const child of Array.from(this.children)) {
      (child as HTMLElement).hidden = !visible;
    }
  }

  async #condition(): Promise<boolean> {
    const when = this.getAttribute("when");
    const signedIn = this.client.isSignedIn();
    if (when === "signed-in") return signedIn;
    if (when === "signed-out") return !signedIn;
    if (!signedIn) return false;
    if (when === "subscribed") return this.#subscribed();
    if (when === "attribute") return this.#hasAttribute();
    return false;
  }

  async #subscribed(): Promise<boolean> {
    const data = await this.client.get<{
      _embedded?: { "fx:subscriptions"?: Subscription[] };
    }>("/subscriptions", {
      query: { is_active: "true", zoom: "transaction_template:items" },
      signal: this.signal,
    });
    const subscriptions = data?._embedded?.["fx:subscriptions"] ?? [];
    const code = this.getAttribute("code");
    if (code === null) return subscriptions.length > 0;
    return subscriptions.some((subscription) =>
      (
        subscription._embedded?.["fx:transaction_template"]?._embedded?.[
          "fx:items"
        ] ?? []
      ).some((item) => item.code === code),
    );
  }

  async #hasAttribute(): Promise<boolean> {
    const name = this.getAttribute("name");
    if (!name) return false;
    const data = await this.client.get<{
      _embedded?: { "fx:attributes"?: Attribute[] };
    }>("/attributes", { signal: this.signal });
    const value = this.getAttribute("value");
    return (data?._embedded?.["fx:attributes"] ?? []).some(
      (attribute) =>
        attribute.name === name &&
        (value === null || attribute.value === value),
    );
  }
}

define("foxy-astro-show", FoxyShow);
