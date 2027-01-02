import { expect, it } from "vitest";
import { foldersIn, shownOf } from "./share-folders";
import type { ShareFile } from "./types";

const file = (name: string, folder?: string): ShareFile => ({ id: name, name, size: 10, mime: name.endsWith(".jpg") ? "image/jpeg" : "application/pdf", ...(folder && { folder }) });
const files = [file("a.jpg"), file("b.pdf"), file("c.jpg", "Trip"), file("d.jpg", "Trip/Day 1"), file("e.pdf", "Trip/Day 1"), file("f.pdf", "Trip 2")];
const names = (list: ShareFile[]) => list.map((f) => f.name);

it("shows a folder's own folders and files, and keeps folders with names that start alike apart", () => {
  const top = shownOf(files, "", "all", "");
  expect(top.folders.map((f) => [f.path, f.files.length])).toEqual([["Trip", 3], ["Trip 2", 1]]);
  expect([names(top.media), names(top.others)]).toEqual([["a.jpg"], ["b.pdf"]]);
  const trip = shownOf(files, "Trip", "all", "");
  expect(names(trip.scope)).toEqual(["c.jpg", "d.jpg", "e.pdf"]);
  expect(foldersIn(files, "Trip").map((f) => f.path)).toEqual(["Trip/Day 1"]);
  expect(names(trip.media)).toEqual(["c.jpg"]);
});

it("finds files inside folders when a kind is picked or words are typed: nothing is hidden in a folder nobody opened", () => {
  expect(names(shownOf(files, "", "media", "").media)).toEqual(["a.jpg", "c.jpg", "d.jpg"]);
  expect(names(shownOf(files, "", "all", "E.PDF").others)).toEqual(["e.pdf"]);
  // Only what's in the open folder, once one is open.
  expect(names(shownOf(files, "Trip", "files", "").others)).toEqual(["e.pdf"]);
});

it("goes back to the top when the owner takes an open folder's files out, and to all when a kind is emptied", () => {
  expect(shownOf(files.slice(0, 2), "Trip", "all", "").folder).toBe("");
  expect(shownOf([file("a.jpg")], "", "files", "").filter).toBe("all");
});
