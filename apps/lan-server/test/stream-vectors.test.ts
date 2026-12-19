import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { importIdentity, openPieces, pieceCount, sealPieces, sealedPiecesSize, sharedKey, STREAM_PIECE } from "../src/pair-crypto.js";

// Streams between a laptop and a phone work only if both seal and open a file's pieces byte for byte alike: this file
// holds pieces the laptops sealed (the Android app's tests open them) and pieces the Android app sealed (opened here).
const fixtures = join(__dirname, "../../../packages/protocol/fixtures");
const keys = JSON.parse(readFileSync(join(fixtures, "crypto-vectors.json"), "utf8"));
const v = JSON.parse(readFileSync(join(fixtures, "stream-vectors.json"), "utf8"));
const a = importIdentity(keys.a.privateKey);
const b = importIdentity(keys.b.privateKey);
const label = `landrop-stream:${v.messageId}`;
const plain = Buffer.from(Array.from({ length: v.size }, (_, i) => i % 251));
const collect = async (r: NodeJS.ReadableStream) => {
  const chunks: Buffer[] = [];
  for await (const c of r) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
};
const open = (key: Buffer, bytes: Buffer, from: number, to: number, l = label) => collect(Readable.from([bytes]).pipe(openPieces(key, l, v.size, from, to)));
const pieces = (from: number, to: number) => plain.subarray(from * STREAM_PIECE, Math.min(v.size, (to + 1) * STREAM_PIECE));

describe("the stream vectors the Android app is checked against", () => {
  it("open pieces a phone sealed, as the laptop receiving its stream does", async () => {
    const byPhone = Buffer.from(v.sealedPiecesByB, "base64url");
    expect(byPhone.length).toBe(sealedPiecesSize(v.size, 0, 2));
    expect(await open(sharedKey(a, b.publicKey), byPhone, 0, 2)).toEqual(pieces(0, 2));
  });

  it("hold pieces the laptops sealed, which still open, including the file's short last piece", async () => {
    const byLaptop = Buffer.from(v.sealedPiecesByA, "base64url");
    expect(pieceCount(v.size)).toBe(4);
    expect(byLaptop.length).toBe(sealedPiecesSize(v.size, v.from, v.to));
    expect(await open(sharedKey(b, a.publicKey), byLaptop, v.from, v.to)).toEqual(pieces(v.from, v.to));
  });

  it("refuse pieces changed, cut short, moved, asked as the wrong run or passed off as another file's", async () => {
    const key = sharedKey(a, b.publicKey);
    const byPhone = Buffer.from(v.sealedPiecesByB, "base64url");
    const changed = Buffer.from(byPhone);
    changed[100]! ^= 1;
    await expect(open(key, changed, 0, 2)).rejects.toThrow();
    await expect(open(key, byPhone.subarray(0, byPhone.length - 1), 0, 2)).rejects.toThrow();
    await expect(open(key, Buffer.concat([byPhone, Buffer.from([0])]), 0, 2)).rejects.toThrow();
    // The same bytes taken for pieces 1 to 3: each piece's number is in what's checked.
    await expect(open(key, byPhone, 1, 3)).rejects.toThrow();
    await expect(open(key, byPhone, 0, 2, "landrop-stream:other")).rejects.toThrow();
  });

  it("seal any run so it opens, and the whole file as a stored file is sealed", async () => {
    const key = sharedKey(a, b.publicKey);
    for (const [from, to] of [[0, 0], [2, 3], [0, 3]] as const) {
      const sealed = await collect(Readable.from([pieces(from, to)]).pipe(sealPieces(key, label, v.size, from, to)));
      expect(sealed.length).toBe(sealedPiecesSize(v.size, from, to));
      expect(await open(key, sealed, from, to)).toEqual(pieces(from, to));
    }
    expect(() => sealPieces(key, label, v.size, 2, 4)).toThrow();
    expect(() => sealPieces(key, label, v.size, 2, 1)).toThrow();
  });
});
