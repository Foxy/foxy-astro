import { PortalError } from "../client/errors";
import { define } from "./base";
import {
  confirmationRule,
  FoxyFormElement,
  passwordRule,
  type Task,
} from "./form";
import { navigate, nextTarget } from "./redirect";

/**
 * `sessionStorage` key that holds the session key (a digest, never the token)
 * of the session whose forced password reset is still pending.
 */
const RESET_FLAG = "foxy.portal.reset";

/**
 * `sessionStorage` key of the last forward: its target URL and when it
 * started (`{ path, at }`), never a token.
 */
const FORWARD_MARK = "foxy.portal.forward";
/** A forward that leads back to the sign-in form within this time is not repeated. */
const BOUNCE_MS = 10_000;

function markForward(target: string): void {
  try {
    globalThis.sessionStorage?.setItem(
      FORWARD_MARK,
      JSON.stringify({ path: target, at: Date.now() }),
    );
  } catch {
    // Storage blocked: the loop guard is off, signing in still works.
  }
}

/**
 * Whether the last forward went to `target` a moment ago, so this page load
 * is that forward coming back. Uses the mark up either way.
 */
function cameBackFrom(target: string): boolean {
  try {
    const raw = globalThis.sessionStorage?.getItem(FORWARD_MARK);
    if (!raw) return false;
    globalThis.sessionStorage.removeItem(FORWARD_MARK);
    const mark = JSON.parse(raw) as { path?: unknown; at?: unknown } | null;
    const age = Date.now() - Number(mark?.at);
    return mark?.path === target && age >= 0 && age < BOUNCE_MS;
  } catch {
    return false;
  }
}

type View = "signin" | "forgot" | "reset";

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

/**
 * Sign-in form with a "forgot password" view and the "set a new password"
 * view that follows a sign-in with a temporary password. The three views are
 * in the page's HTML; this element only switches between them.
 */
export class FoxySignIn extends FoxyFormElement {
  protected readonly forms = ["signin", "forgot", "reset"] as const;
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
  /** Set once navigation has started; the element then stays as it is. */
  #leaving = false;

  constructor() {
    super();
    this.addEventListener("click", (event) => {
      const button =
        event.target instanceof Element
          ? event.target.closest("[data-foxy-action]")
          : null;
      if (!button || this.flow || !this.isConnected) return;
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
    while (this.flow) await this.flow;
    if (signal.aborted || this.#leaving) return;
    const key = await this.client.sessionKey();
    // A submit that started meanwhile decides instead.
    if (signal.aborted || this.#leaving || this.flow) return;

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
    const target = this.#target();
    if (!target) {
      if (this.#view() === "reset") this.#show("signin");
      return;
    }
    if (cameBackFrom(target)) {
      // The page sent the visitor straight back, for example because the
      // site's server refused the session or the page: forwarding again
      // would loop.
      this.#show("signin");
      this.announce(this.labels.forwardReturned);
      return;
    }
    // The session in the browser may be one the API no longer accepts: ask
    // before leaving. A 401 ends the session, and the render that follows
    // shows the form.
    try {
      await this.client.get("/", { fresh: true, signal });
    } catch (error) {
      if (signal.aborted || this.#leaving || this.flow) return;
      this.#show("signin");
      this.announce(this.messageFor(error));
      return;
    }
    if (signal.aborted || this.#leaving || this.flow) return;
    this.#forward(target);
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

  protected override taskFor(name: string): Task | null {
    return name === "signin"
      ? this.#signIn()
      : name === "forgot"
        ? this.#forgot()
        : this.#reset();
  }

  protected override keepBusy(): boolean {
    return this.#leaving;
  }

  #signIn(): Task | null {
    const email = this.field<HTMLInputElement>("signin-email");
    const password = this.field<HTMLInputElement>("signin-password");
    if (!email || !password) return null;
    const valid = this.check([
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
    if (!this.check([[email, email.value.trim() ? null : "emailRequired"]])) {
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
    const confirmRule = confirmationRule(next.value, confirm.value);
    if (confirmRule === "passwordMismatch") {
      next.value = "";
      confirm.value = "";
    }
    if (
      !this.check([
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

  /** The redirect target, or null when there is none or it is the current page. */
  #target(): string | null {
    return nextTarget(
      this.getAttribute("redirect") ?? undefined,
      this.hasAttribute("allow-external-redirect"),
    );
  }

  /**
   * Navigates to the redirect target, after a sign-in or a password change.
   * Returns false, and stays, when there is none or it is the current page.
   */
  #goToTarget(): boolean {
    const target = this.#target();
    if (!target) return false;
    this.#forward(target);
    return true;
  }

  /** Leaves for `target`, noting it so that a bounce straight back is caught. */
  #forward(target: string): void {
    markForward(target);
    this.#leaving = true;
    navigate(target);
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
      this.fieldError(input, "");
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

  #fail(error: unknown, form: View): void {
    this.announce(this.#messageFor(error, form));
  }

  #messageFor(error: unknown, form: View): string {
    if (error instanceof PortalError) {
      const labels = this.labels;
      if (error.code === "unauthorized" && form === "signin") {
        return labels.signInFailed;
      }
      if (error.code === "invalid") {
        if (form === "forgot") return labels.emailInvalid;
        // Status 0: the browser would not keep the session.
        return error.status === 0 ? labels.cookiesBlocked : labels.signInFailed;
      }
    }
    return this.messageFor(error);
  }
}

define("foxy-astro-sign-in", FoxySignIn);
