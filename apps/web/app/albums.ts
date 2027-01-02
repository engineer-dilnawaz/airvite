import { GROUP_CHAT_ID, previewKind, type Message } from "@landrop/protocol";
import { isVoiceName } from "./audio-card";
import { readFromSender } from "./lounge";

/** Photos, videos and files sent within this long of the previous one join its album. */
export const ALBUM_GAP_MS = 60_000;

/**
 * Text typed with picked photos is sent just after them; within this long of the album's last item it's
 * drawn as the album's caption, like WhatsApp. Anything later is a message of its own.
 */
export const CAPTION_GAP_MS = 10_000;

/** How something shows in an album: a photo, a video, or a file's card (a PDF, a document…). */
export type TileKind = "image" | "video" | "file";

/**
 * How a message shows as an album tile, or undefined if it keeps its own bubble: folders, voice notes (played in the
 * chat), and anything with text of its own to lose. An audio file sent with others is a file in their grid.
 */
export function tileKind(m: Message): TileKind | undefined {
  const a = m.attachment;
  if (!a || a.folder || m.text) return undefined;
  const kind = previewKind(a);
  // A Wi-Fi Lounge file not here yet: a photo or video shows read from its sender; anything else, or one no longer
  // shared, keeps its own card.
  if (m.chatId === GROUP_CHAT_ID && a.status !== "ready" && a.status !== "live") return readFromSender(m) && (kind === "image" || kind === "video") ? kind : undefined;
  if (kind === "image" || kind === "video") return kind;
  return kind === "audio" && isVoiceName(a.name) ? undefined : "file";
}

export const isAlbumMedia = (m: Message) => tileKind(m) !== undefined;
const isPicture = (m: Message) => ["image", "video"].includes(tileKind(m) ?? "");

/** One thing drawn in the chat: a message, an album of consecutive photos and videos, or a run of deleted messages. */
export type ChatItem =
  | { kind: "message"; message: Message; caption?: Message; index: number }
  | { kind: "deleted"; messages: Message[]; index: number }
  | { kind: "album"; messages: Message[]; caption?: Message; index: number };

/**
 * Whether `prev` and `next` were sent in one pick: by the pick's id, which every file of it carries however long it
 * took; messages from before there was one go by their sender and time, within a minute, on the same day.
 */
const samePick = (prev: Message, next: Message) =>
  next.senderId === prev.senderId &&
  (prev.albumId || next.albumId
    ? prev.albumId === next.albumId
    : next.createdAt - prev.createdAt <= ALBUM_GAP_MS && new Date(prev.createdAt).toDateString() === new Date(next.createdAt).toDateString());

/** Whether `next` belongs in the album that `prev` ends. */
const joins = (prev: Message, next: Message) => isAlbumMedia(next) && !next.replyTo && samePick(prev, next);

/** Whether deleted `next` was sent with deleted `prev`, as an album is. */
const joinsDeleted = samePick;

/** Whether `next` is text sent with the album that `last` ends: same sender, moments later, quoting nothing. */
const isCaption = (last: Message, next: Message) =>
  !!next.text &&
  !next.attachment &&
  !next.replyTo &&
  next.senderId === last.senderId &&
  next.createdAt - last.createdAt <= CAPTION_GAP_MS &&
  new Date(last.createdAt).toDateString() === new Date(next.createdAt).toDateString();

/**
 * The first of an album just arriving, its sender having said how many are coming: it's drawn as the album from the start,
 * not as a photo of its own that turns into one a moment later. One left alone for longer is a photo of its own.
 */
const startsAlbum = (m: Message, now: number) => !!m.albumCount && m.albumIndex !== undefined && isAlbumMedia(m) && now - m.createdAt < CAPTION_GAP_MS;

/**
 * Groups runs of two or more photos, videos and files from the same sender, each within a minute of the
 * one before, on the same day, whether pictures, files or both; only the first may quote a reply. `index` is where each item starts in `messages`.
 */
export function groupAlbums(messages: Message[], now = Date.now()): ChatItem[] {
  const items: ChatItem[] = [];
  for (let i = 0; i < messages.length; ) {
    let end = i + 1;
    // An album deleted for everyone would leave a deleted line per photo: a run of them shows as one.
    if (messages[i]!.deleted) {
      while (end < messages.length && messages[end]!.deleted && joinsDeleted(messages[end - 1]!, messages[end]!)) end++;
      if (end - i > 1) {
        items.push({ kind: "deleted", messages: messages.slice(i, end), index: i });
        i = end;
        continue;
      }
    }
    if (isAlbumMedia(messages[i]!)) while (end < messages.length && joins(messages[end - 1]!, messages[end]!)) end++;
    // Photos, videos and files sent together share one grid, taking less room than a bubble each.
    if (end - i > 1 || (end === messages.length && startsAlbum(messages[i]!, now))) {
      const last = messages[end - 1]!;
      const next = messages[end];
      const caption = next && isCaption(last, next) ? next : undefined;
      items.push({ kind: "album", messages: messages.slice(i, end), caption, index: i });
      i = caption ? end + 1 : end;
    } else {
      // A single photo or video takes the words sent moments after it as its caption too, in one bubble, as on the
      // phones. It may quote a reply: a reply with a picked photo carries the quote on the photo and its words after it.
      const m = messages[i]!;
      const next = messages[i + 1];
      const caption = next && isPicture(m) && isCaption(m, next) ? next : undefined;
      items.push({ kind: "message", message: m, caption, index: i });
      i = caption ? i + 2 : i + 1;
    }
  }
  return items;
}
