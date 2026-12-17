// Writes packages/protocol/fixtures/crypto-vectors.json: values the laptops' pairing crypto makes, for the Android
// app's tests to match byte for byte. test/crypto-vectors.test.ts checks the file still matches this code.
// Run: npx tsx scripts/crypto-vectors.ts
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { LOUNGE_DELETED_TEXT } from "@landrop/protocol";
import { bluetoothHint, bluetoothLabel, commit, deviceIdOf, digits, securityCode, exportPrivateKey, loungeSignedBytes, newIdentity, ownMessageKey, passkeyCommit, seal, sealStream, sharedKey, sign, signLounge, vouch } from "../src/pair-crypto.js";

const a = newIdentity();
const b = newIdentity();
const [nonceA, nonceB] = ["q83vEjRWeJCrze8SNFZ4kA", "AAECAwQFBgcICQoLDA0ODw"];
const requestId = "6f1c2a4e-8b3d-4f5a-9c7e-1d2b3a4c5e6f";
const bluetoothChallenge = Buffer.from(Array.from({ length: 16 }, (_, i) => i));
const bluetoothPayload = JSON.stringify({ id: a.id, name: "Sayyam's Mac", v: 3, urls: ["http://192.168.1.20:4545"] });
const message = { id: "0b6e1f2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b", createdAt: 1796486853010, text: "Hi from the laptop — ünïcode 👋" };
const request = { method: "POST", path: "/api/v1/peer/events", body: '{"sealed":"abc"}', at: 1796486853010, nonce: nonceA };
// A file just over one 64 KB piece, so the piece numbering and the last-piece label are both covered.
const file = Buffer.from(Array.from({ length: 64 * 1024 + 5 }, (_, i) => i % 251));
const sealer = sealStream(sharedKey(a, b.publicKey), `landrop-file:${message.id}`);
const sealedFile: Buffer[] = [];
sealer.on("data", (chunk: Buffer) => sealedFile.push(chunk));
sealer.end(file);
await new Promise((resolve) => sealer.on("end", resolve));
// Signed Wi-Fi Lounge cards: a file's (every file field, a reply, stopped), words edited, and a deletion for everyone.
const loungeCards = [
  {
    id: "3a1f6c2e-9b4d-4e7a-8c5f-2d1e0b9a8c7d",
    senderId: a.id,
    senderName: "Sayyam's Mac",
    createdAt: 1796486853010,
    file: { name: "Résumé — final 👋.pdf", size: 70_000, mimeType: "application/pdf", holder: a.id, sha256: "cd".repeat(32), expiresAt: 1796573253010, thumb: "data:image/jpeg;base64,/9j/4AAQ" },
    replyTo: { id: "0b6e1f2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b", senderId: b.id, senderName: "Pixel", preview: "Send it over" },
    stopped: true as const,
  },
  { id: "7c2d4e6f-1a3b-4c5d-9e8f-0a1b2c3d4e5f", senderId: a.id, senderName: "Sayyam's Mac", createdAt: 1796486853010, text: "Hi Lounge — ünïcode 👋", editedAt: 1796486860000 },
  { id: "7c2d4e6f-1a3b-4c5d-9e8f-0a1b2c3d4e5f", senderId: a.id, senderName: "Sayyam's Mac", createdAt: 1796486853010, text: LOUNGE_DELETED_TEXT, editedAt: 1796486900000, deleted: true as const },
].map((card) => signLounge(a, card));
const event = JSON.stringify({ type: "message", message: { ...message, chatId: `pair:${a.id}` } });

const vectors = {
  a: { privateKey: exportPrivateKey(a.privateKey), publicKey: a.publicKey, id: a.id },
  b: { privateKey: exportPrivateKey(b.privateKey), publicKey: b.publicKey, id: b.id },
  deviceIdOfA: deviceIdOf(a.publicKey),
  nonceA,
  nonceB,
  commitB: commit(b.publicKey, nonceB),
  digits: digits(a.publicKey, b.publicKey, nonceA, nonceB),
  securityCode: securityCode(a.publicKey, b.publicKey),
  requestId,
  passkeyCommit: [0, 1].map((bit) => passkeyCommit(nonceA, requestId, 7, a.publicKey, b.publicKey, bit)),
  message,
  vouchA: vouch(ownMessageKey(a), message),
  vouchFileA: vouch(ownMessageKey(a), { id: message.id, createdAt: message.createdAt, sha256: "ab".repeat(32) }),
  request,
  signatureA: sign(a.privateKey, request),
  sharedKey: sharedKey(a, b.publicKey).toString("hex"),
  event,
  sealedByA: seal(sharedKey(a, b.publicKey), event, `landrop-event:${a.id}`),
  /** Bluetooth: the hint either side makes for this challenge, and A's answer sealed for it. */
  bluetoothChallenge: bluetoothChallenge.toString("hex"),
  bluetoothHint: bluetoothHint(sharedKey(a, b.publicKey), bluetoothChallenge).toString("hex"),
  bluetoothPayload,
  bluetoothSealedByA: seal(sharedKey(a, b.publicKey), bluetoothPayload, bluetoothLabel(bluetoothChallenge)),
  /** Bytes i % 251 for i below fileSize, sealed by A with the label "landrop-file:<message id>". */
  fileSize: file.length,
  sealedFileByA: Buffer.concat(sealedFile).toString("base64url"),
  /** Lounge cards signed by A, and the exact bytes each signature covers (hex). */
  loungeCards,
  loungeBytes: loungeCards.map((card) => loungeSignedBytes(card).toString("hex")),
};
writeFileSync(join(import.meta.dirname, "../../../packages/protocol/fixtures/crypto-vectors.json"), JSON.stringify(vectors, null, 2) + "\n");
