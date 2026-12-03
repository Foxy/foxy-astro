import { PortalError } from "../client/errors";
import type { Customer } from "../client/types";
import { FoxyElement, define } from "./base";

const MAX_NAME_LENGTH = 50;
const MAX_EMAIL_LENGTH = 100;
const MAX_PASSWORD_LENGTH = 50;

type Form = "profile" | "password";
/** A validated submit, ready to send. Gets the signal of its connection. */
type Task = (signal: AbortSignal) => Promise<void>;
type Rule = [input: HTMLInputElement, labelKey: string | null];
interface Saved {
  first_name: string;
  last_name: string;
  email: string;
}

function passwordRule(value: string): string | null {
  if (!value) return "passwordRequired";
  if (value.length > MAX_PASSWORD_LENGTH) return "passwordTooLong";
  return null;
}

/**
 * The signed-in customer's name and email, with a form to edit them and a
 * form to change the password. Both forms are in the page's HTML; this
 * element fills them in and sends them. Nothing is shown when signed out.
 */
export class FoxyProfile extends FoxyElement {
  /** The values last read from the API, to send only what changed. */
  #saved: Saved = { first_name: "", last_name: "", email: "" };
  /** The submit in progress. Renders wait for it, so they cannot act mid-flow. */
  #flow: Promise<void> | null = null;

  constructor() {
    super();
    this.addEventListener("submit", (event) => {
      const form =
        event.target instanceof Element ? event.target.closest("form") : null;
      const name = form?.getAttribute("data-foxy-form");
      if (name !== "profile" && name !== "password") return;
      // Never let the browser submit the form, which would send the
      // passwords to the page's own URL.
      event.preventDefault();
      // Write requests are deliberately not aborted on disconnect: aborting a
      // PATCH does not undo it. Their results are ignored instead.
      this.#submit(name);
    });
  }

  protected async render(): Promise<void> {
    const signal = this.signal;
    // A submit in progress decides what comes next; look again once it is done.
    while (this.#flow) await this.#flow;
    if (signal.aborted) return;
    if (!this.client.isSignedIn()) {
      this.#signedOut();
      return;
    }

    let customer: Customer;
    try {
      customer = await this.client.get<Customer>("/", { signal });
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof PortalError && error.code === "unauthorized") {
        this.#signedOut();
        return;
      }
      this.#loadFailed(error);
      return;
    }
    if (signal.aborted || this.#flow) return;
    this.#fill(customer);
    this.hidden = false;
    const content = this.field<HTMLElement>("content");
    if (content) content.hidden = false;
    this.announce("");
  }

  /** Empties every field and hides the element. */
  #signedOut(): void {
    this.#saved = { first_name: "", last_name: "", email: "" };
    for (const input of this.querySelectorAll<HTMLInputElement>("input")) {
      input.value = "";
      this.#fieldError(input, "");
    }
    for (const name of ["summary-name", "summary-email"]) {
      const node = this.field<HTMLElement>(name);
      if (node) node.textContent = "";
    }
    this.announce("");
    this.hidden = true;
  }

  /** Shows the reason instead of the forms. */
  #loadFailed(error: unknown): void {
    const content = this.field<HTMLElement>("content");
    if (content) content.hidden = true;
    this.hidden = false;
    this.announce(this.#messageFor(error));
  }

  #fill(customer: Partial<Customer>): void {
    const saved: Saved = {
      first_name: customer.first_name ?? "",
      last_name: customer.last_name ?? "",
      email: customer.email ?? "",
    };
    this.#saved = saved;
    const values: Record<string, string> = {
      "first-name": saved.first_name,
      "last-name": saved.last_name,
      email: saved.email,
    };
    for (const [name, value] of Object.entries(values)) {
      const input = this.field<HTMLInputElement>(name);
      if (input) input.value = value;
    }
    const name = this.field<HTMLElement>("summary-name");
    if (name) {
      name.textContent = [saved.first_name, saved.last_name]
        .filter(Boolean)
        .join(" ");
    }
    const email = this.field<HTMLElement>("summary-email");
    if (email) email.textContent = saved.email;
  }

  #submit(name: Form): void {
    if (this.#flow || !this.client || !this.isConnected) return;
    this.announce("");
    const task = name === "profile" ? this.#saveProfile() : this.#password();
    if (!task) return;
    this.#setBusy(true);
    const flow = task(this.signal).finally(() => {
      this.#flow = null;
      this.#setBusy(false);
    });
    this.#flow = flow;
  }

  #saveProfile(): Task | null {
    const first = this.field<HTMLInputElement>("first-name");
    const last = this.field<HTMLInputElement>("last-name");
    const email = this.field<HTMLInputElement>("email");
    const current = this.field<HTMLInputElement>("profile-password");
    if (!first || !last || !email || !current) return null;

    const values = {
      first_name: first.value.trim(),
      last_name: last.value.trim(),
      email: email.value.trim(),
    };
    const password = current.value;
    // Whatever happens next, the password does not stay in the page.
    current.value = "";
    const emailChanged = values.email !== this.#saved.email;

    const emailRule = !values.email
      ? "emailRequired"
      : values.email.length > MAX_EMAIL_LENGTH
        ? "emailTooLong"
        : !/^\S+@\S+$/.test(values.email)
          ? "emailInvalid"
          : null;
    const valid = this.#check([
      [
        first,
        values.first_name.length > MAX_NAME_LENGTH ? "nameTooLong" : null,
      ],
      [last, values.last_name.length > MAX_NAME_LENGTH ? "nameTooLong" : null],
      [email, emailRule],
      [
        current,
        emailChanged
          ? passwordRule(password) === "passwordRequired"
            ? "currentPasswordRequired"
            : passwordRule(password)
          : null,
      ],
    ]);
    if (!valid) return null;

    const body: Record<string, string> = {};
    for (const key of ["first_name", "last_name", "email"] as const) {
      if (values[key] !== this.#saved[key]) body[key] = values[key];
    }
    if (Object.keys(body).length === 0) {
      this.announce(this.labels.nothingToSave);
      return null;
    }
    if (emailChanged) body.password_old = password;

    return async (signal) => {
      try {
        await this.client.patch("/", body);
        if (signal.aborted) return;
        let saved: Partial<Customer>;
        try {
          saved = await this.client.get<Customer>("/", { fresh: true, signal });
        } catch {
          // The change is saved; show what was sent if it cannot be read back.
          saved = { ...this.#saved, ...body };
        }
        if (signal.aborted) return;
        this.#fill(saved);
        this.announce(this.labels.profileSaved);
      } catch (error) {
        if (!signal.aborted) this.#fail(error, "profile", body);
      }
    };
  }

  #password(): Task | null {
    const current = this.field<HTMLInputElement>("current-password");
    const next = this.field<HTMLInputElement>("new-password");
    const confirm = this.field<HTMLInputElement>("confirm-password");
    if (!current || !next || !confirm) return null;

    const typed = { current: current.value, next: next.value };
    const confirmation = confirm.value;
    // Whatever happens next, the passwords do not stay in the page.
    current.value = "";
    next.value = "";
    confirm.value = "";

    const nextRule = passwordRule(typed.next);
    const confirmRule = nextRule
      ? null
      : !confirmation
        ? "passwordRequired"
        : confirmation !== typed.next
          ? "passwordMismatch"
          : null;
    const currentRule = !typed.current
      ? "currentPasswordRequired"
      : typed.current.length > MAX_PASSWORD_LENGTH
        ? "passwordTooLong"
        : null;
    if (
      !this.#check([
        [current, currentRule],
        [next, nextRule],
        [confirm, confirmRule],
      ])
    ) {
      return null;
    }

    return async (signal) => {
      try {
        await this.client.changePassword(typed.next, typed.current);
        if (!signal.aborted) this.announce(this.labels.passwordChanged);
      } catch (error) {
        if (!signal.aborted) this.#fail(error, "password");
      }
    };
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

  #fail(error: unknown, form: Form, body?: Record<string, string>): void {
    if (error instanceof PortalError) {
      const field =
        form === "profile"
          ? (this.field<HTMLInputElement>("profile-password") ?? null)
          : (this.field<HTMLInputElement>("current-password") ?? null);
      if (error.code === "forbidden" && field) {
        const message = this.labels.currentPasswordWrong;
        this.#fieldError(field, message);
        field.focus();
        this.announce(message);
        return;
      }
      const email = this.field<HTMLInputElement>("email");
      if (error.code === "invalid" && body && "email" in body && email) {
        const message = this.labels.emailInvalid;
        this.#fieldError(email, message);
        email.focus();
        this.announce(message);
        return;
      }
    }
    this.announce(this.#messageFor(error));
  }

  #messageFor(error: unknown): string {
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

define("foxy-astro-profile", FoxyProfile);
