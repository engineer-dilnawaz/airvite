import { Bonjour, type Service } from "bonjour-service";

/** What a LANDrop says about itself on the Wi-Fi. */
export interface Announcement {
  id: string;
  name: string;
  port: number;
  /** Its protocol version, so a pairing with an older one is refused with a reason. */
  v: number;
  /** When its owner last set their photo; absent when there's none. */
  a?: number;
  /** The id its own window draws its default face from, so others draw the same one. */
  f?: string;
}

/** Another LANDrop heard on the Wi-Fi, and where it answers now. */
export interface Seen {
  id: string;
  name: string;
  url: string;
  v: number;
  a?: number;
  f?: string;
  /** "phone" when it's the Android app; laptops announce none. */
  k?: "phone";
  /** It stopped announcing: quit, or left the Wi-Fi. */
  gone?: true;
}

/**
 * How LANDrops find each other by who they are rather than where they are: each announces its id, and hears the
 * others'. Announcing again (a new port, a new name) replaces the last announcement.
 */
export interface Discovery {
  announce(info: Announcement): void;
  /** Called for each other LANDrop heard, now and whenever it's heard again; returns a way to stop listening. */
  onSeen(listener: (device: Seen) => void): () => void;
  /** Drops one that stopped answering without a goodbye, so it's heard as new when it announces again. */
  forget(id: string): void;
  /** Restore connection: announces this computer again and listens afresh, as if just started. */
  refresh?(): void;
  stop(): Promise<void>;
}

/** Bonjour service types: test builds (AirVite Test, the dev app) announce and look for their own, never the real one. */
const SERVICE_TYPE = "landrop";
const TEST_SERVICE_TYPE = "airvite-test";

/** Bonjour (mDNS), which macOS, Windows and Android all speak. */
export function bonjourDiscovery(test = false): Discovery {
  const type = test ? TEST_SERVICE_TYPE : SERVICE_TYPE;
  // A reply sent as the network changes (joining a hotspot, Wi-Fi dropping) can fail with EADDRNOTAVAIL: the address it
  // was for is gone. The library throws that by default, which crashed the app; the next announcement goes out anyway.
  const bonjour = new Bonjour({}, () => {});
  let mine: string | undefined;
  let published: Service | undefined;
  let last: string | undefined;
  const listeners = new Set<(d: Seen) => void>();
  const heard = (service: Service) => {
    const txt = (service.txt ?? {}) as Record<string, string>;
    const address = service.addresses?.find((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a));
    if (!txt.id || txt.id === mine || !address) return;
    const seen: Seen = { id: txt.id, name: txt.name ?? service.name, url: `http://${address}:${service.port}`, v: Number(txt.v) || 0, ...(Number(txt.a) > 0 && { a: Number(txt.a) }), ...(txt.f && { f: txt.f }), ...(txt.k === "phone" && { k: "phone" as const }) };
    for (const listener of listeners) listener(seen);
  };
  const browse = () => {
    const found = bonjour.find({ type }, heard);
    found.on("txt-update", heard);
    found.on("down", (service: Service) => {
      const txt = (service.txt ?? {}) as Record<string, string>;
      if (!txt.id || txt.id === mine) return;
      for (const listener of listeners) listener({ id: txt.id, name: txt.name ?? service.name, url: "", v: Number(txt.v) || 0, gone: true });
    });
    return found;
  };
  let browser = browse();
  return {
    announce({ id, name, port, v, a, f }) {
      // The same announcement again changes nothing; publishing anew would send a goodbye first.
      const key = JSON.stringify([id, name, port, v, a, f]);
      if (published && key === last) return;
      last = key;
      mine = id;
      published?.stop?.();
      // The service name must be unique on the Wi-Fi; the id is, and the person's name travels in TXT. So no probe
      // first: probing takes ~750 ms, and a rename in that time had the replaced announcement go out after all,
      // and the new one stop on finding it ("Service name is already in use"), leaving a stale name or none.
      // A host name of its own: by default it's the computer's, and answering for that beside the system's own
      // responder makes macOS think another computer has its name, rename itself and put up an alert each time.
      const host = `landrop-${id.slice(0, 12).replace(/[^a-z0-9-]/gi, "")}.local`;
      published = bonjour.publish({ name: `LANDrop ${id.slice(0, 12)}`, type, port, host, txt: { id, name, v: String(v), ...(a && { a: String(a) }), ...(f && { f }) }, probe: false });
    },
    onSeen(listener) {
      listeners.add(listener);
      for (const service of browser.services) heard(service);
      return () => listeners.delete(listener);
    },
    refresh() {
      // The same announcement goes out anew (a goodbye first), and every LANDrop around is asked again.
      const again = last && (JSON.parse(last) as [string, string, number, number, number | undefined, string | undefined]);
      last = undefined;
      if (again) this.announce({ id: again[0], name: again[1], port: again[2], v: again[3], a: again[4], f: again[5] });
      browser.stop();
      browser = browse();
    },
    forget(id) {
      // Bonjour keeps a service until its goodbye, and reports it again only if its announcement changed: one back
      // just as it was says nothing new. A fresh look starts from nothing and asks again, so it's heard once back.
      if (!browser.services.some((s) => (s.txt as Record<string, string> | undefined)?.id === id)) return;
      browser.stop();
      browser = browse();
    },
    async stop() {
      listeners.clear();
      browser.stop();
      await new Promise<void>((resolve) => bonjour.unpublishAll(() => resolve()));
      bonjour.destroy();
    },
  };
}

type Bus = Set<{ id?: string; last?: Seen; hear: (d: Seen) => void }>;

/** For tests: LANDrops on one bus hear each other at 127.0.0.1, at once, without any network. */
export function fakeDiscovery(bus: Bus): Discovery & { seen(device: Seen): void } {
  const listeners = new Set<(d: Seen) => void>();
  const me: { id?: string; last?: Seen; hear: (d: Seen) => void } = { hear: (d) => listeners.forEach((l) => l(d)) };
  bus.add(me);
  return {
    announce({ id, name, port, v, a, f }) {
      me.id = id;
      me.last = { id, name, url: `http://127.0.0.1:${port}`, v, ...(a && { a }), ...(f && { f }) };
      for (const other of bus) if (other !== me && other.id !== id) other.hear(me.last);
    },
    onSeen(listener) {
      listeners.add(listener);
      for (const other of bus) if (other !== me && other.last && other.id !== me.id) listener(other.last);
      return () => listeners.delete(listener);
    },
    seen: (device) => me.hear(device),
    // Nothing to forget: the bus keeps no list, so a device back is always heard.
    forget() {},
    async stop() {
      listeners.clear();
      bus.delete(me);
      if (me.last) for (const other of bus) other.hear({ ...me.last, gone: true });
    },
  };
}
fakeDiscovery.bus = (): Bus => new Set();
