"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  STORAGE_CAP_CHOICES,
  THUMB_CACHE_BYTES,
  previewKind,
  routes,
  storageCapLabel,
  type PairedSettings,
  type StorageAge,
  type StorageCap,
  type StorageFile,
  type StorageRemoved,
  type StorageReport,
} from "@landrop/protocol";
import { TOAST_AFTER_RELOAD_KEY, clearBrowserContent } from "./fresh-start";
import { CARD, ChoiceRow, Divider, GroupLabel, TRACK, TileIcon } from "./settings-kit";
import { BackIcon, ChatsIcon, ChevronIcon, ClipboardIcon, FILLED_BUTTON, FileIcon, ICON_BUTTON, ImageIcon, PlayIcon, RestartIcon, SHEET_ITEM, Sheet, Spinner, StorageIcon, TEXT_BUTTON, TickIcon, TrashIcon, UserIcon, WifiIcon, formatBytes, formatDay } from "./ui";
import { ZipIcon } from "./bubble";
import { extColour } from "./chat-files";
import { Img, isHeic } from "./heic";
import { VideoStill } from "./video-still";

type Api = <T>(path: string, method: string, body?: unknown) => Promise<T>;

/** The bar's parts, in order, as the phones' tiles. Their colours are only fills: every word beside them stays in the page's own text colours. */
const PARTS = [
  { key: "photosVideos", label: "Photos & videos", color: "var(--accent-fill)", icon: <ImageIcon size={22} /> },
  { key: "documents", label: "Documents & files", color: "#6366f1", icon: <FileIcon size={22} /> },
  { key: "chats", label: "Chats", color: "#f59e0b", icon: <ChatsIcon size={22} /> },
  { key: "clipboard", label: "Clipboard", color: "#ec4899", icon: <ClipboardIcon size={22} /> },
  { key: "profilePhotos", label: "Profile photos", color: "#14b8a6", icon: <UserIcon size={22} /> },
  { key: "cache", label: "Cache", color: "#94a3b8", icon: <StorageIcon size={22} /> },
] as const;
type Part = (typeof PARTS)[number]["key"];

/** What one confirmation asks, and what pressing its button does. */
interface Ask {
  title: string;
  body: string;
  action: string;
  /** Files go, so this computer's owner confirms it's them first (Touch ID, password or Windows Hello). */
  owner?: boolean;
  run: () => Promise<void>;
}

/**
 * Settings → Storage. On the host: what LANDrop keeps on this computer, chats by size, and quick clean-ups. Removing a
 * file is for everyone, since the host's copy is the only one. Anywhere else: roughly what this browser keeps, and
 * clearing its cache, never its saved identity.
 */
export function StoragePage(props: {
  isHost: boolean;
  api: Api;
  /** Where the host is, for the cache-clearing request. */
  serverBase: string;
  /** Files looked at so far while the host measures. */
  scanned?: number;
  chatTitle: (chatId: string) => string;
  /** A chat's picture, as its row in the chat list shows it, at the phones' 44. */
  chatAvatar: (chatId: string) => ReactNode;
  /** A stored photo's or video's picture, for a chat's files. */
  preview: (messageId: string) => string;
  onOpenClipboard: () => void;
  onNotice: (text: string, done?: boolean) => void;
}) {
  return props.isHost ? <HostStorage {...props} /> : <BrowserStorage serverBase={props.serverBase} onNotice={props.onNotice} />;
}

/** The last numbers, kept while the window is open, so the page shows them at once and measures again quietly, as the phone's does. */
let lastReport: StorageReport | undefined;
let lastLocal: { clipboard: number; cache: number } | undefined;

function HostStorage({ api, scanned, chatTitle, chatAvatar, preview, onOpenClipboard, onNotice }: Parameters<typeof StoragePage>[0]) {
  const bridge = typeof window === "undefined" ? undefined : window.landrop?.storage;
  const [report, setReport] = useState<StorageReport | undefined>(lastReport);
  const [local, setLocal] = useState<{ clipboard: number; cache: number } | undefined>(lastLocal);
  const [openChat, setOpenChat] = useState<string>();
  const [ask, setAsk] = useState<Ask>();
  const [pickingAge, setPickingAge] = useState(false);

  // Measured again each time, the numbers changing in place rather than a wait behind "Measuring…".
  const measure = () => {
    api<StorageReport>(routes.storage, "GET").then(
      (r) => setReport((lastReport = r)),
      (err: Error) => onNotice(err.message),
    );
    void bridge?.get().then((l) => setLocal((lastLocal = l)));
  };
  useEffect(measure, []);
  /** The owner didn't confirm it's them: backing out leaves everything as it was; not being asked at all says so. */
  const notConfirmed = (why: string) => {
    if (why === "failed") onNotice("Couldn't check it's you, so nothing was cleared. Try again.");
  };

  const removed = (freed: StorageRemoved) => {
    onNotice(freed.files ? `Freed ${formatBytes(freed.bytes)}` : "Nothing was left to remove", true);
    measure();
  };
  const removeOlder = (days: StorageAge) => api<StorageRemoved>(routes.storageRemove, "POST", { olderThanDays: days }).then(removed);

  if (openChat) {
    return <ChatFiles chatId={openChat} title={chatTitle(openChat)} api={api} preview={preview} onBack={() => setOpenChat(undefined)} onRemoved={removed} onNotice={onNotice} />;
  }
  if (!report) return <StorageShimmer scanned={scanned} />;

  const sizes: Record<Part, number> = { ...report, clipboard: local?.clipboard ?? 0, cache: local?.cache ?? 0 };
  const total = PARTS.reduce((n, p) => n + sizes[p.key], 0);
  const shown = PARTS.filter((p) => sizes[p.key] > 0);
  const biggest = Math.max(0, ...report.byChat.map((c) => c.bytes));
  const oldest = report.olderThan.reduce<StorageReport["olderThan"][number] | undefined>((a, o) => (!a || o.bytes > a.bytes ? o : a), undefined);
  const ages = report.olderThan.map((o) => o.days);
  return (
    <div className="pb-3 pt-1">
      {/* The total on top, with a bar of what makes it up: rounded parts with small gaps, the smallest still a sliver. */}
      <div className={CARD}>
        <div className="p-5">
          <p className="text-[13px] font-semibold text-muted">On this computer</p>
          <p className="mt-1 text-[34px] font-semibold leading-tight tabular-nums">{formatBytes(total)}</p>
          <p className="text-[14px] text-muted">used by AirVite for this Wi-Fi</p>
          <Reveal className="mt-[18px] flex h-3 gap-[3px]" label="Storage by kind">
            {shown.length === 0 && <span className="pill flex-1 bg-field" />}
            {shown.map((p) => (
              <span key={p.key} className="pill" style={{ flexGrow: Math.max(sizes[p.key] / total, 0.02), flexBasis: 0, background: p.color }} />
            ))}
          </Reveal>
        </div>
      </div>

      {/* Two across, as small tiles: its icon and share on top, its size and name below. */}
      <GroupLabel>What&apos;s using it</GroupLabel>
      <div className="grid grid-cols-2 gap-2 px-4 py-1.5">
        {PARTS.map((p) => {
          const size = sizes[p.key];
          return (
            <div key={p.key} className="min-w-0 sq-20 bg-bar p-3.5">
              <div className="flex items-center">
                <TileIcon icon={p.icon} tint={p.color} />
                <span className="flex-1" />
                <span className="text-[13px] text-muted">{size > 0 && total > 0 ? share(size, total) : "Nothing yet"}</span>
              </div>
              <p className={`mt-2.5 text-[17px] font-semibold tabular-nums ${size > 0 ? "" : "text-muted"}`}>{formatBytes(size)}</p>
              <p className="truncate text-[13.5px] text-muted">{p.label}</p>
            </div>
          );
        })}
      </div>

      {/* Chats with files kept here, biggest first, each with a small bar against the biggest; click one to pick what to remove. */}
      <GroupLabel>Chats</GroupLabel>
      <div className={CARD}>
        {report.byChat.length === 0 && <p className="p-[18px] text-[14px] text-muted">No files are kept on this computer.</p>}
        {report.byChat.map((c, i) => (
          <div key={c.chatId}>
            {i > 0 && <Divider />}
            <button onClick={() => setOpenChat(c.chatId)} className="group flex w-full items-center px-4 py-3 text-left transition-colors hover:bg-hover">
              {chatAvatar(c.chatId)}
              <span className="ml-3.5 min-w-0 flex-1">
                <span className="flex items-center">
                  <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{chatTitle(c.chatId)}</span>
                  <span className="ml-2 shrink-0 text-[14px] font-semibold tabular-nums">{formatBytes(c.bytes)}</span>
                </span>
                <span className="block text-[13px] text-muted">{c.files === 1 ? "1 file" : `${c.files.toLocaleString()} files`}</span>
                <span className={`mt-2 block h-1 overflow-hidden pill ${TRACK}`}>
                  <Fill fraction={Math.min(1, Math.max(0.03, biggest ? c.bytes / biggest : 0))} />
                </span>
              </span>
              <span className="ml-2.5 shrink-0 -rotate-90 text-muted">
                <ChevronIcon size={18} />
              </span>
            </button>
          </div>
        ))}
      </div>

      {report.kept && <KeepAtMost kept={report.kept} api={api} onAsk={setAsk} onChanged={measure} onNotice={onNotice} />}
      {report.thumbs && <Thumbnails thumbs={report.thumbs} api={api} onChanged={measure} onNotice={onNotice} />}

      <GroupLabel>Free up space</GroupLabel>
      {bridge && local && (
        <FreeCard
          icon={<RestartIcon size={22} />}
          tint="#475569"
          title="Clear cache"
          hint="Safe: nothing is lost, pictures just load a little slower once"
          size={local.cache}
          disabled={!local.cache}
          onClick={() =>
            setAsk({
              title: "Clear cache?",
              body: `This frees ${formatBytes(local.cache)}. Nothing is lost: chats and files stay.`,
              action: "Clear cache",
              run: () =>
                bridge.clearCache().then(() => {
                  onNotice(`Freed ${formatBytes(local.cache)}`, true);
                  measure();
                }),
            })
          }
        />
      )}
      {/* One card for old files: it opens a sheet to pick how old, each age with what it would free. */}
      <FreeCard
        icon={<TrashIcon size={22} />}
        tint="#dc2626"
        title="Delete old files"
        hint={!oldest?.files ? `None older than ${ages[0]} days` : `Pick how old: ${ages.slice(0, -1).join(", ")} or ${ages.at(-1)} days`}
        size={oldest?.bytes ?? 0}
        disabled={!oldest?.files}
        opens
        onClick={() => setPickingAge(true)}
      />
      {/* This computer keeps each Wi-Fi's chats apart: the ones it isn't on now. */}
      <FreeCard
        icon={<WifiIcon size={22} />}
        tint="#0891b2"
        title="Other Wi-Fi networks' data"
        hint={
          report.otherNetworks.count
            ? `Chats and files kept for ${report.otherNetworks.count.toLocaleString()} ${report.otherNetworks.count === 1 ? "network" : "networks"} this computer isn't on now`
            : "Only this Wi-Fi's data is kept"
        }
        size={report.otherNetworks.bytes}
        disabled={!report.otherNetworks.count}
        onClick={() =>
          setAsk({
            title: `Delete data from ${report.otherNetworks.count} other ${report.otherNetworks.count === 1 ? "network" : "networks"} (${formatBytes(report.otherNetworks.bytes)})?`,
            body: "Their chats and files are deleted from this computer. If you go back to one of those Wi-Fi networks, it starts empty. This can't be undone.",
            action: "Delete",
            owner: true,
            run: () => api<StorageRemoved>(routes.storageOtherNetworks, "POST").then(removed),
          })
        }
      />
      {local && <FreeCard icon={<ClipboardIcon size={22} />} tint="#ec4899" title="Clipboard history" hint="Clear it in Clipboard settings" size={local.clipboard} opens onClick={onOpenClipboard} />}

      {/* Clearing at once, this computer's copy only: each confirmed in the sheet below, then by the computer's owner
          (Touch ID, the password or Windows Hello), which the app asks for itself. Only the app's own window has the
          bridge, so a guest's browser never shows these. */}
      {bridge?.clearLounge && bridge.clearContent && (
        <>
          <GroupLabel>Clear content</GroupLabel>
          <div className={CARD}>
            <DangerRow
              icon={<WifiIcon size={22} />}
              title="Clear Wi-Fi Lounge now"
              hint="Every Wi-Fi's Lounge, on this computer only"
              onClick={() =>
                setAsk({
                  title: "Clear the Wi-Fi Lounge?",
                  body: "Deletes this computer's copy of the Wi-Fi Lounge on every Wi-Fi: its messages, files and thumbnails. Your chats, settings and paired devices stay. Others on the Wi-Fi keep their copies. This only affects this computer and can't be undone.",
                  action: "Clear",
                  run: () =>
                    bridge.clearLounge!().then((not) => {
                      if (not) return notConfirmed(not);
                      onNotice("Wi-Fi Lounge cleared", true);
                      measure();
                    }),
                })
              }
            />
            <Divider />
            <DangerRow
              icon={<TrashIcon size={22} />}
              title="Clear all content now"
              hint="Chats, files, Lounge, clipboard and drafts"
              onClick={() =>
                setAsk({
                  title: "Clear all content?",
                  body: "Deletes every chat and message, all files, the Wi-Fi Lounge, clipboard history, drafts and the notifications list. Your name, photo, settings and paired devices stay. This only affects this computer and can't be undone. AirVite reloads when it's done.",
                  action: "Clear everything",
                  run: async () => {
                    const not = await bridge.clearContent!();
                    if (not) return notConfirmed(not);
                    clearBrowserContent();
                    try {
                      sessionStorage.setItem(TOAST_AFTER_RELOAD_KEY, "All content cleared");
                    } catch {
                      // Storage blocked: it reloads without the toast.
                    }
                    // Every chat and list is read again from what's left.
                    location.reload();
                    await new Promise(() => {});
                  },
                })
              }
            />
          </div>
        </>
      )}

      {pickingAge && (
        <Sheet label="Delete old files" onClose={() => setPickingAge(false)}>
          <div className="px-6 pb-2 pt-2">
            <h2 className="text-[17px] font-medium">Delete old files</h2>
            <p className="mt-1 text-[14px] text-muted">The messages stay and say the file was removed, for everyone.</p>
          </div>
          {report.olderThan.map((o) => {
            const { removable } = o;
            // One press removes at most MAX_STORAGE_REMOVE, the oldest first; the confirmation says exactly which.
            const some = removable.files < o.files;
            const files = (n: number) => `${n.toLocaleString()} ${n === 1 ? "file" : "files"}`;
            return (
              <button
                key={o.days}
                disabled={!o.files}
                onClick={() => {
                  setPickingAge(false);
                  setAsk({
                    title: some
                      ? `Delete the oldest ${files(removable.files)} of ${o.files.toLocaleString()} (${formatBytes(removable.bytes)}) for everyone?`
                      : `Delete ${files(o.files)} (${formatBytes(o.bytes)}) for everyone?`,
                    body: `${some ? `The oldest ${files(removable.files)} sent more than ${o.days} days ago are` : `Every file sent more than ${o.days} days ago is`} removed from every device's chats. The messages stay and say the file was removed. This can't be undone.${some ? " Run it again for the rest." : ""}`,
                    action: "Delete for everyone",
                    owner: true,
                    run: () => removeOlder(o.days),
                  });
                }}
                className={`${SHEET_ITEM} disabled:opacity-50 disabled:hover:bg-transparent`}
              >
                <span className={o.files ? "text-danger" : "text-muted"}>
                  <TrashIcon size={22} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block ${o.files ? "text-danger" : ""}`}>Older than {o.days} days</span>
                  <span className="block text-[13px] text-muted">{o.files ? `${files(o.files)} · frees ${formatBytes(o.bytes)}` : "None that old"}</span>
                </span>
              </button>
            );
          })}
        </Sheet>
      )}
      {ask && <Confirm ask={ask} onClose={() => setAsk(undefined)} onNotice={onNotice} />}
    </div>
  );
}

/**
 * Keep at most: how much of the photos, videos and zips received from others this computer keeps, as the phones'
 * choice row: the limit in a pill, picked in a sheet. A lower limit applies at once, so it first says how many files
 * that removes. A thin bar under it says how full it is.
 */
function KeepAtMost({
  kept,
  api,
  onAsk,
  onChanged,
  onNotice,
}: {
  kept: NonNullable<StorageReport["kept"]>;
  api: Api;
  onAsk: (ask: Ask) => void;
  onChanged: () => void;
  onNotice: (text: string) => void;
}) {
  const save = (cap: StorageCap) => api<PairedSettings>(routes.pairedSettings, "PUT", { storageCap: cap }).then(onChanged);
  const choose = (cap: StorageCap) => {
    const removes = kept.removes.find((r) => r.cap === cap);
    if (!removes?.files) return void save(cap).catch((err: Error) => onNotice(err.message));
    const files = `${removes.files.toLocaleString()} ${removes.files === 1 ? "file" : "files"}`;
    onAsk({
      title: `Remove ${files} (${formatBytes(removes.bytes)})?`,
      body: `To keep at most ${storageCapLabel(cap)}, the oldest photos, videos and zips you received are removed now. Their messages stay and say Removed to save space. This can't be undone.`,
      action: "Remove",
      owner: true,
      run: () => save(cap),
    });
  };
  return (
    <div className={CARD}>
      <ChoiceRow
        icon={<StorageIcon size={20} />}
        tint="#0891b2"
        title="Keep at most"
        hint={`${formatBytes(kept.bytes)} kept from others`}
        choices={STORAGE_CAP_CHOICES.map((cap) => [String(cap), storageCapLabel(cap)])}
        value={String(kept.cap)}
        onChange={(v) => choose(Number(v) as StorageCap)}
        below={
          kept.cap > 0 && (
            <span className={`mb-4 ml-[72px] mr-[18px] block h-1.5 overflow-hidden pill ${TRACK}`} role="img" aria-label="Kept from others, of the limit">
              {kept.bytes > 0 && <Fill fraction={Math.min(1, Math.max(0.02, kept.bytes / kept.cap))} />}
            </span>
          )
        }
      />
    </div>
  );
}

/** Kept or made each time, the choice chat info asks once (ThumbsAskSheet), with what's kept now. */
function Thumbnails({ thumbs, api, onChanged, onNotice }: { thumbs: NonNullable<StorageReport["thumbs"]>; api: Api; onChanged: () => void; onNotice: (text: string) => void }) {
  return (
    <div className={`${CARD} mt-3`}>
      <ChoiceRow
        icon={<ImageIcon size={20} />}
        tint="#7c3aed"
        title="Thumbnails"
        hint={thumbs.cache === "fresh" ? "Made from each file every time" : `${formatBytes(thumbs.bytes)} kept, up to ${formatBytes(THUMB_CACHE_BYTES)}`}
        choices={[
          ["keep", `Keep up to ${formatBytes(THUMB_CACHE_BYTES)}`],
          ["fresh", "Make each time"],
        ]}
        value={thumbs.cache ?? "keep"}
        onChange={(cache) => void api<PairedSettings>(routes.pairedSettings, "PUT", { thumbCache: cache }).then(onChanged, (err: Error) => onNotice(err.message))}
      />
    </div>
  );
}

/**
 * Asked the first time a chat's info opens on this computer: thumbnails kept, so photo grids show at once from then on,
 * or made from each file every time, which keeps nothing but is slower the first time each is seen. Either can be
 * changed in Settings → Storage. Closed without a choice, it asks again next time.
 */
export function ThumbsAskSheet({ onChoose, onClose }: { onChoose: (cache: "keep" | "fresh") => void; onClose: () => void }) {
  return (
    <Sheet label="Thumbnails" onClose={onClose}>
      <div className="px-6 pb-2 pt-2">
        <h2 className="text-[17px] font-medium">Keep thumbnails on this computer?</h2>
        <p className="mt-1 text-[14px] text-muted">
          Kept, photo and video grids show at once every time, using up to {formatBytes(THUMB_CACHE_BYTES)}; the ones you haven&apos;t looked at for longest
          make room. Made each time, nothing is kept, and each one takes a moment the first time you see it. You can change this in Settings → Storage.
        </p>
      </div>
      <div className="flex flex-wrap justify-end gap-2 px-4 pt-2">
        <button onClick={() => onChoose("fresh")} className={TEXT_BUTTON}>
          Make each time
        </button>
        <button onClick={() => onChoose("keep")} className={FILLED_BUTTON} autoFocus>
          Keep up to {formatBytes(THUMB_CACHE_BYTES)}
        </button>
      </div>
    </Sheet>
  );
}

/**
 * Asked once, while no storage limit has been chosen and staying within the default would remove some files: nothing
 * is removed until a choice is made. Keeping the limit removes them at once; Decide later asks again another time.
 */
export function StorageAskSheet({
  files,
  bytes,
  cap,
  onChoose,
  onClose,
}: {
  files: number;
  bytes: number;
  cap: StorageCap;
  onChoose: (cap: StorageCap) => void;
  onClose: () => void;
}) {
  const older = `${files.toLocaleString()} older ${files === 1 ? "one" : "ones"} (${formatBytes(bytes)})`;
  return (
    <Sheet label="Storage limit" onClose={onClose}>
      <div className="px-6 pb-2 pt-2">
        <h2 className="text-[17px] font-medium">Your storage limit is {storageCapLabel(cap)}</h2>
        <p className="mt-1 text-[14px] text-muted">
          Keeping new photos, videos and zips from others means removing {older}. Nothing is removed until you choose.
        </p>
      </div>
      <div className="flex flex-wrap justify-end gap-2 px-4 pt-2">
        <button onClick={onClose} className={TEXT_BUTTON} autoFocus>
          Decide later
        </button>
        <button onClick={() => onChoose(0)} className={TEXT_BUTTON}>
          No limit
        </button>
        <button onClick={() => onChoose(cap)} className={FILLED_BUTTON}>
          Keep at most {storageCapLabel(cap)}
        </button>
      </div>
    </Sheet>
  );
}

/** One chat's stored files, biggest first: pick some and delete them for everyone. */
function ChatFiles({
  chatId,
  title,
  api,
  preview,
  onBack,
  onRemoved,
  onNotice,
}: {
  chatId: string;
  title: string;
  api: Api;
  preview: (messageId: string) => string;
  onBack: () => void;
  onRemoved: (freed: StorageRemoved) => void;
  onNotice: (text: string) => void;
}) {
  const [files, setFiles] = useState<StorageFile[]>();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState<Ask>();
  useEffect(() => {
    api<{ files: StorageFile[] }>(routes.storageChat(chatId), "GET").then((r) => setFiles(r.files), (err: Error) => onNotice(err.message));
  }, [chatId]);

  const chosen = (files ?? []).filter((f) => picked.has(f.messageId));
  const bytes = chosen.reduce((n, f) => n + f.size, 0);
  const toggle = (id: string) =>
    setPicked((p) => {
      const next = new Set(p);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const allPicked = !!files?.length && chosen.length === files.length;
  return (
    <div className="pb-24">
      <div className="flex items-center gap-1 px-2 py-2">
        <button onClick={onBack} className={`${ICON_BUTTON} text-foreground`} aria-label="Back to storage">
          <BackIcon />
        </button>
        <h3 className="min-w-0 flex-1 truncate text-[17px] font-semibold">{title}</h3>
        {!!files?.length && (
          <button onClick={() => setPicked(allPicked ? new Set() : new Set(files.map((f) => f.messageId)))} className={TEXT_BUTTON}>
            {allPicked ? "Select none" : "Select all"}
          </button>
        )}
      </div>
      {!files ? (
        <div className="flex items-center gap-3 px-5 py-6 text-muted" role="status">
          <Spinner size={16} /> Loading files…
        </div>
      ) : files.length === 0 ? (
        <p className="px-5 py-6 text-[14px] text-muted">No files are stored for this chat.</p>
      ) : (
        <>
          {/* Photos and videos as pictures, three across, as on the phone, so you can see what you're removing; a tick on the picked ones. */}
          <ul className="grid grid-cols-3 gap-1 px-3 py-0.5">
            {files.filter(isMedia).map((f) => {
              const on = picked.has(f.messageId);
              return (
                <li key={f.messageId}>
                  <button role="checkbox" aria-checked={on} aria-label={f.name} onClick={() => toggle(f.messageId)} className="relative block aspect-square w-full overflow-hidden bg-field sq-12">
                    {f.mimeType.startsWith("image/") ? (
                      <Img heic={isHeic(f.mimeType, f.name)} src={preview(f.messageId)} alt="" loading="lazy" draggable={false} className="size-full object-cover" />
                    ) : (
                      <>
                        <VideoStill src={preview(f.messageId)} className="pointer-events-none size-full object-cover" />
                        <span className="absolute inset-0 flex items-center justify-center text-white">
                          <PlayIcon size={28} />
                        </span>
                      </>
                    )}
                    {on && <span className="absolute inset-0 bg-black/35" />}
                    <span className={`absolute right-1.5 top-1.5 flex size-6 items-center justify-center pill text-white ${on ? "bg-accent-fill" : "bg-black/30"}`}>{on && <TickIcon />}</span>
                    <span className="absolute bottom-1.5 left-1.5 pill bg-black/50 px-[7px] py-0.5 text-[11px] text-white">{formatBytes(f.size)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {/* Other files as rows: their type in its colour, name, day and size. */}
          <ul>
            {files
              .filter((f) => !isMedia(f))
              .map((f) => {
                const ext = (f.name.includes(".") ? f.name.slice(f.name.lastIndexOf(".") + 1) : "").toUpperCase().slice(0, 4) || "FILE";
                return (
                  <li key={f.messageId}>
                    <label className="flex cursor-pointer items-center gap-3 px-5 py-2 hover:bg-hover">
                      {ext === "ZIP" ? (
                        <ZipIcon className="size-10" />
                      ) : (
                        <span className="flex size-10 shrink-0 items-center justify-center text-[10px] font-bold text-white sq-10" style={{ background: extColour(ext) }}>
                          {ext}
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px]">{f.name}</span>
                        <span className="block text-[13px] text-muted">
                          {formatDay(f.createdAt)} · {formatBytes(f.size)}
                        </span>
                      </span>
                      <input type="checkbox" checked={picked.has(f.messageId)} onChange={() => toggle(f.messageId)} className="size-5 shrink-0 accent-(--color-accent)" />
                    </label>
                  </li>
                );
              })}
          </ul>
        </>
      )}
      {chosen.length > 0 && (
        <div className="sticky bottom-0 flex justify-end bg-panel px-5 py-3 md:bg-bar">
          <button
            className={`${FILLED_BUTTON} bg-danger !text-panel`}
            onClick={() =>
              setAsk({
                title: `Delete ${describeFiles(chosen)} (${formatBytes(bytes)}) for everyone?`,
                body: "They're removed from every device's chats. The messages stay and say the file was removed. This can't be undone.",
                action: "Delete for everyone",
                owner: true,
                run: () =>
                  api<StorageRemoved>(routes.storageRemove, "POST", { messageIds: chosen.map((f) => f.messageId) }).then((freed) => {
                    setPicked(new Set());
                    onRemoved(freed);
                    onBack();
                  }),
              })
            }
          >
            Delete {chosen.length.toLocaleString()} ({formatBytes(bytes)})
          </button>
        </div>
      )}
      {ask && <Confirm ask={ask} onClose={() => setAsk(undefined)} onNotice={onNotice} />}
    </div>
  );
}

const isMedia = (f: StorageFile) => f.mimeType.startsWith("image/") || f.mimeType.startsWith("video/");

/** "12 photos and 3 videos", "a photo, 2 videos and 4 files". */
export function describeFiles(files: Pick<StorageFile, "mimeType">[]): string {
  const counts = { photo: 0, video: 0, file: 0 };
  for (const f of files) {
    const kind = previewKind({ mimeType: f.mimeType, size: 0 });
    counts[kind === "image" ? "photo" : kind === "video" ? "video" : "file"]++;
  }
  const words = (Object.entries(counts) as [string, number][])
    .filter(([, n]) => n > 0)
    .map(([word, n]) => (n === 1 ? `1 ${word}` : `${n.toLocaleString()} ${word}s`));
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : (words[0] ?? "nothing");
}

/** Anywhere but the host: what this browser keeps, roughly, and clearing its cache. Never its saved identity. */
function BrowserStorage({ serverBase, onNotice }: { serverBase: string; onNotice: (text: string, done?: boolean) => void }) {
  const [usage, setUsage] = useState<number | null>();
  const [clearing, setClearing] = useState(false);
  const estimate = (): Promise<number | null> =>
    (navigator.storage?.estimate?.() ?? Promise.reject())
      .then((e) => e.usage ?? null)
      .catch(() => null)
      .then((bytes) => (setUsage(bytes), bytes));
  useEffect(() => void estimate(), []);
  const clear = async () => {
    setClearing(true);
    try {
      // Pages and pictures this browser kept of LANDrop: the host tells it to drop them. Settings and identity stay.
      // Browsers honour that only on a secure page, so what's left is measured again and said as it is.
      await fetch(serverBase + routes.clearCache, { cache: "no-store" });
      if (typeof caches !== "undefined") await Promise.all((await caches.keys()).map((key) => caches.delete(key)));
      const left = await estimate();
      onNotice(left === null ? "Cache cleared" : `Cache cleared. This browser now uses about ${formatBytes(left)}`, true);
    } catch {
      onNotice("Couldn't clear the cache. Try again in a moment.");
    } finally {
      setClearing(false);
    }
  };
  return (
    <div className="px-5 py-5">
      <p className="text-[15px]">
        {usage === undefined ? "Measuring…" : usage === null ? "This browser doesn't say how much it keeps." : `This browser uses about ${formatBytes(usage)} for AirVite.`}
      </p>
      <p className="mt-2 text-[13px] text-muted">
        Shared files are kept on the host computer, so only it can delete them. Files you saved to this device are yours and stay where you saved them.
      </p>
      <button onClick={() => void clear()} disabled={clearing} className={`${FILLED_BUTTON} mt-5`}>
        {clearing ? "Clearing…" : "Clear cache"}
      </button>
      <p className="mt-2 text-[13px] text-muted">Pictures load again from the host when you next see them. Your name, chats and settings stay.</p>
    </div>
  );
}

/** True from the frame after it first shows, so what depends on it animates in from where it started. */
function useEntered(): boolean {
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return entered;
}

/** How bars fill as the page opens: quick, then settling, as the phones' (STORAGE_FILL there). */
const FILL_MOTION = "duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none";

/** A bar of several parts, uncovered from the left as it first shows. */
function Reveal({ className, label, children }: { className: string; label: string; children: ReactNode }) {
  const entered = useEntered();
  return (
    <div role="img" aria-label={label} className={`${className} transition-[clip-path] ${FILL_MOTION}`} style={{ clipPath: entered ? "inset(0 0 0 0)" : "inset(0 100% 0 0)" }}>
      {children}
    </div>
  );
}

/** A bar's fill, growing from empty to `fraction` as it first shows. */
function Fill({ fraction }: { fraction: number }) {
  const entered = useEntered();
  return <span className={`block h-full pill bg-accent-fill transition-[width] ${FILL_MOTION}`} style={{ width: `${entered ? fraction * 100 : 0}%` }} />;
}

/** "42%", or "<1%" for a sliver. */
function share(part: number, total: number): string {
  const pct = (part * 100) / total;
  return pct < 1 ? "<1%" : `${Math.floor(pct)}%`;
}

/**
 * One way to free space, as its own card: what it does, and what it would free in a pill on the right (the size alone
 * for one that only leads elsewhere). Dimmed when there's nothing to free.
 */
function FreeCard({ icon, tint, title, hint, size, disabled, opens, onClick }: { icon: ReactNode; tint: string; title: string; hint: string; size: number; disabled?: boolean; opens?: boolean; onClick: () => void }) {
  return (
    <div className={CARD}>
      <button onClick={onClick} disabled={disabled} className="flex w-full items-center px-4 py-3.5 text-left transition-colors hover:bg-hover disabled:opacity-50 disabled:hover:bg-transparent">
        <TileIcon icon={icon} tint={tint} />
        <span className="ml-3.5 min-w-0 flex-1">
          <span className="block text-[15.5px] font-semibold">{title}</span>
          <span className="block text-[13.5px] leading-[19px] text-muted">{hint}</span>
        </span>
        {opens ? (
          <>
            <span className="ml-3 shrink-0 text-[14px] tabular-nums text-muted">{formatBytes(size)}</span>
            <span className="ml-1.5 shrink-0 -rotate-90 text-muted">
              <ChevronIcon size={18} />
            </span>
          </>
        ) : !disabled ? (
          <span className="ml-3 shrink-0 pill bg-chip-on px-3 py-1.5 text-[13px] font-semibold text-chip-on-ink">Frees {formatBytes(size)}</span>
        ) : (
          <span className="ml-3 shrink-0 text-[14px] tabular-nums text-muted">{formatBytes(size)}</span>
        )}
      </button>
    </div>
  );
}

/** A row that deletes for good: its icon and name in the danger colour, a few words under it. */
function DangerRow({ icon, title, hint, onClick }: { icon: ReactNode; title: string; hint: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center px-4 py-3.5 text-left transition-colors hover:bg-hover">
      <TileIcon icon={icon} tint="var(--danger)" />
      <span className="ml-3.5 min-w-0 flex-1">
        <span className="block text-[15.5px] font-semibold text-danger">{title}</span>
        <span className="block text-[13.5px] leading-[19px] text-muted">{hint}</span>
      </span>
    </button>
  );
}

/** Says exactly what will happen before anything is deleted; the button waits while it runs. */
function Confirm({ ask, onClose, onNotice }: { ask: Ask; onClose: () => void; onNotice: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      // Only in the desktop app: a plain browser isn't asked. Backing out leaves the sheet open, to try again or cancel.
      const not = ask.owner ? await window.landrop?.storage?.confirmDelete?.() : undefined;
      if (not === "cancelled") return setBusy(false);
      if (not === "failed") throw new Error("Couldn't check it's you, so nothing was deleted. Try again.");
      await ask.run();
      onClose();
    } catch (err) {
      onNotice((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <Sheet labelledBy="storage-confirm-title" onClose={busy ? () => {} : onClose}>
      <div className="px-6 pt-3">
        <h2 id="storage-confirm-title" className="text-[20px] font-medium">
          {ask.title}
        </h2>
        <p className="mt-3 text-[14px] text-muted">{ask.body}</p>
        <div className="mt-6 flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className={TEXT_BUTTON} autoFocus>
            Cancel
          </button>
          <button onClick={() => void go()} disabled={busy} className={`${FILLED_BUTTON} bg-danger !text-panel`}>
            {busy ? "Working…" : ask.action}
          </button>
        </div>
      </div>
    </Sheet>
  );
}

/**
 * The first measuring, before this window had any numbers: the page's shape in grey with a soft light sweeping across
 * it, as the phone's, so the real page takes its place unmoved. The files counted so far are said for screen readers.
 */
function StorageShimmer({ scanned }: { scanned?: number }) {
  const block = (w: string, h: string) => <i className={`shimmer block rounded-lg bg-field ${h}`} style={{ width: w }} />;
  return (
    <div role="status" aria-label={`Measuring${scanned ? `, ${scanned.toLocaleString()} files so far` : ""}`} className="px-3.5 pt-1">
      <div className="flex flex-col gap-2.5 bg-panel p-5 sq-18">
        {block("30%", "h-3")}
        {block("50%", "h-7")}
        <span className="h-1.5" />
        {block("100%", "h-3.5")}
      </div>
      <div className="mt-4 flex flex-col gap-[18px] bg-panel p-5 sq-18">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex items-center gap-3.5">
            <i className="block size-9 shrink-0 rounded-[10px] bg-field" />
            <div className="flex flex-1 flex-col gap-2">
              {block(`${55 - i * 6}%`, "h-3")}
              {block("30%", "h-2.5")}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
