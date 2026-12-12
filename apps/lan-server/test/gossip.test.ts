import { PROTOCOL_VERSION, routes, type PeersReport, type WhereAnswer } from "@landrop/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { fakeDiscovery } from "../src/discovery.js";
import { open as open_, seal, sharedKey, signedHeaders } from "../src/pair-crypto.js";
import { PEER_CONTENT_TYPE } from "../src/paired.js";
import { laptop, type Laptop } from "./peers.js";

const open: Laptop[] = [];
afterEach(async () => {
  for (const l of open.splice(0)) await l.close();
});

const report = async (l: Laptop) => (await (await l.window.api("GET", routes.peers)).json()) as PeersReport;

/** Paired as if earlier, somewhere else: each knows the other's key but no address. */
function paired(a: Laptop, b: Laptop) {
  a.contacts.add({ id: b.id, name: b.name, publicKey: b.contacts.identity().publicKey });
  b.contacts.add({ id: a.id, name: a.name, publicKey: a.contacts.identity().publicKey });
}

/** `a` finds `b`, as if Bonjour reached between just those two. */
const sees = (a: Laptop, b: Laptop) => a.discovery.seen({ id: b.id, name: b.name, url: b.base, v: PROTOCOL_VERSION });

describe("gossip", () => {
  // The office Wi-Fi where announcements only get through between some laptops: one introduction is enough for all.
  it("tells a laptop where a paired one it can't find is, through one that reaches both", async () => {
    const [me, john, amy] = await Promise.all(["Sayyam's Mac", "John's MacBook", "Amy's PC"].map((n) => laptop(fakeDiscovery.bus(), n, undefined, "office")));
    open.push(me, john, amy);
    paired(me, john);
    paired(john, amy);
    paired(me, amy);
    sees(john, amy);
    sees(amy, john);
    sees(me, john);
    sees(john, me);
    // Never heard of each other's address, yet each finds the other through John.
    for (let i = 0; i < 300 && (await report(me)).peers.find((p) => p.id === amy.id)?.state !== "here"; i++) await new Promise((r) => setTimeout(r, 10));
    const found = (await report(me)).peers.find((p) => p.id === amy.id);
    expect(found?.state).toBe("here");
    expect(found?.routes).toEqual([expect.objectContaining({ url: amy.base, source: "gossip" })]);
  });

  // Gossip is only about paired devices, and only to paired devices: asked straight out, John never names where a
  // LANDrop he merely sees on the Wi-Fi is (Eve), and tells someone he isn't paired with nothing at all.
  it("tells only of devices it's paired with, and only to devices it's paired with", async () => {
    const [me, john, eve, amy] = await Promise.all(["Sayyam's Mac", "John's MacBook", "Eve's PC", "Amy's PC"].map((n) => laptop(fakeDiscovery.bus(), n, undefined, "office")));
    open.push(me, john, eve, amy);
    paired(me, john);
    paired(john, amy);
    paired(me, amy);
    for (const other of [eve, amy]) sees(john, other);
    for (let i = 0; i < 300 && (await report(john)).peers.filter((p) => p.state === "here").length < 2; i++) await new Promise((r) => setTimeout(r, 10));
    const ask = async (from: Laptop, ids: string[]) => {
      const key = sharedKey(from.contacts.identity(), john.contacts.identity().publicKey);
      const body = JSON.stringify({ sealed: seal(key, JSON.stringify({ ids }), `landrop-where:${from.id}`) });
      const headers = signedHeaders(from.contacts.identity(), "POST", routes.peerWhere, body);
      const res = await fetch(john.base + routes.peerWhere, { method: "POST", headers: { ...headers, "content-type": PEER_CONTENT_TYPE }, body });
      if (!res.ok) return res.status;
      const { sealed } = (await res.json()) as { sealed: string };
      return JSON.parse(open_(key, sealed, `landrop-where-answer:${headers["x-landrop-nonce"]}`).toString()) as WhereAnswer;
    };
    // Amy, whom John is paired with, is told; Eve, whom John only sees, isn't.
    expect(await ask(me, [amy.id, eve.id])).toEqual({ found: [{ id: amy.id, url: amy.base }] });
    // Someone John never paired with gets nothing at all.
    const stranger = await laptop(fakeDiscovery.bus(), "Stranger", undefined, "office");
    open.push(stranger);
    expect(await ask(stranger, [amy.id])).toBe(401);
  });
});
