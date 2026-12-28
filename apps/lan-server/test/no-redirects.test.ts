import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { probeLanDrop } from "../src/network.js";

// Another device on the Wi-Fi decides what it answers. If this laptop followed its redirects, a hostile one could
// answer 302 → http://127.0.0.1:<port>/… and make the laptop send requests to its own localhost or the rest of the
// LAN on that device's behalf. Every fetch to another device must refuse a redirect instead.

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((done) => s.close(done))));
});

function serve(handler: Parameters<typeof createServer>[1]): Promise<number> {
  const server = createServer(handler);
  servers.push(server);
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done((server.address() as AddressInfo).port)));
}

describe("fetches to another device", () => {
  it("never follow a redirect to a local address", async () => {
    let localHits = 0;
    // What a redirect would reach: answers like a real LANDrop, so following it would look like success.
    const local = await serve((_req, res) => {
      localHits++;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true, host: "Inside" }));
    });
    const hostile = await serve((_req, res) => {
      res.statusCode = 302;
      res.setHeader("location", `http://127.0.0.1:${local}/secret`);
      res.end();
    });

    expect(await probeLanDrop("127.0.0.1", hostile)).toBeUndefined();
    expect(localHits).toBe(0);
  });
});
