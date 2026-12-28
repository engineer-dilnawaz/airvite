"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { StreamInfo } from "./stream-info";
import { MAX_TABLE_BYTES, MAX_TABLE_ROWS, TABLE_REST, separatorOf, type TableLayout } from "./table";
import { BackIcon, FILLED_BUTTON, SaveIcon, Spinner, useEscape } from "./ui";

const ROW = 40;

/**
 * A CSV or TSV file as a table, full screen, as on the Android app: its heading row stays on top while the rows scroll
 * under it, each numbered, every other one shaded. Read and laid out in a worker; only the rows on screen are drawn.
 */
export function TableViewer({ name, size, src, download, live, onClose, backLabel = "Back to the chat" }: {
  name: string;
  size: number;
  src: string;
  /** Where Save gets it; none to only look at it. */
  download?: string;
  /** Set when the file is streamed from its sender rather than uploaded. */
  live?: { own: boolean; senderName: string };
  onClose: () => void;
  backLabel?: string;
}) {
  const [loaded, setLoaded] = useState<TableLayout | "failed">();
  useEscape(onClose);

  useEffect(() => {
    const controller = new AbortController();
    let worker: Worker | undefined;
    const sep = separatorOf(name);
    fetch(src, { headers: { range: `bytes=0-${MAX_TABLE_BYTES - 1}` }, signal: controller.signal })
      .then(async (res) => {
        // An empty file has no bytes to ask for.
        const whole = res.status === 416 ? new ArrayBuffer(0) : res.ok ? await res.arrayBuffer() : undefined;
        if (!whole) throw new Error();
        // A server that ignores the range sends it all; only the start is read.
        const bytes = whole.byteLength > MAX_TABLE_BYTES ? whole.slice(0, MAX_TABLE_BYTES) : whole;
        worker = new Worker(new URL("./table.worker.ts", import.meta.url), { type: "module" });
        worker.onmessage = ({ data }: MessageEvent<{ table?: TableLayout }>) => {
          setLoaded(data.table ?? "failed");
          worker?.terminate();
        };
        worker.onerror = () => setLoaded("failed");
        worker.postMessage({ bytes, sep, cut: Math.max(size, whole.byteLength) > bytes.byteLength }, [bytes]);
      })
      .catch(() => !controller.signal.aborted && setLoaded("failed"));
    return () => {
      controller.abort();
      worker?.terminate();
    };
  }, [src, size, name]);

  const t = loaded === "failed" ? undefined : loaded;
  const subtitle = t
    ? `${t.rows.length.toLocaleString()} ${t.rows.length === 1 ? "row" : "rows"} · ${t.columns} ${t.columns === 1 ? "column" : "columns"}${t.more ? ` · first ${MAX_TABLE_ROWS.toLocaleString()}` : ""}`
    : loaded === "failed"
      ? "Couldn't open it"
      : "Opening…";

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={name} className="fixed inset-0 z-50 flex flex-col bg-panel text-foreground">
      <header className="flex items-center gap-1 bg-bar px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:px-6 md:pb-3 md:pt-3">
        <button onClick={onClose} className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-hover" aria-label={backLabel} title="Back">
          <BackIcon />
        </button>
        <div className="min-w-0 flex-1 px-1">
          <p className="truncate text-[17px] font-medium">{name}</p>
          <p className="truncate text-[13px] text-muted">{subtitle}</p>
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
      {t ? (
        <Rows t={t} />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-4">
          {loaded === "failed" ? (
            <>
              <p className="text-[15px] text-muted">This file couldn&rsquo;t be read here</p>
              {download && (
                <a href={download} download={name} className={FILLED_BUTTON}>
                  Save to Downloads
                </a>
              )}
            </>
          ) : (
            <Spinner size={28} className="text-accent" />
          )}
        </div>
      )}
    </div>,
    document.body,
  );
}

function Rows({ t }: { t: TableLayout }) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  // React Compiler isn't on in this app; were it, it would leave this component as it is rather than memoize it wrongly.
  // eslint-disable-next-line react-hooks/incompatible-library
  const list = useVirtualizer({
    count: t.rows.length,
    getScrollElement: () => scrollerRef.current,
    estimateSize: () => ROW,
    overscan: 12,
    // The heading row sits above the rows.
    scrollMargin: ROW,
  });
  // Narrower than the window, the columns widen in step to fill it, so it never sits in a corner.
  const total = t.widths.reduce((a, w) => a + w, 0) + t.numberWidth + 12;
  return (
    <div ref={scrollerRef} className="min-h-0 flex-1 select-text overflow-auto">
      <div style={{ width: total, minWidth: "100%" }} className="pb-[calc(24px+env(safe-area-inset-bottom))]">
        {/* The heading row stays on top while the rows scroll under it. */}
        <Row t={t} cells={t.head} className="sticky top-0 z-10 bg-field" head />
        <div className="relative" style={{ height: list.getTotalSize() }}>
          {list.getVirtualItems().map((v) => (
            <Row
              key={v.index}
              t={t}
              cells={t.rows[v.index]!}
              number={v.index + 1}
              className={`absolute left-0 top-0 w-full ${v.index % 2 === 1 ? "bg-field/45" : ""}`}
              style={{ transform: `translateY(${v.start - ROW}px)` }}
            />
          ))}
        </div>
        {t.cut && <p className="px-3 py-3 text-[13.5px] text-muted">{TABLE_REST}</p>}
      </div>
    </div>
  );
}

function Row({ t, cells, number, head, className, style }: { t: TableLayout; cells: string[]; number?: number; head?: boolean; className: string; style?: CSSProperties }) {
  return (
    <div className={`flex h-10 items-center ${className}`} style={style}>
      <span className="shrink-0 truncate pl-3 pr-2 font-mono text-[12px] text-muted" style={{ width: t.numberWidth }}>
        {number}
      </span>
      {t.widths.map((w, c) => (
        <span
          key={c}
          className={`min-w-0 truncate px-2.5 text-[13.5px] ${head ? "font-semibold" : ""} ${t.numeric[c] ? "text-right" : ""}`}
          style={{ flex: `${w} 0 ${w}px` }}
        >
          {cells[c] ?? ""}
        </span>
      ))}
      <span className="w-3 shrink-0" />
    </div>
  );
}
