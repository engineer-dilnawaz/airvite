import { beforeEach, describe, expect, it } from "vitest";
import { MAX_ZIP_ITEMS, type Message } from "@landrop/protocol";
import { folderNameFor, loadChoice, pickSavable, saveChoice, zipTooBig } from "./save-media";

const day1 = new Date(2026, 11, 4, 10).getTime();
const day2 = new Date(2026, 11, 5, 9).getTime();
let n = 0;
const message = (sender: string, at: number, extra: Partial<Message> = {}): Message => ({ id: `m${n++}`, chatId: "c", senderId: sender, senderName: sender, createdAt: at, ...extra });
const withFile = (status: "ready" | "uploading" | "live" | "offline" | "failed") =>
  message("sam", day1, { attachment: { name: "a.jpg", size: 10, mimeType: "image/jpeg", status } });
const names: Record<string, string> = { sam: "Sam", ali: "Ali" };
const nameOf = (id: string | undefined, fallback: string) => (id && names[id]) || fallback;

describe("saving several files", () => {
  it("names the folder after the sender and day when they all share them, else LANDrop and the newest day", () => {
    expect(folderNameFor([message("sam", day1), message("sam", day1 + 60_000)], nameOf)).toBe("Sam · 4 Dec 2026");
    expect(folderNameFor([message("sam", day1), message("ali", day2)], nameOf)).toBe("LANDrop · 5 Dec 2026");
    expect(folderNameFor([message("sam", day2), message("sam", day1)], nameOf)).toBe("LANDrop · 5 Dec 2026");
  });

  // Items that can't be saved now are left out and counted, so the popup can say so instead of failing part-way.
  it("leaves out what isn't available yet and counts it; messages without files aren't counted", () => {
    const ready = withFile("ready");
    const live = withFile("live");
    expect(pickSavable([ready, withFile("uploading"), withFile("offline"), withFile("failed"), live, message("sam", day1, { text: "hi" })])).toEqual({
      savable: [ready, live],
      unavailable: 3,
      folders: 0,
    });
  });

  // A folder is saved from its own bubble; saved here it would come out as one unusable file.
  it("leaves out shared folders and counts them apart", () => {
    const ready = withFile("ready");
    const folder = message("sam", day1, { attachment: { name: "Trip.zip", size: 10, mimeType: "application/zip", status: "ready", folder: { files: 3 } } });
    expect(pickSavable([ready, folder])).toEqual({ savable: [ready], unavailable: 0, folders: 1 });
  });

  // A device named "Sam/Work" mustn't make the folder name a path the disk refuses.
  it("keeps a sender's name from turning the folder name into a path", () => {
    expect(folderNameFor([message("sam", day1)], () => "Sam/Work: \\home")).toBe("Sam_Work_ _home · 4 Dec 2026");
  });

    it("refuses a zip bigger than the server takes", () => {
    expect(zipTooBig(MAX_ZIP_ITEMS)).toBe(false);
    expect(zipTooBig(MAX_ZIP_ITEMS + 1)).toBe(true);
  });

  describe("remembered choice", () => {
    beforeEach(() => {
      const store = new Map<string, string>();
      globalThis.localStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      } as Storage;
    });

    // In a browser each loose file is its own download, so one folder (one zip) is where it starts there.
    it("starts as separate files in the app, one folder in a browser", () => {
      expect(loadChoice(false)).toEqual({ layout: "folder" });
      expect(loadChoice(true)).toEqual({ layout: "files" });
    });

    it("keeps what was picked last time on this device", () => {
      saveChoice({ layout: "files" });
      expect(loadChoice(false)).toEqual({ layout: "files" });
    });

    // A choice kept before the zip box went away still opens with its layout.
    it("reads a choice kept with the old zip box", () => {
      localStorage.setItem("landrop.save", JSON.stringify({ layout: "folder", zip: false }));
      expect(loadChoice(true)).toEqual({ layout: "folder" });
    });

    it("starts over when what was kept is unreadable", () => {
      localStorage.setItem("landrop.save", "{nope");
      expect(loadChoice(true)).toEqual({ layout: "files" });
    });
  });
});
