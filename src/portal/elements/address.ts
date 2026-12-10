import { PortalError } from "../client/errors";
import type { Address } from "../client/types";
import { define } from "./base";
import { FoxyFormElement, type Rule, type Task } from "./form";

type Key = keyof Address;
type Values = Record<Key, string>;
/** An input, or one of the selects. */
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

/** A country from `GET /countries`. */
interface Country {
  name: string;
  regionsRequired: boolean;
}

/** The answer of `GET /countries` and `GET /regions`: entries keyed by code. */
interface Helper {
  values?: Record<string, { default?: string } & Record<string, unknown>> | [];
}

/**
 * One of the signed-in customer's default addresses, billing or shipping
 * (the `address-type` attribute), with a form to change it. The form is in
 * the page's HTML; this element fills it in, checks it and sends the
 * changed fields. Nothing is shown when signed out.
 *
 * A country `<select>` is filled from `GET /countries`. A region
 * `<select data-foxy="region-select">`, when present, replaces the region
 * text input for countries that have regions.
 */
export class FoxyDefaultAddress extends FoxyFormElement {
  protected readonly forms = ["address"] as const;
  /** The values last read from the API, to send only what changed. */
  #saved: Values = { ...EMPTY };
  /** Names the session whose address is on screen; null while none is. */
  #key: string | null = null;
  /** The store's countries by code, once loaded; null if not (yet) known. */
  #countries: Map<string, Country> | null = null;
  #countriesFailed = false;
  /** Whether the region select is the region control on screen. */
  #regionSelectShown = false;
  /** Number of region lists asked for, so only the latest one is shown. */
  #regionRuns = 0;

  constructor() {
    super();
    this.addEventListener("change", (event) => {
      const country = this.field("country");
      if (country && event.target === country) this.#countryChanged();
    });
  }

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
      if (this.#countrySelect() && !this.#countries) {
        await this.#loadCountries(signal);
      }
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
    await this.#showRegions(this.#saved.country, this.#saved.region, signal);
    if (signal.aborted || this.flow) return;
    this.#key = key;
    this.hidden = false;
    const content = this.field<HTMLElement>("content");
    if (content) content.hidden = false;
    this.announce(this.#countriesFailed ? this.labels.countriesLoadFailed : "");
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
    this.#regionSelectShown = false;
    // A region list asked for with the connection signal (a country change)
    // must not land after this: it would refill the cleared selects.
    this.#regionRuns++;
    for (const [hook] of FIELDS) {
      const control = this.field<Control>(hook);
      if (!control) continue;
      // A select's options are the previous customer's: none stay behind.
      if (control instanceof HTMLSelectElement) fillSelect(control, [], "");
      else control.value = "";
      this.fieldError(control, "");
    }
    const regionSelect = this.field<HTMLSelectElement>("region-select");
    if (regionSelect) {
      fillSelect(regionSelect, [], "");
      this.fieldError(regionSelect, "");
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

  /** The country control when it is a select, else null. */
  #countrySelect(): HTMLSelectElement | null {
    const control = this.field("country");
    return control instanceof HTMLSelectElement ? control : null;
  }

  /**
   * Reads the store's countries. A failure other than an ended session
   * leaves the list unknown and is announced; the form stays usable.
   */
  async #loadCountries(signal: AbortSignal): Promise<void> {
    try {
      const helper = await this.client.get<Helper>("/countries", { signal });
      const countries = new Map<string, Country>();
      for (const [code, value] of entries(helper)) {
        if (value.active === false) continue;
        countries.set(code, {
          name: typeof value.default === "string" ? value.default : code,
          regionsRequired: value.regions_required === true,
        });
      }
      this.#countries = countries;
      this.#countriesFailed = false;
    } catch (error) {
      if (signal.aborted) throw error;
      if (error instanceof PortalError && error.code === "unauthorized") {
        throw error;
      }
      this.#countriesFailed = true;
    }
  }

  #fill(address: Partial<Address>): void {
    const saved = { ...EMPTY };
    for (const [, key] of FIELDS) saved[key] = address[key] ?? "";
    this.#saved = saved;
    for (const [hook, key] of FIELDS) {
      const control = this.field<Control>(hook);
      if (!control) continue;
      if (control instanceof HTMLSelectElement && hook === "country") {
        this.#fillCountries(control, saved.country);
      } else {
        control.value = saved[key];
      }
    }
    this.#showSummary();
  }

  /** The store's countries by name, plus `selected` if the store has no such country. */
  #fillCountries(select: HTMLSelectElement, selected: string): void {
    const list = [...(this.#countries ?? new Map<string, Country>())]
      .map(([code, { name }]) => [code, name] as [string, string])
      .sort(([, a], [, b]) => a.localeCompare(b));
    if (selected && !this.#countries?.has(selected)) {
      list.push([selected, selected]);
    }
    fillSelect(select, list, selected);
  }

  /**
   * Shows the region select filled with `country`'s regions, or the text
   * input when the country has none, the list can't be read, or the page has
   * no region select. `region` is the value to show.
   */
  async #showRegions(
    country: string,
    region: string,
    signal: AbortSignal,
  ): Promise<void> {
    const select = this.field<HTMLSelectElement>("region-select");
    const text = this.field<HTMLInputElement>("region");
    if (text) text.value = region;
    if (!select) return;
    const run = ++this.#regionRuns;
    let list: [string, string][] = [];
    if (country) {
      try {
        const helper = await this.client.get<Helper>("/regions", {
          query: { country_code: country },
          signal,
        });
        list = entries(helper).map(([code, value]) => [
          code,
          typeof value.default === "string" ? value.default : code,
        ]);
      } catch {
        list = [];
      }
    }
    if (signal.aborted || run !== this.#regionRuns) return;
    if (list.length === 0) {
      fillSelect(select, [], "");
      this.#toggleRegion(false);
      return;
    }
    list.sort(([, a], [, b]) => a.localeCompare(b));
    if (region && !list.some(([code]) => code === region)) {
      list.push([region, region]);
    }
    fillSelect(select, list, region);
    this.#toggleRegion(true);
  }

  /** Shows the region select (or its wrapper) and hides the text input, or the reverse. */
  #toggleRegion(showSelect: boolean): void {
    this.#regionSelectShown = showSelect;
    const select =
      this.field<HTMLElement>("region-select-field") ??
      this.field<HTMLElement>("region-select");
    const text =
      this.field<HTMLElement>("region-field") ??
      this.field<HTMLElement>("region");
    if (select) select.hidden = !showSelect;
    if (text) text.hidden = showSelect;
    // An error belongs to the control that was showing when it was set, so
    // hiding a control clears its error. The control now showing keeps its:
    // it may still be invalid (an empty required select, newly filled).
    const hiddenControl = this.field<Control>(
      showSelect ? "region" : "region-select",
    );
    if (hiddenControl) this.fieldError(hiddenControl, "");
  }

  /** A new country: its region list, and no region chosen. */
  #countryChanged(): void {
    const country = this.field<Control>("country")?.value ?? "";
    // Cleared now, not when the new list arrives: a save in between must not
    // send the previous country's region with the new country.
    const select = this.field<HTMLSelectElement>("region-select");
    if (select) fillSelect(select, [], "");
    void this.#showRegions(country, "", this.connectionSignal);
  }

  /** The control the region is read from: the select when it is shown. */
  #regionControl(): Control | null {
    return this.#regionSelectShown
      ? this.field<HTMLSelectElement>("region-select")
      : this.field<HTMLInputElement>("region");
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
      this.#countries?.get(s.country)?.name ?? s.country,
    ]
      .filter(Boolean)
      .join("\n");
  }

  protected override taskFor(): Task | null {
    this.announce("");
    const values: Partial<Values> = {};
    const rules: Rule[] = [];
    for (const [hook, key, max] of FIELDS) {
      const control =
        hook === "region" ? this.#regionControl() : this.field<Control>(hook);
      if (!control) continue;
      let value = control.value.trim();
      if (key === "country") value = value.toUpperCase();
      values[key] = value;
      rules.push([control as HTMLInputElement, this.#rule(key, value, max)]);
    }
    if (
      this.#regionSelectShown &&
      values.country !== undefined &&
      this.#countries?.get(values.country)?.regionsRequired &&
      !values.region
    ) {
      const region = rules.find(
        ([control]) => control === this.#regionControl(),
      );
      if (region && !region[1]) region[1] = "regionRequired";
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
        await this.#showRegions(
          this.#saved.country,
          this.#saved.region,
          signal,
        );
        if (signal.aborted) return;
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
    if (key === "country") {
      return /^[A-Z]{2}$/.test(value) ? null : "countryRequired";
    }
    if (value.length > max) {
      return max === 100 ? "addressTooLong" : "addressFieldTooLong";
    }
    return null;
  }
}

/** The entries of a `/countries` or `/regions` answer; none for an empty list. */
function entries(
  helper: Helper,
): [string, { default?: string } & Record<string, unknown>][] {
  const values = helper.values;
  return values && !Array.isArray(values) ? Object.entries(values) : [];
}

/**
 * Replaces `select`'s options with an empty one and `list`, and selects
 * `value`. The empty option keeps the text the site gave it, such as
 * "Choose a country": an `<option value="">…</option>`, or a bare
 * `<option>…</option>` (whose value defaults to its text, so it has no
 * `value` attribute). Options a site puts in the select are replaced
 * either way; the first one's text is the only thing kept.
 */
function fillSelect(
  select: HTMLSelectElement,
  list: [value: string, text: string][],
  value: string,
): void {
  const first = select.options[0];
  const placeholder =
    first && (first.value === "" || !first.hasAttribute("value"))
      ? first.textContent
      : "";
  const options = [["", placeholder], ...list].map(([optionValue, text]) => {
    const option = document.createElement("option");
    option.value = optionValue;
    option.textContent = text;
    return option;
  });
  select.replaceChildren(...options);
  select.value = value;
}

define("foxy-astro-default-address", FoxyDefaultAddress);
