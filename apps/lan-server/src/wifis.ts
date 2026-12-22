import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Device, Message, WifiNetwork } from "@landrop/protocol";
import { HttpError, readPastLounge, sayInPastLounge as sayInLounge } from "./chat.js";

/** What the host notes about each network beside its history: its name, its router's address, when last on it. */
const META_FILE = "wifi.json";
/** The folder startHost keeps history in while the computer isn't on any network. */
export const NO_NETWORK = "no-network";
/** A network folder's name: the router's hardware or IP address, dashed. Anything else is never read. */
const NETWORK_ID = /^[0-9a-z-]{1,64}$/i;

interface Meta {
  name?: string;
  gateway?: string;
  lastUsed?: number;
}

function readMeta(folder: string): Meta {
  try {
    const meta = JSON.parse(readFileSync(join(folder, META_FILE), "utf8")) as Meta;
    return typeof meta === "object" && meta ? meta : {};
  } catch {
    return {};
  }
}

/**
 * Notes that this computer is on a network now: when, its router's address, and its name once read (a name that
 * can't be read this time keeps the one read before). Never fails: a note that can't be written is skipped.
 */
export async function noteNetwork(folder: string, seen: { gateway?: string; name?: string } = {}): Promise<void> {
  const before = readMeta(folder);
  const meta: Meta = { ...before, ...(seen.gateway && { gateway: seen.gateway }), ...(seen.name && { name: seen.name }), lastUsed: Date.now() };
  await writeFile(join(folder, META_FILE), JSON.stringify(meta)).catch(() => {});
}

/** How a network is shown: its Wi-Fi's name, else its router's address, else what its folder is called. */
function describe(dataDir: string, id: string): WifiNetwork {
  const folder = join(dataDir, "networks", id);
  const meta = readMeta(folder);
  const address = typeof meta.gateway === "string" ? meta.gateway : /^\d{1,3}(-\d{1,3}){3}$/.test(id) ? id.replace(/-/g, ".") : undefined;
  const name = id === NO_NETWORK ? "No Wi-Fi" : typeof meta.name === "string" && meta.name ? meta.name : (address ?? `Wi-Fi ${id.replace(/-/g, ":")}`);
  let lastUsed = typeof meta.lastUsed === "number" ? meta.lastUsed : 0;
  if (!lastUsed) {
    try {
      lastUsed = statSync(join(folder, "landrop.db")).mtimeMs;
    } catch {}
  }
  return { id, name, ...(address && { address }), lastUsed };
}

/**
 * The network this history is for, and the other networks whose Lounge has messages, last used first. A folder
 * that can't be read is left out rather than failing the list.
 */
export function listWifis(dataDir: string, currentId: string): { current: WifiNetwork; past: WifiNetwork[] } {
  let ids: string[] = [];
  try {
    ids = readdirSync(join(dataDir, "networks"), { withFileTypes: true })
      .filter((d) => d.isDirectory() && NETWORK_ID.test(d.name) && d.name !== currentId && d.name !== NO_NETWORK)
      .map((d) => d.name);
  } catch {}
  const past = ids
    .filter((id) => !!readPastLounge(join(dataDir, "networks", id, "landrop.db"))?.messages.some((m) => !m.deleted))
    .map((id) => describe(dataDir, id))
    .sort((a, b) => b.lastUsed - a.lastUsed);
  return { current: { ...describe(dataDir, currentId), lastUsed: Date.now() }, past };
}

/** Another network's Lounge, read only; undefined for this one, a name that isn't a network, or one that can't be read. */
export function pastLounge(dataDir: string, currentId: string, id: string): { messages: Message[]; mine: string[] } | undefined {
  if (!NETWORK_ID.test(id) || id === currentId) return undefined;
  const file = join(dataDir, "networks", id, "landrop.db");
  if (!existsSync(file)) return undefined;
  return readPastLounge(file);
}

/** Words for another network's Lounge, kept there waiting (sayInLounge); never this one's, nor a name that isn't a network. */
export function sayInPastLounge(dataDir: string, currentId: string, id: string, from: Device, text: string, replyToId?: string): Message {
  if (!NETWORK_ID.test(id) || id === currentId || id === NO_NETWORK) throw new HttpError(404, "No Lounge kept for that Wi-Fi");
  return sayInLounge(join(dataDir, "networks", id, "landrop.db"), from, text, replyToId);
}

/**
 * The Wi-Fi's name, where the system tells it without asking for the user's location: macOS before 15 and Windows
 * before 11 24H2 do, Linux with iwgetid does. Undefined anywhere else; the router's address stands in for it.
 */
export function readWifiName(): Promise<string | undefined> {
  const [command, args, pattern] =
    process.platform === "darwin"
      ? (["ipconfig", ["getsummary", "en0"], /^\s*SSID : (.+)$/m] as const)
      : process.platform === "win32"
        ? (["netsh", ["wlan", "show", "interfaces"], /^\s*SSID\s*: (.+)$/m] as const)
        : (["iwgetid", ["-r"], /^(.+)$/m] as const);
  return new Promise((resolve) =>
    execFile(command, [...args], { timeout: 3000 }, (_err, stdout) => {
      const name = String(stdout ?? "").match(pattern)?.[1]?.trim();
      resolve(name && !/^<redacted>$/i.test(name) ? name.slice(0, 64) : undefined);
    }),
  );
}
