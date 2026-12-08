import { PortalError } from "../client/errors";
import type { Address } from "../client/types";
import { define } from "./base";
import { FoxyFormElement, type Rule, type Task } from "./form";

type Key = keyof Address;
type Values = Record<Key, string>;
/** An input, or the country select. */
type Control = HTMLInputElement | HTMLSelectElement;

/** Each field: its hook, its key in the API, and the API's length limit. */
const FIELDS: readonly [hook: string, key: Key, max: number][] = [
  ["first-name", "first_name", 50],
  ["last-name", "last_name", 50],
  ["company", "company", 50],
  ["address1", "address1", 100],
  ["address2", "address2", 100],
  ["city", "city", 50],
  ["region", "region", 50],
  ["postal-code", "postal_code", 50],
  ["country", "country", 2],
  ["phone", "phone", 50],
];

const EMPTY = Object.fromEntries(FIELDS.map(([, key]) => [key, ""])) as Values;

/**
 * One of the signed-in customer's default addresses, billing or shipping
 * (the `address-type` attribute), with a form to change it. The form is in
 * the page's HTML; this element fills it in, checks it and sends the
 * changed fields. Nothing is shown when signed out.
 */
export class FoxyDefaultAddress extends FoxyFormElement {
  protected readonly forms = ["address"] as const;
  /** The values last read from the API, to send only what changed. */
  #saved: Values = { ...EMPTY };
  /** Names the session whose address is on screen; null while none is. */
  #key: string | null = null;

  /** The Customer API path of this element's address. */
  get #path(): string {
    return this.getAttribute("address-type") === "shipping"
      ? "/default_shipping_address"
      : "/default_billing_address";
  }

  protected async render(): Promise<void> {
    const signal = this.signal;
    // A submit in progress decides what comes next; look again once it is done.
    while (this.flow) await this.flow;
    if (signal.aborted) return;
    if (!this.client.isSignedIn()) {
      this.#signedOut();
      return;
    }
    const key = await this.client.sessionKey();
    if (signal.aborted) return;
    // Another session, or nothing on screen yet: nothing of a previous
    // customer stays on screen, and no save can start, while this one loads.
    if (!key || key !== this.#key) this.#signedOut();
    if (!key || this.flow) return;

    let address: Address;
    try {
      address = await this.client.get<Address>(this.#path, { signal });
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof PortalError && error.code === "unauthorized") {
        this.#signedOut();
        return;
      }
      this.#loadFailed(error);
      return;
    }
    if (signal.aborted || this.flow) return;
    if (!(await this.#sameSession(key, signal))) return;
    if (signal.aborted || this.flow) return;
    this.#fill(address);
    this.#key = key;
    this.hidden = false;
    const content = this.field<HTMLElement>("content");
    if (content) content.hidden = false;
    this.announce("");
  }

  /**
   * Whether the session is still the one named `key`. If not, clears the
   * element unless `signal` was aborted, and returns false.
   */
  async #sameSession(
    key: string | null,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (key !== null && (await this.client.sessionKey()) === key) return true;
    if (!signal.aborted) this.#signedOut();
    return false;
  }

  /** Empties every field and hides the element. */
  #signedOut(): void {
    this.#key = null;
    this.#saved = { ...EMPTY };
    for (const [hook] of FIELDS) {
      const control = this.field<Control>(hook);
      if (!control) continue;
      control.value = "";
      this.fieldError(control, "");
    }
    const summary = this.field<HTMLElement>("summary");
    if (summary) summary.textContent = "";
    this.announce("");
    this.hidden = true;
  }

  /** Shows the reason instead of the form. */
  #loadFailed(error: unknown): void {
    const content = this.field<HTMLElement>("content");
    if (content) content.hidden = true;
    this.hidden = false;
    this.announce(this.messageFor(error));
  }

  #fill(address: Partial<Address>): void {
    const saved = { ...EMPTY };
    for (const [, key] of FIELDS) saved[key] = address[key] ?? "";
    this.#saved = saved;
    for (const [hook, key] of FIELDS) {
      const control = this.field<Control>(hook);
      if (control) control.value = saved[key];
    }
    this.#showSummary();
  }

  /** The saved address as text lines, in the summary element if there is one. */
  #showSummary(): void {
    const summary = this.field<HTMLElement>("summary");
    if (!summary) return;
    const s = this.#saved;
    summary.textContent = [
      [s.first_name, s.last_name].filter(Boolean).join(" "),
      s.company,
      s.address1,
      s.address2,
      [s.city, s.region, s.postal_code].filter(Boolean).join(" "),
      s.country,
    ]
      .filter(Boolean)
      .join("\n");
  }

  protected override taskFor(): Task | null {
    this.announce("");
    const values: Partial<Values> = {};
    const rules: Rule[] = [];
    for (const [hook, key, max] of FIELDS) {
      const control = this.field<Control>(hook);
      if (!control) continue;
      let value = control.value.trim();
      if (key === "country") value = value.toUpperCase();
      values[key] = value;
      rules.push([control as HTMLInputElement, this.#rule(key, value, max)]);
    }
    if (!this.check(rules)) return null;

    const body: Partial<Values> = {};
    for (const [key, value] of Object.entries(values) as [Key, string][]) {
      if (value !== this.#saved[key]) body[key] = value;
    }
    if (Object.keys(body).length === 0) {
      this.announce(this.labels.nothingToSave);
      return null;
    }

    const key = this.#key;
    const path = this.#path;
    return async (signal) => {
      // Never send one customer's form as another customer's change.
      if (!(await this.#sameSession(key, signal)) || signal.aborted) return;
      try {
        await this.client.patch(path, body);
        if (signal.aborted) return;
        if (!(await this.#sameSession(key, signal)) || signal.aborted) return;
        let saved: Partial<Address>;
        try {
          saved = await this.client.get<Address>(path, { fresh: true, signal });
        } catch {
          // The change is saved; show what was sent if it cannot be read back.
          saved = { ...this.#saved, ...body };
        }
        if (signal.aborted) return;
        if (!(await this.#sameSession(key, signal)) || signal.aborted) return;
        this.#fill(saved);
        this.announce(this.labels.addressSaved);
      } catch (error) {
        if (signal.aborted) return;
        this.announce(
          error instanceof PortalError && error.code === "invalid"
            ? this.labels.addressNotSaved
            : this.messageFor(error),
        );
      }
    };
  }

  /** The label key for a value the API would refuse, else null. */
  #rule(key: Key, value: string, max: number): string | null {
    if (key === "address1" && !value) return "address1Required";
    if (key === "country")
      return /^[A-Z]{2}$/.test(value) ? null : "countryRequired";
    if (value.length > max) {
      return max === 100 ? "addressTooLong" : "addressFieldTooLong";
    }
    return null;
  }
}

define("foxy-astro-default-address", FoxyDefaultAddress);
