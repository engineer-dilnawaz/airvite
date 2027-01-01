import { BROADCAST_ANSWER, BROADCAST_ASK, pairChatId, routes, type PeersReport } from "@landrop/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { readPacket } from "../src/broadcast.js";
import { fakeDiscovery } from "../src/discovery.js";
import { fakeBroadcast, laptop, type Laptop } from "./peers.js";

const open: Laptop[] = [];
afterEach(async () => {
  for (const l of open.splice(0)) await l.close();
});

const until = async (check: () => boolean, ms = 6000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  expect(check()).toBe(true);
};
const texts = (l: Laptop, other: Laptop) => l.contacts.messages(pairChatId(other.id)).map((m) => m.text);
/** Paired before, at addresses that no longer answer, as after the router handed out new ones. */
const pairedLongAgo = (a: Laptop, b: Laptop) => {
  a.contacts.add({ id: b.id, name: b.name, publicKey: b.contacts.identity().publicKey, url: "http://127.0.0.1:9" });
  b.contacts.add({ id: a.id, name: a.name, publicKey: a.contacts.identity().publicKey, url: "http://127.0.0.1:9" });
};

describe("asking the Wi-Fi who runs LANDrop", () => {
  // Some Wi-Fi drops Bonjour, and addresses change: two paired laptops there would never meet again. One broadcast
  // asks who's there; each LANDrop answers with only its port, and the asker checks who that is.
  it("finds a paired laptop Bonjour can't hear, at an address it never knew", async () => {
    const wifi = fakeBroadcast();
    // Each on a Bonjour of its own: they can't hear each other.
    const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac", undefined, "home", { broadcast: wifi.broadcaster });
    const john = await laptop(fakeDiscovery.bus(), "John's MacBook", undefined, "home", { broadcast: wifi.broadcaster });
    open.push(me, john);
    pairedLongAgo(me, john);
    expect((await me.window.api("POST", routes.messages, { chatId: pairChatId(john.id), text: "found you" })).status).toBe(201);
    await until(() => texts(john, me).includes("found you"));
  });

  // A Huawei phone on Android 12 heard every AirVite by broadcast but listed none, as only Bonjour listed devices not
  // paired yet: where Bonjour hears no one, Devices stayed empty but for the one that paired from the other side.
  it("lists an AirVite not paired with, that Bonjour can't hear, from its answer, and never itself", async () => {
    const wifi = fakeBroadcast();
    const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac", undefined, "home", { broadcast: wifi.broadcaster });
    const john = await laptop(fakeDiscovery.bus(), "John's MacBook", undefined, "home", { broadcast: wifi.broadcaster });
    open.push(me, john);
    const here = async (l: Laptop) => ((await (await l.window.api("GET", routes.peers)).json()) as PeersReport).peers.filter((p) => p.state === "here");
    // John started second: his ask on starting reaches this one, already there.
    let his: Awaited<ReturnType<typeof here>> = [];
    for (let i = 0; i < 100 && !his.some((p) => p.id === me.id); i++) {
      his = await here(john);
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(his.find((p) => p.id === me.id)?.name).toBe("Sayyam's Mac");
    expect(his.some((p) => p.id === john.id)).toBe(false);
  });

  // An answer is only an address: what's there must still prove it's the paired device, or it's ignored.
  it("tells nothing about who it is, and reads only LANDrop's own packets", () => {
    expect(readPacket(BROADCAST_ASK)).toBe("ask");
    expect(readPacket(`${BROADCAST_ANSWER}4545`)).toBe(4545);
    expect(readPacket(`${BROADCAST_ANSWER}99999`)).toBeUndefined();
    expect(readPacket(`${BROADCAST_ANSWER}x`)).toBeUndefined();
    expect(readPacket("hello")).toBeUndefined();
  });
});
