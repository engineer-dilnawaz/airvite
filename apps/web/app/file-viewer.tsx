"use client";

import { PdfViewer, isPdf } from "./pdf-viewer";
import { isTableName } from "./table";
import { TableViewer } from "./table-viewer";
import { TextViewer, isTextName } from "./text-viewer";
import { ZipViewer, isZip } from "./zip-viewer";
import { CloseIcon, SHEET_ITEM, SaveIcon, Sheet } from "./ui";

/**
 * Whether LANDrop can show a file itself: a PDF, text such as .txt, .md or code, or a zip, kept here or still on its
 * sender (read a piece at a time either way), as on the phones. A shared folder never comes here: it opens in the folder
 * browser. `_ready` is no longer needed.
 */
export const canOpenFile = (name: string, mimeType?: string, _ready?: boolean) => isPdf(name, mimeType) || isTextName(name) || isZip(name, mimeType);

/** A single file sent in a chat, shown full screen in the viewer that suits it. */
export function FileViewer({ name, mimeType, title, size, src, download, live, onClose }: {
  name: string;
  mimeType: string;
  /** Who sent it and when. */
  title: string;
  size: number;
  src: string;
  /** None to only look at it: no Save or Copy. */
  download?: string;
  /** Set when the file is streamed from its sender rather than uploaded. */
  live?: { own: boolean; senderName: string };
  onClose: () => void;
}) {
  if (isZip(name, mimeType)) return <ZipViewer name={name} title={title} size={size} src={src} download={download} onClose={onClose} />;
  if (isPdf(name, mimeType)) return <PdfViewer name={name} title={title} size={size} src={src} download={download} live={live} onClose={onClose} />;
  if (isTableName(name)) return <TableViewer name={name} size={size} src={src} download={download} live={live} onClose={onClose} />;
  // A file on its own has no folder for a README's pictures to come from.
  return <TextViewer name={name} path={name} title={title} size={size} src={src} download={download} fileUrl={() => ""} live={live} onClose={onClose} backLabel="Back to the chat" />;
}

/**
 * What a tap on a file AirVite can't show asks, as on the phone: save it, or leave it. Nothing downloads until Save is
 * pressed. The phone also offers another app to open it; a browser has no way to hand a file to one.
 */
export function CantShowSheet({ name, download, onSave, onClose }: {
  name: string;
  /** Its address, saved as it is; or `onSave` for one that must be got out first, such as a file inside a zip. */
  download?: string;
  onSave?: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet labelledBy="cant-show-title" onClose={onClose}>
      <h2 id="cant-show-title" className="px-6 pb-1 pt-1 text-[17px] font-medium [overflow-wrap:anywhere]">
        AirVite can’t show “{name}”
      </h2>
      {download ? (
        <a href={download} download={name} onClick={onClose} className={SHEET_ITEM} autoFocus>
          <SaveIcon size={20} />
          Save
        </a>
      ) : (
        <button
          onClick={() => {
            onClose();
            onSave?.();
          }}
          className={SHEET_ITEM}
          autoFocus
        >
          <SaveIcon size={20} />
          Save
        </button>
      )}
      <button onClick={onClose} className={`${SHEET_ITEM} text-muted`}>
        <CloseIcon size={20} />
        Cancel
      </button>
    </Sheet>
  );
}
