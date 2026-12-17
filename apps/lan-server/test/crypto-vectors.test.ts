import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bluetoothHint, bluetoothLabel, commit, deviceIdOf, digits, securityCode, importIdentity, loungeSignedBytes, loungeSigner, open, ownMessageKey, passkeyCommit, sharedKey, verify, vouch } from "../src/pair-crypto.js";

// The Android app's tests check its crypto against this file. If this code changes what it makes, the file must be
// made again (scripts/crypto-vectors.ts) and the Android app must still match it, or phones stop pairing with laptops.
const v = JSON.parse(readFileSync(join(__dirname, "../../../packages/protocol/fixtures/crypto-vectors.json"), "utf8"));

describe("the crypto vectors the Android app is checked against", () => {
  const a = importIdentity(v.a.privateKey);
  const b = importIdentity(v.b.privateKey);

  it("still come out of the laptops' crypto", () => {
    expect([a.publicKey, a.id, b.publicKey, deviceIdOf(a.publicKey)]).toEqual([v.a.publicKey, v.a.id, v.b.publicKey, v.deviceIdOfA]);
    expect(commit(b.publicKey, v.nonceB)).toBe(v.commitB);
    expect(digits(a.publicKey, b.publicKey, v.nonceA, v.nonceB)).toBe(v.digits);
    expect(securityCode(a.publicKey, b.publicKey)).toBe(v.securityCode);
    expect([0, 1].map((bit) => passkeyCommit(v.nonceA, v.requestId, 7, a.publicKey, b.publicKey, bit))).toEqual(v.passkeyCommit);
    expect(vouch(ownMessageKey(a), v.message)).toBe(v.vouchA);
    expect(sharedKey(a, b.publicKey).toString("hex")).toBe(v.sharedKey);
    expect(sharedKey(b, a.publicKey).toString("hex")).toBe(v.sharedKey);
  });

  it("hold a signature and a sealed event the laptops accept", () => {
    expect(verify(a.publicKey, v.request, v.signatureA)).toBe(true);
    expect(open(sharedKey(b, a.publicKey), v.sealedByA, `landrop-event:${a.id}`).toString()).toBe(v.event);
  });

  it("hold the Bluetooth hint both sides make, and an answer only its challenge opens", () => {
    const challenge = Buffer.from(v.bluetoothChallenge, "hex");
    expect(bluetoothHint(sharedKey(a, b.publicKey), challenge).toString("hex")).toBe(v.bluetoothHint);
    expect(bluetoothHint(sharedKey(b, a.publicKey), challenge).toString("hex")).toBe(v.bluetoothHint);
    expect(open(sharedKey(b, a.publicKey), v.bluetoothSealedByA, bluetoothLabel(challenge)).toString()).toBe(v.bluetoothPayload);
    expect(() => open(sharedKey(b, a.publicKey), v.bluetoothSealedByA, bluetoothLabel(Buffer.alloc(16)))).toThrow();
  });

  // A Lounge card's signature is checked by phones and laptops alike: both must build the very same bytes from a card,
  // or one side would drop the other's messages as forged.
  it("hold signed Lounge cards whose bytes and signatures the laptops agree with", () => {
    v.loungeCards.forEach((card: Parameters<typeof loungeSigner>[0], i: number) => {
      expect(loungeSignedBytes(card).toString("hex")).toBe(v.loungeBytes[i]);
      expect(loungeSigner(card)).toBe(a.id);
      // Changed after signing, or signed by someone else's key: refused.
      expect(loungeSigner({ ...card, senderId: b.id })).toBe(false);
      expect(loungeSigner({ ...card, key: b.publicKey })).toBe(false);
    });
  });
});
