import { BROADCAST_ANSWER, BROADCAST_ASK, BROADCAST_PORT } from "@landrop/protocol";
import { createSocket, type Socket } from "node:dgram";
import { networkInterfaces } from "node:os";

/** Asked at most this often: one packet each time, answered once by each LANDrop on the Wi-Fi. */
export const ASK_EVERY_MS = 15_000;

/** Where a broadcast reaches every device on each Wi-Fi this computer is on, and everywhere it can. */
export function broadcastAddresses(): string[] {
  const toInt = (ip: string) => ip.split(".").reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
  const toIp = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
  const subnets = Object.values(networkInterfaces()).flat().filter((n) => n && n.family === "IPv4" && !n.internal);
  return [...new Set(["255.255.255.255", ...subnets.map((n) => toIp((toInt(n!.address) | ~toInt(n!.netmask)) >>> 0))])];
}

/** What a packet says: an ask, an answer with the port to try, or nothing LANDrop sent. */
export function readPacket(text: string): "ask" | number | undefined {
  if (text === BROADCAST_ASK) return "ask";
  if (!text.startsWith(BROADCAST_ANSWER)) return undefined;
  const port = Number(text.slice(BROADCAST_ANSWER.length));
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : undefined;
}

/**
 * The Wi-Fi asked who runs LANDrop (see BROADCAST_PORT): this computer answers others' asks with its port, and asks
 * itself when told to, at most every ASK_EVERY_MS. `found` gets each address that answered, still to be checked.
 */
export function broadcastFinder(options: { port: () => number | undefined; found: (url: string) => void; onError?: (err: Error) => void }) {
  let socket: Socket | undefined;
  let ready = false;
  let lastAsked = 0;
  let later: ReturnType<typeof setTimeout> | undefined;
  try {
    socket = createSocket({ type: "udp4", reuseAddr: true });
    socket.on("error", (err) => options.onError?.(err));
    socket.on("message", (packet, from) => {
      const said = readPacket(packet.toString());
      if (said === "ask") {
        const port = options.port();
        if (port) socket?.send(`${BROADCAST_ANSWER}${port}`, from.port, from.address);
      } else if (said !== undefined) {
        options.found(`http://${from.address}:${said}`);
      }
    });
    socket.bind(BROADCAST_PORT, () => {
      socket?.setBroadcast(true);
      ready = true;
    });
  } catch (err) {
    options.onError?.(err as Error);
  }
  const send = () => {
    lastAsked = Date.now();
    for (const address of broadcastAddresses()) socket?.send(BROADCAST_ASK, BROADCAST_PORT, address, (err) => err && options.onError?.(err));
  };
  return {
    /** Asks now, or once ASK_EVERY_MS has passed since the last ask. */
    ask() {
      if (!ready || later) return;
      const wait = lastAsked + ASK_EVERY_MS - Date.now();
      if (wait <= 0) send();
      else later = setTimeout(() => ((later = undefined), send()), wait);
    },
    close() {
      clearTimeout(later);
      socket?.close();
      socket = undefined;
    },
  };
}

/** A way to ask the Wi-Fi who runs LANDrop: broadcastFinder, or a stand-in in tests. */
export type Broadcaster = (options: Parameters<typeof broadcastFinder>[0]) => { ask(): void; close(): void };
