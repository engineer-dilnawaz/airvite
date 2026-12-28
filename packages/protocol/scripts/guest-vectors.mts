// Writes fixtures/guest-vectors.json from src/guest-crypto.ts: fixed keys and random values in, what the guest channel
// makes of them out. The Android tests (GuestCryptoTest.kt) and the web tests (app/guest/crypto.test.ts) both check
// their own code against it. Run after any change to the guest crypto: npx tsx packages/protocol/scripts/guest-vectors.mts
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256 } from "@noble/hashes/sha2.js";
import { FrameCipher, agree, b64u, bodyKey, ephemeral, nonceOf, seal, sealBody, sessionKeys } from "../src/guest-crypto.ts";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const run = (from: number, n = 32) => Uint8Array.from({ length: n }, (_, i) => (from + i) & 0xff);

const inviteKey = run(0x00);
const serverRandom = run(0x40);
const clientRandom = run(0x80);
// Fixed ephemeral secrets (valid P-256 scalars) so the vectors are reproducible.
const host = ephemeral(run(0x11));
const guestEph = ephemeral(run(0x31));
const shared = agree(host.secret, guestEph.pub);
if (hex(agree(guestEph.secret, host.pub)) !== hex(shared)) throw new Error("ECDH sides differ");
const keys = sessionKeys(inviteKey, serverRandom, clientRandom, host.pub, guestEph.pub, shared);

// The hello's box, then two more frames from the guest: counters 0, 1, 2 on the guest-to-host key.
const g2h = new FrameCipher(keys.g2h);
const box = { ua: "Mozilla/5.0 (vectors)", name: "Guest é ✓" };
const helloBox = g2h.sealJson(box);
const pong = g2h.sealJson({ t: "pong" });
const pullBody = new TextEncoder().encode("bytes of a guest file");
const pull = g2h.sealPull(0xdeadbeef, pullBody);
const h2g = new FrameCipher(keys.h2g);
// The connection's file key travels only here, sealed.
const fileKey = run(0xa0);
const welcome = { t: "welcome", guestId: "0123456789abcdef0123456789abcdef", ticket: "tkt", fileKey: b64u(fileKey) };
const welcomeSealed = h2g.sealJson(welcome);

const salt = run(0xc0);
const what = "file:abcdefgh12345678";
const big = Uint8Array.from({ length: 64 * 1024 * 2 + 1000 }, (_, i) => i % 251);
const bigBody = sealBody(fileKey, salt, what, big);

const out = {
  note: "Made by packages/protocol/scripts/guest-vectors.mts from src/guest-crypto.ts. Bytes are hex; *Plain strings are UTF-8.",
  inviteKey: hex(inviteKey),
  serverRandom: hex(serverRandom),
  clientRandom: hex(clientRandom),
  hostSecret: hex(host.secret),
  hostPub: hex(host.pub),
  guestSecret: hex(guestEph.secret),
  guestPub: hex(guestEph.pub),
  shared: hex(shared),
  g2hKey: hex(keys.g2h),
  h2gKey: hex(keys.h2g),
  nonces: [
    { counter: 0, last: false, nonce: hex(nonceOf(0)) },
    { counter: 2 ** 32 + 5, last: false, nonce: hex(nonceOf(2 ** 32 + 5)) },
    { counter: 3, last: true, nonce: hex(nonceOf(3, true)) },
  ],
  helloBoxPlain: "\u0001" + JSON.stringify(box),
  helloBox: hex(helloBox),
  pong: hex(pong),
  pull: { counter: 2, req: 0xdeadbeef, payloadPlain: "bytes of a guest file", sealed: hex(pull) },
  welcomePlain: "\u0001" + JSON.stringify(welcome),
  welcome: hex(welcomeSealed),
  file: {
    fileKey: hex(fileKey),
    salt: hex(salt),
    what,
    key: hex(bodyKey(fileKey, salt, what)),
    small: { plain: "hi", body: hex(sealBody(fileKey, salt, what, new TextEncoder().encode("hi"))) },
    empty: { body: hex(sealBody(fileKey, salt, what, new Uint8Array(0))) },
    big: { size: big.length, pattern: "byte i = i % 251", bodyLength: bigBody.length, bodySha256: hex(sha256(bigBody)) },
    // Chunk 1 of the big body sealed on its own (not last): its 16-byte tag.
    chunk1Tag: hex(seal(bodyKey(fileKey, salt, what), 1, big.subarray(65536, 131072))).slice(-32),
  },
};
const file = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/guest-vectors.json");
writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
console.log(file);
