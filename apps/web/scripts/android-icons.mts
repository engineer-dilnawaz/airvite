// Draws the app's Iconsax icons as Android vector drawables (res/drawable/sax_*.xml), Linear and Bold,
// so the Android app's icons match the laptops'. Run after changing the list: npx tsx scripts/android-icons.mts
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as sax from "iconsax-react";

// Android name → Iconsax icon (as ui.tsx picks them).
const ICONS: Record<string, string> = {
  add: "Add",
  ahead10: "Forward10Seconds",
  back10: "Backward10Seconds",
  full_screen: "Maximize4",
  muted: "VolumeSlash",
  pause: "Pause",
  play: "Play",
  save: "DocumentDownload",
  sound: "VolumeHigh",
  arrow_down: "ArrowDown2",
  arrow_up: "ArrowUp2",
  arrow_right: "ArrowRight2",
  back: "ArrowLeft",
  bell: "Notification",
  brush: "ColorSwatch",
  camera: "Camera",
  chats: "Messages1",
  clipboard: "ClipboardText",
  clock: "Clock",
  copy: "Copy",
  danger: "Danger",
  devices: "Devices",
  document: "DocumentText",
  edit: "Edit2",
  eye: "Eye",
  feedback: "MessageText1",
  folder: "Folder2",
  forward: "Forward",
  gallery: "Gallery",
  grid: "Element3",
  history: "Refresh2",
  info: "InfoCircle",
  link: "Link1",
  link_off: "Link2",
  list: "RowVertical",
  lock: "Lock1",
  magic: "MagicStar",
  microphone: "Microphone2",
  mobile: "Mobile",
  monitor: "Monitor",
  more: "More",
  new_chat: "MessageAdd1",
  people: "People",
  refresh: "Refresh",
  filter: "Setting4",
  download: "Import",
  reply: "Back",
  scan: "Scan",
  search: "SearchNormal1",
  send: "Send2",
  settings: "Setting2",
  share: "Export",
  sliders: "Setting4",
  sort: "ArrowSwapVertical",
  storage: "Driver",
  sun: "Sun1",
  tick_square: "TickSquare",
  trash: "Trash",
  user: "User",
  wifi: "Wifi",
  video: "Video",
  music: "Music",
  deleted: "Forbidden2",
  paste: "ClipboardImport",
  call: "Call",
  mic_off: "MicrophoneSlash1",
};

// Only these are ever shown active (solid).
const BOLD = new Set(["chats", "devices", "clipboard", "send", "settings", "play", "pause", "call"]);

// Iconsax has no pin, close or message ticks; these are ui.tsx's own, drawn in the same thin stroke.
const stroke = (d: string, width = 1.5, box = "0 0 24 24") =>
  `<svg viewBox="${box}"><path d="${d}" fill="none" stroke="#000" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const PIN = "M12 16.5V22M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1Z";
const OWN: Record<string, { linear: string; bold?: string }> = {
  pin: {
    linear: stroke(PIN),
    bold: `<svg viewBox="0 0 24 24"><path d="${PIN}" fill="#000" stroke="#000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  },
  close: { linear: stroke("m6 6 12 12M18 6 6 18", 1.8) },
  shrink: { linear: stroke("M9 3v4a2 2 0 0 1-2 2H3M15 3v4a2 2 0 0 0 2 2h4M9 21v-4a2 2 0 0 0-2-2H3M15 21v-4a2 2 0 0 1 2-2h4", 1.6) },
  tick: { linear: stroke("m1.5 5.5 3.5 3.5 7-7.5", 1.6, "0 0 16 11") },
  ticks: { linear: stroke("m1.5 5.5 3.5 3.5 7-7.5M7.8 8.2l.8.8 7-7.5", 1.6, "0 0 18 11") },
  // A key's backspace: a tag pointing left, with a cross in it.
  backspace: { linear: stroke("M9 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6-7 6-7ZM11.5 9.5l5 5M16.5 9.5l-5 5") },
  // Share's arrow out of its box, struck through: stop sharing.
  // Copy: a file going up to the other device.
  upload: { linear: stroke("M12 15V4M7.5 8.5 12 4l4.5 4.5M4 14v3a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-3") },
  // Stream: a dot sending out waves, live from this phone.
  stream: {
    linear: `<svg viewBox="0 0 24 24"><path d="M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0Z" fill="#000"/><path d="M8.6 8.6a4.8 4.8 0 0 0 0 6.8M15.4 8.6a4.8 4.8 0 0 1 0 6.8M6 6a8.5 8.5 0 0 0 0 12M18 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="#000" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  },
  unshare: { linear: stroke("M12 14V3M8.5 6.5 12 3l3.5 3.5M7.5 10H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-1.5M3.5 3.5l17 17") },
};

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

/** One SVG's paths as a vector drawable. Colours become black: the app tints every icon. */
function drawable(svg: string, rotate = 0): string {
  const [, , w, h] = (attr(svg, "viewBox") ?? "0 0 24 24").split(" ").map(Number);
  const paths = [...svg.matchAll(/<(path|circle)\b[^>]*>/g)].map(([tag, kind]) => {
    const d =
      kind === "circle"
        ? (() => {
            const [cx, cy, r] = ["cx", "cy", "r"].map((n) => Number(attr(tag, n)));
            return `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
          })()
        : attr(tag, "d")!;
    const fill = attr(tag, "fill");
    const strokeColour = attr(tag, "stroke");
    const opacity = attr(tag, "opacity");
    const out = [`android:pathData="${d}"`];
    if (fill && fill !== "none") out.push(`android:fillColor="#FF000000"`, ...(opacity ? [`android:fillAlpha="${opacity}"`] : []));
    if (strokeColour && strokeColour !== "none") {
      out.push(
        `android:strokeColor="#FF000000"`,
        `android:strokeWidth="${attr(tag, "stroke-width") ?? 1}"`,
        `android:strokeLineCap="${attr(tag, "stroke-linecap") ?? "butt"}"`,
        `android:strokeLineJoin="${attr(tag, "stroke-linejoin") ?? "miter"}"`,
        ...(attr(tag, "stroke-miterlimit") ? [`android:strokeMiterLimit="${attr(tag, "stroke-miterlimit")}"`] : []),
        ...(opacity ? [`android:strokeAlpha="${opacity}"`] : []),
      );
    }
    return `    <path ${out.join("\n        ")} />`;
  });
  const body = rotate ? `  <group android:rotation="${rotate}" android:pivotX="${w / 2}" android:pivotY="${h / 2}">\n${paths.join("\n")}\n  </group>` : paths.join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by apps/web/scripts/android-icons.mts. Do not edit. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="${(24 * w) / Math.max(w, h)}dp" android:height="${(24 * h) / Math.max(w, h)}dp"
    android:viewportWidth="${w}" android:viewportHeight="${h}">
${body}
</vector>
`;
}

const out = new URL("../../../android/app/src/main/res/drawable/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
for (const f of readdirSync(out)) if (f.startsWith("sax_")) rmSync(out + f);

const render = (name: string, variant: string) =>
  renderToStaticMarkup(createElement((sax as Record<string, any>)[name], { variant, color: "#000", size: 24 }));
for (const [id, name] of Object.entries(ICONS)) {
  if (!(sax as Record<string, unknown>)[name]) throw new Error(`No Iconsax icon ${name}`);
  // ui.tsx stands More's dots up for the menu button.
  const rotate = id === "more" ? 90 : 0;
  writeFileSync(`${out}sax_${id}.xml`, drawable(render(name, "Linear"), rotate));
  if (BOLD.has(id)) writeFileSync(`${out}sax_${id}_bold.xml`, drawable(render(name, "Bold"), rotate));
}
for (const [id, { linear, bold }] of Object.entries(OWN)) {
  writeFileSync(`${out}sax_${id}.xml`, drawable(linear));
  if (bold) writeFileSync(`${out}sax_${id}_bold.xml`, drawable(bold));
}
console.log(`${Object.keys(ICONS).length + Object.keys(OWN).length} icons`);
