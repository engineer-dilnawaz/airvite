import { pairChatId, PROTOCOL_VERSION, routes, type ServerEvent } from "@landrop/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { fakeDiscovery } from "../src/discovery.js";
import { nonce, passkeyCommit } from "../src/pair-crypto.js";
import { connect, laptop, type Laptop } from "./peers.js";

const open: Laptop[] = [];
afterEach(async () => {
  for (const l of open.splice(0)) await l.close();
});
async function two() {
  const bus = fakeDiscovery.bus();
  const me = await laptop(bus, "Sayyam's Mac");
  const john = await laptop(bus, "John's MacBook");
  open.push(me, john);
  return { me, john, bus };
}
const json = async <T>(res: Response | Promise<Response>) => {
  const r = await res;
  if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
  return (r.status === 204 ? undefined : r.json()) as T;
};
/** I tap Pair on John's laptop and John taps Allow; both windows then show the digits. */
async function untilDigits(me: Laptop, john: Laptop, mode: "compare" | "type") {
  const { requestId } = await json<{ requestId: string }>(me.window.api("POST", routes.pairStart, { deviceId: john.id, mode }));
  const incoming = await john.window.waitFor("pair:incoming", (e) => e.requestId === requestId);
  expect(incoming).toMatchObject({ name: "Sayyam's Mac", mode });
  await json(john.window.api("POST", routes.pairAnswer, { requestId, allow: true }));
  const mine = await me.window.waitFor("pair:code", (e) => e.requestId === requestId);
  const johns = await john.window.waitFor("pair:code", (e) => e.requestId === requestId);
  return { requestId, mine, johns };
}
const pairedIn = (l: Laptop) => l.contacts.paired().map((d) => d.id);

describe("pairing two laptops", () => {
  // AirDrop's way: tap, the other person accepts, and the chat is there. No code to read or type on either screen.
  it("ask: John accepts and we're paired, with no code on either screen", async () => {
    const { me, john } = await two();
    const { requestId } = await json<{ requestId: string }>(me.window.api("POST", routes.pairStart, { deviceId: john.id, mode: "ask" }));
    expect(await john.window.waitFor("pair:incoming", (e) => e.requestId === requestId)).toMatchObject({ name: "Sayyam's Mac", mode: "ask" });
    await json(john.window.api("POST", routes.pairAnswer, { requestId, allow: true }));
    const mine = await me.window.waitFor("pair:done", (e) => e.requestId === requestId);
    const johns = await john.window.waitFor("pair:done", (e) => e.requestId === requestId);
    expect(pairedIn(me)).toEqual([john.id]);
    expect(pairedIn(john)).toEqual([me.id]);
    expect([...me.window.events, ...john.window.events].some((e) => e.type === "pair:code")).toBe(false);
    // Nobody checked a code while pairing, so either can later: both screens show the same twelve digits.
    expect(mine.device.securityCode).toMatch(/^\d{12}$/);
    expect(johns.device.securityCode).toBe(mine.device.securityCode);
  });

  it("ask: when John declines, it stops on both sides and nothing is kept", async () => {
    const { me, john } = await two();
    const { requestId } = await json<{ requestId: string }>(me.window.api("POST", routes.pairStart, { deviceId: john.id, mode: "ask" }));
    await john.window.waitFor("pair:incoming", (e) => e.requestId === requestId);
    await json(john.window.api("POST", routes.pairAnswer, { requestId, allow: false }));
    await me.window.waitFor("pair:failed", (e) => e.requestId === requestId && e.reason === "declined");
    expect(pairedIn(me)).toEqual([]);
    expect(pairedIn(john)).toEqual([]);
  });

  it("compare: both screens show the same digits, and when both say they match each keeps the other", async () => {
    const { me, john } = await two();
    const { requestId, mine, johns } = await untilDigits(me, john, "compare");
    expect(mine.digits).toMatch(/^\d{6}$/);
    expect(johns.digits).toBe(mine.digits);
    await json(me.window.api("POST", routes.pairAnswer, { requestId, match: true }));
    expect(pairedIn(me)).toEqual([]); // not before John says so too
    await json(john.window.api("POST", routes.pairAnswer, { requestId, match: true }));
    const done = await me.window.waitFor("pair:done", (e) => e.requestId === requestId);
    await john.window.waitFor("pair:done", (e) => e.requestId === requestId);
    expect(done.device).toMatchObject({ id: john.id, name: "John's MacBook", paired: true });
    expect(pairedIn(me)).toEqual([john.id]);
    expect(pairedIn(john)).toEqual([me.id]);
  });

  it("compare: when one person says the digits differ, it stops on both sides and nothing is kept", async () => {
    const { me, john } = await two();
    const { requestId } = await untilDigits(me, john, "compare");
    await json(me.window.api("POST", routes.pairAnswer, { requestId, match: true }));
    await json(john.window.api("POST", routes.pairAnswer, { requestId, match: false }));
    await me.window.waitFor("pair:failed", (e) => e.requestId === requestId && e.reason === "mismatch");
    await john.window.waitFor("pair:failed", (e) => e.requestId === requestId && e.reason === "mismatch");
    expect(pairedIn(me)).toEqual([]);
    expect(pairedIn(john)).toEqual([]);
  });

  it("type: John types the digits shown on my screen and we're paired", async () => {
    const { me, john } = await two();
    const { requestId, mine, johns } = await untilDigits(me, john, "type");
    expect(mine.asker).toBe(true);
    expect(johns.asker).toBe(false);
    await json(john.window.api("POST", routes.pairAnswer, { requestId, digits: mine.digits }));
    await me.window.waitFor("pair:done", (e) => e.requestId === requestId);
    await john.window.waitFor("pair:done", (e) => e.requestId === requestId);
    expect(pairedIn(me)).toEqual([john.id]);
  });

  it("type: three wrong tries cancel it on both sides", async () => {
    const { me, john } = await two();
    const { requestId, mine } = await untilDigits(me, john, "type");
    const wrong = mine.digits === "000000" ? "111111" : "000000";
    await json(john.window.api("POST", routes.pairAnswer, { requestId, digits: wrong }));
    await john.window.waitFor("pair:retry", (e) => e.triesLeft === 2);
    await json(john.window.api("POST", routes.pairAnswer, { requestId, digits: wrong }));
    await json(john.window.api("POST", routes.pairAnswer, { requestId, digits: wrong }));
    await john.window.waitFor("pair:failed", (e) => e.reason === "tries");
    await me.window.waitFor("pair:failed", (e) => e.reason === "tries");
    expect(pairedIn(john)).toEqual([]);
  });

  // John's laptop has to prove it knows the code; it must never be shown it, or a device in the middle could too.
  it("type: John's screen gets no digits, only the field to type them", async () => {
    const { me, john } = await two();
    const { mine, johns } = await untilDigits(me, john, "type");
    expect(mine.digits).toMatch(/^\d{6}$/);
    expect(johns.digits).toBeUndefined();
  });

  // A device in the middle could otherwise just say "it matched" and my laptop would keep it.
  it("type: a laptop saying the code matched without proving it doesn't pair", async () => {
    const { me, john } = await two();
    const { requestId } = await untilDigits(me, john, "type");
    const res = await fetch(me.base + routes.pairConfirm, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId, ok: true }),
    });
    expect(res.ok).toBe(true);
    await new Promise((r) => setTimeout(r, 200));
    expect(me.window.events.some((e) => e.type === "pair:done")).toBe(false);
    expect(pairedIn(me)).toEqual([]);
  });

  // Each failed try gives away some of the code, so the next try needs a new one.
  it("type: a wrong code shows me a new one, and typing that one pairs", async () => {
    const { me, john } = await two();
    const { requestId, mine } = await untilDigits(me, john, "type");
    const wrong = String((Number(mine.digits) + 1) % 1_000_000).padStart(6, "0");
    await json(john.window.api("POST", routes.pairAnswer, { requestId, digits: wrong }));
    await john.window.waitFor("pair:retry", (e) => e.requestId === requestId && e.triesLeft === 2);
    const codes = () => me.window.events.filter((e) => e.type === "pair:code" && e.requestId === requestId);
    expect(codes()).toHaveLength(2);
    const fresh = codes()[1] as { digits: string };
    await json(john.window.api("POST", routes.pairAnswer, { requestId, digits: fresh.digits }));
    await me.window.waitFor("pair:done", (e) => e.requestId === requestId);
    await john.window.waitFor("pair:done", (e) => e.requestId === requestId);
    expect(pairedIn(me)).toEqual([john.id]);
  });

  // A guesser learns nothing from my laptop until it has committed to the right digit.
  it("type: a guessed digit is refused without giving mine away", async () => {
    const { me, john } = await two();
    const { requestId, mine } = await untilDigits(me, john, "type");
    const post = (path: string, body: unknown) =>
      fetch(me.base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await post(routes.pairPasskeyReveal, { requestId, round: 0, nonce: nonce() })).status).toBe(409);
    const wrongBit = (Number(mine.digits) & 1) ^ 1;
    const value = nonce();
    const johnKey = john.contacts.identity().publicKey;
    const myKey = me.contacts.identity().publicKey;
    const commitment = passkeyCommit(value, requestId, 0, johnKey, myKey, wrongBit);
    expect((await post(routes.pairPasskeyCommit, { requestId, round: 0, commitment })).ok).toBe(true);
    const answer = (await (await post(routes.pairPasskeyReveal, { requestId, round: 0, nonce: value })).json()) as Record<string, unknown>;
    expect(answer).toEqual({ wrong: true, triesLeft: 2 });
  });

  // The digits prove nobody sits in the middle only if they're never sent: each side works them out.
  it("never sends the digits between the laptops", async () => {
    const { me, john } = await two();
    const bodies: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      if (typeof init?.body === "string" && !String(input).includes(routes.pairAnswer)) bodies.push(init.body);
      return realFetch(input, init);
    };
    try {
      const { requestId, mine } = await untilDigits(me, john, "type");
      await json(john.window.api("POST", routes.pairAnswer, { requestId, digits: mine.digits }));
      await me.window.waitFor("pair:done");
      expect(bodies.length).toBeGreaterThan(2);
      for (const body of bodies) expect(body).not.toContain(mine.digits);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  // Tapping Pair on someone whose request is waiting here means "yes, that one": it opens it rather than asking back.
  it("opens the waiting request when John taps Pair on me after putting mine off", async () => {
    const { me, john } = await two();
    const { requestId } = await json<{ requestId: string }>(me.window.api("POST", routes.pairStart, { deviceId: john.id }));
    await john.window.waitFor("pair:incoming", (e) => e.requestId === requestId);
    const back = await json<{ requestId: string; incoming?: boolean }>(john.window.api("POST", routes.pairStart, { deviceId: me.id }));
    expect(back).toEqual({ requestId, incoming: true });
    expect(me.window.events.some((e) => e.type === "pair:incoming")).toBe(false);
    await json(john.window.api("POST", routes.pairAnswer, { requestId, allow: true }));
    await me.window.waitFor("pair:done", (e) => e.requestId === requestId);
  });

  // Nobody should be left typing a code for a laptop that has gone: it ends on its own and says why.
  it("stops when the laptop showing the code goes away while John types", async () => {
    const { me, john } = await two();
    const { requestId } = await untilDigits(me, john, "type");
    open.splice(open.indexOf(me), 1);
    await me.close();
    const failed = await john.window.waitFor("pair:failed", (e) => e.requestId === requestId, 12_000);
    expect(failed.reason).toBe("unreachable");
  }, 15_000);

  it("stops on John's side when I cancel while he types", async () => {
    const { me, john } = await two();
    const { requestId } = await untilDigits(me, john, "type");
    await json(me.window.api("POST", routes.pairCancel, { requestId }));
    const failed = await john.window.waitFor("pair:failed", (e) => e.requestId === requestId);
    expect(failed.reason).toBe("cancelled");
  });

  it("tells me when John declines", async () => {
    const { me, john } = await two();
    const { requestId } = await json<{ requestId: string }>(me.window.api("POST", routes.pairStart, { deviceId: john.id, mode: "compare" }));
    await john.window.waitFor("pair:incoming");
    await json(john.window.api("POST", routes.pairAnswer, { requestId, allow: false }));
    await me.window.waitFor("pair:failed", (e) => e.requestId === requestId && e.reason === "declined");
  });

  // A device in the middle would have to change its random value after seeing mine; the commitment catches it.
  it("fails when the revealed value doesn't match the commitment", async () => {
    const { me, john } = await two();
    const realFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      if (String(input).endsWith(routes.pairReveal) && typeof init?.body === "string") {
        const body = JSON.parse(init.body) as { nonce: string };
        init = { ...init, body: JSON.stringify({ ...body, nonce: "A".repeat(22) }) };
      }
      return realFetch(input, init);
    };
    try {
      const { requestId } = await json<{ requestId: string }>(me.window.api("POST", routes.pairStart, { deviceId: john.id, mode: "compare" }));
      await john.window.waitFor("pair:incoming");
      await json(john.window.api("POST", routes.pairAnswer, { requestId, allow: true }));
      await me.window.waitFor("pair:failed", (e) => e.requestId === requestId && e.reason === "mismatch");
      expect(me.window.events.some((e) => e.type === "pair:code")).toBe(false);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  // The Android app says it's a phone when it pairs, so the chat shows a phone and not a laptop. Either side may ask.
  it("keeps a phone as a phone, whichever side asked", async () => {
    const realFetch = globalThis.fetch;
    // John plays the phone: what he sends to pair says so.
    let phone = "";
    globalThis.fetch = (input, init) => {
      const url = String(input);
      if (phone && url.startsWith(phone) && (url.endsWith(routes.pairCommit) || url.endsWith(routes.pairIncoming)) && typeof init?.body === "string") {
        init = { ...init, body: JSON.stringify({ ...JSON.parse(init.body), kind: "phone" }) };
      }
      return realFetch(input, init);
    };
    try {
      const { me, john } = await two();
      phone = me.base;
      // I ask John: his answer says he's a phone.
      const { requestId } = await json<{ requestId: string }>(me.window.api("POST", routes.pairStart, { deviceId: john.id }));
      await john.window.waitFor("pair:incoming", (e) => e.requestId === requestId);
      await json(john.window.api("POST", routes.pairAnswer, { requestId, allow: true }));
      await me.window.waitFor("pair:done", (e) => e.requestId === requestId);
      expect(me.contacts.byId(john.id)?.kind).toBe("phone");
      const tab = await connect(me.base, "Another tab");
      expect((await tab.waitFor("session:welcome")).directory.find((d) => d.id === john.id)?.kind).toBe("phone");
      tab.close();
      // And I'm a laptop to him.
      expect(john.contacts.byId(me.id)?.kind).toBeUndefined();
      // This time John, the phone, asks.
      const other = await two();
      phone = other.me.base;
      const asked = await json<{ requestId: string }>(other.john.window.api("POST", routes.pairStart, { deviceId: other.me.id }));
      await other.me.window.waitFor("pair:incoming", (e) => e.requestId === asked.requestId);
      await json(other.me.window.api("POST", routes.pairAnswer, { requestId: asked.requestId, allow: true }));
      await other.me.window.waitFor("pair:done", (e) => e.requestId === asked.requestId);
      expect(other.me.contacts.byId(other.john.id)?.kind).toBe("phone");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("learns a phone paired before phones said so is one, from its announcement", async () => {
    const { me, john } = await two();
    me.contacts.add({ id: john.id, name: john.name, publicKey: john.contacts.identity().publicKey, url: john.base });
    me.discovery.seen({ id: john.id, name: john.name, url: john.base, v: PROTOCOL_VERSION, k: "phone" });
    const updated = await me.window.waitFor("device:updated", (e) => e.device.id === john.id && e.device.kind === "phone");
    expect(updated.device.kind).toBe("phone");
    expect(me.contacts.byId(john.id)?.kind).toBe("phone");
  });

  it("refuses a LANDrop that's too old, saying to update it", async () => {
    const { me, bus } = await two();
    const old = fakeDiscovery(bus);
    old.announce({ id: "9".repeat(32), name: "Old Mac", port: 9, v: 9 });
    const res = await me.window.api("POST", routes.pairStart, { deviceId: "9".repeat(32), mode: "compare" });
    expect(res.status).toBe(426);
    expect(((await res.json()) as { message: string }).message).toBe("That device needs the latest LANDrop. Update it there, then try again.");
    await old.stop();
  });

  it("lets only this laptop's own window start a pairing", async () => {
    const { me, john } = await two();
    me.flags.guests = true;
    const guest = await connect(me.base, "Guest phone");
    expect((await guest.api("POST", routes.pairStart, { deviceId: john.id, mode: "compare" })).status).toBe(403);
    guest.close();
  });

  it("shows the request when John opens his window later", async () => {
    const { me, john } = await two();
    john.window.close();
    const { requestId } = await json<{ requestId: string }>(me.window.api("POST", routes.pairStart, { deviceId: john.id, mode: "compare" }));
    const later = await connect(john.base, "John's MacBook");
    const incoming: ServerEvent = await later.waitFor("pair:incoming", (e) => e.requestId === requestId);
    expect(incoming).toMatchObject({ name: "Sayyam's Mac" });
    later.close();
  });

  describe("pairing again", () => {
    const pairBy = async (me: Laptop, john: Laptop) => {
      const { requestId } = await untilDigits(me, john, "compare");
      await json(me.window.api("POST", routes.pairAnswer, { requestId, match: true }));
      await json(john.window.api("POST", routes.pairAnswer, { requestId, match: true }));
      return me.window.waitFor("pair:done", (e) => e.requestId === requestId);
    };
    const say = (from: Laptop, to: Laptop, text: string) => json(from.window.api("POST", routes.messages, { chatId: pairChatId(to.id), text }));

    it("carries on the same chat, marked where it picked up", async () => {
      const { me, john } = await two();
      await pairBy(me, john);
      await say(me, john, "before");
      await json(me.window.api("POST", routes.unpair(john.id)));
      const done = await pairBy(me, john);
      expect(done.device).toMatchObject({ id: john.id, paired: true });
      expect(done.device.unpaired).toBeUndefined();
      expect(done.device.repairedAt).toEqual(expect.any(Number));
      await say(me, john, "after");
      expect(me.contacts.messages(pairChatId(john.id)).map((m) => m.text)).toEqual(["before", "after"]);
    });

    it("treats a reinstalled laptop, with a new key, as a new chat", async () => {
      const { me, john, bus } = await two();
      await pairBy(me, john);
      await say(me, john, "to the old install");
      const reinstalled = await laptop(bus, "John's MacBook");
      open.push(reinstalled);
      expect(reinstalled.id).not.toBe(john.id);
      await pairBy(me, reinstalled);
      expect(me.contacts.messages(pairChatId(reinstalled.id))).toEqual([]);
      expect(me.contacts.messages(pairChatId(john.id)).map((m) => m.text)).toEqual(["to the old install"]);
    });
  });
});

// Pair is one tap: the way to confirm comes from Settings, typing the code unless the person chose comparing.
describe("how a pairing is confirmed", () => {
  it("only asks, unless Settings says to check a code", async () => {
    const { me, john } = await two();
    const { requestId } = await json<{ requestId: string }>(me.window.api("POST", routes.pairStart, { deviceId: john.id }));
    expect((await john.window.waitFor("pair:incoming", (e) => e.requestId === requestId)).mode).toBe("ask");
    await json(me.window.api("POST", routes.pairCancel, { requestId }));
    await json(me.window.api("PUT", routes.pairedSettings, { pairMode: "compare" }));
    expect(await json(me.window.api("GET", routes.pairedSettings))).toMatchObject({ pairMode: "compare", pairedHistory: "everywhere" });
    const again = await json<{ requestId: string }>(me.window.api("POST", routes.pairStart, { deviceId: john.id }));
    expect((await john.window.waitFor("pair:incoming", (e) => e.requestId === again.requestId)).mode).toBe("compare");
  });
});

// A request closed by mistake isn't lost: the Alerts tab keeps it, and tapping it opens the request again.
describe("a request to pair in Alerts", () => {
  it("leaves an alert on the asked laptop that leads back to the request", async () => {
    const { me, john } = await two();
    const { requestId } = await json<{ requestId: string }>(me.window.api("POST", routes.pairStart, { deviceId: john.id }));
    const { notification } = await john.window.waitFor("notification:created", (e) => e.notification.kind === "pair-request");
    expect(notification).toMatchObject({ deviceId: me.id, excerpt: "Sayyam's Mac", link: `#/pair/${requestId}` });
    // The asking laptop keeps one too, saying it waits for the other side.
    const asked = await me.window.waitFor("notification:created", (e) => e.notification.kind === "pair-asked");
    expect(asked.notification).toMatchObject({ deviceId: john.id, link: `#/pair/${requestId}` });
  });

  // Each pairing keeps one notification per side for reference, and it changes to say how it ended.
  it("updates each side's notification in place when the request is declined", async () => {
    const { me, john } = await two();
    const { requestId } = await json<{ requestId: string }>(me.window.api("POST", routes.pairStart, { deviceId: john.id }));
    const incoming = (await john.window.waitFor("notification:created", (e) => e.notification.kind === "pair-request")).notification;
    const asked = (await me.window.waitFor("notification:created", (e) => e.notification.kind === "pair-asked")).notification;
    await john.window.api("POST", routes.pairAnswer, { requestId, allow: false });
    const declined = (await john.window.waitFor("notification:created", (e) => e.notification.kind === "pair-declined")).notification;
    const refused = (await me.window.waitFor("notification:created", (e) => e.notification.kind === "pair-refused")).notification;
    expect(declined.id).toBe(incoming.id);
    expect(refused.id).toBe(asked.id);
    // Still one row each, not one per step: every update carries the same id.
    const ids = john.window.events.flatMap((e) => (e.type === "notification:created" && e.notification.link === `#/pair/${requestId}` ? [e.notification.id] : []));
    expect(new Set(ids)).toEqual(new Set([incoming.id]));
  });

  it("points a paired request's notification at the new chat", async () => {
    const { me, john } = await two();
    const { requestId } = await untilDigits(me, john, "compare");
    await json(me.window.api("POST", routes.pairAnswer, { requestId, match: true }));
    await json(john.window.api("POST", routes.pairAnswer, { requestId, match: true }));
    const done = (await me.window.waitFor("notification:created", (e) => e.notification.kind === "pair-done")).notification;
    expect(done.link).toBe(`#/chat/${encodeURIComponent(pairChatId(john.id))}`);
  });
});
