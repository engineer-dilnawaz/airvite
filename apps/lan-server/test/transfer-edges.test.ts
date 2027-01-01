import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";
import { GROUP_CHAT_ID, pairChatId, routes, type Message } from "@landrop/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { fakeDiscovery } from "../src/discovery.js";
import { signedHeaders, STREAM_PIECE } from "../src/pair-crypto.js";
import { probeHealth } from "../src/peers.js";
import { laptop, pairDirectly, type Laptop } from "./peers.js";

// What goes wrong mid-way when files move: the one reading goes away, or the one sending does. Either way the file
// being read is let go (an open file per seek, kept for ever, is how a laptop runs out of them), and a reply cut off
// at its source fails rather than ending short as if it were the whole file.

const open: Laptop[] = [];
afterEach(async () => {
  for (const l of open.splice(0)) await l.close().catch(() => {});
});
const until = async (check: () => boolean | Promise<boolean>, ms = 4000) => {
  const end = Date.now() + ms;
  while (!(await check()) && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  expect(await check()).toBe(true);
};
/** Whether this process has a file open whose path names `id` (every stored file is named by its message). */
const isOpen = (id: string) => execFileSync("lsof", ["-p", String(process.pid), "-Fn"], { encoding: "utf8" }).includes(id);

async function pairedLaptops() {
  const bus = fakeDiscovery.bus();
  const me = await laptop(bus, "Sayyam's Mac");
  const john = await laptop(bus, "John's MacBook");
  open.push(me, john);
  pairDirectly(me, john);
  expect(await probeHealth(john.base, john.id, me.contacts)).toBe(true);
  expect(await probeHealth(me.base, me.id, john.contacts)).toBe(true);
  return { bus, me, john };
}
/** A file sent from `from`, as the web app does: say what it is, upload it, then its checksum. */
async function send(from: Laptop, chatId: string, bytes: Buffer, attachment: object) {
  const res = await from.window.api("POST", routes.messages, { chatId, attachment: { size: bytes.length, ...attachment } });
  expect(res.status).toBe(201);
  const message = (await res.json()) as Message;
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
/** Reads the start of `res` and goes away, as a player does when it seeks or its window closes. */
async function readABitAndLeave(res: Response, controller: AbortController) {
  const reader = res.body!.getReader();
  await reader.read();
  controller.abort();
  await reader.cancel().catch(() => {});
}
/** From now on, `l` sends at most `bytes` of an answer to a path containing `part`, then drops the connection. */
function cutOffAfter(l: Laptop, part: string, bytes: number) {
  l.app.server.prependListener("request", (req, res: ServerResponse) => {
    if (!req.url?.includes(part)) return;
    let sent = 0;
    const write = res.write.bind(res) as (...args: unknown[]) => boolean;
    res.write = ((chunk: Buffer, ...rest: unknown[]) => {
      sent += chunk.length;
      if (sent > bytes) {
        res.socket?.destroy();
        return false;
      }
      return write(chunk, ...rest);
    }) as typeof res.write;
  });
}

describe("transfers cut short", () => {
  it("lets go of a streamed file when the device reading pieces of it goes away mid-way", async () => {
    const { me, john } = await pairedLaptops();
    const bytes = randomBytes(300 * STREAM_PIECE);
    const sent = await send(me, pairChatId(john.id), bytes, { name: "trip.mp4", mimeType: "video/mp4", live: true });
    const path = routes.peerStream(sent.id, "0", String(299));
    const controller = new AbortController();
    const res = await fetch(me.base + path, { headers: signedHeaders(john.contacts.identity(), "GET", path, ""), signal: controller.signal });
    expect(res.status).toBe(200);
    await readABitAndLeave(res, controller);
    await until(() => !isOpen(sent.id));
  });

  it("lets go of a copied file when the device fetching it goes away mid-way", async () => {
    const { me, john } = await pairedLaptops();
    const bytes = randomBytes(20 * 1024 * 1024);
    const sent = await send(me, pairChatId(john.id), bytes, { name: "big.zip", mimeType: "application/zip" });
    const path = routes.peerFile(sent.id);
    const controller = new AbortController();
    const res = await fetch(me.base + path, { headers: signedHeaders(john.contacts.identity(), "GET", path, ""), signal: controller.signal });
    expect(res.status).toBe(200);
    await readABitAndLeave(res, controller);
    await until(() => !isOpen(sent.id));
  });

  it("lets go of a streamed file when the window playing it on the other laptop goes away", async () => {
    const { me, john } = await pairedLaptops();
    const bytes = randomBytes(300 * STREAM_PIECE);
    const sent = await send(me, pairChatId(john.id), bytes, { name: "trip.mp4", mimeType: "video/mp4", live: true });
    await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
    const controller = new AbortController();
    const res = await fetch(john.base + routes.attachmentPreview(sent.id), { headers: { authorization: `Bearer ${john.window.token}` }, signal: controller.signal });
    expect(res.status).toBe(200);
    await readABitAndLeave(res, controller);
    await until(() => !isOpen(sent.id));
  });

  describe("a Wi-Fi Lounge file read from the LANDrop holding it", () => {
    async function lounge() {
      const bus = fakeDiscovery.bus();
      const me = await laptop(bus, "Sayyam's Mac", undefined, "home", { lounge: true });
      const john = await laptop(bus, "John's MacBook", undefined, "home", { lounge: true });
      open.push(me, john);
      return { me, john };
    }
    const shareVideo = async (me: Laptop, john: Laptop, bytes: Buffer) => {
      const sent = await send(me, GROUP_CHAT_ID, bytes, { name: "beach.mp4", mimeType: "video/mp4" });
      await john.window.waitFor("message:created", (e) => e.message.id === sent.id);
      return sent;
    };
    const preview = (john: Laptop, id: string, signal?: AbortSignal, range?: string) =>
      fetch(john.base + routes.attachmentPreview(id), { headers: { authorization: `Bearer ${john.window.token}`, ...(range && { range }) }, signal });

    it("is let go of on the holder when the window showing it goes away", async () => {
      const { me, john } = await lounge();
      const bytes = randomBytes(20 * 1024 * 1024);
      const sent = await shareVideo(me, john, bytes);
      const controller = new AbortController();
      const res = await preview(john, sent.id, controller.signal);
      expect(res.status).toBe(200);
      await readABitAndLeave(res, controller);
      await until(() => !isOpen(sent.id));
    });

    it("fails, rather than ending short, when the holder is cut off mid-way", async () => {
      const { me, john } = await lounge();
      const bytes = randomBytes(4 * 1024 * 1024);
      const sent = await shareVideo(me, john, bytes);
      cutOffAfter(me, routes.loungeFile(sent.id), 1024 * 1024);
      const res = await preview(john, sent.id);
      expect(res.status).toBe(200);
      const read = res.arrayBuffer();
      await expect(read).rejects.toThrow();
    });

    it("stops reading the holder once the piece asked for is all here", async () => {
      const { me, john } = await lounge();
      const bytes = randomBytes(20 * 1024 * 1024);
      const sent = await shareVideo(me, john, bytes);
      const res = await preview(john, sent.id, undefined, "bytes=1000-1999");
      expect(res.status).toBe(206);
      expect(Buffer.from(await res.arrayBuffer()).equals(bytes.subarray(1000, 2000))).toBe(true);
      // The holder was asked from byte 1000 to the end; once the 1000 asked for came, the rest is no longer read.
      await until(() => !isOpen(sent.id));
    });
  });
});
