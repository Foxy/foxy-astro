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
  #loading = false;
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
        const target = event.target as Element | null;
        if (target?.closest?.('[data-foxy="more"]')) void this.#more();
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
    this.#loading = false;
    if (!this.client.isSignedIn()) {
      this.hidden = true;
      return;
    }

    let page: Page;
    try {
      page = await this.#fetch(signal);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof PortalError && error.code === "unauthorized") {
        this.hidden = true;
        return;
      }
      if (!(error instanceof PortalError)) console.error(error);
      this.hidden = false;
      this.announce(this.labels.ordersLoadFailed);
      return;
    }
    if (signal.aborted || !this.client.isSignedIn()) return;
    this.#append(page);
    this.hidden = false;
  }

  #fetch(signal: AbortSignal): Promise<Page> {
    return this.client.get<Page>("/transactions", {
      query: {
        limit: String(this.#pageSize()),
        offset: String(this.#offset),
        order: "transaction_date desc",
      },
      signal,
    });
  }

  #pageSize(): number {
    const size = Math.floor(Number(this.getAttribute("page-size")));
    return size >= 1 ? Math.min(size, MAX_PAGE_SIZE) : DEFAULT_PAGE_SIZE;
  }

  async #more(): Promise<void> {
    const signal = this.#runSignal;
    if (this.#loading || !signal || signal.aborted) return;
    if (!this.client.isSignedIn()) return;
    this.#loading = true;
    const button = this.field<HTMLButtonElement>("more");
    if (button) button.disabled = true;
    this.announce("");
    try {
      const page = await this.#fetch(signal);
      if (signal.aborted || !this.client.isSignedIn()) return;
      this.#append(page);
    } catch (error) {
      if (signal.aborted) return;
      if (!(error instanceof PortalError)) console.error(error);
      this.announce(this.labels.ordersLoadFailed);
    }
    // An aborted run leaves the state to the render that aborted it.
    if (signal.aborted) return;
    this.#loading = false;
    if (button) button.disabled = false;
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
    if (status) status.textContent = text(order.status);

    const receipt = slot("receipt");
    if (receipt) {
      const url = webUrl(order._links?.["fx:receipt"]?.href);
      if (url) {
        receipt.setAttribute("href", url);
        if (!receipt.textContent?.trim()) {
          receipt.textContent = this.labels.viewReceipt;
        }
      } else {
        receipt.remove();
      }
    }
    return row;
  }

  #formatDate(date: Date, fallback: string): string {
    try {
      return new Intl.DateTimeFormat(
        document.documentElement.lang || undefined,
      ).format(date);
    } catch {
      return fallback;
    }
  }

  #formatTotal(order: Transaction): string {
    const raw = order.total_order;
    if (raw === null || raw === undefined || raw === "") return "";
    const number = Number(raw);
    if (Number.isNaN(number)) return text(raw);
    const currency = text(order.currency_code);
    if (currency) {
      try {
        return new Intl.NumberFormat(
          document.documentElement.lang || undefined,
          {
            style: "currency",
            currency,
          },
        ).format(number);
      } catch {
        // Falls through to the plain number.
      }
    }
    return String(number);
  }
}

define("foxy-astro-orders", FoxyOrders);
