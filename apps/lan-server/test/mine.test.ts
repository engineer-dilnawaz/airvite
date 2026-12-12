import { createHash } from "node:crypto";
import { MINE_CHAT_ID, routes, type Message } from "@landrop/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { fakeDiscovery } from "../src/discovery.js";
import { laptop, pairDirectly, type Laptop } from "./peers.js";

const open: Laptop[] = [];
afterEach(async () => {
  for (const l of open.splice(0)) await l.close().catch(() => {});
});

describe("the chat with yourself", () => {
  // Notes to yourself are private to this computer: a paired device that's right there is told nothing, and
  // nothing waits to be sent to it later either.
  it("keeps notes, files and deletes on this computer alone", async () => {
    const bus = fakeDiscovery.bus();
    const [me, john] = await Promise.all(["My Mac", "John's MacBook"].map((n) => laptop(bus, n)));
    open.push(me, john);
    pairDirectly(me, john);

    const note = (await (await me.window.api("POST", routes.messages, { chatId: MINE_CHAT_ID, text: "buy milk" })).json()) as Message;
    expect(note).toMatchObject({ chatId: MINE_CHAT_ID, text: "buy milk" });

    const bytes = Buffer.from("boarding pass");
    const file = (await (await me.window.api("POST", routes.messages, { chatId: MINE_CHAT_ID, attachment: { name: "pass.pdf", size: bytes.length, mimeType: "application/pdf" } })).json()) as Message;
    await fetch(me.base + routes.attachmentData(file.id), { method: "PUT", headers: { authorization: `Bearer ${me.window.token}`, "content-type": "application/octet-stream" }, body: new Uint8Array(bytes) });
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    expect((await me.window.api("POST", routes.attachmentChecksum(file.id), { sha256 })).status).toBe(200);
    expect(me.contacts.message(file.id)?.attachment?.status).toBe("ready");
    expect((await me.window.api("DELETE", routes.message(note.id))).status).toBe(204);

    expect(me.contacts.withNews()).toEqual([]);
    await new Promise((r) => setTimeout(r, 200));
    expect(john.contacts.message(note.id)).toBeUndefined();
    expect(john.contacts.message(file.id)).toBeUndefined();
  });
});
