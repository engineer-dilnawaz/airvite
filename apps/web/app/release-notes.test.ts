import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RELEASES, releaseFor, releasesSince } from "./whats-new";

// The Android app and the laptops' served copy read What's new from these files; a change to whats-new.ts that isn't
// written out (npx tsx scripts/release-notes.mts) would show phones old notes.
describe("release notes for the Android app", () => {
  for (const file of ["public/whats-new.json", "../../android/app/src/main/assets/whats-new.json"]) {
    it(`${file} matches What's new`, () => {
      expect(JSON.parse(readFileSync(join(__dirname, "..", file), "utf8"))).toEqual(RELEASES);
    });
  }
});

// Each app shows what's new in it: an Android-only change in a laptop's notes would send people looking for it there.
describe("laptop release notes", () => {
  it("leave out what's new only on Android, and releases left with nothing", () => {
    const shown = releasesSince("0.2.16", "0.2.22");
    expect(shown.flatMap((r) => r.features).some((f) => f.on === "android")).toBe(false);
    expect(shown.every((r) => r.features.length)).toBe(true);
    expect(releaseFor("0.2.22")?.features.some((f) => f.on === "laptop")).toBe(true);
  });
});
