import { PortalError } from "../client/errors";
import {
  allowedFrequencies,
  dateBounds,
  formatDate,
  isDateAllowed,
  nextDateConstraints,
  type NextDateConstraints,
} from "../client/rules";
import { define } from "./base";
import { FoxyFormElement, type Task } from "./form";

interface Item {
  name?: unknown;
  quantity?: unknown;
}

interface Subscription {
  is_active?: unknown;
  frequency?: unknown;
  next_transaction_date?: unknown;
  end_date?: unknown;
  first_failed_transaction_date?: unknown;
  _links?: Record<string, { href?: unknown } | undefined>;
  _embedded?: {
    "fx:transaction_template"?: {
      total_order?: unknown;
      currency_code?: unknown;
      _embedded?: { "fx:items"?: unknown };
    };
  };
}

/** A subscription on screen: what the API sent and what the row can do. */
interface Entry {
  subscription: Subscription;
  /** The last segment of the subscription's own link, or null if unusable. */
  id: string | null;
}

/** The inline form that is open, in at most one row. */
interface Edit {
  row: HTMLElement;
  button: HTMLElement;
  form: HTMLFormElement;
  id: string;
  frequencies: string[];
  constraints: NextDateConstraints | boolean;
  savedFrequency: string;
  savedDate: string;
}

const UNITS: Record<string, string> = {
  d: "frequencyDay",
  w: "frequencyWeek",
  m: "frequencyMonth",
  y: "frequencyYear",
};

/** Text for a value, empty when it is missing. */
function text(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

/** The URL when it is a web address, otherwise null. */
function webUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** The date in a field the API sends, or null when it is missing or zeroed. */
function dateOf(value: unknown): Date | null {
  if (typeof value !== "string" || !value || value.startsWith("0000")) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Replaces `{name}` in `template` with the matching value. */
function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? values[key] : match,
  );
}

function idOf(subscription: Subscription): string | null {
  const href = subscription._links?.self?.href;
  if (typeof href !== "string") return null;
  try {
    const last = new URL(href).pathname.split("/").filter(Boolean).pop();
    return last && /^[0-9A-Za-z_-]+$/.test(last) ? last : null;
  } catch {
    return null;
  }
}

const isActive = (subscription: Subscription) =>
  subscription.is_active === true;

/**
 * The signed-in customer's subscriptions, active ones first. The page
 * supplies a row template and a form template; this element clones them.
 * The customer can change the frequency and the next payment date within the
 * store's rules. Nothing is shown when signed out.
 */
export class FoxySubscriptions extends FoxyFormElement {
  protected readonly forms = ["subscription"] as const;
  /** Names the session whose subscriptions are on screen. */
  #key: string | null = null;
  /** Signal of the render run whose rows are on screen. */
  #runSignal: AbortSignal | null = null;
  /** The connection the click listener is bound to. */
  #boundTo: AbortSignal | null = null;
  #entries = new WeakMap<Element, Entry>();
  #edit: Edit | null = null;
  /** Counts attempts to open a form, so only the latest one counts. */
  #opens = 0;

  override connectedCallback(): void {
    super.connectedCallback();
    const signal = this.connectionSignal;
    if (!signal || signal.aborted || this.#boundTo === signal) return;
    this.#boundTo = signal;
    this.addEventListener(
      "click",
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        const edit = target?.closest<HTMLElement>('[data-foxy-field="edit"]');
        if (edit && this.contains(edit)) {
          void this.#toggle(edit);
          return;
        }
        if (target?.closest('[data-foxy="edit-close"]')) this.#close();
      },
      { signal },
    );
  }

  protected async render(): Promise<void> {
    const signal = this.signal;
    // Nothing of a previous run or customer stays on screen.
    this.#clear();
    this.#runSignal = signal;
    this.#key = null;
    // A save in progress decides what comes next; look again once it is done.
    while (this.flow) await this.flow;
    if (signal.aborted) return;
    if (!this.client.isSignedIn()) {
      this.#expire();
      return;
    }
    const key = await this.client.sessionKey();
    if (signal.aborted) return;
    if (!key) {
      this.#expire();
      return;
    }
    this.#key = key;

    let list: Subscription[];
    try {
      list = await this.#fetch(signal);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof PortalError && error.code === "unauthorized") {
        this.#expire();
        return;
      }
      if (!(error instanceof PortalError)) console.error(error);
      this.hidden = false;
      this.announce(this.labels.subscriptionsLoadFailed);
      return;
    }
    if (signal.aborted) return;
    // The session may have changed in another tab while the request ran.
    if ((await this.client.sessionKey()) !== key) {
      if (!signal.aborted) this.#expire();
      return;
    }
    if (signal.aborted) return;
    this.#show(list);
    this.hidden = false;
  }

  /** Clears everything on screen and hides the element. */
  #expire(): void {
    this.#clear();
    this.#key = null;
    this.hidden = true;
  }

  /** Removes every row, the open form and the messages. */
  #clear(): void {
    this.field("rows")?.replaceChildren();
    this.#edit = null;
    this.#opens++;
    const empty = this.field<HTMLElement>("empty");
    if (empty) empty.hidden = true;
    this.announce("");
  }

  async #fetch(signal: AbortSignal): Promise<Subscription[]> {
    const page = await this.client.get<{
      _embedded?: { "fx:subscriptions"?: unknown };
    }>("/subscriptions", {
      query: { zoom: "transaction_template:items" },
      fresh: true,
      signal,
    });
    const list = page?._embedded?.["fx:subscriptions"];
    return Array.isArray(list)
      ? (list as unknown[]).filter(
          (item): item is Subscription => !!item && typeof item === "object",
        )
      : [];
  }

  /** Replaces the rows with `list`, active subscriptions first. */
  #show(list: Subscription[]): void {
    const rows = this.field<HTMLElement>("rows");
    rows?.replaceChildren();
    this.#edit = null;
    const template = this.querySelector<HTMLTemplateElement>(
      'template[data-foxy="row"]',
    );
    const sorted = [...list].sort(
      (a, b) => Number(isActive(b)) - Number(isActive(a)),
    );
    if (rows && template) {
      for (const subscription of sorted) {
        rows.append(this.#row(template, subscription));
      }
    }
    const empty = this.field<HTMLElement>("empty");
    if (empty) empty.hidden = sorted.length > 0;
  }

  #row(
    template: HTMLTemplateElement,
    subscription: Subscription,
  ): DocumentFragment {
    const row = template.content.cloneNode(true) as DocumentFragment;
    const slot = (name: string) =>
      row.querySelector<HTMLElement>(`[data-foxy-field="${name}"]`);
    const labels = this.labels;
    const active = isActive(subscription);
    const ended = dateOf(subscription.end_date);
    const id = idOf(subscription);
    const root = row.firstElementChild;
    if (root) this.#entries.set(root, { subscription, id });

    const items = slot("items");
    if (items) {
      const embedded = subscription._embedded?.["fx:transaction_template"];
      const list = embedded?._embedded?.["fx:items"];
      const shown = Array.isArray(list) ? (list as Item[]) : [];
      for (const item of shown) {
        if (!item || typeof item !== "object") continue;
        const li = document.createElement("li");
        li.textContent = fill(labels.subscriptionItem, {
          quantity: text(item.quantity),
          name: text(item.name),
        });
        items.append(li);
      }
      if (shown.length === 0) items.hidden = true;
    }

    const status = slot("status");
    if (status) {
      status.textContent = !active
        ? labels.subscriptionInactive
        : dateOf(subscription.first_failed_transaction_date)
          ? labels.subscriptionPaymentFailed
          : ended
            ? fill(labels.subscriptionEnds, { date: this.#formatDate(ended) })
            : labels.subscriptionActive;
    }

    const frequency = slot("frequency");
    if (frequency) {
      frequency.textContent = this.#formatFrequency(
        text(subscription.frequency),
      );
    }

    const next = slot("next-date");
    const nextDate = dateOf(subscription.next_transaction_date);
    const nextValue = slot("next-date-value");
    if (next) {
      if (active && nextDate) {
        if (nextValue) {
          nextValue.textContent = this.#formatDate(nextDate);
          nextValue.setAttribute("datetime", formatDate(nextDate));
        }
      } else {
        next.hidden = true;
      }
    }

    const total = slot("total");
    if (total) {
      const formatted = this.#formatTotal(subscription);
      const value = slot("total-value");
      if (value) value.textContent = formatted;
      if (!formatted) total.hidden = true;
    }

    const links = subscription._links;
    const billing = webUrl(links?.["fx:sub_token_url"]?.href);
    this.#link(slot("billing"), billing, "updateBilling");
    let cancel: string | null = null;
    if (billing && active && !ended) {
      const url = new URL(billing);
      url.searchParams.set("sub_cancel", "true");
      cancel = url.href;
    }
    this.#link(slot("cancel"), cancel, "cancelSubscription");
    this.#link(
      slot("modify"),
      webUrl(links?.["fx:sub_modification_url"]?.href),
      "changeItems",
    );

    const edit = slot("edit");
    if (edit) {
      if (active && id) edit.setAttribute("aria-expanded", "false");
      else edit.remove();
    }
    return row;
  }

  /** Points `anchor` at `url`, or removes it when there is none. */
  #link(
    anchor: HTMLElement | null,
    url: string | null,
    labelKey: string,
  ): void {
    if (!anchor) return;
    if (!url) {
      anchor.remove();
      return;
    }
    anchor.setAttribute("href", url);
    if (anchor.hasAttribute("target")) {
      (anchor as HTMLAnchorElement).relList.add("noopener");
    }
    if (!anchor.textContent?.trim()) {
      anchor.textContent = this.labels[labelKey];
    }
  }

  /** Opens the form of the button's row, or closes it when it is open. */
  async #toggle(button: HTMLElement): Promise<void> {
    const rows = this.field<HTMLElement>("rows");
    let row: HTMLElement | null = button;
    while (row && row.parentElement !== rows) row = row.parentElement;
    const entry = row ? this.#entries.get(row) : undefined;
    const run = this.#runSignal;
    if (!row || !entry?.id || !run || run.aborted || this.flow) return;
    if (this.#edit?.row === row) {
      this.#close();
      return;
    }
    const id = entry.id;
    const open = ++this.#opens;
    this.#close();
    this.announce("");

    const current = () => open === this.#opens && !run.aborted;
    let frequencies: string[];
    let constraints: NextDateConstraints | boolean;
    try {
      const settings = await this.client.settings();
      frequencies = await allowedFrequencies(settings, entry.subscription);
      constraints = await nextDateConstraints(settings, entry.subscription);
    } catch (error) {
      if (current()) this.announce(this.messageFor(error));
      return;
    }
    if (!current() || !row.isConnected) return;
    // The session may have changed in another tab while the rules loaded.
    if ((await this.client.sessionKey()) !== this.#key) {
      if (!run.aborted) this.#expire();
      return;
    }
    if (!current() || !row.isConnected) return;
    if (frequencies.length === 0 && constraints === false) {
      this.announce(this.labels.subscriptionNotEditable);
      return;
    }

    const form = this.#form(entry.subscription, frequencies, constraints);
    if (!form) return;
    const container =
      row.querySelector<HTMLElement>('[data-foxy-field="edit-form"]') ?? row;
    container.append(form.element);
    button.setAttribute("aria-expanded", "true");
    this.#edit = {
      row,
      button,
      form: form.element,
      id,
      frequencies,
      constraints,
      ...form.saved,
    };
    form.focus?.focus();
  }

  /** The form for one subscription, with the fields the rules allow. */
  #form(
    subscription: Subscription,
    frequencies: string[],
    constraints: NextDateConstraints | boolean,
  ): {
    element: HTMLFormElement;
    saved: { savedFrequency: string; savedDate: string };
    focus: HTMLElement | null;
  } | null {
    const template = this.querySelector<HTMLTemplateElement>(
      'template[data-foxy="edit-form"]',
    );
    const fragment = template?.content.cloneNode(true) as
      DocumentFragment | undefined;
    const element = fragment?.querySelector("form");
    if (!fragment || !element) return null;
    const part = <T extends HTMLElement>(name: string) =>
      element.querySelector<T>(`[data-foxy="${name}"]`);

    const savedFrequency = text(subscription.frequency);
    const select = part<HTMLSelectElement>("frequency");
    if (select && frequencies.length > 0) {
      // The current frequency stays visible even when the rules no longer list it.
      const values = frequencies.includes(savedFrequency)
        ? frequencies
        : [savedFrequency, ...frequencies];
      for (const value of values) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = this.#formatFrequency(value);
        select.append(option);
      }
      select.value = savedFrequency;
      part("frequency-label")?.setAttribute(
        "for",
        (select.id = "foxy-subscription-frequency"),
      );
    } else {
      part("frequency-field")?.remove();
    }

    const saved = dateOf(subscription.next_transaction_date);
    const savedDate = saved ? formatDate(saved) : "";
    const date = part<HTMLInputElement>("next-date");
    if (date && constraints !== false) {
      date.value = savedDate;
      if (typeof constraints === "object") {
        const { min, max } = dateBounds(constraints);
        if (min) date.min = min;
        if (max) date.max = max;
      }
      part("next-date-label")?.setAttribute(
        "for",
        (date.id = "foxy-subscription-next-date"),
      );
    } else {
      part("next-date-field")?.remove();
    }

    return {
      element,
      saved: { savedFrequency, savedDate },
      focus:
        frequencies.length > 0 ? select : constraints !== false ? date : null,
    };
  }

  /** Closes the open form, if any. */
  #close(): void {
    const edit = this.#edit;
    if (!edit) return;
    edit.form.remove();
    edit.button.setAttribute("aria-expanded", "false");
    this.#edit = null;
  }

  protected override taskFor(name: string): Task | null {
    const edit = this.#edit;
    if (name !== "subscription" || !edit || !edit.form.isConnected) {
      return null;
    }
    this.announce("");
    const labels = this.labels;
    const select = edit.form.querySelector<HTMLSelectElement>(
      '[data-foxy="frequency"]',
    );
    const date = edit.form.querySelector<HTMLInputElement>(
      '[data-foxy="next-date"]',
    );

    const body: Record<string, string> = {};
    let frequencyKey: string | null = null;
    if (select && select.value !== edit.savedFrequency) {
      if (edit.frequencies.includes(select.value)) {
        body.frequency = select.value;
      } else {
        frequencyKey = "frequencyNotAllowed";
      }
    }
    if (select) {
      this.fieldError(select, frequencyKey ? labels[frequencyKey] : "");
    }

    let dateKey: string | null = null;
    if (date && date.value !== edit.savedDate) {
      const limits = edit.constraints === true ? {} : edit.constraints;
      if (!date.value) dateKey = "dateRequired";
      else if (!limits || !isDateAllowed(date.value, limits)) {
        dateKey = "dateNotAllowed";
      } else body.next_transaction_date = date.value;
    }
    if (date && !this.check([[date, dateKey]])) return null;
    if (frequencyKey && select) {
      select.focus();
      this.announce(labels[frequencyKey]);
      return null;
    }
    if (Object.keys(body).length === 0) {
      this.announce(labels.nothingToSave);
      return null;
    }

    const run = this.#runSignal;
    const key = this.#key;
    const path = `/subscriptions/${encodeURIComponent(edit.id)}`;
    return async (signal) => {
      try {
        if (!run || run.aborted) return;
        if ((await this.client.sessionKey()) !== key) {
          if (!run.aborted) this.#expire();
          return;
        }
        // Not aborted on disconnect: aborting a PATCH does not undo it.
        await this.client.patch(path, body);
        if (signal.aborted || run.aborted) return;
        if ((await this.client.sessionKey()) !== key) {
          this.#expire();
          return;
        }
        await this.#reload(run, key);
      } catch (error) {
        if (!signal.aborted && !run?.aborted) this.#fail(error);
      }
    };
  }

  /** Shows the saved subscriptions after a successful change. */
  async #reload(run: AbortSignal, key: string | null): Promise<void> {
    let list: Subscription[];
    try {
      list = await this.#fetch(run);
    } catch (error) {
      if (run.aborted) return;
      if (error instanceof PortalError && error.code === "unauthorized") {
        this.#expire();
        return;
      }
      this.#close();
      this.announce(
        `${this.labels.subscriptionSaved} ${this.labels.subscriptionsLoadFailed}`,
      );
      return;
    }
    if (run.aborted) return;
    if ((await this.client.sessionKey()) !== key) {
      if (!run.aborted) this.#expire();
      return;
    }
    if (run.aborted) return;
    this.#show(list);
    this.announce(this.labels.subscriptionSaved);
  }

  /** Shows why a change was refused: the server's own words for a 400. */
  #fail(error: unknown): void {
    if (error instanceof PortalError && error.status === 400) {
      const generic = `Request failed with HTTP ${error.status}.`;
      this.announce(
        error.message && error.message !== generic
          ? error.message
          : this.labels.subscriptionNotSaved,
      );
      return;
    }
    this.announce(this.messageFor(error));
  }

  #formatFrequency(raw: string): string {
    const labels = this.labels;
    if (raw === ".5m") return labels.frequencyTwiceMonth ?? raw;
    const match = /^([0-9]{1,3})([ymwd])$/.exec(raw);
    if (!match) return raw;
    const count = Number(match[1]);
    const key = UNITS[match[2]] + (count === 1 ? "" : "s");
    const template = labels[key];
    return typeof template === "string"
      ? fill(template, { count: String(count) })
      : raw;
  }

  /** Formats with the page's language, or the default one if that is invalid. */
  #intl<T>(make: (locale: string | undefined) => T): T | null {
    const lang = document.documentElement.lang || undefined;
    for (const locale of lang ? [lang, undefined] : [undefined]) {
      try {
        return make(locale);
      } catch {
        // Tries the next locale.
      }
    }
    return null;
  }

  /** The calendar date in the customer's own time zone. */
  #formatDate(date: Date): string {
    return (
      this.#intl((locale) => new Intl.DateTimeFormat(locale).format(date)) ??
      formatDate(date)
    );
  }

  #formatTotal(subscription: Subscription): string {
    const template = subscription._embedded?.["fx:transaction_template"];
    const raw = template?.total_order;
    if (raw === null || raw === undefined || raw === "") return "";
    const number = Number(raw);
    if (Number.isNaN(number)) return text(raw);
    const currency = text(template?.currency_code);
    const formatted = currency
      ? this.#intl((locale) =>
          new Intl.NumberFormat(locale, { style: "currency", currency }).format(
            number,
          ),
        )
      : null;
    return formatted ?? String(number);
  }
}

define("foxy-astro-subscriptions", FoxySubscriptions);
