"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { StreamInfo } from "./stream-info";
import { BackIcon, SaveIcon, formatBytes, useEscape } from "./ui";

/** Whether a file is a PDF, by its type or name. */
export const isPdf = (name: string, mimeType?: string) => mimeType === "application/pdf" || /\.pdf$/i.test(name);

type Loaded = { doc: PDFDocumentProxy; ratio: number } | { error: string };

/**
 * A PDF full screen, drawn by pdf.js so it looks the same on every phone and computer (Android has no
 * PDF viewer of its own). Pages are fetched and drawn only as they scroll into view, so a big PDF opens
 * at once and never freezes the page.
 */
export function PdfViewer({ name, title, size, src, download, live, onClose }: {
  name: string;
  /** Who sent it and when. */
  title: string;
  size: number;
  src: string;
  /** Where Save gets it; none to only look at it (Deleted for me): no Save or Copy. */
  download?: string;
  /** Set when the file is streamed from its sender rather than uploaded. */
  live?: { own: boolean; senderName: string };
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<Loaded>();
  useEscape(onClose);

  useEffect(() => {
    let loading: { destroy: () => Promise<void> } | undefined;
    let cancelled = false;
    (async () => {
      // Loaded only when a PDF is opened: most chats never need it.
      const pdfjs = await import("pdfjs-dist");
      if (!pdfjs.GlobalWorkerOptions.workerPort) {
        pdfjs.GlobalWorkerOptions.workerPort = new Worker(new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url), { type: "module" });
      }
      // Fetched a range at a time, as pages are wanted, not all up front.
      const task = pdfjs.getDocument({ url: src, disableAutoFetch: true, disableStream: true, rangeChunkSize: 256 * 1024 });
      loading = task;
      const doc = await task.promise;
      const first = (await doc.getPage(1)).getViewport({ scale: 1 });
      if (!cancelled) setLoaded({ doc, ratio: first.height / first.width });
    })().catch((err: Error) => {
      if (cancelled) return;
      setLoaded({
        error:
          err.name === "PasswordException"
            ? "This PDF has a password. Save it to open it in another app."
            : "Couldn't open this PDF. The sender may be offline, or it may be damaged. Save it to try another app.",
      });
    });
    return () => {
      cancelled = true;
      void loading?.destroy();
    };
  }, [src]);

  const pages = loaded && "doc" in loaded ? loaded.doc.numPages : 0;
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={name} className="fixed inset-0 z-50 flex flex-col bg-panel text-foreground">
      <header className="flex items-center gap-1 bg-bar px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:px-6 md:pb-3 md:pt-3">
        <button onClick={onClose} className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-hover" aria-label="Back" title="Back">
          <BackIcon />
        </button>
        <div className="min-w-0 flex-1 px-1">
          <p className="truncate text-[17px] font-medium">{name}</p>
          <p className="truncate text-[13px] text-muted">
            {title} · {formatBytes(size)}
            {pages > 0 && ` · ${pages.toLocaleString()} ${pages === 1 ? "page" : "pages"}`}
          </p>
        </div>
        {live && <StreamInfo name={name} own={live.own} senderName={live.senderName} look="bar" />}
        {download && (
          <a
            href={download}
            download={name}
            aria-label={`Save ${name}`}
            title="Save"
            className="flex size-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground"
          >
            <SaveIcon size={20} />
          </a>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-auto bg-field pb-[env(safe-area-inset-bottom)]">
        {!loaded ? (
          <p className="px-6 py-12 text-center text-[14px] text-muted">Opening “{name}”…</p>
        ) : "error" in loaded ? (
          <p className="px-6 py-12 text-center text-[14px] text-muted">{loaded.error}</p>
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-3 px-3 py-4">
            {Array.from({ length: pages }, (_, i) => (
              <Page key={i} doc={loaded.doc} number={i + 1} ratio={loaded.ratio} />
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** One page: a white sheet of the first page's shape until it scrolls near, then drawn to fit its width. */
function Page({ doc, number, ratio }: { doc: PDFDocumentProxy; number: number; ratio: number }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [shape, setShape] = useState(ratio);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = box.current!;
    let drawn = false;
    let task: { cancel: () => void } | undefined;
    const draw = async () => {
      drawn = true;
      const page = await doc.getPage(number);
      const base = page.getViewport({ scale: 1 });
      setShape(base.height / base.width);
      // Sharp on high-density screens, but never wider than 2.5× the page's own size.
      const scale = Math.min(2.5, (element.clientWidth * devicePixelRatio) / base.width);
      const viewport = page.getViewport({ scale });
      const target = canvas.current!;
      target.width = Math.floor(viewport.width);
      target.height = Math.floor(viewport.height);
      const render = page.render({ canvas: target, viewport });
      task = render;
      await render.promise;
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (drawn || !entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        draw().catch((err: Error) => err.name !== "RenderingCancelledException" && setFailed(true));
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      task?.cancel();
    };
  }, [doc, number]);

  return (
    <div ref={box} className="relative w-full overflow-hidden rounded-sm bg-white" style={{ aspectRatio: `1 / ${shape}` }} aria-label={`Page ${number}`}>
      <canvas ref={canvas} className="block h-full w-full" />
      {failed && <p className="absolute inset-0 flex items-center justify-center text-[13px] text-[#54656f]">Page {number} couldn&rsquo;t be shown.</p>}
    </div>
  );
}
