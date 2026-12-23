// @vitest-environment happy-dom
import type { Window as HappyWindow } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearSession,
  cookieAttributes,
  readSession,
  writeSession,
} from "./cookies";
import type { Session } from "./types";

const NOW = new Date("2030-01-01T00:00:00.000Z");

const session: Session = {
  sessionToken: "tok en/1",
  jwt: "a.b.c",
  start: NOW.toISOString(),
  expiresIn: 3600,
  sso: "https://s.test/checkout?fc_customer_id=1&fc_auth_token=a=b&timestamp=2",
};

// happy-dom treats a cookie as expired only once the clock has moved past its
// expiry, so a Max-Age=0 write needs the clock to tick before it takes effect.
// Browsers delete such cookies immediately.
function tick() {
  vi.advanceTimersByTime(5);
}

function wipeCookies() {
  for (const pair of document.cookie.split(";")) {
    const name = pair.split("=")[0].trim();
    if (name) {
      document.cookie = `${name}=; Path=/; Max-Age=0`;
      document.cookie = `${name}=; Path=/; Max-Age=0; Domain=shop.example.com`;
    }
  }
  tick();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  (window as unknown as HappyWindow).happyDOM.setURL(
    "https://shop.example.com/account",
  );
  wipeCookies();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("cookieAttributes", () => {
  it("includes Domain and caps Max-Age at one day", () => {
    expect(cookieAttributes("shop.example.com", 2419200)).toBe(
      "Path=/; Max-Age=86400; Domain=shop.example.com; Secure; SameSite=Lax",
    );
  });

  it("omits Domain for localhost and IP addresses", () => {
    const expected = "Path=/; Max-Age=3600; Secure; SameSite=Lax";
    expect(cookieAttributes("localhost", 3600)).toBe(expected);
    expect(cookieAttributes("127.0.0.1", 3600)).toBe(expected);
    expect(cookieAttributes("[::1]", 3600)).toBe(expected);
    expect(cookieAttributes("::1", 3600)).toBe(expected);
  });
});

describe("session cookies", () => {
  it("round-trips a session, including an sso URL with special characters", () => {
    writeSession(session, document, NOW);
    expect(readSession(document, NOW)).toEqual(session);
  });

  it("round-trips a session without sso", () => {
    const { sso: _sso, ...withoutSso } = session;
    writeSession(session, document, NOW);
    writeSession(withoutSso, document, NOW);
    tick();
    expect(document.cookie).not.toContain("fx.customer.sso");
    expect(readSession(document, NOW)).toEqual(withoutSso);
  });

  it("stores the uncapped expiresIn in fx.customer.duration", () => {
    writeSession({ ...session, expiresIn: 2419200 }, document, NOW);
    expect(readSession(document, NOW)?.expiresIn).toBe(2419200);
  });

  it.each([
    "fx.customer",
    "fx.customer.jwt",
    "fx.customer.start",
    "fx.customer.duration",
  ])("returns null when %s is missing", (name) => {
    writeSession(session, document, NOW);
    document.cookie = `${name}=; Path=/; Max-Age=0; Domain=shop.example.com`;
    tick();
    expect(readSession(document, NOW)).toBeNull();
  });

  it("returns null when the session has expired", () => {
    writeSession(session, document, NOW);
    const later = new Date(NOW.getTime() + 3600 * 1000 + 1);
    expect(readSession(document, later)).toBeNull();
  });

  it("returns null without throwing on a broken escape sequence", () => {
    writeSession(session, document, NOW);
    document.cookie = "fx.customer=%E0%A4%A; Path=/; Domain=shop.example.com";
    expect(document.cookie).toContain("fx.customer=%E0%A4%A");
    expect(() => readSession(document, NOW)).not.toThrow();
    expect(readSession(document, NOW)).toBeNull();
  });

  it("reads the first of duplicate cookies, as the server does", () => {
    const cookie = [
      "fx.customer=first",
      "fx.customer.jwt=jwt-first",
      `fx.customer.start=${encodeURIComponent(session.start)}`,
      `fx.customer.duration=${session.expiresIn}`,
      "fx.customer=planted",
      "fx.customer.jwt=jwt-planted",
    ].join("; ");
    const doc = { cookie } as Document;
    expect(readSession(doc, NOW)).toMatchObject({
      sessionToken: "first",
      jwt: "jwt-first",
    });
  });

  it("replaces and clears an older copy set by the parent domain", () => {
    document.cookie = "fx.customer=old; Path=/; Domain=example.com";
    expect(document.cookie).toContain("fx.customer=old");
    tick();
    writeSession(session, document, NOW);
    tick();
    expect(readSession(document, NOW)).toEqual(session);

    document.cookie = "fx.customer=old; Path=/; Domain=example.com";
    clearSession(document);
    tick();
    expect(document.cookie).not.toContain("fx.customer");
  });

  it("clearSession removes all five cookies and keeps unrelated ones", () => {
    document.cookie = "other=1; Path=/";
    writeSession(session, document, NOW);
    clearSession(document);
    tick();
    expect(readSession(document, NOW)).toBeNull();
    expect(document.cookie).not.toContain("fx.customer");
    expect(document.cookie).toContain("other=1");
  });
});

describe("cookie strings written", () => {
  function fakeDocument(hostname: string, held = "") {
    const writes: string[] = [];
    const doc = {
      location: { hostname },
      get cookie() {
        return held;
      },
      set cookie(value: string) {
        writes.push(value);
      },
    } as unknown as Document;
    return { doc, writes };
  }

  it("writeSession writes only the five known names with full attributes", () => {
    const { doc, writes } = fakeDocument("shop.example.com");
    writeSession(session, doc, NOW);
    const names = writes.map((w) => decodeURIComponent(w.split("=")[0]));
    expect(names.sort()).toEqual(
      [
        "fx.customer",
        "fx.customer.duration",
        "fx.customer.jwt",
        "fx.customer.sso",
        "fx.customer.start",
      ].sort(),
    );
    for (const w of writes) {
      expect(w).toContain(
        "; Path=/; Max-Age=3600; Domain=shop.example.com; Secure; SameSite=Lax",
      );
    }
  });

  it("writeSession omits Domain on localhost and expires a stale sso", () => {
    const { doc, writes } = fakeDocument("localhost");
    const { sso: _sso, ...withoutSso } = session;
    writeSession(withoutSso, doc, NOW);
    expect(writes.some((w) => w.includes("Domain="))).toBe(false);
    const ssoWrite = writes.find((w) => w.startsWith("fx.customer.sso="));
    expect(ssoWrite).toContain("Max-Age=0");
  });

  it("expires each name on every parent domain when a copy is left", () => {
    for (const act of [
      (doc: Document) => writeSession(session, doc, NOW),
      (doc: Document) => clearSession(doc),
    ]) {
      const { doc, writes } = fakeDocument(
        "a.shop.example.com",
        "fx.customer=old; fx.customer=new",
      );
      act(doc);
      for (const domain of ["shop.example.com", "example.com"]) {
        const own = writes.filter((w) => w.includes(`; Domain=${domain};`));
        expect(own).toHaveLength(5);
        expect(own.every((w) => w.includes("Max-Age=0"))).toBe(true);
      }
      expect(writes.some((w) => w.includes("Domain=com;"))).toBe(false);
    }
  });

  it("clearSession expires each name with and without Domain", () => {
    const { doc, writes } = fakeDocument("shop.example.com");
    clearSession(doc);
    expect(writes).toHaveLength(10);
    expect(
      writes.filter((w) => w.includes("Domain=shop.example.com")),
    ).toHaveLength(5);
    expect(writes.every((w) => w.includes("Max-Age=0"))).toBe(true);
  });
});
