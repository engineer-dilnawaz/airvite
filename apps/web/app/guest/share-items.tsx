"use client";

// A share link's files as the page shows them (share-view.tsx): its folders, its photos and videos, and its other files,
// each in a card of its own, as squares or as rows. Made for five hundred: a picture is read, and its square drawn, only
// once it comes near the screen.
import { useState, type ReactNode } from "react";
import { Tile, type AlbumTileData } from "../album";
import { DocPage, stoppedTileBlur } from "../bubble";
import { ArrowRightIcon, BackIcon, FolderIcon, ICON_BUTTON, ImageIcon, PlayIcon, SaveIcon, formatBytes, formatDuration, useEscape } from "../ui";
import { isPicture, isVideo, type ShareFolder, type Shown } from "./share-folders";
import { SURFACE, useNear, type ShareLayout } from "./share-parts";
import type { ShareFile } from "./types";

/** What the page does with a file, and where a picture of it comes from. */
export interface ShareActs {
  open: (f: ShareFile) => void;
  save: (f: ShareFile) => void;
  /** Its small picture, read when asked for. */
  thumb: (f: ShareFile) => string | undefined;
  /** It as the app's album tile; `large` for one shown big. */
  tile: (f: ShareFile, large: boolean) => AlbumTileData;
}

const number = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const sizeOf = (files: ShareFile[]) => files.reduce((sum, f) => sum + (f.stopped ? 0 : f.size), 0);

/** One card of the page: what's in it, how many and how big, and the squares or rows. */
function Group({ title, facts, children }: { title: string; /** None when it holds the link's one file: the page's header says it all. */ facts?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className={`sq-28 p-3 sm:p-4 ${SURFACE}`}>
      {facts && (
        <div className="flex items-baseline gap-3 px-2 pb-3 pt-1">
          <h2 className="text-[18px] font-medium leading-6 text-foreground">{title}</h2>
          <p className="ml-auto shrink-0 text-[14px] text-[#a5b3b6]">{facts}</p>
        </div>
      )}
      {children}
    </section>
  );
}

export function ShareItems({ shown, only, layout, flat, acts, onFolder }: {
  shown: Shown;
  /** The link holds just the one file. */
  only: boolean;
  layout: ShareLayout;
  /** Found by kind or words, so from any folder: each row says which. */
  flat: boolean;
  acts: ShareActs;
  onFolder: (path: string) => void;
}) {
  const { folders, media, others } = shown;
  const grid = layout === "grid";
  const row = (f: ShareFile) => <Row key={f.id} file={f} where={flat ? f.folder : undefined} acts={acts} />;
  const rows = "flex flex-col";
  // A few are shown large; a hundred close together, so more of them fit one screen.
  const many = media.length > 12;
  const columns =
    media.length === 1 ? "" : media.length === 3 ? "grid-cols-3 gap-2 sm:gap-2.5" : media.length <= 4 ? `grid-cols-2 gap-2 sm:gap-2.5 ${media.length === 4 ? "sm:grid-cols-4" : ""}` : many ? "grid-cols-3 gap-1.5 sm:grid-cols-[repeat(auto-fill,minmax(150px,1fr))] sm:gap-2" : "grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(210px,1fr))] sm:gap-2.5";
  return (
    <div className="flex flex-col gap-3.5">
      {folders.length > 0 && (
        <Group title="Folders" facts={number(folders.length, "folder")}>
          {grid ? (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(210px,1fr))] sm:gap-2.5">
              {folders.map((f) => (
                <FolderTile key={f.path} folder={f} acts={acts} onOpen={() => onFolder(f.path)} />
              ))}
            </ul>
          ) : (
            <ul className={rows}>
              {folders.map((f) => (
                <li key={f.path}>
                  <button onClick={() => onFolder(f.path)} aria-label={`Open ${f.name}`} className="flex w-full items-center gap-3.5 sq-16 p-2 pr-3.5 text-left transition-colors hover:bg-hover">
                    <span className="flex size-12 shrink-0 items-center justify-center sq-12 bg-chip-on text-chip-on-ink">
                      <FolderIcon size={24} />
                    </span>
                    <FolderWords folder={f} />
                    <span aria-hidden className="text-muted">
                      <ArrowRightIcon size={18} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Group>
      )}
      {media.length > 0 && (
        <Group title={media.some(isVideo) ? (media.every(isVideo) ? "Videos" : "Photos and videos") : "Photos"} facts={only ? undefined : `${number(media.length, "item")}, ${formatBytes(sizeOf(media))}`}>
          {!grid ? (
            <ul className={rows}>{media.map(row)}</ul>
          ) : (
            <ul className={media.length === 1 ? "" : `grid ${columns}`}>
              {media.map((f) => (
                <PictureCell key={f.id} file={f} alone={media.length === 1} large={media.length <= 4} small={many} acts={acts} />
              ))}
            </ul>
          )}
        </Group>
      )}
      {others.length > 0 && (
        <Group title="Files" facts={only ? undefined : `${number(others.length, "file")}, ${formatBytes(sizeOf(others))}`}>
          {grid && others.length > 1 ? (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(170px,1fr))] sm:gap-2.5">
              {others.map((f) => (
                <FileCell key={f.id} file={f} acts={acts} />
              ))}
            </ul>
          ) : (
            <ul className={rows}>{others.map(row)}</ul>
          )}
        </Group>
      )}
    </div>
  );
}

/** The open folder: where it is (each part leads there), what's in it, and Save for all of it. Back and Escape go up one. */
export function FolderBar({ path, files, onFolder, save }: { path: string; files: ShareFile[]; onFolder: (path: string) => void; save?: ReactNode }) {
  const parts = path.split("/");
  const up = () => onFolder(parts.slice(0, -1).join("/"));
  useEscape(up);
  return (
    <section aria-label="Open folder" className={`page-in flex flex-wrap items-center gap-3 sq-28 p-3 sm:p-4 ${SURFACE}`}>
      <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
        <button onClick={up} aria-label="Up one folder" title="Up one folder" className="flex size-12 shrink-0 items-center justify-center sq-14 bg-[#26333a] text-foreground transition-all hover:brightness-110 active:scale-[0.96]">
          <BackIcon size={22} />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[21px] font-medium leading-7 text-foreground">{parts.at(-1)}</h2>
          <nav aria-label="Folders above" className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[14px] leading-6 text-[#a5b3b6]">
            {["", ...parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"))].map((p) => (
              <span key={p} className="flex min-w-0 items-center gap-1.5">
                <button onClick={() => onFolder(p)} className="max-w-48 truncate rounded py-0.5 text-chip-on-ink hover:underline">
                  {p ? p.split("/").at(-1) : "All items"}
                </button>
                <ArrowRightIcon size={12} />
              </span>
            ))}
            <span className="shrink-0">{number(files.length, "item")}, {formatBytes(sizeOf(files))}</span>
          </nav>
        </div>
      </div>
      {save}
    </section>
  );
}

/** A folder's name and how much is in it; in a phone's narrow square there's room for the count alone. */
const FolderWords = ({ folder, tile }: { folder: ShareFolder; tile?: boolean }) => (
  <span className="min-w-0 flex-1">
    <span className="block truncate text-[15px] font-medium leading-5 text-foreground">{folder.name}</span>
    <span className="block truncate pt-0.5 text-[13px] leading-[18px] text-[#a5b3b6]">
      {number(folder.files.length, "item")}<span className={tile ? "max-sm:hidden" : ""}>, {formatBytes(sizeOf(folder.files))}</span>
    </span>
  </span>
);

/** A folder as a square: its first pictures (or what its files are), its name and how much is in it. */
function FolderTile({ folder, acts, onOpen }: { folder: ShareFolder; acts: ShareActs; onOpen: () => void }) {
  const [ref, near] = useNear<HTMLLIElement>();
  const pictures = folder.files.filter((f) => isPicture(f) && !f.stopped);
  const first = (pictures.length >= 4 ? pictures : [...pictures, ...folder.files.filter((f) => !isPicture(f))]).slice(0, 4);
  return (
    <li ref={ref}>
      <button onClick={onOpen} aria-label={`Open ${folder.name}`} className="group flex w-full flex-col gap-3 sq-20 bg-[#1e2a30] p-2.5 pb-3.5 text-left transition-colors hover:bg-[#26333a] active:scale-[0.99]">
        <span className="grid aspect-[4/3] w-full grid-cols-2 grid-rows-2 gap-1.5">
          {[0, 1, 2, 3].map((i) => {
            const f = first[i];
            return (
              <span key={i} className="relative flex min-h-0 items-center justify-center overflow-hidden sq-12 bg-[#161f24]">
                {f && near && (isPicture(f) ? <SmallPicture src={acts.thumb(f)} video={isVideo(f)} /> : <DocPage name={f.name} className="h-[34px] w-[27px]" />)}
              </span>
            );
          })}
        </span>
        <span className="flex items-center gap-2.5 px-1">
          <span aria-hidden className="text-chip-on-ink">
            <FolderIcon size={22} />
          </span>
          <FolderWords folder={folder} tile />
        </span>
      </button>
    </li>
  );
}

/** A small picture filling its place; an icon until it's here, or if it can't be drawn. */
function SmallPicture({ src, video, icon = 20 }: { src?: string; video: boolean; icon?: number }) {
  const [failed, setFailed] = useState<string>();
  return src && failed !== src ? (
    // eslint-disable-next-line @next/next/no-img-element -- the host's small picture, opened here
    <img src={src} alt="" draggable={false} onError={() => setFailed(src)} className="absolute inset-0 size-full object-cover" />
  ) : (
    <span className="text-muted">{video ? <PlayIcon size={icon - 2} /> : <ImageIcon size={icon} />}</span>
  );
}

/** A photo or video as the app's album tile: a square, or its own shape when it's the only one. */
function PictureCell({ file, alone, large, small, acts }: { file: ShareFile; alone: boolean; large: boolean; small: boolean; acts: ShareActs }) {
  const [ref, near] = useNear<HTMLLIElement>();
  return (
    // The album tile rounds its picture by --media-radius: set to the cell's own corner, so no sliver shows between them.
    <li
      ref={ref}
      className={`relative min-w-0 overflow-hidden bg-[#1e2a30] ${small ? "sq-12 [--media-radius:calc(12px*var(--sq))]" : "sq-20 [--media-radius:calc(20px*var(--sq))]"} ${alone ? "mx-auto max-h-[70dvh] w-full" : "aspect-square"}`}
      style={alone ? { aspectRatio: Math.min(2, Math.max(0.8, file.ratio ?? 4 / 3)) } : undefined}
    >
      {near && (
        <>
          <Tile tile={acts.tile(file, large)} className="size-full" onOpen={() => acts.open(file)} />
          {isVideo(file) && file.seconds !== undefined && !file.stopped && (
            <span className="pointer-events-none absolute bottom-2 left-2 rounded-full bg-black/60 px-2 py-0.5 text-[13px] leading-[18px] text-white">{formatDuration(file.seconds)}</span>
          )}
          {file.stopped && <span className="pointer-events-none absolute inset-x-2 bottom-2 truncate rounded-full bg-black/65 px-2 py-0.5 text-center text-[13px] leading-[18px] text-white">Stopped</span>}
        </>
      )}
    </li>
  );
}

/** Any other file as a square: its type, name and size. */
function FileCell({ file, acts }: { file: ShareFile; acts: ShareActs }) {
  return (
    <li className="relative">
      <button
        onClick={() => acts.open(file)}
        disabled={file.stopped}
        title={file.name}
        aria-label={file.stopped ? `${file.name}, stopped` : `Open ${file.name}`}
        className="flex h-full w-full flex-col items-center gap-3 sq-20 bg-[#1e2a30] px-3 pb-4 pt-6 text-center transition-colors enabled:hover:bg-[#26333a] disabled:cursor-default"
      >
        <span className={stoppedTileBlur(!!file.stopped)}>
          <DocPage name={file.name} className="h-[56px] w-[45px]" />
        </span>
        <span className="w-full min-w-0">
          <FileName name={file.name} className="text-[14px] leading-5" />
          <span className="block truncate pt-0.5 text-[13px] leading-[18px] text-[#a5b3b6]">{file.stopped ? "Stopped" : describe(file)}</span>
        </span>
      </button>
    </li>
  );
}

/** A name too long for its line is cut before its end, so "…version 3.docx" still says what it is. */
function FileName({ name, className }: { name: string; className: string }) {
  const end = name.length > 14 ? name.slice(-9) : "";
  return (
    <span className={`flex min-w-0 justify-center text-foreground ${className}`}>
      <span className="truncate whitespace-pre">{name.slice(0, name.length - end.length)}</span>
      {end && <span className="shrink-0 whitespace-pre">{end}</span>}
    </span>
  );
}

/** "Photo, 2.1 MB", "Video 1:42, 18 MB", a song's "3:05, 4 MB", or a file's size. */
function describe(f: ShareFile): string {
  if (f.stopped) return "Stopped by the sender";
  const long = f.seconds ? formatDuration(f.seconds) : "";
  const kind = isVideo(f) ? `Video ${long}`.trim() : isPicture(f) ? "Photo" : long;
  return [kind, formatBytes(f.size)].filter(Boolean).join(", ");
}

/** One row: its picture or type, name, what it is, and Save. */
function Row({ file, where, acts }: { file: ShareFile; where?: string; acts: ShareActs }) {
  const [ref, near] = useNear<HTMLLIElement>();
  const picture = isPicture(file);
  return (
    <li ref={ref} className="flex items-center gap-2 sq-16 p-2 transition-colors hover:bg-hover">
      <button onClick={() => acts.open(file)} disabled={file.stopped} title={file.name} aria-label={file.stopped ? `${file.name}, stopped` : `Open ${file.name}`} className="flex min-w-0 flex-1 items-center gap-3.5 text-left disabled:cursor-default">
        <span className={`relative flex size-12 shrink-0 items-center justify-center overflow-hidden sq-12 ${picture ? "bg-[#26333a]" : ""} ${stoppedTileBlur(!!file.stopped)}`}>
          {picture ? <SmallPicture src={near && !file.stopped ? acts.thumb(file) : undefined} video={isVideo(file)} icon={22} /> : <DocPage name={file.name} className="h-[44px] w-[35px]" />}
        </span>
        <span className="min-w-0 flex-1">
          <FileName name={file.name} className="!justify-start text-[15px] leading-5" />
          <span className="block truncate pt-0.5 text-[13px] leading-[18px] text-[#a5b3b6]">{where ? `${describe(file)}, in ${where.split("/").join(" / ")}` : describe(file)}</span>
        </span>
      </button>
      {!file.stopped && (
        <button onClick={() => acts.save(file)} aria-label={`Save ${file.name}`} title="Save" className={`${ICON_BUTTON} !size-11`}>
          <SaveIcon size={22} />
        </button>
      )}
    </li>
  );
}
