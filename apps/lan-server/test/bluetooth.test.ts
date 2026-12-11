import { routes, type BluetoothOnResponse, type PeersReport } from "@landrop/protocol";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { fakeRadio } from "../src/bluetooth.js";
import { fakeDiscovery } from "../src/discovery.js";
import { bluetoothHint, sharedKey } from "../src/pair-crypto.js";
import { connect, laptop, type Laptop } from "./peers.js";

const open: Laptop[] = [];
afterEach(async () => {
  for (const l of open.splice(0)) await l.close();
});

const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(check()).toBe(true);
};

/**
 * Two laptops on a Wi-Fi that hides them from each other: Bonjour on each is its own (as where it's blocked), and
 * neither knows where the other is. Only Bluetooth, in the same `air`, can bring them together.
 */
async function hidden() {
  const air = fakeRadio.air();
  const names = ["Sayyam's Mac", "John's MacBook"];
  const radios = names.map(() => fakeRadio(air));
  const [me, john] = await Promise.all(
    names.map((name, i) => laptop(fakeDiscovery.bus(), name, undefined, "office", { bluetooth: radios[i], ownUrls: (port) => [`http://127.0.0.1:${port}`] })),
  );
  open.push(me, john);
  return { me, john, myRadio: radios[0] };
}

/** Paired as if earlier, somewhere else: each knows the other's key but no address. */
function paired(a: Laptop, b: Laptop) {
  a.contacts.add({ id: b.id, name: b.name, publicKey: b.contacts.identity().publicKey });
  b.contacts.add({ id: a.id, name: a.name, publicKey: a.contacts.identity().publicKey });
}

async function restart(l: Laptop, radio: ReturnType<typeof fakeRadio>) {
  open.splice(open.indexOf(l), 1);
  await l.close();
  const again = await laptop(fakeDiscovery.bus(), l.name, l.dataDir, "office", { bluetooth: radio, ownUrls: (port) => [`http://127.0.0.1:${port}`] });
  open.push(again);
  return again;
}

const isHere = async (l: Laptop, id: string) => {
  const res = await l.window.api("GET", routes.peers);
  return ((await res.json()) as PeersReport).peers.find((p) => p.id === id)?.state === "here";
};

describe("Bluetooth", () => {
  it("brings paired laptops together where the Wi-Fi hides them, then stops looking", async () => {
    const { me, john, myRadio } = await hidden();
    paired(me, john);
    // Started again knowing John and nowhere to find him: he's away, so it looks for him over Bluetooth.
    const again = await restart(me, myRadio);
    for (let i = 0; i < 300 && !(await isHere(again, john.id)); i++) await new Promise((r) => setTimeout(r, 10));
    const report = (await (await again.window.api("GET", routes.peers)).json()) as PeersReport;
    const found = report.peers.find((p) => p.id === john.id);
    expect(found?.state).toBe("here");
    expect(found?.routes.map((r) => r.source)).toContain("bluetooth");
    expect(report.bluetooth).toBe("on");
    // No one away any more: no reason to keep scanning.
    await until(() => !myRadio.scanning());
  });

  it("answers a stranger's hello with nothing", async () => {
    const air = fakeRadio.air();
    const mine = fakeRadio(air);
    const eve = fakeRadio(air);
    const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac", undefined, "office", { bluetooth: mine, ownUrls: (port) => [`http://127.0.0.1:${port}`] });
    const john = await laptop(fakeDiscovery.bus(), "John's MacBook", undefined, "office");
    open.push(me, john);
    paired(me, john);
    // As many made-up hints as fit: none is anyone's.
    expect((await eve.exchange(mine.handle, () => Buffer.concat([Buffer.from([1]), randomBytes(8 * 20)]))).length).toBe(0);
  });

  it("won't answer a hint made for another challenge, so an overheard hello can't be played again", async () => {
    const air = fakeRadio.air();
    const mine = fakeRadio(air);
    const eve = fakeRadio(air);
    const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac", undefined, "office", { bluetooth: mine, ownUrls: (port) => [`http://127.0.0.1:${port}`] });
    const john = await laptop(fakeDiscovery.bus(), "John's MacBook", undefined, "office");
    open.push(me, john);
    paired(me, john);
    const key = sharedKey(john.contacts.identity(), me.contacts.identity().publicKey);
    // A hint John made for a challenge from before.
    const overheard = bluetoothHint(key, randomBytes(16));
    expect((await eve.exchange(mine.handle, () => Buffer.concat([Buffer.from([1]), overheard]))).length).toBe(0);
    // Made for the challenge given now, it's answered: the check above isn't just refusing everyone.
    expect((await eve.exchange(mine.handle, (c) => Buffer.concat([Buffer.from([1]), bluetoothHint(key, c)]))).length).toBeGreaterThan(0);
    // Once John is unpaired, not even that.
    me.contacts.unpair(john.id);
    expect((await eve.exchange(mine.handle, (c) => Buffer.concat([Buffer.from([1]), bluetoothHint(key, c)]))).length).toBe(0);
  });

  it("tells its own window whether it can look, as that changes, so Devices can ask for what's missing", async () => {
    const radio = fakeRadio(fakeRadio.air());
    radio.set("off");
    const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac", undefined, "office", { bluetooth: radio });
    open.push(me);
    const tab = await connect(me.base, "Another tab");
    expect((await tab.waitFor("session:welcome")).bluetooth).toBe("off");
    tab.close();
    radio.set("denied");
    expect((await me.window.waitFor("bluetooth", (e) => e.state === "denied")).state).toBe("denied");
    // Turning it on: a Mac can't from an app, so it names the settings page; elsewhere it's turned on here.
    radio.set("off");
    const res = (await (await me.window.api("POST", routes.bluetoothOn)).json()) as BluetoothOnResponse;
    if (process.platform === "darwin") {
      expect(res.openSettings).toMatch(/^x-apple\.systempreferences:/);
      expect(radio.state()).toBe("off");
    } else {
      expect(res.openSettings).toBeUndefined();
      expect(radio.state()).toBe("on");
    }
  });
});
