// The files inside a folder picked or dropped for a share link, each with the folder it's in ("Trip/Day 1").

/** Where a file dropped inside a folder was; one picked with a folder says so itself (webkitRelativePath). */
const dropped = new WeakMap<File, string>();

/** The folder a file came in, as a link carries it; undefined for a file picked alone. */
export function folderOf(file: File): string | undefined {
  const path = dropped.get(file) ?? file.webkitRelativePath?.split("/").slice(0, -1).join("/");
  // What a link's folder can't hold (isInnerPath) is a legal name on a Mac: a backslash, say.
  return path ? path.replace(/[\\\u0000-\u001f\u007f]/g, "_").slice(0, 1024).replace(/\/+$/, "") : undefined;
}

/** What the computer keeps in folders for itself, and anything hidden (.git, .env): never shared just for being inside. */
const hidden = (name: string) => name.startsWith(".") || name === "Thumbs.db" || name === "desktop.ini";

/** A folder picked whole, without what's hidden in it. */
export const shownInFolder = (files: File[]): File[] => files.filter((f) => !f.webkitRelativePath?.split("/").some(hidden));

/**
 * Dropped files and folders as files: a folder is read all the way down, up to `most` files in all (a code folder can
 * hold a hundred thousand), so more than `most` back means there were more.
 */
export async function filesIn(entries: FileSystemEntry[], most: number): Promise<File[]> {
  const files: File[] = [];
  const read = async (entry: FileSystemEntry, folder: string): Promise<void> => {
    if (files.length > most || (folder && hidden(entry.name))) return;
    if (entry.isFile) {
      const file = await new Promise<File | undefined>((done) => (entry as FileSystemFileEntry).file(done, () => done(undefined)));
      if (!file) return;
      if (folder) dropped.set(file, folder);
      files.push(file);
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const inside: FileSystemEntry[] = [];
    // A hundred at a time, until there are none left.
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((done) => reader.readEntries(done, () => done([])));
      if (!some.length) break;
      inside.push(...some);
    }
    inside.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const e of inside) await read(e, folder ? `${folder}/${entry.name}` : entry.name);
  };
  for (const entry of entries) await read(entry, "");
  return files;
}
