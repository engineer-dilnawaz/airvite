import { createDecipheriv, createECDH, hkdfSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hopOf, hopTo, isLanHost, sealPass, tagOf, unb64u } from "./guest-hop";
import { newSecret, passFor, secretOf } from "./guest-pass";

const vectors = JSON.parse(readFileSync(new URL("../../../packages/protocol/fixtures/guest-pass-vectors.json", import.meta.url), "utf8"));
const I = "AAAAAAAAAAAAAAAAAAAAAA";
const K = "B".repeat(43);
const T = "CCCCCCCCCCCCCCCCCCCCCC";
const PASS = "P".repeat(43);
/** A host: its identity key pair, as the hosts' pairing identity (P-256). */
const hostEcdh = createECDH("prime256v1");
hostEcdh.generateKeys();
const G = hostEcdh.getPublicKey().toString("base64url");
const link = (h: string, g = G) => `#h=${h}&i=${I}&k=${K}&g=${g}`;
/** What the host at G gets out of a sealed pass (as the hosts open it), or undefined. */
function opened(sealed: string, ecdh = hostEcdh): unknown {
  try {
    const raw = Buffer.from(sealed, "base64url");
    const E = raw.subarray(0, 65);
    const key = Buffer.from(hkdfSync("sha256", ecdh.computeSecret(E), Buffer.concat([E, ecdh.getPublicKey()]), "airvite-guest-pass/1 seal", 32));
    const d = createDecipheriv("aes-256-gcm", key, Buffer.alloc(12));
    d.setAuthTag(raw.subarray(raw.length - 16));
    return JSON.parse(Buffer.concat([d.update(raw.subarray(65, raw.length - 16)), d.final()]).toString("utf8"));
  } catch {
    return undefined;
  }
}

describe("pass", () => {
  // A host must recognise the same browser every time, but two hosts must not be able to tell they share a guest.
  it("is the same for one browser and host, different per host and per browser", () => {
    const a = newSecret();
    const b = newSecret();
    expect(passFor(a, T)).toBe(passFor(a, T));
    expect(passFor(a, T)).not.toBe(passFor(a, "D".repeat(22)));
    expect(passFor(a, T)).not.toBe(passFor(b, T));
    expect(passFor(a, T)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("only reads a secret cookie of ours", () => {
    const s = newSecret();
    expect(secretOf(`x=1; av_guest=${s}; y=2`)).toBe(s);
    expect(secretOf("av_guest=short")).toBeUndefined();
    expect(secretOf(null)).toBeUndefined();
    expect(() => passFor("short", T)).toThrow();
  });
});

describe("redirect target", () => {
  // The site must never become an open redirect: only a host on a private Wi-Fi, by address and port.
  it("takes private LAN addresses and .local names with a port", () => {
    for (const h of ["192.168.0.5:4545", "10.0.0.1:1", "172.16.4.2:65535", "172.31.255.255:80", "my-mac.local:4545"]) expect(isLanHost(h), h).toBe(true);
  });

  it("refuses everything else", () => {
    for (const h of [
      "8.8.8.8:80",
      "172.32.0.1:4545",
      "192.169.0.1:4545",
      "127.0.0.1:4545",
      "192.168.0.5",
      "192.168.0.5:0",
      "192.168.0.5:65536",
      "192.168.0.256:4545",
      "192.168.0.05:4545",
      "evil.com:80",
      "evil.com/.local:80",
      "user@192.168.0.5:4545",
      "192.168.0.5:4545/x",
      "192.168.0.5:4545@evil.com",
      "local:80",
      "",
    ])
      expect(isLanHost(h), h).toBe(false);
  });

  it("builds the host link from checked parts only", () => {
    expect(hopOf(link("192.168.0.5:4545"))).toMatchObject({ direct: `http://192.168.0.5:4545/g#i=${I}&k=${K}`, h: "192.168.0.5:4545", i: I });
    expect(hopOf(link("evil.com:80"))).toBeNull();
    expect(hopOf(`#h=192.168.0.5:4545&i=${I}&k=short&g=${G}`)).toBeNull();
    expect(hopOf(`#h=192.168.0.5:4545&i=${I}&k=${K}`)).toBeNull();
    // Not a public point: no link.
    expect(hopOf(link("192.168.0.5:4545", "A".repeat(87)))).toBeNull();
  });

  // A share link names its share in `s`; the host's page needs `m=p` to ask a private link's viewer their name first,
  // and the sealed pass must name the share, since the host takes a pass only for the share that's joining.
  it("takes a share link's id and private mark on /s only, and seals the pass to that share", async () => {
    const share = `#h=192.168.0.5:4545&s=${I}&k=${K}&g=${G}&m=p`;
    expect(hopOf(share, true)).toMatchObject({ direct: `http://192.168.0.5:4545/g#s=${I}&k=${K}&m=p`, i: I });
    expect(hopOf(share.replace("&m=p", "&m=evil"), true)!.direct).toBe(`http://192.168.0.5:4545/g#s=${I}&k=${K}`);
    expect(hopOf(share)).toBeNull();
    expect(hopOf(link("192.168.0.5:4545"), true)).toBeNull();
    const to = (await hopTo(share, async () => PASS, undefined, true))!;
    expect(opened(new URLSearchParams(to.split("#")[1]).get("p")!)).toEqual({ p: PASS, h: "192.168.0.5:4545", i: I });
  });
});

// The page at `h` is plain http and may be anyone's (a link made with an attacker's `h` and the real host's key): it must
// get only a pass the real host's key opens, naming the address and invite it was for, never the pass itself.
describe("sealing the pass to the host", () => {
  it("hands the host's page only the sealed pass, which only that host's key opens, with where it was for", async () => {
    const to = (await hopTo(link("192.168.7.7:4545"), async () => PASS))!;
    expect(to).not.toContain(PASS);
    const p = new URLSearchParams(to.split("#")[1]).get("p")!;
    expect(opened(p)).toEqual({ p: PASS, h: "192.168.7.7:4545", i: I });
    const other = createECDH("prime256v1");
    other.generateKeys();
    expect(opened(p, other)).toBeUndefined();
  });

  it("seals exactly as the shared vectors say (the laptop and phone open the same bytes)", async () => {
    const E = unb64u(vectors.ephPub);
    const jwk = (d: string) => ({ kty: "EC", crv: "P-256", d: Buffer.from(d, "hex").toString("base64url"), x: Buffer.from(E.slice(1, 33)).toString("base64url"), y: Buffer.from(E.slice(33)).toString("base64url") });
    const eph = {
      privateKey: await crypto.subtle.importKey("jwk", jwk(vectors.ephSecret), { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]),
      publicKey: await crypto.subtle.importKey("raw", E as BufferSource, { name: "ECDH", namedCurve: "P-256" }, true, []),
    };
    expect(await sealPass(unb64u(vectors.hostPub), JSON.parse(vectors.plain), eph)).toBe(vectors.sealed);
    expect(await tagOf(unb64u(vectors.hostPub))).toBe(vectors.tag);
  });
});

describe("no internet", () => {
  // A guest must still reach the host when this site can't answer: the host asks its owner instead.
  it("goes on with the pass when it comes, asked for this host's tag", async () => {
    let asked = "";
    const to = await hopTo(link("192.168.0.5:4545"), async (tag) => ((asked = tag), PASS));
    expect(asked).toBe(await tagOf(unb64u(G)));
    expect(to).toMatch(new RegExp(`^http://192\\.168\\.0\\.5:4545/g#i=${I}&k=${K}&p=[A-Za-z0-9_-]{150,}$`));
  });

  it("goes on without it when the site fails, answers nonsense, or is too slow", async () => {
    const direct = `http://192.168.0.5:4545/g#i=${I}&k=${K}`;
    expect(await hopTo(link("192.168.0.5:4545"), () => Promise.reject(new TypeError("offline")))).toBe(direct);
    expect(await hopTo(link("192.168.0.5:4545"), async () => "x&evil=1")).toBe(direct);
    let aborted = false;
    const slow = (_t: string, signal: AbortSignal) =>
      new Promise((done) => {
        signal.addEventListener("abort", () => (aborted = true));
        setTimeout(() => done(PASS), 1000);
      });
    expect(await hopTo(link("192.168.0.5:4545"), slow, 20)).toBe(direct);
    expect(aborted).toBe(true);
  });

  it("goes nowhere for a link that isn't ours", async () => {
    expect(await hopTo(link("8.8.8.8:80"), async () => PASS)).toBeNull();
  });
});
