// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mountCardEmbed,
  READY_TIMEOUT_MS,
  TOKENIZE_TIMEOUT_MS,
  type CardEmbed,
} from "./card-embed";

const URL_ = "https://embed.example.com/card.html?template_set_id=7";
const ORIGIN = "https://embed.example.com";

interface Posted {
  message: unknown;
  origin: string;
  transfer: MessagePort[];
}

/** What the page inside the iframe would see and do. */
interface Frame {
  posted: Posted[];
  /** The connection the page got with the latest `connect`. */
  connect(): Device;
}

interface Device {
  /** JSON messages the embed sent through the port. */
  received: Array<Record<string, unknown>>;
  send(message: unknown): void;
  close(): void;
  /** True once the other end of the channel has been closed. */
  closed: boolean;
}

const devices: Device[] = [];
let container: HTMLElement;

/** Gives the iframe a fake window and fires its `load` event. */
function load(embed: CardEmbed): Frame {
  const posted: Posted[] = [];
  Object.defineProperty(embed.iframe, "contentWindow", {
    configurable: true,
    value: {
      postMessage(message: unknown, origin: string, transfer: MessagePort[]) {
        posted.push({ message, origin, transfer });
      },
    },
  });
  embed.iframe.dispatchEvent(new Event("load"));
  return {
    posted,
    connect() {
      const port = posted.at(-1)!.transfer[0];
      const received: Array<Record<string, unknown>> = [];
      port.onmessage = (event) => {
        received.push(JSON.parse(String(event.data)));
      };
      const device: Device = {
        received,
        send: (message) =>
          port.postMessage(
            typeof message === "string" ? message : JSON.stringify(message),
          ),
        close: () => port.close(),
        closed: false,
      };
      port.addEventListener("close", () => {
        device.closed = true;
      });
      devices.push(device);
      return device;
    },
  };
}

function mounted(options: Partial<Parameters<typeof mountCardEmbed>[1]> = {}) {
  const embed = mountCardEmbed(container, { url: URL_, ...options });
  const frame = load(embed);
  const device = frame.connect();
  return { embed, frame, device };
}

/** A mounted embed whose page has said it is ready. */
async function readied(
  options: Partial<Parameters<typeof mountCardEmbed>[1]> = {},
) {
  const made = mounted(options);
  made.device.send({ type: "ready" });
  await made.embed.ready;
  return made;
}

/** Waits until the page has received a message of this type. */
async function requestOf(device: Device, type: string) {
  await vi.waitFor(() =>
    expect(device.received.some((m) => m.type === type)).toBe(true),
  );
  return device.received.filter((m) => m.type === type).at(-1)!;
}

/** Lets queued port messages arrive. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  // Detached from the document, so the test DOM does not try to load the
  // iframe's page.
  container = document.createElement("div");
});

afterEach(() => {
  for (const device of devices.splice(0)) device.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("mountCardEmbed: the iframe", () => {
  it("creates an https iframe with a descriptive title and no extra permissions", () => {
    const embed = mountCardEmbed(container, {
      url: URL_,
      title: "Card details",
    });
    expect(embed.iframe.parentElement).toBe(container);
    expect(embed.iframe.getAttribute("src")).toBe(URL_);
    expect(embed.iframe.title).toBe("Card details");
    expect(embed.iframe.hasAttribute("allow")).toBe(false);
    expect(embed.iframe.hasAttribute("sandbox")).toBe(false);
    embed.destroy();
  });

  it.each([
    "http://embed.example.com/card.html",
    "javascript:alert(1)",
    "data:text/html,hi",
    "//embed.example.com/card.html",
    "/card.html",
    "not a url",
    "",
  ])("refuses the address %j", (url) => {
    expect(() => mountCardEmbed(container, { url })).toThrow();
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("posts nothing before the iframe has loaded", () => {
    const embed = mountCardEmbed(container, { url: URL_ });
    const posted: unknown[] = [];
    Object.defineProperty(embed.iframe, "contentWindow", {
      value: { postMessage: (...args: unknown[]) => posted.push(args) },
    });
    expect(posted).toEqual([]);
    embed.destroy();
  });
});

describe("mountCardEmbed: connecting", () => {
  it("posts connect once, with one transferred port, to the iframe's exact origin", () => {
    const embed = mountCardEmbed(container, { url: URL_ });
    const { posted } = load(embed);
    expect(posted).toHaveLength(1);
    expect(posted[0].message).toBe("connect");
    expect(posted[0].origin).toBe(ORIGIN);
    expect(posted[0].origin).not.toBe("*");
    expect(posted[0].transfer).toHaveLength(1);
    expect(typeof posted[0].transfer[0].postMessage).toBe("function");
    embed.destroy();
  });

  it("does not throw when the iframe has no window", () => {
    const embed = mountCardEmbed(container, { url: URL_ });
    Object.defineProperty(embed.iframe, "contentWindow", { value: null });
    expect(() => embed.iframe.dispatchEvent(new Event("load"))).not.toThrow();
    embed.destroy();
  });

  it("opens a new channel when the iframe loads again, and drops the old one", async () => {
    const embed = mountCardEmbed(container, { url: URL_ });
    const frame = load(embed);
    const first = frame.connect();
    first.send({ type: "ready" });
    await embed.ready;
    const pending = embed.tokenize();
    const rejected = expect(pending).rejects.toBeDefined();
    await requestOf(first, "tokenization_request");

    embed.iframe.dispatchEvent(new Event("load"));
    expect(frame.posted).toHaveLength(2);
    expect(frame.posted[1].transfer[0]).not.toBe(frame.posted[0].transfer[0]);
    expect(frame.posted[1].origin).toBe(ORIGIN);
    await rejected;
    // The new page is not ready yet.
    await expect(embed.tokenize()).rejects.toBeDefined();
    embed.destroy();
  });
});

describe("mountCardEmbed: config", () => {
  it("sends the config when the page reports ready, and again on the next ready", async () => {
    const { embed, device } = mounted({
      style: { "--a": "red" },
      lang: "es",
      translations: { "default.status.idle": "Hola" },
    });
    await settle();
    expect(device.received).toEqual([]);
    device.send({ type: "ready" });
    await embed.ready;
    expect(await requestOf(device, "config")).toEqual({
      type: "config",
      style: { "--a": "red" },
      lang: "es",
      translations: { "default.status.idle": "Hola" },
      disabled: false,
      readonly: false,
    });
    device.send({ type: "ready" });
    await vi.waitFor(() =>
      expect(device.received.filter((m) => m.type === "config")).toHaveLength(
        2,
      ),
    );
    embed.destroy();
  });
});

describe("mountCardEmbed: messages from the page", () => {
  it.each([
    ["123px", "123px"],
    ["123.5px", "124px"],
    // What real browsers report.
    ["152.796875px", "153px"],
    ["18.333333969116211px", "19px"],
    ["2000px", "2000px"],
    ["0.5px", "1px"],
  ])(
    "sets the iframe height from a resize of %s to %s",
    async (height, expected) => {
      const { embed, device } = mounted();
      device.send({ type: "resize", height: "40px" });
      await vi.waitFor(() => expect(embed.iframe.style.height).toBe("40px"));
      device.send({ type: "resize", height });
      await vi.waitFor(() => expect(embed.iframe.style.height).toBe(expected));
      embed.destroy();
    },
  );

  it.each([
    "100px; display: none",
    "calc(100% + 1px)",
    "-5px",
    "100",
    "100em",
    "0px",
    "99999px",
    "2000.5px",
    "123456px",
    ".5px",
    "1.px",
    "1e3px",
    "0.0px",
    "1." + "1".repeat(21) + "px",
    "",
    100,
    null,
    ["1px"],
  ])("ignores the resize height %j", async (height) => {
    const { embed, device } = mounted();
    device.send({ type: "resize", height: "40px" });
    await vi.waitFor(() => expect(embed.iframe.style.height).toBe("40px"));
    device.send({ type: "resize", height });
    await settle();
    expect(embed.iframe.style.height).toBe("40px");
    embed.destroy();
  });

  it("calls onSubmit when the page reports Enter", async () => {
    const { embed, device } = mounted();
    const onSubmit = vi.fn();
    embed.onSubmit = onSubmit;
    device.send({ type: "submit" });
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    embed.destroy();
  });

  it("settles ready when the page says so", async () => {
    const { embed, device } = mounted();
    let done = false;
    void embed.ready.then(() => (done = true));
    await settle();
    expect(done).toBe(false);
    device.send({ type: "ready" });
    await embed.ready;
    expect(done).toBe(true);
    embed.destroy();
  });

  it("clear asks the page to clear its fields", async () => {
    const { embed, device } = await readied();
    embed.clear();
    expect(await requestOf(device, "clear")).toEqual({ type: "clear" });
    embed.destroy();
  });
});

describe("mountCardEmbed: tokenize", () => {
  it("resolves with the token of the response that carries the request's id", async () => {
    const { embed, device } = await readied();
    const result = embed.tokenize();
    const request = await requestOf(device, "tokenization_request");
    expect(typeof request.id).toBe("string");

    let settled = false;
    void result.then(
      () => (settled = true),
      () => (settled = true),
    );
    device.send({
      type: "tokenization_response",
      id: "another-id",
      token: "wrong",
    });
    await settle();
    expect(settled).toBe(false);

    device.send({
      type: "tokenization_response",
      id: request.id,
      token: "tok_1",
    });
    await expect(result).resolves.toBe("tok_1");
    embed.destroy();
  });

  it("matches concurrent requests by id", async () => {
    const { embed, device } = await readied();
    const first = embed.tokenize();
    const second = embed.tokenize();
    await vi.waitFor(() =>
      expect(
        device.received.filter((m) => m.type === "tokenization_request"),
      ).toHaveLength(2),
    );
    const [one, two] = device.received.filter(
      (m) => m.type === "tokenization_request",
    );
    expect(one.id).not.toBe(two.id);
    device.send({ type: "tokenization_response", id: two.id, token: "b" });
    device.send({ type: "tokenization_response", id: one.id, token: "a" });
    await expect(first).resolves.toBe("a");
    await expect(second).resolves.toBe("b");
    embed.destroy();
  });

  it.each([
    ["null", null],
    ["an empty string", ""],
    ["missing", undefined],
    ["a number", 5],
    ["an object", { x: 1 }],
    ["an array", ["tok"]],
    ["false", false],
    ["an oversized string", "t".repeat(9000)],
  ])("rejects when the token is %s", async (_name, token) => {
    const { embed, device } = await readied();
    const result = embed.tokenize();
    const rejected = expect(result).rejects.toMatchObject({ kind: "failed" });
    const request = await requestOf(device, "tokenization_request");
    device.send({ type: "tokenization_response", id: request.id, token });
    await rejected;
    embed.destroy();
  });

  it("ignores a second response for the same id", async () => {
    const { embed, device } = await readied();
    const result = embed.tokenize();
    const request = await requestOf(device, "tokenization_request");
    device.send({ type: "tokenization_response", id: request.id, token: "a" });
    await expect(result).resolves.toBe("a");
    device.send({ type: "tokenization_response", id: request.id, token: "b" });
    await settle();
    // The old id opens nothing: a new request stays pending until its own answer.
    const next = embed.tokenize();
    let settled = false;
    void next.then(
      () => (settled = true),
      () => (settled = true),
    );
    const requests = () =>
      device.received.filter((m) => m.type === "tokenization_request");
    await vi.waitFor(() => expect(requests()).toHaveLength(2));
    device.send({ type: "tokenization_response", id: request.id, token: "c" });
    await settle();
    expect(settled).toBe(false);
    expect(requests()[1].id).not.toBe(request.id);
    device.send({
      type: "tokenization_response",
      id: requests()[1].id,
      token: "d",
    });
    await expect(next).resolves.toBe("d");
    embed.destroy();
  });

  it("rejects before the page is ready and sends nothing", async () => {
    const { embed, device } = mounted();
    await expect(embed.tokenize()).rejects.toMatchObject({ kind: "failed" });
    await settle();
    expect(device.received).toEqual([]);
    embed.destroy();
  });

  it("rejects after destroy", async () => {
    const { embed } = await readied();
    embed.destroy();
    await expect(embed.tokenize()).rejects.toMatchObject({ kind: "closed" });
  });

  it("rejects an answer that never comes after the timeout", async () => {
    const { embed } = await readied();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const result = embed.tokenize();
    const rejected = expect(result).rejects.toMatchObject({ kind: "timeout" });
    await vi.advanceTimersByTimeAsync(TOKENIZE_TIMEOUT_MS + 1);
    await rejected;
    embed.destroy();
  });
});

describe("mountCardEmbed: readiness of each connection", () => {
  it("reports connecting on load and ready when the page says so", async () => {
    const states: string[] = [];
    const embed = mountCardEmbed(container, { url: URL_ });
    embed.onState = (state) => states.push(state);
    const frame = load(embed);
    expect(states).toEqual(["connecting"]);
    const device = frame.connect();
    device.send({ type: "ready" });
    await embed.ready;
    expect(states).toEqual(["connecting", "ready"]);
    embed.destroy();
  });

  it("is not ready again after the iframe loads again, until the new ready", async () => {
    const states: string[] = [];
    const embed = mountCardEmbed(container, { url: URL_ });
    embed.onState = (state) => states.push(state);
    const frame = load(embed);
    const first = frame.connect();
    first.send({ type: "ready" });
    await embed.ready;

    embed.iframe.dispatchEvent(new Event("load"));
    expect(states).toEqual(["connecting", "ready", "connecting"]);
    await expect(embed.tokenize()).rejects.toMatchObject({ kind: "failed" });
    const second = frame.connect();
    second.send({ type: "ready" });
    await vi.waitFor(() =>
      expect(states).toEqual(["connecting", "ready", "connecting", "ready"]),
    );
    const result = embed.tokenize();
    const request = await requestOf(second, "tokenization_request");
    second.send({
      type: "tokenization_response",
      id: request.id,
      token: "tok",
    });
    await expect(result).resolves.toBe("tok");
    embed.destroy();
  });

  it("arms the timeout again for the new connection", async () => {
    const states: string[] = [];
    const embed = mountCardEmbed(container, { url: URL_ });
    embed.onState = (state) => states.push(state);
    const frame = load(embed);
    frame.connect().send({ type: "ready" });
    await embed.ready;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // The first connection's timer is long gone; the reload starts a new one.
    embed.iframe.dispatchEvent(new Event("load"));
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS - 1);
    expect(states).not.toContain("failed");
    await vi.advanceTimersByTimeAsync(1);
    expect(states.at(-1)).toBe("failed");
    embed.destroy();
  });

  it("reports failed when the first connection never gets ready", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const states: string[] = [];
    const embed = mountCardEmbed(container, { url: URL_ });
    embed.onState = (state) => states.push(state);
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS);
    expect(states).toEqual(["failed"]);
    embed.destroy();
  });

  it("does not report anything after destroy", () => {
    const states: string[] = [];
    const embed = mountCardEmbed(container, { url: URL_ });
    embed.onState = (state) => states.push(state);
    embed.destroy();
    embed.iframe.dispatchEvent(new Event("load"));
    expect(states).toEqual([]);
  });
});

describe("mountCardEmbed: ready timeout", () => {
  it("rejects ready after 15 seconds without a ready message", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const embed = mountCardEmbed(container, { url: URL_ });
    const rejected = expect(embed.ready).rejects.toMatchObject({
      kind: "timeout",
    });
    expect(READY_TIMEOUT_MS).toBe(15_000);
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS - 1);
    let early = false;
    embed.ready.catch(() => (early = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(early).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
    embed.destroy();
  });

  it("does not time out once ready", async () => {
    const { embed } = await readied();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS * 2);
    await expect(embed.ready).resolves.toBeUndefined();
    embed.destroy();
  });
});

describe("mountCardEmbed: destroy", () => {
  it("removes the iframe, rejects pending requests and ignores later messages", async () => {
    const { embed, device } = await readied();
    const onSubmit = vi.fn();
    embed.onSubmit = onSubmit;
    const pending = embed.tokenize();
    const rejected = expect(pending).rejects.toMatchObject({ kind: "closed" });
    await requestOf(device, "tokenization_request");

    embed.destroy();
    expect(embed.iframe.parentElement).toBeNull();
    await rejected;
    device.send({ type: "submit" });
    await settle();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("closes the port it kept", async () => {
    const { embed, device } = await readied();
    expect(device.closed).toBe(false);
    embed.destroy();
    await vi.waitFor(() => expect(device.closed).toBe(true));
  });

  it("is safe to call twice, and a late load does nothing", () => {
    const embed = mountCardEmbed(container, { url: URL_ });
    const { posted } = load(embed);
    embed.destroy();
    expect(() => embed.destroy()).not.toThrow();
    embed.iframe.dispatchEvent(new Event("load"));
    expect(posted).toHaveLength(1);
  });

  it("rejects ready when destroyed before it", async () => {
    const embed = mountCardEmbed(container, { url: URL_ });
    const rejected = expect(embed.ready).rejects.toMatchObject({
      kind: "closed",
    });
    embed.destroy();
    await rejected;
  });
});

describe("mountCardEmbed: hostile or malformed messages", () => {
  it.each([
    ["no id", { type: "tokenization_response", token: "x" }],
    ["a null id", { type: "tokenization_response", id: null, token: "x" }],
    ["a numeric id", { type: "tokenization_response", id: 1, token: "x" }],
    ["an object id", { type: "tokenization_response", id: {}, token: "x" }],
  ])(
    "leaves a pending request waiting for a response with %s",
    async (_n, message) => {
      const { embed, device } = await readied();
      const result = embed.tokenize();
      let settled = false;
      void result.then(
        () => (settled = true),
        () => (settled = true),
      );
      const request = await requestOf(device, "tokenization_request");
      device.send(message);
      await settle();
      expect(settled).toBe(false);
      device.send({
        type: "tokenization_response",
        id: request.id,
        token: "real",
      });
      await expect(result).resolves.toBe("real");
      embed.destroy();
    },
  );

  it.each([
    ["not JSON", "{nope"],
    ["JSON null", "null"],
    ["a JSON number", "5"],
    ["a JSON array", "[1,2]"],
    ["a JSON string", '"ready"'],
    ["an unknown type", JSON.stringify({ type: "evil", token: "x" })],
    ["a missing type", JSON.stringify({ token: "x" })],
    ["a non-string type", JSON.stringify({ type: 5 })],
    ["an oversized string", `{"type":"ready","pad":"${"x".repeat(40000)}"}`],
  ])("ignores %s without throwing", async (_name, raw) => {
    const { embed, device } = mounted();
    const onSubmit = vi.fn();
    embed.onSubmit = onSubmit;
    const pending = embed.tokenize();
    pending.catch(() => {});
    device.send(raw);
    await settle();
    // Still not ready: an oversized or malformed "ready" did not count.
    expect(device.received).toEqual([]);
    expect(onSubmit).not.toHaveBeenCalled();
    embed.destroy();
  });

  it.each([
    "{nope",
    "null",
    "[1,2]",
    JSON.stringify({ type: "evil", token: "x" }),
    JSON.stringify({
      type: "tokenization_response",
      id: "x".repeat(40000),
      token: "t",
    }),
  ])(
    "leaves a pending request waiting after the junk message %#",
    async (raw) => {
      const { embed, device } = await readied();
      const result = embed.tokenize();
      let settled = false;
      void result.then(
        () => (settled = true),
        () => (settled = true),
      );
      await requestOf(device, "tokenization_request");
      device.send(raw);
      await settle();
      expect(settled).toBe(false);
      embed.destroy();
      await result.catch(() => {});
    },
  );

  it("ignores a message whose data is not a string", async () => {
    const { embed, frame } = mounted();
    const port = frame.posted[0].transfer[0];
    const onSubmit = vi.fn();
    embed.onSubmit = onSubmit;
    port.postMessage({ type: "submit" });
    port.postMessage(42);
    await settle();
    expect(onSubmit).not.toHaveBeenCalled();
    embed.destroy();
  });

  it("never answers a token that was not asked for", async () => {
    const { embed, device } = await readied();
    const result = embed.tokenize();
    let settled = false;
    void result.then(
      () => (settled = true),
      () => (settled = true),
    );
    await requestOf(device, "tokenization_request");
    device.send({
      type: "tokenization_response",
      id: "guess",
      token: "stolen",
    });
    await settle();
    expect(settled).toBe(false);
    embed.destroy();
    await result.catch(() => {});
  });

  it("does not listen to the window: messages from other origins or sources have no effect", async () => {
    const { embed, device } = await readied();
    const onSubmit = vi.fn();
    embed.onSubmit = onSubmit;
    const result = embed.tokenize();
    let settled = false;
    void result.then(
      () => (settled = true),
      () => (settled = true),
    );
    const request = await requestOf(device, "tokenization_request");
    const payloads = [
      JSON.stringify({ type: "submit" }),
      JSON.stringify({
        type: "tokenization_response",
        id: request.id,
        token: "attacker",
      }),
    ];
    for (const data of payloads) {
      // Wrong origin, and the iframe's origin from the wrong window.
      window.dispatchEvent(
        new MessageEvent("message", { data, origin: "https://evil.example" }),
      );
      window.dispatchEvent(
        new MessageEvent("message", { data, origin: ORIGIN, source: window }),
      );
      window.dispatchEvent(
        new MessageEvent("message", { data, origin: ORIGIN }),
      );
    }
    await settle();
    expect(settled).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
    device.send({
      type: "tokenization_response",
      id: request.id,
      token: "real",
    });
    await expect(result).resolves.toBe("real");
    embed.destroy();
  });

  it("never hands the page anything but JSON strings", async () => {
    const { embed, device } = await readied({ style: { "--a": "1" } });
    embed.clear();
    void embed.tokenize().catch(() => {});
    await requestOf(device, "tokenization_request");
    for (const message of device.received) {
      expect(typeof message.type).toBe("string");
    }
    embed.destroy();
  });
});
