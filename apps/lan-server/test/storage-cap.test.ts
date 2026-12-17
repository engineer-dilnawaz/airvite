import { describe, expect, it } from "vitest";
import { planEviction, type CountedFile } from "../src/storage-cap.js";

const MB = 1024 * 1024;
const file = (id: string, sizeMb: number, receivedAt: number, protectedFile = false): CountedFile => ({ id, size: sizeMb * MB, receivedAt, protected: protectedFile });

describe("storage limit eviction", () => {
  it("removes as many of the oldest files as one big new file needs, and no newer ones", () => {
    // A big video arriving must make room by dropping the oldest downloads first, however many that takes.
    const files = [file("new", 100, 30), file("old1", 100, 10), file("old2", 100, 20), file("mid", 100, 25)];
    expect(planEviction(files, 250 * MB, 500 * MB)).toEqual({ remove: ["old1", "old2"] });
  });

  it("removes nothing when the new file exactly fills the limit", () => {
    // Landing exactly on the limit is within it: nobody should lose a file they didn't have to.
    const files = [file("a", 300, 1), file("b", 100, 2)];
    expect(planEviction(files, 100 * MB, 500 * MB)).toEqual({ remove: [] });
  });

  it("removes only enough to fit, not one file more", () => {
    // Eviction stops the moment the new file fits, so the next-oldest file survives.
    const files = [file("a", 200, 1), file("b", 200, 2), file("c", 100, 3)];
    expect(planEviction(files, 100 * MB, 500 * MB)).toEqual({ remove: ["a"] });
  });

  it("refuses a file bigger than the whole limit without removing anything", () => {
    // Deleting everything still couldn't keep it, so nothing kept is sacrificed for it; the user is told instead.
    const files = [file("a", 100, 1)];
    expect(planEviction(files, 600 * MB, 500 * MB)).toEqual({ tooBig: true });
  });

  it("never chooses a protected file, even when it is the oldest", () => {
    // A pinned message's file, or one someone is watching right now, must not vanish under them.
    const files = [file("pinned", 300, 1, true), file("b", 100, 2), file("c", 100, 3)];
    expect(planEviction(files, 100 * MB, 500 * MB)).toEqual({ remove: ["b"] });
  });

  it("keeps protected files even when they alone leave no room, removing every other one", () => {
    // Going over the limit is better than losing what someone pinned.
    const files = [file("pinned", 450, 1, true), file("b", 100, 2)];
    expect(planEviction(files, 100 * MB, 500 * MB)).toEqual({ remove: ["b"] });
  });

  it("never evicts with no limit", () => {
    // "No limit" means the user chose to keep everything, however big.
    const files = [file("a", 5000, 1)];
    expect(planEviction(files, 9000 * MB, 0)).toEqual({ remove: [] });
  });

  it("brings what is kept down to a lowered limit when nothing new comes", () => {
    // Lowering the limit in Settings applies at once: the oldest go until the rest fit.
    const files = [file("a", 300, 1), file("b", 300, 2), file("c", 300, 3)];
    expect(planEviction(files, 0, 500 * MB)).toEqual({ remove: ["a", "b"] });
  });
});
