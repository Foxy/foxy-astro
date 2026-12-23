import { clearSession, readSession, writeSession } from "./cookies";
import { PortalError, errorFromResponse, isAbort } from "./errors";
import type { PortalSettings, Session } from "./types";

export interface ClientOptions {
  /** Customer API base URL, such as `https://shop.example.com/s/customer`. */
  base: string;
  /** Where the session is kept. Defaults to cookies. */
  storage?: "cookie" | "local";
  fetch?: typeof fetch;
}

export interface PortalClient {
  readonly base: string;
  /** The store's public customer portal settings, fetched once per page. */
  settings(): Promise<PortalSettings>;
  isSignedIn(): boolean;
  /**
   * A short value that names the current session without revealing it: the
   * first 16 hex characters of the SHA-256 of its token. Null when signed out.
   */
  sessionKey(): Promise<string | null>;
  signIn(
    email: string,
    password: string,
  ): Promise<{ forcePasswordReset: boolean }>;
  signOut(): Promise<void>;
  signUp(input: {
    email: string;
    password: string;
    first_name?: string;
    last_name?: string;
    captchaToken: string;
  }): Promise<void>;
  requestPasswordReset(email: string): Promise<void>;
  changePassword(password: string, passwordOld?: string): Promise<void>;
  /** GETs `<base><path>`. Responses are cached until a write or sign-out. */
  get<T>(
    path: string,
    options?: {
      query?: Record<string, string>;
      fresh?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<T>;
  patch<T>(
    path: string,
    body: unknown,
    options?: { signal?: AbortSignal },
  ): Promise<T>;
  /** Single sign-on URL that opens the checkout signed in, when the store has one. */
  getCheckoutUrl(): string | null;
}

interface SessionStore {
  read(): Session | null;
  write(session: Session, forcePasswordReset?: boolean): void;
  clear(): void;
}

const hasDocument = () => typeof document !== "undefined";

const cookieStore: SessionStore = {
  read: () => (hasDocument() ? readSession(document) : null),
  write: (session) => {
    if (hasDocument()) writeSession(session, document);
  },
  clear: () => {
    if (hasDocument()) clearSession(document);
  },
};

/** Same key and shape as Foxy Elements, so both can share a session. */
const LOCAL_KEY = "session";

interface StoredSession {
  session_token: string;
  expires_in: number;
  jwt: string;
  date_created: string;
  force_password_reset?: boolean;
  sso?: string;
}

function localStorageOrNull(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readStored(): StoredSession | null {
  try {
    const raw = localStorageOrNull()?.getItem(LOCAL_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<StoredSession> | null;
    if (
      !value ||
      typeof value.session_token !== "string" ||
      !value.session_token ||
      typeof value.jwt !== "string" ||
      typeof value.expires_in !== "number" ||
      typeof value.date_created !== "string"
    ) {
      return null;
    }
    return value as StoredSession;
  } catch {
    return null;
  }
}

const localStore: SessionStore = {
  read: () => {
    const stored = readStored();
    if (!stored) return null;
    const start = Date.parse(stored.date_created);
    if (Number.isNaN(start)) return null;
    if (start + stored.expires_in * 1000 < Date.now()) return null;
    const session: Session = {
      sessionToken: stored.session_token,
      jwt: stored.jwt,
      start: stored.date_created,
      expiresIn: stored.expires_in,
    };
    if (stored.sso) session.sso = stored.sso;
    return session;
  },
  write: (session, forcePasswordReset) => {
    const previous = readStored();
    const stored: StoredSession = {
      session_token: session.sessionToken,
      expires_in: session.expiresIn,
      jwt: session.jwt,
      date_created: session.start,
    };
    const force =
      forcePasswordReset ??
      (previous?.session_token === session.sessionToken
        ? previous.force_password_reset
        : undefined);
    if (force !== undefined) stored.force_password_reset = force;
    if (session.sso !== undefined) stored.sso = session.sso;
    try {
      localStorageOrNull()?.setItem(LOCAL_KEY, JSON.stringify(stored));
    } catch {
      // Storage full or blocked: the read-back after sign-in reports it.
    }
  },
  clear: () => {
    try {
      localStorageOrNull()?.removeItem(LOCAL_KEY);
    } catch {
      // Nothing stored that we can reach.
    }
  },
};

function emit(name: string, detail?: unknown): void {
  if (!hasDocument()) return;
  document.dispatchEvent(new CustomEvent(name, { detail }));
}

interface CallOptions {
  body?: unknown;
  /** Send the session token and apply session handling to the response. */
  auth?: boolean;
  signal?: AbortSignal;
}

/** How long a sign-out waits for the server before the page is told. */
const SIGN_OUT_WAIT_MS = 10_000;

class Client implements PortalClient {
  readonly base: string;
  readonly #origin: string;
  readonly #basePath: string;
  readonly #fetch: typeof fetch;
  readonly #store: SessionStore;
  readonly #cache = new Map<string, unknown>();
  /** Bumped whenever the cache is cleared, so late responses are not cached. */
  #generation = 0;
  /** Session token the cached responses belong to. */
  #cacheOwner: string | null = null;
  /** Token whose end has already been announced with `foxy:signout`. */
  #endedToken: string | null = null;
  #settings: Promise<PortalSettings> | null = null;
  /** The sign-out the server has not answered yet. */
  #signingOut: Promise<void> | null = null;
  /** How many times this page has signed in. */
  #signIns = 0;
  #reachedApi = false;
  #warned = false;

  constructor(base: string, options: ClientOptions) {
    const url = new URL(base);
    this.base = base;
    this.#origin = url.origin;
    this.#basePath = url.pathname.replace(/\/+$/, "");
    this.#fetch = options.fetch ?? ((...args) => globalThis.fetch(...args));
    this.#store = options.storage === "local" ? localStore : cookieStore;
  }

  settings(): Promise<PortalSettings> {
    if (!this.#settings) {
      const pending = this.#call<PortalSettings>(
        "GET",
        this.#url("/customer_portal_settings"),
      );
      pending.catch(() => {
        if (this.#settings === pending) this.#settings = null;
      });
      this.#settings = pending;
    }
    return this.#settings;
  }

  isSignedIn(): boolean {
    return this.#store.read() !== null;
  }

  async sessionKey(): Promise<string | null> {
    const token = this.#store.read()?.sessionToken;
    if (!token) return null;
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(token),
    );
    return [...new Uint8Array(digest).slice(0, 8)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  }

  async signIn(
    email: string,
    password: string,
  ): Promise<{ forcePasswordReset: boolean }> {
    // Never sends an existing token: the server would reuse that session.
    const body = await this.#call<Record<string, unknown> | undefined>(
      "POST",
      this.#url("/authenticate"),
      { body: { email, password } },
    );

    const data: Record<string, unknown> = body ?? {};
    const { session_token, jwt, expires_in, sso } = data;
    if (
      typeof session_token !== "string" ||
      !session_token ||
      typeof jwt !== "string" ||
      typeof expires_in !== "number"
    ) {
      throw this.#fail(
        new PortalError(
          "server",
          "The Customer API sent an unexpected sign-in response.",
          200,
        ),
      );
    }

    const forcePasswordReset = data.force_password_reset === true;
    const session: Session = {
      sessionToken: session_token,
      jwt,
      start: new Date().toISOString(),
      expiresIn: expires_in,
    };
    if (typeof sso === "string" && sso) session.sso = sso;

    this.#store.write(session, forcePasswordReset);
    if (this.#store.read()?.sessionToken !== session_token) {
      this.#store.clear();
      throw this.#fail(
        new PortalError(
          "invalid",
          "The browser refused to store the session. Cookies or site storage may be blocked, or the page is not served over HTTPS.",
        ),
      );
    }

    this.#clearCache();
    this.#cacheOwner = session_token;
    this.#signIns++;
    emit("foxy:signin", { forcePasswordReset });
    return { forcePasswordReset };
  }

  signOut(): Promise<void> {
    const token = this.#store.read()?.sessionToken;
    if (!token) {
      this.#store.clear();
      this.#clearCache();
      // Another call may still be telling the server: wait for that one.
      return this.#signingOut ?? Promise.resolve();
    }
    const signingOut = this.#endSession(token);
    this.#signingOut = signingOut;
    void signingOut.finally(() => {
      if (this.#signingOut === signingOut) this.#signingOut = null;
    });
    return signingOut;
  }

  async #endSession(token: string): Promise<void> {
    // Cleared before the server answers, so that nothing uses the session
    // while the sign-out is in progress.
    this.#store.clear();
    this.#clearCache();
    this.#endedToken = token;
    const signIns = this.#signIns;
    // `keepalive` lets the request finish when the page is left: without it
    // the server would never hear of the sign-out.
    const sent = this.#send("DELETE", this.#url("/authenticate"), {
      token,
      keepalive: true,
    }).catch(() => {
      // The local session is cleared either way.
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      sent,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, SIGN_OUT_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    // Someone may have signed in on this page while the server was answering.
    // A sign-in in another tab does not count: this page still has to be told.
    if (this.#signIns === signIns) emit("foxy:signout");
  }

  async signUp(input: {
    email: string;
    password: string;
    first_name?: string;
    last_name?: string;
    captchaToken: string;
  }): Promise<void> {
    const { email, password, first_name, last_name, captchaToken } = input;
    await this.#call("POST", this.#url("/sign_up"), {
      body: {
        email,
        password,
        first_name,
        last_name,
        verification: { type: "hcaptcha", token: captchaToken },
      },
    });
    // The account exists from here on, whatever the sign-in does.
    emit("foxy:signup");
    try {
      await this.signIn(email, password);
    } catch (error) {
      if (error instanceof PortalError) error.accountCreated = true;
      throw error;
    }
  }

  async requestPasswordReset(email: string): Promise<void> {
    await this.#call("POST", this.#url("/forgot_password"), {
      body: { email },
    });
  }

  async changePassword(password: string, passwordOld?: string): Promise<void> {
    const body: Record<string, string> = { password };
    if (passwordOld !== undefined) body.password_old = passwordOld;
    await this.patch("/", body);
    // The temporary password is gone, so no reset is pending any more.
    const session = this.#store.read();
    if (session) this.#store.write(session, false);
    emit("foxy:passwordreset");
  }

  async get<T>(
    path: string,
    options: {
      query?: Record<string, string>;
      fresh?: boolean;
      signal?: AbortSignal;
    } = {},
  ): Promise<T> {
    const url = this.#url(path, options.query);
    const owner = this.#store.read()?.sessionToken ?? null;
    if (owner !== this.#cacheOwner) {
      this.#clearCache();
      this.#cacheOwner = owner;
    }
    if (!options.fresh && this.#cache.has(url)) {
      return structuredClone(this.#cache.get(url)) as T;
    }
    const generation = this.#generation;
    const data = await this.#call<T>("GET", url, {
      auth: true,
      signal: options.signal,
    });
    if (generation === this.#generation) this.#cache.set(url, data);
    return structuredClone(data);
  }

  patch<T>(
    path: string,
    body: unknown,
    options: { signal?: AbortSignal } = {},
  ): Promise<T> {
    return this.#call<T>("PATCH", this.#url(path), {
      body,
      auth: true,
      signal: options.signal,
    });
  }

  getCheckoutUrl(): string | null {
    return this.#store.read()?.sso ?? null;
  }

  /** Full URL for `path`, which must start with `/` and stay under the base. */
  #url(path: string, query?: Record<string, string>): string {
    if (!path.startsWith("/")) {
      throw new TypeError(`Customer API paths must start with "/": ${path}`);
    }
    const url = new URL(this.#origin + this.#basePath + path);
    if (query) {
      const params = new URLSearchParams(url.search);
      for (const [key, value] of Object.entries(query)) params.set(key, value);
      url.search = params.toString();
    }
    if (
      url.origin !== this.#origin ||
      !url.pathname.startsWith(this.#basePath + "/")
    ) {
      throw new TypeError(`Customer API path leaves the base URL: ${path}`);
    }
    return url.href;
  }

  #clearCache(): void {
    this.#cache.clear();
    this.#generation++;
  }

  /** Announces an error, then returns it for throwing. */
  #fail(error: PortalError): PortalError {
    emit("foxy:error", error);
    return error;
  }

  /**
   * One request. Throws `PortalError` code `network` when no response
   * arrives, and rethrows an abort as it is. Redirects are refused, so the
   * session token is never sent on to another URL.
   */
  async #send(
    method: string,
    url: string,
    options: {
      body?: unknown;
      token?: string;
      signal?: AbortSignal;
      keepalive?: boolean;
    },
  ): Promise<Response> {
    const headers: Record<string, string> = { "FOXY-API-VERSION": "1" };
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    if (options.body !== undefined)
      headers["Content-Type"] = "application/json";
    try {
      const response = await this.#fetch(url, {
        method,
        headers,
        body:
          options.body === undefined ? undefined : JSON.stringify(options.body),
        credentials: "omit",
        redirect: "error",
        signal: options.signal,
        keepalive: options.keepalive,
      });
      this.#reachedApi = true;
      return response;
    } catch (error) {
      if (isAbort(error, options.signal)) throw error;
      if (!this.#reachedApi && !this.#warned) {
        this.#warned = true;
        const origin =
          typeof location === "undefined" ? "this site" : location.origin;
        console.warn(
          `Foxy: could not reach the Customer API at ${this.base}. Check that ${origin} is listed in "Allowed origins" in the store's customer portal settings.`,
        );
      }
      throw new PortalError("network", "Could not reach the Customer API.");
    }
  }

  async #call<T>(
    method: string,
    url: string,
    options: CallOptions = {},
  ): Promise<T> {
    const token = options.auth ? this.#store.read()?.sessionToken : undefined;
    const write = method !== "GET";
    if (write) this.#clearCache();
    try {
      const response = await this.#send(method, url, {
        body: options.body,
        token,
        signal: options.signal,
      });
      if (!response.ok) {
        let error: PortalError;
        try {
          error = await errorFromResponse(response, options.signal);
        } finally {
          // The server refused the token: that holds even when an abort cut
          // off the rest of its answer.
          if (response.status === 401 && token) this.#unauthorized(token);
        }
        throw error;
      }
      const data = await this.#json<T>(response, options.signal);
      if (token) this.#slide(token);
      return data;
    } catch (error) {
      // An abort is rethrown as it is, never as a PortalError, so it is not
      // reported: it is the caller's choice, not a failure.
      if (error instanceof PortalError) emit("foxy:error", error);
      throw error;
    } finally {
      if (write) this.#clearCache();
    }
  }

  /** The response body as JSON. Rethrows an abort while it is read as it is. */
  async #json<T>(response: Response, signal?: AbortSignal): Promise<T> {
    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      if (isAbort(error, signal)) throw error;
      throw new PortalError(
        "network",
        "The connection to the Customer API was interrupted.",
        response.status,
      );
    }
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new PortalError(
        "server",
        "The Customer API sent a response that is not JSON.",
        response.status,
      );
    }
  }

  /** Restarts the session lifetime after a successful authenticated call. */
  #slide(token: string): void {
    const session = this.#store.read();
    if (session?.sessionToken !== token) return;
    this.#store.write({ ...session, start: new Date().toISOString() });
  }

  /** The server no longer accepts `token`: end the session once. */
  #unauthorized(token: string): void {
    const current = this.#store.read();
    // A newer session replaced the one that failed: leave it alone.
    if (current && current.sessionToken !== token) return;
    this.#store.clear();
    this.#clearCache();
    if (this.#endedToken !== token) {
      this.#endedToken = token;
      emit("foxy:signout");
    }
  }
}

const clients = new Map<string, Client>();

/**
 * The client for `options.base`. Every call with the same base returns the
 * same instance; options other than `base` apply only to the first call.
 */
export function getClient(options: ClientOptions): PortalClient {
  const base = options.base.replace(/\/+$/, "");
  let client = clients.get(base);
  if (!client) {
    client = new Client(base, options);
    clients.set(base, client);
  }
  return client;
}

/** Customer API base URL for a store domain such as `shop.example.com`. */
export function baseFor(storeDomain: string): string {
  const domain = storeDomain
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
  return `https://${domain}/s/customer`;
}
