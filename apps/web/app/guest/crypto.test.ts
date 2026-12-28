import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  BodyOpener,
  FrameCipher,
  agree,
  ephemeral,
  GUEST_CHUNK,
  b64u,
  bodyKey,
  chunkSpan,
  nonceOf,
  open,
  seal,
  sealBody,
  sealedLength,
  sessionKeys,
  unb64u,
} from "@landrop/protocol/guest-crypto";

// The phone (GuestCryptoTest.kt) checks its own code against this same file: if either side's key derivation, nonce
// or frame layout drifts, a guest can't talk to the phone at all, so both must fail here first.
const v = JSON.parse(readFileSync(join(__dirname, "../../../../packages/protocol/fixtures/guest-vectors.json"), "utf8"));
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const bytes = (h: string) => new Uint8Array(Buffer.from(h, "hex"));
const utf8 = (s: string) => new TextEncoder().encode(s);
const eph = [bytes(v.hostPub), bytes(v.guestPub), bytes(v.shared)] as const;
const keys = sessionKeys(bytes(v.inviteKey), bytes(v.serverRandom), bytes(v.clientRandom), ...eph);

describe("guest channel matches the phone's vectors", () => {
  it("makes the same ephemeral keys and the same ECDH secret from either side", () => {
    expect(hex(ephemeral(bytes(v.hostSecret)).pub)).toBe(v.hostPub);
    expect(hex(ephemeral(bytes(v.guestSecret)).pub)).toBe(v.guestPub);
    expect(hex(agree(bytes(v.hostSecret), bytes(v.guestPub)))).toBe(v.shared);
    expect(hex(agree(bytes(v.guestSecret), bytes(v.hostPub)))).toBe(v.shared);
  });

  it("derives the same two keys per connection", () => {
    expect(hex(keys.g2h)).toBe(v.g2hKey);
    expect(hex(keys.h2g)).toBe(v.h2gKey);
  });

  it("builds the same nonces", () => {
    for (const n of v.nonces) expect(hex(nonceOf(n.counter, n.last))).toBe(n.nonce);
  });

  it("seals the hello's box, a pong and a pull answer the same, in counter order", () => {
    const g2h = new FrameCipher(keys.g2h);
    expect(hex(g2h.sealJson(JSON.parse(v.helloBoxPlain.slice(1))))).toBe(v.helloBox);
    expect(hex(g2h.sealJson({ t: "pong" }))).toBe(v.pong);
    expect(hex(g2h.sealPull(v.pull.req, utf8(v.pull.payloadPlain)))).toBe(v.pull.sealed);
    expect(hex(new FrameCipher(keys.h2g).sealJson(JSON.parse(v.welcomePlain.slice(1))))).toBe(v.welcome);
  });

  it("seals file bodies the same", () => {
    const f = v.file;
    expect(hex(bodyKey(bytes(f.fileKey), bytes(f.salt), f.what))).toBe(f.key);
    expect(hex(sealBody(bytes(f.fileKey), bytes(f.salt), f.what, utf8(f.small.plain)))).toBe(f.small.body);
    expect(hex(sealBody(bytes(f.fileKey), bytes(f.salt), f.what, new Uint8Array(0)))).toBe(f.empty.body);
    const big = Uint8Array.from({ length: f.big.size }, (_, i) => i % 251);
    const body = sealBody(bytes(f.fileKey), bytes(f.salt), f.what, big);
    expect(body.length).toBe(f.big.bodyLength);
    expect(hex(sha256(body))).toBe(f.big.bodySha256);
    expect(hex(seal(bytes(f.key), 1, big.subarray(GUEST_CHUNK, 2 * GUEST_CHUNK))).slice(-32)).toBe(f.chunk1Tag);
  });
});

/** Someone else on the Wi-Fi can see and inject frames: none of what they can do may open as the guest's or host's. */
describe("frames that must not open", () => {
  const sealed = () => {
    const c = new FrameCipher(keys.h2g);
    return [c.sealJson({ t: "msg", n: 0 }), c.sealJson({ t: "msg", n: 1 }), c.sealJson({ t: "msg", n: 2 })];
  };

  it("opens frames in order", () => {
    const r = new FrameCipher(keys.h2g);
    expect(sealed().map((f) => (r.open(f) as { value: { n: number } }).value.n)).toEqual([0, 1, 2]);
  });

  it("rejects a replayed frame", () => {
    const [a] = sealed();
    const r = new FrameCipher(keys.h2g);
    r.open(a!);
    expect(() => r.open(a!)).toThrow();
  });

  it("rejects frames out of order (one dropped or swapped)", () => {
    const [, b] = sealed();
    expect(() => new FrameCipher(keys.h2g).open(b!)).toThrow();
  });

  it("rejects a frame with any bit changed", () => {
    const [a] = sealed();
    for (const at of [0, a!.length - 1]) {
      const t = a!.slice();
      t[at]! ^= 1;
      expect(() => new FrameCipher(keys.h2g).open(t)).toThrow();
    }
  });

  it("rejects a frame sealed with the other direction's key or another connection's", () => {
    const [a] = sealed();
    expect(() => new FrameCipher(keys.g2h).open(a!)).toThrow();
    const other = sessionKeys(bytes(v.inviteKey), bytes(v.serverRandom), new Uint8Array(32), ...eph);
    expect(() => new FrameCipher(other.h2g).open(a!)).toThrow();
  });

  it("rejects a hello box sealed with a different invite key", () => {
    const wrong = sessionKeys(new Uint8Array(32).fill(9), bytes(v.serverRandom), bytes(v.clientRandom), ...eph);
    expect(() => open(wrong.g2h, 0, bytes(v.helloBox))).toThrow();
  });

  // Forward secrecy: someone who recorded a connection and later learns the invite (or guest) key still lacks the
  // ephemeral secret both sides forgot, so the recording stays shut.
  it("doesn't open a recorded connection with the invite key and every public value but not the ephemeral secret", () => {
    const attacker = ephemeral();
    const guess = sessionKeys(bytes(v.inviteKey), bytes(v.serverRandom), bytes(v.clientRandom), bytes(v.hostPub), bytes(v.guestPub), agree(attacker.secret, bytes(v.hostPub)));
    expect(() => open(guess.g2h, 0, bytes(v.helloBox))).toThrow();
  });

  it("refuses an ephemeral key that isn't a point on the curve", () => {
    const bad = bytes(v.guestPub).slice();
    bad[64]! ^= 1;
    expect(() => agree(bytes(v.hostSecret), bad)).toThrow();
    expect(() => agree(bytes(v.hostSecret), bytes(v.guestPub).subarray(0, 33))).toThrow();
  });
});

describe("file bodies", () => {
  const key = bytes(v.file.fileKey);
  const salt = bytes(v.file.salt);
  const plain = Uint8Array.from({ length: GUEST_CHUNK * 3 + 5 }, (_, i) => (i * 7) % 256);

  /** As the page reads one: in pieces of any size, then the end. */
  const read = (body: Uint8Array, what: string, piece: number, first = 0, toEnd = true, with_ = key) => {
    const o = new BodyOpener(with_, what, first);
    const out: Uint8Array[] = [];
    for (let i = 0; i < body.length; i += piece) out.push(...o.push(body.subarray(i, i + piece)));
    out.push(o.end(toEnd));
    return Buffer.concat(out);
  };

  it("opens whatever piece sizes the network delivers", () => {
    const body = sealBody(key, salt, "file:x", plain);
    expect(body.length).toBe(sealedLength(plain.length, 0, 3));
    for (const piece of [1000, GUEST_CHUNK, GUEST_CHUNK + 16, body.length]) expect(read(body, "file:x", piece).equals(Buffer.from(plain))).toBe(true);
  });

  it("rejects a body cut short at a chunk boundary (its last chunk must be marked last)", () => {
    const body = sealBody(key, salt, "file:x", plain);
    const cut = body.subarray(0, 32 + 2 * (GUEST_CHUNK + 16));
    expect(() => read(cut, "file:x", 4096)).toThrow();
  });

  // Wire v3: bodies are sealed with a random file key made per connection and sent only in its sealed welcome, so a
  // recorded download stays shut to whoever later steals the guest key (kept in the browser) or another connection's.
  it("opens a body only with the file key of the connection it was sealed for", () => {
    const guestKey = new Uint8Array(32).fill(0x5a);
    const otherConnection = new Uint8Array(32).fill(0x33);
    const body = sealBody(key, salt, "file:x", plain);
    expect(read(body, "file:x", 4096).equals(Buffer.from(plain))).toBe(true);
    expect(() => read(body, "file:x", 4096, 0, true, guestKey)).toThrow();
    expect(() => read(body, "file:x", 4096, 0, true, otherConnection)).toThrow();
  });

  it("rejects one file's body read as another's, or a thumbnail as the file", () => {
    const body = sealBody(key, salt, "file:x", plain);
    expect(() => read(body, "file:y", 4096)).toThrow();
    expect(() => read(body, "thumb:x:480", 4096)).toThrow();
  });

  it("opens a range answered from the chunk it starts in", () => {
    const body = sealBody(key, salt, "file:x", plain);
    // Chunks 1–2 of 4: salt, then those chunks as they sit in the whole body; not reaching the end.
    const mid = Buffer.concat([salt, body.subarray(32 + (GUEST_CHUNK + 16), 32 + 3 * (GUEST_CHUNK + 16))]);
    expect(read(mid, "file:x", 5000, 1, false).equals(Buffer.from(plain.subarray(GUEST_CHUNK, 3 * GUEST_CHUNK)))).toBe(true);
    // The same chunks claimed to start elsewhere don't open.
    expect(() => read(mid, "file:x", 5000, 0, false)).toThrow();
  });

  it("maps a byte range to the whole chunks covering it", () => {
    const size = GUEST_CHUNK * 3 + 5;
    expect(chunkSpan(size, 0, size - 1)).toEqual({ first: 0, last: 3, from: 0, to: size - 1 });
    expect(chunkSpan(size, GUEST_CHUNK + 1, GUEST_CHUNK + 2)).toEqual({ first: 1, last: 1, from: GUEST_CHUNK, to: 2 * GUEST_CHUNK - 1 });
    expect(chunkSpan(size, GUEST_CHUNK * 2, Number.MAX_SAFE_INTEGER)).toEqual({ first: 2, last: 3, from: 2 * GUEST_CHUNK, to: size - 1 });
    expect(chunkSpan(size, size, size + 10)).toBeNull();
    expect(chunkSpan(0, 0, 0)).toEqual({ first: 0, last: 0, from: 0, to: -1 });
    expect(sealedLength(size, 3, 3)).toBe(32 + 5 + 16);
  });

  it("base64url round-trips without padding", () => {
    const b = Uint8Array.from({ length: 33 }, (_, i) => 250 - i);
    expect(b64u(b)).not.toMatch(/[=+/]/);
    expect(unb64u(b64u(b))).toEqual(b);
  });
});
