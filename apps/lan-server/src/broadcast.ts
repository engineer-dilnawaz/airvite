import { BROADCAST_ANSWER, BROADCAST_ASK, BROADCAST_PORT, BROADCAST_TEST_SUFFIX } from "@landrop/protocol";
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

/** The ask and answer a build sends: a test build's end in BROADCAST_TEST_SUFFIX, so test and real never hear each other. */
export const packetsFor = (test = false) => {
  const suffix = test ? BROADCAST_TEST_SUFFIX : "";
  return { ask: BROADCAST_ASK + suffix, answer: BROADCAST_ANSWER + suffix };
};

/** What a packet says: an ask, an answer with the port to try, or nothing LANDrop sent (or a build of the other kind). */
export function readPacket(text: string, test = false): "ask" | number | undefined {
  const { ask, answer } = packetsFor(test);
  if (text === ask) return "ask";
  if (!text.startsWith(answer)) return undefined;
  const port = Number(text.slice(answer.length));
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : undefined;
}

/**
 * The Wi-Fi asked who runs LANDrop (see BROADCAST_PORT): this computer answers others' asks with its port, and asks
 * itself when told to, at most every ASK_EVERY_MS. `found` gets each address that answered, still to be checked.
 */
export function broadcastFinder(options: { port: () => number | undefined; found: (url: string) => void; onError?: (err: Error) => void; test?: boolean }) {
  const packets = packetsFor(options.test);
  let socket: Socket | undefined;
  let ready = false;
  let lastAsked = 0;
  let later: ReturnType<typeof setTimeout> | undefined;
  try {
    socket = createSocket({ type: "udp4", reuseAddr: true });
    socket.on("error", (err) => options.onError?.(err));
    socket.on("message", (packet, from) => {
      const said = readPacket(packet.toString(), options.test);
      if (said === "ask") {
        const port = options.port();
        if (port) socket?.send(`${packets.answer}${port}`, from.port, from.address);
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
    for (const address of broadcastAddresses()) socket?.send(packets.ask, BROADCAST_PORT, address, (err) => err && options.onError?.(err));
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
