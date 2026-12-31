import { describe, expect, it } from "vitest";
import { noteFile } from "./note-file";

const none = new Set<string>();

describe("noteFile type", () => {
  // Pasted JSON should open as JSON on the other side (highlighted, valid), and stay byte-for-byte what was typed.
  it("keeps valid JSON as .json, as typed", () => {
    const text = '  {"a": [1, 2]}\n';
    expect(noteFile(text, "", "Mac", none)).toEqual({ fileName: "Mac.json", content: text, mime: "application/json" });
    expect(noteFile("[1,2]", "", "Mac", none).fileName).toBe("Mac.json");
  });

  // A bare number or string is valid JSON but not a document anyone means to share as JSON.
  it("doesn't call a bare JSON value or broken JSON .json", () => {
    expect(noteFile("42", "", "Mac", none).fileName).toBe("Mac.txt");
    expect(noteFile("{not json", "", "Mac", none).fileName).not.toBe("Mac.json");
  });

  // Markdown is rendered by viewers, so any one Markdown sign is enough, and the text is left untouched.
  it.each([
    ["heading", "## Plan\nthings"],
    ["list", "shopping\n - milk"],
    ["numbered list", "1. first"],
    ["fence", "```\nx\n```"],
    ["blockquote", "> said"],
    ["link", "see [the site](https://x.y) now"],
    ["table", "| a | b |"],
  ])("finds Markdown by its %s", (_, text) => {
    expect(noteFile(text, "", "Mac", none)).toEqual({ fileName: "Mac.md", content: text, mime: "text/markdown" });
  });

  // Code shared as plain text loses its layout in viewers; fenced in Markdown it keeps it, monospaced.
  it("fences code in a .md", () => {
    const text = "const a = 1;\nconsole.log(a)";
    expect(noteFile(text, "", "Mac", none)).toEqual({ fileName: "Mac.md", content: "```\n" + text + "\n```\n", mime: "text/markdown" });
  });

  // One line ending in a bracket is ordinary prose; code needs two lines and a real share of code-like ones.
  it("leaves prose as .txt; code needs 30% of its lines to look like code", () => {
    expect(noteFile("call me (later)", "", "Mac", none)).toEqual({ fileName: "Mac.txt", content: "call me (later)", mime: "text/plain" });
    expect(noteFile("one\ntwo\nthree\nfour (ok)", "", "Mac", none).fileName).toBe("Mac.txt");
    expect(noteFile("one\ntwo\nthree (ok)", "", "Mac", none).content).toBe("```\none\ntwo\nthree (ok)\n```\n");
  });
});

describe("noteFile name", () => {
  // The note's name is what the viewer sees and saves; without one, the device it came from says whose it is.
  it("uses the given name, else the device's, else Note", () => {
    expect(noteFile("hi", "  Wi-Fi password ", "Mac", none).fileName).toBe("Wi-Fi password.txt");
    expect(noteFile("hi", "  ", "Dil's Mac", none).fileName).toBe("Dil's Mac.txt");
    expect(noteFile("hi", "", "", none).fileName).toBe("Note.txt");
  });

  // A name saved on Windows, macOS or Android must be a legal file name, or the viewer's save fails.
  it("takes out characters files can't have, collapses spaces and caps the length", () => {
    expect(noteFile("hi", 'a/b\\c:d*e?f"g<h>i|j\u0001k\tl   m', "Mac", none).fileName).toBe("abcdefghijkl m.txt");
    expect(noteFile("hi", "x".repeat(80), "Mac", none).fileName).toBe("x".repeat(60) + ".txt");
    expect(noteFile("hi", "???", "Mac", none).fileName).toBe("Note.txt");
  });

  // Two files of one name in a link can't both be saved to one folder; case-insensitive, as macOS and Windows are.
  it("numbers a name already in the link", () => {
    expect(noteFile("hi", "Mac", "", new Set(["mac.TXT"])).fileName).toBe("Mac 2.txt");
    expect(noteFile("hi", "Mac", "", new Set(["Mac.txt", "Mac 2.txt"])).fileName).toBe("Mac 3.txt");
    expect(noteFile("hi", "Mac", "", new Set(["Mac.md"])).fileName).toBe("Mac.txt");
  });
});
