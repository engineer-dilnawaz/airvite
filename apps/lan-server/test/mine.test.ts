import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { MINE_CHAT_ID, pairChatId, routes } from "@landrop/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { fakeDiscovery } from "../src/discovery.js";
import { seal, sharedKey, signedHeaders } from "../src/pair-crypto.js";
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
const mark = async (l: Laptop, other: Laptop, on = true) => expect((await l.window.api("POST", routes.pairedMine(other.id), { on })).status).toBe(204);
const mine = (l: Laptop) => l.contacts.messages(MINE_CHAT_ID).map((m) => m.text);

/** Two laptops of mine, and a friend's laptop I paired with too. */
async function setUp() {
  const bus = fakeDiscovery.bus();
  const [home, work, friend] = await Promise.all(["My Mac", "My work PC", "John's MacBook"].map((n) => laptop(bus, n)));
  open.push(home, work, friend);
  pairDirectly(home, work);
  pairDirectly(home, friend);
  return { home, work, friend };
}

describe("My devices", () => {
  // A note to self reaches only the devices both sides call their own: a friend's laptop I paired with never sees it.
  it("reaches each device marked as mine on both sides, and no one else", async () => {
    const { home, work, friend } = await setUp();
    await mark(home, work);
    await mark(work, home);
    // The friend says I'm theirs; I never said so of them.
    await mark(friend, home);
    await until(() => !!home.contacts.byId(work.id)?.marksMe && !!home.contacts.byId(friend.id)?.marksMe);

    const res = await home.window.api("POST", routes.messages, { chatId: MINE_CHAT_ID, text: "buy milk" });
    expect(res.status).toBe(201);
    const arrived = await work.window.waitFor("message:created", (e) => e.message.text === "buy milk");
    expect(arrived.message).toMatchObject({ chatId: MINE_CHAT_ID, senderId: home.id, senderName: "My Mac" });
    // Sent from the other side too, it comes back here.
    await work.window.api("POST", routes.messages, { chatId: MINE_CHAT_ID, text: "and eggs" });
    await until(() => mine(home).includes("and eggs"));

    expect(mine(friend)).toEqual([]);
    expect(friend.contacts.messages(pairChatId(home.id)).map((m) => m.text)).toEqual([]);
  });

  // Marking is each side's own say: a device that marks me can't write into my My devices until I mark it too.
  it("keeps out a message for My devices from a device not marked as mine", async () => {
    const { home, friend } = await setUp();
    const body = JSON.stringify({
      sealed: seal(
        sharedKey(friend.contacts.identity(), home.contacts.identity().publicKey),
        JSON.stringify({ type: "message", message: { id: randomUUID(), chatId: MINE_CHAT_ID, createdAt: Date.now(), text: "it's me, honest" } }),
        `landrop-event:${friend.id}`,
      ),
    });
    const res = await fetch(home.base + routes.peerEvents, {
      method: "POST",
      headers: { ...signedHeaders(friend.contacts.identity(), "POST", routes.peerEvents, body), "content-type": "application/landrop-peer+json", "x-landrop-to": home.id },
      body,
    });
    expect(res.ok).toBe(true);
    expect(mine(home)).toEqual([]);
    expect(home.contacts.messages(pairChatId(friend.id))).toEqual([]);
  });

  // A file is fetched from the device that sent it, which hands it only to the sender's own devices.
  it("brings a file sent to My devices to each of them", async () => {
    const { home, work, friend } = await setUp();
    await mark(home, work);
    await mark(work, home);
    await until(() => !!home.contacts.byId(work.id)?.marksMe);
    const bytes = Buffer.from("boarding pass");
    const res = await home.window.api("POST", routes.messages, { chatId: MINE_CHAT_ID, attachment: { name: "pass.pdf", size: bytes.length, mimeType: "application/pdf" } });
    const { id } = (await res.json()) as { id: string };
    await fetch(home.base + routes.attachmentData(id), { method: "PUT", headers: { authorization: `Bearer ${home.window.token}`, "content-type": "application/octet-stream" }, body: new Uint8Array(bytes) });
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    expect((await home.window.api("POST", routes.attachmentChecksum(id), { sha256 })).status).toBe(200);
    await until(() => work.contacts.message(id)?.attachment?.status === "ready");
    expect(await readFile(join(work.contacts.filesDir, id), "utf8")).toBe("boarding pass");
    // Paired with me but not one of mine: asked straight out, it isn't given the file.
    const path = routes.peerFile(id);
    const asked = await fetch(home.base + path, { headers: signedHeaders(friend.contacts.identity(), "GET", path, "") });
    expect(asked.status).toBe(404);
  });

  // Unmarking takes a device out at once: what's said next doesn't reach it.
  it("stops sending to a device once it's no longer marked", async () => {
    const { home, work } = await setUp();
    await mark(home, work);
    await mark(work, home);
    await until(() => !!home.contacts.byId(work.id)?.marksMe);
    await home.window.api("POST", routes.messages, { chatId: MINE_CHAT_ID, text: "first" });
    await until(() => mine(work).includes("first"));
    await mark(home, work, false);
    await home.window.api("POST", routes.messages, { chatId: MINE_CHAT_ID, text: "second" });
    await new Promise((r) => setTimeout(r, 300));
    expect(mine(work)).toEqual(["first"]);
  });
});
