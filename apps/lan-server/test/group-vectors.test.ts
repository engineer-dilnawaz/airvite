import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { deviceIdOf, groupCreatorProven, groupIdOf, groupRemovalValid, importIdentity, newIdentity, signGroupRemoval } from "../src/pair-crypto.js";

// The Android app checks the same file (GroupSignatureTest). A removal is taken only when it's signed with the key its
// group's id was made from: if either side made the id or the signed bytes differently, every removal made on one
// would be thrown away by the other, and if either checked less, a member could remove people on the others' copies.
const fixtures = join(__dirname, "../../../packages/protocol/fixtures");
const v = JSON.parse(readFileSync(join(fixtures, "group-vectors.json"), "utf8"));
const keys = JSON.parse(readFileSync(join(fixtures, "crypto-vectors.json"), "utf8"));

describe("the group vectors the Android app is checked against", () => {
  const { groupId, creatorKey, creatorSalt, removal } = v;

  it("still come out of the laptops' crypto", () => {
    expect(creatorKey).toBe(keys.a.publicKey);
    expect(deviceIdOf(creatorKey)).toBe(v.creatorId);
    expect(groupIdOf(creatorKey, creatorSalt)).toBe(groupId);
    expect(groupRemovalValid(creatorKey, groupId, removal.member, removal.at, removal.sig)).toBe(true);
  });

  it("prove only the key and salt the id was made from", () => {
    expect(groupCreatorProven(groupId, creatorKey, creatorSalt)).toBe(true);
    // Someone else's key, even with the same salt, or another salt: not the maker.
    expect(groupCreatorProven(groupId, keys.b.publicKey, creatorSalt)).toBe(false);
    expect(groupCreatorProven(groupId, creatorKey, "c29tZS1vdGhlci1zYWx0")).toBe(false);
    expect(groupCreatorProven(groupId, undefined, creatorSalt)).toBe(false);
    expect(groupCreatorProven(groupId, "not a key", creatorSalt)).toBe(false);
  });

  it("refuse a removal changed in any part, or signed by anyone else", () => {
    const valid = (r: typeof removal, key = creatorKey) => groupRemovalValid(key, r.groupId, r.member, r.at, r.sig);
    expect(valid({ ...removal, member: "dd".repeat(16) })).toBe(false);
    expect(valid({ ...removal, at: removal.at + 1 })).toBe(false);
    expect(valid({ ...removal, groupId: `grp:${"12".repeat(16)}` })).toBe(false);
    expect(valid({ ...removal, sig: undefined })).toBe(false);
    expect(valid(removal, keys.b.publicKey)).toBe(false);
    const forger = newIdentity();
    expect(valid({ ...removal, sig: signGroupRemoval(forger, removal.groupId, removal.member, removal.at) })).toBe(false);
    // A's own signature, made fresh here, checks too: ECDSA signs differently each time.
    expect(valid({ ...removal, sig: signGroupRemoval(importIdentity(keys.a.privateKey), removal.groupId, removal.member, removal.at) })).toBe(true);
  });
});
