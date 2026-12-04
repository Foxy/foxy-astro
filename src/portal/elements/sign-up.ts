import { PortalError } from "../client/errors";
import type { PortalSettings } from "../client/types";
import { define } from "./base";
import {
  confirmationRule,
  emailRule,
  FoxyFormElement,
  nameRule,
  passwordRule,
  type Rule,
  type Task,
} from "./form";
import { setLink, webUrl } from "./format";
import { goToRedirect } from "./redirect";

/** The only place the captcha script is loaded from. */
const HCAPTCHA_SCRIPT = "https://js.hcaptcha.com/1/api.js?render=explicit";

/** The part of the hCaptcha API this element uses. */
interface Hcaptcha {
  render(
    container: HTMLElement,
    params: { sitekey: string; size: "invisible" },
  ): string;
  execute(id: string, options: { async: true }): Promise<{ response: string }>;
  reset?(id?: string): void;
  remove?(id?: string): void;
}

interface Widget {
  api: Hcaptcha;
  id: string;
}

/** The security check failed: it could not load, or it did not give a token. */
class CaptchaError extends Error {
  constructor(readonly kind: "load" | "failed") {
    super(`The security check failed (${kind}).`);
  }
}

function loadedApi(): Hcaptcha | null {
  const api = (globalThis as { hcaptcha?: Partial<Hcaptcha> }).hcaptcha;
  return typeof api?.render === "function" && typeof api.execute === "function"
    ? (api as Hcaptcha)
    : null;
}

/** How long the script may take before the load counts as failed. */
const LOAD_TIMEOUT_MS = 15_000;

/** The load in progress, so that every element on the page shares one script. */
let loading: Promise<Hcaptcha> | null = null;

/** Loads the hCaptcha script once, and resolves with its API. */
function loadHcaptcha(): Promise<Hcaptcha> {
  const ready = loadedApi();
  if (ready) return Promise.resolve(ready);
  if (loading) return loading;

  const pending = new Promise<Hcaptcha>((resolve, reject) => {
    const script = document.createElement("script");
    // A request that never answers must not hold a submit forever.
    const timer = setTimeout(() => fail(), LOAD_TIMEOUT_MS);
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      reject(new CaptchaError("load"));
    };
    script.src = HCAPTCHA_SCRIPT;
    script.async = true;
    script.addEventListener("error", fail);
    script.addEventListener("load", () => {
      const api = loadedApi();
      if (api) {
        clearTimeout(timer);
        resolve(api);
      } else fail();
    });
    document.head.append(script);
  });
  loading = pending;
  // A finished load is remembered by the page (`hcaptcha`); a failed one is
  // forgotten, so that the next submit tries again.
  const done = () => {
    if (loading === pending) loading = null;
  };
  pending.then(done, done);
  return pending;
}

interface Terms {
  required: boolean;
  url: string | null;
  checked: boolean;
}

/** What the store's settings allow on this page. */
interface Offer {
  siteKey: string;
  terms: Terms | null;
}

/**
 * Sign-up form. The form is in the page's HTML and is offered only when the
 * store's settings enable sign-up. Without a readable setting no form is
 * offered and nothing is sent. The hCaptcha widget is invisible and runs on
 * submit.
 */
export class FoxySignUp extends FoxyFormElement {
  protected readonly forms = ["signup"] as const;
  /** Set while the form is on offer: the site key of the captcha. */
  #offer: Offer | null = null;
  #widget: Promise<Widget> | null = null;
  /** The account was created and the customer signed in, without leaving. */
  #created = false;
  /** Set once navigation has started; the element then stays as it is. */
  #leaving = false;
  /**
   * Set when the account was created but the sign-in after it failed: the
   * message to show in place of the form, which is not offered again.
   */
  #notice: string | null = null;

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    // The widget belongs to the page's captcha script: take it down with the
    // element, and make a new one if the element comes back.
    const widget = this.#widget;
    this.#widget = null;
    widget?.then(
      ({ api, id }) => {
        try {
          api.remove?.(id);
        } catch {
          // Already gone.
        }
      },
      () => {},
    );
  }

  protected override reveal(): void {
    // Stay as it is while leaving, so nothing flashes before the page changes.
    if (!this.#leaving) super.reveal();
  }

  protected async render(): Promise<void> {
    const signal = this.signal;
    // A submit in progress decides what comes next; look again once it is done.
    while (this.flow) await this.flow;
    if (signal.aborted || this.#leaving) return;
    if (this.client.isSignedIn()) {
      this.#notice = null;
      if (this.#created) this.#showDone();
      else this.#close();
      return;
    }
    this.#created = false;
    if (this.#notice !== null) {
      this.#close();
      this.#showMessage(this.#notice);
      return;
    }

    let settings: PortalSettings;
    try {
      settings = await this.client.settings();
    } catch (error) {
      if (signal.aborted) return;
      // Fail closed: without the settings the form is not offered.
      this.#close();
      this.#showMessage(this.messageFor(error));
      return;
    }
    // A submit that started meanwhile decides instead.
    if (signal.aborted || this.#leaving || this.flow) return;

    const offer = this.#offerFor(settings);
    if (offer) this.#open(offer);
    else this.#close();
  }

  #offerFor(settings: PortalSettings): Offer | null {
    const signUp = settings?.sign_up;
    if (signUp?.enabled !== true) return null;
    const check = signUp.verification;
    if (
      check?.type !== "hcaptcha" ||
      typeof check.site_key !== "string" ||
      !check.site_key
    ) {
      console.warn(
        `<${this.localName}> is hidden: the store's sign-up does not use a supported security check.`,
      );
      return null;
    }
    const tos = settings.tos_checkbox_settings;
    const usage = tos?.usage;
    const terms =
      tos && (usage === "optional" || usage === "required") && !tos.is_hidden
        ? {
            required: usage === "required",
            url: webUrl(tos.url),
            checked: tos.initial_state === "checked",
          }
        : null;
    return { siteKey: check.site_key, terms };
  }

  #open(offer: Offer): void {
    this.#offer = offer;
    const block = this.field<HTMLElement>("terms");
    const box = this.field<HTMLInputElement>("signup-terms");
    if (block && box && offer.terms) {
      // The settings decide the starting state; the customer's choice stays.
      if (block.hidden) box.checked = offer.terms.checked;
      setLink(
        this.field<HTMLElement>("signup-terms-link"),
        offer.terms.url,
        this.labels.termsLink,
      );
    }
    if (block) block.hidden = !offer.terms;
    this.#show("form");
    this.announce("");
    // Loads the captcha ahead of the submit. A failure is reported on submit.
    this.#widgetFor(offer.siteKey).catch(() => {});
  }

  /** Stops offering the form: empties it and hides the element. */
  #close(): void {
    this.#offer = null;
    for (const input of this.querySelectorAll<HTMLInputElement>("input")) {
      if (input.type === "checkbox") input.checked = false;
      else input.value = "";
      this.fieldError(input, "");
    }
    const block = this.field<HTMLElement>("terms");
    if (block) block.hidden = true;
    this.announce("");
    this.hidden = true;
  }

  /** Shows `message` alone, in place of the form. */
  #showMessage(message: string): void {
    this.#show(null);
    this.announce(message);
  }

  #showDone(): void {
    this.#offer = null;
    this.#show("done");
  }

  #show(view: "form" | "done" | null): void {
    const content = this.field<HTMLElement>("content");
    const form = this.querySelector<HTMLElement>('[data-foxy-form="signup"]');
    const done = this.field<HTMLElement>("signup-done");
    if (content) content.hidden = view === null;
    if (form) form.hidden = view !== "form";
    if (done) done.hidden = view !== "done";
    this.hidden = false;
  }

  /** The invisible widget, created on first use. */
  #widgetFor(siteKey: string): Promise<Widget> {
    if (!this.#widget) {
      const pending = (async () => {
        const api = await loadHcaptcha();
        const container = this.field<HTMLElement>("signup-captcha");
        if (!container) throw new CaptchaError("load");
        try {
          return {
            api,
            id: api.render(container, { sitekey: siteKey, size: "invisible" }),
          };
        } catch {
          throw new CaptchaError("load");
        }
      })();
      this.#widget = pending;
      pending.catch(() => {
        if (this.#widget === pending) this.#widget = null;
      });
    }
    return this.#widget;
  }

  /** Runs the security check and returns its token. */
  async #solve(widget: Widget): Promise<string> {
    let token: unknown;
    try {
      token = (await widget.api.execute(widget.id, { async: true }))?.response;
    } catch {
      throw new CaptchaError("failed");
    }
    if (typeof token !== "string" || !token) throw new CaptchaError("failed");
    return token;
  }

  protected override taskFor(): Task | null {
    // The only way to a request: the settings said sign-up is on.
    const offer = this.#offer;
    const first = this.field<HTMLInputElement>("signup-first-name");
    const last = this.field<HTMLInputElement>("signup-last-name");
    const email = this.field<HTMLInputElement>("signup-email");
    const password = this.field<HTMLInputElement>("signup-password");
    const confirm = this.field<HTMLInputElement>("signup-confirm");
    const box = this.field<HTMLInputElement>("signup-terms");
    if (!offer || !first || !last || !email || !password || !confirm || !box) {
      return null;
    }
    this.announce("");

    const values = {
      first_name: first.value.trim(),
      last_name: last.value.trim(),
      email: email.value.trim(),
    };
    const confirmRule = confirmationRule(password.value, confirm.value);
    if (confirmRule === "passwordMismatch") {
      password.value = "";
      confirm.value = "";
    }
    const rules: Rule[] = [
      [first, nameRule(values.first_name)],
      [last, nameRule(values.last_name)],
      [email, emailRule(values.email)],
      [password, passwordRule(password.value)],
      [confirm, confirmRule],
    ];
    if (offer.terms) {
      rules.push([
        box,
        offer.terms.required && !box.checked ? "termsRequired" : null,
      ]);
    }
    if (!this.check(rules)) return null;

    const typed = password.value;
    return async (signal) => {
      let widget: Widget | null = null;
      try {
        widget = await this.#widgetFor(offer.siteKey);
        const captchaToken = await this.#solve(widget);
        if (signal.aborted) return;
        // Whatever happens next, the password does not stay in the page.
        password.value = "";
        confirm.value = "";
        await this.client.signUp({
          email: values.email,
          password: typed,
          first_name: values.first_name || undefined,
          last_name: values.last_name || undefined,
          captchaToken,
        });
        if (signal.aborted) return;
        if (
          goToRedirect(
            this.getAttribute("redirect") ?? undefined,
            this.hasAttribute("allow-external-redirect"),
          )
        ) {
          this.#leaving = true;
          return;
        }
        this.#created = true;
        this.#showDone();
        this.announce(this.labels.accountCreated);
      } catch (error) {
        if (!signal.aborted) this.#fail(error);
      } finally {
        // A token works once: get the widget ready for the next try.
        try {
          widget?.api.reset?.(widget.id);
        } catch {
          // The widget was removed with the element.
        }
      }
    };
  }

  #fail(error: unknown): void {
    const labels = this.labels;
    if (error instanceof CaptchaError) {
      this.announce(
        error.kind === "load" ? labels.captchaLoadFailed : labels.captchaFailed,
      );
      return;
    }
    if (error instanceof PortalError) {
      if (error.accountCreated) {
        // The account exists: asking again would only be refused. The
        // sign-up form is done; the customer signs in instead.
        this.#offer = null;
        this.#notice =
          error.code === "invalid" && error.status === 0
            ? labels.cookiesBlocked
            : labels.accountCreatedSignIn;
        this.#showMessage(this.#notice);
        return;
      }
      if (error.code === "forbidden") {
        this.#reject("signup-email", labels.emailInUse);
        return;
      }
      if (error.status === 400) {
        // One message for every 400: it covers a failed security check and
        // a refused email address.
        this.#reject("signup-email", labels.captchaFailed);
        return;
      }
      if (error.code === "unauthorized") {
        this.announce(labels.signUpUnavailable);
        return;
      }
    }
    this.announce(this.messageFor(error));
  }

  /** Shows `message` next to the named input, moves focus there and announces it. */
  #reject(name: string, message: string): void {
    const input = this.field<HTMLInputElement>(name);
    if (input) {
      this.fieldError(input, message);
      input.focus();
    }
    this.announce(message);
  }
}

define("foxy-astro-sign-up", FoxySignUp);
