/**
 * Mounts Foxy's hosted card-entry page in an iframe and talks to it. Card
 * data stays inside the iframe: this page only ever sees the token the form
 * returns, and only for as long as it takes to pass it on.
 *
 * The page is connected through a private message channel. One end is handed
 * to the iframe's window with the iframe's exact origin as the target, so no
 * other page can receive it. Everything after that travels on the channel,
 * which nobody else holds, and the window's own `message` events are never
 * listened to.
 */

export interface CardEmbedOptions {
  /** Address of the card-entry page. Must be `https:`. */
  url: string;
  /** Style values for the form, such as colours and the font family. */
  style?: Record<string, string>;
  lang?: string;
  translations?: Record<string, string>;
  /** Accessible name of the iframe. */
  title?: string;
}

export type CardEmbedErrorKind = "timeout" | "failed" | "closed";

/** The card form did not get ready, was closed, or did not give a token. */
export class CardEmbedError extends Error {
  constructor(readonly kind: CardEmbedErrorKind) {
    super(`The card form reported: ${kind}.`);
    this.name = "CardEmbedError";
  }
}

/** Where the current connection to the form stands. */
export type CardEmbedState = "connecting" | "ready" | "failed";

export interface CardEmbed {
  readonly iframe: HTMLIFrameElement;
  /** Settles when the form is ready; rejects on timeout or when destroyed first. */
  readonly ready: Promise<void>;
  /** Asks the form to tokenize the card; rejects when the form reports a failure. */
  tokenize(): Promise<string>;
  clear(): void;
  destroy(): void;
  /** Called when Enter is pressed inside the form. */
  onSubmit?: () => void;
  /**
   * Called when the form starts connecting (each time its page loads), when
   * it reports ready, and when a connection gets no ready in time. `ready`
   * only covers the first connection; this covers every one.
   */
  onState?: (state: CardEmbedState) => void;
}

/** How long the form may take to report ready. */
export const READY_TIMEOUT_MS = 15_000;
/** How long a tokenization may take before it counts as failed. */
export const TOKENIZE_TIMEOUT_MS = 60_000;

/** Messages longer than this are ignored. */
const MAX_MESSAGE_LENGTH = 16_384;
const MAX_TOKEN_LENGTH = 8_192;
const MAX_HEIGHT_PX = 2_000;

interface Pending {
  resolve(token: string): void;
  reject(error: CardEmbedError): void;
  timer: ReturnType<typeof setTimeout>;
}

/** The decoded message when it is a JSON object with a string `type`. */
function parse(
  data: unknown,
): (Record<string, unknown> & { type: string }) | null {
  if (typeof data !== "string" || data.length > MAX_MESSAGE_LENGTH) return null;
  try {
    const value: unknown = JSON.parse(data);
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      typeof (value as { type?: unknown }).type === "string"
    ) {
      return value as Record<string, unknown> & { type: string };
    }
  } catch {
    // Not JSON.
  }
  return null;
}

/**
 * A height in pixels within bounds, rounded up to a whole pixel, else null.
 * Browsers report heights such as `152.796875px`, so long fractions are fine.
 */
function heightOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^([0-9]{1,5}(?:\.[0-9]{1,20})?)px$/.exec(value);
  if (!match) return null;
  const pixels = Number(match[1]);
  return pixels > 0 && pixels <= MAX_HEIGHT_PX
    ? `${Math.ceil(pixels)}px`
    : null;
}

export function mountCardEmbed(
  container: HTMLElement,
  options: CardEmbedOptions,
): CardEmbed {
  const address = new URL(options.url);
  if (address.protocol !== "https:") {
    throw new TypeError("The card form must be served over https.");
  }

  const iframe = container.ownerDocument.createElement("iframe");
  iframe.className = "foxy-card-frame";
  iframe.title = options.title ?? "";
  iframe.style.border = "0";
  iframe.style.width = "100%";
  iframe.style.height = "100px";

  let destroyed = false;
  let isReady = false;
  let port: MessagePort | null = null;
  const pending = new Map<string, Pending>();

  let settleReady!: { resolve(): void; reject(error: CardEmbedError): void };
  const ready = new Promise<void>((resolve, reject) => {
    settleReady = { resolve, reject };
  });
  // The caller may never look at `ready`; that is not an unhandled rejection.
  ready.catch(() => {});
  let readyTimer: ReturnType<typeof setTimeout>;
  /** Waits for a ready message; each connection gets its own wait. */
  const armTimer = () => {
    clearTimeout(readyTimer);
    readyTimer = setTimeout(() => {
      settleReady.reject(new CardEmbedError("timeout"));
      embed.onState?.("failed");
    }, READY_TIMEOUT_MS);
  };
  armTimer();

  const send = (message: Record<string, unknown>) =>
    port?.postMessage(JSON.stringify(message));

  const failPending = (kind: CardEmbedErrorKind) => {
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(new CardEmbedError(kind));
    }
    pending.clear();
  };

  const closePort = () => {
    if (!port) return;
    port.onmessage = null;
    port.close();
    port = null;
  };

  const onMessage = (event: MessageEvent) => {
    if (destroyed) return;
    const message = parse(event.data);
    if (!message) return;
    switch (message.type) {
      case "ready":
        isReady = true;
        send({
          type: "config",
          style: options.style,
          lang: options.lang,
          translations: options.translations,
          disabled: false,
          readonly: false,
        });
        clearTimeout(readyTimer);
        settleReady.resolve();
        embed.onState?.("ready");
        break;
      case "resize": {
        const height = heightOf(message.height);
        if (height) iframe.style.height = height;
        break;
      }
      case "submit":
        embed.onSubmit?.();
        break;
      case "tokenization_response": {
        // Only an answer to a request of ours counts, by its id.
        if (typeof message.id !== "string") break;
        const request = pending.get(message.id);
        if (!request) break;
        pending.delete(message.id);
        clearTimeout(request.timer);
        const { token } = message;
        if (
          typeof token === "string" &&
          token !== "" &&
          token.length <= MAX_TOKEN_LENGTH
        ) {
          request.resolve(token);
        } else {
          request.reject(new CardEmbedError("failed"));
        }
        break;
      }
    }
  };

  /** Hands the page a fresh channel each time it loads. */
  const connect = () => {
    if (destroyed) return;
    failPending("failed");
    closePort();
    isReady = false;
    armTimer();
    embed.onState?.("connecting");
    const channel = new MessageChannel();
    channel.port1.onmessage = onMessage;
    port = channel.port1;
    try {
      // The exact origin: a page at any other origin never receives the port.
      iframe.contentWindow?.postMessage("connect", address.origin, [
        channel.port2,
      ]);
    } catch {
      closePort();
      channel.port2.close();
    }
  };
  iframe.addEventListener("load", connect);

  const embed: CardEmbed = {
    iframe,
    ready,
    tokenize() {
      if (destroyed) return Promise.reject(new CardEmbedError("closed"));
      if (!port || !isReady)
        return Promise.reject(new CardEmbedError("failed"));
      return new Promise<string>((resolve, reject) => {
        const id = crypto.randomUUID();
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new CardEmbedError("timeout"));
        }, TOKENIZE_TIMEOUT_MS);
        pending.set(id, { resolve, reject, timer });
        send({ type: "tokenization_request", id });
      });
    },
    clear() {
      if (isReady) send({ type: "clear" });
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearTimeout(readyTimer);
      settleReady.reject(new CardEmbedError("closed"));
      failPending("closed");
      closePort();
      iframe.removeEventListener("load", connect);
      iframe.remove();
    },
  };

  iframe.src = address.href;
  container.append(iframe);
  return embed;
}
