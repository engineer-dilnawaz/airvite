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
  // The page's own frames: its hello's box was the first.
  const g2h = new FrameCipher(keys.g2h);
  g2h.open(unb64u(hello.box!));
  return { hello, h2g: new FrameCipher(keys.h2g), g2h };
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

// A guest fixing a typo or taking something back on a train shouldn't have to wait for the Wi-Fi: the change shows at
// once and goes when the page is back, even after a reload. But the phone has the last word: what it refuses must not
// stay shown as done here, and the guest is told.
describe("edits and deletes made offline", () => {
  it("are shown at once, kept across a reload, sent on reconnect, and dropped with a toast when the phone refuses", async () => {
    browser();
    store.set(KEY, JSON.stringify(creds));
    const typo = { id: "guestmsg00000001", from: "guest", text: "helo", at: Date.now() };
    const bye = { id: "guestmsg00000002", from: "guest", text: "bye", at: Date.now() };
    const welcome = (sock: FakeSocket, h2g: FrameCipher) =>
      sock.onmessage?.({ data: h2g.sealJson({ t: "welcome", ...creds, ticket: "t", name: "Guest", host: { name: "Sam" }, history: [typo, bye] }).slice().buffer });
    const first = await page();
    const sock1 = FakeSocket.all[0]!;
    welcome(sock1, hi(sock1, unb64u(creds.key)).h2g);
    sock1.close();
    expect(first.state().status).toBe("offline");

    // Offline: nothing thrown, shown at once, kept.
    first.edit(typo.id, "hello");
    first.deleteForEveryone([bye.id]);
    expect(first.state().messages.find((m) => m.id === typo.id)).toMatchObject({ text: "hello" });
    expect(first.state().messages.find((m) => m.id === bye.id)?.deleted).toBe(true);
    expect(JSON.parse(store.get("airvite.guest.changes")!).changes).toHaveLength(2);

    // Reloaded, and back on the Wi-Fi: the history comes, the changes go out and still show.
    const conn = await page();
    const sock = FakeSocket.all.at(-1)!;
    const { h2g, g2h } = hi(sock, unb64u(creds.key));
    welcome(sock, h2g);
    const sent = (sock.sent as unknown[]).filter((d): d is Uint8Array => d instanceof Uint8Array).map((d) => g2h.open(d)).map((f) => (f.kind === "json" ? f.value : null));
    expect(sent).toEqual(expect.arrayContaining([{ t: "edit", id: typo.id, text: "hello" }, { t: "delete", id: bye.id }]));
    expect(conn.state().messages.find((m) => m.id === typo.id)).toMatchObject({ text: "hello" });
    expect(conn.state().messages.find((m) => m.id === bye.id)?.deleted).toBe(true);

    // The phone takes the edit but refuses the delete (sending it back as it is): it shows again, and the toast says so.
    sock.onmessage?.({ data: h2g.sealJson({ t: "msg", msg: { ...typo, text: "hello", edited: Date.now() } }).slice().buffer });
    expect(conn.state().notice).toBeUndefined();
    sock.onmessage?.({ data: h2g.sealJson({ t: "msg", msg: bye }).slice().buffer });
    expect(conn.state().messages.find((m) => m.id === bye.id)).toMatchObject({ text: "bye" });
    expect(conn.state().messages.find((m) => m.id === bye.id)?.deleted).toBeUndefined();
    expect(conn.state().notice?.text).toBe("Couldn't delete that message for everyone.");
    expect(store.get("airvite.guest.changes")).toBeUndefined();
  });
});

// One reaction each, the phone's word final: a reaction must travel sealed (never plain on the Wi-Fi), show at once,
// and then be exactly what the phone answers, so a refused one (or the host's own) can't drift from what the host keeps.
describe("reactions", () => {
  it("sends the guest's reaction sealed, shows it at once, and then shows the phone's answer as it is", async () => {
    browser();
    store.set(KEY, JSON.stringify(creds));
    const hostMsg = { id: "hostmsg000000001", from: "host", text: "hi", at: Date.now() };
    const conn = await page();
    const sock = FakeSocket.all[0]!;
    const { h2g, g2h } = hi(sock, unb64u(creds.key));
    const say = (value: unknown) => sock.onmessage?.({ data: h2g.sealJson(value).slice().buffer });
    say({ t: "welcome", ...creds, ticket: "t", name: "Guest", host: { name: "Sam" }, history: [hostMsg] });
    const reactionsOf = () => conn.state().messages.find((m) => m.id === hostMsg.id)?.reactions;
    // Each sealed frame opens once (its counter moves on): opened as they go out, kept.
    const opened: unknown[] = [];
    let read = 0;
    const sentFrames = () => {
      for (const d of sock.sent.slice(read) as unknown[]) if (d instanceof Uint8Array) opened.push(((f) => (f.kind === "json" ? f.value : null))(g2h.open(d)));
      read = sock.sent.length;
      return opened;
    };

    conn.react(hostMsg.id, "👍");
    expect(sentFrames()).toContainEqual({ t: "react", id: hostMsg.id, emoji: "👍" });
    expect(sock.sent.some((d) => typeof d === "string" && d.includes("react"))).toBe(false);
    expect(reactionsOf()).toEqual([{ by: "guest", emoji: "👍" }]);

    // The phone's updated msg is the truth: the host's own reaction comes with it.
    say({ t: "msg", msg: { ...hostMsg, reactions: [{ by: "host", emoji: "❤️" }, { by: "guest", emoji: "👍" }] } });
    expect(reactionsOf()).toEqual([{ by: "host", emoji: "❤️" }, { by: "guest", emoji: "👍" }]);

    // Taken back: null goes out, only the host's stays shown.
    conn.react(hostMsg.id, null);
    expect(sentFrames()).toContainEqual({ t: "react", id: hostMsg.id, emoji: null });
    expect(reactionsOf()).toEqual([{ by: "host", emoji: "❤️" }]);

    // A refused reaction comes back as the message is on the phone, undoing what was shown.
    conn.react(hostMsg.id, "😂");
    say({ t: "msg", msg: hostMsg });
    expect(reactionsOf()).toBeUndefined();

    // Offline it can't go: it says so (a toast) instead of showing a reaction the phone never got.
    sock.close();
    expect(() => conn.react(hostMsg.id, "😮")).toThrow("offline");
    expect(reactionsOf()).toBeUndefined();
  });
});
