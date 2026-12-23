import { FoxyElement, define } from "./base";
import { navigate, propTarget } from "./redirect";

/**
 * A sign-out button. Navigates to `redirect` afterwards when it is set: a
 * path or address on this site, or on another site with
 * `allow-external-redirect`.
 */
export class FoxySignOut extends FoxyElement {
  #pending = false;

  constructor() {
    super();
    this.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest("button")) {
        void this.#signOut();
      }
    });
  }

  protected render(): void {
    if (this.querySelector("button")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = this.labels.signOut;
    this.append(button);
  }

  async #signOut(): Promise<void> {
    if (this.#pending || !this.client) return;
    this.#pending = true;
    const button = this.querySelector("button");
    if (button) button.disabled = true;
    try {
      await this.client.signOut();
    } finally {
      this.#pending = false;
      if (button) button.disabled = false;
    }
    // Someone may have signed in while the server was answering.
    if (this.client.isSignedIn()) return;
    const target = this.#redirectUrl();
    if (target) navigate(target);
  }

  /** The redirect as an absolute http(s) URL, or null (see `propTarget`). */
  #redirectUrl(): string | null {
    const redirect = this.getAttribute("redirect");
    if (!redirect) return null;
    return propTarget(
      redirect,
      new URL(location.href),
      this.hasAttribute("allow-external-redirect"),
    );
  }
}

define("foxy-astro-sign-out", FoxySignOut);
