import { pairChatId, routes } from "@landrop/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { fakeDiscovery } from "../src/discovery.js";
import { randomBytes } from "node:crypto";
import { timeTold, toldTime } from "../src/pair-crypto.js";
import { laptop, pairDirectly, type Laptop } from "./peers.js";

const open: Laptop[] = [];
afterEach(async () => {
  for (const l of open.splice(0)) await l.close();
});

const until = async (check: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  expect(check()).toBe(true);
};
const texts = (l: Laptop, other: Laptop) => l.contacts.messages(pairChatId(other.id)).map((m) => m.text);

describe("a clock set wrong", () => {
  // Signed requests are refused when signed more than 2 minutes from the receiver's time, so a replay can't be told
  // apart from a late one. A laptop whose clock is 10 minutes off would be locked out of every chat without a word.
  it("doesn't stop two paired laptops chatting, either way", async () => {
    const bus = fakeDiscovery.bus();
    const me = await laptop(bus, "Sayyam's Mac", undefined, "home", { clock: () => Date.now() - 10 * 60_000 });
    const john = await laptop(bus, "John's MacBook");
    open.push(me, john);
    pairDirectly(me, john);
    expect((await me.window.api("POST", routes.messages, { chatId: pairChatId(john.id), text: "from the slow clock" })).status).toBe(201);
    await until(() => texts(john, me).includes("from the slow clock"));
    expect((await john.window.api("POST", routes.messages, { chatId: pairChatId(me.id), text: "to the slow clock" })).status).toBe(201);
    await until(() => texts(me, john).includes("to the slow clock"));
  });

  // Only the paired device can tell the time: anyone else on the Wi-Fi planting one would lock the chat out instead.
  it("only believes a time the paired device told for that request", () => {
    const key = randomBytes(32);
    const told = toldTime(key, 1_700_000_000_000, "nonce-1");
    expect(timeTold(key, told, "nonce-1")).toBe(1_700_000_000_000);
    expect(timeTold(key, told, "nonce-2")).toBeUndefined();
    expect(timeTold(randomBytes(32), told, "nonce-1")).toBeUndefined();
    expect(timeTold(key, told.replace("1700", "1800"), "nonce-1")).toBeUndefined();
  });
});
