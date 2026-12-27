import { lstat, opendir, readdir, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  GROUP_CHAT_ID,
  MAX_STORAGE_REMOVE,
  STORAGE_AGES,
  StorageRemoveRequestSchema,
  routes,
  type AppNotification,
  type Message,
  type ServerEvent,
  type StorageFile,
  type StorageRemoved,
  type StorageReport,
} from "@landrop/protocol";
import { HttpError, IDLE_DEVICE_MS, type ChatStore } from "./chat.js";

/** How many entries are looked at between yields to the event loop, so measuring never holds up chats. */
const SLICE = 128;
/** How often, at most, the measuring device hears how far it got. */
const PROGRESS_MS = 200;
/** Most files a chat's Manage storage lists. */
const CHAT_FILES_LIMIT = 500;
const DAY_MS = 86_400_000;
/** What the web app calls the chat every device is in, unless someone named it. */
const DEFAULT_LOUNGE_NAME = "Wi-Fi Lounge";

/** What one walk of a folder found: its total, and each file's size by its name (for the files folder, a message id). */
export interface Walked {
  bytes: number;
  files: number;
}

/**
 * Adds up a folder's files, deepest included, a slice at a time: each slice's sizes are read together and the event
 * loop gets a turn before the next, so 50,000 files don't stall a request or a socket. `onFile` hears each file;
 * `onProgress` how many have been looked at so far. A missing folder is empty.
 */
export async function walk(dir: string, onFile?: (name: string, size: number) => void, onProgress?: (files: number) => void): Promise<Walked> {
  const total: Walked = { bytes: 0, files: 0 };
  const pending = [dir];
  let batch: string[] = [];
  const flush = async () => {
    const stats = await Promise.all(batch.map((path) => lstat(path).catch(() => undefined)));
    stats.forEach((s, i) => {
      if (!s) return;
      if (s.isDirectory()) return void pending.push(batch[i]);
      if (!s.isFile()) return;
      total.bytes += s.size;
      total.files++;
      onFile?.(basename(batch[i]), s.size);
    });
    batch = [];
    onProgress?.(total.files);
    await new Promise((resolve) => setImmediate(resolve));
  };
  while (pending.length) {
    const folder = pending.pop()!;
    const entries = await opendir(folder).catch(() => undefined);
    if (!entries) continue;
    for await (const entry of entries) {
      batch.push(join(folder, entry.name));
      if (batch.length >= SLICE) await flush();
    }
    if (batch.length) await flush();
  }
  return total;
}

/** Photos and videos, by their type; everything else stored is documents and other files. */
const isPhotoOrVideo = (mimeType: string) => /^(image|video)\//i.test(mimeType);

/** The folders of the other Wi-Fi networks this computer kept chats for, beside this one's. */
async function otherNetworkDirs(dataDir: string, networkId: string | undefined): Promise<string[]> {
  if (!networkId) return [];
  // Everything beside this folder is about to be measured, and may be deleted whole: only when it really is
  // networks/<networkId>, as startHost makes it, are its neighbours other networks.
  if (basename(dataDir) !== networkId) throw new HttpError(500, "This Wi-Fi's folder isn't where AirVite expects it, so nothing beside it is touched");
  const networks = dirname(dataDir);
  const entries = await readdir(networks, { withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isDirectory() && e.name !== networkId).map((e) => join(networks, e.name));
}

const sizeOf = (path: string) => stat(path).then((s) => s.size, () => 0);

interface StorageOptions {
  store: ChatStore;
  /** This Wi-Fi's folder: networks/<networkId> when the host app runs it, else wherever the server keeps its data. */
  dataDir: string;
  /** Set when dataDir is one of several networks' folders, so the others can be measured and deleted. */
  networkId?: string;
  /** The session of this computer's own window; anyone else is refused. */
  hostSession: (request: FastifyRequest) => { device: { id: string } };
  sendToDevice: (deviceId: string, event: ServerEvent) => void;
  /** Delivers an event to a chat's members. */
  broadcast: (event: ServerEvent, chatId: string) => void;
  notifyDevice: (deviceId: string, n: Pick<AppNotification, "kind" | "deviceId" | "excerpt" | "link" | "count">) => void;
  /** The devices that are this computer's own window: they did the removing, so they aren't told. */
  hostDeviceIds: Set<string>;
  /** Keep at most: what counts toward the storage limit now, and what each choice would remove. */
  kept?: () => StorageReport["kept"];
  thumbs?: () => StorageReport["thumbs"];
}

/**
 * Settings → Storage on the host: what LANDrop keeps on this computer, and freeing it. Removing a file is for everyone,
 * since the host's copy is the only one: the message stays as "Photo removed by …" and the others in its chat are told.
 */
export function registerStorage(
  app: FastifyInstance,
  { store, dataDir, networkId, hostSession, sendToDevice, broadcast, notifyDevice, hostDeviceIds, kept, thumbs }: StorageOptions,
) {
  /** One measurement at a time; asking again while it runs waits for the same one, and hears how it's going too. */
  let measuring: Promise<Omit<StorageReport, "byChat" | "olderThan">> | undefined;
  const waiting = new Set<string>();
  const tellWaiting = (files: number) => {
    for (const deviceId of waiting) sendToDevice(deviceId, { type: "storage:progress", files });
  };

  const measure = async () => {
    let lastSent = 0;
    let before = 0;
    const progress = (files: number) => {
      const now = Date.now();
      if (now - lastSent < PROGRESS_MS) return;
      lastSent = now;
      tellWaiting(before + files);
    };
    let photosVideos = 0;
    let documents = 0;
    const files = await walk(
      join(dataDir, "files"),
      (id, size) => {
        // Each file looked up by its name, its message's id: only the files kept are read, not every message.
        if (isPhotoOrVideo(store.storedType(id) ?? "")) photosVideos += size;
        else documents += size;
      },
      progress,
    );
    before += files.files;
    const avatars = await walk(join(dataDir, "avatars"), undefined, (n) => progress(n));
    before += avatars.files;
    const chats = (await Promise.all(["landrop.db", "landrop.db-wal", "landrop.db-shm"].map((f) => sizeOf(join(dataDir, f))))).reduce((a, b) => a + b, 0);
    const others = await otherNetworkDirs(dataDir, networkId);
    let otherBytes = 0;
    for (const dir of others) {
      const walked = await walk(dir, undefined, progress);
      otherBytes += walked.bytes;
      before += walked.files;
    }
    tellWaiting(before);
    return { photosVideos, documents, chats, profilePhotos: avatars.bytes, otherNetworks: { count: others.length, bytes: otherBytes } };
  };

  app.get(routes.storage, async (request): Promise<StorageReport> => {
    const { device } = hostSession(request);
    waiting.add(device.id);
    measuring ??= measure().finally(() => {
      measuring = undefined;
      waiting.clear();
    });
    const measured = await measuring;
    const now = Date.now();
    const byChat = store.storedByChat(device.id).sort((a, b) => b.bytes - a.bytes);
    const olderThan = STORAGE_AGES.map((days) => {
      const old = store.storedByChat(device.id, now - days * DAY_MS);
      const first = store.storedBefore(device.id, now - days * DAY_MS, MAX_STORAGE_REMOVE);
      return {
        days,
        files: old.reduce((n, c) => n + c.files, 0),
        bytes: old.reduce((n, c) => n + c.bytes, 0),
        removable: { files: first.length, bytes: first.reduce((n, f) => n + f.size, 0) },
      };
    });
    const keptNow = kept?.();
    const thumbsNow = thumbs?.();
    return { ...measured, byChat, olderThan, ...(keptNow && { kept: keptNow }), ...(thumbsNow && { thumbs: thumbsNow }) };
  });

  app.get<{ Params: { chatId: string } }>(routes.storageChat(":chatId"), async (request): Promise<{ files: StorageFile[] }> => {
    const { device } = hostSession(request);
    return { files: store.storedFiles(request.params.chatId, device.id, CHAT_FILES_LIMIT) };
  });

  app.post(routes.storageRemove, async (request): Promise<StorageRemoved> => {
    const { device } = hostSession(request);
    const parsed = StorageRemoveRequestSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid request");
    const body = parsed.data;
    // By age, as many as chosen files may be at most: the oldest first. The rest wait for the next press.
    const ids =
      "messageIds" in body ? body.messageIds : store.storedBefore(device.id, Date.now() - body.olderThanDays * DAY_MS, MAX_STORAGE_REMOVE).map((f) => f.id);
    return removeFiles(device.id, ids);
  });

  app.post(routes.storageOtherNetworks, async (request): Promise<StorageRemoved> => {
    hostSession(request);
    let files = 0;
    let bytes = 0;
    for (const dir of await otherNetworkDirs(dataDir, networkId)) {
      const walked = await walk(dir);
      await rm(dir, { recursive: true, force: true });
      files += walked.files;
      bytes += walked.bytes;
    }
    return { files, bytes };
  });

  // Any browser may clear its own cache of LANDrop: pages and pictures only. Its saved settings and identity stay.
  app.get(routes.clearCache, async (_request, reply) => reply.header("clear-site-data", '"cache"').header("cache-control", "no-store").code(204).send());

  /**
   * Removes the files a slice at a time, the event loop getting a turn after each, as `walk` does. Then each chat is
   * told once, with all its changed messages, and everyone else in them gets one notification of how many went.
   */
  async function removeFiles(by: string, ids: string[]): Promise<StorageRemoved> {
    const byChat = new Map<string, Message[]>();
    let bytes = 0;
    for (let start = 0; start < ids.length; start += SLICE) {
      for (const id of ids.slice(start, start + SLICE)) {
        const removed = await store.removeFile(id, by);
        if (!removed) continue;
        const chat = byChat.get(removed.message.chatId);
        if (chat) chat.push(removed.message);
        else byChat.set(removed.message.chatId, [removed.message]);
        bytes += removed.size;
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    for (const [chatId, messages] of byChat) broadcast({ type: "messages:updated", chatId, messages }, chatId);
    const files = [...byChat.values()].reduce((n, m) => n + m.length, 0);
    for (const [deviceId, chats] of recipients(byChat)) {
      const count = chats.reduce((n, chatId) => n + byChat.get(chatId)!.length, 0);
      const one = chats.length === 1 ? chats[0] : undefined;
      notifyDevice(deviceId, {
        kind: "files-removed",
        deviceId: by,
        count,
        excerpt: one ? chatName(one) : `${chats.length} chats`,
        // Settings › Storage, where what's kept and for how long is set.
        link: "#/settings/storage",
      });
    }
    return { files, bytes };
  }

  /**
   * Who to tell: every device in each chat, except this computer's own window, with the chats they're in. For the
   * Lounge, only devices seen within the week a device is kept around (IDLE_DEVICE_MS), not every one ever known.
   */
  function recipients(byChat: Map<string, unknown>): Map<string, string[]> {
    const recently = Date.now() - IDLE_DEVICE_MS;
    const everyone = store
      .directory()
      .filter((d) => d.lastSeen >= recently)
      .map((d) => d.id);
    const told = new Map<string, string[]>();
    for (const chatId of byChat.keys()) {
      const members = store.members(chatId);
      for (const id of members === "everyone" ? everyone : (members ?? [])) {
        if (hostDeviceIds.has(id)) continue;
        told.set(id, [...(told.get(id) ?? []), chatId]);
      }
    }
    return told;
  }

  /** A chat's name as the people in it see it: the Lounge's (or its given name), a group's, or "your chat" for a private one. */
  function chatName(chatId: string): string {
    if (chatId === GROUP_CHAT_ID) return store.metaFor("").find((m) => m.chatId === GROUP_CHAT_ID)?.name ?? DEFAULT_LOUNGE_NAME;
    return store.groupName(chatId) ?? "your chat";
  }
}
