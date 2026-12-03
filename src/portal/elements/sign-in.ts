import { PortalError } from "../client/errors";
import { FoxyElement, define } from "./base";
import { navigate, redirectTarget } from "./redirect";

/**
 * `sessionStorage` key that holds the session key (a digest, never the token)
 * of the session whose forced password reset is still pending.
 */
const RESET_FLAG = "foxy.portal.reset";
const MAX_PASSWORD_LENGTH = 50;

type View = "signin" | "forgot" | "reset";
/** A validated submit, ready to send. Gets the signal of its connection. */
type Task = (signal: AbortSignal) => Promise<void>;
type Rule = [input: HTMLInputElement, labelKey: string | null];

function storedResetKey(): string | null {
  try {
    return globalThis.sessionStorage?.getItem(RESET_FLAG) ?? null;
  } catch {
    return null;
  }
}

function storeResetKey(key: string | null): void {
  try {
    if (key) globalThis.sessionStorage?.setItem(RESET_FLAG, key);
    else globalThis.sessionStorage?.removeItem(RESET_FLAG);
  } catch {
    // Storage blocked: the element's own #resetKey still holds the reset
    // until the page reloads.
  }
}

function passwordRule(value: string): string | null {
  if (!value) return "passwordRequired";
  if (value.length > MAX_PASSWORD_LENGTH) return "passwordTooLong";
  return null;
}

/**
 * Sign-in form with a "forgot password" view and the "set a new password"
 * view that follows a sign-in with a temporary password. The three views are
 * in the page's HTML; this element only switches between them.
 */
export class FoxySignIn extends FoxyElement {
  /**
   * The password typed at sign-in while a forced reset is pending, sent as
   * `password_old`. Kept in this field only: never stored or rendered.
   */
  #temporary: string | null = null;
  /**
   * Session key of the session whose forced reset is pending. Kept alongside
   * the stored flag, so a blocked `sessionStorage` cannot skip the reset.
   */
  #resetKey: string | null = null;
  /** The submit in progress. Renders wait for it, so they cannot act mid-flow. */
  #flow: Promise<void> | null = null;
  /** Set once navigation has started; the element then stays as it is. */
  #leaving = false;

  constructor() {
    super();
    this.addEventListener("submit", (event) => {
      const form =
        event.target instanceof Element ? event.target.closest("form") : null;
      const name = form?.getAttribute("data-foxy-form");
      if (name !== "signin" && name !== "forgot" && name !== "reset") return;
      // Never let the browser submit the form, which would send the password
      // to the page's own URL.
      event.preventDefault();
      // Write requests are deliberately not aborted on disconnect: aborting a
      // POST does not undo it. Their results are ignored instead.
      this.#submit(name);
    });
    this.addEventListener("click", (event) => {
      const button =
        event.target instanceof Element
          ? event.target.closest("[data-foxy-action]")
          : null;
      if (!button || this.#flow || !this.isConnected) return;
      const action = button.getAttribute("data-foxy-action");
      if (action === "forgot") this.#openForgot();
      else if (action === "back") this.#show("signin");
      else if (action === "skip") this.#skipReset();
    });
  }

  protected override reveal(): void {
    // Stay cloaked while leaving, so the form does not flash before the page changes.
    if (!this.#leaving) super.reveal();
  }

  protected async render(): Promise<void> {
    const signal = this.signal;
    // A submit in progress decides what comes next; look again once it is done.
    while (this.#flow) await this.#flow;
    if (signal.aborted || this.#leaving) return;
    const key = await this.client.sessionKey();
    // A submit that started meanwhile decides instead.
    if (signal.aborted || this.#leaving || this.#flow) return;

    if (!key) {
      this.#endReset();
      if (this.#view() === "reset") this.#show("signin");
      return;
    }
    // A flag left by another session (or in an older format) does not count.
    const stored = storedResetKey();
    if (stored !== null && stored !== key) storeResetKey(null);
    const pending = stored === key || this.#resetKey === key;
    if (pending && !this.#skipsReset) {
      this.#show("reset");
      return;
    }
    this.#endReset();
    if (!this.#goToTarget() && this.#view() === "reset") this.#show("signin");
  }

  /** Forgets a pending forced reset: the flag, the key and the password. */
  #endReset(): void {
    storeResetKey(null);
    this.#resetKey = null;
    this.#temporary = null;
  }

  get #skipsReset(): boolean {
    return this.hasAttribute("skip-password-reset");
  }

  #submit(name: View): void {
    if (this.#flow || !this.client || !this.isConnected) return;
    const task =
      name === "signin"
        ? this.#signIn()
        : name === "forgot"
          ? this.#forgot()
          : this.#reset();
    if (!task) return;
    this.#setBusy(true);
    const flow = task(this.signal).finally(() => {
      this.#flow = null;
      this.#setBusy(this.#leaving);
    });
    this.#flow = flow;
  }

  #signIn(): Task | null {
    const email = this.field<HTMLInputElement>("signin-email");
    const password = this.field<HTMLInputElement>("signin-password");
    if (!email || !password) return null;
    const valid = this.#check([
      [email, email.value.trim() ? null : "emailRequired"],
      [password, passwordRule(password.value)],
    ]);
    if (!valid) return null;

    const address = email.value.trim();
    const typed = password.value;
    password.value = "";
    return async (signal) => {
      try {
        const { forcePasswordReset } = await this.client.signIn(address, typed);
        if (forcePasswordReset && !this.#skipsReset) {
          this.#temporary = typed;
          this.#resetKey = await this.client.sessionKey();
          storeResetKey(this.#resetKey);
          if (!signal.aborted) this.#show("reset");
          return;
        }
        if (signal.aborted) return;
        if (!this.#goToTarget()) this.announce(this.labels.signedIn);
      } catch (error) {
        if (!signal.aborted) this.#fail(error, "signin");
      }
    };
  }

  #forgot(): Task | null {
    const form = this.querySelector<HTMLFormElement>(
      '[data-foxy-form="forgot"]',
    );
    const email = this.field<HTMLInputElement>("forgot-email");
    if (!form || !email) return null;
    if (!this.#check([[email, email.value.trim() ? null : "emailRequired"]])) {
      return null;
    }

    const address = email.value.trim();
    return async (signal) => {
      try {
        // The answer is the same whether or not the account exists.
        await this.client.requestPasswordReset(address);
        if (signal.aborted) return;
        form.hidden = true;
        const sent = this.field<HTMLElement>("forgot-sent");
        if (sent) sent.hidden = false;
        this.announce(this.labels.forgotSent);
      } catch (error) {
        if (!signal.aborted) this.#fail(error, "forgot");
      }
    };
  }

  #reset(): Task | null {
    const next = this.field<HTMLInputElement>("reset-password");
    const confirm = this.field<HTMLInputElement>("reset-confirm");
    if (!next || !confirm) return null;
    const nextRule = passwordRule(next.value);
    const confirmRule = nextRule
      ? null
      : !confirm.value
        ? "passwordRequired"
        : confirm.value !== next.value
          ? "passwordMismatch"
          : null;
    if (confirmRule === "passwordMismatch") {
      next.value = "";
      confirm.value = "";
    }
    if (
      !this.#check([
        [next, nextRule],
        [confirm, confirmRule],
      ])
    ) {
      return null;
    }

    const password = next.value;
    next.value = "";
    confirm.value = "";
    // Without the temporary password (after a reload) the API allows one
    // change for a session that began with a temporary password.
    const old = this.#temporary ?? undefined;
    return async (signal) => {
      try {
        await this.client.changePassword(password, old);
        this.#endReset();
        if (signal.aborted || this.#goToTarget()) return;
        this.#show("signin");
        this.announce(this.labels.passwordChanged);
      } catch (error) {
        const code = error instanceof PortalError ? error.code : null;
        if (code === "unauthorized") {
          this.#endReset();
          if (signal.aborted) return;
          this.#show("signin");
          this.announce(this.labels.sessionEnded);
          return;
        }
        if (code === "invalid" || code === "forbidden") {
          // The API refused the change for this session. With the temporary
          // password, it no longer matched (expired or already used); without
          // it, the one change the session allowed is gone. Either way the
          // customer starts again, signed out.
          this.#endReset();
          await this.client.signOut();
          if (signal.aborted) return;
          if (old !== undefined) {
            this.#openForgot();
            this.announce(this.labels.temporaryExpired);
          } else {
            this.#show("signin");
            this.announce(this.labels.resetRejected);
          }
          return;
        }
        if (!signal.aborted) this.#fail(error, "reset");
      }
    };
  }

  #openForgot(): void {
    const from = this.field<HTMLInputElement>("signin-email");
    const to = this.field<HTMLInputElement>("forgot-email");
    if (from && to && !to.value) to.value = from.value;
    this.#show("forgot");
  }

  #skipReset(): void {
    this.#endReset();
    this.#clearPasswords("reset");
    if (!this.#goToTarget()) this.#show("signin");
  }

  /**
   * Navigates to the redirect target. Returns false, and stays, when there is
   * none or it is the current page.
   */
  #goToTarget(): boolean {
    const here = new URL(location.href);
    const target = redirectTarget(
      here,
      this.getAttribute("redirect") ?? undefined,
    );
    if (!target) return false;
    const next = new URL(target, here);
    if (
      next.origin === here.origin &&
      next.pathname === here.pathname &&
      next.search === here.search
    ) {
      return false;
    }
    this.#leaving = true;
    navigate(target);
    return true;
  }

  #view(): View | null {
    const visible = [
      ...this.querySelectorAll<HTMLElement>("[data-foxy-view]"),
    ].find((view) => !view.hidden);
    return (visible?.dataset.foxyView as View | undefined) ?? null;
  }

  /** Shows one view. On a change, clears messages and focuses its heading. */
  #show(view: View): void {
    const current = this.#view();
    for (const section of this.querySelectorAll<HTMLElement>(
      "[data-foxy-view]",
    )) {
      section.hidden = section.dataset.foxyView !== view;
    }
    if (current === view) return;

    this.announce("");
    for (const input of this.querySelectorAll<HTMLInputElement>("input")) {
      this.#fieldError(input, "");
    }
    if (view !== "reset") this.#clearPasswords("reset");
    if (view === "forgot") {
      const form = this.querySelector<HTMLElement>('[data-foxy-form="forgot"]');
      const sent = this.field<HTMLElement>("forgot-sent");
      if (form) form.hidden = false;
      if (sent) sent.hidden = true;
    }
    this.field<HTMLElement>(`${view}-title`)?.focus();
  }

  #clearPasswords(form: View): void {
    for (const input of this.querySelectorAll<HTMLInputElement>(
      `[data-foxy-form="${form}"] input[type="password"]`,
    )) {
      input.value = "";
    }
  }

  /**
   * Shows each rule's message next to its input. Focuses the first invalid
   * input and announces its message. Returns whether every rule passed.
   */
  #check(rules: Rule[]): boolean {
    let first: [HTMLInputElement, string] | null = null;
    for (const [input, key] of rules) {
      const message = key ? (this.labels[key] ?? key) : "";
      this.#fieldError(input, message);
      if (message && !first) first = [input, message];
    }
    if (!first) return true;
    first[0].focus();
    this.announce(first[1]);
    return false;
  }

  #fieldError(input: HTMLInputElement, message: string): void {
    if (message) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
    const name = input.getAttribute("data-foxy");
    const error = name ? this.field<HTMLElement>(`${name}-error`) : null;
    if (error) {
      error.textContent = message;
      error.hidden = !message;
    }
  }

  #setBusy(busy: boolean): void {
    for (const button of this.querySelectorAll("button")) {
      button.disabled = busy;
    }
  }

  #fail(error: unknown, form: View): void {
    this.announce(this.#messageFor(error, form));
  }

  #messageFor(error: unknown, form: View): string {
    const labels = this.labels;
    if (!(error instanceof PortalError)) {
      console.error(error);
      return labels.serverError;
    }
    switch (error.code) {
      case "rate_limited":
        return labels.tooManyAttempts;
      case "network":
        return labels.networkError;
      case "unauthorized":
        return form === "signin" ? labels.signInFailed : labels.sessionEnded;
      case "invalid":
        if (form === "forgot") return labels.emailInvalid;
        // Status 0: the browser would not keep the session.
        return error.status === 0 ? labels.cookiesBlocked : labels.signInFailed;
      default:
        // The API also answers a hit rate limit with a plain server error,
        // which is why this label asks the customer to wait after several tries.
        return labels.serverError;
    }
  }
}

define("foxy-astro-sign-in", FoxySignIn);
