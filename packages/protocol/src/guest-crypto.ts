// The browser-guest channel's crypto ("airvite-guest/1"), shared by the guest page (apps/web/app/guest) and any
// TypeScript host (apps/lan-server, later). The Android host has the same in crypto/GuestCrypto.kt, byte for byte:
// packages/protocol/fixtures/guest-vectors.json holds what this code makes, and both sides' tests check it.
//
// What is ENCRYPTED AND AUTHENTICATED (AEAD, ChaCha20-Poly1305): every websocket frame after the handshake (both ways,
// JSON and pull answers), the hello's box (name, user agent, the returning guest's token), the welcome (guest id,
// token, guest key, ticket, file key), and every body served under /g/file and /g/shot.
// What is PLAIN: the page itself (/g), /g/app.apk, the host's `hi` (a random value and an ephemeral public key), the
// hello's routing fields (version, the guest's random value and ephemeral public key, and either the public invite id or
// the guest id), the `denied`/`removed` answers to a hello, the per-session ticket header on file requests, and
// sizes/timing of everything. Nothing is signed: the plain parts are unauthenticated, and the sealed ones are
// authenticated only by holding the keys.
//
// Forward secrecy (wire v2): each connection's keys also take an ephemeral P-256 ECDH secret (both sides' keys are
// fresh per connection and forgotten after), so someone who recorded the traffic and later learns the invite key or
// the guest key still can't open that connection's frames. File bodies too (wire v3): they're sealed with a random
// `fileKey` the host makes per connection and sends only inside the sealed welcome, so they open with nothing kept
// past that connection either. P-256 rather than X25519: Android's own crypto has X25519
// only from API 33 and this app runs from API 29, while its P-256 ECDH (what device pairing uses) is there on all.
//
// Why ChaCha20-Poly1305 (RFC 8439, 12-byte nonce) and not XChaCha20: Android's own crypto (Conscrypt, API 28+) has
// ChaCha20-Poly1305 but no XChaCha20, and every key here is used with counter nonces only (a fresh key per
// connection and direction, and per file response), so the short nonce never needs to be random.

import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { p256 } from "@noble/curves/nist.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";

/** The guest wire's version: the hello carries it and a host refuses any other. */
export const GUEST_VERSION = 3;
/** An ephemeral public key on the wire: an uncompressed P-256 point. */
export const GUEST_POINT = 65;
/** Plaintext bytes in one sealed chunk of a file body; a sealed chunk is this plus the 16-byte tag. */
export const GUEST_CHUNK = 64 * 1024;
export const GUEST_TAG = 16;
/** The random value a file body starts with, which its key is derived from. */
export const GUEST_SALT = 32;
/** The first plaintext byte of a sealed websocket frame: what follows it. */
export const FRAME_JSON = 1;
export const FRAME_PULL = 2;

const LABEL = "airvite-guest/1 ";
const utf8 = new TextEncoder();

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function b64u(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** base64url (no padding) to bytes; throws on anything else. */
export function unb64u(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error("Not base64url");
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const derive = (ikm: Uint8Array, salt: Uint8Array, what: string) => hkdf(sha256, ikm, salt, utf8.encode(LABEL + what), 32);

/** A connection's ephemeral key pair (P-256): `secret` never leaves this side, `pub` (uncompressed) goes in hi/hello. */
export function ephemeral(secret: Uint8Array = p256.utils.randomSecretKey()): { secret: Uint8Array; pub: Uint8Array } {
  return { secret, pub: p256.getPublicKey(secret, false) };
}

/** The ECDH secret (the shared point's x, 32 bytes); throws on anything but a valid uncompressed point on the curve. */
export function agree(secret: Uint8Array, theirPub: Uint8Array): Uint8Array {
  if (theirPub.length !== GUEST_POINT || theirPub[0] !== 4) throw new Error("Bad ephemeral key");
  return p256.getSharedSecret(secret, theirPub, true).subarray(1);
}

/**
 * One connection's two keys: `base` is the invite key (a new guest) or the guest key (a returning one), `shared` this
 * connection's ECDH secret; the salt is the host's random value, the guest's, then both ephemeral public keys, all
 * fresh per connection, so frames from one connection never open in another, and a base key learnt later doesn't open
 * a recorded one.
 */
export function sessionKeys(
  base: Uint8Array,
  serverRandom: Uint8Array,
  clientRandom: Uint8Array,
  hostPub: Uint8Array,
  guestPub: Uint8Array,
  shared: Uint8Array,
): { g2h: Uint8Array; h2g: Uint8Array } {
  if (base.length !== 32 || serverRandom.length !== 32 || clientRandom.length !== 32 || shared.length !== 32) throw new Error("Bad key or random value");
  if (hostPub.length !== GUEST_POINT || guestPub.length !== GUEST_POINT) throw new Error("Bad ephemeral key");
  const ikm = concat(base, shared);
  const salt = concat(serverRandom, clientRandom, hostPub, guestPub);
  return { g2h: derive(ikm, salt, "g2h"), h2g: derive(ikm, salt, "h2g") };
}

/** A 12-byte nonce: byte 0 is 1 on a body's last chunk (else 0), bytes 4–11 the counter, big-endian. */
export function nonceOf(counter: number, last = false): Uint8Array {
  if (!Number.isSafeInteger(counter) || counter < 0) throw new Error("Bad counter");
  const n = new Uint8Array(12);
  n[0] = last ? 1 : 0;
  const v = new DataView(n.buffer);
  v.setUint32(4, Math.floor(counter / 2 ** 32));
  v.setUint32(8, counter >>> 0);
  return n;
}

export const seal = (key: Uint8Array, counter: number, plain: Uint8Array, last = false): Uint8Array => chacha20poly1305(key, nonceOf(counter, last)).encrypt(plain);
/** Throws when it doesn't open: a wrong key, counter or last-chunk mark, or any byte changed. */
export const open = (key: Uint8Array, counter: number, sealed: Uint8Array, last = false): Uint8Array => chacha20poly1305(key, nonceOf(counter, last)).decrypt(sealed);

export type OpenedFrame = { kind: "json"; value: unknown } | { kind: "pull"; req: number; payload: Uint8Array };

/**
 * One direction of one connection: seals or opens its frames strictly in order (the counter is the nonce and is never
 * sent), so a frame replayed, dropped or reordered fails to open. A sealer must send each frame right as it's sealed.
 */
export class FrameCipher {
  private counter = 0;
  constructor(private readonly key: Uint8Array) {}

  sealJson(value: unknown): Uint8Array {
    return seal(this.key, this.counter++, concat(Uint8Array.of(FRAME_JSON), utf8.encode(JSON.stringify(value))));
  }

  /** A pull answer: the 4-byte big-endian req, then the bytes; none ends the pull. */
  sealPull(req: number, payload: Uint8Array | null): Uint8Array {
    const head = new Uint8Array(5);
    head[0] = FRAME_PULL;
    new DataView(head.buffer).setUint32(1, req >>> 0);
    return seal(this.key, this.counter++, payload ? concat(head, payload) : head);
  }

  /** Throws when the frame doesn't open as the next one, or isn't a known kind; the connection must then end. */
  open(sealed: Uint8Array): OpenedFrame {
    const plain = open(this.key, this.counter, sealed);
    this.counter++;
    if (plain[0] === FRAME_JSON) return { kind: "json", value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plain.subarray(1))) };
    if (plain[0] === FRAME_PULL && plain.length >= 5) return { kind: "pull", req: new DataView(plain.buffer, plain.byteOffset).getUint32(1), payload: plain.subarray(5) };
    throw new Error("Unknown frame");
  }
}

// ---------- File bodies (/g/file, /g/shot) ----------

/**
 * A body's key, from its connection's `fileKey` (32 random bytes the host makes per connection and sends only in the
 * sealed welcome; never the guest key, never kept, so a recorded body doesn't open with any key learnt later). What a
 * body is: "file:<msgId>" (the whole file), "thumb:<msgId>:<px>" (its small picture), "shot:<issueId>:<n>" (an issue's
 * screenshot). The key also takes the body's own random salt, so no two responses share a key even when the bytes
 * behind them change (a picture made again, a file edited at its source).
 */
export const bodyKey = (fileKey: Uint8Array, salt: Uint8Array, what: string): Uint8Array => {
  if (fileKey.length !== 32 || salt.length !== GUEST_SALT) throw new Error("Bad key or salt");
  return derive(fileKey, salt, what);
};

/** Chunks a body of `size` plaintext bytes has: an empty one still has its one (empty, last) chunk. */
export const chunkCount = (size: number): number => Math.max(1, Math.ceil(size / GUEST_CHUNK));

/**
 * The whole chunks covering plaintext bytes [start, end] of a body of `size`, and the plaintext bytes they hold:
 * what a Range request is answered with. Null when the range is past the end.
 */
export function chunkSpan(size: number, start: number, end: number): { first: number; last: number; from: number; to: number } | null {
  const last = chunkCount(size) - 1;
  if (start < 0 || start > end || (size > 0 && start >= size) || (size === 0 && start > 0)) return null;
  const first = Math.floor(start / GUEST_CHUNK);
  const lastAsked = Math.min(last, Math.floor(Math.min(end, Math.max(0, size - 1)) / GUEST_CHUNK));
  return { first, last: lastAsked, from: first * GUEST_CHUNK, to: Math.min(size, (lastAsked + 1) * GUEST_CHUNK) - 1 };
}

/** Bytes on the wire for chunks [first, last] of a body of `size`: the salt, then each chunk and its tag. */
export function sealedLength(size: number, first: number, last: number): number {
  let n = GUEST_SALT;
  for (let i = first; i <= last; i++) n += Math.min(GUEST_CHUNK, size - i * GUEST_CHUNK) + GUEST_TAG;
  return n;
}

/** A whole body sealed (for tests and small bodies): salt, then every chunk, the last one marked. */
export function sealBody(fileKey: Uint8Array, salt: Uint8Array, what: string, plain: Uint8Array): Uint8Array {
  const key = bodyKey(fileKey, salt, what);
  const total = chunkCount(plain.length);
  const parts = [salt];
  for (let i = 0; i < total; i++) parts.push(seal(key, i, plain.subarray(i * GUEST_CHUNK, (i + 1) * GUEST_CHUNK), i === total - 1));
  return concat(...parts);
}

/**
 * Opens a sealed body as it arrives, in pieces of any size: chunks [first, …] of it, the last one marked as the body's
 * last when `toEnd` (a whole body, or a range reaching its end). Throws on anything that doesn't open, including a body
 * cut short.
 */
export class BodyOpener {
  private key: Uint8Array | null = null;
  private buf: Uint8Array = new Uint8Array(0);
  private index: number;
  constructor(
    private readonly fileKey: Uint8Array,
    private readonly what: string,
    first = 0,
  ) {
    this.index = first;
  }

  /** The chunk the next opened bytes belong to. */
  get next(): number {
    return this.index;
  }

  /** Every whole chunk these bytes complete, opened; the last chunk waits for `end`. */
  push(bytes: Uint8Array): Uint8Array[] {
    this.buf = this.buf.length ? concat(this.buf, bytes) : bytes;
    if (!this.key) {
      if (this.buf.length < GUEST_SALT) return [];
      this.key = bodyKey(this.fileKey, this.buf.slice(0, GUEST_SALT), this.what);
      this.buf = this.buf.subarray(GUEST_SALT);
    }
    const out: Uint8Array[] = [];
    const whole = GUEST_CHUNK + GUEST_TAG;
    // Only a chunk with more after it is surely not the last.
    while (this.buf.length > whole) {
      out.push(open(this.key, this.index++, this.buf.subarray(0, whole)));
      this.buf = this.buf.subarray(whole);
    }
    return out;
  }

  /** The rest, opened as the last chunk of what was asked for (the body's last when `toEnd`). */
  end(toEnd = true): Uint8Array {
    if (!this.key || this.buf.length < GUEST_TAG) throw new Error("Cut short");
    const plain = open(this.key, this.index++, this.buf, toEnd);
    this.buf = new Uint8Array(0);
    return plain;
  }
}
