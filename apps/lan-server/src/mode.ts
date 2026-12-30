import { execFile } from "node:child_process";
import type { NetworkInterfaceInfo } from "node:os";
import { inSubnet } from "./network.js";

/**
 * How this computer is connected, for the connection journal, the website's device header and Restore connection's
 * check: Wi-Fi (and its name when the system tells it), Ethernet, a VPN, and the address others reach it at.
 */
export interface Mode {
  /** On Wi-Fi: its name when known, else true. */
  wifi?: string | true;
  ethernet: boolean;
  /** The VPN tunnel's adapter, while one carries an address. */
  vpn?: string;
  /** The address others on the Wi-Fi reach this computer at, its adapter and its network's mask. */
  address?: string;
  iface?: string;
  netmask?: string;
}

/** Tunnels a VPN brings up (as app.ts vpnAdapter): only counted while they carry an IPv4 address. */
const VPN_ADAPTER = /^utun|^tun\d|^ppp|^wg\d|^tap\d|ipsec|wireguard|tailscale|zerotier|nordlynx|proton|mullvad|openvpn|anyconnect|globalprotect|forticlient|vpn/i;
/** Adapters other devices can't reach. */
const VIRTUAL_ADAPTER = /vethernet|hyper-v|wsl|virtualbox|vboxnet|vmware|vmnet|docker|bridge|utun|tun\d|tap|ppp|ipsec|zerotier|tailscale|wireguard|vpn|bluetooth|awdl|llw|anpi/i;
/** Windows names its adapters by kind ("Wi-Fi", "Ethernet 2"). */
const WIFI_NAME = /wi-?fi|wireless|wlan|802\.11/i;
const ETHERNET_NAME = /ethernet|^eth\d|^enp|^eno/i;

const usable = (n: NetworkInterfaceInfo) => n.family === "IPv4" && !n.internal && !n.address.startsWith("169.254.");

/**
 * The mode from the system's interfaces. `wifiPorts`: the adapters macOS calls Wi-Fi (networksetup), where names
 * don't tell; `wifiName` the Wi-Fi's name when known; `gateway` the router, whose network's address goes first.
 */
export function readMode(
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>,
  { wifiName, wifiPorts, gateway }: { wifiName?: string; wifiPorts?: Set<string>; gateway?: string } = {},
): Mode {
  const up = Object.entries(interfaces).flatMap(([name, nets]) => (nets ?? []).filter(usable).map((net) => ({ name, net })));
  const isWifi = (name: string) => wifiPorts?.has(name) || WIFI_NAME.test(name);
  const vpn = up.find(({ name }) => VPN_ADAPTER.test(name))?.name;
  const real = up.filter(({ name }) => !VIRTUAL_ADAPTER.test(name));
  const wifiUp = real.some(({ name }) => isWifi(name));
  // An adapter that isn't Wi-Fi: Ethernet by its name, or on a Mac any real one networksetup doesn't call Wi-Fi.
  const ethernet = real.some(({ name }) => !isWifi(name) && (ETHERNET_NAME.test(name) || (wifiPorts !== undefined && /^en\d/.test(name))));
  const rank = ({ name, net }: (typeof up)[number]) => (VPN_ADAPTER.test(name) ? 2 : gateway && inSubnet(gateway, net) ? 0 : VIRTUAL_ADAPTER.test(name) ? 2 : 1);
  const best = [...up].sort((a, b) => rank(a) - rank(b))[0];
  return {
    ...((wifiUp || wifiName) && { wifi: wifiName || true }),
    ethernet,
    ...(vpn && { vpn }),
    ...(best && { address: best.net.address, iface: best.name, netmask: best.net.netmask }),
  };
}

/** One line for the journal: `Wi-Fi "Home" · Ethernet off · VPN on (utun3) · 192.168.1.5 (en0)`. At most 160 characters. */
export function modeLine(mode: Mode): string {
  const wifi = mode.wifi === undefined ? "Wi-Fi off" : mode.wifi === true ? "Wi-Fi" : `Wi-Fi "${mode.wifi}"`;
  const parts = [
    wifi,
    `Ethernet ${mode.ethernet ? "on" : "off"}`,
    mode.vpn ? `VPN on (${mode.vpn})` : "VPN off",
    mode.address ? `${mode.address} (${mode.iface})` : "no local address",
  ];
  return parts.join(" · ").slice(0, 160);
}

/** Something about how a device is connected that likely stops it reaching the others. */
export type Blocker =
  | { kind: "vpn"; adapter: string }
  | { kind: "offline" }
  | { kind: "no-address" }
  | { kind: "different-network"; name: string; address: string };

/**
 * What to fix before Restore connection is worth running: a VPN on, no Wi-Fi or Ethernet, no local address, or (for a
 * chat's device) its last known address outside this computer's network. Empty when nothing stands out.
 */
export function blockersOf(mode: Mode, other?: { name: string; address?: string }): Blocker[] {
  const out: Blocker[] = [];
  if (mode.vpn) out.push({ kind: "vpn", adapter: mode.vpn });
  if (mode.wifi === undefined && !mode.ethernet) out.push({ kind: "offline" });
  if (!mode.address) out.push({ kind: "no-address" });
  else if (other?.address && /^\d+\.\d+\.\d+\.\d+$/.test(other.address) && mode.netmask && !inSubnet(other.address, { address: mode.address, netmask: mode.netmask })) {
    out.push({ kind: "different-network", name: other.name, address: other.address });
  }
  return out;
}

/** What a blocker is called in the journal. */
export const blockerLine = (b: Blocker) =>
  b.kind === "vpn" ? `VPN on (${b.adapter})` : b.kind === "offline" ? "no Wi-Fi or Ethernet" : b.kind === "no-address" ? "no local address" : `${b.name} last at ${b.address}, another network`;

let macPorts: Promise<Set<string> | undefined> | undefined;
/** The adapters macOS calls Wi-Fi, read once (networksetup); undefined elsewhere or when it can't be read. */
export function wifiPorts(): Promise<Set<string> | undefined> {
  if (process.platform !== "darwin") return Promise.resolve(undefined);
  macPorts ??= new Promise((resolve) =>
    execFile("networksetup", ["-listallhardwareports"], { timeout: 3_000 }, (err, stdout) => {
      if (err) return resolve(undefined);
      const ports = new Set<string>();
      for (const block of String(stdout).split(/\n\s*\n/)) if (/Hardware Port: (Wi-Fi|AirPort)/i.test(block)) {
        const device = block.match(/Device: (\S+)/)?.[1];
        if (device) ports.add(device);
      }
      resolve(ports);
    }),
  );
  return macPorts;
}

let current: Mode | undefined;
let currentLine: string | undefined;

/** This computer's mode as last read (startHost reads it on start and on each network change); undefined before. */
export const currentMode = () => current;

/** Takes in a fresh reading; true when it changed, which `onChange` hears once with its line. */
export function noteMode(mode: Mode, onChange: (line: string) => void): boolean {
  current = mode;
  const line = modeLine(mode);
  if (line === currentLine) return false;
  currentLine = line;
  onChange(line);
  return true;
}
