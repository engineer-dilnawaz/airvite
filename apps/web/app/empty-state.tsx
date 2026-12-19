import type { ReactNode } from "react";

export type EmptyKind =
  | "search"
  | "unread"
  | "groups"
  | "private"
  | "clipboard"
  | "paused"
  | "shared"
  | "media"
  | "files"
  | "links"
  | "devices"
  | "folder";

/** Text lines that write themselves in, one after another (see `.empty-line`). */
function Lines({ rows }: { rows: [x: number, y: number, length: number][] }) {
  return rows.map(([x, y, length], i) => (
    <path
      key={y}
      d={`M${x} ${y}h${length}`}
      pathLength={1}
      className="empty-line"
      style={{ animationDelay: `${i * 0.35}s` }}
      stroke="var(--panel)"
      strokeWidth="5"
      strokeLinecap="round"
    />
  ));
}

/** Arcs that pulse one after the other: something being sent or shared. */
function Waves({ d }: { d: string[] }) {
  return d.map((path, i) => (
    <path key={path} d={path} className="empty-wave" style={{ animationDelay: `${i * 0.3}s` }} fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
  ));
}

/**
 * A flat illustration for a list with nothing in it: a soft disc, the subject in the accent colour, gently
 * floating, with one small movement that says what the list is for. All of it stops under reduced motion.
 */
function Art({ kind }: { kind: EmptyKind }) {
  return (
    <svg viewBox="0 0 96 96" className="size-24 text-accent" aria-hidden>
      <circle cx="48" cy="48" r="44" fill="currentColor" opacity=".1" />
      <g className="empty-float">
        {kind === "search" && (
          // The glass circles, looking.
          <g className="empty-search">
            <circle cx="43" cy="43" r="17" fill="none" stroke="currentColor" strokeWidth="6" />
            <path d="m56 56 15 15" stroke="currentColor" strokeWidth="7" strokeLinecap="round" />
            <path d="M36 43h14" stroke="currentColor" strokeWidth="4" strokeLinecap="round" opacity=".45" />
          </g>
        )}
        {kind === "unread" && (
          <>
            <path d="M26 28h44a8 8 0 0 1 8 8v22a8 8 0 0 1-8 8H50L36 78V66h-10a8 8 0 0 1-8-8V36a8 8 0 0 1 8-8Z" fill="currentColor" />
            {/* The tick draws itself: all read. */}
            <path d="m36 47 8 8 16-16" pathLength={1} className="empty-line" fill="none" stroke="var(--panel)" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
          </>
        )}
        {kind === "groups" && (
          <>
            {/* The two at the sides bob in turn, like people chatting. */}
            <g className="empty-bob">
              <circle cx="30" cy="40" r="8" fill="currentColor" opacity=".55" />
              <path d="M16 70c0-8 6-13 14-13 3 0 5 .6 7 1.8-3 3-4.5 7-4.5 11.2Z" fill="currentColor" opacity=".55" />
            </g>
            <g className="empty-bob" style={{ animationDelay: "0.8s" }}>
              <circle cx="66" cy="40" r="8" fill="currentColor" opacity=".55" />
              <path d="M80 70c0-8-6-13-14-13-3 0-5 .6-7 1.8 3 3 4.5 7 4.5 11.2Z" fill="currentColor" opacity=".55" />
            </g>
            <circle cx="48" cy="36" r="11" fill="currentColor" />
            <path d="M28 74c0-11 9-18 20-18s20 7 20 18Z" fill="currentColor" />
          </>
        )}
        {kind === "private" && (
          <>
            <path d="M26 28h44a8 8 0 0 1 8 8v22a8 8 0 0 1-8 8H50L36 78V66h-10a8 8 0 0 1-8-8V36a8 8 0 0 1 8-8Z" fill="currentColor" opacity=".35" />
            {/* The shackle lifts and clicks shut: private. */}
            <path d="M40 43v-4a8 8 0 0 1 16 0v4" className="empty-shackle" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
            <rect x="35" y="43" width="26" height="19" rx="5" fill="currentColor" />
          </>
        )}
        {(kind === "clipboard" || kind === "paused" || kind === "shared") && (
          <>
            {/* A clipboard: the board, its clip, and lines of text that write themselves in. */}
            <rect x="25" y="24" width="46" height="56" rx="9" fill="currentColor" opacity={kind === "paused" ? 0.35 : 1} />
            <rect x="36" y="17" width="24" height="13" rx="5" fill="currentColor" />
            <rect x="41" y="21" width="14" height="5" rx="2.5" fill="var(--panel)" />
            {kind === "paused" ? (
              <g className="empty-pause">
                <rect x="38" y="42" width="7" height="24" rx="3" fill="currentColor" />
                <rect x="51" y="42" width="7" height="24" rx="3" fill="currentColor" />
              </g>
            ) : (
              <Lines
                rows={[
                  [34, 42, 28],
                  [34, 52, 28],
                  [34, 62, 18],
                ]}
              />
            )}
            {/* Waves going out from the corner: shared with every device. */}
            {kind === "shared" && <Waves d={["M74 21a7 7 0 0 1 5 5", "M74 14a14 14 0 0 1 10 10"]} />}
          </>
        )}
        {kind === "media" && (
          <>
            {/* A photo: hills, and a sun that glows. */}
            <rect x="20" y="26" width="56" height="44" rx="9" fill="currentColor" />
            <circle cx="60" cy="40" r="5" className="empty-pulse" fill="var(--panel)" />
            <path d="M24 66l14-16a3 3 0 0 1 4.6 0L52 61l5-5a3 3 0 0 1 4.2 0L72 66Z" fill="var(--panel)" opacity=".85" />
          </>
        )}
        {kind === "files" && (
          <>
            {/* A page with a folded corner, its lines writing in. */}
            <path d="M30 18h24l16 16v40a8 8 0 0 1-8 8H30a8 8 0 0 1-8-8V26a8 8 0 0 1 8-8Z" fill="currentColor" />
            <path d="M54 18v12a4 4 0 0 0 4 4h12Z" fill="var(--panel)" opacity=".5" />
            <Lines
              rows={[
                [31, 48, 30],
                [31, 58, 30],
                [31, 68, 18],
              ]}
            />
          </>
        )}
        {kind === "links" && (
          <>
            {/* Two links of a chain, joined. */}
            <rect x="14" y="36" width="42" height="24" rx="12" fill="none" stroke="currentColor" strokeWidth="8" />
            <rect x="40" y="36" width="42" height="24" rx="12" fill="none" stroke="currentColor" strokeWidth="8" opacity=".6" className="empty-bob" />
          </>
        )}
        {kind === "devices" && (
          <>
            {/* A laptop and a phone, with signal going out. */}
            <rect x="14" y="34" width="44" height="30" rx="5" fill="currentColor" />
            <rect x="19" y="39" width="34" height="20" rx="2" fill="var(--panel)" opacity=".85" />
            <path d="M8 68h56a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4Z" fill="currentColor" />
            <rect x="66" y="40" width="20" height="34" rx="5" fill="currentColor" opacity=".7" />
            <Waves d={["M64 28a8 8 0 0 1 8 0", "M60 21a16 16 0 0 1 16 0"]} />
          </>
        )}
        {kind === "folder" && (
          <>
            {/* A folder, with a page peeking out and settling back. */}
            <path d="M18 30a6 6 0 0 1 6-6h14l6 6h28a6 6 0 0 1 6 6v4H18Z" fill="currentColor" opacity=".55" />
            <rect x="28" y="28" width="40" height="26" rx="4" className="empty-bob" fill="var(--panel)" />
            <path d="M18 40h60v28a6 6 0 0 1-6 6H24a6 6 0 0 1-6-6Z" fill="currentColor" />
          </>
        )}
      </g>
    </svg>
  );
}

/** A list with nothing to show: the picture, what it means, and optionally the next step. */
export function EmptyState({ kind, title, children, action }: { kind: EmptyKind; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="page-in flex flex-col items-center px-8 py-12 text-center">
      <Art kind={kind} />
      <p className="mt-5 text-[16px] font-semibold tracking-tight">{title}</p>
      {children && <p className="mt-1.5 max-w-[16rem] text-[14px] leading-relaxed text-muted">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
