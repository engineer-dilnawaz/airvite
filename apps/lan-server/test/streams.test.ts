import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { GROUP_CHAT_ID, pairChatId, phoneGroupChatId, routes, type Message } from "@landrop/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeDiscovery } from "../src/discovery.js";
import { openPieces, seal, sharedKey, signedHeaders, STREAM_PIECE } from "../src/pair-crypto.js";
import { probeHealth } from "../src/peers.js";
import { laptop, pairDirectly, type Laptop } from "./peers.js";

const open: Laptop[] = [];
afterEach(async () => {
  for (const l of open.splice(0)) await l.close().catch(() => {});
});
const until = async (check: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  expect(check()).toBe(true);
};
/** Two paired laptops that have each heard the other say it plays streams, as a phone hears a laptop. */
async function laptops() {
  const bus = fakeDiscovery.bus();
  const me = await laptop(bus, "Sayyam's Mac");
  const john = await laptop(bus, "John's MacBook");
  open.push(me, john);
  pairDirectly(me, john);
  // As each checks the other is itself (peers.ts): what it says about streams is noted then.
  expect(await probeHealth(john.base, john.id, me.contacts)).toBe(true);
  expect(await probeHealth(me.base, me.id, john.contacts)).toBe(true);
  expect(me.contacts.playsStreams(john.id) && john.contacts.playsStreams(me.id)).toBe(true);
  return { me, john };
}
/** Sends a file as the web app does, with Stream picked: say what it is, upload it here, then its checksum. */
async function stream(from: Laptop, to: Laptop, name: string, bytes: Buffer, more: Record<string, unknown> = {}) {
  const res = await from.window.api("POST", routes.messages, {
    chatId: pairChatId(to.id),
    attachment: { name, size: bytes.length, mimeType: "video/mp4", live: true, ...more },
  });
  expect(res.status).toBe(201);
  const message = (await res.json()) as Message;
  const put = await fetch(from.base + routes.attachmentData(message.id), {
    method: "PUT",
    headers: { authorization: `Bearer ${from.window.token}`, "content-type": "application/octet-stream" },
    body: new Uint8Array(bytes),
  });
  expect(put.status).toBe(200);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const done = await from.window.api("POST", routes.attachmentChecksum(message.id), { sha256 });
  expect(done.status).toBe(200);
  return (await done.json()) as Message;
}
const read = async (l: Laptop, id: string, range?: string) => {
  const res = await fetch(l.base + routes.attachmentPreview(id), { headers: { authorization: `Bearer ${l.window.token}`, ...(range && { range }) } });
  return { status: res.status, bytes: Buffer.from(await res.arrayBuffer()) };
};
/** Asks `from` for pieces of its streamed file as `as` would: signed, and opened with the key the two share. */
const askPieces = async (as: Laptop, from: Laptop, id: string, first: number, last: number, size: number) => {
  const path = routes.peerStream(id, String(first), String(last));
  const res = await fetch(from.base + path, { headers: signedHeaders(as.contacts.identity(), "GET", path, "") });
  if (!res.ok) return { status: res.status };
  const chunks: Buffer[] = [];
  const key = sharedKey(as.contacts.identity(), from.contacts.identity().publicKey);
  for await (const c of Readable.fromWeb(res.body as never).pipe(openPieces(key, `landrop-stream:${id}`, size, first, last))) chunks.push(c as Buffer);
  return { status: res.status, bytes: Buffer.concat(chunks) };
};

describe("streaming files between paired devices", () => {
  // Phones offer Copy or Stream for a laptop only once it says it plays streams; an older one says nothing.
  // A chat cleared on one side, or lost, gets its streams back with its history: they're read from their sender as before,
  // nothing copied, so a history that held mostly streams no longer comes back nearly empty.
  it("gives back a chat's streams with its history, read from their sender again, but not those it stopped", async () => {
    const { me, john } = await laptops();
    const bytes = randomBytes(STREAM_PIECE + 10);
    const kept = await stream(john, me, "clip.mp4", bytes);
    const ended = await stream(john, me, "old.mp4", randomBytes(100));
    expect((await john.window.api("POST", routes.streamShare(ended.id), { shared: false })).status).toBe(204);
    await until(() => !!me.contacts.message(kept.id) && !!me.contacts.message(ended.id)?.attachment?.stopped);
    expect((await me.window.api("DELETE", routes.chat(pairChatId(john.id)))).status).toBe(204);
    expect(me.contacts.message(kept.id)).toBeUndefined();

    expect((await me.window.api("POST", routes.historyAsk(john.id), { wantFiles: false })).status).toBe(204);
    const asked = await john.window.waitFor("history:asked", (e) => e.deviceId === me.id);
    expect((await john.window.api("POST", routes.historyAnswer(me.id), { requestId: asked.requestId, allowed: true })).status).toBe(204);
    await until(() => !!me.contacts.message(kept.id));

    expect(me.contacts.message(kept.id)?.attachment).toMatchObject({ name: "clip.mp4", size: bytes.length, status: "live", streamed: true });
    expect(me.contacts.message(ended.id)).toBeUndefined();
    expect(await read(me, kept.id)).toEqual({ status: 200, bytes });
  });

  it("says on its health that it plays streams", async () => {
    const { me } = await laptops();
    expect(await (await fetch(me.base + routes.health)).json()).toMatchObject({ streams: true, groups: true });
  });

  // The file stays on the sender: the receiver reads any part of it, sealed for it alone, and keeps none of it.
  it("streams a file that stays on the sender and is read from it, a range at a time, nothing kept", async () => {
    const { me, john } = await laptops();
    const bytes = randomBytes(3 * STREAM_PIECE + 1234);
    const thumb = `data:image/jpeg;base64,${randomBytes(9_000).toString("base64")}`;
    const sent = await stream(me, john, "trip.mp4", bytes, { thumb, ratio: 1.78, seconds: 42 });
    expect(sent.attachment).toMatchObject({ status: "ready", streamed: true, ratio: 1.78, seconds: 42 });
    expect(sent.attachment?.sha256).toBeUndefined();

    const arrived = await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    // Its words are only for older apps, which can't play it; its larger preview and shape come with it.
    expect(arrived.message.text).toBeUndefined();
    expect(arrived.message.attachment).toMatchObject({ name: "trip.mp4", size: bytes.length, status: "live", streamed: true, thumb, ratio: 1.78, seconds: 42 });

    // A video asks for a range across pieces, as a player seeking does.
    const part = await read(john, sent.id, `bytes=${STREAM_PIECE - 10}-${2 * STREAM_PIECE + 20}`);
    expect(part.status).toBe(206);
    expect(part.bytes).toEqual(bytes.subarray(STREAM_PIECE - 10, 2 * STREAM_PIECE + 21));
    expect(await read(john, sent.id)).toEqual({ status: 200, bytes });
    expect(existsSync(join(john.contacts.filesDir, sent.id))).toBe(false);
  });

  it("streams an empty file picked to stream, rather than copying it, so stopping the pick leaves nothing to save", async () => {
    const { me, john } = await laptops();
    const sent = await stream(me, john, "notes.txt", Buffer.alloc(0));
    expect(sent.attachment).toMatchObject({ status: "ready", streamed: true, size: 0 });
    await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    expect(await read(john, sent.id)).toEqual({ status: 200, bytes: Buffer.alloc(0) });
  });

  it("serves pieces only to a paired device in the chat, and only pieces the file has", async () => {
    const { me, john } = await laptops();
    const bytes = randomBytes(2 * STREAM_PIECE + 5);
    const sent = await stream(me, john, "clip.mp4", bytes);
    expect(await askPieces(john, me, sent.id, 1, 2, bytes.length)).toEqual({ status: 200, bytes: bytes.subarray(STREAM_PIECE) });
    expect((await askPieces(john, me, sent.id, 2, 3, bytes.length)).status).toBe(416);
    // Signed by no one it's paired with.
    const stranger = await laptop(fakeDiscovery.bus(), "Stranger");
    open.push(stranger);
    expect((await askPieces(stranger, me, sent.id, 0, 0, bytes.length)).status).toBe(401);
    // A copied file isn't streamed.
    const copied = await me.window.api("POST", routes.messages, { chatId: pairChatId(john.id), attachment: { name: "a.pdf", size: 3, mimeType: "application/pdf" } });
    expect((await askPieces(john, me, ((await copied.json()) as Message).id, 0, 0, 3)).status).toBe(404);
  });

  it("stops sharing and shares again: the receiver hears it, and reading it is refused meanwhile", async () => {
    const { me, john } = await laptops();
    const bytes = randomBytes(1000);
    const sent = await stream(me, john, "clip.mp4", bytes);
    await until(() => !!john.contacts.message(sent.id));
    expect((await me.window.api("POST", routes.streamShare(sent.id), { shared: false })).status).toBe(204);
    await until(() => !!john.contacts.message(sent.id)?.attachment?.stopped);
    expect((await read(john, sent.id)).status).toBe(410);
    expect((await askPieces(john, me, sent.id, 0, 0, bytes.length)).status).toBe(410);
    expect((await me.window.api("POST", routes.streamShare(sent.id), { shared: true })).status).toBe(204);
    await until(() => !john.contacts.message(sent.id)?.attachment?.stopped);
    expect(await read(john, sent.id)).toEqual({ status: 200, bytes });
  });

  // A stop or a share again can be missed (the receiver was closed, or reinstalled): finding each other again, the
  // receiver asks which streams are still shared, and both sides say the same once more.
  it("puts right a stop or a share again the receiver missed, once they find each other again", async () => {
    const { me, john } = await laptops();
    const bus = fakeDiscovery.bus();
    const kept = await stream(me, john, "kept.mp4", randomBytes(100));
    const ended = await stream(me, john, "ended.mp4", randomBytes(100));
    await until(() => !!john.contacts.message(kept.id) && !!john.contacts.message(ended.id));
    // While John is closed: his copy of one says stopped though it's shared, and the other was stopped here unheard.
    const wrong = john.contacts.message(kept.id)!;
    john.contacts.updateMessage({ ...wrong, attachment: { ...wrong.attachment!, stopped: true } });
    const mine = me.contacts.message(ended.id)!;
    me.contacts.updateMessage({ ...mine, attachment: { ...mine.attachment!, stopped: true } });
    await john.close();
    open.splice(open.indexOf(john), 1);
    const back = await laptop(bus, "John's MacBook", john.dataDir);
    open.push(back);
    expect(await probeHealth(me.base, me.id, back.contacts)).toBe(true);
    await until(() => !back.contacts.message(kept.id)?.attachment?.stopped && !!back.contacts.message(ended.id)?.attachment?.stopped);
  });

  // Stopping an album shares nothing new: the receiver hears it once, not once a photo, and each says when, for its strip.
  it("tells the receiver's laptop once when a batch of streams stops, with how many, and marks each with when", async () => {
    const bus = fakeDiscovery.bus();
    const heard: { message: Message; streams?: { off: number; on: number } }[] = [];
    const me = await laptop(bus, "Sayyam's Mac");
    const john = await laptop(bus, "John's MacBook", undefined, "home", { onMessage: (e) => heard.push(e) });
    open.push(me, john);
    pairDirectly(me, john);
    expect(await probeHealth(john.base, john.id, me.contacts)).toBe(true);
    expect(await probeHealth(me.base, me.id, john.contacts)).toBe(true);
    const sent: Message[] = [];
    for (const name of ["a.mp4", "b.mp4", "c.mp4"]) sent.push(await stream(me, john, name, randomBytes(1000)));
    await until(() => sent.every((m) => !!john.contacts.message(m.id)));
    for (const m of sent) expect((await me.window.api("POST", routes.streamShare(m.id), { shared: false })).status).toBe(204);
    await until(() => heard.some((e) => e.streams), 5000);
    expect(heard.filter((e) => e.streams).map((e) => e.streams)).toEqual([{ off: 3, on: 0 }]);
    for (const m of sent) expect(john.contacts.message(m.id)?.attachment).toMatchObject({ stopped: true, streamChangedAt: expect.any(Number) });
  });

  // Save copy: read whole from the sender and kept, so it stays when they go; the sender's bubble stops saying it streams.
  it("saves a copy, which the sender hears of", async () => {
    const { me, john } = await laptops();
    const bytes = randomBytes(STREAM_PIECE * 2 + 99);
    const sent = await stream(me, john, "clip.mp4", bytes);
    await until(() => !!john.contacts.message(sent.id));
    expect((await john.window.api("POST", routes.streamKeep(sent.id))).status).toBe(204);
    expect(john.contacts.message(sent.id)?.attachment).toMatchObject({ status: "ready", streamed: true });
    await until(() => !!me.contacts.message(sent.id)?.attachment?.kept);
    // Kept here now: read from this laptop, even once its sender stops sharing it.
    await me.window.api("POST", routes.streamShare(sent.id), { shared: false });
    expect(await read(john, sent.id)).toEqual({ status: 200, bytes });
  });

  // A save cut short (its sender went away, the laptop closed) carries on from where it got to, as on the phones: a big
  // file isn't read from the start again each try. Only whole pieces are trusted; a piece cut part-way is read again.
  it("carries on a save cut short from the whole pieces it had", async () => {
    const { me, john } = await laptops();
    const bytes = randomBytes(STREAM_PIECE * 2 + 99);
    const sent = await stream(me, john, "clip.mp4", bytes);
    await until(() => !!john.contacts.message(sent.id));
    // As a try cut off in its second piece leaves it.
    await writeFile(join(john.contacts.filesDir, `${sent.id}.part`), Buffer.concat([bytes.subarray(0, STREAM_PIECE), randomBytes(500)]));
    expect((await john.window.api("POST", routes.streamKeep(sent.id))).status).toBe(204);
    expect(john.contacts.message(sent.id)?.attachment?.status).toBe("ready");
    expect((await read(john, sent.id)).bytes.equals(bytes)).toBe(true);
    // Its progress starts past the piece it had: that piece wasn't asked of its sender again.
    const first = john.window.events.find((e) => e.type === "attachment:progress" && e.messageId === sent.id);
    expect(first && "bytesReceived" in first && first.bytesReceived).toBeGreaterThan(STREAM_PIECE);
  });

  // Stopped by its sender, it won't be shared again to finish: what was saved of it so far doesn't stay on this laptop.
  it("drops a save cut short once its sender stops sharing it", async () => {
    const { me, john } = await laptops();
    const bytes = randomBytes(STREAM_PIECE * 2 + 99);
    const sent = await stream(me, john, "clip.mp4", bytes);
    await until(() => !!john.contacts.message(sent.id));
    const part = join(john.contacts.filesDir, `${sent.id}.part`);
    await writeFile(part, bytes.subarray(0, STREAM_PIECE));
    expect((await me.window.api("POST", routes.streamShare(sent.id), { shared: false })).status).toBe(204);
    await until(() => !!john.contacts.message(sent.id)?.attachment?.stopped && !existsSync(part));
    expect((await john.window.api("POST", routes.streamKeep(sent.id))).status).toBe(410);
  });

  it("says when its sender isn't here, instead of waiting", async () => {
    const { me, john } = await laptops();
    const sent = await stream(me, john, "clip.mp4", randomBytes(500));
    await until(() => !!john.contacts.message(sent.id));
    await me.close();
    open.splice(open.indexOf(me), 1);
    expect((await read(john, sent.id)).status).toBe(503);
  });

  // A phone's stream carries a sharper preview (about 480 pixels) than a copied file's: it's kept, as is its words' absence.
  it("takes a phone's larger stream preview, and an empty streamed file as a stream", async () => {
    const { me, john } = await laptops();
    const send = (message: unknown) => {
      const body = JSON.stringify({ sealed: seal(sharedKey(me.contacts.identity(), john.contacts.identity().publicKey), JSON.stringify({ type: "message", message }), `landrop-event:${me.id}`) });
      return fetch(john.base + routes.peerEvents, {
        method: "POST",
        headers: { ...signedHeaders(me.contacts.identity(), "POST", routes.peerEvents, body), "content-type": "application/landrop-peer+json", "x-landrop-to": john.id },
        body,
      });
    };
    const thumb = `data:image/jpeg;base64,${"A".repeat(100_000)}`;
    const base = { chatId: pairChatId(me.id), createdAt: Date.now(), text: "📎 big.jpg · streamed · update AirVite to open" };
    const id = "5d2e8f1a-6b3c-4d7e-9f0a-1b2c3d4e5f6a";
    expect((await send({ ...base, id, attachment: { name: "big.jpg", size: 5_000_000_000, mimeType: "image/jpeg", live: true, thumb, ratio: 0.75 } })).status).toBe(204);
    await until(() => !!john.contacts.message(id));
    expect(john.contacts.message(id)).toMatchObject({ attachment: { status: "live", streamed: true, thumb, ratio: 0.75, size: 5_000_000_000 } });
    expect(john.contacts.message(id)?.text).toBeUndefined();
    // Empty, and sent to stream with the rest: a stream too, so its sender stopping the pick stops all of it.
    const empty = "6d2e8f1a-6b3c-4d7e-9f0a-1b2c3d4e5f6a";
    expect((await send({ ...base, id: empty, attachment: { name: "e.jpg", size: 0, mimeType: "image/jpeg", live: true } })).status).toBe(204);
    await until(() => !!john.contacts.message(empty));
    expect(john.contacts.message(empty)?.attachment).toMatchObject({ status: "live", streamed: true, size: 0 });
  });

  // In a group made on phones, each member reads it from the sender; a member that doesn't play streams makes it a copy.
  it("streams in a group made on phones to every member, only while all of them play streams", async () => {
    const { me, john } = await laptops();
    const bus = fakeDiscovery.bus();
    const ann = await laptop(bus, "Ann's Pixel");
    open.push(ann);
    pairDirectly(me, ann);
    pairDirectly(john, ann);
    await probeHealth(ann.base, ann.id, me.contacts);
    const id = `grp:${randomBytes(16).toString("hex")}`;
    const group = { type: "group", group: { id, name: "Weekend", members: [ann.id, me.id, john.id], createdBy: ann.id, createdAt: 1, updatedAt: 1 }, added: [me.id, john.id] };
    for (const to of [me, john]) {
      const body = JSON.stringify({ sealed: seal(sharedKey(ann.contacts.identity(), to.contacts.identity().publicKey), JSON.stringify(group), `landrop-event:${ann.id}`) });
      const res = await fetch(to.base + routes.peerEvents, {
        method: "POST",
        headers: { ...signedHeaders(ann.contacts.identity(), "POST", routes.peerEvents, body), "content-type": "application/landrop-peer+json", "x-landrop-to": to.id },
        body,
      });
      expect(res.status).toBe(204);
    }
    const chatId = phoneGroupChatId(id);
    await until(() => !!me.contacts.phoneGroup(id));
    const bytes = randomBytes(STREAM_PIECE + 3);
    const post = (live: boolean) => me.window.api("POST", routes.messages, { chatId, attachment: { name: "g.mp4", size: bytes.length, mimeType: "video/mp4", live } });
    const sent = (await (await post(true)).json()) as Message;
    expect(sent.attachment?.streamed).toBe(true);
    const put = await fetch(me.base + routes.attachmentData(sent.id), { method: "PUT", headers: { authorization: `Bearer ${me.window.token}`, "content-type": "application/octet-stream" }, body: new Uint8Array(bytes) });
    expect(put.status).toBe(200);
    await me.window.api("POST", routes.attachmentChecksum(sent.id), { sha256: createHash("sha256").update(bytes).digest("hex") });
    await until(() => john.contacts.message(sent.id)?.attachment?.status === "live");
    expect(await read(john, sent.id)).toEqual({ status: 200, bytes });
    expect((await askPieces(ann, me, sent.id, 0, 1, bytes.length)).status).toBe(200);
    // Ann's app goes back to one that can't play streams: files in the group are copied from then on.
    me.contacts.setPlaysStreams(ann.id, false);
    expect(((await (await post(true)).json()) as Message).attachment?.streamed).toBeUndefined();
  });

  // Back-compat: only devices that said they play streams get them; anything else is copied, if it isn't too big for that.
  it("copies instead to a device that doesn't play streams, and refuses what's too big to copy", async () => {
    const { me, john } = await laptops();
    me.contacts.setPlaysStreams(john.id, false);
    const small = await me.window.api("POST", routes.messages, { chatId: pairChatId(john.id), attachment: { name: "a.mp4", size: 10, mimeType: "video/mp4", live: true } });
    expect(((await small.json()) as Message).attachment?.streamed).toBeUndefined();
    const big = await me.window.api("POST", routes.messages, { chatId: pairChatId(john.id), attachment: { name: "b.mp4", size: 600 * 1024 * 1024, mimeType: "video/mp4", live: true } });
    expect(big.status).toBe(400);
  });

  // In the app, a file streamed to a paired device is read from where it is on this computer: nothing is uploaded or
  // copied first, so the others see it as soon as it's sent, however big it is (issue: "picked Stream but it copied").
  describe("from where it is on this computer", () => {
    const fileOnDisk = async (bytes: Buffer) => {
      const path = join(await mkdtemp(join(tmpdir(), "landrop-picked-")), "trip.mp4");
      await writeFile(path, bytes);
      return path;
    };
    const streamFrom = async (from: Laptop, to: Laptop, path: string, size: number) => {
      const res = await from.window.api("POST", routes.messages, {
        chatId: pairChatId(to.id),
        attachment: { name: "trip.mp4", size, mimeType: "video/mp4", live: true, path },
      });
      expect(res.status).toBe(201);
      return (await res.json()) as Message;
    };

    it("is read from there, nothing uploaded, and the other hears of it at once", async () => {
      const { me, john } = await laptops();
      const bytes = randomBytes(3 * STREAM_PIECE + 77);
      const sent = await streamFrom(me, john, await fileOnDisk(bytes), bytes.length);
      expect(sent.attachment).toMatchObject({ status: "ready", streamed: true });
      await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
      expect(await askPieces(john, me, sent.id, 1, 3, bytes.length)).toEqual({ status: 200, bytes: bytes.subarray(STREAM_PIECE) });
      expect(await read(john, sent.id)).toEqual({ status: 200, bytes });
      // Its sender's own window plays it from there too; no copy of it is made.
      expect(await read(me, sent.id)).toEqual({ status: 200, bytes });
      expect(existsSync(join(me.contacts.filesDir, sent.id))).toBe(false);
    });

    // Never read as it is now: a file moved or changed since might not be the one sent.
    it("stops being shared once moved or changed, and is shared again only when back as it was", async () => {
      const { me, john } = await laptops();
      const bytes = randomBytes(2 * STREAM_PIECE);
      const path = await fileOnDisk(bytes);
      const sent = await streamFrom(me, john, path, bytes.length);
      await until(() => !!john.contacts.message(sent.id));

      await rename(path, `${path}.moved`);
      expect((await askPieces(john, me, sent.id, 0, 0, bytes.length)).status).toBe(410);
      await until(() => !!john.contacts.message(sent.id)?.attachment?.stopped);
      expect((await me.window.api("POST", routes.streamShare(sent.id), { shared: true })).status).toBe(410);

      await rename(`${path}.moved`, path);
      expect((await me.window.api("POST", routes.streamShare(sent.id), { shared: true })).status).toBe(204);
      await until(() => !john.contacts.message(sent.id)?.attachment?.stopped);
      expect(await read(john, sent.id)).toEqual({ status: 200, bytes });

      // Changed in place, the same size: no longer the file sent.
      await writeFile(path, randomBytes(bytes.length));
      expect((await read(john, sent.id)).status).not.toBe(200);
      await until(() => !!john.contacts.message(sent.id)?.attachment?.stopped);
    });
    // An album of hundreds once reached the phone a file at a time, its count and stops climbing for a minute.
    // A pick that takes longer than a minute to send once showed as several albums: it carries one id to the other side.
    it("sends a whole pick, and a stop for all of it, as one batch each, as one album", async () => {
      const { me, john } = await laptops();
      const paths = await Promise.all(Array.from({ length: 120 }, () => fileOnDisk(randomBytes(64))));
      const posts = vi.spyOn(globalThis, "fetch");
      const peerPosts = () => posts.mock.calls.filter(([url]) => String(url).endsWith(routes.peerEvents)).length;
      const albumId = randomUUID();
      const res = await me.window.api("POST", routes.messagesMany, {
        chatId: pairChatId(john.id),
        albumId,
        attachments: paths.map((path) => ({ name: "trip.mp4", size: 64, mimeType: "video/mp4", live: true, path })),
      });
      expect(res.status).toBe(201);
      const { messages } = (await res.json()) as { messages: Message[] };
      expect(messages).toHaveLength(120);
      await until(() => john.contacts.messages(pairChatId(me.id)).length === 120);
      expect(peerPosts()).toBe(1);
      expect(john.contacts.messages(pairChatId(me.id)).every((m) => m.albumId === albumId)).toBe(true);

      expect((await me.window.api("POST", routes.streamShareMany, { ids: messages.map((m) => m.id), shared: false })).status).toBe(204);
      await until(() => john.contacts.messages(pairChatId(me.id)).every((m) => m.attachment?.stopped));
      expect(peerPosts()).toBe(2);
      posts.mockRestore();
    });

    // A pick once failed partway and left 492 of its 1,000 sent: half an album the sender never meant to send that way.
    it("sends none of a pick when any of it can't be sent", async () => {
      const { me, john } = await laptops();
      const path = await fileOnDisk(randomBytes(64));
      const attachments: Record<string, unknown>[] = Array.from({ length: 1000 }, () => ({ name: "trip.mp4", size: 64, mimeType: "video/mp4", live: true, path }));
      attachments[500] = { name: "trip", size: 64, mimeType: "application/octet-stream", live: false, folder: { files: [{ path: "a.txt", size: 64 }] } };
      const res = await me.window.api("POST", routes.messagesMany, { chatId: pairChatId(john.id), attachments });
      expect(res.status).toBe(400);
      expect(me.contacts.messages(pairChatId(john.id))).toHaveLength(0);
      await new Promise((r) => setTimeout(r, 200));
      expect(john.contacts.messages(pairChatId(me.id))).toHaveLength(0);
    });

    it("is uploaded as before when no such file is there, and the place is never kept outside paired chats", async () => {
      const { me, john } = await laptops();
      const bytes = randomBytes(1000);
      const path = await fileOnDisk(bytes);
      expect((await streamFrom(me, john, path, bytes.length + 1)).attachment?.status).toBe("uploading");
      expect((await streamFrom(me, john, "trip.mp4", bytes.length)).attachment?.status).toBe("uploading");
      expect((await me.window.api("PUT", routes.pairedSettings, { lounge: true })).status).toBe(200);
      const lounge = await me.window.api("POST", routes.messages, { chatId: GROUP_CHAT_ID, attachment: { name: "trip.mp4", size: 1000, mimeType: "video/mp4", path } });
      expect(lounge.status).toBe(201);
      expect(JSON.stringify(await lounge.json())).not.toContain(path);
    });
  });
});
