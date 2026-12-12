import { pairChatId, PROTOCOL_VERSION, routes } from "@landrop/protocol";
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { fakeDiscovery } from "../src/discovery.js";
import { probeHealth } from "../src/peers.js";
import { laptop, type Laptop } from "./peers.js";

const open: Laptop[] = [];
const servers: Server[] = [];
afterEach(async () => {
  for (const l of open.splice(0)) await l.close();
  for (const s of servers.splice(0)) await new Promise((r) => s.close(r));
});

const until = async (check: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  expect(check()).toBe(true);
};

/**
 * Someone else on the Wi-Fi claiming to be `id`: its health says so, and it takes any news with "OK". It can't
 * read the news (sealed) or sign for it, but if believed it would swallow it.
 */
async function impostor(id: string, proof?: string) {
  const got: string[] = [];
  const server = createServer((req, res) => {
    got.push(`${req.method} ${req.url}`);
    if (req.url?.startsWith(routes.health)) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, protocolVersion: PROTOCOL_VERSION, id, ...(proof && { proof }) }));
    req.resume();
    req.on("end", () => res.writeHead(204).end());
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, got };
}

describe("proving who answers", () => {
  it("believes a paired laptop only once it signs, and never an impostor after", async () => {
    const [me, john] = await Promise.all(["Sayyam's Mac", "John's MacBook"].map((n) => laptop(fakeDiscovery.bus(), n)));
    open.push(me, john);
    me.contacts.add({ id: john.id, name: john.name, publicKey: john.contacts.identity().publicKey });
    const fake = await impostor(john.id);
    // Before John has ever proved himself he may be on an older LANDrop: his word is taken.
    expect(await probeHealth(fake.url, john.id, me.contacts)).toBe(true);
    // The real John signs the challenge, and from then on he's expected to.
    expect(await probeHealth(john.base, john.id, me.contacts)).toBe(true);
    expect(me.contacts.byId(john.id)?.proves).toBe(true);
    expect(await probeHealth(fake.url, john.id, me.contacts)).toBe("didn't prove who it is");
    // Nor can it pass off a real signature of John's, made for an earlier challenge.
    const old = (await (await fetch(`${john.base}${routes.health}?challenge=${"a".repeat(22)}`)).json()) as { proof: string };
    const replaying = await impostor(john.id, old.proof);
    expect(await probeHealth(replaying.url, john.id, me.contacts)).toBe("didn't prove who it is");
  });

  // The impostor at the address Bonjour gave says "OK" to everything: without John's receipt, the message isn't
  // counted as sent, and reaches John once he's found.
  it("keeps a message waiting when whoever answered can't sign for it", async () => {
    const [me, john] = await Promise.all(["Sayyam's Mac", "John's MacBook"].map((n) => laptop(fakeDiscovery.bus(), n)));
    open.push(me, john);
    me.contacts.add({ id: john.id, name: john.name, publicKey: john.contacts.identity().publicKey });
    john.contacts.add({ id: me.id, name: me.name, publicKey: me.contacts.identity().publicKey });
    me.contacts.markProves(john.id);
    const fake = await impostor(john.id);
    me.discovery.seen({ id: john.id, name: john.name, url: fake.url, v: PROTOCOL_VERSION });
    const res = await me.window.api("POST", routes.messages, { chatId: pairChatId(john.id), text: "for John only" });
    expect(res.status).toBe(201);
    await until(() => fake.got.some((g) => g.startsWith("POST")));
    await new Promise((r) => setTimeout(r, 100));
    expect(me.contacts.next(john.id)).toBeDefined();
    // The real John turns up: it goes to him.
    me.discovery.seen({ id: john.id, name: john.name, url: john.base, v: PROTOCOL_VERSION });
    await until(() => john.contacts.messages(pairChatId(me.id)).some((m) => m.text === "for John only"));
    await until(() => me.contacts.next(john.id) === undefined);
  });
});
