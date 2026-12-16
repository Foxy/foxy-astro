import { PortalError, serverMessage } from "../client/errors";
import {
  allowedFrequencies,
  dateBounds,
  isDateAllowed,
  nextDateConstraints,
  type NextDateConstraints,
} from "../client/rules";
import { define } from "./base";
import { FoxyFormElement, type Task } from "./form";
import {
  count,
  fill,
  formatDate,
  formatTotal,
  setLink,
  text,
  webUrl,
} from "./format";

/** Subscriptions asked for per request. */
const PAGE_SIZE = 100;
/** The most subscriptions shown, and the most requests made to get them. */
const MAX_SUBSCRIPTIONS = 300;
const MAX_REQUESTS = 10;
/** How long a click on a hosted link waits for a fresh link before it uses the one on the page. */
const LINK_TIMEOUT_MS = 10_000;

/**
 * The hosted pages a row links to. Each has the link the page shows, which
 * works without the portal session, and the one that opens the subscription
 * straight away for the signed-in customer. The second expires soon after
 * the API sends it, so it is fetched when the link is clicked.
 */
const HOSTED = {
  billing: { shown: "fx:sub_token_url", direct: "fx:sub_access_url" },
  cancel: { shown: "fx:sub_token_url", direct: "fx:sub_access_url" },
  modify: {
    shown: "fx:sub_modification_url",
    direct: "fx:sub_access_modification_url",
  },
} as const;
type Hosted = keyof typeof HOSTED;

const HOSTED_SELECTOR = Object.keys(HOSTED)
  .map((name) => `a[href][data-foxy-field="${name}"]`)
  .join(", ");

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

/**
 * The calendar date at the start of a date-time the API sends (`YYYY-MM-DD`),
 * exactly as written. The API gives dates in the store's own zone, so the
 * text is not parsed as a moment in time: that would move the date for
 * customers in other zones. Null when missing or zeroed.
 */
function calendarDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})/.exec(value);
  if (!match) return null;
  const [year, month, day] = [match[1], match[2], match[3]].map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

/** What the subscriptions request produced. */
interface Loaded {
  list: Subscription[];
  /** True when more subscriptions exist than were loaded. */
  truncated: boolean;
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
 * The URL of a hosted page for `subscription`: the link shown on the page, or
 * with `direct` the one that opens the subscription straight away. The cancel
 * page is the billing page with `sub_cancel=true`. Null when the link is
 * missing or not a web address.
 */
function hostedUrl(
  subscription: Subscription,
  name: Hosted,
  direct: boolean,
): string | null {
  const rel = direct ? HOSTED[name].direct : HOSTED[name].shown;
  const href = webUrl(subscription._links?.[rel]?.href);
  if (!href || name !== "cancel") return href;
  const url = new URL(href);
  url.searchParams.set("sub_cancel", "true");
  return url.href;
}

/** True for a plain primary-button click, which the page may handle itself. */
const isPlainClick = (event: MouseEvent) =>
  !event.defaultPrevented &&
  event.button === 0 &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.shiftKey &&
  !event.altKey;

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
  /** True while a click on a hosted link fetches its fresh URL. */
  #following = false;

  override connectedCallback(): void {
    super.connectedCallback();
    const signal = this.connectionSignal;
    if (!signal || signal.aborted || this.#boundTo === signal) return;
    this.#boundTo = signal;
    this.addEventListener(
      "click",
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        const link = target?.closest<HTMLAnchorElement>(HOSTED_SELECTOR);
        if (link && this.contains(link)) {
          this.#follow(event, link);
          return;
        }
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

    let loaded: Loaded | null;
    try {
      loaded = await this.#fetch(signal, key);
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
    // The session may have changed in another tab while the requests ran.
    if (!loaded || (await this.client.sessionKey()) !== key) {
      if (!signal.aborted) this.#expire();
      return;
    }
    if (signal.aborted) return;
    this.#show(loaded.list);
    this.hidden = false;
    if (loaded.truncated) this.announce(this.#truncated(loaded.list.length));
  }

  #truncated(shown: number): string {
    return fill(this.labels.subscriptionsTruncated, { count: String(shown) });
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

  /**
   * Loads the subscriptions a page at a time, following `offset` until the
   * reported total is reached, a page comes back empty, or the caps are hit.
   * Null when the session changed or the run ended between pages.
   */
  async #fetch(
    signal: AbortSignal,
    key: string | null,
  ): Promise<Loaded | null> {
    const list: Subscription[] = [];
    for (let requests = 0; requests < MAX_REQUESTS; requests++) {
      if (requests > 0) {
        if ((await this.client.sessionKey()) !== key || signal.aborted) {
          return null;
        }
      }
      const page = await this.client.get<{
        total_items?: unknown;
        _embedded?: { "fx:subscriptions"?: unknown };
      }>("/subscriptions", {
        query: {
          zoom: "transaction_template:items",
          limit: String(Math.min(PAGE_SIZE, MAX_SUBSCRIPTIONS - list.length)),
          offset: String(list.length),
        },
        fresh: true,
        signal,
      });
      const embedded = page?._embedded?.["fx:subscriptions"];
      const items = Array.isArray(embedded)
        ? (embedded as unknown[]).filter(
            (item): item is Subscription => !!item && typeof item === "object",
          )
        : [];
      list.push(...items);
      if (items.length === 0 || list.length >= count(page?.total_items)) {
        return { list, truncated: false };
      }
      if (list.length >= MAX_SUBSCRIPTIONS) return { list, truncated: true };
    }
    return { list, truncated: true };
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
    const ended = calendarDate(subscription.end_date);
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
        : calendarDate(subscription.first_failed_transaction_date)
          ? labels.subscriptionPaymentFailed
          : ended
            ? fill(labels.subscriptionEnds, { date: formatCalendar(ended) })
            : labels.subscriptionActive;
    }

    const frequency = slot("frequency");
    if (frequency) {
      frequency.textContent = this.#formatFrequency(
        text(subscription.frequency),
      );
    }

    const next = slot("next-date");
    const nextDate = calendarDate(subscription.next_transaction_date);
    const nextValue = slot("next-date-value");
    if (next) {
      if (active && nextDate) {
        if (nextValue) {
          nextValue.textContent = formatCalendar(nextDate);
          nextValue.setAttribute("datetime", nextDate);
        }
      } else {
        next.hidden = true;
      }
    }

    const total = slot("total");
    if (total) {
      const template = subscription._embedded?.["fx:transaction_template"];
      const formatted = formatTotal(
        template?.total_order,
        template?.currency_code,
      );
      const value = slot("total-value");
      if (value) value.textContent = formatted;
      if (!formatted) total.hidden = true;
    }

    setLink(
      slot("billing"),
      hostedUrl(subscription, "billing", false),
      labels.updateBilling,
    );
    setLink(
      slot("cancel"),
      active && !ended ? hostedUrl(subscription, "cancel", false) : null,
      labels.cancelSubscription,
    );
    setLink(
      slot("modify"),
      hostedUrl(subscription, "modify", false),
      labels.changeItems,
    );

    const edit = slot("edit");
    if (edit) {
      if (active && id) edit.setAttribute("aria-expanded", "false");
      else edit.remove();
    }
    return row;
  }

  /** The row that holds `element`, and what it shows. */
  #rowOf(element: HTMLElement): {
    row: HTMLElement | null;
    entry: Entry | undefined;
  } {
    const rows = this.field<HTMLElement>("rows");
    let row: HTMLElement | null = element;
    while (row && row.parentElement !== rows) row = row.parentElement;
    return { row, entry: row ? this.#entries.get(row) : undefined };
  }

  /**
   * Opens a hosted page with a link fetched now, which opens the subscription
   * for the signed-in customer without asking for their email. Only a plain
   * click is handled; any other keeps the link's own `href`, which is also
   * used when the fresh link cannot be had. A link with a `target` opens its
   * window during the click, so that popup blockers allow it.
   */
  #follow(event: MouseEvent, link: HTMLAnchorElement): void {
    if (!isPlainClick(event) || link.hasAttribute("download")) return;
    const name = link.getAttribute("data-foxy-field") as Hosted;
    const fallback = link.href;
    const { entry } = this.#rowOf(link);
    const target = link.target.trim().toLowerCase();
    // These targets name the current page or its frames: left as they are.
    if (!entry?.id || target === "_top" || target === "_parent") return;
    if (this.#following) {
      event.preventDefault();
      return;
    }
    let opened: Window | null = null;
    if (target && target !== "_self") {
      opened = window.open("", link.target);
      if (!opened) return;
      opened.opener = null;
    }
    event.preventDefault();
    this.#following = true;
    const connection = this.connectionSignal;
    void this.#directUrl(entry, name)
      .then((url) => url ?? fallback)
      .finally(() => {
        this.#following = false;
      })
      .then((url) => {
        if (opened) {
          if (!opened.closed) opened.location.href = url;
        } else if (!connection.aborted) {
          // A page that removed the list meanwhile has moved on.
          location.assign(url);
        }
      });
  }

  /**
   * The subscription's link to `name` that opens it straight away, fetched
   * now. Null when the session changed, the request fails or takes too long,
   * the element is disconnected, or the response has no such link.
   */
  async #directUrl(entry: Entry, name: Hosted): Promise<string | null> {
    const connection = this.connectionSignal;
    const controller = new AbortController();
    const stop = () => controller.abort();
    const timer = setTimeout(stop, LINK_TIMEOUT_MS);
    connection.addEventListener("abort", stop, { once: true });
    try {
      if (connection.aborted || !entry.id) return null;
      if ((await this.client.sessionKey()) !== this.#key) return null;
      if (controller.signal.aborted) return null;
      const fresh = await this.client.get<Subscription>(
        `/subscriptions/${encodeURIComponent(entry.id)}`,
        { fresh: true, signal: controller.signal },
      );
      if (controller.signal.aborted || !fresh || typeof fresh !== "object") {
        return null;
      }
      return hostedUrl(fresh, name, true);
    } catch {
      // The link on the page still works: it is used instead.
      return null;
    } finally {
      clearTimeout(timer);
      connection.removeEventListener("abort", stop);
    }
  }

  /** Opens the form of the button's row, or closes it when it is open. */
  async #toggle(button: HTMLElement): Promise<void> {
    const { row, entry } = this.#rowOf(button);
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

    const savedDate = calendarDate(subscription.next_transaction_date) ?? "";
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
    let loaded: Loaded | null;
    try {
      loaded = await this.#fetch(run, key);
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
    if (!loaded || (await this.client.sessionKey()) !== key) {
      if (!run.aborted) this.#expire();
      return;
    }
    if (run.aborted) return;
    this.#show(loaded.list);
    this.announce(
      loaded.truncated
        ? `${this.labels.subscriptionSaved} ${this.#truncated(loaded.list.length)}`
        : this.labels.subscriptionSaved,
    );
  }

  /** Shows why a change was refused: the server's own words for a 400. */
  #fail(error: unknown): void {
    if (error instanceof PortalError && error.status === 400) {
      this.announce(serverMessage(error) ?? this.labels.subscriptionNotSaved);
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
}

/**
 * A `YYYY-MM-DD` calendar date in the page's language. It is formatted in
 * UTC so that the day shown is the day written, whatever the browser's zone.
 */
function formatCalendar(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return formatDate(new Date(Date.UTC(year, month - 1, day)), date, "UTC");
}

define("foxy-astro-subscriptions", FoxySubscriptions);
