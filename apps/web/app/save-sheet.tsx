"use client";

import { useId, useState } from "react";
import { MAX_ZIP_ITEMS, previewKind, type Message } from "@landrop/protocol";
import { folderNameFor, loadChoice, pickSavable, saveChoice, zipTooBig, type SaveChoice } from "./save-media";
import { FILLED_BUTTON, Sheet, TEXT_BUTTON, formatBytes } from "./ui";

/** The LANDrop app on the host computer, which saves downloads into Downloads itself, into a folder when asked. */
const inApp = () => typeof window !== "undefined" && !!window.landrop;
export const onIPhone = () => typeof navigator !== "undefined" && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

/**
 * Saving several files at once: as separate files or in one folder (named as you like), zipped or not, into
 * Downloads. Every file is the original the sender shared; nothing is resized or re-encoded. In the LANDrop app a
 * folder is a real one in Downloads; a browser can't make one, so there the folder comes as a zip holding it.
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
  const app = inApp();
  const [choice, setChoice] = useState<SaveChoice>(() => loadChoice(app));
  const titleId = useId();

  const { savable, unavailable, folders } = pickSavable(messages);
  const total = savable.reduce((sum, m) => sum + m.attachment!.size, 0);
  const media = savable.every((m) => ["image", "video"].includes(previewKind(m.attachment!) ?? ""));
  const suggested = folderNameFor(savable.length ? savable : messages, nameOf);
  const [folderName, setFolderName] = useState(suggested);
  // What can't be in a file name on any computer goes; empty means the suggestion.
  const folder = folderName.replace(/[\\/:*?"<>|]/g, "_").replace(/[\u0000-\u001f\u007f]/g, "").trim() || suggested;
  // A browser download can't make a folder: there "one folder" comes as a zip holding it.
  const zip = choice.zip || (!app && choice.layout === "folder");
  const tooBig = zip && zipTooBig(savable.length);
  const change = (next: Partial<SaveChoice>) => {
    const c = { ...choice, ...next };
    setChoice(c);
    saveChoice(c);
  };

  function save() {
    const name = choice.layout === "folder" ? folder : undefined;
    const ids = savable.map((m) => m.id);
    const where = onIPhone() ? "Files" : name && app && !zip ? `Downloads / ${name}` : "Downloads";
    if (zip) download(zipUrl(ids, name), `${name ?? "LANDrop"}.zip`);
    else
      savable.forEach((m, i) =>
        // The app puts each in the folder named here (see will-download in the desktop app); a browser in Downloads.
        setTimeout(() => download(name && app ? `${downloadUrl(m.id)}&saveIn=${encodeURIComponent(name)}` : downloadUrl(m.id), m.attachment!.name), i * 300),
      );
    onDone(zip ? `Saving one zip to ${where}` : `Saving ${savable.length} ${savable.length === 1 ? "file" : "files"} to ${where}`);
  }

  return (
    <Sheet labelledBy={titleId} onClose={onClose}>
      <div className="flex flex-col gap-4 px-6 pb-2 pt-3">
        <h2 id={titleId} className="text-[17px] font-medium">
          Save {savable.length} {media ? (savable.length === 1 ? "photo or video" : "photos and videos") : savable.length === 1 ? "file" : "files"} · {formatBytes(total)}
        </h2>
        {unavailable > 0 && (
          <p className="-mt-2 text-[13px] text-muted">
            {unavailable} {unavailable === 1 ? "isn't" : "aren't"} available yet, so {unavailable === 1 ? "it's" : "they're"} left out.
          </p>
        )}
        <fieldset className="flex flex-col gap-1">
          <legend className="sr-only">How to save them</legend>
          <Radio checked={choice.layout === "files"} onChange={() => change({ layout: "files" })} label="As separate files" />
          <Radio checked={choice.layout === "folder"} onChange={() => change({ layout: "folder" })} label="In one folder" />
          {choice.layout === "folder" && (
            <input
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && savable.length && !tooBig && save()}
              aria-label="Folder name"
              placeholder={suggested}
              maxLength={120}
              className="ml-8 rounded-xl bg-field px-3 py-2.5 text-[15px] outline-none focus:ring-2 focus:ring-(--color-accent)"
            />
          )}
          <label className="flex cursor-pointer items-center gap-3 py-2 text-[15px]">
            <input type="checkbox" checked={zip} disabled={!app && choice.layout === "folder"} onChange={(e) => change({ zip: e.target.checked })} className="size-5 accent-(--color-accent)" />
            As a zip
            {!app && choice.layout === "folder" && <span className="text-[13px] text-muted">needed for a folder here</span>}
          </label>
        </fieldset>
        <p className="text-[13px] text-muted">Saved to {onIPhone() ? "Files" : "Downloads"}.</p>
        {folders > 0 && (
          <p className="-mt-2 text-[13px] text-muted">
            {folders === 1 ? "A shared folder is" : `${folders} shared folders are`} left out: save {folders === 1 ? "it" : "them"} from {folders === 1 ? "its" : "their"} own message.
          </p>
        )}
        {tooBig && <p className="text-[13px] text-danger">Pick {MAX_ZIP_ITEMS} or fewer to zip them.</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className={TEXT_BUTTON}>
            Cancel
          </button>
          <button onClick={save} disabled={!savable.length || tooBig} className={FILLED_BUTTON} autoFocus>
            Save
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
