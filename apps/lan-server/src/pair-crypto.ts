import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, sign as signData, verify as verifyData, type KeyObject, timingSafeEqual } from "node:crypto";
import { Transform } from "node:stream";

/**
 * A device's long-term identity: a P-256 key pair. P-256 because every Android version LANDrop supports has it built
 * in (X25519 and Ed25519 only arrive in Android 13), and Node's crypto has it too.
 */
export interface Identity {
  id: string;
  /** The uncompressed public point, base64url: what other devices pair with and check signatures against. */
  publicKey: string;
  privateKey: KeyObject;
}

/** A device's id: the start of its public key's SHA-256, so nobody can claim an id without its key. */
export function deviceIdOf(publicKey: string): string {
  return createHash("sha256").update(Buffer.from(publicKey, "base64url")).digest("hex").slice(0, 32);
}

const rawPublicKey = (key: KeyObject): string => {
  const { x, y } = key.export({ format: "jwk" });
  return Buffer.concat([Buffer.from([4]), Buffer.from(x!, "base64url"), Buffer.from(y!, "base64url")]).toString("base64url");
};

export function newIdentity(): Identity {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const raw = rawPublicKey(publicKey);
  return { id: deviceIdOf(raw), publicKey: raw, privateKey };
}

/** The private key as stored (PKCS#8, base64url), and back. */
export const exportPrivateKey = (key: KeyObject): string => key.export({ format: "der", type: "pkcs8" }).toString("base64url");
export function importIdentity(privateKey: string): Identity {
  const key = createPrivateKey({ key: Buffer.from(privateKey, "base64url"), format: "der", type: "pkcs8" });
  const raw = rawPublicKey(key);
  return { id: deviceIdOf(raw), publicKey: raw, privateKey: key };
}

// ---------- Pairing codes ----------

const hash = (...parts: string[]) => {
  const h = createHash("sha256");
  // Lengths go in too, so no two different lists of parts hash alike.
  for (const part of parts) h.update(`${part.length}:${part}`);
  return h.digest();
};

/** A pairing side's random value: 16 bytes, base64url. */
export const nonce = (): string => randomBytes(16).toString("base64url");

/** Binds the asked side to its random value before it sees the asker's. */
export const commit = (publicKey: string, value: string): string => hash("landrop-commit", publicKey, value).toString("base64url");

/** The key this laptop vouches for its own messages with: only it can work it out, from its private key. */
export const ownMessageKey = (identity: Identity): Buffer =>
  Buffer.from(hkdfSync("sha256", identity.privateKey.export({ format: "der", type: "pkcs8" }), Buffer.alloc(0), "landrop-own-message", 32));

/**
 * This laptop's word that it sent a message, kept by the other laptop and given back with a history: a message
 * given back as this laptop's is only kept if the word checks, so the giver can't put words in its mouth.
 */
export function vouch(key: Buffer, m: { id: string; createdAt: number; text?: string; sha256?: string }): string {
  const h = createHmac("sha256", key);
  for (const part of [m.id, String(m.createdAt), m.text ?? "", m.sha256 ?? ""]) h.update(`${part.length}:${part}`);
  return h.digest("base64url");
}

/**
 * What a paired device writes over Bluetooth to say who it is, to the one device that can tell: 8 bytes from their
 * shared key and the challenge that device just gave. To anyone else it's noise, and it's never the same twice.
 */
export function bluetoothHint(key: Buffer, challenge: Buffer): Buffer {
  return createHmac("sha256", key).update("landrop-ble-hello").update(challenge).digest().subarray(0, 8);
}

/** What a Bluetooth answer is sealed under: tied to its challenge, so an old answer can't be played again. */
export const bluetoothLabel = (challenge: Buffer) => `landrop-ble:${challenge.toString("hex")}`;

/**
 * One round of proving the typed code, Bluetooth's "passkey entry": binds one bit of the code to this side's random
 * value for this round, so a side that doesn't know the bit can only guess it, and each round halves its chance.
 */
export function passkeyCommit(value: string, requestId: string, round: number, committerKey: string, otherKey: string, bit: number): string {
  const h = createHmac("sha256", value);
  for (const part of ["landrop-passkey", requestId, String(round), committerKey, otherKey, String(bit)]) h.update(`${part.length}:${part}`);
  return h.digest("base64url");
}

/**
 * The 6 digits both people check: from both keys and both random values, in asker-then-asked order. A device in
 * the middle pairs with each side under its own key, so the two sides' digits only agree by a one-in-a-million
 * chance, and the commitment stops it from trying values until they do.
 */
export function digits(askerKey: string, askedKey: string, askerNonce: string, askedNonce: string): string {
  return String(hash("landrop-digits", askerKey, askedKey, askerNonce, askedNonce).readUInt32BE(0) % 1_000_000).padStart(6, "0");
}

/**
 * The security code two paired laptops can compare at any time: twelve digits from both keys, in either order, so
 * both work out the same. A device in the middle when they paired would have given each a different key, so the
 * codes wouldn't match.
 */
export function securityCode(keyA: string, keyB: string): string {
  const [first, second] = [keyA, keyB].sort();
  const h = hash("landrop-security-code", first!, second!);
  return [0, 4, 8].map((at) => String(h.readUInt32BE(at) % 10_000).padStart(4, "0")).join("");
}

// ---------- Signed requests ----------

export interface SignedRequest {
  method: string;
  path: string;
  body: string;
  at: number;
  nonce: string;
}

const signedBytes = (r: SignedRequest) => hash("landrop-request", r.method.toUpperCase(), r.path, hash(r.body).toString("hex"), String(r.at), r.nonce);

export function sign(privateKey: KeyObject, request: SignedRequest): string {
  return signData("sha256", signedBytes(request), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
}

const publicKeyObject = (publicKey: string): KeyObject => {
  const raw = Buffer.from(publicKey, "base64url");
  return createPublicKey({
    key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33, 65).toString("base64url") },
    format: "jwk",
  });
};

export function verify(publicKey: string, request: SignedRequest, signature: string): boolean {
  try {
    return verifyData("sha256", signedBytes(request), { key: publicKeyObject(publicKey), dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));
  } catch {
    return false;
  }
}

// ---------- Signed Wi-Fi Lounge cards ----------

/** What a Lounge card's signature covers: the card as LoungeMessageSchema has it, and `key`/`sig` once signed. */
export interface LoungeCard {
  id: string;
  senderId: string;
  createdAt: number;
  text?: string;
  file?: { name: string; size: number; mimeType: string; holder: string; sha256?: string; expiresAt?: number; thumb?: string };
  replyTo?: { id: string };
  editedAt?: number;
  stopped?: true;
  deleted?: true;
  key?: string;
  sig?: string;
}

/**
 * The exact bytes a Lounge card's signature covers, the same in the Android app (PairCrypto.loungeSignedBytes): a fixed
 * list of fields, each 0x00 when absent, or 0x01, its UTF-8 length as 4 bytes big-endian, then its UTF-8 bytes.
 * Numbers are written in decimal, true as "1". Not JSON, which two languages needn't write alike.
 */
export function loungeSignedBytes(m: LoungeCard): Buffer {
  const fields = [
    "landrop-lounge-v1",
    m.id,
    m.senderId,
    String(m.createdAt),
    m.text,
    m.file?.name,
    m.file && String(m.file.size),
    m.file?.mimeType,
    m.file?.sha256,
    m.file?.holder,
    m.file?.expiresAt === undefined ? undefined : String(m.file.expiresAt),
    m.file?.thumb,
    m.replyTo?.id,
    m.editedAt === undefined ? undefined : String(m.editedAt),
    m.stopped ? "1" : undefined,
    m.deleted ? "1" : undefined,
  ];
  return Buffer.concat(
    fields.map((f) => {
      if (f === undefined) return Buffer.from([0]);
      const bytes = Buffer.from(f, "utf8");
      const head = Buffer.alloc(5);
      head[0] = 1;
      head.writeUInt32BE(bytes.length, 1);
      return Buffer.concat([head, bytes]);
    }),
  );
}

/** The card as signed by `identity`: its key and signature added, anything signed before replaced. */
export function signLounge<T extends LoungeCard>(identity: Identity, m: T): T {
  const { key: _key, sig: _sig, ...card } = m;
  const sig = signData("sha256", loungeSignedBytes(card), { key: identity.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return { ...card, key: identity.publicKey, sig } as T;
}

/** Who signed a Lounge card: their id; undefined when it isn't signed; false when it's half signed or doesn't check. */
export function loungeSigner(m: LoungeCard): string | undefined | false {
  if (m.key === undefined && m.sig === undefined) return undefined;
  if (m.key === undefined || m.sig === undefined || Buffer.from(m.key, "base64url")[0] !== 4) return false;
  try {
    const ok = verifyData("sha256", loungeSignedBytes(m), { key: publicKeyObject(m.key), dsaEncoding: "ieee-p1363" }, Buffer.from(m.sig, "base64url"));
    return ok ? deviceIdOf(m.key) : false;
  } catch {
    return false;
  }
}

// ---------- Groups of paired devices ----------

/**
 * A group's id made from its creator's public key and a random salt (both base64url): "grp:" + the first 16 bytes of
 * hash("landrop-group", key, salt), in hex, the same form as the random ids groups had before. Whoever shows a key and
 * salt that make the id is the one who made it: nobody else can find another key that fits. The Android app's
 * PairCrypto.groupIdOf makes the same.
 */
export function groupIdOf(creatorKey: string, salt: string): string {
  return `grp:${hash("landrop-group", creatorKey, salt).subarray(0, 16).toString("hex")}`;
}

/** Whether `creatorKey` and `salt` made group `groupId`: its creator is then deviceIdOf(creatorKey). */
export function groupCreatorProven(groupId: string, creatorKey: string | undefined, salt: string | undefined): creatorKey is string {
  if (!creatorKey || !salt) return false;
  try {
    return Buffer.from(creatorKey, "base64url")[0] === 4 && groupIdOf(creatorKey, salt) === groupId;
  } catch {
    return false;
  }
}

const groupRemovalDigest = (groupId: string, member: string, at: number) => hash("landrop-group-remove", groupId, member, String(at));

/** The creator's signature that it removed `member` from `groupId` at `at`: signed, not encrypted. */
export function signGroupRemoval(identity: Identity, groupId: string, member: string, at: number): string {
  return signData("sha256", groupRemovalDigest(groupId, member, at), { key: identity.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
}

export function groupRemovalValid(creatorKey: string, groupId: string, member: string, at: number, sig: string | undefined): boolean {
  if (!sig) return false;
  try {
    return verifyData("sha256", groupRemovalDigest(groupId, member, at), { key: publicKeyObject(creatorKey), dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url"));
  } catch {
    return false;
  }
}

// ---------- Proving who answers ----------

/**
 * This device's answer to a health check's challenge: its signature over the challenge and its id, which only it can
 * make. Anyone holding its public key can check it; nobody can replay it to another challenge.
 */
export function proveHealth(identity: Identity, challenge: string): string {
  return signData("sha256", hash("landrop-health", challenge, identity.id), { key: identity.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
}

export function healthProven(publicKey: string, id: string, challenge: string, proof: string): boolean {
  try {
    return verifyData("sha256", hash("landrop-health", challenge, id), { key: publicKeyObject(publicKey), dsaEncoding: "ieee-p1363" }, Buffer.from(proof, "base64url"));
  } catch {
    return false;
  }
}

/** A paired device's word that it got the request with `nonce`: only the two of them can make it. */
export function deliveryReceipt(key: Buffer, nonce: string): string {
  return createHmac("sha256", key).update("landrop-receipt").update(nonce).digest().subarray(0, 16).toString("base64url");
}

export function receiptValid(key: Buffer, nonce: string, receipt: string | null | undefined): boolean {
  const want = Buffer.from(deliveryReceipt(key, nonce));
  const got = Buffer.from(receipt ?? "");
  return got.length === want.length && timingSafeEqual(got, want);
}

/**
 * A paired device's own time, told to one whose request it refused as too far off: "time.mac", where only the two of
 * them can make the mac, bound to the refused request's nonce. So a wrong time can't be planted by anyone else.
 */
export function toldTime(key: Buffer, time: number, nonce: string): string {
  return `${time}.${createHmac("sha256", key).update("landrop-time").update(String(time)).update(nonce).digest().subarray(0, 16).toString("base64url")}`;
}

/** The time in a `toldTime` header, if it's really from that device for that request. */
export function timeTold(key: Buffer, header: string | null | undefined, nonce: string): number | undefined {
  const time = Number(header?.split(".")[0]);
  if (!header || !Number.isSafeInteger(time)) return undefined;
  const want = Buffer.from(toldTime(key, time, nonce));
  const got = Buffer.from(header);
  return got.length === want.length && timingSafeEqual(got, want) ? time : undefined;
}

/** The headers that prove a request comes from this device: who, when, a one-time value and the signature. */
export function signedHeaders(identity: Identity, method: string, path: string, body: string, at = Date.now()): Record<string, string> {
  const once = nonce();
  return {
    authorization: `Peer ${identity.id}`,
    "x-landrop-at": String(at),
    "x-landrop-nonce": once,
    "x-landrop-sig": sign(identity.privateKey, { method, path, body, at, nonce: once }),
  };
}

// ---------- Sealing: only the two paired laptops can read what they send ----------

/**
 * The key two paired laptops share, worked out by each from its own private key and the other's public key (ECDH),
 * so it never travels. HKDF turns the raw secret into an AES-256 key tied to these two keys.
 */
export function sharedKey(identity: Identity, theirPublicKey: string): Buffer {
  const secret = diffieHellman({ privateKey: identity.privateKey, publicKey: publicKeyObject(theirPublicKey) });
  const pair = [identity.publicKey, theirPublicKey].sort().join(".");
  return Buffer.from(hkdfSync("sha256", secret, "landrop-pair-v1", pair, 32));
}

const TAG = 16;

/**
 * Seals `plain` with AES-256-GCM under a fresh random 12-byte IV: IV, ciphertext and tag, base64url. `label` says
 * what it is for (who sent it, which file); opening it under any other label fails, so it can't be passed off as
 * something else.
 */
export function seal(key: Buffer, plain: string | Buffer, label: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(label));
  return Buffer.concat([iv, cipher.update(plain), cipher.final(), cipher.getAuthTag()]).toString("base64url");
}

/** Opens what `seal` made; throws if the key or label is wrong or any byte was changed. */
export function open(key: Buffer, sealed: string, label: string): Buffer {
  const bytes = Buffer.from(sealed, "base64url");
  if (bytes.length < 12 + TAG) throw new Error("Too short to be sealed");
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12)).setAAD(Buffer.from(label));
  decipher.setAuthTag(bytes.subarray(bytes.length - TAG));
  return Buffer.concat([decipher.update(bytes.subarray(12, bytes.length - TAG)), decipher.final()]);
}

/**
 * Files go sealed in 64 KB pieces, so they stream without being held in memory. Each piece's IV is the file's random
 * 8-byte start and the piece's number, and its label says which piece and whether it's the last: pieces can't be
 * reordered, dropped or cut short unnoticed.
 */
const PIECE = 64 * 1024;
const pieces = (size: number) => Math.max(1, Math.ceil(size / PIECE));
const pieceIv = (start: Buffer, i: number) => {
  const iv = Buffer.alloc(12);
  start.copy(iv);
  iv.writeUInt32BE(i, 8);
  return iv;
};
const pieceLabel = (label: string, i: number, last: boolean) => Buffer.from(`${label}:${i}:${last ? 1 : 0}`);

/** How many bytes a file of `size` bytes is once sealed. */
export const sealedSize = (size: number): number => 8 + size + TAG * pieces(size);

export function sealStream(key: Buffer, label: string): Transform {
  const start = randomBytes(8);
  let pending = Buffer.alloc(0);
  let i = 0;
  const piece = (plain: Buffer, last: boolean) => {
    const cipher = createCipheriv("aes-256-gcm", key, pieceIv(start, i)).setAAD(pieceLabel(label, i, last));
    i++;
    return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  };
  return new Transform({
    construct(callback) {
      this.push(start);
      callback();
    },
    transform(chunk: Buffer, _encoding, callback) {
      pending = Buffer.concat([pending, chunk]);
      // A full piece goes only once more follows it: the last piece is sealed as the last.
      while (pending.length > PIECE) {
        this.push(piece(pending.subarray(0, PIECE), false));
        pending = pending.subarray(PIECE);
      }
      callback();
    },
    flush(callback) {
      this.push(piece(pending, true));
      callback();
    },
  });
}

/** Opens what `sealStream` made for a file of `size` bytes; errors if anything is missing, extra or changed. */
export function openStream(key: Buffer, label: string, size: number): Transform {
  const count = pieces(size);
  let start: Buffer | undefined;
  let pending = Buffer.alloc(0);
  let i = 0;
  const sealedLength = (n: number) => (n === count - 1 ? size - (count - 1) * PIECE : PIECE) + TAG;
  const openPieces = (push: (b: Buffer) => void) => {
    if (!start) {
      if (pending.length < 8) return;
      start = pending.subarray(0, 8);
      pending = pending.subarray(8);
    }
    while (i < count && pending.length >= sealedLength(i)) {
      const bytes = pending.subarray(0, sealedLength(i));
      pending = pending.subarray(bytes.length);
      const decipher = createDecipheriv("aes-256-gcm", key, pieceIv(start, i)).setAAD(pieceLabel(label, i, i === count - 1));
      decipher.setAuthTag(bytes.subarray(bytes.length - TAG));
      push(Buffer.concat([decipher.update(bytes.subarray(0, bytes.length - TAG)), decipher.final()]));
      i++;
    }
    if (i === count && pending.length) throw new Error("More bytes than the file has");
  };
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      pending = Buffer.concat([pending, chunk]);
      try {
        openPieces((b) => this.push(b));
        callback();
      } catch (err) {
        callback(err as Error);
      }
    },
    flush(callback) {
      callback(i === count && !pending.length ? null : new Error("The file was cut short"));
    },
  });
}
// ---------- Streams: any run of a file's pieces, sealed as asked, so a video plays and jumps from its sender ----------

/** The bytes in each piece of a streamed file: a range is asked for in whole pieces (the Android app's STREAM_PIECE). */
export const STREAM_PIECE = PIECE;

/** How many pieces a file of `size` bytes has. */
export const pieceCount = (size: number): number => pieces(size);

const pieceLength = (size: number, i: number) => (i === pieces(size) - 1 ? size - i * PIECE : PIECE);

/** Whether [from, to] are pieces of a file of `size` bytes. */
export const validPieces = (size: number, from: number, to: number): boolean =>
  Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= 0 && to >= from && to < pieces(size);

/** How many bytes pieces [from, to] of a file of `size` bytes are once sealed. */
export const sealedPiecesSize = (size: number, from: number, to: number): number => {
  let n = 8;
  for (let i = from; i <= to; i++) n += pieceLength(size, i) + TAG;
  return n;
};

/**
 * Seals pieces [from, to] of a file of `size` bytes, whose plain bytes (from piece `from` on) are written to it, as the
 * Android app's PairCrypto.sealPieces does: a fresh random 8-byte start, then each piece with the IV start‖its number
 * and the label "<label>:<number>:<1 if the file's last, else 0>". Its number and the file's end are in what's
 * checked, so no piece can be moved, swapped for another file's or the stream cut short unnoticed. Sealing [0, last]
 * makes exactly what sealStream makes.
 */
export function sealPieces(key: Buffer, label: string, size: number, from: number, to: number): Transform {
  if (!validPieces(size, from, to)) throw new Error("No such pieces");
  const start = randomBytes(8);
  const count = pieces(size);
  let pending = Buffer.alloc(0);
  let i = from;
  const piece = (plain: Buffer) => {
    const cipher = createCipheriv("aes-256-gcm", key, pieceIv(start, i)).setAAD(pieceLabel(label, i, i === count - 1));
    i++;
    return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  };
  return new Transform({
    construct(callback) {
      this.push(start);
      callback();
    },
    transform(chunk: Buffer, _encoding, callback) {
      pending = Buffer.concat([pending, chunk]);
      while (i <= to && pending.length >= pieceLength(size, i)) {
        const length = pieceLength(size, i);
        this.push(piece(pending.subarray(0, length)));
        pending = pending.subarray(length);
      }
      if (i > to && pending.length) return callback(new Error("More bytes than the pieces have"));
      callback();
    },
    flush(callback) {
      // An empty file's only piece has nothing to wait for.
      if (i === to && pieceLength(size, i) === 0) this.push(piece(Buffer.alloc(0)));
      callback(i > to ? null : new Error("Shorter than it was"));
    },
  });
}

/**
 * Opens what sealPieces (here or on a phone) made for pieces [from, to] of a file of `size` bytes, passing on each
 * piece's plain bytes once it's checked; errors if anything is missing, extra or changed.
 */
export function openPieces(key: Buffer, label: string, size: number, from: number, to: number): Transform {
  if (!validPieces(size, from, to)) throw new Error("No such pieces");
  const count = pieces(size);
  let start: Buffer | undefined;
  let pending = Buffer.alloc(0);
  let i = from;
  const open = (push: (b: Buffer) => void) => {
    if (!start) {
      if (pending.length < 8) return;
      start = pending.subarray(0, 8);
      pending = pending.subarray(8);
    }
    while (i <= to && pending.length >= pieceLength(size, i) + TAG) {
      const bytes = pending.subarray(0, pieceLength(size, i) + TAG);
      pending = pending.subarray(bytes.length);
      const decipher = createDecipheriv("aes-256-gcm", key, pieceIv(start, i)).setAAD(pieceLabel(label, i, i === count - 1));
      decipher.setAuthTag(bytes.subarray(bytes.length - TAG));
      push(Buffer.concat([decipher.update(bytes.subarray(0, bytes.length - TAG)), decipher.final()]));
      i++;
    }
    if (i > to && pending.length) throw new Error("More bytes than the pieces have");
  };
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      pending = Buffer.concat([pending, chunk]);
      try {
        open((b) => this.push(b));
        callback();
      } catch (err) {
        callback(err as Error);
      }
    },
    flush(callback) {
      try {
        open((b) => this.push(b));
      } catch (err) {
        return callback(err as Error);
      }
      callback(i > to && !pending.length ? null : new Error("The pieces were cut short"));
    },
  });
}
