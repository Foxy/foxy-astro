import { FoxyElement, define } from "./base";

/** A sign-out button. Navigates to `redirect` afterwards when it is set. */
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
    button.className = "foxy-button foxy-button--secondary";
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
    const target = this.#redirectUrl();
    if (target) location.assign(target);
  }

  /** The redirect as an absolute http(s) URL, or null. */
  #redirectUrl(): string | null {
    const redirect = this.getAttribute("redirect");
    if (!redirect) return null;
    try {
      const url = new URL(redirect, location.href);
      return url.protocol === "http:" || url.protocol === "https:"
        ? url.href
        : null;
    } catch {
      return null;
    }
  }
}

define("foxy-astro-sign-out", FoxySignOut);
