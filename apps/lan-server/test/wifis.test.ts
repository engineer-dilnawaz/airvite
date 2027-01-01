import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GROUP_CHAT_ID, isAvailable, routes, type Message, type WifiNetwork } from "@landrop/protocol";
import { fakeDiscovery } from "../src/discovery.js";
import { startHost } from "../src/host.js";
import type { Network } from "../src/network.js";
import { connect } from "./peers.js";

// The laptop's own window can look back at what was said in the Lounge of Wi-Fis it was on before, like the
// phones can. What was said on another Wi-Fi is this computer's user's alone: a guest must never read it.
describe("other Wi-Fis' Lounge", () => {
  const office: Network = { gateway: "10.0.0.1", router: "a4:2b:b0:11:22:33" };
  const home: Network = { gateway: "192.168.0.1", router: "3c:78:95:1e:4d:9c" };
  const officeId = "a4-2b-b0-11-22-33";
  const homeId = "3c-78-95-1e-4d-9c";

  let dataDir: string;
  let port: number;
  let base: string;
  let network: Network;
  let host: Awaited<ReturnType<typeof startHost>>;

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "landrop-wifis-"));
    port = await new Promise<number>((resolve) => {
      const probe = createServer().listen(0, "127.0.0.1", () => {
        const { port } = probe.address() as { port: number };
        probe.close(() => resolve(port));
      });
    });
    base = `http://127.0.0.1:${port}`;
    network = office;
    host = await startHost({
      dataDir,
      port,
      checkMs: 10,
      readNetwork: async () => network,
      readWifiName: async () => (network === office ? "Office Wi-Fi" : "Home"),
      isHost: () => true,
      discovery: fakeDiscovery(fakeDiscovery.bus()),
    });
  });
  afterEach(async () => {
    await host.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  // This computer's own window, whose owner has turned the Wi-Fi Lounge on: it's off until then.
  const join_ = async (name: string) => {
    const window = await connect(base, name);
    const welcome = await window.waitFor("session:welcome");
    expect((await window.api("PUT", routes.pairedSettings, { lounge: true })).status).toBe(200);
    return { window, token: welcome.token, id: welcome.self.id };
  };
  const get = (token: string, path: string) => fetch(base + path, { headers: { authorization: `Bearer ${token}` } });
  const post = (token: string, body: unknown) =>
    fetch(base + routes.messages, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });

  /** Says things in the office's Lounge, then takes the computer home, where the office is a past Wi-Fi. */
  async function chatAtOfficeThenGoHome() {
    const laptop = await join_("Laptop");
    expect((await post(laptop.token, { chatId: GROUP_CHAT_ID, text: "Standup at ten" })).status).toBe(201);
    expect((await post(laptop.token, { chatId: GROUP_CHAT_ID, attachment: { name: "slides.pdf", size: 10, mimeType: "application/pdf" } })).status).toBe(201);
    laptop.window.close();

    network = home;
    for (let i = 0; i < 200 && host.networkId() !== homeId; i++) await new Promise((r) => setTimeout(r, 20));
    expect(host.networkId()).toBe(homeId);
    // The server reopens on the same port with home's history; join once it answers.
    for (let i = 0; i < 100; i++) {
      const health = (await fetch(base + routes.health).then((r) => r.json(), () => ({}))) as { network?: string };
      if (health.network === homeId) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    return laptop.id;
  }

  it("lists the Wi-Fi it's on and the ones before it by name, and shows their Lounge read only", async () => {
    const officeLaptop = await chatAtOfficeThenGoHome();
    const laptop = await join_("Laptop");

    const res = await get(laptop.token, routes.wifis);
    expect(res.status).toBe(200);
    const { current, past } = (await res.json()) as { current: WifiNetwork; past: WifiNetwork[] };
    expect(current).toMatchObject({ id: homeId });
    expect(past).toEqual([expect.objectContaining({ id: officeId, name: "Office Wi-Fi", address: "10.0.0.1" })]);

    const lounge = await get(laptop.token, routes.wifiLounge(officeId));
    expect(lounge.status).toBe(200);
    const { messages, mine } = (await lounge.json()) as { messages: Message[]; mine: string[] };
    expect(messages.map((m) => m.text ?? m.attachment?.name)).toEqual(["Standup at ten", "slides.pdf"]);
    // The laptop's own words there show as its own.
    expect(mine).toEqual([officeLaptop]);
    // Its files stayed on that Wi-Fi: shown, never offered for download from here.
    const file = messages[1]!.attachment!;
    expect(isAvailable(file)).toBe(false);
    expect(file.expiresAt! < Date.now()).toBe(true);
    laptop.window.close();
  });

  it("skips a Wi-Fi whose history can't be read, and reads nothing outside the Wi-Fis' folders", async () => {
    await chatAtOfficeThenGoHome();
    await mkdir(join(dataDir, "networks", "broken"), { recursive: true });
    await writeFile(join(dataDir, "networks", "broken", "landrop.db"), "not a database");
    const laptop = await join_("Laptop");
    const { past } = (await (await get(laptop.token, routes.wifis)).json()) as { past: WifiNetwork[] };
    expect(past.map((w) => w.id)).toEqual([officeId]);
    expect((await get(laptop.token, routes.wifiLounge("broken"))).status).toBe(404);
    expect((await get(laptop.token, routes.wifiLounge("..%2F..%2Fcontacts"))).status).toBe(404);
    // The Wi-Fi it's on is the live Lounge, not a past one.
    expect((await get(laptop.token, routes.wifiLounge(homeId))).status).toBe(404);
    laptop.window.close();
  });

  // Said away from a Wi-Fi, as on the phones: it waits with a clock in that Wi-Fi's history, and goes only once back.
  it("keeps words for a past Wi-Fi's Lounge waiting there, as this computer's own", async () => {
    const officeLaptop = await chatAtOfficeThenGoHome();
    const laptop = await join_("Laptop");
    const say = (token: string, body: unknown) =>
      fetch(base + routes.wifiLounge(officeId), { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    const res = await say(laptop.token, { chatId: GROUP_CHAT_ID, text: "Back tomorrow" });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ text: "Back tomorrow", waiting: true, senderId: officeLaptop });
    const { messages } = (await (await get(laptop.token, routes.wifiLounge(officeId))).json()) as { messages: Message[] };
    expect(messages.at(-1)).toMatchObject({ text: "Back tomorrow", waiting: true });
    // Files' bytes are fetched from here, so they go only while on that Wi-Fi.
    expect((await say(laptop.token, { chatId: GROUP_CHAT_ID, attachment: { name: "a.pdf", size: 1, mimeType: "application/pdf" } })).status).toBe(400);
    // Never this Wi-Fi's own Lounge by this way.
    expect((await fetch(base + routes.wifiLounge(homeId), { method: "POST", headers: { authorization: `Bearer ${laptop.token}`, "content-type": "application/json" }, body: JSON.stringify({ chatId: GROUP_CHAT_ID, text: "x" }) })).status).toBe(404);
    laptop.window.close();
  });

  it("keeps the Lounge's words waiting while the Wi-Fi is gone, and sends them once it's back", async () => {
    const laptop = await join_("Laptop");
    network = undefined as unknown as Network;
    await new Promise((r) => setTimeout(r, 60));
    const res = await post(laptop.token, { chatId: GROUP_CHAT_ID, text: "Said offline" });
    expect(res.status).toBe(201);
    const said = (await res.json()) as Message;
    expect(said.waiting).toBe(true);
    // A file can't wait: its bytes are fetched from here.
    expect((await post(laptop.token, { chatId: GROUP_CHAT_ID, attachment: { name: "a.pdf", size: 1, mimeType: "application/pdf" } })).status).toBe(409);
    network = office;
    const sent = await laptop.window.waitFor("message:updated", (e) => e.message.id === said.id && !e.message.waiting);
    expect(sent.message.text).toBe("Said offline");
    laptop.window.close();
  });
});

