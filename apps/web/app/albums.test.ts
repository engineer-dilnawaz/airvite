import { describe, expect, it } from "vitest";
import type { Message } from "@landrop/protocol";
import { groupAlbums, type ChatItem } from "./albums";

const DAY = new Date(2026, 11, 4, 12).getTime();
let n = 0;
function message(sender: string, at: number, extra: Partial<Message> = {}): Message {
  return { id: `m${n++}`, chatId: "c", senderId: sender, senderName: sender, createdAt: DAY + at, ...extra };
}
const file = (name: string, mimeType: string, size = 1000, extra = {}) => ({ name, size, mimeType, status: "ready" as const, ...extra });
const p = (sender: string, at: number, extra: Partial<Message> = {}) => message(sender, at, { attachment: file("a.jpg", "image/jpeg"), ...extra });
const v = (sender: string, at: number) => message(sender, at, { attachment: file("a.mp4", "video/mp4") });
const reply: Partial<Message> = { replyTo: { id: "x", senderId: "b", senderName: "b", preview: "hi" } };

/** Each item as [kind] or ["album", count]: what someone scrolling the chat would see. */
const kinds = (items: ChatItem[]) => items.map((i) => (i.kind === "album" ? ["album", i.messages.length] : ["message"]));

describe("grouping photos and videos into albums", () => {
  it("groups photos and videos sent one after another by the same person", () => {
    expect(kinds(groupAlbums([p("a", 0), v("a", 5_000), p("a", 9_000)]))).toEqual([["album", 3]]);
  });

  // A phone's photos in the Wi-Fi Lounge are on the phone until someone downloads them: they still show as the album
  // they were sent as, read from it. A PDF there, or a photo its sender stopped sharing, keeps its card with Download.
  it("groups someone's Lounge photos not downloaded yet, but not their files or stopped ones", () => {
    const remote = (at: number, extra = {}) =>
      message("phone", at, { chatId: "group", attachment: file("a.jpg", "image/jpeg", 1000, { status: "remote", ...extra }) });
    const pdf = message("phone", 9, { chatId: "group", attachment: file("a.pdf", "application/pdf", 1000, { status: "remote" }) });
    expect(kinds(groupAlbums([remote(0), remote(5), remote(6, { status: "uploading", wanted: true }), pdf]))).toEqual([["album", 3], ["message"]]);
    expect(kinds(groupAlbums([remote(0), remote(5, { stopped: true })]))).toEqual([["message"], ["message"]]);
  });

  // Drawn on its own first, it would turn into the album a moment later: a flash in front of whoever is watching it come.
  it("draws an album from the first of it to arrive, but a photo left alone as its own bubble", () => {
    const first = p("a", 0, { albumId: "x", albumCount: 4, albumIndex: 0 });
    expect(kinds(groupAlbums([first], DAY + 500))).toEqual([["album", 1]]);
    expect(kinds(groupAlbums([first], DAY + 60_000))).toEqual([["message"]]);
    expect(kinds(groupAlbums([first, message("b", 100, { text: "hi" })], DAY + 500))).toEqual([["message"], ["message"]]);
  });

  it("leaves a single photo as its own bubble", () => {
    expect(kinds(groupAlbums([p("a", 0)]))).toEqual([["message"]]);
  });

  it("starts a new album after more than 60 seconds", () => {
    expect(kinds(groupAlbums([p("a", 0), p("a", 60_001), p("a", 61_000)]))).toEqual([["message"], ["album", 2]]);
  });

  // A pick of thousands takes minutes to send: by its id it stays one album, where the minute's gap broke it into many,
  // and two picks sent moments apart stay two.
  it("groups by the pick a file was sent in, however far apart its files are", () => {
    const x = { albumId: "x" };
    expect(kinds(groupAlbums([p("a", 0, x), p("a", 90_000, x), p("a", 200_000, x)]))).toEqual([["album", 3]]);
    expect(kinds(groupAlbums([p("a", 0, x), p("a", 1, x), p("a", 2, { albumId: "y" }), p("a", 3, { albumId: "y" })]))).toEqual([["album", 2], ["album", 2]]);
    expect(kinds(groupAlbums([p("a", 0), p("a", 1, x), p("a", 2, x)]))).toEqual([["message"], ["album", 2]]);
  });

  it("doesn't mix senders", () => {
    expect(kinds(groupAlbums([p("a", 0), p("a", 1), p("b", 2), p("b", 3)]))).toEqual([["album", 2], ["album", 2]]);
  });

  // A PDF sent with photos sits in their grid as a card; voice notes and folders keep their own bubbles.
  it("puts files in with the photos, and ends an album at a text, a voice note or a folder", () => {
    const text = message("b", 2, { text: "look" });
    const pdf = message("a", 4, { attachment: file("a.pdf", "application/pdf") });
    const voice = message("a", 6, { attachment: file("Voice message.webm", "audio/webm") });
    const folder = message("a", 9, { attachment: file("Trip.zip", "application/zip", 1000, { folder: { files: 3 } }) });
    expect(kinds(groupAlbums([p("a", 0), p("a", 1), text, p("a", 3), pdf, p("a", 5), voice, p("a", 7), p("a", 8), folder]))).toEqual([
      ["album", 2], ["message"], ["album", 3], ["message"], ["album", 2], ["message"],
    ]);
  });

  // A song sent with photos is in their grid as a file, but a voice note is something said: it keeps its own bubble.
  it("puts audio files in with the others, but not voice notes", () => {
    const song = (at: number) => message("a", at, { attachment: file("Song.mp3", "audio/mpeg") });
    const voice = message("a", 2, { attachment: file("Voice message.webm", "audio/webm") });
    expect(kinds(groupAlbums([p("a", 0), song(1), voice, song(3), song(4)]))).toEqual([["album", 2], ["message"], ["album", 2]]);
  });

  // A bunch of files sent together is one grid too, as photos are, rather than a bubble each down the chat.
  it("groups files sent together with no photo or video among them", () => {
    const pdf = (at: number) => message("a", at, { attachment: file("a.pdf", "application/pdf") });
    expect(kinds(groupAlbums([pdf(0), pdf(1), pdf(2), p("a", 70_000)]))).toEqual([["album", 3], ["message"]]);
    expect(kinds(groupAlbums([pdf(0), pdf(1), p("a", 2)]))).toEqual([["album", 3]]);
  });

  // Albums show no captions, so a photo with words keeps its own bubble and nothing goes unseen.
  it("keeps a photo with text as its own bubble", () => {
    expect(kinds(groupAlbums([p("a", 0), p("a", 1, { text: "us" }), p("a", 2), p("a", 3)]))).toEqual([["message"], ["message"], ["album", 2]]);
  });

  // Text typed with the photos is sent right after them: it belongs under the album, as on WhatsApp.
  it("draws text sent with an album as its caption", () => {
    const hello = message("a", 3_000, { text: "Hello" });
    const items = groupAlbums([p("a", 0), p("a", 1_000), hello, message("a", 4_000, { text: "and more" })]);
    expect(kinds(items)).toEqual([["album", 2], ["message"]]);
    expect(items[0]!.kind === "album" && items[0]!.caption).toBe(hello);
    // The next item still says where it starts, after the caption.
    expect(items[1]!.index).toBe(3);
  });

  it("keeps later text, someone else's text and a reply out of the caption", () => {
    const captionOf = (next: Message) => {
      const item = groupAlbums([p("a", 0), p("a", 1_000), next])[0]!;
      return item.kind === "album" ? item.caption : undefined;
    };
    expect(captionOf(message("a", 11_001, { text: "later" }))).toBeUndefined();
    expect(captionOf(message("b", 2_000, { text: "nice" }))).toBeUndefined();
    expect(captionOf(message("a", 2_000, { text: "re", ...reply }))).toBeUndefined();
  });

  // Words typed with one picked photo go out just after it; split into a photo and then a text, they'd read as two
  // unrelated messages, and a reply's quote would sit on the photo away from the words that answer it.
  it("draws text sent with a single photo or video as its caption, quote and all", () => {
    const captionOf = (first: Message, next: Message) => {
      const items = groupAlbums([first, next]);
      return items.length === 1 && items[0]!.kind === "message" ? items[0]!.caption : undefined;
    };
    const hello = message("a", 1_000, { text: "Hello" });
    expect(captionOf(p("a", 0), hello)).toBe(hello);
    expect(captionOf(p("a", 0, reply), hello)).toBe(hello);
    expect(captionOf(v("a", 0), hello)).toBe(hello);
    // Only pictures: a file's card, or words, keep the next words apart, and so do later or someone else's words.
    expect(captionOf(message("a", 0, { attachment: file("a.pdf", "application/pdf") }), hello)).toBeUndefined();
    expect(captionOf(message("a", 0, { text: "hi" }), hello)).toBeUndefined();
    expect(captionOf(p("a", 0), message("a", 10_001, { text: "later" }))).toBeUndefined();
    expect(captionOf(p("a", 0), message("b", 1_000, { text: "nice" }))).toBeUndefined();
    expect(captionOf(p("a", 0), message("a", 1_000, { text: "re", ...reply }))).toBeUndefined();
    // The next item still says where it starts, after the caption.
    expect(groupAlbums([p("a", 0), hello, message("a", 2_000, { text: "and more" })]).map((i) => i.index)).toEqual([0, 2]);
  });

  it("lets only the first carry a reply quote", () => {
    expect(kinds(groupAlbums([p("a", 0, reply), p("a", 1)]))).toEqual([["album", 2]]);
    expect(kinds(groupAlbums([p("a", 0), p("a", 1), p("a", 2, reply), p("a", 3)]))).toEqual([["album", 2], ["album", 2]]);
  });

  it("ends an album at a new day", () => {
    const late = new Date(2026, 11, 4, 23, 59, 30).getTime() - DAY;
    const early = new Date(2026, 11, 5, 0, 0, 10).getTime() - DAY;
    expect(kinds(groupAlbums([p("a", late), p("a", early)]))).toEqual([["message"], ["message"]]);
  });

  it("groups what is drawn when an album is cut by the page edge, and says where each item starts", () => {
    const list = [p("a", 0), p("a", 1), p("a", 2)];
    const items = groupAlbums(list.slice(1));
    expect(kinds(items)).toEqual([["album", 2]]);
    expect(groupAlbums([message("a", 0, { text: "hi" }), ...list]).map((i) => i.index)).toEqual([0, 1]);
  });
});
