import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FrameCipher, agree, b64u, ephemeral, sealBody, sessionKeys, unb64u } from "@landrop/protocol/guest-crypto";

// Viewer mode (contract "Share links") against a fake host. The share key opens everything a viewer gets, so it must
// only ever key the handshake (never travel), a private link must carry the typed name inside the sealed box, file
// bodies must open only with the fileKey from that connection's sealed `shared`, and a host's "no" (refused, stopped)
// must end the page rather than have it knock forever.

class FakeSocket {
  static all: FakeSocket[] = [];
  binaryType = "";
  readyState = 1;
  sent: unknown[] = [];
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(data: unknown) {
    this.sent.push(data);
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
  plain(value: unknown) {
    this.onmessage?.({ data: JSON.stringify(value) });
  }
}

const shareId = "AAAAAAAAAAAAAAAAAAAAAA";
const shareKey = new Uint8Array(32).fill(4);
const fileKey = new Uint8Array(32).fill(8);
const pass = "P".repeat(150);
let store: Map<string, string>;
let session: Map<string, string>;
let replaced: string[];

function browser(hash: string) {
  store = new Map();
  session ??= new Map();
  replaced = [];
  const noop = () => {};
  vi.stubGlobal("window", { addEventListener: noop });
  vi.stubGlobal("document", { addEventListener: noop, visibilityState: "hidden" });
  vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (test)" });
  const location = { hash, protocol: "http:", host: "laptop:4545", pathname: "/g", search: "", assign: vi.fn() };
  vi.stubGlobal("location", location);
  vi.stubGlobal("history", {
    replaceState: (_: unknown, __: string, url: string) => {
      replaced.push(url);
      location.hash = url.includes("#") ? url.slice(url.indexOf("#")) : "";
    },
  });
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => session.set(k, v), removeItem: (k: string) => session.delete(k) });
  vi.stubGlobal("WebSocket", FakeSocket);
  return location;
}

async function page() {
  vi.resetModules();
  const { connect } = await import("./connection");
  return connect();
}

/** The host's `hi`, the page's hello back, and the host's side of the keys made from the share key. */
function hi(sock: FakeSocket) {
  const host = ephemeral();
  const r = new Uint8Array(32).fill(1);
  sock.plain({ t: "hi", v: 3, r: b64u(r), e: b64u(host.pub) });
  const hello = JSON.parse(sock.sent.at(-1) as string) as Record<string, string>;
  const guestPub = unb64u(hello.e!);
  const keys = sessionKeys(shareKey, r, unb64u(hello.r!), host.pub, guestPub, agree(host.secret, guestPub));
  const g2h = new FrameCipher(keys.g2h);
  const box = g2h.open(unb64u(hello.box!));
  const h2g = new FrameCipher(keys.h2g);
  const say = (value: unknown) => sock.onmessage?.({ data: h2g.sealJson(value).slice().buffer });
  return { hello, box: box.kind === "json" ? (box.value as Record<string, unknown>) : null, say, g2h };
}

const shared = (files: unknown[] = [{ id: "file000000000001", name: "notes.txt", size: 5, mime: "text/plain" }]) => ({
  t: "shared",
  ticket: "tick",
  fileKey: b64u(fileKey),
  host: { name: "Sam's Mac" },
  share: { id: shareId, text: "Hello", files, until: null, private: false },
});

beforeEach(() => {
  FakeSocket.all = [];
  session = new Map();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a share link's hello", () => {
  it("says which share with `s` alone, and keeps the ua and the site's sealed pass inside the box sealed with the share key", async () => {
    browser(`#s=${shareId}&k=${b64u(shareKey)}&p=${pass}`);
    await page();
    const { hello, box } = hi(FakeSocket.all[0]!);
    expect(hello).toMatchObject({ t: "hello", v: 3, s: shareId });
    expect(hello.i).toBeUndefined();
    expect(hello.g).toBeUndefined();
    // The key itself never travels, in any field.
    expect(JSON.stringify(hello)).not.toContain(b64u(shareKey));
    expect(box).toEqual({ t: "box", ua: "Mozilla/5.0 (test)", pass });
  });

  it("a private link doesn't connect until a name is typed, then asks with it, and asks with it again after a drop", async () => {
    browser(`#s=${shareId}&k=${b64u(shareKey)}&m=p`);
    const conn = await page();
    expect(FakeSocket.all).toHaveLength(0);
    expect(conn.state().view).toMatchObject({ private: true, asked: false });
    conn.ask("  Ana  ");
    expect(hi(FakeSocket.all[0]!).box).toEqual({ t: "box", ua: "Mozilla/5.0 (test)", name: "Ana" });
    FakeSocket.all[0]!.close();
    vi.advanceTimersByTime(1000);
    expect(hi(FakeSocket.all[1]!).box).toMatchObject({ name: "Ana" });
  });
});

describe("what the host answers", () => {
  it("waiting, then shared: the bundle shows and the address bar keeps the link", async () => {
    browser(`#s=${shareId}&k=${b64u(shareKey)}&m=p`);
    const conn = await page();
    conn.ask("Ana");
    const { say } = hi(FakeSocket.all[0]!);
    say({ t: "waiting", host: { name: "Sam's Mac" } });
    expect(conn.state().waiting).toBe("Sam's Mac");
    expect(conn.state().view?.share).toBeUndefined();
    say(shared());
    expect(conn.state().status).toBe("online");
    expect(conn.state().waiting).toBeUndefined();
    expect(conn.state().host?.name).toBe("Sam's Mac");
    expect(conn.state().view?.share).toMatchObject({ text: "Hello", until: null, files: [{ id: "file000000000001", name: "notes.txt" }] });
    // No pass to drop: the address is left as it is, so a reload opens the link again.
    expect(replaced).toEqual([]);
  });

  // A private viewer let in once must not be asked about again on a reload in that tab: the sealed pass (the host knows
  // the browser by it) leaves the address bar but is sent again from this tab's storage, and goes once the link says no.
  it("drops only the sealed pass from the address, keeps it for this tab, sends it after a reload, and forgets it on refused", async () => {
    browser(`#s=${shareId}&k=${b64u(shareKey)}&m=p&p=${pass}`);
    const conn = await page();
    conn.ask("Ana");
    hi(FakeSocket.all[0]!).say(shared());
    expect(replaced).toEqual([`/g#s=${shareId}&k=${b64u(shareKey)}&m=p`]);
    expect(session.get(`airvite.share.pass.${shareId}`)).toBe(pass);

    // Reloaded: the address has no pass any more, the tab still does.
    browser(`#s=${shareId}&k=${b64u(shareKey)}&m=p`);
    const again = await page();
    again.ask("Ana");
    const { box, say } = hi(FakeSocket.all.at(-1)!);
    expect(box).toMatchObject({ name: "Ana", pass });
    say({ t: "refused", why: "Sam's Mac didn't let you in." });
    expect(session.has(`airvite.share.pass.${shareId}`)).toBe(false);
  });

  it("a file is read with that connection's ticket and opened with its fileKey; a 404 shows it stopped", async () => {
    browser(`#s=${shareId}&k=${b64u(shareKey)}`);
    const conn = await page();
    hi(FakeSocket.all[0]!).say(shared());
    const salt = new Uint8Array(32).fill(2);
    const fetch = vi.fn(async (_: string, init: { headers: Record<string, string> }) => {
      void init;
      return { status: 200, ok: true, body: null, headers: { get: () => null }, arrayBuffer: async () => sealBody(fileKey, salt, "file:file000000000001", new TextEncoder().encode("hello")).slice().buffer };
    });
    vi.stubGlobal("fetch", fetch);
    const blob = await conn.readFile("file000000000001");
    expect(await blob.text()).toBe("hello");
    expect(blob.type).toBe("text/plain");
    expect(fetch.mock.calls[0]![0]).toBe("/g/file/file000000000001");
    expect(fetch.mock.calls[0]![1].headers["X-AirVite-Ticket"]).toBe("tick");

    fetch.mockImplementation(async () => ({ status: 404, ok: false, body: null, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) }));
    await expect(conn.readFile("file000000000001")).rejects.toThrow();
    expect(conn.state().view?.share?.files[0]?.stopped).toBe(true);
  });

  it("refused: shows why and stops knocking", async () => {
    browser(`#s=${shareId}&k=${b64u(shareKey)}&m=p`);
    const conn = await page();
    conn.ask("Ana");
    hi(FakeSocket.all[0]!).say({ t: "refused", why: "Sam's Mac didn't let you in." });
    expect(conn.state()).toMatchObject({ status: "denied", why: "Sam's Mac didn't let you in." });
    vi.advanceTimersByTime(10 * 60_000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it("stopped: the files go, it says the link was stopped, and it doesn't reconnect", async () => {
    browser(`#s=${shareId}&k=${b64u(shareKey)}`);
    const conn = await page();
    const { say } = hi(FakeSocket.all[0]!);
    say(shared());
    say({ t: "stopped" });
    expect(conn.state()).toMatchObject({ status: "denied", why: "This link was stopped." });
    expect(conn.state().view?.share).toBeUndefined();
    vi.advanceTimersByTime(10 * 60_000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it("join: sent sealed once shown, and the host's invite link is opened", async () => {
    const location = browser(`#s=${shareId}&k=${b64u(shareKey)}`);
    const conn = await page();
    const { say, g2h } = hi(FakeSocket.all[0]!);
    say(shared());
    conn.join();
    const sent = FakeSocket.all[0]!.sent.filter((d): d is Uint8Array => d instanceof Uint8Array).map((d) => g2h.open(d));
    expect(sent.map((f) => (f.kind === "json" ? f.value : null))).toContainEqual({ t: "join" });
    say({ t: "invite", url: "https://airvite.vercel.app/g#h=1" });
    expect(location.assign).toHaveBeenCalledWith("https://airvite.vercel.app/g#h=1");
    say({ t: "invite", url: "javascript:alert(1)" });
    expect(location.assign).toHaveBeenCalledTimes(1);
  });
});

// The owner can edit a live link (contract "Share link editing"): what an open viewer sees must follow at once — a file
// they removed must not stay on the page, and a link made private must hide its files until the owner lets them in.
describe("a live link the owner edits", () => {
  const a = { id: "file000000000001", name: "a.jpg", size: 5, mime: "image/jpeg" };
  const b = { id: "file000000000002", name: "b.pdf", size: 7, mime: "application/pdf" };

  it("a second shared replaces the files, end time and text in place, staying online", async () => {
    browser(`#s=${shareId}&k=${b64u(shareKey)}`);
    const conn = await page();
    const { say } = hi(FakeSocket.all[0]!);
    say(shared([a, b]));
    say({ ...shared([b]), share: { id: shareId, text: "Edited", files: [b], until: 123_456, private: false } });
    expect(conn.state().status).toBe("online");
    expect(conn.state().view?.share).toMatchObject({ text: "Edited", until: 123_456 });
    expect(conn.state().view?.share?.files.map((f) => f.id)).toEqual([b.id]);
    // Still the same connection: nothing reconnects for an edit.
    expect(FakeSocket.all).toHaveLength(1);
  });

  it("waiting after shared drops the files and shows waiting; a later shared shows them again", async () => {
    browser(`#s=${shareId}&k=${b64u(shareKey)}`);
    const conn = await page();
    const { say } = hi(FakeSocket.all[0]!);
    say(shared([a, b]));
    say({ t: "waiting", host: { name: "Sam's Mac" } });
    expect(conn.state().view?.share).toBeUndefined();
    expect(conn.state().waiting).toBe("Sam's Mac");
    expect(conn.state().status).not.toBe("denied");
    say(shared([a, b]));
    expect(conn.state().waiting).toBeUndefined();
    expect(conn.state().view?.share?.files.map((f) => f.id)).toEqual([a.id, b.id]);
  });
});
