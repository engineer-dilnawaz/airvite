import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FrameCipher, agree, b64u, ephemeral, sessionKeys, unb64u } from "@landrop/protocol/guest-crypto";

// The page's socket against a fake phone. A plain `denied`/`removed` answering the hello must be shown (else a removed
// guest reconnects forever and never sees it ended), but since anyone on the Wi-Fi can send one, it must never cost
// the guest their saved login, and it's believed only until the first sealed frame from the phone opens.

class FakeSocket {
  static all: FakeSocket[] = [];
  binaryType = "";
  readyState = 1;
  sent: string[] = [];
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
  /** What the phone says, in plain. */
  plain(value: unknown) {
    this.onmessage?.({ data: JSON.stringify(value) });
  }
}

const KEY = "airvite.guest";
const creds = { guestId: "0123456789abcdef0123456789abcdef", token: "tok", key: b64u(new Uint8Array(32).fill(5)) };
const inviteKey = new Uint8Array(32).fill(7);
let store: Map<string, string>;

function browser(hash = "") {
  store = new Map();
  const noop = () => {};
  vi.stubGlobal("window", { addEventListener: noop });
  vi.stubGlobal("document", { addEventListener: noop, visibilityState: "hidden" });
  vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (test)" });
  vi.stubGlobal("location", { hash, protocol: "http:", host: "phone:4545", pathname: "/g", search: "" });
  vi.stubGlobal("history", { replaceState: noop });
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  vi.stubGlobal("WebSocket", FakeSocket);
}

async function page() {
  vi.resetModules();
  const { connect } = await import("./connection");
  return connect();
}

/** The phone's `hi`, and its side of the keys once the page's hello comes back. */
function hi(sock: FakeSocket, base: Uint8Array) {
  const host = ephemeral();
  const r = new Uint8Array(32).fill(1);
  sock.plain({ t: "hi", v: 3, r: b64u(r), e: b64u(host.pub) });
  const hello = JSON.parse(sock.sent.at(-1)!) as Record<string, string>;
  const guestPub = unb64u(hello.e!);
  const keys = sessionKeys(base, r, unb64u(hello.r!), host.pub, guestPub, agree(host.secret, guestPub));
  return { hello, h2g: new FrameCipher(keys.h2g) };
}

beforeEach(() => {
  FakeSocket.all = [];
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the page's answer to a plain denied or removed", () => {
  it("shows a removed guest that it's over, stops reconnecting, and keeps their saved login", async () => {
    browser();
    store.set(KEY, JSON.stringify(creds));
    const conn = await page();
    const sock = FakeSocket.all[0]!;
    const { hello } = hi(sock, unb64u(creds.key));
    expect(hello).toMatchObject({ t: "hello", v: 3, g: creds.guestId });
    sock.plain({ t: "removed", host: { name: "Sam's phone" } });
    expect(conn.state().status).toBe("removed");
    expect(conn.state().host?.name).toBe("Sam's phone");
    vi.advanceTimersByTime(10 * 60_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(JSON.parse(store.get(KEY)!)).toEqual(creds);
  });

  it("shows a denied guest why, stops reconnecting, and keeps their saved login", async () => {
    browser();
    store.set(KEY, JSON.stringify(creds));
    const conn = await page();
    const sock = FakeSocket.all[0]!;
    hi(sock, unb64u(creds.key));
    sock.plain({ t: "denied", why: "This phone doesn't know this browser any more. Ask for a new QR code." });
    expect(conn.state()).toMatchObject({ status: "denied", why: "This phone doesn't know this browser any more. Ask for a new QR code." });
    vi.advanceTimersByTime(10 * 60_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(JSON.parse(store.get(KEY)!)).toEqual(creds);
  });

  it("with a fresh invite in the address, tries it next, and keeps the old login until that welcome replaces it", async () => {
    browser(`#i=inv123&k=${b64u(inviteKey)}`);
    store.set(KEY, JSON.stringify(creds));
    const conn = await page();
    hi(FakeSocket.all[0]!, unb64u(creds.key));
    FakeSocket.all[0]!.plain({ t: "denied", why: "nope" });
    expect(FakeSocket.all).toHaveLength(2);
    expect(JSON.parse(store.get(KEY)!)).toEqual(creds);
    const second = FakeSocket.all[1]!;
    const { hello, h2g } = hi(second, inviteKey);
    expect(hello).toMatchObject({ i: "inv123" });
    expect(hello.g).toBeUndefined();
    const fresh = { guestId: "f".repeat(32), token: "new", key: b64u(new Uint8Array(32).fill(9)) };
    second.onmessage?.({ data: h2g.sealJson({ t: "welcome", ...fresh, ticket: "t", name: "Guest", host: { name: "Sam" }, history: [] }).slice().buffer });
    expect(conn.state().status).toBe("online");
    expect(JSON.parse(store.get(KEY)!)).toEqual(fresh);
  });

  it("ignores a plain denied once a sealed frame from the phone has opened", async () => {
    browser();
    store.set(KEY, JSON.stringify(creds));
    const conn = await page();
    const sock = FakeSocket.all[0]!;
    const { h2g } = hi(sock, unb64u(creds.key));
    sock.onmessage?.({ data: h2g.sealJson({ t: "welcome", ...creds, ticket: "t", name: "Guest", host: { name: "Sam" }, history: [] }).slice().buffer });
    expect(conn.state().status).toBe("online");
    sock.plain({ t: "denied", why: "forged" });
    sock.plain({ t: "removed", host: { name: "forged" } });
    expect(conn.state().status).toBe("online");
    expect(JSON.parse(store.get(KEY)!)).toEqual(creds);
  });
});
