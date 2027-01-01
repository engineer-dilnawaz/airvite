import { broadcastFinder } from "./broadcast.js";
import type { Radio } from "./bluetooth.js";
import { existsSync } from "node:fs";
import { rename } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import type { Device } from "@landrop/protocol";
import { buildApp, type AppOptions } from "./app.js";
import { ContactsStore } from "./contacts.js";
import { bonjourDiscovery, type Discovery } from "./discovery.js";
import { currentNetwork, type Network } from "./network.js";
import { netSettler, type NetState } from "./net-state.js";
import { connectionJournal, journal } from "./journal.js";
import { noteMode, readMode, wifiPorts } from "./mode.js";
import { room } from "./space.js";
import { cleanStart, clearLoungesOnce, clearPastLounges, freshStart, wipeContent } from "./reset.js";
import { listWifis, NO_NETWORK, noteNetwork, pastLounge, readWifiName as readSystemWifiName, sayInPastLounge } from "./wifis.js";

/** How often the host looks whether this computer has moved to another network: soon enough to feel instant, as on the phones. */
const NETWORK_CHECK_MS = 3_000;
/**
 * Reading the router takes two system commands, so a look only compares this computer's own addresses, which costs
 * nothing, and reads the router when they changed. Two Wi-Fis can hand out the same address, so it's read this often
 * anyway.
 */
const ROUTER_CHECK_MS = 120_000;

/** This computer's IPv4 addresses on each interface: different on almost every move to another network. */
const ownAddresses = () =>
  Object.entries(networkInterfaces())
    .flatMap(([name, list]) => (list ?? []).filter((n) => n.family === "IPv4" && !n.internal).map((n) => `${name}=${n.address}/${n.netmask}`))
    .sort()
    .join(",");

type HostOptions = Omit<AppOptions, "dataDir" | "paired" | "wifis"> & {
  /** How this laptop finds its paired devices; Bonjour unless a test gives its own. */
  discovery?: Discovery;
  /** Bluetooth, through the helper app built for this computer; none where there isn't one. */
  bluetooth?: Radio;
  /** Asks the Wi-Fi who runs LANDrop where Bonjour isn't heard (see BROADCAST_PORT): the apps, not tests. */
  broadcast?: boolean;
  /** Each network's history is kept in its own folder under here. */
  dataDir: string;
  port: number;
  readNetwork?: () => Promise<Network | undefined>;
  /** The Wi-Fi's name, where the system tells it; only read with the real network reader unless a test gives its own. */
  readWifiName?: () => Promise<string | undefined>;
  checkMs?: number;
  onNetworkChange?: (networkId: string) => void;
  /** What the host's own window shows about this computer's network: its server stays up on localhost, so it can't tell by itself. */
  onNetworkState?: (state: NetState) => void;
  /** The host app's own files that a clean start clears too (its settings, clipboard history). */
  extraResetFiles?: string[];
  /** Keeps the connection journal on disk under `dataDir` (the apps); without it, lines stay in memory (tests). */
  journal?: boolean;
  /** Called when this start cleared an older LANDrop's data, so the app can tell its user once. */
  onReset?: () => void;
  /** The host app's own content (absolute paths) the one-time fresh start deletes too: its clipboard history. */
  freshStartPaths?: string[];
  /** Whether the disk is too full to take more, as it changes (space.ts `room`): the host's window says so until there's room. */
  onDiskFull?: (full: boolean) => void;
};

/**
 * Runs LANDrop with a separate history for each network, so chats and files from home stay at
 * home when the computer joins another Wi-Fi, and come back when it returns. When the network
 * changes, the server restarts on the same port with that network's history; devices reconnect
 * on their own.
 */
export async function startHost({
  dataDir,
  port,
  readNetwork = currentNetwork,
  readWifiName = readNetwork === currentNetwork ? readSystemWifiName : async () => undefined,
  checkMs = NETWORK_CHECK_MS,
  onNetworkChange,
  onNetworkState,
  extraResetFiles = [],
  onReset,
  freshStartPaths = [],
  test = false,
  discovery = bonjourDiscovery(test),
  bluetooth,
  broadcast = false,
  journal: keepJournal = false,
  onDiskFull,
  ...options
}: HostOptions) {
  room.onChange = onDiskFull;
  let resetNote = await cleanStart(dataDir, extraResetFiles);
  // The connection journal, kept at the data folder's root: one for this computer, whatever network it's on.
  if (keepJournal) await connectionJournal.open(dataDir);
  if (resetNote) onReset?.();
  // Once for AirVite: chats and files go, settings and paired devices stay (see DATA_GENERATION).
  await freshStart(dataDir, freshStartPaths);
  // Once, as the Lounge became off until turned on: what it kept goes, on every Wi-Fi (see clearLoungesOnce).
  await clearLoungesOnce(dataDir);
  const takeResetNote = () => {
    const take = resetNote;
    resetNote = false;
    return take;
  };
  // Paired devices and their chats aren't any one network's: kept open while the networks' histories come and go.
  let contacts = await ContactsStore.open(dataDir, options.onStorageProblem);
  const paired = { contacts, discovery, bluetooth, ...(broadcast && { broadcast: broadcastFinder }) };
  let network = await readNetwork();
  let current = network ? idOf(network) : NO_NETWORK;
  const settler = netSettler(network && current, (state) => onNetworkState?.(state));
  /** How this computer is connected (Wi-Fi, Ethernet, VPN, its address): read again on each change, journaled when it differs. */
  let vpnWas: string | undefined;
  const readModeNow = async () => {
    try {
      const [name, ports] = await Promise.all([readWifiName().catch(() => undefined), wifiPorts()]);
      const mode = readMode(networkInterfaces(), { wifiName: name, wifiPorts: ports, gateway: network?.gateway });
      noteMode(mode, (line) => {
        journal(`mode: ${line}`);
        if (mode.vpn && !vpnWas) journal("⚠ VPN on: other devices may not see this computer");
        vpnWas = mode.vpn;
      });
    } catch {
      // Never into the app.
    }
  };
  const open = async (id: string) => {
    if (network) await adoptHistoryByAddress(dataDir, network);
    const folder = join(dataDir, "networks", id);
    // Other Wi-Fis' Lounges are read from their folders, read only, for this computer's own window.
    const wifis = {
      list: () => listWifis(dataDir, id),
      lounge: (other: string) => pastLounge(dataDir, id, other),
      say: (other: string, from: Device, text: string, replyToId?: string) => sayInPastLounge(dataDir, id, other, from, text, replyToId),
    };
    // Off every Wi-Fi (or between two), the Lounge's words wait to be handed over.
    const online = () => settler.state() === "local";
    const app = await buildApp({ ...options, test, dataDir: folder, networkId: id, paired, takeResetNote, wifis, online, rereadNetwork: () => lookNow() });
    try {
      await app.listen({ host: "0.0.0.0", port });
    } catch (err) {
      journal(`server can't take port ${port}: ${(err as Error).message}`, true);
      throw err;
    }
    journal(`server on port ${port} · network ${id === NO_NETWORK ? "none" : id}`);
    void readModeNow();
    // Its name is read after the server is up, so a slow answer never holds it back.
    if (id !== NO_NETWORK) {
      const gateway = network?.gateway;
      void readWifiName()
        .catch(() => undefined)
        .then((name) => noteNetwork(folder, { gateway, name }));
    }
    return app;
  };
  // Undefined only if reopening after a network change failed; the next check tries again.
  let app: Awaited<ReturnType<typeof open>> | undefined = await open(current);

  let switching: Promise<void> | undefined;
  /** No network was seen since the last one: coming back to the same one is still news to the paired devices. */
  let lost = false;
  const check = async (moved: boolean) => {
    const seen = await readNetwork();
    void readModeNow();
    // Briefly losing Wi-Fi isn't joining another network; wait to see where the computer ends up.
    if (!seen) {
      if (!lost) journal("network: lost (no router)", true);
      settler.seen(undefined);
      lost = true;
      // The addresses may come back before the router does: it's read again at the next look, not minutes later.
      addresses = "";
      return;
    }
    // Nor is a moment when the router's hardware address can't be read, while its address is unchanged.
    const sameRouter = !seen.router && network?.router && seen.gateway === network.gateway;
    const next = sameRouter ? current : idOf(seen);
    settler.seen(next);
    if (next === current && app) {
      // Back on the same Wi-Fi, or on it at a new address: what waits goes now, and those away are tried at once.
      if (lost || moved) {
        journal(`network: ${lost ? "back on" : "new address on"} ${current} · ${ownAddresses() || "no addresses"}`);
        app.networkBack();
      }
      lost = false;
      return;
    }
    lost = false;
    // When this computer was last on the network it leaves, for the list of other Wi-Fis.
    if (current !== NO_NETWORK) await noteNetwork(join(dataDir, "networks", current));
    journal(`network: moved from ${current} to ${next} · ${ownAddresses() || "no addresses"}`, true);
    await app?.close();
    app = undefined;
    network = seen;
    app = await open(next);
    current = next;
    onNetworkChange?.(current);
  };
  let addresses = ownAddresses();
  let routerReadAt = Date.now();
  const timer = setInterval(() => {
    // A look still going takes the next one's place; addresses that moved meanwhile are seen at the one after.
    if (switching) return;
    let moved = false;
    // A reader a test gives is read every time; the real one only when the addresses moved, or a while has passed.
    if (readNetwork === currentNetwork) {
      const now = ownAddresses();
      if (now === addresses && Date.now() - routerReadAt < ROUTER_CHECK_MS) return;
      moved = now !== addresses;
      addresses = now;
      routerReadAt = Date.now();
    }
    switching = check(moved)
      .catch((err) => console.error("AirVite couldn't switch to the new network's history:", err))
      .finally(() => (switching = undefined));
  }, checkMs);
  timer.unref();
  /** Looks at the network now (Restore connection), after any look already going. */
  const lookNow = async () => {
    await switching;
    switching = check(true)
      .catch((err) => console.error("AirVite couldn't switch to the new network's history:", err))
      .finally(() => (switching = undefined));
    // A switch reopens the server, whose closing waits for the Restore request asking: not waited for past a moment.
    const look = switching;
    await Promise.race([look, new Promise((resolve) => setTimeout(resolve, 3_000).unref())]);
  };

  return {
    networkId: () => current,
    /** Reads this Wi-Fi's name again, as after the user lets the system tell it. */
    async readWifiName() {
      if (current === NO_NETWORK) return;
      const name = await readWifiName().catch(() => undefined);
      await noteNetwork(join(dataDir, "networks", current), { gateway: network?.gateway, name });
    },
    networkState: settler.state,
    /** Settings → Storage → Clear Wi-Fi Lounge now: this computer's copy of the Lounge, on every Wi-Fi it has been on. */
    async clearLounge() {
      await switching;
      await app?.clearLounge();
      await clearPastLounges(dataDir, current);
    },
    /**
     * Settings → Storage → Clear all content now, while running: the server and paired chats close, the fresh start's
     * wipe runs (chats, messages, files, the Lounge, notifications, clipboard pictures shared in chats, and the host
     * app's `extraPaths`), then both open again on what's left. Settings, names, photos and paired devices stay.
     * Network checks wait meanwhile. The window reloads after.
     */
    async clearContent(extraPaths: string[] = []) {
      let done!: () => void;
      const before = switching;
      switching = new Promise<void>((resolve) => (done = resolve));
      try {
        await before;
        await app?.close();
        app = undefined;
        contacts.close();
        try {
          await wipeContent(dataDir, [...freshStartPaths, ...extraPaths]);
        } finally {
          // Whatever happened, the app comes back up on what's there.
          contacts = await ContactsStore.open(dataDir, options.onStorageProblem);
          paired.contacts = contacts;
          app = await open(current);
        }
      } finally {
        done();
        switching = undefined;
      }
    },
    /** This computer's long-term id, which its paired devices know it by: the connection journal's device id. */
    identityId: () => contacts.identity().id,
    /** This computer's name to other LANDrops; undefined while switching networks. */
    deviceName: () => app?.selfName(),
    /** Restore connection from the host app (the tray), as the window's Restore does. */
    restoreConnection: (why = "asked") => (app ? app.restoreConnection(undefined, why) : Promise.resolve({ back: [], still: [] })),
    /** A fresh link inviting a browser guest to this computer (guests.ts); undefined while switching networks or off one. */
    guestInvite: () => app?.guestInvite(),
    /** Developer mode's test data, in or out of the current Wi-Fi's history: see buildApp. */
    testData: (fill: boolean) => (app ? app.testData(fill) : Promise.reject(new Error("AirVite is switching networks; try again in a moment"))),
    async close() {
      clearInterval(timer);
      settler.close();
      await switching;
      if (current !== NO_NETWORK) await noteNetwork(join(dataDir, "networks", current));
      await app?.close();
      await discovery.stop();
      contacts.close();
    },
  };
}

/** A network's folder name: its router's hardware address, or only its address when that can't be read. */
const idOf = ({ router, gateway }: Network) => (router ?? gateway).replace(/[:.]/g, "-");

/**
 * History kept while the router's hardware address couldn't be read (macOS hadn't given Local
 * Network access) is under the router's address. Once the hardware address is known, that history
 * moves to it, so it isn't left behind, and the address alone no longer stands for this network.
 */
async function adoptHistoryByAddress(dataDir: string, network: Network): Promise<void> {
  if (!network.router) return;
  const byAddress = join(dataDir, "networks", idOf({ gateway: network.gateway }));
  const byRouter = join(dataDir, "networks", idOf(network));
  if (existsSync(byAddress) && !existsSync(byRouter)) await rename(byAddress, byRouter);
}
