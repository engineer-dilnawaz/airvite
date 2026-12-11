import type { BluetoothState } from "@landrop/protocol";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { z } from "zod";
import type { ContactsStore, PairedDevice } from "./contacts.js";
import { bluetoothHint, bluetoothLabel, open, seal, sharedKey } from "./pair-crypto.js";

/**
 * Bluetooth finds paired devices nearby where the Wi-Fi hides them (an office or guest Wi-Fi that blocks Bonjour),
 * and swaps their addresses on the Wi-Fi, so they connect there as usual. Nothing else goes over Bluetooth.
 *
 * Each LANDrop advertises one Bluetooth service, carrying nothing about who it is. One looking for a paired device
 * that's away connects to each it hears, reads a fresh random challenge, and writes 8 bytes per paired device it's
 * looking for, each made from their shared key and that challenge. Only the device a hint was made for can tell it
 * from noise; it answers that one with its addresses, sealed under their shared key. Anyone else gets nothing back,
 * and learns nothing from listening: the hints are never the same twice.
 */

/** The radio, as a helper app (Swift on a Mac, C# on Windows) drives it for this laptop. */
export interface Radio {
  state(): BluetoothState;
  /** Each change of state, as Bluetooth is turned on or off, or allowed or refused. */
  onState(listener: (state: BluetoothState) => void): () => void;
  /** Turns Bluetooth on, where the system lets an app (Windows); elsewhere nothing happens. */
  turnOn(): void;
  /** Look for other LANDrops nearby, or stop: looking costs battery, so only while a paired device is away. */
  scan(on: boolean): void;
  /** Each LANDrop heard nearby, by a handle that's only good for `exchange`; heard again every so often. */
  onNearby(listener: (handle: string) => void): () => void;
  /** Connects to one nearby, reads its challenge, writes what `hello` makes of it, and reads the answer. */
  exchange(handle: string, hello: (challenge: Buffer) => Buffer): Promise<Buffer>;
  /** How this laptop answers a hello written to it. */
  serve(answer: (challenge: Buffer, hello: Buffer) => Buffer): void;
  stop(): Promise<void>;
}

/** What a paired device nearby says of itself: enough to reach it on the Wi-Fi. */
export interface NearbyInfo {
  id: string;
  name: string;
  v: number;
  urls: string[];
}

const NearbySchema = z.object({
  id: z.string().regex(/^[0-9a-f]{32}$/),
  name: z.string().min(1).max(64),
  v: z.number().int(),
  urls: z.array(z.string().regex(/^http:\/\/[0-9a-zA-Z.:[\]-]+$/)).max(4),
});

const VERSION = 1;
const CHALLENGE_BYTES = 16;
const HINT_BYTES = 8;
/** A hello stays in one Bluetooth write; anyone paired with more is looked for 20 at a time. */
export const MAX_HINTS = 20;
/** A nearby device that didn't lead to one being looked for isn't asked again for this long. */
export const BLUETOOTH_RETRY_MS = 120_000;
const NOTHING: Buffer = Buffer.alloc(0);

export function bluetoothFinder({
  radio,
  contacts,
  self,
  away,
  found,
  now = Date.now,
}: {
  radio: Radio;
  contacts: ContactsStore;
  /** This laptop as it says to a paired device nearby. */
  self: () => NearbyInfo;
  /** The paired devices away now: those worth looking for. */
  away: () => PairedDevice[];
  found: (info: NearbyInfo) => void;
  now?: () => number;
}) {
  const identity = contacts.identity();
  const keys = new Map<string, Buffer>();
  const keyOf = (d: PairedDevice) => keys.get(d.publicKey) ?? keys.set(d.publicKey, sharedKey(identity, d.publicKey)).get(d.publicKey)!;
  let stopped = false;

  radio.serve((challenge, hello) => {
    if (stopped || challenge.length !== CHALLENGE_BYTES || hello[0] !== VERSION) return NOTHING;
    const hints = new Set<string>();
    for (let at = 1; at + HINT_BYTES <= hello.length && hints.size < MAX_HINTS; at += HINT_BYTES) hints.add(hello.subarray(at, at + HINT_BYTES).toString("hex"));
    for (const d of contacts.paired()) {
      if (d.unpaired) continue;
      const key = keyOf(d);
      if (hints.has(bluetoothHint(key, challenge).toString("hex"))) return Buffer.from(seal(key, JSON.stringify(self()), bluetoothLabel(challenge)), "base64url");
    }
    return NOTHING;
  });

  const tried = new Map<string, number>();
  const stopHearing = radio.onNearby((handle) => void meet(handle));
  async function meet(handle: string) {
    const at = now();
    if (stopped || at - (tried.get(handle) ?? -Infinity) < BLUETOOTH_RETRY_MS) return;
    const wanted = away().filter((d) => !d.unpaired).slice(0, MAX_HINTS);
    if (wanted.length === 0) return;
    for (const [h, t] of tried) if (at - t >= BLUETOOTH_RETRY_MS) tried.delete(h);
    tried.set(handle, at);
    let challenge = NOTHING;
    const reply = await radio
      .exchange(handle, (c) => {
        challenge = c;
        return Buffer.concat([Buffer.from([VERSION]), ...wanted.map((d) => bluetoothHint(keyOf(d), c))]);
      })
      .catch(() => NOTHING);
    if (stopped || reply.length === 0 || challenge.length !== CHALLENGE_BYTES) return;
    for (const d of wanted) {
      let info: NearbyInfo;
      try {
        info = NearbySchema.parse(JSON.parse(open(keyOf(d), reply.toString("base64url"), bluetoothLabel(challenge)).toString("utf8")));
      } catch {
        continue;
      }
      // Sealed under this pairing's key, so it's this device: one saying it's another is ignored.
      if (info.id === d.id) found(info);
      return;
    }
  }

  return {
    /** Looks while a paired device is away, and stops once none is. */
    update() {
      if (!stopped) radio.scan(away().some((d) => !d.unpaired));
    },
    stop() {
      stopped = true;
      stopHearing();
      radio.scan(false);
      radio.serve(() => NOTHING);
    },
  };
}

/** The radio through a helper app, which speaks JSON lines on its stdin and stdout. */
export function helperRadio(path: string): Radio {
  let state: BluetoothState = "unavailable";
  let alive = true;
  let answer: (challenge: Buffer, hello: Buffer) => Buffer = () => NOTHING;
  const listeners = new Set<(handle: string) => void>();
  const stateListeners = new Set<(state: BluetoothState) => void>();
  const pending = new Map<number, { hello: (challenge: Buffer) => Buffer; resolve: (b: Buffer) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  let next = 0;
  const child = spawn(path, [], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  const gone = () => {
    alive = false;
    state = "unavailable";
    for (const l of stateListeners) l(state);
    for (const [id, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error("Bluetooth stopped"));
      pending.delete(id);
    }
  };
  child.on("error", gone);
  child.on("exit", gone);
  child.stdin.on("error", () => {});
  const send = (message: object) => {
    if (alive) child.stdin.write(JSON.stringify(message) + "\n");
  };
  const b64 = (s: unknown) => Buffer.from(typeof s === "string" ? s : "", "base64");
  const settle = (id: number, result: Buffer | Error) => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    clearTimeout(p.timer);
    if (result instanceof Error) p.reject(result);
    else p.resolve(result);
  };
  createInterface({ input: child.stdout }).on("line", (line) => {
    let m: { op?: string; id?: number; state?: BluetoothState; handle?: string; data?: string; challenge?: string; hello?: string; error?: string };
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    switch (m.op) {
      case "state":
        if (m.state && m.state !== state) {
          state = m.state;
          for (const l of stateListeners) l(state);
        }
        return;
      case "nearby":
        if (m.handle) for (const l of listeners) l(m.handle);
        return;
      case "challenge": {
        const p = pending.get(m.id ?? -1);
        if (p) send({ op: "hello", id: m.id, data: p.hello(b64(m.data)).toString("base64") });
        return;
      }
      case "reply":
        return settle(m.id ?? -1, b64(m.data));
      case "failed":
        return settle(m.id ?? -1, new Error(m.error ?? "Bluetooth exchange failed"));
      case "ask": {
        let reply = NOTHING;
        try {
          reply = answer(b64(m.challenge), b64(m.hello));
        } catch {
          // Answered with nothing: the asker just hears no one it's looking for.
        }
        send({ op: "answer", id: m.id, data: reply.toString("base64") });
        return;
      }
    }
  });
  return {
    state: () => state,
    onState(listener) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    turnOn: () => send({ op: "turnOn" }),
    scan: (on) => send({ op: "scan", on }),
    onNearby(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    exchange(handle, hello) {
      if (!alive) return Promise.reject(new Error("Bluetooth stopped"));
      const id = ++next;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => settle(id, new Error("Bluetooth exchange timed out")), 20_000);
        pending.set(id, { hello, resolve, reject, timer });
        send({ op: "connect", id, handle });
      });
    },
    serve(a) {
      answer = a;
    },
    async stop() {
      alive = false;
      child.kill();
    },
  };
}

type Air = Map<string, { answer: (challenge: Buffer, hello: Buffer) => Buffer; meet: (handle: string) => void; scanning: boolean }>;

/** Radios that hear each other in memory, for tests: each in the same air is nearby every other. */
export function fakeRadio(air: Air, handle = randomBytes(6).toString("hex")): Radio & { handle: string; scanning(): boolean; set(state: BluetoothState): void } {
  const listeners = new Set<(handle: string) => void>();
  const stateListeners = new Set<(state: BluetoothState) => void>();
  let state: BluetoothState = "on";
  const set = (s: BluetoothState) => {
    state = s;
    for (const l of stateListeners) l(s);
  };
  const me = { answer: (_c: Buffer, _h: Buffer) => NOTHING, meet: (h: string) => listeners.forEach((l) => l(h)), scanning: false };
  air.set(handle, me);
  return {
    handle,
    scanning: () => me.scanning,
    state: () => state,
    set,
    onState(listener) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    turnOn: () => set("on"),
    scan(on) {
      const started = on && !me.scanning;
      me.scanning = on;
      if (started) for (const h of air.keys()) if (h !== handle) me.meet(h);
    },
    onNearby(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async exchange(h, hello) {
      const other = air.get(h);
      if (!other) throw new Error("Out of range");
      const challenge = randomBytes(CHALLENGE_BYTES);
      return other.answer(challenge, hello(challenge));
    },
    serve(answer) {
      me.answer = answer;
    },
    async stop() {
      air.delete(handle);
    },
  };
}
fakeRadio.air = (): Air => new Map();
