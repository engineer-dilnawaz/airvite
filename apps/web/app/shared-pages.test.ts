import type { Attachment, Message } from "@landrop/protocol";
import { describe, expect, it } from "vitest";
import { infoKind, merged } from "./shared-pages";

const msg = (id: string, at: number, attachment?: Partial<Attachment>): Message => ({
  id,
  chatId: "c",
  senderId: "x",
  senderName: "x",
  createdAt: at,
  ...(attachment && { attachment: { name: "f", size: 10, mimeType: "image/jpeg", status: "ready", ...attachment } }),
});

/**
 * A chat info shows the host's pages; the counts beside them are the host's. A list from two chats that showed a
 * message ahead of one not read yet would jump as pages came, and a type sorted unlike the host would make a tab's
 * count disagree with its list.
 */
describe("a chat info's pages", () => {
  it("shows two chats' lists as one, only as far back as both have been read", () => {
    const a = { items: [msg("a3", 30), msg("a1", 10)], older: true };
    const b = { items: [msg("b4", 40), msg("b2", 20), msg("b0", 0)], older: false };
    expect(merged([a, b]).map((m) => m.id)).toEqual(["b4", "a3", "b2", "a1"]);
    expect(merged([{ ...a, older: false }, b]).map((m) => m.id)).toEqual(["b4", "a3", "b2", "a1", "b0"]);
  });

  it("sorts a message as the host counts it", () => {
    expect(infoKind(msg("p", 1, {}))).toBe("photo");
    expect(infoKind(msg("v", 1, { mimeType: "VIDEO/MP4", status: "offline" }))).toBe("video");
    expect(infoKind(msg("h", 1, { size: 40 * 1024 * 1024 }))).toBe("file");
    expect(infoKind(msg("z", 1, { mimeType: "application/zip", folder: { files: 2 }, status: "uploading" }))).toBe("file");
    expect(infoKind(msg("u", 1, { status: "uploading" }))).toBeUndefined();
    expect(infoKind({ ...msg("d", 1, {}), deleted: true })).toBeUndefined();
  });
});
