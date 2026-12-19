import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deflateRawSync, deflateSync } from "node:zlib";
import { GROUP_CHAT_ID, privateChatId } from "@landrop/protocol";
import type { StoreDatabase } from "./chat.js";

/**
 * Test data for Developer mode in a development build, as the Android app's debug builds have (Seed.kt): devices that
 * aren't really here, each with a chat, groups of them, and thousands of messages with replies, edits, deleted and
 * unread ones, plus Wi-Fi Lounge files in each state they can be in. It all comes out again with removeTestData.
 *
 * Every message id is a version-8 UUID starting 5eed: real ones are version 4, so none is ever taken for test data,
 * and the Lounge never passes these on to other LANDrops (isTestMessage). Made-up devices are marked by their key.
 */
const DEVICE_KEY = "test-data";
const TEST_ID = /^5eed[0-9a-f]{4}-[0-9a-f]{4}-8/;

/** Whether a message is made-up test data, never to leave this computer. */
export const isTestMessage = (id: string) => TEST_ID.test(id);

const messageId = () => `5eed${randomUUID().slice(4, 14)}8${randomUUID().slice(15)}`;
const deviceId = () => `5eed${randomBytes(14).toString("hex")}`;
const pick = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)]!;
const between = (low: number, high: number) => low + Math.floor(Math.random() * (high - low));

const NAMES = [
  "Ayesha's Pixel 8", "Omar's iPad", "Kitchen laptop", "Sara's Galaxy S24", "Bilal's MacBook Air", "Office PC",
  "Hina's Redmi Note", "Zain's ThinkPad", "Living room TV box", "Fatima's iPhone 15", "Ali's OnePlus 12", "Studio iMac",
  "Maryam's Galaxy Tab", "Usman's Surface", "Noor's Pixel Fold", "Hamza's Dell XPS", "Reception desk", "Amna's Nothing Phone",
  "Danish's Xperia", "Mehwish's MacBook Pro", "Faisal's Moto G", "Sana's Chromebook", "Warehouse scanner", "Kamran's Galaxy A54",
  "Iqra's Oppo Reno", "Taha's Mac mini", "Rabia's Vivo", "Saad's Gaming PC", "Lab tablet 3", "Zoya's Pixel 7a",
  "Ahmed's Honor Magic", "Nida's iPad mini", "Meeting room laptop", "Yusuf's Galaxy Z Flip", "Areeba's Huawei", "Spare test phone",
];

const LINES = [
  "Hey", "hi!", "Are you around?", "On my way", "ok", "👍", "😂😂😂", "Sure, give me 5 minutes", "Did you get the file?",
  "Can you send it again? The first one didn't open", "Thanks!", "Lunch?", "Meeting moved to 3pm", "Running late, sorry",
  "Check this out https://developer.android.com/jetpack/compose", "https://example.com/report-q4.pdf",
  "Here's the link: https://www.wikipedia.org", "Which Wi-Fi are you on?", "The printer is out of paper again",
  "I'll call you after the standup", "Good morning ☀️", "Good night 🌙", "Where did you save the photos?",
  "The build is on the shared drive", "Let's try it on the S25 first", "That looks great", "Hmm, not sure about the colours",
  "Can we go over the slides tomorrow?\nI have a few changes on page 4 and 7.", "Yes", "No", "Maybe later",
  "شکریہ", "کہاں ہو؟", "Done ✅", "Still copying, 40% left", "Battery's dying, talk later",
  "Sending the contract now. Please read section 3 carefully, it covers the delivery dates and what happens if " +
    "either side misses one. Let me know if anything is unclear before Friday so we can fix it in time.",
  "🎉🎉", "Who has the projector remote?", "Back in 10", "Can you hear me?", "Typing from the laptop now",
  "The code is 4821", "Agenda:\n1. Budget\n2. Hiring\n3. Office move\n4. Anything else", "lol", "brb", "?",
  "Coffee's ready ☕", "Don't forget the charger", "I fixed the bug, it was a missing null check",
  "Long one coming:\n\nWe tested the new flow with five people. Three finished without help, one got stuck on the second " +
    "screen and one gave up after the error message. The error wording needs work, and the button on screen two is " +
    "too far down on small phones. I'll write it up properly tomorrow.",
  "👀", "Same here", "Nice!", "Okay see you there", "Is the Lounge working for you?", "Restarting the router",
];

const GROUP_NAMES = ["Family", "Office", "Weekend trip 🏕️", "Project Falcon", "Cricket club", "Design team", "Flatmates", "Book club 📚", "Testing devices", "Lab 3"];

interface Row {
  id: string;
  chatId: string;
  senderId: string;
  senderName: string;
  at: number;
  text?: string;
  file?: { name: string; size: number; mime: string; status: string; thumb?: string; holder?: string; wanted?: boolean; stopped?: boolean; expiresAt?: number };
  reply?: { id: string; senderId: string; senderName: string; preview: string };
  deleted?: boolean;
  editedAt?: number;
}

/** Adds it all, with this computer's window (`self`) as the other side of every chat. Returns how many messages. */
export async function fillTestData(db: StoreDatabase, filesDir: string, self: { id: string; name: string }): Promise<number> {
  const now = Date.now();
  const devices = NAMES.map((name) => ({ id: deviceId(), name }));
  const rows: Row[] = [];
  const reads: [chatId: string, deviceId: string, upTo: number][] = [];
  const groups: { id: string; name: string; members: typeof devices }[] = [];
  // Chats from a single message to a couple of thousand, so long histories and short ones both show.
  devices.forEach((d, i) => talk(rows, reads, privateChatId(self.id, d.id), self, [d], [2000, 400, 120, 40, 8, 1][i % 6]!, now, 0.35));
  GROUP_NAMES.forEach((name, g) => {
    const members = [...devices].sort(() => Math.random() - 0.5).slice(0, between(3, 13));
    const group = { id: `grp:5eed${randomBytes(14).toString("hex")}`, name, members };
    groups.push(group);
    talk(rows, reads, group.id, self, members, [1500, 600, 200, 60, 15][g % 5]!, now, 0.5);
  });
  talk(rows, reads, GROUP_CHAT_ID, self, [...devices].sort(() => Math.random() - 0.5).slice(0, 20), 800, now, 0.6);
  const files = new Map<string, Buffer>();
  loungeFiles(rows, files, devices[0]!, self, now);
  laptopFiles(rows, files, devices[1]!, self, now);

  await mkdir(filesDir, { recursive: true });
  for (const [id, bytes] of files) await writeFile(join(filesDir, id), bytes);
  db.exec("BEGIN");
  try {
    const device = db.prepare("INSERT INTO devices (id, name, secret_hash, last_seen, machine, platform) VALUES (?, ?, ?, ?, ?, ?)");
    for (const d of devices) {
      const phone = /Pixel|Galaxy|iPhone|Redmi|OnePlus|Nothing|Xperia|Moto|Oppo|Vivo|Honor|Huawei|phone|scanner/i.test(d.name);
      // Last seen anywhere from a minute to a month ago.
      device.run(d.id, d.name, DEVICE_KEY, now - between(60_000, 30 * 86_400_000), d.id.slice(0, 16), phone ? (/iPhone|iPad/.test(d.name) ? "ios" : "android") : "desktop");
    }
    const group = db.prepare("INSERT INTO groups (id, name, icon, created_by, created_at) VALUES (?, ?, NULL, ?, ?)");
    const member = db.prepare("INSERT INTO group_members (group_id, device_id) VALUES (?, ?)");
    for (const g of groups) {
      group.run(g.id, g.name, g.members[0]!.id, now - 60 * 86_400_000);
      for (const m of [self, ...g.members]) member.run(g.id, m.id);
    }
    const message = db.prepare(
      `INSERT INTO messages (id, chat_id, sender_id, sender_name, created_at, text, att_name, att_size, att_mime, att_status, att_thumb,
         lounge_holder, att_wanted, lounge_stopped, att_expires_at, reply_to_id, reply_sender_id, reply_sender_name, reply_preview, deleted, edited_at, att_stored_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const r of rows) {
      const f = r.file;
      message.run(
        r.id, r.chatId, r.senderId, r.senderName, r.at, r.deleted ? null : (r.text ?? null),
        f?.name ?? null, f?.size ?? null, f?.mime ?? null, f?.status ?? null, f?.thumb ?? null,
        f?.holder ?? null, f?.wanted ? 1 : null, f?.stopped ? 1 : null, f?.expiresAt ?? null,
        r.reply?.id ?? null, r.reply?.senderId ?? null, r.reply?.senderName ?? null, r.reply?.preview ?? null,
        r.deleted ? 1 : null, r.editedAt ?? null, f?.status === "ready" ? r.at : null,
      );
    }
    const read = db.prepare("INSERT INTO chat_reads (chat_id, device_id, up_to, at) VALUES (?, ?, ?, ?)");
    for (const [chatId, who, upTo] of reads) read.run(chatId, who, upTo, upTo);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    for (const id of files.keys()) await rm(join(filesDir, id), { force: true });
    throw err;
  }
  return rows.length;
}

/** Takes out everything fillTestData added; real chats and devices are left as they are. */
export async function removeTestData(db: StoreDatabase, filesDir: string): Promise<void> {
  const devices = (db.prepare("SELECT id FROM devices WHERE secret_hash = ?").all(DEVICE_KEY) as { id: string }[]).map((d) => d.id);
  const seeded = new Set(devices);
  const groups = (db.prepare("SELECT id, created_by FROM groups").all() as { id: string; created_by: string }[]).filter((g) => seeded.has(g.created_by)).map((g) => g.id);
  const messages = (db.prepare("SELECT id FROM messages WHERE id GLOB '5eed*'").all() as { id: string }[]).map((m) => m.id).filter(isTestMessage);
  const chats = (db.prepare("SELECT DISTINCT chat_id FROM chat_reads").all() as { chat_id: string }[])
    .map((c) => c.chat_id)
    .filter((c) => groups.includes(c) || (c.startsWith("dm:") && c.split(":").some((id) => seeded.has(id))));
  db.exec("BEGIN");
  try {
    const each = (sql: string, ids: string[]) => {
      const statement = db.prepare(sql);
      for (const id of ids) statement.run(id);
    };
    each("DELETE FROM messages WHERE id = ?", messages);
    each("DELETE FROM chat_reads WHERE chat_id = ?", chats);
    each("DELETE FROM chat_reads WHERE device_id = ?", devices);
    each("DELETE FROM group_members WHERE group_id = ?", groups);
    each("DELETE FROM groups WHERE id = ?", groups);
    each("DELETE FROM devices WHERE id = ?", devices);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  for (const id of messages) await rm(join(filesDir, id), { force: true });
}

/** `n` messages between this computer and `people`, newest at about now, going back in bursts and quiet spells. */
function talk(
  rows: Row[],
  reads: [string, string, number][],
  chatId: string,
  self: { id: string; name: string },
  people: { id: string; name: string }[],
  n: number,
  now: number,
  unreadChance: number,
) {
  let t = now - between(0, 3 * 3_600_000);
  const times = Array.from({ length: n }, () => {
    const roll = Math.random() * 10;
    t -= roll < 7 ? between(5_000, 180_000) : roll < 9 ? between(600_000, 6 * 3_600_000) : between(12 * 3_600_000, 3 * 86_400_000);
    return t;
  }).reverse();
  // Left unread here: the last few, which are then all theirs, as they would be.
  const unread = Math.random() < unreadChance ? Math.min(n, between(1, 25)) : 0;
  const chat: Row[] = [];
  times.forEach((at, i) => {
    const mine = i < n - unread && Math.random() < 0.4;
    const who = mine ? self : pick(people);
    const earlier = chat.length > 3 && Math.random() < 0.08 ? chat[between(Math.max(0, chat.length - 30), chat.length)] : undefined;
    const reply = earlier && !earlier.deleted ? { id: earlier.id, senderId: earlier.senderId, senderName: earlier.senderName, preview: (earlier.text ?? "").slice(0, 120) } : undefined;
    chat.push({
      id: messageId(), chatId, senderId: who.id, senderName: who.name, at, text: pick(LINES), reply,
      deleted: Math.random() < 0.02, editedAt: Math.random() < 0.04 ? at + 60_000 : undefined,
    });
  });
  rows.push(...chat);
  const newest = times.at(-1) ?? now;
  // Read here up to the unread ones; they've read yours up to a little before the end.
  reads.push([chatId, self.id, unread === n ? times[0]! - 1 : times[n - 1 - unread]!]);
  if (chatId !== GROUP_CHAT_ID) for (const p of people) reads.push([chatId, p.id, newest - between(0, 3_600_000)]);
}

/**
 * The Lounge's files in each state they can be in, newest in the chat, each captioned with which it is: on another
 * LANDrop, asked for, downloaded, stopped, expired, failed, an album, and this computer's own.
 */
function loungeFiles(rows: Row[], files: Map<string, Buffer>, holder: { id: string; name: string }, self: { id: string; name: string }, now: number) {
  // The made-up LANDrop that holds their files: not a device here, so nothing is ever fetched from it.
  const elsewhere = `5eed${randomBytes(14).toString("hex")}`;
  let t = now - 80 * 60_000;
  const add = (mine: boolean, name: string, mime: string, caption: string | undefined, o: { status?: string; wanted?: boolean; stopped?: boolean; expiresAt?: number; hue?: number; picture?: boolean; gap?: number } = {}) => {
    t += o.gap ?? 3 * 60_000;
    const id = messageId();
    const picture = o.picture ?? true;
    const status = o.status ?? "remote";
    const bytes = status === "ready" ? png(o.hue ?? 0, 640) : undefined;
    if (bytes) files.set(id, bytes);
    const who = mine ? self : holder;
    rows.push({
      id, chatId: GROUP_CHAT_ID, senderId: who.id, senderName: who.name, at: t,
      file: {
        name, mime, status, size: bytes?.length ?? 2_400_000 + (o.hue ?? 0) * 10_000,
        ...(picture && { thumb: `data:image/png;base64,${png(o.hue ?? 0, 96).toString("base64")}` }),
        ...(!mine && { holder: elsewhere }), wanted: o.wanted, stopped: o.stopped, expiresAt: o.expiresAt,
      },
    });
    if (caption) rows.push({ id: messageId(), chatId: GROUP_CHAT_ID, senderId: who.id, senderName: who.name, at: t + 1_000, text: caption });
  };
  add(false, "Beach.jpg", "image/jpeg", "① Photo on their device: Download fetches it", { hue: 200 });
  add(false, "Trip.mp4", "video/mp4", "② Video on their device", { hue: 20 });
  add(false, "Sunset.jpg", "image/jpeg", "③ Asked for: comes when they're back", { wanted: true, hue: 30 });
  add(false, "Garden.png", "image/png", "④ Downloaded: on this laptop now", { status: "ready", hue: 120 });
  add(false, "Party.jpg", "image/jpeg", "⑤ They stopped sharing it", { stopped: true, hue: 300 });
  add(false, "Old.jpg", "image/jpeg", "⑥ Expired (from a laptop that set an end)", { expiresAt: now - 3_600_000, hue: 260 });
  add(false, "Broken.jpg", "image/jpeg", "⑦ Couldn't be fetched", { status: "failed", stopped: true, hue: 0 });
  add(false, "Notes.txt", "text/plain", "⑧ A text file on their device", { picture: false });
  add(false, "Report Q4.pdf", "application/pdf", "⑨ A PDF on their device", { picture: false });
  add(false, "Backup.zip", "application/zip", "⑩ A zip on their device", { picture: false });
  // An album: pictures from one person within a minute of each other, the caption after the last.
  for (let i = 0; i < 5; i++) add(false, `Album ${i}.jpg`, "image/jpeg", i === 4 ? "⑪ An album of five" : undefined, { hue: 40 + i * 50, gap: i === 0 ? 3 * 60_000 : 5_000 });
  add(true, "My photo.png", "image/png", "⑫ Yours, shared", { status: "ready", hue: 160 });
  add(true, "Holiday.png", "image/png", "⑬ Yours, you stopped sharing it", { status: "ready", stopped: true, hue: 340 });
}

/** Files kept on this laptop in one chat, to open here: a PDF, text, a table, code, a tune and a zip of everything. */
function laptopFiles(rows: Row[], files: Map<string, Buffer>, from: { id: string; name: string }, self: { id: string; name: string }, now: number) {
  const chatId = privateChatId(self.id, from.id);
  let t = now - 5 * 60_000;
  const add = (name: string, mime: string, caption: string, bytes: Buffer) => {
    t += 30_000;
    const id = messageId();
    files.set(id, bytes);
    rows.push({ id, chatId, senderId: from.id, senderName: from.name, at: t, file: { name, mime, status: "ready", size: bytes.length } });
    rows.push({ id: messageId(), chatId, senderId: from.id, senderName: from.name, at: t + 1_000, text: caption });
  };
  add("Menu.pdf", "application/pdf", "Ⓐ A PDF kept here", pdf(12));
  add("Big manual.pdf", "application/pdf", "Ⓑ A long PDF", pdf(240));
  add("Readme.txt", "text/plain", "Ⓒ Text", Buffer.from(Array.from({ length: 120 }, (_, i) => `Line ${i + 1}: ${LINES[i % LINES.length]!.replace(/\n/g, " ")}`).join("\n")));
  add("Prices.csv", "text/csv", "Ⓓ A table", Buffer.from(`Item,Price,Qty\n${Array.from({ length: 60 }, (_, i) => `Item ${i + 1},${(i + 1) * 3}.50,${(i % 7) + 1}`).join("\n")}`));
  add("Main.kt", "text/plain", "Ⓔ Code", Buffer.from(`fun main() {\n${Array.from({ length: 80 }, (_, i) => `    println("line ${i + 1}")`).join("\n")}\n}\n`));
  add("Tune.wav", "audio/wav", "Ⓕ A tune to play", tune());
  add("Everything.zip", "application/zip", "Ⓖ A zip of every kind of file, in folders: opens to what it holds", everything());
  add("Installer.apk", "application/vnd.android.package-archive", "Ⓗ A file AirVite can't show: Save keeps it", Buffer.alloc(48_000, 7));
}

/** A zip with a bit of everything in folders: photos, PDFs, a table, notes, code, music, a nested zip. */
function everything(): Buffer {
  return zip([
    ["Trip 2026/Day 1/Beach.png", png(200, 640)], ["Trip 2026/Day 1/Sunset.png", png(20, 640)], ["Trip 2026/Day 2/Hike.png", png(120, 640)],
    ["Trip 2026/Day 2/Camp.png", png(280, 640)], ["Trip 2026/Itinerary.pdf", pdf(3)],
    ["Work/Report Q4.pdf", pdf(8)], ["Work/Budget.csv", Buffer.from(`Month,Spent,Left\n${Array.from({ length: 12 }, (_, i) => `Month ${i + 1},${(i + 1) * 120},${2000 - (i + 1) * 120}`).join("\n")}`)],
    ["Work/Notes.md", Buffer.from("# Notes\n\n- Ship the build\n- Test on the S25\n- Write it up\n")],
    ["Work/Slides.pptx", Buffer.alloc(20_000, 7)], ["Work/Contract.docx", Buffer.alloc(14_000, 3)],
    ["Code/README.md", Buffer.from("# AirVite test\n\nA little project.\n")],
    ["Code/src/Main.kt", Buffer.from('fun main() {\n    println("Hello from the zip")\n}\n')],
    ["Code/src/app.ts", Buffer.from("export const hello = (name: string) => `Hi ${name}`;\n")],
    ["Code/package.json", Buffer.from('{\n  "name": "seed",\n  "version": "1.0.0"\n}\n')],
    ["Code/styles.css", Buffer.from("body { margin: 0; font-family: sans-serif; }\n")],
    ["Music/Tune.wav", tune()], ["Backup/old.zip", zip([["old.txt", Buffer.from("old notes")]])],
    ["Setup.apk", Buffer.alloc(40_000, 1)], ["cover.png", png(320, 640)],
  ]);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A zip of these files, each deflated, as any zip tool writes one. */
function zip(entries: [path: string, bytes: Buffer][]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [path, raw] of entries) {
    const name = Buffer.from(path);
    const data = deflateRawSync(raw);
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(local, name, data);
    central.push(entry, name);
    offset += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}

/** A plain picture to stand in for a photo, as a PNG: a soft gradient of one hue with a pale sun. */
function png(hue: number, width: number): Buffer {
  const height = Math.round((width * 3) / 4);
  const colour = (h: number, s: number, v: number) => {
    const f = (n: number) => {
      const k = (n + h / 60) % 6;
      return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
    };
    return [f(5), f(3), f(1)] as const;
  };
  const from = colour(hue % 360, 0.55, 0.95);
  const to = colour((hue + 40) % 360, 0.75, 0.55);
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    for (let x = 0; x < width; x++) {
      const along = (x / width + y / height) / 2;
      const sun = Math.hypot(x - width * 0.72, y - height * 0.3) < height * 0.12 ? 0.5 : 0;
      for (let c = 0; c < 3; c++) raw[row + 1 + x * 3 + c] = Math.round((from[c]! + (to[c]! - from[c]!) * along) * (1 - sun) + 255 * sun);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8);
  header.writeUInt8(2, 9);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** A PDF of `pages` pages, each a title and some lines, as a real one would have. */
function pdf(pages: number): Buffer {
  const objects: string[] = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  const kids: string[] = [];
  const ascii = (s: string) => s.replace(/[^\x20-\x7e]/g, "").replace(/([\\()])/g, "\\$1");
  for (let p = 1; p <= pages; p++) {
    const lines = Array.from({ length: 40 }, (_, l) => `BT /F1 11 Tf 40 ${700 - l * 16} Td (${ascii(LINES[(p + l) % LINES.length]!.replace(/\n/g, " ").slice(0, 80))}) Tj ET`);
    const stream = `${0.4 + ((p * 37) % 60) / 100} 0.8 0.95 rg 0 752 595 90 re f 0 g BT /F1 28 Tf 40 785 Td (Page ${p} of ${pages}) Tj ET\n${lines.join("\n")}`;
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length} 0 R >>`);
    kids.push(`${objects.length} 0 R`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages} >>`;
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = Buffer.byteLength(out);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** A few seconds of a little tune, as a WAV: something real to play. */
function tune(): Buffer {
  const rate = 22_050;
  const notes = [523.25, 587.33, 659.25, 698.46, 783.99, 698.46, 659.25, 587.33, 523.25];
  const each = Math.floor(rate / 3);
  const data = Buffer.alloc(44 + notes.length * each * 2);
  data.write("RIFF", 0, "latin1");
  data.writeUInt32LE(36 + notes.length * each * 2, 4);
  data.write("WAVEfmt ", 8, "latin1");
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36, "latin1");
  data.writeUInt32LE(notes.length * each * 2, 40);
  for (let i = 0; i < notes.length * each; i++) {
    const t = (i % each) / rate;
    const fade = Math.min(1, t * 40) * Math.min(1, (1 / 3 - t) * 20);
    data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * notes[Math.floor(i / each)]! * i) / rate) * 9000 * Math.max(0, fade)), 44 + i * 2);
  }
  return data;
}
