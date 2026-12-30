// Writes the laptop's emoji data (emoji-picker-react's, the same list and names its search uses) as a compact asset for
// the Android picker, so both pickers show and find the same emoji. Run after updating emoji-picker-react:
// npx tsx scripts/android-emoji.mts
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

type Raw = { n: string[]; u: string; v?: string[]; p?: number };
const require = createRequire(import.meta.url);
const data = JSON.parse(readFileSync(join(dirname(require.resolve("emoji-picker-react")), "data/emojis.json"), "utf8")) as {
  emojis: Record<string, Raw[]>;
};
const char = (u: string) => String.fromCodePoint(...u.split("-").map((h) => parseInt(h, 16)));
const order = ["smileys_people", "animals_nature", "food_drink", "travel_places", "activities", "objects", "symbols", "flags"];

// Per category: [emoji, names joined by "|", popularity (-1 when none), skin-tone variants light..dark (only when it has them)].
const out = order.map((cat) => [
  cat,
  data.emojis[cat].map((e) => {
    const row: (string | number | string[])[] = [char(e.u), e.n.map((n) => n.toLowerCase()).join("|"), e.p ?? -1];
    if (e.v?.length) row.push(e.v.map(char));
    return row;
  }),
]);
const file = new URL("../../../android/app/src/main/assets/emoji.json", import.meta.url);
writeFileSync(file, JSON.stringify(out));
console.log(`${out.reduce((s, [, l]) => s + (l as unknown[]).length, 0)} emoji → ${file.pathname}`);
