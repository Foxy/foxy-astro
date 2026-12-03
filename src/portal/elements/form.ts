import { PortalError } from "../client/errors";
import { FoxyElement } from "./base";

export const MAX_PASSWORD_LENGTH = 50;

/** A validated submit, ready to send. Gets the signal of its connection. */
export type Task = (signal: AbortSignal) => Promise<void>;
/** An input and the label key of the message to show for it, or null if valid. */
export type Rule = [input: HTMLInputElement, labelKey: string | null];

export const MAX_NAME_LENGTH = 50;
export const MAX_EMAIL_LENGTH = 100;

/** The label key for a password that is empty or too long, else null. */
export function passwordRule(value: string): string | null {
  if (!value) return "passwordRequired";
  if (value.length > MAX_PASSWORD_LENGTH) return "passwordTooLong";
  return null;
}

/**
 * The label key for a confirmation that is empty or differs from `password`,
 * else null. Null too while `password` itself is invalid: that is the
 * message to show first.
 */
export function confirmationRule(
  password: string,
  confirmation: string,
): string | null {
  if (passwordRule(password)) return null;
  if (!confirmation) return "passwordRequired";
  return confirmation === password ? null : "passwordMismatch";
}

/** The label key for a name that is too long, else null. */
export function nameRule(value: string): string | null {
  return value.length > MAX_NAME_LENGTH ? "nameTooLong" : null;
}

/** The label key for an email address that is empty, too long or malformed, else null. */
export function emailRule(value: string): string | null {
  if (!value) return "emailRequired";
  if (value.length > MAX_EMAIL_LENGTH) return "emailTooLong";
  return /^\S+@\S+$/.test(value) ? null : "emailInvalid";
}

/**
 * Base class of the portal's elements that hold forms. The forms are in the
 * page's HTML (`data-foxy-form="<name>"`); this class takes over their submit
 * events, runs one validated task at a time, and shows messages next to inputs.
 */
export abstract class FoxyFormElement extends FoxyElement {
  /** The `data-foxy-form` names this element handles. */
  protected abstract readonly forms: readonly string[];

  /**
   * The submit in progress. Renders wait for it, so they cannot act mid-flow.
   */
  protected flow: Promise<void> | null = null;

  /** Validates `form` and returns what to send, or null when nothing should be sent. */
  protected abstract taskFor(form: string): Task | null;

  constructor() {
    super();
    this.addEventListener("submit", (event) => {
      const form =
        event.target instanceof Element ? event.target.closest("form") : null;
      const name = form?.getAttribute("data-foxy-form");
      if (!name || !this.forms.includes(name)) return;
      // Never let the browser submit the form, which would send the password
      // to the page's own URL.
      event.preventDefault();
      // Write requests are deliberately not aborted on disconnect: aborting a
      // POST does not undo it. Their results are ignored instead.
      this.#submit(name);
    });
  }

  /** Whether the buttons stay disabled once a task has finished. */
  protected keepBusy(): boolean {
    return false;
  }

  #submit(name: string): void {
    if (this.flow || !this.client || !this.isConnected) return;
    const task = this.taskFor(name);
    if (!task) return;
    this.setBusy(true);
    const flow = task(this.connectionSignal).finally(() => {
      this.flow = null;
      this.setBusy(this.keepBusy());
    });
    this.flow = flow;
  }

  /**
   * Shows each rule's message next to its input. Focuses the first invalid
   * input and announces its message. Returns whether every rule passed.
   */
  protected check(rules: Rule[]): boolean {
    let first: [HTMLInputElement, string] | null = null;
    for (const [input, key] of rules) {
      const message = key ? (this.labels[key] ?? key) : "";
      this.fieldError(input, message);
      if (message && !first) first = [input, message];
    }
    if (!first) return true;
    first[0].focus();
    this.announce(first[1]);
    return false;
  }

  /** Sets or clears (empty `message`) the message next to `input`. */
  protected fieldError(input: HTMLElement, message: string): void {
    if (message) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
    const name = input.getAttribute("data-foxy");
    const error = name ? this.field<HTMLElement>(`${name}-error`) : null;
    if (error) {
      error.textContent = message;
      error.hidden = !message;
    }
  }

  protected setBusy(busy: boolean): void {
    for (const button of this.querySelectorAll("button")) {
      button.disabled = busy;
    }
  }

  /** The message for an error that has no more specific meaning in a form. */
  protected messageFor(error: unknown): string {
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
        return labels.sessionEnded;
      default:
        // The API also answers a hit rate limit with a plain server error,
        // which is why this label asks the customer to wait after several tries.
        return labels.serverError;
    }
  }
}
