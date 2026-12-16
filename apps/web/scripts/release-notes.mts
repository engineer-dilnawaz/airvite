// Writes What's new (app/whats-new.ts) as JSON for the Android app, which shows the same notes: into its assets, for
// the version it is, and into the web app's files, so every laptop serves them beside the app it hands to phones and
// each GitHub release carries them. Run after changing What's new: npx tsx scripts/release-notes.mts
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RELEASES } from "../app/whats-new";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const json = `${JSON.stringify(RELEASES)}\n`;
for (const file of [join(web, "public/whats-new.json"), join(web, "../../android/app/src/main/assets/whats-new.json")]) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, json);
}
console.log(`${RELEASES.length} releases`);
