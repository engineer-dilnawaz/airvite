// Writes packages/protocol/fixtures/group-vectors.json: a group whose id is made from device A's key (crypto-vectors.json)
// and a removal A signed, for the Android app's tests to check byte for byte. test/group-vectors.test.ts checks the
// file still matches this code. Run: npx tsx scripts/group-vectors.ts
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { groupIdOf, importIdentity, signGroupRemoval } from "../src/pair-crypto.js";

const fixtures = join(import.meta.dirname, "../../../packages/protocol/fixtures");
const keys = JSON.parse(readFileSync(join(fixtures, "crypto-vectors.json"), "utf8"));
const a = importIdentity(keys.a.privateKey);
const creatorSalt = "Z3JvdXAtc2FsdC0xMjM0NQ";
const groupId = groupIdOf(a.publicKey, creatorSalt);
const removal = { groupId, member: "cc".repeat(16), at: 4500 };

const vectors = {
  about: "A group made by device A of crypto-vectors.json: its id comes from A's key and the salt; A signed the removal.",
  creatorKey: a.publicKey,
  creatorId: a.id,
  creatorSalt,
  groupId,
  removal: { ...removal, sig: signGroupRemoval(a, removal.groupId, removal.member, removal.at) },
};
writeFileSync(join(fixtures, "group-vectors.json"), JSON.stringify(vectors, null, 2) + "\n");
