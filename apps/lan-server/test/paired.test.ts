import { createHash, randomBytes, randomUUID } from "node:crypto";
import { DEFAULT_STORAGE_CAP_BYTES, HISTORY_PAGE, PROTOCOL_VERSION, pairChatId, routes, type HistoryLog, type Message, type MessageInfo, type PeersReport, type ServerEvent } from "@landrop/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeDiscovery } from "../src/discovery.js";
import { startHost } from "../src/host.js";
import type { Network } from "../src/network.js";
import { buildApp } from "../src/app.js";
import { ContactsStore } from "../src/contacts.js";
import { open as unseal, ownMessageKey, seal, sharedKey, signedHeaders, vouch } from "../src/pair-crypto.js";
import { connect, laptop, pairDirectly, type Laptop } from "./peers.js";

const open: Laptop[] = [];
afterEach(async () => {
  for (const l of open.splice(0)) await l.close().catch(() => {});
});
async function laptops() {
  const bus = fakeDiscovery.bus();
  const me = await laptop(bus, "Sayyam's Mac");
  const john = await laptop(bus, "John's MacBook");
  open.push(me, john);
  pairDirectly(me, john);
  return { bus, me, john };
}
const say = async (from: Laptop, to: Laptop, text: string) => {
  const res = await from.window.api("POST", routes.messages, { chatId: pairChatId(to.id), text });
  expect(res.status).toBe(201);
  return (await res.json()) as Message;
};
const until = async (check: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  expect(check()).toBe(true);
};
/** News sent as `from` would send it: sealed for `to` and signed with `from`'s key. */
const forge = (from: Laptop, to: Laptop, event: unknown) => {
  const body = JSON.stringify({ sealed: seal(sharedKey(from.contacts.identity(), to.contacts.identity().publicKey), JSON.stringify(event), `landrop-event:${from.id}`) });
  return fetch(to.base + routes.peerEvents, {
    method: "POST",
    headers: { ...signedHeaders(from.contacts.identity(), "POST", routes.peerEvents, body), "content-type": "application/landrop-peer+json", "x-landrop-to": to.id },
    body,
  });
};
const texts = (l: Laptop, other: Laptop) => l.contacts.messages(pairChatId(other.id)).map((m) => m.text);

describe("talking to a paired laptop", () => {
  it("delivers a message at once when the other laptop is there", async () => {
    const { me, john } = await laptops();
    const sent = await say(me, john, "Hi John");
    expect(sent).toMatchObject({ chatId: pairChatId(john.id), senderId: me.window.self, text: "Hi John" });
    const arrived = await john.window.waitFor("message:created", (e) => e.message.text === "Hi John");
    expect(arrived.message).toMatchObject({ id: sent.id, chatId: pairChatId(me.id), senderId: me.id, senderName: "Sayyam's Mac" });
  });

  // The heart of pairing: John's laptop was off, came back with a new address, and nothing was lost or doubled.
  it("keeps messages while John is away and delivers them once, in order, at his new address", async () => {
    const { bus, me, john } = await laptops();
    const johnsDir = john.dataDir;
    await john.close();
    open.splice(open.indexOf(john), 1);
    for (const text of ["one", "two", "three"]) await say(me, john, text);
    const back = await laptop(bus, "John's MacBook", johnsDir);
    open.push(back);
    expect(back.base).not.toBe(john.base);
    await until(() => texts(back, me).length === 3);
    expect(texts(back, me)).toEqual(["one", "two", "three"]);
    await new Promise((r) => setTimeout(r, 200));
    expect(texts(back, me)).toEqual(["one", "two", "three"]);
    expect(me.contacts.withNews()).toEqual([]);
    // Its new address is now the best way to reach it; the old one is kept, ranked below.
    const { peers } = (await (await me.window.api("GET", routes.peers)).json()) as PeersReport;
    expect(peers.find((p) => p.id === john.id)!.routes.map((r) => r.url)).toEqual([back.base, john.base]);
  });

  // Each side's own copy says where it was when the message reached it, so "Separate per Wi-Fi" never hides a
  // message from the only Wi-Fi the two laptops share.
  it("tags each side's copy with that side's own Wi-Fi", async () => {
    const bus = fakeDiscovery.bus();
    const me = await laptop(bus, "Sayyam's Mac", undefined, "office");
    const john = await laptop(bus, "John's MacBook", undefined, "home");
    open.push(me, john);
    pairDirectly(me, john);
    const sent = await say(me, john, "tagged");
    await until(() => texts(john, me).length === 1);
    expect(me.contacts.messages(pairChatId(john.id), { network: "office" }).map((m) => m.id)).toEqual([sent.id]);
    expect(john.contacts.messages(pairChatId(me.id), { network: "home" }).map((m) => m.id)).toEqual([sent.id]);
  });

  it("passes typing and read ticks between the two windows", async () => {
    const { me, john } = await laptops();
    const sent = await say(me, john, "read me");
    await john.window.waitFor("message:created");
    john.window.events.length = 0;
    me.window.send({ type: "typing", chatId: pairChatId(john.id), typing: true });
    await john.window.waitFor("typing", (e) => e.chatId === pairChatId(me.id) && e.deviceId === me.id && e.typing);
    expect((await john.window.api("POST", routes.chatRead(pairChatId(me.id)), { upTo: sent.createdAt })).status).toBe(204);
    const read = await me.window.waitFor("chat:read", (e) => e.read.chatId === pairChatId(john.id));
    expect(read.read).toMatchObject({ deviceId: john.id, upTo: sent.createdAt });
  });

  // Between paired devices the copy is told sealed, to the sender's device only, which keeps the count.
  it("tells the sender, and only them, when the other side copies their message", async () => {
    const { me, john } = await laptops();
    const sent = await say(me, john, "copy me");
    await until(() => texts(john, me).length === 1);
    expect((await john.window.api("POST", routes.messageCopied(sent.id))).status).toBe(204);
    await me.window.waitFor("message:copied", (e) => e.messageId === sent.id);
    me.window.events.length = 0;
    await john.window.api("POST", routes.messageCopied(sent.id));
    await me.window.waitFor("message:copied", (e) => e.messageId === sent.id);
    const info = (await (await me.window.api("GET", routes.messageInfo(sent.id))).json()) as MessageInfo;
    expect(info.copies).toEqual([{ deviceId: john.id, count: 2, last: expect.any(Number) }]);
    // John's side of the same message says nothing about copies.
    expect(((await (await john.window.api("GET", routes.messageInfo(sent.id))).json()) as MessageInfo).copies).toBeUndefined();
  });

  it("lets the sender delete a message on both sides", async () => {
    const { me, john } = await laptops();
    const sent = await say(me, john, "oops");
    await until(() => texts(john, me).length === 1);
    expect((await me.window.api("DELETE", routes.message(sent.id))).status).toBe(204);
    await john.window.waitFor("message:deleted", (e) => e.messageId === sent.id);
    // What it said is gone on both sides; only a stub stays, so each chat can say a message was deleted there.
    for (const [l, other] of [[me, john], [john, me]] as const) {
      expect(l.contacts.messages(pairChatId(other.id))).toEqual([
        { id: sent.id, chatId: pairChatId(other.id), senderId: expect.any(String), senderName: expect.any(String), createdAt: sent.createdAt, deleted: true },
      ]);
    }
  });

  // A deleted message must stay deleted, however late or often the news of it arrives again.
  it("never brings back a message deleted for both, even if it's heard again", async () => {
    const { me, john } = await laptops();
    const gone = await say(john, me, "oops");
    await until(() => texts(me, john).length === 1);
    expect((await john.window.api("DELETE", routes.message(gone.id))).status).toBe(204);
    await until(() => me.contacts.message(gone.id)?.deleted === true);
    const again = { type: "message", message: { id: gone.id, chatId: pairChatId(me.id), createdAt: gone.createdAt, text: "oops" } };
    expect((await forge(john, me, again)).status).toBe(204);
    expect(me.contacts.message(gone.id)).toMatchObject({ deleted: true });
    expect(texts(me, john)).toEqual([undefined]);
  });

  // Another paired laptop can end up at John's old address; what it can't read must wait for John, not be dropped.
  it("keeps a message for John when another paired laptop answers at his old address", async () => {
    // Apart, so the only address I know for John is the one Ana now answers at.
    const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac");
    const john = await laptop(fakeDiscovery.bus(), "John's MacBook");
    const ana = await laptop(fakeDiscovery.bus(), "Ana's PC");
    open.push(me, john, ana);
    pairDirectly(me, john);
    pairDirectly(me, ana);
    me.discovery.seen({ id: john.id, name: john.name, url: ana.base, v: PROTOCOL_VERSION });
    await say(me, john, "for John only");
    await new Promise((r) => setTimeout(r, 300));
    expect(me.contacts.next(john.id)?.event).toMatchObject({ type: "message", message: { text: "for John only" } });
  });

  // While the Wi-Fi changes, the old and new halves of this laptop can both be sending; each message must go once.
  it("sends each message once when two halves of this laptop send at the same time", async () => {
    // I don't hear John, so I send where I'm told he is; the other half hears him where he is.
    const bus = fakeDiscovery.bus();
    const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac");
    const john = await laptop(bus, "John's MacBook");
    open.push(me, john);
    pairDirectly(me, john);
    const other = await buildApp({ oldGuests: true,
      dataDir: join(me.dataDir, "networks", "work"),
      networkId: "work",
      isHost: () => true,
      paired: { contacts: me.contacts, discovery: fakeDiscovery(bus) },
      scanNetwork: async () => [],
    });
    await other.listen({ host: "127.0.0.1", port: 0 });
    const otherWindow = await connect(`http://127.0.0.1:${(other.server.address() as { port: number }).port}`, "Sayyam's Mac");
    const sent: string[] = [];
    const realFetch = globalThis.fetch;
    const key = sharedKey(john.contacts.identity(), me.contacts.identity().publicKey);
    globalThis.fetch = (input, init) => {
      if (String(input) === john.base + routes.peerEvents && typeof init?.body === "string") {
        const event = JSON.parse(unseal(key, (JSON.parse(init.body) as { sealed: string }).sealed, `landrop-event:${me.id}`).toString()) as { type: string; message?: { id: string } };
        if (event.type === "message") sent.push(event.message!.id);
      }
      return realFetch(input, init);
    };
    try {
      const heardAt = (url: string) => me.discovery.seen({ id: john.id, name: john.name, url, v: PROTOCOL_VERSION });
      heardAt("http://127.0.0.1:9");
      for (const text of ["1", "2", "3", "4", "5"]) await say(me, john, text);
      heardAt(john.base);
      await Promise.all([
        say(me, john, "6"),
        otherWindow.api("POST", routes.messages, { chatId: pairChatId(john.id), text: "7" }),
      ]);
      await until(() => texts(john, me).length === 7);
      await new Promise((r) => setTimeout(r, 200));
      expect(new Set(sent).size).toBe(sent.length);
    } finally {
      globalThis.fetch = realFetch;
      otherWindow.close();
      await other.close();
    }
  });

  // Anyone on the Wi-Fi can reach these routes; only the paired laptop's own key may say anything there.
  it("refuses news from an unpaired device, a forged signature or a replayed request", async () => {
    const { me, john } = await laptops();
    const event = JSON.stringify({ type: "message", message: { id: crypto.randomUUID(), chatId: pairChatId(me.id), createdAt: Date.now(), text: "hey" } });
    const body = JSON.stringify({ sealed: seal(sharedKey(john.contacts.identity(), me.contacts.identity().publicKey), event, `landrop-event:${john.id}`) });
    const post = (headers: Record<string, string>) =>
      fetch(me.base + routes.peerEvents, { method: "POST", headers: { ...headers, "content-type": "application/landrop-peer+json", "x-landrop-to": me.id }, body });
    const stranger = await laptop(fakeDiscovery.bus(), "Stranger");
    open.push(stranger);
    expect((await post(signedHeaders(stranger.contacts.identity(), "POST", routes.peerEvents, body))).status).toBe(401);
    const forged = signedHeaders(john.contacts.identity(), "POST", routes.peerEvents, body);
    expect((await post({ ...forged, "x-landrop-sig": signedHeaders(stranger.contacts.identity(), "POST", routes.peerEvents, body)["x-landrop-sig"]! })).status).toBe(401);
    const real = signedHeaders(john.contacts.identity(), "POST", routes.peerEvents, body);
    expect((await post(real)).status).toBe(204);
    expect((await post(real)).status).toBe(401);
    expect(texts(me, john)).toEqual(["hey"]);
  });

  // Someone on the same Wi-Fi capturing every packet between the laptops learns nothing of what was said.
  it("seals everything between the laptops: texts, files and history can't be read on the way", async () => {
    const { me, john } = await laptops();
    const seen: Buffer[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.includes("/peer/")) return realFetch(input, init);
      if (typeof init?.body === "string") seen.push(Buffer.from(init.body));
      const res = await realFetch(input, init);
      seen.push(Buffer.from(await res.clone().arrayBuffer()));
      return res;
    };
    try {
      await say(me, john, "Hi John, the secret is 4242");
      const file = await sendFile(me, john, "plans.pdf", Buffer.from("top secret plans ".repeat(5000)));
      await until(() => john.contacts.message(file.id)?.attachment?.status === "ready");
      expect(await download(john, file.id)).toEqual({ status: 200, bytes: Buffer.from("top secret plans ".repeat(5000)) });
      john.contacts.clearChat(pairChatId(me.id));
      expect((await john.window.api("POST", routes.historyAsk(me.id), { wantFiles: false })).status).toBe(204);
      const asked = await me.window.waitFor("history:asked");
      expect((await me.window.api("POST", routes.historyAnswer(john.id), { requestId: asked.requestId, allowed: true })).status).toBe(204);
      await until(() => texts(john, me).includes("Hi John, the secret is 4242"));
    } finally {
      globalThis.fetch = realFetch;
    }
    const wire = Buffer.concat(seen);
    expect(wire.length).toBeGreaterThan(80_000);
    for (const secret of ["Hi John", "4242", "top secret plans", "plans.pdf"]) expect(wire.includes(secret)).toBe(false);
  });

  it("refuses news sent in the clear, or sealed and then changed", async () => {
    const { me, john } = await laptops();
    const event = JSON.stringify({ type: "message", message: { id: crypto.randomUUID(), chatId: pairChatId(me.id), createdAt: Date.now(), text: "sneaky" } });
    const post = (body: string) =>
      fetch(me.base + routes.peerEvents, {
        method: "POST",
        headers: { ...signedHeaders(john.contacts.identity(), "POST", routes.peerEvents, body), "content-type": "application/landrop-peer+json", "x-landrop-to": me.id },
        body,
      });
    expect((await post(event)).status).toBe(400);
    const sealed = Buffer.from(seal(sharedKey(john.contacts.identity(), me.contacts.identity().publicKey), event, `landrop-event:${john.id}`), "base64url");
    sealed[20] ^= 1;
    expect((await post(JSON.stringify({ sealed: sealed.toString("base64url") })))).toMatchObject({ status: 400 });
    expect(texts(me, john)).toEqual([]);
  });

  // An album of hundreds once went one request each, waiting for each answer: minutes, with the phone redrawing per file.
  it("sends a pile of waiting news in a few batches, all heard once and in order", async () => {
    const { bus, me, john } = await laptops();
    const johnsDir = john.dataDir;
    await john.close();
    open.splice(open.indexOf(john), 1);
    const sent = Array.from({ length: 150 }, (_, i) => `photo ${i}`);
    for (const text of sent) await say(me, john, text);
    const posts = vi.spyOn(globalThis, "fetch");
    const back = await laptop(bus, "John's MacBook", johnsDir);
    open.push(back);
    await until(() => texts(back, me).length === 150);
    expect(texts(back, me)).toEqual(sent);
    await until(() => me.contacts.withNews().length === 0);
    const requests = posts.mock.calls.filter(([url]) => String(url).endsWith(routes.peerEvents)).length;
    posts.mockRestore();
    expect(requests).toBeLessThanOrEqual(3);
  });

  it("hears the rest of a batch when one piece of it can't be read", async () => {
    const { me, john } = await laptops();
    const message = (text: string) => ({ type: "message", message: { id: randomUUID(), chatId: pairChatId(me.id), createdAt: Date.now(), text } });
    const res = await forge(john, me, { type: "batch", events: [message("first"), { type: "from-the-future" }, message("second")] });
    expect(res.status).toBe(204);
    expect(texts(me, john)).toEqual(["first", "second"]);
  });

  // The outbox lives with the paired contacts, not with any Wi-Fi's history, so a switch can't lose or double it.
  it("loses nothing when this laptop moves to another Wi-Fi while messages wait", async () => {
    const bus = fakeDiscovery.bus();
    const port = await new Promise<number>((resolve) => {
      const probe = createServer().listen(0, "127.0.0.1", () => {
        const { port } = probe.address() as { port: number };
        probe.close(() => resolve(port));
      });
    });
    let network: Network = { gateway: "10.0.0.1", router: "aa:aa:aa:aa:aa:aa" };
    const switched: string[] = [];
    const host = await startHost({
      dataDir: await mkdtemp(join(tmpdir(), "landrop-host-")),
      port,
      readNetwork: async () => network,
      checkMs: 50,
      discovery: fakeDiscovery(bus),
      onNetworkChange: (id) => switched.push(id),
    });
    try {
      const base = `http://127.0.0.1:${port}`;
      const mine = await connect(base, "Sayyam's Mac");
      const john = await laptop(bus, "John's MacBook");
      const johnsDir = john.dataDir;
      const { requestId } = (await (await mine.api("POST", routes.pairStart, { deviceId: john.id, mode: "type" })).json()) as { requestId: string };
      await john.window.waitFor("pair:incoming");
      await john.window.api("POST", routes.pairAnswer, { requestId, allow: true });
      const code = await mine.waitFor("pair:code");
      await john.window.api("POST", routes.pairAnswer, { requestId, digits: code.digits });
      const done = await mine.waitFor("pair:done");
      await john.close();
      for (const text of ["1", "2", "3", "4", "5"]) {
        expect((await mine.api("POST", routes.messages, { chatId: pairChatId(done.device.id), text })).status).toBe(201);
      }
      mine.close();
      network = { gateway: "10.0.1.1", router: "bb:bb:bb:bb:bb:bb" };
      await until(() => switched.length === 1);
      const back = await laptop(bus, "John's MacBook", johnsDir);
      open.push(back);
      const fromMe = () => back.contacts.paired().flatMap((d) => back.contacts.messages(pairChatId(d.id)).map((m) => m.text));
      await until(() => fromMe().length === 5);
      await new Promise((r) => setTimeout(r, 200));
      expect(fromMe()).toEqual(["1", "2", "3", "4", "5"]);
    } finally {
      await host.close();
    }
  });

  // As on the phone: a message written while the Wi-Fi was gone goes the moment it's back, not at the next retry
  // (15 s, and minutes for a device that has been away a while). Here nothing announces John, as where Bonjour is blocked.
  it("sends what waited the moment this laptop is back on the same Wi-Fi", async () => {
    const { me, john } = await laptops();
    await until(() => me.window.events.some((e) => e.type === "device:updated" && e.device.id === john.id && e.device.here));
    const port = Number(new URL(john.base).port);
    await john.close();
    open.splice(open.indexOf(john), 1);
    await say(me, john, "written offline");
    // Long enough for this laptop to give John up as away, so only a quiet retry, many seconds off, is planned.
    await new Promise((r) => setTimeout(r, 800));
    const contacts = await ContactsStore.open(john.dataDir);
    const back = await buildApp({ oldGuests: true,
      dataDir: join(john.dataDir, "networks", "home"),
      networkId: "home",
      isHost: () => true,
      paired: { contacts, discovery: fakeDiscovery(fakeDiscovery.bus()) },
      scanNetwork: async () => [],
    });
    try {
      await back.listen({ host: "127.0.0.1", port });
      me.app.networkBack();
      await until(() => contacts.messages(pairChatId(me.id)).some((m) => m.text === "written offline"), 2000);
    } finally {
      await back.close();
      contacts.close();
    }
  });

  /** Sends a file the way the web app does: say what it is, upload its bytes, then the checksum. */
  async function sendFile(from: Laptop, to: Laptop, name: string, bytes: Buffer, more: { mimeType?: string; thumb?: string } = {}) {
    const res = await from.window.api("POST", routes.messages, {
      chatId: pairChatId(to.id),
      attachment: { name, size: bytes.length, mimeType: "application/pdf", ...more },
    });
    expect(res.status).toBe(201);
    const message = (await res.json()) as Message;
    expect(message.attachment?.status).toBe("uploading");
    const put = await fetch(from.base + routes.attachmentData(message.id), {
      method: "PUT",
      headers: { authorization: `Bearer ${from.window.token}`, "content-type": "application/octet-stream" },
      body: new Uint8Array(bytes),
    });
    expect(put.status).toBe(200);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    expect((await from.window.api("POST", routes.attachmentChecksum(message.id), { sha256 })).status).toBe(200);
    return message;
  }
  const download = async (l: Laptop, id: string) => {
    const res = await fetch(l.base + routes.attachment(id), { headers: { authorization: `Bearer ${l.window.token}` } });
    return { status: res.status, bytes: Buffer.from(await res.arrayBuffer()) };
  };

  it("sends a file that arrives whole, checked by its checksum", async () => {
    const { me, john } = await laptops();
    const bytes = Buffer.from("a small pdf, really".repeat(1000));
    const sent = await sendFile(me, john, "notes.pdf", bytes);
    const ready = await john.window.waitFor("message:updated", (e) => e.message.id === sent.id && e.message.attachment?.status === "ready");
    expect(ready.message.attachment).toMatchObject({ name: "notes.pdf", size: bytes.length });
    expect(await download(john, sent.id)).toEqual({ status: 200, bytes });
    expect(await download(me, sent.id)).toEqual({ status: 200, bytes });
  });

  // A photo shows on the other side at once, from the small preview its message carries, while its bytes come.
  // Only a small JPEG is taken, and only for a photo or video: anything else is dropped, never the message.
  it("sends a photo's small preview with its message, and drops one that isn't a small JPEG", async () => {
    const { me, john } = await laptops();
    const thumb = `data:image/jpeg;base64,${randomBytes(600).toString("base64")}`;
    const sent = await sendFile(me, john, "team.jpg", randomBytes(5_000), { mimeType: "image/jpeg", thumb });
    const ready = await john.window.waitFor("message:updated", (e) => e.message.id === sent.id && e.message.attachment?.status === "ready");
    expect(ready.message.attachment?.thumb).toBe(thumb);
    // A PDF's "preview" isn't kept: only pictures are drawn from one.
    const pdf = await sendFile(me, john, "notes.pdf", randomBytes(5_000), { thumb });
    await until(() => john.contacts.message(pdf.id)?.attachment?.status === "ready");
    expect(john.contacts.message(pdf.id)?.attachment?.thumb).toBeUndefined();
    // From a buggy or older sender: an SVG or an oversized preview is dropped and the photo still arrives.
    for (const bad of ["data:image/svg+xml;base64,PHN2Zz4=", `data:image/jpeg;base64,${"A".repeat(20_000)}`]) {
      const id = randomUUID();
      const attachment = { name: "x.jpg", size: 10, mimeType: "image/jpeg", sha256: "0".repeat(64), thumb: bad };
      const res = await forge(me, john, { type: "message", message: { id, chatId: pairChatId(me.id), createdAt: Date.now(), attachment } });
      expect(res.status).toBe(204);
      await until(() => !!john.contacts.message(id));
      expect(john.contacts.message(id)?.attachment?.thumb).toBeUndefined();
    }
  });

  it("zips files from a paired chat for this laptop's window only", async () => {
    const { me, john } = await laptops();
    const a = await sendFile(me, john, "a.pdf", Buffer.from("first file"));
    const b = await sendFile(me, john, "b.pdf", Buffer.from("second file"));
    await until(() => [a, b].every((m) => john.contacts.message(m.id)?.attachment?.status === "ready"));
    const zip = await fetch(`${john.base}${routes.zip}?ids=${a.id},${b.id}`, { headers: { authorization: `Bearer ${john.window.token}` } });
    expect(zip.status).toBe(200);
    expect(Buffer.from(await zip.arrayBuffer()).includes("second file")).toBe(true);
    john.flags.guests = true;
    const guest = await connect(john.base, "Guest phone");
    expect((await fetch(`${john.base}${routes.zip}?ids=${a.id}`, { headers: { authorization: `Bearer ${guest.token}` } })).status).toBe(404);
    guest.close();
  });

  it("sends a file while John is away, and he gets it when he's back", async () => {
    const { bus, me, john } = await laptops();
    const johnsDir = john.dataDir;
    await john.close();
    open.splice(open.indexOf(john), 1);
    const bytes = Buffer.from("waited for John");
    const sent = await sendFile(me, john, "later.pdf", bytes);
    const back = await laptop(bus, "John's MacBook", johnsDir);
    open.push(back);
    await until(() => back.contacts.message(sent.id)?.attachment?.status === "ready");
    expect(await download(back, sent.id)).toEqual({ status: 200, bytes });
  });

  // Clips from a paired laptop live in its contacts, so only this laptop's own window sees them, never a guest's phone.
  it("shares clips with the paired laptop, tells who copied them, takes them back, and keeps them from guests", async () => {
    const { me, john } = await laptops();
    john.flags.guests = true;
    const guest = await connect(john.base, "Guest phone");
    john.flags.guests = false;
    me.window.send({ type: "clip:share", text: "wifi password 1234" });
    const shared = await john.window.waitFor("clip:shared", (e) => e.clip.text === "wifi password 1234");
    expect(shared.clip.deviceId).toBe(me.id);
    const again = await connect(john.base, "John's MacBook");
    const welcome = await again.waitFor("session:welcome");
    expect(welcome.clips.map((c) => c.id)).toContain(shared.clip.id);
    again.close();
    john.window.send({ type: "clip:copied", id: shared.clip.id });
    const copied = await me.window.waitFor("clip:copied", (e) => e.id === shared.clip.id);
    expect(copied.copy.deviceId).toBe(john.id);
    me.window.send({ type: "clip:unshare", id: shared.clip.id });
    await john.window.waitFor("clip:unshared", (e) => e.id === shared.clip.id);
    expect(guest.events.some((e) => e.type === "clip:shared" || e.type === "clip:unshared")).toBe(false);
    guest.close();
  });

  // A copied picture must reach the paired laptop byte for byte, sealed between the two, and only its window may see it.
  it("shares a copied picture with the paired laptop, which fetches it sealed and drops it when it's taken back", async () => {
    const { me, john } = await laptops();
    john.flags.guests = true;
    const guest = await connect(john.base, "Guest phone");
    john.flags.guests = false;
    const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(50_000)]);
    const res = await fetch(me.base + routes.clipPictures, {
      method: "POST",
      headers: { authorization: `Bearer ${me.window.token}`, "content-type": "image/jpeg" },
      body: new Uint8Array(bytes),
    });
    expect(res.status).toBe(200);
    const shared = await john.window.waitFor("clip:shared", (e) => !!e.clip.image);
    expect(shared.clip).toMatchObject({ text: "", deviceId: me.id, image: { mimeType: "image/jpeg", size: bytes.length } });
    const got = await fetch(`${john.base}${routes.clipPicture(shared.clip.id)}?token=${john.window.token}`);
    expect(Buffer.from(await got.arrayBuffer())).toEqual(bytes);
    // John's guests never see what my laptop shares with John's.
    expect((await fetch(`${john.base}${routes.clipPicture(shared.clip.id)}?token=${guest.token}`)).status).toBe(404);
    // Only a paired laptop that signs for it gets the bytes, never someone just asking.
    expect((await fetch(me.base + routes.peerClip(shared.clip.id))).status).toBeGreaterThanOrEqual(400);
    me.window.send({ type: "clip:unshare", id: shared.clip.id });
    await john.window.waitFor("clip:unshared", (e) => e.id === shared.clip.id);
    expect((await fetch(`${john.base}${routes.clipPicture(shared.clip.id)}?token=${john.window.token}`)).status).toBe(404);
    expect(guest.events.some((e) => e.type === "clip:shared")).toBe(false);
    guest.close();
  });

  const sharePicture = async (l: Laptop, bytes: Buffer) => {
    const res = await fetch(l.base + routes.clipPictures, {
      method: "POST",
      headers: { authorization: `Bearer ${l.window.token}`, "content-type": "image/jpeg" },
      body: new Uint8Array(bytes),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as { id: string; at: number; image: { mimeType: "image/jpeg"; size: number; sha256: string } };
  };
  const reopen = async (bus: ReturnType<typeof fakeDiscovery.bus>, l: Laptop, network = "home") => {
    await l.close();
    open.splice(open.indexOf(l), 1);
    const back = await laptop(bus, l.name, l.dataDir, network);
    open.push(back);
    return back;
  };

  // Each Wi-Fi keeps its own history, but John follows my laptop: what I shared at home must still reach him once I'm
  // at the office, or he waits forever for a picture my laptop says it shared.
  it("still gives the paired laptop a picture shared on another Wi-Fi", async () => {
    const { bus, me, john } = await laptops();
    const away = await reopen(bus, john);
    await away.close();
    open.splice(open.indexOf(away), 1);
    const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(20_000)]);
    const clip = await sharePicture(me, bytes);
    const meAtOffice = await reopen(bus, me, "office");
    const back = await laptop(bus, john.name, john.dataDir);
    open.push(back);
    await until(() => !!back.contacts.clip(clip.id));
    const got = await fetch(`${back.base}${routes.clipPicture(clip.id)}?token=${back.window.token}`);
    expect(Buffer.from(await got.arrayBuffer())).toEqual(bytes);
    // The copy for paired devices is kept with the contacts, not with any one Wi-Fi.
    expect(await meAtOffice.contacts.ownClipPicture(clip.id)).toBeDefined();
  });

  // A picture John was told about while my laptop couldn't be reached must not be forgotten when his laptop restarts.
  it("fetches a picture it was told about after a restart, once the sharer is back", async () => {
    const { bus, me, john } = await laptops();
    await john.close();
    open.splice(open.indexOf(john), 1);
    const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(20_000)]);
    const clip = await sharePicture(me, bytes);
    const meDir = me.dataDir;
    await me.close();
    open.splice(open.indexOf(me), 1);
    let johnNow = await laptop(bus, john.name, john.dataDir);
    open.push(johnNow);
    // Told while my laptop is off: it can't be fetched yet, so it waits.
    expect((await forge(me, johnNow, { type: "clip:picture", clip: { id: clip.id, at: clip.at, image: clip.image } })).status).toBe(204);
    expect(johnNow.contacts.isPendingClip(clip.id)).toBe(true);
    johnNow = await reopen(bus, johnNow);
    expect(johnNow.contacts.isPendingClip(clip.id)).toBe(true);
    const meBack = await laptop(bus, me.name, meDir);
    open.push(meBack);
    await until(() => !!johnNow.contacts.clip(clip.id), 8000);
    expect(johnNow.contacts.isPendingClip(clip.id)).toBe(false);
    const got = await fetch(`${johnNow.base}${routes.clipPicture(clip.id)}?token=${johnNow.window.token}`);
    expect(Buffer.from(await got.arrayBuffer())).toEqual(bytes);
  });

  // A phone copying what I shared leaves a note in Notifications; the paired laptop copying it must too, by its name,
  // or I only learn it if I happen to look at the clip.
  it("tells me in Notifications, by the laptop's name, when the paired laptop copies what I shared", async () => {
    const bus = fakeDiscovery.bus();
    const alerts: { kind: string; text: string; link: string }[] = [];
    const me = await laptop(bus, "Sayyam's Mac", undefined, "home", { onNotification: (n) => alerts.push(n) });
    const john = await laptop(bus, "John's MacBook");
    open.push(me, john);
    pairDirectly(me, john);
    me.window.send({ type: "clip:share", text: "wifi password 1234" });
    const shared = await john.window.waitFor("clip:shared", (e) => e.clip.text === "wifi password 1234");
    john.window.send({ type: "clip:copied", id: shared.clip.id });
    const { notification } = await me.window.waitFor("notification:created", (e) => e.notification.kind === "clip-copied");
    // Tapping it opens Clipboard › Shared at that very entry.
    expect(notification).toMatchObject({ deviceId: john.id, excerpt: "wifi password 1234", link: `#/clipboard/shared/${shared.clip.id}` });
    expect(alerts).toContainEqual({ kind: "clip-copied", text: "John's MacBook copied “wifi password 1234”", link: `#/clipboard/shared/${shared.clip.id}` });
  });

  // Bonjour can be blocked on some Wi-Fis: then a scan of the network finds John by the id his LANDrop reports.
  it("finds John by scanning the network when he isn't announced and his old address is gone", async () => {
    const john = await laptop(fakeDiscovery.bus(), "John's MacBook");
    let scans = 0;
    const scanNetwork = async () => {
      scans++;
      return [{ address: "127.0.0.1", landrop: { name: "John's MacBook", url: john.base, id: john.id } }];
    };
    const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac", undefined, "home", { scanNetwork });
    open.push(me, john);
    pairDirectly(me, john);
    me.discovery.seen({ id: john.id, name: john.name, url: "http://127.0.0.1:1", v: PROTOCOL_VERSION });
    await say(me, john, "found you");
    await until(() => texts(john, me).includes("found you"));
    expect((await (await fetch(john.base + routes.health)).json()).id).toBe(john.id);
    await say(me, john, "again");
    await until(() => texts(john, me).includes("again"));
    expect(scans).toBe(1);
  });

  it("keeps paired chats from guests' phones", async () => {
    const { me, john } = await laptops();
    me.flags.guests = true;
    const guest = await connect(me.base, "Guest phone");
    expect((await guest.api("POST", routes.messages, { chatId: pairChatId(john.id), text: "sneaky" })).status).toBe(403);
    await say(john, me, "for Sayyam only");
    await me.window.waitFor("message:created", (e) => e.message.text === "for Sayyam only");
    await new Promise((r) => setTimeout(r, 100));
    expect(guest.events.some((e) => e.type === "message:created")).toBe(false);
    guest.close();
  });

  // The chat marks when the two laptops paired and unpaired, so either person can see where it stopped and picked up.
  it("keeps when the two laptops paired, unpaired and paired again, on both sides", async () => {
    const { me, john } = await laptops();
    expect((await me.window.api("POST", routes.unpair(john.id))).status).toBe(204);
    const mine = await me.window.waitFor("device:updated", (e) => e.device.id === john.id && !!e.device.unpaired);
    expect(mine.device.pairEvents?.map((e) => e.kind)).toEqual(["paired", "unpaired"]);
    await until(() => john.contacts.byId(me.id)?.unpaired === true);
    pairDirectly(me, john);
    expect(john.contacts.pairEvents(me.id).map((e) => e.kind)).toEqual(["paired", "unpaired", "paired"]);
  });

  it("unpairs on both sides: history stays, sending is refused, and nothing waiting goes", async () => {
    const { bus, me, john } = await laptops();
    const kept = await say(me, john, "before unpairing");
    await until(() => texts(john, me).length === 1);
    const johnsDir = john.dataDir;
    await john.close();
    open.splice(open.indexOf(john), 1);
    await say(me, john, "never delivered");
    expect((await me.window.api("POST", routes.unpair(john.id))).status).toBe(204);
    const updated = await me.window.waitFor("device:updated", (e) => e.device.id === john.id && !!e.device.unpaired);
    expect(updated.device).toMatchObject({ paired: true, unpaired: true });
    expect((await me.window.api("POST", routes.messages, { chatId: pairChatId(john.id), text: "after" })).status).toBe(403);
    const back = await laptop(bus, "John's MacBook", johnsDir);
    open.push(back);
    await until(() => back.contacts.byId(me.id)?.unpaired === true);
    const tab = await connect(back.base, "John's MacBook");
    expect((await tab.waitFor("session:welcome")).directory.find((d) => d.id === me.id)).toMatchObject({ paired: true, unpaired: true });
    tab.close();
    expect(texts(back, me)).toEqual(["before unpairing"]);
    expect(me.contacts.message(kept.id)?.text).toBe("before unpairing");
    expect((await back.window.api("POST", routes.messages, { chatId: pairChatId(me.id), text: "hello?" })).status).toBe(403);
    expect(me.contacts.next(john.id)).toBeUndefined();
  });

  describe("getting history back", () => {
    /** A chat as either side sees it: who said what, with "me" and "them" instead of ids. */
    const story = (l: Laptop, other: Laptop) =>
      l.contacts.messages(pairChatId(other.id)).map((m) => `${m.id} ${m.senderId === "self" ? l.name : other.name}: ${m.text ?? m.attachment?.name}`);
    const ask = async (me: Laptop, john: Laptop, allowed = true) => {
      expect((await me.window.api("POST", routes.historyAsk(john.id), { wantFiles: true })).status).toBe(204);
      const asked = await john.window.waitFor("history:asked", (e) => e.deviceId === me.id);
      // Gone from the list, so asking again waits for the new request.
      john.window.events.splice(john.window.events.indexOf(asked), 1);
      expect((await john.window.api("POST", routes.historyAnswer(me.id), { requestId: asked.requestId, allowed })).status).toBe(204);
      return asked;
    };

    it("restores a deleted chat, files included, once the other side allows it", async () => {
      const { me, john } = await laptops();
      await say(me, john, "one");
      await say(john, me, "two");
      const file = await sendFile(john, me, "photo.pdf", Buffer.from("the photo bytes"));
      await say(me, john, "three");
      await until(() => story(me, john).length === 4 && me.contacts.message(file.id)?.attachment?.status === "ready");
      const before = story(me, john);
      expect((await me.window.api("DELETE", routes.chat(pairChatId(john.id)))).status).toBe(204);
      expect(story(me, john)).toEqual([]);
      const asked = await ask(me, john);
      expect(asked).toMatchObject({ total: 4, bytes: "the photo bytes".length });
      await me.window.waitFor("history:progress", (e) => e.chatId === pairChatId(john.id) && e.got === 4 && e.total === 4);
      expect(story(me, john)).toEqual(before);
      await until(() => me.contacts.message(file.id)?.attachment?.status === "ready");
      expect(await download(me, file.id)).toEqual({ status: 200, bytes: Buffer.from("the photo bytes") });
    });

    // A big chat comes back page by page, read from the giver's database a page at a time, never whole in memory, and
    // every message lands in its place.
    it("gives back a chat bigger than a page, all of it, in order", async () => {
      const { me, john } = await laptops();
      const chat = pairChatId(me.id);
      const start = Date.now() - 20_000_000;
      const n = HISTORY_PAGE + 2_000;
      john.contacts.transaction(() => {
        for (let i = 0; i < n; i++) {
          john.contacts.addMessage({ id: randomUUID(), chatId: chat, senderId: "self", senderName: "", createdAt: start + i * 1000, text: `number ${i}` }, "net");
        }
      });
      const asked = await ask(me, john);
      expect(asked.total).toBe(n);
      await me.window.waitFor("history:progress", (e) => e.chatId === pairChatId(john.id) && e.got === n && e.total === n, 30_000);
      expect(me.contacts.messages(pairChatId(john.id)).map((m) => m.text)).toEqual(Array.from({ length: n }, (_, i) => `number ${i}`));
    }, 60_000);

    // A history fills the gaps: what the asker still has isn't sent again, so a big chat missing a little comes back fast.
    it("gives only what the asker is missing, in its place in time", async () => {
      const { me, john } = await laptops();
      await say(me, john, "one");
      await say(john, me, "two");
      await until(() => story(me, john).length === 2 && story(john, me).length === 2);
      expect((await me.window.api("DELETE", routes.chat(pairChatId(john.id)))).status).toBe(204);
      await say(john, me, "three");
      await until(() => story(me, john).length === 1);
      const asked = await ask(me, john);
      expect(asked).toMatchObject({ total: 2 });
      await me.window.waitFor("history:progress", (e) => e.chatId === pairChatId(john.id) && e.got === 2 && e.total === 2);
      expect(story(me, john)).toEqual(story(john, me));
    });

    // Holding more than they do (messages they've since lost) mustn't hide what you're missing: what's counted is
    // what they have that you don't, not how many each of you has.
    it("gives what the asker is missing even when the asker holds more than the giver", async () => {
      const { me, john } = await laptops();
      await say(john, me, "theirs");
      await until(() => story(me, john).length === 1);
      expect((await me.window.api("DELETE", routes.chat(pairChatId(john.id)))).status).toBe(204);
      const chat = pairChatId(john.id);
      me.contacts.transaction(() => {
        for (let i = 0; i < 5; i++) me.contacts.addMessage({ id: randomUUID(), chatId: chat, senderId: "self", senderName: "", createdAt: Date.now() - 1000 + i, text: `only mine ${i}` }, "net");
      });
      const asked = await ask(me, john);
      expect(asked).toMatchObject({ total: 1 });
      await me.window.waitFor("history:progress", (e) => e.chatId === chat && e.got === 1 && e.total === 1);
      expect(me.contacts.messages(chat).map((m) => m.text)).toContain("theirs");
    });

    // Each request is kept as a record on both laptops, with an alert at every step, so either person can see later
    // who asked when, when it was allowed, and what came back.
    it("keeps the story of a request on both laptops, with an alert at each step", async () => {
      const { me, john } = await laptops();
      await say(me, john, "one");
      await say(john, me, "two");
      await sendFile(john, me, "photo.pdf", Buffer.from("the photo bytes"));
      await say(me, john, "three");
      await until(() => story(me, john).length === 4 && story(john, me).length === 4);
      expect((await me.window.api("DELETE", routes.chat(pairChatId(john.id)))).status).toBe(204);
      const alert = (l: Laptop, kind: string) => l.window.waitFor("notification:created", (e) => e.notification.kind === kind);
      const asked = await ask(me, john);
      // Each step opens the chat with them; the request's link also names it, so it can be answered from Notifications.
      expect((await alert(john, "history-request")).notification).toMatchObject({ deviceId: me.id, excerpt: me.name, link: `#/chat/${encodeURIComponent(pairChatId(me.id))}/history/${asked.requestId}` });
      expect((await alert(me, "history-allowed")).notification).toMatchObject({ deviceId: john.id, link: `#/chat/${encodeURIComponent(pairChatId(john.id))}` });
      await alert(me, "history-restored");
      await alert(john, "history-sent");
      const mine = (await (await me.window.api("GET", routes.historyLog(asked.requestId))).json()) as HistoryLog;
      expect(mine).toMatchObject({ requestId: asked.requestId, deviceId: john.id, role: "asked", wantFiles: true, allowed: true, total: 4, files: 1, restored: 4, restoredFiles: 1 });
      expect(mine.askedAt).toBeLessThanOrEqual(mine.answeredAt!);
      expect(mine.answeredAt).toBeLessThanOrEqual(mine.doneAt!);
      const johns = (await (await john.window.api("GET", routes.historyLog(asked.requestId))).json()) as HistoryLog;
      expect(johns).toMatchObject({ deviceId: me.id, role: "gave", allowed: true, total: 4, files: 1 });
      expect(johns.doneAt).toBeGreaterThanOrEqual(johns.answeredAt!);
      // Each chat keeps a note of it where it was asked, saying how it ended.
      const note = (l: Laptop, other: Laptop) => l.contacts.pairEvents(other.id).find((e) => e.kind.startsWith("history"));
      expect(note(me, john)).toEqual({ kind: "history-restored", at: mine.askedAt, count: 4 });
      expect(note(john, me)).toEqual({ kind: "history-sent", at: johns.askedAt, count: 4 });
    });

    it("records a declined request, and tells the asker", async () => {
      const { me, john } = await laptops();
      await say(john, me, "kept private");
      await until(() => texts(me, john).length === 1);
      const asked = await ask(me, john, false);
      await me.window.waitFor("notification:created", (e) => e.notification.kind === "history-declined");
      const mine = (await (await me.window.api("GET", routes.historyLog(asked.requestId))).json()) as HistoryLog;
      expect(mine).toMatchObject({ role: "asked", allowed: false, restored: 0 });
      expect(me.contacts.pairEvents(john.id).map((e) => e.kind)).toEqual(["paired", "history-declined"]);
      expect(john.contacts.pairEvents(me.id).map((e) => e.kind)).toEqual(["paired", "history-refused"]);
      // Nobody else's records: a guest on the Wi-Fi can't read it.
      expect((await john.window.api("GET", routes.historyLog("not-a-request"))).status).toBe(404);
    });

    it("doesn't double anything when asked twice", async () => {
      const { me, john } = await laptops();
      await say(me, john, "only once");
      await until(() => texts(john, me).length === 1);
      // It has it already, so nothing is sent at all, either time.
      await ask(me, john);
      await me.window.waitFor("history:progress", (e) => e.total === 0);
      me.window.events.length = 0;
      await ask(me, john);
      await me.window.waitFor("history:progress", (e) => e.total === 0);
      expect(texts(me, john)).toEqual(["only once"]);
    });

    it("sends nothing when declined", async () => {
      const { me, john } = await laptops();
      await say(john, me, "kept private");
      await until(() => texts(me, john).length === 1);
      me.contacts.clearChat(pairChatId(john.id));
      await ask(me, john, false);
      await me.window.waitFor("history:progress", (e) => e.chatId === pairChatId(john.id) && e.declined === true);
      await new Promise((r) => setTimeout(r, 100));
      expect(texts(me, john)).toEqual([]);
    });

    // A history can't be too big to send: letters outside English take more bytes than characters.
    it("restores a long history written in any alphabet", async () => {
      const { me, john } = await laptops();
      const long = "€".repeat(40_000);
      for (let i = 0; i < 14; i++) await say(john, me, `${i} ${long}`);
      await until(() => texts(me, john).length === 14);
      me.contacts.clearChat(pairChatId(john.id));
      await ask(me, john);
      await until(() => texts(me, john).length === 14, 8000);
    }, 20_000);

    // The laptop giving a history could otherwise put words in my mouth: my own messages must be ones I really sent.
    it("doesn't take messages from a history as mine unless I sent them", async () => {
      const { me, john } = await laptops();
      await say(me, john, "real one");
      await until(() => texts(john, me).length === 1);
      me.contacts.clearChat(pairChatId(john.id));
      expect((await me.window.api("POST", routes.historyAsk(john.id), { wantFiles: false })).status).toBe(204);
      const { requestId } = me.contacts.historyAsked(john.id)!;
      const fake = { id: crypto.randomUUID(), senderId: me.id, createdAt: Date.now(), text: "I owe John $500" };
      expect((await forge(john, me, { type: "history:batch", requestId, messages: [fake], done: false })).status).toBe(204);
      expect(texts(me, john)).toEqual([]);
      const asked = await john.window.waitFor("history:asked", (e) => e.deviceId === me.id);
      expect((await john.window.api("POST", routes.historyAnswer(me.id), { requestId: asked.requestId, allowed: true })).status).toBe(204);
      await until(() => texts(me, john).includes("real one"));
      expect(texts(me, john)).toEqual(["real one"]);
    });

    it("sends only that one chat, never another chat or a deleted message", async () => {
      const { bus, me, john } = await laptops();
      const ana = await laptop(bus, "Ana's PC");
      open.push(ana);
      pairDirectly(john, ana);
      await say(john, ana, "for Ana only");
      const gone = await say(john, me, "deleted later");
      await say(john, me, "still here");
      await until(() => texts(me, john).length === 2 && texts(ana, john).length === 1);
      expect((await john.window.api("DELETE", routes.message(gone.id))).status).toBe(204);
      await until(() => me.contacts.message(gone.id)?.deleted === true);
      me.contacts.clearChat(pairChatId(john.id));
      await ask(me, john);
      await me.window.waitFor("history:progress", (e) => e.got === e.total);
      expect(texts(me, john)).toEqual(["still here"]);
      expect(me.contacts.messages(pairChatId(ana.id))).toEqual([]);
    });

    it("finishes after both laptops restart with the history still on its way", async () => {
      const { bus, me, john } = await laptops();
      const chat = pairChatId(me.id);
      const myKey = ownMessageKey(me.contacts.identity());
      for (let i = 0; i < 450; i++) {
        const m = { id: crypto.randomUUID(), createdAt: 1_000 + i, text: `old ${i}` };
        john.contacts.addMessage({ ...m, chatId: chat, senderId: i % 2 ? me.id : "self", senderName: "" }, "home");
        // What I sent came with my word that I sent it, as it does when I send for real.
        if (i % 2) john.contacts.keepVouch(m.id, vouch(myKey, m));
      }
      expect((await me.window.api("POST", routes.historyAsk(john.id), { wantFiles: false })).status).toBe(204);
      const asked = await john.window.waitFor("history:asked", (e) => e.deviceId === me.id);
      expect(asked.total).toBe(450);
      const [myDir, johnsDir] = [me.dataDir, john.dataDir];
      await me.close();
      open.splice(open.indexOf(me), 1);
      expect((await john.window.api("POST", routes.historyAnswer(me.id), { requestId: asked.requestId, allowed: true })).status).toBe(204);
      await john.close();
      open.splice(open.indexOf(john), 1);
      const meAgain = await laptop(bus, "Sayyam's Mac", myDir);
      const johnAgain = await laptop(bus, "John's MacBook", johnsDir);
      open.push(meAgain, johnAgain);
      await until(() => texts(meAgain, johnAgain).length === 450, 8000);
      expect(texts(meAgain, johnAgain)).toEqual(texts(johnAgain, meAgain));
    });
  });

  it("tells the window when a paired laptop comes and goes", async () => {
    const { bus, me, john } = await laptops();
    const johnsDir = john.dataDir;
    await john.close();
    open.splice(open.indexOf(john), 1);
    await me.window.waitFor("device:updated", (e) => e.device.id === john.id && e.device.here === false);
    const back = await laptop(bus, "John's MacBook", johnsDir);
    open.push(back);
    await me.window.waitFor("device:updated", (e) => e.device.id === john.id && e.device.here === true);
  });

  // The window shows "Delivered" once the device was seen after the message: John signing for it must move that on,
  // even though he was here all along, or the message says "Not delivered" until he reads it.
  it("tells the window a paired laptop was seen when it signs for a message, while it stays here", async () => {
    const { me, john } = await laptops();
    await say(me, john, "Hi John");
    await john.window.waitFor("message:created", (e) => e.message.text === "Hi John");
    const sent = await say(me, john, "Still there?");
    await me.window.waitFor("device:updated", (e) => e.device.id === john.id && e.device.here === true && e.device.lastSeen >= sent.createdAt);
  });

  it("lists LANDrops heard on the Wi-Fi in the device picker, with their ids, for the window only", async () => {
    const bus = fakeDiscovery.bus();
    const me = await laptop(bus, "Sayyam's Mac", undefined, "home", { scanNetwork: async () => [] });
    const john = await laptop(bus, "John's MacBook");
    open.push(me, john);
    const { devices } = (await (await me.window.api("GET", routes.network)).json()) as { devices: { landrop?: { id?: string; url: string } }[] };
    expect(devices.find((d) => d.landrop?.id === john.id)?.landrop?.url).toBe(john.base);
    me.flags.guests = true;
    const guest = await connect(me.base, "Guest phone");
    const seenByGuest = (await (await guest.api("GET", routes.network)).json()) as { devices: { landrop?: { id?: string } }[] };
    expect(seenByGuest.devices.some((d) => d.landrop?.id === john.id)).toBe(false);
    guest.close();
    // A guest asking forgets nothing for the window.
    me.flags.guests = false;
    const again = (await (await me.window.api("GET", routes.network)).json()) as { devices: { landrop?: { id?: string } }[] };
    expect(again.devices.some((d) => d.landrop?.id === john.id)).toBe(true);
  });

  // The Devices list is live: a LANDrop that quit without a goodbye (crashed, lost power) drops off once it doesn't
  // answer, and the window hears whenever the list may have changed so it can show it at once. Bonjour is told to
  // forget it too, or it stays Away here after it comes back, since its announcement then is the same as before.
  it("keeps the Devices list live, without LANDrops that have gone quiet", async () => {
    const bus = fakeDiscovery.bus();
    const me = await laptop(bus, "Sayyam's Mac");
    open.push(me);
    const forget = vi.spyOn(me.discovery, "forget");
    me.discovery.seen({ id: "f".repeat(32), name: "Gone Mac", url: "http://127.0.0.1:9", v: 11 });
    await me.window.waitFor("network:changed");
    const list = async () => ((await (await me.window.api("GET", routes.network)).json()) as { devices: { landrop?: { id?: string } }[] }).devices;
    expect((await list()).some((d) => d.landrop?.id === "f".repeat(32))).toBe(false);
    expect(forget).toHaveBeenCalledWith("f".repeat(32));
    me.window.events.length = 0;
    const john = await laptop(bus, "John's MacBook");
    open.push(john);
    await me.window.waitFor("network:changed");
    expect((await list()).some((d) => d.landrop?.id === john.id)).toBe(true);
  });

  describe("the chat list", () => {
    const welcome = async (l: Laptop, name = "Another tab") => {
      const tab = await connect(l.base, name);
      const w = (await tab.waitFor("session:welcome")) as Extract<ServerEvent, { type: "session:welcome" }>;
      tab.close();
      return w;
    };

    it("lists paired chats beside this Wi-Fi's chats in the host window", async () => {
      const { me, john } = await laptops();
      const sent = await say(john, me, "hello from John");
      await until(() => texts(me, john).length === 1);
      const w = await welcome(me);
      expect(w.directory.find((d) => d.id === john.id)).toMatchObject({ name: "John's MacBook", paired: true, here: true });
      expect(w.messages.find((m) => m.id === sent.id)).toMatchObject({ chatId: pairChatId(john.id), senderId: john.id });
      const mine = await say(me, john, "hi back");
      const again = await welcome(me);
      expect(again.messages.find((m) => m.id === mine.id)?.senderId).toBe(again.self.id);
    });

    it("never shows paired devices to a guest phone, and refuses it their chats", async () => {
      const { me, john } = await laptops();
      await say(john, me, "private");
      await until(() => texts(me, john).length === 1);
      me.flags.guests = true;
      const guest = await connect(me.base, "Guest phone");
      const w = await guest.waitFor("session:welcome");
      expect(w.directory.some((d) => d.id === john.id)).toBe(false);
      expect(w.messages.some((m) => m.chatId === pairChatId(john.id))).toBe(false);
      expect((await guest.api("POST", routes.chatRead(pairChatId(john.id)), { upTo: Date.now() })).status).toBe(403);
      expect((await guest.api("GET", routes.pairedSettings)).status).toBe(403);
      guest.close();
    });

    // One conversation everywhere: a paired chat follows you between Wi-Fis, so nothing said elsewhere may go missing.
    // An older window still sending the removed "per Wi-Fi" choice is ignored rather than refused.
    it("shows every message whichever Wi-Fi it was sent on, and ignores the old per-Wi-Fi choice", async () => {
      const bus = fakeDiscovery.bus();
      const me = await laptop(bus, "Sayyam's Mac", undefined, "office");
      const john = await laptop(bus, "John's MacBook");
      open.push(me, john);
      pairDirectly(me, john);
      const here = await say(me, john, "said at the office");
      const elsewhere: Message = { id: crypto.randomUUID(), chatId: pairChatId(john.id), senderId: "self", senderName: "", createdAt: Date.now() - 1000, text: "said at home" };
      me.contacts.addMessage(elsewhere, "home");
      const ids = async () => (await welcome(me)).messages.filter((m) => m.chatId === pairChatId(john.id)).map((m) => m.id);
      expect(await (await me.window.api("GET", routes.pairedSettings)).json()).toEqual({ pairMode: "ask", loungeClean: 0, storageCap: DEFAULT_STORAGE_CAP_BYTES });
      expect(await ids()).toEqual([elsewhere.id, here.id]);
      expect((await me.window.api("PUT", routes.pairedSettings, { pairedHistory: "perWifi" })).status).toBe(200);
      expect(await ids()).toEqual([elsewhere.id, here.id]);
    });
  });
});
