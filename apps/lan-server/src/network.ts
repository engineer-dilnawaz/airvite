import { execFile } from "node:child_process";
import dgram from "node:dgram";
import { lookupService } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { routes, type NetworkDevice, type NetworkDeviceKind } from "@landrop/protocol";
import { bonjourNames, knockTcp, netbiosNames } from "./names.js";

/** Larger networks are only scanned around this machine, so a scan stays a few hundred packets. */
const MAX_SCAN_HOSTS = 1024;
/** How long devices get to answer the knock before the neighbour table is read. */
const ANSWER_MS = 1500;
const NAME_TIMEOUT_MS = 1500;
/** How long a knock waits: a device on the Wi-Fi accepts or refuses within milliseconds. */
const KNOCK_MS = 700;

/**
 * Finds the devices on this machine's networks the way "who's on my Wi-Fi" apps do, without the
 * router's password: knock on every address so the system learns who is there, then read its
 * neighbour (ARP) table. Names come from the system resolver, which asks the router's DNS and,
 * on macOS, Bonjour; many phones announce neither, and they appear by address alone.
 */
/** A scanned device with its hardware address, which the host keeps to itself. */
export type ScannedDevice = NetworkDevice & { mac?: string };

export async function scanNetwork(port: number, test = false): Promise<ScannedDevice[]> {
  const subnets = localSubnets();
  const own = new Set(subnets.map((s) => s.address));
  const hosts = subnets.flatMap(hostsOf).filter((a) => !own.has(a));
  const gateway = readRoutes().then(parseGateway);
  // The LANDrop app on macOS is shown an empty table (see neighboursReadable), so there it asks every address instead.
  if (!(await neighboursReadable())) return discover(hosts, port, await gateway, test);
  await knock(hosts);
  const found = parseNeighbours(await readNeighbours()).filter((n) => !own.has(n.address) && subnets.some((s) => inSubnet(n.address, s)));
  return describe(found, port, await gateway, false, undefined, test);
}

/**
 * Finds devices without the system's table: anything that answers a knock on LANDrop's port (even
 * by refusing it), Bonjour or NetBIOS is there. Hardware addresses stay unknown this way.
 */
async function discover(hosts: string[], port: number, gateway: string | undefined, test: boolean): Promise<ScannedDevice[]> {
  const [knocked, bonjour, netbios] = await Promise.all([
    knockTcp(hosts, port, KNOCK_MS),
    bonjourNames(hosts, NAME_TIMEOUT_MS),
    netbiosNames(hosts, NAME_TIMEOUT_MS),
  ]);
  // The router often ignores knocks, but its address is known from the routing table.
  const found = hosts.filter((a) => a === gateway || knocked.has(a) || bonjour.has(a) || netbios.has(a)).map((address) => ({ address }));
  return describe(found, port, gateway, true, { bonjour, netbios, open: new Set([...knocked].filter(([, r]) => r === "open").map(([a]) => a)) }, test);
}

/**
 * Names, kinds and LANDrop answers for found devices. Devices' own answers first (Bonjour, then
 * Windows' NetBIOS), then whatever the router calls them; all asked at once, so names add no time
 * beyond the slowest single answer. `known` reuses what discovery already heard.
 */
async function describe(
  found: { address: string; mac?: string }[],
  port: number,
  gateway: string | undefined,
  discovered: boolean,
  known?: { bonjour: Map<string, string>; netbios: Map<string, string>; open: Set<string> },
  test = false,
): Promise<ScannedDevice[]> {
  const addresses = found.map((n) => n.address);
  const answers = known
    ? Promise.resolve([known.bonjour, known.netbios] as const)
    : Promise.all([bonjourNames(addresses, NAME_TIMEOUT_MS), netbiosNames(addresses, NAME_TIMEOUT_MS)]);
  return Promise.all(
    found.map(async ({ address, mac }) => {
      // A knock that wasn't accepted means nothing listens on LANDrop's port, so there's no LANDrop to ask.
      const ask = !discovered || known!.open.has(address);
      const [routerName, landrop, [bonjour, netbios]] = await Promise.all([nameOf(address), ask ? probeLanDrop(address, port, undefined, test) : undefined, answers]);
      const name = bonjour.get(address) ?? netbios.get(address) ?? routerName;
      // What a LANDrop says it is beats a guess from its name or address.
      const kind = landrop ? (landrop.phone ? "phone" : "computer") : kindOf({ address, mac, name }, gateway);
      return { address, mac, name, kind, landrop: landrop && { name: landrop.name, url: landrop.url, ...(landrop.id && { id: landrop.id }) } };
    }),
  );
}

/**
 * Whether another computer at this address is running LANDrop on the same port, and its name.
 * Only `ok` and `host` of the health answer are needed, which every released version sends; `id` comes with pairing.
 */
export async function probeLanDrop(address: string, port: number, timeoutMs = 1000, test = false): Promise<{ name: string; url: string; id?: string; phone?: true } | undefined> {
  const url = `http://${address}:${port}`;
  try {
    const res = await fetch(url + routes.health, { redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
    const body = (await res.json()) as { ok?: unknown; host?: unknown; id?: unknown; kind?: unknown; test?: unknown };
    if (body.ok !== true || typeof body.host !== "string") return undefined;
    // A test build (AirVite Test, the dev app) and a real one aren't AirVites to each other.
    if ((body.test === true) !== test) return undefined;
    // The Android app says it's a phone: it serves no page to open, only messages.
    return { name: body.host.replace(/\.local$/, ""), url, ...(typeof body.id === "string" && { id: body.id }), ...(body.kind === "phone" && { phone: true as const }) };
  } catch {
    return undefined; // nothing listening, not AirVite, or too slow
  }
}

/**
 * What a device probably is. The router can't be asked without its password, so this goes by what
 * the scan sees: the router's own address, a name that gives it away, or a private hardware address,
 * which iPhones and Android phones use on every Wi-Fi by default (computers rarely do).
 */
export function kindOf(
  { address, mac, name }: { address: string; mac?: string; name?: string },
  gateway: string | undefined,
): NetworkDeviceKind | undefined {
  if (address === gateway) return "router";
  if (name && /iphone|ipad|android|galaxy|pixel|redmi|xiaomi|oneplus|oppo|vivo|realme|huawei|phone|tablet/i.test(name)) return "phone";
  if (name && /mac|imac|desktop-|laptop-|pc\b|windows|thinkpad|surface/i.test(name)) return "computer";
  // The "locally administered" bit marks an address the device made up rather than the one it was built with.
  if (mac && parseInt(mac.split(":")[0], 16) & 2) return "phone";
  return undefined;
}

interface Subnet {
  address: string;
  netmask: string;
}

function localSubnets(): Subnet[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((n) => n && n.family === "IPv4" && !n.internal)
    .map((n) => ({ address: n!.address, netmask: n!.netmask }));
}

const toInt = (ip: string) => ip.split(".").reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
const toIp = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");

export function inSubnet(ip: string, { address, netmask }: Subnet): boolean {
  const mask = toInt(netmask);
  return ((toInt(ip) & mask) >>> 0) === ((toInt(address) & mask) >>> 0);
}

/** Every host address in the subnet, or the /24 around this machine when the subnet is huge. */
export function hostsOf({ address, netmask }: Subnet): string[] {
  let mask = toInt(netmask);
  if (~mask >>> 0 >= MAX_SCAN_HOSTS) mask = 0xffffff00;
  const network = (toInt(address) & mask) >>> 0;
  const broadcast = (network | ~mask) >>> 0;
  const hosts: string[] = [];
  for (let n = network + 1; n < broadcast; n++) hosts.push(toIp(n));
  return hosts;
}

/** An empty UDP packet to each address makes the system resolve its hardware address; whether anything answers doesn't matter. */
async function knock(hosts: string[]): Promise<void> {
  const socket = dgram.createSocket("udp4");
  socket.on("error", () => {}); // unreachable hosts are expected
  for (const host of hosts) socket.send(Buffer.alloc(0), 9, host, () => {}); // port 9: "discard"
  await new Promise((resolve) => setTimeout(resolve, ANSWER_MS));
  socket.close();
}

/**
 * Whether the system lets LANDrop read its table of nearby devices. A Mac app without Local Network
 * access gets an empty table (not an error); a readable one always lists at least the router.
 */
export async function neighboursReadable(): Promise<boolean> {
  return (await readNeighbours()).trim() !== "";
}

/** The hardware (MAC) address the system has seen for a nearby IPv4 address, if any. */
export async function hardwareAddressOf(address: string): Promise<string | undefined> {
  return parseNeighbours(await readNeighbours()).find((n) => n.address === address)?.mac;
}

async function readNeighbours(): Promise<string> {
  if (process.platform === "linux") return readFile("/proc/net/arp", "utf8").catch(() => "");
  const args = process.platform === "win32" ? ["-a"] : ["-an"];
  return new Promise((resolve) => execFile("arp", args, { timeout: 5000 }, (_err, stdout) => resolve(stdout ?? "")));
}

/**
 * The devices in a neighbour table, from `arp -an` (macOS), `arp -a` (Windows) or /proc/net/arp
 * (Linux): one address and hardware address per line. Addresses that haven't answered,
 * broadcast and multicast entries are skipped.
 */
export function parseNeighbours(table: string): { address: string; mac: string }[] {
  const seen = new Map<string, string>();
  for (const line of table.split("\n")) {
    const address = line.match(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/)?.[1];
    const mac = line.match(/\b([0-9a-f]{1,2}(?:[:-][0-9a-f]{1,2}){5})\b/i)?.[1]?.toLowerCase().replace(/-/g, ":");
    if (!address || !mac || seen.has(address)) continue;
    const first = parseInt(mac.split(":")[0], 16);
    // 00:00:00:00:00:00 is Linux's "incomplete"; an odd first byte is multicast or broadcast.
    if (/^0{1,2}(:0{1,2}){5}$/.test(mac) || first & 1) continue;
    seen.set(address, mac);
  }
  return [...seen].map(([address, mac]) => ({ address, mac }));
}

async function nameOf(address: string): Promise<string | undefined> {
  const timeout = new Promise<undefined>((resolve) => setTimeout(resolve, NAME_TIMEOUT_MS));
  const lookup = lookupService(address, 0).then(
    ({ hostname }) => (hostname === address ? undefined : hostname.replace(/\.(local|lan|home)\.?$/i, "")),
    () => undefined,
  );
  return Promise.race([lookup, timeout]);
}

/** The router's address as last read: at start and on every network check (every 10 s while hosting). */
let lastGateway: string | undefined;
export const routerAddress = () => lastGateway;

/** The network this machine is on: its router's address, and its hardware address when that can be read. */
export interface Network {
  /** The router's IP address. Many routers share the common ones (192.168.0.1), so alone it can't tell networks apart. */
  gateway: string;
  /**
   * The router's hardware (MAC) address, unique to it, so the same Wi-Fi is recognised however
   * addresses are handed out. Unreadable when macOS hasn't given LANDrop Local Network access.
   */
  router?: string;
}

/**
 * Which network this machine is on, read from its router. Reading it needs no location permission
 * (which macOS requires for Wi-Fi names). Undefined when there's no network at all.
 */
export async function currentNetwork(): Promise<Network | undefined> {
  const gateway = parseGateway(await readRoutes());
  lastGateway = gateway;
  if (!gateway) return undefined;
  let mac = await hardwareAddressOf(gateway);
  if (!mac) {
    await knock([gateway]);
    mac = await hardwareAddressOf(gateway);
  }
  return { gateway, router: mac };
}

async function readRoutes(): Promise<string> {
  if (process.platform === "linux") return readFile("/proc/net/route", "utf8").catch(() => "");
  const [command, args] = process.platform === "win32" ? ["route", ["print", "-4", "0.0.0.0"]] : ["route", ["-n", "get", "default"]];
  return new Promise((resolve) => execFile(command, args, { timeout: 5000 }, (_err, stdout) => resolve(stdout ?? "")));
}

/**
 * The default gateway (router) in `route -n get default` (macOS), `route print -4 0.0.0.0` (Windows)
 * or /proc/net/route (Linux, where addresses are little-endian hex).
 */
export function parseGateway(routes: string): string | undefined {
  const ip = String.raw`(\d{1,3}(?:\.\d{1,3}){3})`;
  const mac = routes.match(new RegExp(String.raw`gateway:\s*${ip}`));
  if (mac) return mac[1];
  const windows = routes.match(new RegExp(String.raw`^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+${ip}`, "m"));
  if (windows) return windows[1];
  const linux = routes.match(/^\S+\t00000000\t([0-9A-F]{8})\t/im);
  if (linux && linux[1] !== "00000000") {
    const n = parseInt(linux[1], 16);
    return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24].join(".");
  }
  return undefined;
}
