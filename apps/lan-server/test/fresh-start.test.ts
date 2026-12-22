import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { ChatStore } from "../src/chat.js";
import { ContactsStore } from "../src/contacts.js";
import { DATA_GENERATION, freshStart } from "../src/reset.js";

// AirVite starts fresh once: every chat, file, the Wi-Fi Lounge and clipboard history go, with no migration, while the
// person's settings, name, photo and paired devices stay, so they don't have to set up or pair again.

/** Tables whose rows are chat content: emptied. Every other table holds settings, identities or pairings: kept. */
const NETWORK_CONTENT = ["messages", "folder_lists", "groups", "group_members", "chat_reads", "message_copies", "chat_meta", "chat_clears", "shared_clips", "clip_copies", "notifications", "message_hides", "lounge_seen", "lounge_seen_told"];
const CONTACT_CONTENT = ["messages", "deleted", "outbox", "reads", "copies", "clips", "pending_clips", "history_log", "trash", "phone_groups"];

const tablesOf = (db: DatabaseSync) => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((t) => t.name);

/** One row in every table of a real database, filled from its own columns. */
function fillEveryTable(file: string) {
  const db = new DatabaseSync(file);
  // Triggers would empty some tables as soon as their message goes; this checks each table on its own.
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all() as { name: string }[]) db.exec(`DROP TRIGGER ${name}`);
  for (const table of tablesOf(db)) {
    const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; type: string; pk: number }[]).filter((c) => !(c.pk && c.type === "INTEGER"));
    db.prepare(`INSERT OR IGNORE INTO ${table} (${columns.map((c) => c.name).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...columns.map((c) => (c.type === "INTEGER" ? 1 : "x")));
  }
  db.close();
}

const counts = (file: string) => {
  const db = new DatabaseSync(file);
  const result = Object.fromEntries(tablesOf(db).map((t) => [t, (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n]));
  db.close();
  return result;
};

async function install() {
  const dir = await mkdtemp(join(tmpdir(), "landrop-fresh-"));
  const network = join(dir, "networks", "home");
  (await ChatStore.open(network, () => {})).close();
  (await ContactsStore.open(dir)).close();
  fillEveryTable(join(network, "landrop.db"));
  fillEveryTable(join(dir, "contacts.db"));
  for (const file of [join(network, "files", "photo.jpg"), join(network, "clips", "c1"), join(network, "avatars", "me"), join(dir, "contacts", "files", "f1"), join(dir, "contacts", "clips", "c2"), join(dir, "contacts", "photos", "p1")]) await writeFile(file, "x");
  await writeFile(join(network, "wifi.json"), "{}");
  const appDir = await mkdtemp(join(tmpdir(), "landrop-userdata-"));
  const clipboard = join(appDir, "clipboard.json");
  const pictures = join(appDir, "clipboard-pictures");
  const settings = join(appDir, "settings.json");
  await writeFile(clipboard, "[]");
  await mkdir(pictures);
  await writeFile(join(pictures, "a.png"), "x");
  await writeFile(settings, "{}");
  return { dir, network, clipboard, pictures, settings };
}

describe("fresh start for AirVite", () => {
  it("deletes every chat, file, the Lounge and clipboard history, and keeps settings, photos and paired devices", async () => {
    const { dir, network, clipboard, pictures, settings } = await install();
    const chatsBefore = counts(join(network, "landrop.db"));
    const contactsBefore = counts(join(dir, "contacts.db"));
    expect(await freshStart(dir, [clipboard, pictures])).toBe(true);

    // Chats, messages, the Lounge (the group chat's messages), notifications and clips: gone. Everything else: kept,
    // so the host's name and guests' identities (devices, device_keys, passkeys) still sign in as before.
    const chats = counts(join(network, "landrop.db"));
    for (const table of NETWORK_CONTENT) expect(chats[table], table).toBe(0);
    for (const [table, n] of Object.entries(chats)) if (!NETWORK_CONTENT.includes(table)) expect(n, table).toBe(chatsBefore[table]);
    expect(chats.devices).toBeGreaterThan(0);

    // Paired chats' history goes; the pairings themselves (identity, paired keys, peers) and settings stay.
    const contacts = counts(join(dir, "contacts.db"));
    for (const table of CONTACT_CONTENT) expect(contacts[table], table).toBe(0);
    for (const [table, n] of Object.entries(contacts)) if (!CONTACT_CONTENT.includes(table)) expect(n, table).toBe(contactsBefore[table]);
    for (const kept of ["identity", "paired", "settings", "peers", "routes"]) expect(contacts[kept], kept).toBeGreaterThan(0);

    expect(existsSync(join(network, "files"))).toBe(false);
    expect(existsSync(join(network, "clips"))).toBe(false);
    expect(existsSync(join(dir, "contacts", "files"))).toBe(false);
    expect(existsSync(join(dir, "contacts", "clips"))).toBe(false);
    expect(existsSync(clipboard)).toBe(false);
    expect(existsSync(pictures)).toBe(false);
    // Profile photos, paired devices' photos, the Wi-Fi's name and the app's settings stay.
    expect(existsSync(join(network, "avatars", "me"))).toBe(true);
    expect(existsSync(join(dir, "contacts", "photos", "p1"))).toBe(true);
    expect(existsSync(join(network, "wifi.json"))).toBe(true);
    expect(existsSync(settings)).toBe(true);

    // The stores open on what's left, with empty chats.
    const store = await ContactsStore.open(dir);
    expect(store.paired().length).toBe(1);
    store.close();
    (await ChatStore.open(network, () => {})).close();
  });

  it("runs once: what's sent after it is never deleted again", async () => {
    const { dir, network } = await install();
    await freshStart(dir);
    expect(await readFile(join(dir, "data-generation"), "utf8")).toBe(String(DATA_GENERATION));
    fillEveryTable(join(network, "landrop.db"));
    expect(await freshStart(dir)).toBe(false);
    expect(counts(join(network, "landrop.db")).messages).toBe(1);
  });

  it("deletes again when the last start was cut short before it finished", async () => {
    const { dir, network } = await install();
    await freshStart(dir);
    // Cut short: the marker is written last, so it's missing and the content is back as if never deleted.
    await writeFile(join(dir, "data-generation"), "0");
    fillEveryTable(join(network, "landrop.db"));
    expect(await freshStart(dir)).toBe(true);
    expect(counts(join(network, "landrop.db")).messages).toBe(0);
  });
});
