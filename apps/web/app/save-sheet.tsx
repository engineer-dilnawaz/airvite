"use client";

import { useEffect, useId, useRef, useState } from "react";
import { MAX_ZIP_ITEMS, previewKind, type Message } from "@landrop/protocol";
import {
  SaveError,
  folderNameFor,
  loadChoice,
  pickSavable,
  saveChoice,
  saveToDirectory,
  zipTooBig,
  type SaveChoice,
  type SaveFile,
} from "./save-media";
import { FILLED_BUTTON, Sheet, TEXT_BUTTON, formatBytes } from "./ui";

/** Only Chromium on a secure page (in practice, the host's own window) lets a page choose where files go. */
const canPick = () => typeof window !== "undefined" && "showDirectoryPicker" in window;
export const onIPhone = () => typeof navigator !== "undefined" && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

/**
 * Saving several files at once: as separate files or in one folder, zipped or not, where the user chooses
 * when the browser allows it. Every file is the original the sender shared; nothing is resized or re-encoded.
 */
export function SaveSheet({
  messages,
  nameOf,
  downloadUrl,
  zipUrl,
  onDone,
  onClose,
}: {
  messages: Message[];
  nameOf: (id: string | undefined, fallback: string) => string;
  downloadUrl: (id: string) => string;
  zipUrl: (ids: string[], name?: string) => string;
  /** Saved: what to tell the user. */
  onDone: (notice: string) => void;
  onClose: () => void;
}) {
  const picker = canPick();
  const [choice, setChoice] = useState<SaveChoice>(() => loadChoice(picker));
  const [dir, setDir] = useState<FileSystemDirectoryHandle>();
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [error, setError] = useState<string>();
  const cancel = useRef<AbortController>(undefined);
  const titleId = useId();

  useEffect(() => {
    if (picker) void loadDir().then(setDir);
  }, [picker]);

  const { savable, unavailable, folders } = pickSavable(messages);
  const total = savable.reduce((sum, m) => sum + m.attachment!.size, 0);
  const media = savable.every((m) => ["image", "video"].includes(previewKind(m.attachment!) ?? ""));
  const folder = folderNameFor(savable.length ? savable : messages, nameOf);
  // A browser download can't make a folder: here "one folder" comes as a zip holding it.
  const zip = choice.zip || (!picker && choice.layout === "folder");
  const tooBig = zip && zipTooBig(savable.length);
  const change = (next: Partial<SaveChoice>) => {
    const c = { ...choice, ...next };
    setChoice(c);
    saveChoice(c);
  };

  async function save() {
    setError(undefined);
    const name = choice.layout === "folder" ? folder : undefined;
    const ids = savable.map((m) => m.id);
    // No choosing where: the browser's own downloads, which show their own progress.
    const downloads = () => {
      if (zip) download(zipUrl(ids, name), `${name ?? "LANDrop"}.zip`);
      else savable.forEach((m, i) => setTimeout(() => download(downloadUrl(m.id), m.attachment!.name), i * 500));
      onDone(zip ? `Saving one zip to ${onIPhone() ? "Files" : "Downloads"}` : `Saving ${savable.length} files to ${onIPhone() ? "Files" : "Downloads"}`);
    };
    if (!picker) return downloads();
    let target = dir;
    try {
      if (!target || !(await allowed(target))) target = await chooseDir(target);
    } catch (e) {
      // Closed without picking: nothing to do. Anything else (a browser that has the picker but refuses it): the
      // usual downloads, rather than a Save that silently does nothing.
      if (e instanceof DOMException && e.name === "AbortError") return;
      return downloads();
    }
    setDir(target);
    const files: SaveFile[] = zip
      ? [{ name: `${name ?? "LANDrop"}.zip`, url: zipUrl(ids, name), size: total }]
      : savable.map((m) => ({ name: m.attachment!.name, url: downloadUrl(m.id), size: m.attachment!.size }));
    cancel.current = new AbortController();
    setProgress({ done: 0, total });
    let done = 0;
    try {
      await saveToDirectory(target, files, zip ? undefined : name, cancel.current.signal, (bytes) => {
        done += bytes;
        setProgress({ done, total });
      });
      onDone(`Saved ${zip ? "one zip" : `${savable.length} ${savable.length === 1 ? "file" : "files"}`} to ${target.name}${name && !zip ? ` / ${name}` : ""}`);
    } catch (e) {
      setProgress(undefined);
      if (cancel.current.signal.aborted) return onClose();
      setError(e instanceof SaveError ? `Couldn't save ${e.file}. The files before it are saved.` : "Couldn't save. Try again.");
    }
  }

  const saving = !!progress;
  return (
    <Sheet labelledBy={titleId} onClose={() => (saving ? cancel.current?.abort() : onClose())}>
      <div className="flex flex-col gap-4 px-6 pb-2 pt-3">
        <h2 id={titleId} className="text-[17px] font-medium">
          Save {savable.length} {media ? (savable.length === 1 ? "photo or video" : "photos and videos") : savable.length === 1 ? "file" : "files"} · {formatBytes(total)}
        </h2>
        {unavailable > 0 && (
          <p className="-mt-2 text-[13px] text-muted">
            {unavailable} {unavailable === 1 ? "isn't" : "aren't"} available yet, so {unavailable === 1 ? "it's" : "they're"} left out.
          </p>
        )}
        <fieldset disabled={saving} className="flex flex-col gap-1">
          <legend className="sr-only">How to save them</legend>
          <Radio checked={choice.layout === "files"} onChange={() => change({ layout: "files" })} label="As separate files" />
          <Radio checked={choice.layout === "folder"} onChange={() => change({ layout: "folder" })} label="In one folder" hint={`"${folder}"`} />
          <label className="flex cursor-pointer items-center gap-3 py-2 text-[15px]">
            <input type="checkbox" checked={zip} disabled={!picker && choice.layout === "folder"} onChange={(e) => change({ zip: e.target.checked })} className="size-5 accent-(--color-accent)" />
            As a zip
            {!picker && choice.layout === "folder" && <span className="text-[13px] text-muted">needed for a folder here</span>}
          </label>
        </fieldset>
        {picker ? (
          <div className="flex items-center gap-3 text-[14px]">
            <span className="min-w-0 flex-1 truncate">
              <span className="text-muted">Location: </span>
              {dir ? dir.name : "Choose when saving"}
            </span>
            <button disabled={saving} onClick={() => void chooseDir(dir).then(setDir, () => {})} className={TEXT_BUTTON}>
              Change…
            </button>
          </div>
        ) : (
          <p className="text-[13px] text-muted">Saved to {onIPhone() ? "Files" : "Downloads"}.</p>
        )}
        {folders > 0 && (
          <p className="-mt-2 text-[13px] text-muted">
            {folders === 1 ? "A shared folder is" : `${folders} shared folders are`} left out: save {folders === 1 ? "it" : "them"} from {folders === 1 ? "its" : "their"} own message.
          </p>
        )}
        {tooBig && <p className="text-[13px] text-danger">Pick {MAX_ZIP_ITEMS} or fewer to zip them.</p>}
        {error && <p className="text-[13px] text-danger">{error}</p>}
        {progress && (
          <div role="progressbar" aria-label="Saving" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor((progress.done / Math.max(1, progress.total)) * 100)} className="h-1.5 overflow-hidden rounded-full bg-field">
            <span className="block h-full bg-accent transition-[width] duration-200" style={{ width: `${Math.min(100, (progress.done / Math.max(1, progress.total)) * 100)}%` }} />
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button onClick={() => (saving ? cancel.current?.abort() : onClose())} className={TEXT_BUTTON}>
            Cancel
          </button>
          <button onClick={() => void save()} disabled={saving || !savable.length || tooBig} className={FILLED_BUTTON} autoFocus>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </Sheet>
  );
}

function Radio({ checked, onChange, label, hint }: { checked: boolean; onChange: () => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-3 py-2 text-[15px]">
      <input type="radio" name="save-layout" checked={checked} onChange={onChange} className="size-5 accent-(--color-accent)" />
      <span className="min-w-0 truncate">
        {label}
        {hint && <span className="ml-2 text-[13px] text-muted">{hint}</span>}
      </span>
    </label>
  );
}

/** A plain browser download of one link. */
function download(url: string, name: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}

// ---------- The chosen folder, kept between visits ----------

type PermissionHandle = FileSystemDirectoryHandle & {
  queryPermission(o: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission(o: { mode: "readwrite" }): Promise<PermissionState>;
};
type Picker = (o: { mode: "readwrite"; startIn?: FileSystemDirectoryHandle | "downloads" }) => Promise<FileSystemDirectoryHandle>;

/** Asks for the folder to save into, starting where the last one was; remembered for next time. */
async function chooseDir(current?: FileSystemDirectoryHandle): Promise<FileSystemDirectoryHandle> {
  // Called on window, not taken off it: the browser refuses a detached call ("Illegal invocation"), and Save did nothing.
  const dir = await (window as unknown as { showDirectoryPicker: Picker }).showDirectoryPicker({ mode: "readwrite", startIn: current ?? "downloads" });
  void keepDir(dir);
  return dir;
}

/** Whether the remembered folder can still be written to, asking again if the browser forgot. */
async function allowed(dir: FileSystemDirectoryHandle): Promise<boolean> {
  const handle = dir as PermissionHandle;
  if ((await handle.queryPermission({ mode: "readwrite" })) === "granted") return true;
  return (await handle.requestPermission({ mode: "readwrite" }).catch(() => "denied")) === "granted";
}

const DB = "landrop";
const STORE = "handles";
const KEY = "saveDir";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function keepDir(dir: FileSystemDirectoryHandle) {
  const db = await openDb();
  db.transaction(STORE, "readwrite").objectStore(STORE).put(dir, KEY);
}

async function loadDir(): Promise<FileSystemDirectoryHandle | undefined> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const request = db.transaction(STORE).objectStore(STORE).get(KEY);
      request.onsuccess = () => resolve(request.result as FileSystemDirectoryHandle | undefined);
      request.onerror = () => resolve(undefined);
    });
  } catch {
    return undefined;
  }
}
