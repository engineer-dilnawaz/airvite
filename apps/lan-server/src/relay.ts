import type { Readable } from "node:stream";
import type { FastifyBaseLogger } from "fastify";
import { chatMembers, isMedia, MAX_RELAYED_GUESTS, MAX_THUMB_LENGTH, type ChatRead, type Message, type PeerEvent, type ServerEvent } from "@landrop/protocol";
import type { ChatStore } from "./chat.js";
import type { ContactsStore, PairedDevice } from "./contacts.js";

export interface RelayContext {
  store: ChatStore;
  contacts: ContactsStore;
  /** Sends to the members of a chat on this computer. */
  broadcast(event: ServerEvent, chatId: string): void;
  /** News for a paired device that waits in the outbox until it's heard, in order. */
  tell(id: string, event: PeerEvent): void;
  /** News for a paired device that goes now or never; true once it was heard. */
  sendNow(id: string, event: PeerEvent): Promise<boolean>;
  /** A file a paired device keeps, its bytes opened as they arrive. */
  fetchFile(device: PairedDevice, id: string, size: number): Promise<Readable>;
  isHere(id: string): boolean;
  /** The devices with a page open here now. */
  online(): Set<string>;
  /** The browsers on that paired phone that joined here: the phone needn't hear of itself. */
  browsersOf(id: string): string[];
  log: FastifyBaseLogger;
}

/**
 * This computer's guests (browsers that joined it, from its QR code say) and the phones paired with it, chatting
 * through it. Their chat is the same `dm:<guest>:<phone>` on all three: kept here like any private chat and delivered
 * to the guest as one, and passed to and from the phone over the paired channel. Between the phone and this computer
 * it's sealed with their pair's key; between this computer and the guest it's plain HTTP on the Wi-Fi, like
 * everything a browser here sends, and this computer reads it on the way. So it's private to the three of them, but
 * not end-to-end encrypted, and both ends say so.
 */
export function relayGuests(ctx: RelayContext) {
  const { store, contacts } = ctx;

  /** A paired phone this computer passes chats on for: never a laptop, nor an id a browser here already goes by. */
  const phone = (id: string): PairedDevice | undefined => {
    const device = contacts.byId(id);
    return device?.kind === "phone" && !device.unpaired && !store.hasDevice(id) ? device : undefined;
  };
  const isGuest = (id: string) => store.hasDevice(id) && !store.hostDevices().has(id);
  /** The phone and the guest of a chat this computer passes on, or nothing for any other chat. */
  const ends = (chatId: string): { phone: PairedDevice; guest: string } | undefined => {
    const members = chatMembers(chatId);
    if (!Array.isArray(members)) return undefined;
    const [a, b] = members;
    const pa = phone(a);
    if (pa && isGuest(b)) return { phone: pa, guest: b };
    const pb = phone(b);
    if (pb && isGuest(a)) return { phone: pb, guest: a };
    return undefined;
  };

  // ---------- Who the phone can talk to ----------

  /** This computer's guests as a paired phone hears of them: those seen last, without its own windows or the phone's own browsers. */
  const guestsFor = (p: PairedDevice) => {
    const leaveOut = new Set([...store.hostDevices(), ...ctx.browsersOf(p.id)]);
    const online = ctx.online();
    return store
      .directory()
      .filter((d) => !leaveOut.has(d.id))
      .sort((a, b) => b.lastSeen - a.lastSeen)
      .slice(0, MAX_RELAYED_GUESTS)
      .map((d) => ({ id: d.id, name: d.name, online: online.has(d.id), lastSeen: d.lastSeen }));
  };
  /** What each phone last heard, so it's only told again of a change. */
  const heard = new Map<string, string>();
  const sendGuests = (p: PairedDevice) => {
    if (!ctx.isHere(p.id)) return;
    const event: PeerEvent = { type: "guests", guests: guestsFor(p) };
    const said = JSON.stringify(event);
    if (heard.get(p.id) === said) return;
    void ctx.sendNow(p.id, event).then((ok) => {
      if (ok) heard.set(p.id, said);
    });
  };
  let soon: NodeJS.Timeout | undefined;
  let closed = false;

  // ---------- Files from the phone ----------

  /** Files a phone sent that couldn't be fetched yet, by message id: tried again once it's reached. */
  const waiting = new Map<string, { phone: string; size: number; sha256: string }>();
  async function fetchFile(p: PairedDevice, id: string, size: number, sha256: string): Promise<void> {
    waiting.set(id, { phone: p.id, size, sha256 });
    let bytes: Readable;
    try {
      bytes = await ctx.fetchFile(p, id, size);
    } catch (err) {
      return ctx.log.debug(err, "couldn't fetch a file from a paired phone yet");
    }
    waiting.delete(id);
    try {
      // Kept only if all of it came and it's what the phone said it sent; otherwise it shows as failed.
      await store.receive(id, p.id, bytes, size);
      await store.verify(id, p.id, sha256);
    } catch (err) {
      ctx.log.debug(err, "a file from a paired phone didn't arrive whole");
    }
  }

  return {
    /** Whether a device here may chat with `id` through this computer. */
    relayable: (id: string) => !!phone(id),

    /** The phones guests here can chat with. */
    phones: (): PairedDevice[] => contacts.paired().filter((d) => phone(d.id)),

    /** Whether a chat is one this computer passes on to a paired phone. */
    passesOn: (chatId: string) => !!ends(chatId),

    /** Who's here changed: each phone here hears of this computer's guests, once things settle. */
    guestsChanged() {
      if (closed) return;
      clearTimeout(soon);
      soon = setTimeout(() => {
        for (const p of contacts.paired()) if (phone(p.id)) sendGuests(p);
      }, 250);
      soon.unref();
    },

    /** A paired phone was reached: it hears of the guests here, and its files still to come are fetched. */
    reachable(id: string) {
      const p = phone(id);
      if (!p) return;
      heard.delete(id);
      sendGuests(p);
      for (const [messageId, file] of waiting) if (file.phone === id) void fetchFile(p, messageId, file.size, file.sha256);
    },

    /** A guest said something in their chat with a phone: it goes to the phone. Files go once they're all here. */
    fromGuest(message: Message) {
      const chat = ends(message.chatId);
      const a = message.attachment;
      if (!chat || message.senderId !== chat.guest || message.deleted) return;
      if (a && (a.status !== "ready" || !a.sha256 || a.folder)) return;
      if (!a && !message.text) return;
      ctx.tell(chat.phone.id, {
        type: "relay",
        message: {
          id: message.id,
          chatId: message.chatId,
          createdAt: message.createdAt,
          senderName: message.senderName,
          ...(message.text && { text: message.text }),
          ...(a && { attachment: { name: a.name, size: a.size, mimeType: a.mimeType, sha256: a.sha256, ...(a.thumb && { thumb: a.thumb }) } }),
          ...(message.replyTo && { replyTo: { ...message.replyTo, preview: message.replyTo.preview.slice(0, 200) } }),
          ...(message.albumId && { albumId: message.albumId }),
        },
      });
    },

    /** A guest read their chat with a phone further: the phone's ticks turn. */
    readByGuest(read: ChatRead) {
      const chat = ends(read.chatId);
      if (chat && read.deviceId === chat.guest) ctx.tell(chat.phone.id, { type: "relay:read", chatId: read.chatId, upTo: read.upTo });
    },

    /** A paired phone's news of its chat with a guest here. Only that phone, in a chat with a guest of this computer. */
    async received(device: PairedDevice, event: Extract<PeerEvent, { type: "relay" | "relay:read" }>) {
      const chatId = event.type === "relay" ? event.message.chatId : event.chatId;
      const chat = ends(chatId);
      if (!chat || chat.phone.id !== device.id) return;
      if (event.type === "relay:read") {
        const read = store.markRead(chatId, device.id, event.upTo);
        if (read) ctx.broadcast({ type: "chat:read", read }, chatId);
        return;
      }
      const m = event.message;
      // Sent again after a lost answer: already here.
      if (store.chatOf(m.id)) return;
      // Only stored files travel from the phone; it's fetched next and kept if its checksum matches.
      const a = m.attachment;
      const file = a?.sha256
        ? { name: a.name, size: a.size, mimeType: a.mimeType || "application/octet-stream", ...(a.thumb && a.thumb.length <= MAX_THUMB_LENGTH && isMedia(a.mimeType) && { thumb: a.thumb }) }
        : undefined;
      if (!m.text && !file) return;
      store.receiveRelayed({ id: device.id, name: device.name }, { id: m.id, chatId, createdAt: m.createdAt, text: m.text, attachment: file, replyToId: m.replyTo?.id, albumId: m.albumId });
      if (file) void fetchFile(device, m.id, file.size, m.attachment!.sha256!);
    },

    /** A guest's file the phone in that chat asks for, once it's all here. */
    servedFile(device: PairedDevice, id: string): { size: number; open(): Readable } | undefined {
      const chatId = store.chatOf(id);
      if (!chatId || ends(chatId)?.phone.id !== device.id) return undefined;
      try {
        const a = store.availableAttachment(id, device.id);
        if (a.status !== "ready" || a.folder) return undefined;
        return { size: a.size, open: () => store.openFile(id) };
      } catch {
        return undefined;
      }
    },

    close() {
      closed = true;
      clearTimeout(soon);
    },
  };
}
