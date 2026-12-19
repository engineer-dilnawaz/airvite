"use client";

import { PdfViewer, isPdf } from "./pdf-viewer";
import { TextViewer, isTextName } from "./text-viewer";
import { ZipViewer, isZip } from "./zip-viewer";

/**
 * Whether LANDrop can show a file itself: a PDF, or text such as .txt, .md or code; and a zip once it's kept on the
 * laptop (`ready`), not a shared folder, which opens in the folder browser.
 */
export const canOpenFile = (name: string, mimeType?: string, ready?: boolean) => isPdf(name, mimeType) || isTextName(name) || (!!ready && isZip(name, mimeType));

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
  if (isZip(name, mimeType) && !live) return <ZipViewer name={name} title={title} size={size} src={src} download={download} onClose={onClose} />;
  if (isPdf(name, mimeType)) return <PdfViewer name={name} title={title} size={size} src={src} download={download} live={live} onClose={onClose} />;
  // A file on its own has no folder for a README's pictures to come from.
  return <TextViewer name={name} path={name} title={title} size={size} src={src} download={download} fileUrl={() => ""} live={live} onClose={onClose} backLabel="Back to the chat" />;
}
