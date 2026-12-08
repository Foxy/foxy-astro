import {
  CardEmbedError,
  mountCardEmbed,
  type CardEmbed,
} from "../client/card-embed";
import { PortalError, serverMessage } from "../client/errors";
import { define } from "./base";
import { FoxyFormElement, type Task } from "./form";
import { fill, text } from "./format";

/** The only origin the card form may be served from. */
const EMBED_ORIGIN = "https://embed.foxy.io";
/** Where the hosted card form lives when the page gives a template set. */
const EMBED_PAGE = `${EMBED_ORIGIN}/v1.html`;

const PATH = "/default_payment_method";

/**
 * The package's style tokens and the card form settings each one fills. The
 * form runs in its own document, so it needs the resolved values, not
 * references to the page's custom properties. No font is passed on: the
 * hosted form may load a named font from a third-party service.
 */
const STYLE_TOKENS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["--foxy-color-text", ["--lumo-body-text-color"]],
  ["--foxy-color-muted", ["--lumo-secondary-text-color"]],
  ["--foxy-color-surface", ["--lumo-base-color"]],
  [
    "--foxy-color-primary",
    ["--lumo-primary-color", "--lumo-primary-text-color"],
  ],
  ["--foxy-color-danger", ["--lumo-error-text-color"]],
  ["--foxy-radius", ["--lumo-border-radius-m"]],
  ["--foxy-space", ["--lumo-space-m"]],
];

interface PaymentMethodData {
  save_cc?: unknown;
  cc_type?: unknown;
  cc_number_masked?: unknown;
  cc_exp_month?: unknown;
  cc_exp_year?: unknown;
}

/** `MM/YY` for a month and year the API sent, or null when either is unusable. */
function expiry(monthValue: unknown, yearValue: unknown): string | null {
  const month = Number(text(monthValue));
  const year = text(yearValue).trim();
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!/^(?:[0-9]{2}|[0-9]{4})$/.test(year)) return null;
  return `${String(month).padStart(2, "0")}/${year.slice(-2)}`;
}

/**
 * The signed-in customer's saved card, with a way to replace or remove it.
 * Card details are typed into Foxy's hosted card form in an iframe; this
 * element only ever gets back a token, which it sends with the save and
 * keeps nowhere. Nothing is shown when signed out.
 */
export class FoxyPaymentMethod extends FoxyFormElement {
  protected readonly forms = ["card", "remove"] as const;
  /** Names the session whose card is on screen. */
  #key: string | null = null;
  /** Signal of the render run whose card is on screen. */
  #runSignal: AbortSignal | null = null;
  /** The connection the click listener is bound to. */
  #boundTo: AbortSignal | null = null;
  /** Whether the card on screen is known (loaded and shown). */
  #known = false;
  /** Whether the card on screen is a saved one. */
  #saved = false;
  #embed: CardEmbed | null = null;
  /** Whether the open card form has reported ready. */
  #ready = false;
  #warned = false;
  /** Whether the page's `embed-url` was refused. */
  #refused = false;
  /** Whether the "remove" question is on screen. */
  #confirming = false;

  override connectedCallback(): void {
    super.connectedCallback();
    const signal = this.connectionSignal;
    if (!signal || signal.aborted || this.#boundTo === signal) return;
    this.#boundTo = signal;
    this.addEventListener(
      "click",
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest('[data-foxy="update"]')) this.#open();
        else if (target?.closest('[data-foxy="cancel"]')) {
          this.#closeForm();
          this.announce("");
        } else if (target?.closest('[data-foxy="remove"]')) {
          this.#confirm(true);
        } else if (target?.closest('[data-foxy="remove-no"]')) {
          this.#confirm(false);
          this.field<HTMLElement>("remove")?.focus();
        }
      },
      { signal },
    );
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    // The iframe and its listeners go with the element.
    this.#closeForm();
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

    let method: PaymentMethodData | null;
    try {
      method = await this.#fetch(signal);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof PortalError && error.code === "unauthorized") {
        this.#expire();
        return;
      }
      if (!(error instanceof PortalError)) console.error(error);
      this.hidden = false;
      this.announce(this.labels.paymentLoadFailed);
      return;
    }
    if (signal.aborted) return;
    // The session may have changed in another tab while the request ran.
    if ((await this.client.sessionKey()) !== key) {
      if (!signal.aborted) this.#expire();
      return;
    }
    if (signal.aborted) return;
    this.#show(method);
    this.hidden = false;
  }

  /** The saved payment method; none when the store has none for the customer. */
  async #fetch(signal: AbortSignal): Promise<PaymentMethodData | null> {
    try {
      const method = await this.client.get<PaymentMethodData | undefined>(
        PATH,
        {
          fresh: true,
          signal,
        },
      );
      return method && typeof method === "object" ? method : {};
    } catch (error) {
      if (error instanceof PortalError && error.code === "not_found") return {};
      throw error;
    }
  }

  /** Clears everything on screen and hides the element. */
  #expire(): void {
    this.#clear();
    this.#key = null;
    this.hidden = true;
  }

  /** Closes the card form and removes the card and the messages. */
  #clear(): void {
    this.#closeForm();
    this.#show(null);
    this.announce("");
  }

  /** Shows `method`, or nothing of it when it is not known. */
  #show(method: PaymentMethodData | null): void {
    this.#known = method !== null;
    this.#saved = method?.save_cc === true;
    this.#confirm(false, false);
    const card = this.field<HTMLElement>("card");
    if (card) {
      card.textContent = method && this.#saved ? this.#summary(method) : "";
      card.hidden = !this.#saved;
    }
    const empty = this.field<HTMLElement>("empty");
    if (empty) empty.hidden = !this.#known || this.#saved;
    const remove = this.querySelector<HTMLElement>('[data-foxy-form="remove"]');
    if (remove) remove.hidden = !this.#saved;
    this.#syncUpdate();
    // A refused address is the page author's mistake; the customer is told
    // the card form is unavailable.
    if (method && this.#refused) this.announce(this.labels.cardFormLoadFailed);
  }

  /**
   * Shows or hides the "remove" question. Showing it moves focus to Cancel
   * and announces it.
   */
  #confirm(on: boolean, announce = true): void {
    this.#confirming = on && this.#saved;
    const question = this.field<HTMLElement>("remove-confirm");
    const remove = this.field<HTMLElement>("remove");
    if (question) question.hidden = !this.#confirming;
    if (remove) remove.hidden = this.#confirming;
    if (this.#confirming) {
      this.announce(this.labels.removeConfirm);
      this.field<HTMLElement>("remove-no")?.focus();
    } else if (announce) {
      this.announce("");
    }
  }

  #summary(method: PaymentMethodData): string {
    const labels = this.labels;
    const type =
      text(method.cc_type).trim().slice(0, 40) || labels.cardUnknownType;
    const masked =
      typeof method.cc_number_masked === "string"
        ? method.cc_number_masked
        : "";
    const last4 = masked.slice(-4);
    if (!last4) return type;
    const until = expiry(method.cc_exp_month, method.cc_exp_year);
    return fill(until ? labels.cardSummary : labels.cardSummaryNoExpiry, {
      type,
      last4,
      expiry: until ?? "",
    });
  }

  /** Shows "Update card" only when a card form can be offered and none is open. */
  #syncUpdate(): void {
    const update = this.field<HTMLElement>("update");
    if (!update) return;
    update.hidden = !this.#known || !this.#address() || this.#embed !== null;
    update.setAttribute("aria-expanded", String(this.#embed !== null));
  }

  /**
   * The address of the hosted card form, or null when none is set or the
   * page's `embed-url` is refused. The address receives what the customer
   * types, so it must be on the hosted origin, whatever its path or query.
   */
  #address(): URL | null {
    const custom = this.getAttribute("embed-url");
    this.#refused = false;
    if (custom) {
      let reason: string | null;
      try {
        const url = new URL(custom);
        if (url.protocol !== "https:") reason = "it is not an https address";
        else if (url.username || url.password) {
          reason = "it contains credentials";
        } else if (url.origin !== EMBED_ORIGIN) {
          reason = "it is not on the hosted card form's origin";
        } else return url;
      } catch {
        reason = "it is not a valid address";
      }
      this.#refused = true;
      if (!this.#warned) {
        this.#warned = true;
        console.warn(`<${this.localName}> refused its "embed-url": ${reason}.`);
      }
      return null;
    }
    const templateSet = this.getAttribute("template-set-id");
    if (!templateSet) return null;
    const url = new URL(EMBED_PAGE);
    url.searchParams.set("template_set_id", templateSet);
    return url;
  }

  /** The form's style: resolved values of the page's tokens, as text. */
  #style(): Record<string, string> {
    const computed = getComputedStyle(this);
    const style: Record<string, string> = {};
    for (const [token, keys] of STYLE_TOKENS) {
      const value = computed.getPropertyValue(token).trim();
      if (!value || value.length > 200 || value.includes("var(")) continue;
      for (const key of keys) style[key] = value;
    }
    return style;
  }

  /** Shows the hosted card form. */
  #open(): void {
    const run = this.#runSignal;
    const address = this.#address();
    const holder = this.field<HTMLElement>("embed");
    const card = this.querySelector<HTMLFormElement>('[data-foxy-form="card"]');
    if (!address || !run || run.aborted || this.flow || this.#embed) return;
    if (!holder || !card) return;
    this.announce("");
    const lang = document.documentElement.lang.trim();
    let embed: CardEmbed;
    try {
      embed = mountCardEmbed(holder, {
        url: address.href,
        title: this.labels.cardFormTitle,
        style: this.#style(),
        lang: lang || undefined,
      });
    } catch (error) {
      console.error(error);
      this.announce(this.labels.cardFormLoadFailed);
      return;
    }
    this.#embed = embed;
    this.#ready = false;
    // Pressing Enter in the card form sends it, like the Save button.
    embed.onSubmit = () => card.requestSubmit();
    card.hidden = false;
    this.#syncSave();
    this.#syncUpdate();
    this.announce(this.labels.cardFormLoading);
    // Readiness is per connection: a reloaded form is not ready until it says so.
    embed.onState = (state) => {
      if (this.#embed !== embed) return;
      if (state === "failed") {
        this.#closeForm();
        this.announce(this.labels.cardFormLoadFailed);
        return;
      }
      this.#ready = state === "ready";
      this.#syncSave();
      this.announce(state === "ready" ? "" : this.labels.cardFormLoading);
    };
  }

  /** Removes the card form, if any. */
  #closeForm(): void {
    const embed = this.#embed;
    this.#embed = null;
    this.#ready = false;
    if (embed) embed.onState = undefined;
    embed?.destroy();
    const card = this.querySelector<HTMLElement>('[data-foxy-form="card"]');
    if (card) card.hidden = true;
    this.field("embed")?.replaceChildren();
    this.#syncSave();
    this.#syncUpdate();
  }

  /**
   * While a card form is open, Save waits for it to be ready and for any
   * request in progress to finish.
   */
  #syncSave(): void {
    const save = this.field<HTMLButtonElement>("save");
    if (save) {
      save.disabled =
        this.#embed !== null && (!this.#ready || this.flow !== null);
    }
  }

  protected override setBusy(busy: boolean): void {
    super.setBusy(busy);
    if (!busy) this.#syncSave();
  }

  protected override taskFor(name: string): Task | null {
    if (name === "card") {
      const embed = this.#embed;
      if (!embed || !this.#ready) return null;
      this.announce("");
      return this.#task(
        async () => ({ cc_token: await embed.tokenize() }),
        "cardSaved",
        "cardNotSaved",
      );
    }
    if (name === "remove" && this.#saved && this.#confirming) {
      this.#confirm(false);
      return this.#task(
        async () => ({ save_cc: false }),
        "cardRemoved",
        "cardNotRemoved",
      );
    }
    return null;
  }

  /**
   * A change to the payment method. `prepare` builds the request body; for a
   * new card that is where the token is obtained, so it is used here and
   * nowhere else. The session is checked before and after each step, so
   * nothing is sent for, or shown to, another customer.
   */
  #task(
    prepare: () => Promise<Record<string, unknown>>,
    done: string,
    failed: string,
  ): Task {
    const run = this.#runSignal;
    const key = this.#key;
    return async (signal) => {
      try {
        if (!run || run.aborted || !(await this.#current(run, key))) return;
        const body = await prepare();
        if (signal.aborted || run.aborted) return;
        if (!(await this.#current(run, key))) return;
        // Not aborted on disconnect: aborting a PATCH does not undo it.
        await this.client.patch(PATH, body);
        if (signal.aborted || run.aborted) return;
        if (!(await this.#current(run, key))) return;
        await this.#reload(run, key, this.labels[done]);
      } catch (error) {
        if (!signal.aborted && !run?.aborted) this.#fail(error, failed);
      }
    };
  }

  /** Whether the session is still the one on screen; if not, clears and hides. */
  async #current(run: AbortSignal, key: string | null): Promise<boolean> {
    if ((await this.client.sessionKey()) === key) return true;
    if (!run.aborted) this.#expire();
    return false;
  }

  /** Shows the saved card after a successful change. */
  async #reload(
    run: AbortSignal,
    key: string | null,
    message: string,
  ): Promise<void> {
    let method: PaymentMethodData | null;
    try {
      method = await this.#fetch(run);
    } catch (error) {
      if (run.aborted) return;
      if (error instanceof PortalError && error.code === "unauthorized") {
        this.#expire();
        return;
      }
      // What is on screen is out of date: show none of it.
      this.#clear();
      this.announce(`${message} ${this.labels.paymentLoadFailed}`);
      return;
    }
    if (run.aborted || !(await this.#current(run, key)) || run.aborted) return;
    this.#closeForm();
    this.#show(method);
    this.announce(message);
  }

  /** Shows why a change failed: the server's own words for a 400. */
  #fail(error: unknown, failed: string): void {
    if (error instanceof CardEmbedError) {
      // "closed" means the form was taken down on purpose.
      if (error.kind !== "closed") this.announce(this.labels.cardNotAccepted);
      return;
    }
    if (error instanceof PortalError && error.status === 400) {
      this.announce(serverMessage(error) ?? this.labels[failed]);
      return;
    }
    this.announce(this.messageFor(error));
  }
}

define("foxy-astro-payment-method", FoxyPaymentMethod);
