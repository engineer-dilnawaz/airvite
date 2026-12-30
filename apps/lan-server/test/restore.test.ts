import { routes, type RestoreConnectionResponse } from "@landrop/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { fakeDiscovery } from "../src/discovery.js";
import { fakeBroadcast, laptop, type Laptop } from "./peers.js";

const open: Laptop[] = [];
afterEach(async () => {
  for (const l of open.splice(0)) await l.close();
});

describe("Restore connection", () => {
  // The point of the button: messages stuck for a paired device this laptop lost track of go now, not at whatever
  // retry or announcement comes next. Here the laptop knows no address for John at all; Restore asks the Wi-Fi.
  it("finds a paired device again and sends what was waiting for it", async () => {
    const wifi = fakeBroadcast();
    const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac", undefined, "home", { broadcast: wifi.broadcaster });
    open.push(me);
    const john = await laptop(fakeDiscovery.bus(), "John's MacBook", undefined, "home", { broadcast: wifi.broadcaster });
    open.push(john);
    me.contacts.add({ id: john.id, name: john.name, publicKey: john.contacts.identity().publicKey });
    john.contacts.add({ id: me.id, name: me.name, publicKey: me.contacts.identity().publicKey });
    me.contacts.enqueue(john.id, { type: "read", chatId: `pair:${me.id}`, upTo: 0 });
    expect(me.contacts.waitingCount(john.id)).toBe(1);

    const res = await me.window.api("POST", routes.restoreConnection, {});
    const result = (await res.json()) as RestoreConnectionResponse;
    expect(result.back).toEqual([john.name]);
    expect(result.still).toEqual([]);
    expect(me.contacts.waitingCount(john.id)).toBe(0);
  }, 15_000);

});
