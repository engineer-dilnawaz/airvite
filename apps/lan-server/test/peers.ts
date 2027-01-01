import type { Broadcaster } from "../src/broadcast.js";
import type { Radio } from "../src/bluetooth.js";
import { randomBytes } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { PROTOCOL_VERSION, type ServerEvent } from "@landrop/protocol";
import { buildApp, type AppOptions } from "../src/app.js";
import { ContactsStore } from "../src/contacts.js";
import { fakeDiscovery } from "../src/discovery.js";

/** A page connected to a LANDrop: its own window. */
export interface Window {
  token: string;
  /** The window's own device id on this Wi-Fi. */
  self: string;
  events: ServerEvent[];
  waitFor<T extends ServerEvent["type"]>(type: T, match?: (e: Extract<ServerEvent, { type: T }>) => boolean, ms?: number): Promise<Extract<ServerEvent, { type: T }>>;
  api(method: string, path: string, body?: unknown): Promise<Response>;
  send(message: unknown): void;
  close(): void;
}

export async function connect(base: string, name: string): Promise<Window> {
  const socket = new WebSocket(base.replace("http", "ws") + "/api/v1/ws");
  const events: ServerEvent[] = [];
  const listeners = new Set<() => void>();
  socket.on("message", (raw) => {
    events.push(JSON.parse(raw.toString()));
    listeners.forEach((l) => l());
  });
  const waitFor: Window["waitFor"] = (type, match = () => true, ms = 4000) =>
    new Promise((resolve, reject) => {
      const check = () => {
        const found = events.find((e) => e.type === type && match(e as never));
        if (!found) return false;
        listeners.delete(check);
        clearTimeout(timer);
        resolve(found as never);
        return true;
      };
      const timer = setTimeout(() => {
        listeners.delete(check);
        reject(new Error(`Timed out waiting for ${type} on ${name}'s window`));
      }, ms);
      if (!check()) listeners.add(check);
    });
  await new Promise<void>((r) => socket.once("open", () => r()));
  socket.send(
    JSON.stringify({
      type: "hello",
      protocolVersion: PROTOCOL_VERSION,
      name,
      deviceId: randomBytes(16).toString("hex"),
      deviceSecret: randomBytes(32).toString("hex"),
      tabId: randomBytes(16).toString("hex"),
    }),
  );
  const { token, self } = await waitFor("session:welcome");
  return {
    token,
    self: self.id,
    events,
    waitFor,
    api: (method, path, body) =>
      fetch(base + path, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body !== undefined && { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    send: (message) => socket.send(JSON.stringify(message)),
    close: () => socket.close(),
  };
}

/** Laptops in tests go away this long after they go quiet, rather than the real 25 seconds. */
export const TEST_GRACE_MS = 300;

/**
 * A LANDrop on a laptop, on this machine's loopback, finding the others on the same `bus` as if by Bonjour. Every
 * connection from 127.0.0.1 is its own window.
 */
export async function laptop(
  bus: ReturnType<typeof fakeDiscovery.bus>,
  name: string,
  dir?: string,
  networkId = "home",
  // `lounge`: its owner turned the Wi-Fi Lounge on (Settings → Wi-Fi Lounge), which is off until then.
  { lounge, ...options }: Partial<AppOptions> & { bluetooth?: Radio; broadcast?: Broadcaster; lounge?: boolean } = {},
) {
  const dataDir = dir ?? (await mkdtemp(join(tmpdir(), "landrop-laptop-")));
  const contacts = await ContactsStore.open(dataDir);
  if (lounge) contacts.setLoungeOn(true);
  const discovery = fakeDiscovery(bus);
  const app = await buildApp({ dataDir: join(dataDir, "networks", networkId), networkId, isHost: () => true, paired: { contacts, discovery, bluetooth: options.bluetooth, broadcast: options.broadcast }, scanNetwork: async () => [], peerGraceMs: TEST_GRACE_MS, ...options });
  await app.listen({ host: "127.0.0.1", port: 0 });
  const base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  const window = await connect(base, name);
  return {
    name,
    base,
    dataDir,
    app,
    contacts,
    discovery,
    window,
    id: contacts.identity().id,
    async close() {
      window.close();
      await app.close();
      await discovery.stop();
      contacts.close();
    },
  };
}
export type Laptop = Awaited<ReturnType<typeof laptop>>;

/** Two laptops that paired earlier: each already keeps the other. */
export function pairDirectly(a: Laptop, b: Laptop) {
  a.contacts.add({ id: b.id, name: b.name, publicKey: b.contacts.identity().publicKey, url: b.base });
  b.contacts.add({ id: a.id, name: a.name, publicKey: a.contacts.identity().publicKey, url: a.base });
}

/**
 * A Wi-Fi where LANDrops ask who's there by broadcast, on this machine: an ask reaches every other laptop on the
 * bus, and each answers with its port, as on a real Wi-Fi.
 */
export function fakeBroadcast() {
  const members = new Set<{ port: () => number | undefined; found: (url: string) => void }>();
  const asked: number[] = [];
  const broadcaster: Broadcaster = (options) => {
    members.add(options);
    return {
      ask() {
        asked.push(Date.now());
        for (const other of members) {
          const port = other !== options && other.port();
          if (port) options.found(`http://127.0.0.1:${port}`);
        }
      },
      close: () => void members.delete(options),
    };
  };
  return { broadcaster, asked };
}
