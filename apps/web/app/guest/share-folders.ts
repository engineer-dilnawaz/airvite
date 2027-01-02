// A share link's files as folders: each file says which folder it came in ("Trip/Day 1"), and the folders are only that.
import { previewKind } from "@landrop/protocol";
import type { ShareFile } from "./types";

export type ShareFilter = "all" | "media" | "files";

export interface ShareFolder {
  /** Where it is from the top: "Trip/Day 1". */
  path: string;
  name: string;
  /** Everything in it, the folders inside it too. */
  files: ShareFile[];
}

export function isPicture(f: ShareFile): boolean {
  const kind = previewKind({ mimeType: f.mime, size: f.size });
  return kind === "image" || kind === "video";
}
export const isVideo = (f: ShareFile) => previewKind({ mimeType: f.mime, size: f.size }) === "video";

/** Whether `f` is in the folder at `path`, or in one inside it; "" is the top, with everything in it. */
const isIn = (f: ShareFile, path: string) => !path || f.folder === path || !!f.folder?.startsWith(`${path}/`);

/** The folders right inside `path`, in the order their files came. */
export function foldersIn(files: ShareFile[], path: string): ShareFolder[] {
  const found = new Map<string, ShareFolder>();
  const from = path ? path.length + 1 : 0;
  for (const f of files) {
    if (!f.folder || f.folder === path || !isIn(f, path)) continue;
    const name = f.folder.slice(from).split("/")[0]!;
    const folder = found.get(name);
    if (folder) folder.files.push(f);
    else found.set(name, { path: path ? `${path}/${name}` : name, name, files: [f] });
  }
  return [...found.values()];
}

export interface Shown {
  /** The open folder, "" for the top: also where one that's gone (the owner took its files out) leads back to. */
  folder: string;
  /** Everything in the open folder, for its size, its counts and Save. */
  scope: ShareFile[];
  counts: Record<ShareFilter, number>;
  filter: ShareFilter;
  folders: ShareFolder[];
  media: ShareFile[];
  others: ShareFile[];
}

/**
 * What the page shows: the open folder's own folders and files; or, with a kind picked or words typed, every file of it
 * that fits, out of the folders inside it too. A kind the owner just emptied falls back to all.
 */
export function shownOf(files: ShareFile[], at: string, pick: ShareFilter, words: string): Shown {
  const folder = at && files.some((f) => isIn(f, at)) ? at : "";
  const scope = folder ? files.filter((f) => isIn(f, folder)) : files;
  const media = scope.filter(isPicture);
  const counts = { all: scope.length, media: media.length, files: scope.length - media.length };
  const filter = counts[pick] ? pick : "all";
  const find = words.trim().toLowerCase();
  const flat = filter !== "all" || !!find;
  const fits = (f: ShareFile) => (flat ? !find || f.name.toLowerCase().includes(find) : (f.folder ?? "") === folder);
  return {
    folder,
    scope,
    counts,
    filter,
    folders: flat ? [] : foldersIn(scope, folder),
    media: filter === "files" ? [] : media.filter(fits),
    others: filter === "media" ? [] : scope.filter((f) => !isPicture(f) && fits(f)),
  };
}
