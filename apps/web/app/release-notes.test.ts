import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RELEASES } from "./whats-new";

// The Android app and the laptops' served copy read What's new from these files; a change to whats-new.ts that isn't
// written out (npx tsx scripts/release-notes.mts) would show phones old notes.
describe("release notes for the Android app", () => {
  for (const file of ["public/whats-new.json", "../../android/app/src/main/assets/whats-new.json"]) {
    it(`${file} matches What's new`, () => {
      expect(JSON.parse(readFileSync(join(__dirname, "..", file), "utf8"))).toEqual(RELEASES);
    });
  }
});
