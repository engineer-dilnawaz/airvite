import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase } from "../src/chat-counts.js";
import { describe, expect, it } from "vitest";
import { ChatStore } from "../src/chat.js";
import { ContactsStore } from "../src/contacts.js";
import { DATA_GENERATION, clearLoungesOnce, clearPastLounges, freshStart } from "../src/reset.js";

// AirVite starts fresh once: every chat, file, the Wi-Fi Lounge and clipboard history go, with no migration, while the
// person's settings, name, photo and paired devices stay, so they don't have to set up or pair again.

/** Tables whose rows are chat content: emptied. Every other table holds settings, identities or pairings: kept. */
const NETWORK_CONTENT = ["messages", "folder_lists", "groups", "group_members", "chat_reads", "chat_read_furthest", "message_copies", "chat_meta", "chat_clears", "shared_clips", "clip_copies", "notifications", "message_hides", "lounge_seen", "lounge_seen_told"];
const CONTACT_CONTENT = ["messages", "deleted", "outbox", "reads", "copies", "clips", "pending_clips", "history_log", "trash", "phone_groups", "sources"];

const tablesOf = (db: DatabaseSync) => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((t) => t.name);

/** One row in every table of a real database, filled from its own columns. */
function fillEveryTable(file: string) {
  const db = openDatabase(file);
  // Triggers would empty some tables as soon as their message goes; this checks each table on its own.
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all() as { name: string }[]) db.exec(`DROP TRIGGER ${name}`);
  for (const table of tablesOf(db)) {
    const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; type: string; pk: number }[]).filter((c) => !(c.pk && c.type === "INTEGER"));
    db.prepare(`INSERT OR IGNORE INTO ${table} (${columns.map((c) => c.name).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...columns.map((c) => (c.type === "INTEGER" ? 1 : "x")));
  }
  db.close();
}

const counts = (file: string) => {
  const db = openDatabase(file);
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
    // so the host's name and guests' identities (devices, device_keys) still sign in as before.
    const chats = counts(join(network, "landrop.db"));
    for (const table of NETWORK_CONTENT) expect(chats[table], table).toBe(0);
    for (const [table, n] of Object.entries(chats)) if (!NETWORK_CONTENT.includes(table)) expect(n, table).toBe(chatsBefore[table]);
    expect(chats.devices).toBeGreaterThan(0);
    // Search's index of the messages' words goes with them, made again empty when the history is next opened.
    expect(chats.messages_fts).toBeUndefined();

    // Paired chats' history goes; the pairings themselves (identity, paired keys, peers) and settings stay.
    const contacts = counts(join(dir, "contacts.db"));
    for (const table of CONTACT_CONTENT) expect(contacts[table], table).toBe(0);
    for (const [table, n] of Object.entries(contacts)) if (!CONTACT_CONTENT.includes(table)) expect(n, table).toBe(contactsBefore[table]);
    for (const kept of ["identity", "paired", "settings", "peers", "routes"]) expect(contacts[kept], kept).toBeGreaterThan(0);
    expect(contacts.messages_fts).toBeUndefined();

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

// Settings → Storage's clear-all must work with AirVite running: the same wipe as the fresh start, with the server
// still answering afterwards, so nobody has to quit and reopen it, and nothing that identifies or pairs them lost.
describe("clearing all content while running", () => {
  it("deletes every chat, file and the Lounge, keeps settings and paired devices, and comes back up", async () => {
    const { startHost } = await import("../src/host.js");
    const { fakeDiscovery } = await import("../src/discovery.js");
    const { createServer } = await import("node:http");
    const { dir, network, clipboard, pictures, settings } = await install();
    // Already started once on this version: nothing is wiped at start.
    await writeFile(join(dir, "data-version"), "2");
    await writeFile(join(dir, "data-generation"), String(DATA_GENERATION));
    // The running app reads JSON columns: "x" stands in for content everywhere else, but here it must parse.
    for (const file of [join(network, "landrop.db"), join(dir, "contacts.db")]) {
      const db = openDatabase(file);
      for (const table of tablesOf(db))
        if ((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === "json")) db.exec(`UPDATE ${table} SET json = '{}'`);
      db.close();
    }
    const chatsBefore = counts(join(network, "landrop.db"));
    const contactsBefore = counts(join(dir, "contacts.db"));
    const port = await new Promise<number>((resolve) => {
      const probe = createServer().listen(0, "127.0.0.1", () => {
        const { port } = probe.address() as { port: number };
        probe.close(() => resolve(port));
      });
    });
    const host = await startHost({ dataDir: dir, port, readNetwork: async () => ({ gateway: "home" }), discovery: fakeDiscovery(fakeDiscovery.bus()) });
    try {
      expect(counts(join(network, "landrop.db")).messages).toBe(1);
      await host.clearContent([clipboard, pictures]);
      const chats = counts(join(network, "landrop.db"));
      for (const table of NETWORK_CONTENT) expect(chats[table], table).toBe(0);
      // Who signs in here stays (devices away long enough are forgotten by the running app on their own, so not counted).
      for (const kept of ["device_keys"]) expect(chats[kept], kept).toBe(chatsBefore[kept]);
      const contacts = counts(join(dir, "contacts.db"));
      for (const table of CONTACT_CONTENT) expect(contacts[table], table).toBe(0);
      for (const kept of ["identity", "paired", "settings"]) expect(contacts[kept], kept).toBe(contactsBefore[kept]);
      // The stores make their folders again on opening, empty.
      expect(existsSync(join(network, "files", "photo.jpg"))).toBe(false);
      expect(existsSync(join(dir, "contacts", "files", "f1"))).toBe(false);
      expect(existsSync(clipboard)).toBe(false);
      expect(existsSync(pictures)).toBe(false);
      expect(existsSync(join(network, "avatars", "me"))).toBe(true);
      expect(existsSync(join(dir, "contacts", "photos", "p1"))).toBe(true);
      expect(existsSync(settings)).toBe(true);
      // Up again on the same port, for the window that reloads.
      expect((await fetch(`http://127.0.0.1:${port}${(await import("@landrop/protocol")).routes.health}`)).ok).toBe(true);
    } finally {
      await host.close();
    }
  });
});

// Clearing the Lounge is this computer's copy on every Wi-Fi it has been on, never another Wi-Fi's own chats.
describe("clearing the Wi-Fi Lounge on other Wi-Fis", () => {
  it("deletes their Lounge messages and files, and keeps their other chats", async () => {
    const { dir, network } = await install();
    const db = openDatabase(join(network, "landrop.db"));
    db.prepare("UPDATE messages SET id = 'lounge1', chat_id = 'group'").run();
    db.exec("CREATE TEMP TABLE other AS SELECT * FROM messages; UPDATE other SET id = 'chat1', chat_id = 'dm:a'; INSERT INTO messages SELECT * FROM other;");
    db.close();
    await writeFile(join(network, "files", "lounge1"), "x");
    await writeFile(join(network, "files", "chat1"), "x");
    await clearPastLounges(dir, "elsewhere");
    const left = openDatabase(join(network, "landrop.db"));
    expect((left.prepare("SELECT id FROM messages").all() as { id: string }[]).map((r) => r.id)).toEqual(["chat1"]);
    left.close();
    expect(existsSync(join(network, "files", "lounge1"))).toBe(false);
    expect(existsSync(join(network, "files", "chat1"))).toBe(true);
    // The Wi-Fi it's on now is left to its open history.
    const { dir: dir2, network: here } = await install();
    const db2 = openDatabase(join(here, "landrop.db"));
    db2.prepare("UPDATE messages SET chat_id = 'group'").run();
    db2.close();
    await clearPastLounges(dir2, "home");
    expect(counts(join(here, "landrop.db")).messages).toBe(1);
  });
});

// The Wi-Fi Lounge became off until its owner turns it on, for privacy: what it kept before goes once, on every Wi-Fi,
// so nothing said in a public chat stays behind. Private chats must never go with it, and it must never run again
// (a Lounge the owner turns on later keeps what's said in it).
describe("deleting the Lounge once, as it became off by default", () => {
  it("deletes every Wi-Fi's Lounge messages and files, keeps other chats, and never runs again", async () => {
    const { dir, network } = await install();
    const office = join(dir, "networks", "office");
    (await ChatStore.open(office, () => {})).close();
    fillEveryTable(join(office, "landrop.db"));
    for (const folder of [network, office]) {
      const db = openDatabase(join(folder, "landrop.db"));
      db.prepare("UPDATE messages SET id = 'lounge1', chat_id = 'group'").run();
      db.exec("CREATE TEMP TABLE other AS SELECT * FROM messages; UPDATE other SET id = 'chat1', chat_id = 'dm:a'; INSERT INTO messages SELECT * FROM other;");
      db.close();
      await writeFile(join(folder, "files", "lounge1"), "x");
      await writeFile(join(folder, "files", "chat1"), "x");
    }
    const ids = (folder: string) => {
      const db = openDatabase(join(folder, "landrop.db"));
      const rows = (db.prepare("SELECT id FROM messages").all() as { id: string }[]).map((r) => r.id);
      db.close();
      return rows;
    };
    expect(await clearLoungesOnce(dir)).toBe(true);
    for (const folder of [network, office]) {
      expect(ids(folder)).toEqual(["chat1"]);
      expect(existsSync(join(folder, "files", "lounge1"))).toBe(false);
      expect(existsSync(join(folder, "files", "chat1"))).toBe(true);
    }
    // Said in the Lounge after: the next start leaves it.
    const db = openDatabase(join(network, "landrop.db"));
    db.exec("CREATE TEMP TABLE again AS SELECT * FROM messages; UPDATE again SET id = 'lounge2', chat_id = 'group'; INSERT INTO messages SELECT * FROM again;");
    db.close();
    expect(await clearLoungesOnce(dir)).toBe(false);
    expect(ids(network).sort()).toEqual(["chat1", "lounge2"]);
  });
});
