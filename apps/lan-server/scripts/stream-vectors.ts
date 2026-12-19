// Writes packages/protocol/fixtures/stream-vectors.json: a run of a streamed file's pieces as the laptops seal them,
// for the Android app's tests to open byte for byte, beside a run the Android app sealed, for the laptops' to open
// (test/stream-vectors.test.ts). Uses the keys of crypto-vectors.json, so it can be made again without touching that file.
// Run: npx tsx scripts/stream-vectors.ts
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { importIdentity, sealPieces, sharedKey, STREAM_PIECE } from "../src/pair-crypto.js";

const fixtures = join(import.meta.dirname, "../../../packages/protocol/fixtures");
const keys = JSON.parse(readFileSync(join(fixtures, "crypto-vectors.json"), "utf8"));
// Pieces 0 to 2 sealed by the Android app's PairCrypto.sealPieces as B, for A (made once by a phone test): kept as they are.
const sealedPiecesByB: string = JSON.parse(readFileSync(join(fixtures, "stream-vectors.json"), "utf8")).sealedPiecesByB;
const a = importIdentity(keys.a.privateKey);
const messageId = "5d2e8f1a-6b3c-4d7e-9f0a-1b2c3d4e5f6a";
// Four pieces, the last a short one: pieces 1 to 3 cover a piece in the middle and the file's last.
const size = 3 * STREAM_PIECE + 7;
const plain = Buffer.from(Array.from({ length: size }, (_, i) => i % 251));
const [from, to] = [1, 3];
const chunks: Buffer[] = [];
for await (const c of Readable.from([plain.subarray(from * STREAM_PIECE)]).pipe(sealPieces(sharedKey(a, keys.b.publicKey), `landrop-stream:${messageId}`, size, from, to))) chunks.push(c as Buffer);

writeFileSync(
  join(fixtures, "stream-vectors.json"),
  JSON.stringify(
    {
      /** Bytes i % 251 for i below size; pieces [from, to] of them sealed by crypto-vectors.json's A for its B, labelled "landrop-stream:<messageId>". */
      messageId,
      size,
      from,
      to,
      sealedPiecesByA: Buffer.concat(chunks).toString("base64url"),
      /** Pieces [0, 2] of the same bytes, sealed by the Android app as B for A. */
      sealedPiecesByB,
    },
    null,
    2,
  ) + "\n",
);
