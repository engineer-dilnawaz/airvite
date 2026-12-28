import dgram from "node:dgram";
import { afterEach, describe, expect, it } from "vitest";
import net from "node:net";
import { bonjourNames, knockTcp, netbiosNames } from "../src/names.js";

// Most phones and computers don't tell the router their name, but Apple devices, printers and TVs
// answer Bonjour, and Windows PCs answer NetBIOS. These names replace bare addresses in "Not on LANDrop".

const sockets: dgram.Socket[] = [];
afterEach(() => sockets.splice(0).forEach((s) => s.close()));

/** A UDP responder on 127.0.0.1 that answers each query with `answer(query)`, or stays silent for undefined. */
async function responder(answer: (query: Buffer) => Buffer | undefined): Promise<number> {
  const socket = dgram.createSocket("udp4");
  sockets.push(socket);
  socket.on("message", (query, from) => {
    const reply = answer(query);
    if (reply) socket.send(reply, from.port, from.address);
  });
  await new Promise<void>((resolve) => socket.bind(0, "127.0.0.1", resolve));
  return socket.address().port;
}

const labels = (name: string) =>
  Buffer.concat([...name.split(".").map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);

/** A Bonjour reply naming the device at `reversed` (e.g. "60.0.168.192.in-addr.arpa"), echoing the query's id. */
function bonjourAnswer(query: Buffer, reversed: string, host: string): Buffer {
  const header = Buffer.from([query[0], query[1], 0x84, 0x00, 0, 0, 0, 1, 0, 0, 0, 0]);
  const target = labels(host);
  const rr = Buffer.alloc(10);
  rr.writeUInt16BE(12, 0); // PTR
  rr.writeUInt16BE(1, 2); // IN
  rr.writeUInt32BE(120, 4);
  rr.writeUInt16BE(target.length, 8);
  return Buffer.concat([header, labels(reversed), rr, target]);
}

/** A NetBIOS node status reply listing `names` as [name, suffix, isGroup]. */
function netbiosAnswer(query: Buffer, names: [string, number, boolean][]): Buffer {
  const header = Buffer.from([query[0], query[1], 0x84, 0x00, 0, 0, 0, 1, 0, 0, 0, 0]);
  const questionName = query.subarray(12, 12 + 34);
  const entries = names.map(([n, suffix, group]) => {
    const e = Buffer.alloc(18, 0x20);
    e.write(n.slice(0, 15), 0, "latin1");
    e[15] = suffix;
    e.writeUInt16BE(group ? 0x8400 : 0x0400, 16);
    return e;
  });
  const body = Buffer.concat([Buffer.from([entries.length]), ...entries, Buffer.alloc(46)]);
  const rr = Buffer.alloc(10);
  rr.writeUInt16BE(0x21, 0);
  rr.writeUInt16BE(1, 2);
  rr.writeUInt16BE(body.length, 8);
  return Buffer.concat([header, questionName, rr, body]);
}

describe("Bonjour names", () => {
  it("asks for the name behind each address and returns it without .local", async () => {
    const port = await responder((q) =>
      q.includes(Buffer.from("60")) ? bonjourAnswer(q, "60.0.168.192.in-addr.arpa", "Dilnawazs-iPhone.local") : undefined,
    );
    const names = await bonjourNames(["192.168.0.60", "192.168.0.61"], 500, { address: "127.0.0.1", port });
    expect(names.get("192.168.0.60")).toBe("Dilnawazs-iPhone");
    expect(names.has("192.168.0.61")).toBe(false);
  });

  it("gives up within the time it was given when nothing answers", async () => {
    const port = await responder(() => undefined);
    const started = Date.now();
    const names = await bonjourNames(["192.168.0.60"], 200, { address: "127.0.0.1", port });
    expect(names.size).toBe(0);
    expect(Date.now() - started).toBeLessThan(800);
  });

  it("ignores garbage replies instead of failing the scan", async () => {
    const port = await responder(() => Buffer.from([1, 2, 3]));
    expect((await bonjourNames(["192.168.0.60"], 200, { address: "127.0.0.1", port })).size).toBe(0);
  });
});

describe("NetBIOS names", () => {
  it("takes a Windows PC's own name, not its workgroup", async () => {
    const port = await responder((q) =>
      netbiosAnswer(q, [
        ["WORKGROUP", 0x00, true],
        ["DESKTOP-4F2K9", 0x00, false],
        ["DESKTOP-4F2K9", 0x20, false],
      ]),
    );
    const names = await netbiosNames(["127.0.0.1"], 500, port);
    expect(names.get("127.0.0.1")).toBe("DESKTOP-4F2K9");
  });

  it("gives up within the time it was given when nothing answers", async () => {
    const port = await responder(() => undefined);
    const started = Date.now();
    expect((await netbiosNames(["127.0.0.1"], 200, port)).size).toBe(0);
    expect(Date.now() - started).toBeLessThan(800);
  });

  it("ignores garbage replies instead of failing the scan", async () => {
    const port = await responder(() => Buffer.from([9, 9, 9, 9]));
    expect((await netbiosNames(["127.0.0.1"], 200, port)).size).toBe(0);
  });
});

// The LANDrop app can't read the system's table of nearby devices, so it finds them by knocking:
// a device that's there either accepts (another LANDrop) or refuses at once; an empty address is silent.
describe("knocking on addresses", () => {
  it("tells a device that answers or refuses from an empty address", async () => {
    const open = net.createServer();
    await new Promise<void>((resolve) => open.listen(0, "127.0.0.1", resolve));
    const openPort = (open.address() as net.AddressInfo).port;
    const closed = net.createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const closedPort = (closed.address() as net.AddressInfo).port;
    await new Promise((resolve) => closed.close(resolve));
    try {
      expect(await knockTcp(["127.0.0.1"], openPort, 500)).toEqual(new Map([["127.0.0.1", "open"]]));
      expect(await knockTcp(["127.0.0.1"], closedPort, 500)).toEqual(new Map([["127.0.0.1", "refused"]]));
      // 192.0.2.0/24 is reserved for documentation: nothing ever answers there.
      const started = Date.now();
      expect((await knockTcp(["192.0.2.1"], openPort, 300)).size).toBe(0);
      expect(Date.now() - started).toBeLessThan(1500);
    } finally {
      await new Promise((resolve) => open.close(resolve));
    }
  });
});
