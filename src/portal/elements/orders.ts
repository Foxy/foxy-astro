import { PortalError } from "../client/errors";
import { FoxyElement, define } from "./base";

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 300;

interface Transaction {
  id?: unknown;
  display_id?: unknown;
  transaction_date?: unknown;
  total_order?: unknown;
  currency_code?: unknown;
  status?: unknown;
  _links?: { "fx:receipt"?: { href?: unknown } };
}

interface Page {
  total_items?: unknown;
  returned_items?: unknown;
  _embedded?: { "fx:transactions"?: unknown };
}

/** A counter the API may send as a number or a numeric string. */
function count(value: unknown): number {
  const number = Number(value);
  return Number.isNaN(number) ? 0 : number;
}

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

/**
 * The signed-in customer's past orders, newest first, loaded a page at a
 * time. The page supplies a row template; this element clones it for each
 * order. Nothing is shown when signed out.
 */
export class FoxyOrders extends FoxyElement {
  /** Orders shown so far, which is where the next page starts. */
  #offset = 0;
  /** True while a request is in flight, the first page included. */
  #loading = false;
  /** Names the session whose orders are on screen. */
  #key: string | null = null;
  /** Signal of the render run whose rows are on screen. */
  #runSignal: AbortSignal | null = null;
  /** The connection the click listener is bound to. */
  #boundTo: AbortSignal | null = null;

  override connectedCallback(): void {
    super.connectedCallback();
    const signal = this.connectionSignal;
    if (!signal || signal.aborted || this.#boundTo === signal) return;
    this.#boundTo = signal;
    this.addEventListener(
      "click",
      (event) => {
        const more = this.field("more");
        const target = event.target as Node | null;
        if (more && target && more.contains(target)) void this.#more();
      },
      { signal },
    );
  }

  protected async render(): Promise<void> {
    const signal = this.signal;
    // Nothing of a previous run or customer stays on screen.
    this.#clear();
    this.#runSignal = signal;
    this.#offset = 0;
    this.#loading = true;
    this.#key = null;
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

    let page: Page;
    try {
      page = await this.#fetch(signal);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof PortalError && error.code === "unauthorized") {
        this.#expire();
        return;
      }
      if (!(error instanceof PortalError)) console.error(error);
      this.#loading = false;
      this.hidden = false;
      this.announce(this.labels.ordersLoadFailed);
      return;
    }
    if (signal.aborted) return;
    // The session may have changed in another tab while the request ran.
    if ((await this.client.sessionKey()) !== key) {
      if (!signal.aborted) this.#expire();
      return;
    }
    if (signal.aborted) return;
    this.#loading = false;
    this.#append(page);
    this.hidden = false;
  }

  /** Clears everything on screen and hides the element. */
  #expire(): void {
    this.#clear();
    this.#loading = false;
    this.#key = null;
    this.hidden = true;
  }

  #fetch(signal: AbortSignal): Promise<Page> {
    return this.client.get<Page>("/transactions", {
      query: {
        limit: String(this.#pageSize()),
        offset: String(this.#offset),
        order: "transaction_date desc",
      },
      // A cached page could disagree with the pages fetched around it.
      fresh: true,
      signal,
    });
  }

  #pageSize(): number {
    const size = Math.floor(Number(this.getAttribute("page-size")));
    if (Number.isNaN(size)) return DEFAULT_PAGE_SIZE;
    return Math.min(Math.max(size, 1), MAX_PAGE_SIZE);
  }

  async #more(): Promise<void> {
    const signal = this.#runSignal;
    const button = this.field<HTMLButtonElement>("more");
    if (this.#loading || !signal || signal.aborted) return;
    // Nothing more to load while the button is hidden.
    if (!button || button.hidden) return;
    this.#loading = true;
    button.disabled = true;
    this.announce("");
    const key = this.#key;
    try {
      if ((await this.client.sessionKey()) !== key) {
        if (!signal.aborted) this.#expire();
        return;
      }
      const page = await this.#fetch(signal);
      if (signal.aborted) return;
      if ((await this.client.sessionKey()) !== key) {
        if (!signal.aborted) this.#expire();
        return;
      }
      if (signal.aborted) return;
      this.#append(page);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof PortalError && error.code === "unauthorized") {
        this.#expire();
        return;
      }
      if (!(error instanceof PortalError)) console.error(error);
      this.announce(this.labels.ordersLoadFailed);
    }
    // An aborted run leaves the state to the render that aborted it.
    if (signal.aborted) return;
    this.#loading = false;
    button.disabled = false;
  }

  /** Removes every row and hides the empty state and the button. */
  #clear(): void {
    this.field("rows")?.replaceChildren();
    const empty = this.field<HTMLElement>("empty");
    if (empty) empty.hidden = true;
    const more = this.field<HTMLButtonElement>("more");
    if (more) {
      more.hidden = true;
      more.disabled = false;
    }
    this.announce("");
  }

  /** Adds the page's orders as rows and updates the button and empty state. */
  #append(page: Page): void {
    const list = page?._embedded?.["fx:transactions"];
    const orders = Array.isArray(list) ? (list as Transaction[]) : [];
    const rows = this.field<HTMLElement>("rows");
    const template = this.querySelector<HTMLTemplateElement>(
      'template[data-foxy="row"]',
    );
    if (rows && template) {
      for (const order of orders) rows.append(this.#row(template, order));
    }
    const start = this.#offset;
    this.#offset += orders.length;

    const empty = this.field<HTMLElement>("empty");
    if (empty) empty.hidden = this.#offset > 0;
    const more = this.field<HTMLButtonElement>("more");
    if (more) {
      // An empty page ends the list, whatever the totals claim.
      more.hidden = !(
        orders.length > 0 &&
        count(page?.returned_items) + start < count(page?.total_items)
      );
    }
  }

  #row(template: HTMLTemplateElement, order: Transaction): DocumentFragment {
    const row = template.content.cloneNode(true) as DocumentFragment;
    const slot = (name: string) =>
      row.querySelector<HTMLElement>(`[data-foxy-field="${name}"]`);

    const id = slot("id");
    if (id) id.textContent = text(order.display_id) || text(order.id);

    const date = slot("date");
    if (date) {
      const raw = text(order.transaction_date);
      const parsed = new Date(raw);
      if (raw && !Number.isNaN(parsed.getTime())) {
        date.textContent = this.#formatDate(parsed, raw);
        date.setAttribute("datetime", parsed.toISOString());
      } else {
        date.textContent = raw;
      }
    }

    const total = slot("total");
    if (total) total.textContent = this.#formatTotal(order);

    const status = slot("status");
    if (status) {
      status.textContent = text(order.status);
      if (!status.textContent) status.hidden = true;
    }

    const receipt = slot("receipt");
    if (receipt) {
      const url = webUrl(order._links?.["fx:receipt"]?.href);
      if (url) {
        receipt.setAttribute("href", url);
        if (receipt.hasAttribute("target")) {
          (receipt as HTMLAnchorElement).relList.add("noopener");
        }
        if (!receipt.textContent?.trim()) {
          receipt.textContent = this.labels.viewReceipt;
        }
      } else {
        receipt.remove();
      }
    }
    return row;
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

  #formatDate(date: Date, fallback: string): string {
    return (
      this.#intl((locale) => new Intl.DateTimeFormat(locale).format(date)) ??
      fallback
    );
  }

  #formatTotal(order: Transaction): string {
    const raw = order.total_order;
    if (raw === null || raw === undefined || raw === "") return "";
    const number = Number(raw);
    if (Number.isNaN(number)) return text(raw);
    const currency = text(order.currency_code);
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

define("foxy-astro-orders", FoxyOrders);
