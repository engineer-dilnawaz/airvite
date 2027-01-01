// Draws the chat wallpapers: a dense scatter of small line drawings (Lucide's outline icons, ISC licence), each its own
// size and turn, on a tile that repeats with no seam, as WhatsApp's doodles do. One source for both apps: an SVG mask
// for the laptops (public/walls/<id>.svg) and a vector drawable for the phone (res/drawable/wall_<id>.xml).
// Run after changing a theme: npx tsx scripts/wallpapers.mts
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Each pattern's drawings, in the order they're handed out round the tile. */
export const THEMES: Record<string, string[]> = {
  doodles: [
    "message-circle", "heart", "star", "coffee", "music", "camera", "smile", "sun", "cloud", "moon", "gift", "phone",
    "laptop", "wifi", "send", "paperclip", "image", "headphones", "pizza", "cake-slice", "bike", "plane", "umbrella",
    "flower", "leaf", "cat", "dog", "ice-cream-cone", "gamepad-2", "book-open", "pencil", "lightbulb", "key", "map-pin",
    "rocket", "anchor", "balloon", "bell", "candy", "cherry", "citrus", "clapperboard", "crown", "feather", "fish",
    "ghost", "glasses", "guitar", "house", "puzzle", "shell", "snowflake", "sprout", "trophy", "watch", "zap",
  ],
  tech: [
    "laptop", "smartphone", "monitor", "wifi", "bluetooth", "cpu", "hard-drive", "usb", "keyboard", "mouse", "headphones",
    "printer", "router", "server", "cloud", "folder", "file-text", "file-image", "file-archive", "file-music", "send",
    "link", "qr-code", "battery-charging", "plug", "cable", "tablet", "watch", "camera", "gamepad-2", "code", "terminal",
    "database", "satellite-dish", "radio", "webcam", "speaker", "signal", "download", "upload", "share-2",
  ],
  nature: [
    "leaf", "sun", "mountain", "trees", "tree-pine", "flower", "flower-2", "sprout", "cloud-sun", "cloud-rain", "rainbow",
    "moon", "star", "snowflake", "bird", "bug", "fish", "squirrel", "rabbit", "turtle", "snail", "shell", "waves", "droplet",
    "feather", "clover", "cherry", "tent", "mountain-snow", "sunset", "wind", "palmtree",
  ],
  food: [
    "coffee", "pizza", "apple", "banana", "cherry", "citrus", "grape", "carrot", "croissant", "sandwich", "soup", "salad",
    "cake-slice", "cookie", "ice-cream-cone", "candy", "popcorn", "beer", "wine", "cup-soda", "egg-fried", "drumstick",
    "fish", "utensils", "chef-hat", "cooking-pot", "milk", "donut", "lollipop", "dessert",
  ],
  travel: [
    "plane", "map", "map-pin", "compass", "luggage", "briefcase", "car", "bus", "train-front", "ship", "sailboat", "bike",
    "tent", "camera", "globe", "ticket", "hotel", "palmtree", "mountain", "sun", "umbrella", "anchor", "backpack",
    "binoculars", "tram-front", "caravan", "fuel", "landmark", "castle", "ferris-wheel",
  ],
};

const TILE = 420;
const STROKE = 1.35;

type Node = [string, Record<string, string | number>];

/** A Lucide icon's shapes, read from the installed package. */
async function shapes(name: string): Promise<Node[]> {
  const mod = await import(`lucide-react/dist/esm/icons/${name}.mjs`);
  if (mod.__iconData) return mod.__iconData.node as Node[];
  // A renamed icon's file only passes its new one on.
  const text = readFileSync(join("../../node_modules/lucide-react/dist/esm/icons", `${name}.mjs`), "utf8");
  const to = /from '\.\/(.+?)\.mjs'/.exec(text)?.[1];
  if (!to) throw new Error(`No drawing for ${name}`);
  return shapes(to);
}

const n = (v: string | number | undefined) => Number(v ?? 0);

/** Any Lucide shape as one path: Android's vector drawables only draw paths. */
function toPath([tag, a]: Node): string | undefined {
  switch (tag) {
    case "path":
      return String(a.d);
    case "circle": {
      const [cx, cy, r] = [n(a.cx), n(a.cy), n(a.r)];
      return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
    }
    case "ellipse": {
      const [cx, cy, rx, ry] = [n(a.cx), n(a.cy), n(a.rx), n(a.ry)];
      return `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0`;
    }
    case "line":
      return `M${n(a.x1)} ${n(a.y1)}L${n(a.x2)} ${n(a.y2)}`;
    case "polyline":
    case "polygon": {
      const pts = String(a.points).trim().split(/[\s,]+/).map(Number);
      let d = `M${pts[0]} ${pts[1]}`;
      for (let i = 2; i < pts.length; i += 2) d += `L${pts[i]} ${pts[i + 1]}`;
      return tag === "polygon" ? d + "Z" : d;
    }
    case "rect": {
      const [x, y, w, h] = [n(a.x), n(a.y), n(a.width), n(a.height)];
      const r = Math.min(n(a.rx ?? a.ry), w / 2, h / 2);
      if (!r) return `M${x} ${y}h${w}v${h}h${-w}Z`;
      return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
    }
  }
  return undefined;
}

/** The same scatter every run, so the pattern never changes between builds. */
function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

type Placed = { name: string; x: number; y: number; size: number; turn: number };

/**
 * Drawings spread evenly but loosely: each tries spots until one is clear of the rest, measured across the tile's
 * edges too, so it repeats without a seam or a clump.
 */
function scatter(names: string[], seed: number): Placed[] {
  const next = random(seed);
  const placed: Placed[] = [];
  const gap = (a: Placed, b: Placed) => {
    const dx = Math.min(Math.abs(a.x - b.x), TILE - Math.abs(a.x - b.x));
    const dy = Math.min(Math.abs(a.y - b.y), TILE - Math.abs(a.y - b.y));
    return Math.hypot(dx, dy) - (a.size + b.size) * 0.5;
  };
  for (let i = 0, misses = 0; misses < 4000; ) {
    const size = 24 + next() * 18;
    const spot: Placed = { name: names[i % names.length]!, x: next() * TILE, y: next() * TILE, size, turn: (next() - 0.5) * 50 };
    if (placed.every((p) => gap(p, spot) > 3)) {
      placed.push(spot);
      i++;
      misses = 0;
    } else misses++;
  }
  return placed;
}

/** Each placed drawing, and its copies across the edges it crosses, so the tile repeats whole. */
function withWraps(placed: Placed[]): Placed[] {
  const out: Placed[] = [];
  for (const p of placed) {
    const reach = p.size * 0.75;
    for (const dx of [-TILE, 0, TILE])
      for (const dy of [-TILE, 0, TILE]) {
        const x = p.x + dx;
        const y = p.y + dy;
        if (x > -reach && x < TILE + reach && y > -reach && y < TILE + reach) out.push({ ...p, x, y });
      }
  }
  return out;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

async function build(id: string, names: string[], seed: number) {
  const icons = new Map(await Promise.all(names.map(async (name) => [name, (await shapes(name)).map(toPath).filter(Boolean) as string[]] as const)));
  const placed = withWraps(scatter(names, seed));
  // Lucide draws on 24 with a stroke of 2; each drawing is scaled, so its stroke is set to come out at STROKE.
  const svgGroups = placed.map((p) => {
    const s = p.size / 24;
    const paths = icons.get(p.name)!.map((d) => `<path d="${d}"/>`).join("");
    return `<g transform="translate(${r2(p.x)} ${r2(p.y)}) rotate(${r2(p.turn)}) scale(${r2(s)}) translate(-12 -12)" stroke-width="${r2(STROKE / s)}">${paths}</g>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE}" height="${TILE}" viewBox="0 0 ${TILE} ${TILE}"><g fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round">${svgGroups.join("")}</g></svg>`;
  mkdirSync("public/walls", { recursive: true });
  writeFileSync(join("public/walls", `${id}.svg`), svg);

  const vectorGroups = placed.map((p) => {
    const s = p.size / 24;
    const paths = icons
      .get(p.name)!
      .map((d) => `<path android:pathData="${d}" android:strokeColor="#FF000000" android:strokeWidth="${r2(STROKE / s)}" android:strokeLineCap="round" android:strokeLineJoin="round"/>`)
      .join("");
    // Inner group moves the drawing's middle to 0,0; the outer scales, turns and places it.
    return `<group android:translateX="${r2(p.x)}" android:translateY="${r2(p.y)}" android:rotation="${r2(p.turn)}" android:scaleX="${r2(s)}" android:scaleY="${r2(s)}"><group android:translateX="-12" android:translateY="-12">${paths}</group></group>`;
  });
  const vector = `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by apps/web/scripts/wallpapers.mts: a chat wallpaper's tile. Don't edit by hand. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="${TILE}dp" android:height="${TILE}dp" android:viewportWidth="${TILE}" android:viewportHeight="${TILE}">${vectorGroups.join("")}</vector>
`;
  writeFileSync(join("../../android/app/src/main/res/drawable", `wall_${id}.xml`), vector);
  console.log(`${id}: ${placed.length} drawings, ${(svg.length / 1024).toFixed(0)} KB svg`);
}

let seed = 7;
for (const [id, names] of Object.entries(THEMES)) await build(id, names, seed++);
