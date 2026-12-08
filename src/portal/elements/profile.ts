import { PortalError } from "../client/errors";
import type { Customer } from "../client/types";
import { define } from "./base";
import {
  confirmationRule,
  emailRule,
  FoxyFormElement,
  MAX_PASSWORD_LENGTH,
  nameRule,
  passwordRule,
  type Task,
} from "./form";

type Form = "profile" | "password";
interface Saved {
  first_name: string;
  last_name: string;
  email: string;
}

/**
 * The signed-in customer's name and email, with a form to edit them and a
 * form to change the password. Both forms are in the page's HTML; this
 * element fills them in and sends them. Nothing is shown when signed out.
 */
export class FoxyProfile extends FoxyFormElement {
  protected readonly forms = ["profile", "password"] as const;
  /** The values last read from the API, to send only what changed. */
  #saved: Saved = { first_name: "", last_name: "", email: "" };
  /**
   * Names the session whose customer is on screen; null while none is. Set
   * only when a customer is filled in, so a save can only be for the
   * customer on screen.
   */
  #key: string | null = null;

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
    // Another session, or no customer on screen yet: nothing of a previous
    // customer stays on screen, and no save can start, while this one loads.
    if (!key || key !== this.#key) this.#signedOut();
    if (!key || this.flow) return;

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
    // A sign-out or another sign-in, here or in another tab, may have come
    // while the GET was pending.
    if (signal.aborted || this.flow) return;
    if (!(await this.#sameSession(key, signal))) return;
    if (signal.aborted || this.flow) return;
    this.#fill(customer);
    this.#key = key;
    this.hidden = false;
    const content = this.field<HTMLElement>("content");
    if (content) content.hidden = false;
    this.announce("");
  }

  /**
   * Whether the session is still the one named `key`. If not (another tab
   * signed out or in as someone else), clears the element unless `signal`
   * was aborted, and returns false.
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
    this.#saved = { first_name: "", last_name: "", email: "" };
    for (const input of this.querySelectorAll<HTMLInputElement>("input")) {
      input.value = "";
      this.fieldError(input, "");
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
    this.announce(this.messageFor(error));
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

  protected override taskFor(name: string): Task | null {
    this.announce("");
    return name === "profile" ? this.#saveProfile() : this.#password();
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

    const valid = this.check([
      [first, nameRule(values.first_name)],
      [last, nameRule(values.last_name)],
      [email, emailRule(values.email)],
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

    const key = this.#key;
    return async (signal) => {
      // Never send one customer's form as another customer's change.
      if (!(await this.#sameSession(key, signal)) || signal.aborted) return;
      try {
        await this.client.patch("/", body);
        if (signal.aborted) return;
        if (!(await this.#sameSession(key, signal)) || signal.aborted) return;
        let saved: Partial<Customer>;
        try {
          saved = await this.client.get<Customer>("/", { fresh: true, signal });
        } catch {
          // The change is saved; show what was sent if it cannot be read back.
          saved = { ...this.#saved, ...body };
        }
        if (signal.aborted) return;
        if (!(await this.#sameSession(key, signal)) || signal.aborted) return;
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
    const confirmRule = confirmationRule(typed.next, confirmation);
    const currentRule = !typed.current
      ? "currentPasswordRequired"
      : typed.current.length > MAX_PASSWORD_LENGTH
        ? "passwordTooLong"
        : null;
    if (
      !this.check([
        [current, currentRule],
        [next, nextRule],
        [confirm, confirmRule],
      ])
    ) {
      return null;
    }

    const key = this.#key;
    return async (signal) => {
      if (!(await this.#sameSession(key, signal)) || signal.aborted) return;
      try {
        await this.client.changePassword(typed.next, typed.current);
        if (signal.aborted) return;
        if (!(await this.#sameSession(key, signal)) || signal.aborted) return;
        this.announce(this.labels.passwordChanged);
      } catch (error) {
        if (!signal.aborted) this.#fail(error, "password");
      }
    };
  }

  /**
   * Shows why a submit failed. `body` is what the profile form sent; a
   * password change always carries the current password.
   */
  #fail(error: unknown, form: Form, body?: Record<string, string>): void {
    if (error instanceof PortalError) {
      const sentPassword =
        form === "password" || body?.password_old !== undefined;
      if (error.code === "forbidden" && sentPassword) {
        this.#reject(
          form === "profile" ? "profile-password" : "current-password",
          "currentPasswordWrong",
        );
        return;
      }
      if (error.code === "invalid") {
        if (form === "profile" && body && "email" in body) {
          this.#reject("email", "emailNotAccepted");
        } else {
          this.announce(
            this.labels[
              form === "profile" ? "profileNotSaved" : "passwordNotChanged"
            ],
          );
        }
        return;
      }
    }
    this.announce(this.messageFor(error));
  }

  /** Shows the label's text next to the named input and moves focus there. */
  #reject(name: string, labelKey: string): void {
    const message = this.labels[labelKey];
    const input = this.field<HTMLInputElement>(name);
    if (input) {
      this.fieldError(input, message);
      input.focus();
    }
    this.announce(message);
  }
}

define("foxy-astro-profile", FoxyProfile);
