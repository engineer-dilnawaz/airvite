"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  STORAGE_CAP_CHOICES,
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
import { BackIcon, ChatsIcon, ChevronIcon, ClipboardIcon, FILLED_BUTTON, FileIcon, ICON_BUTTON, ImageIcon, RestartIcon, SHEET_ITEM, Sheet, Spinner, StorageIcon, TEXT_BUTTON, TickIcon, TrashIcon, UserIcon, WifiIcon, formatBytes } from "./ui";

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
  onOpenClipboard: () => void;
  onNotice: (text: string, done?: boolean) => void;
}) {
  return props.isHost ? <HostStorage {...props} /> : <BrowserStorage serverBase={props.serverBase} onNotice={props.onNotice} />;
}

function HostStorage({ api, scanned, chatTitle, chatAvatar, onOpenClipboard, onNotice }: Parameters<typeof StoragePage>[0]) {
  const bridge = typeof window === "undefined" ? undefined : window.landrop?.storage;
  const [report, setReport] = useState<StorageReport>();
  const [local, setLocal] = useState<{ clipboard: number; cache: number }>();
  const [openChat, setOpenChat] = useState<string>();
  const [ask, setAsk] = useState<Ask>();
  const [pickingAge, setPickingAge] = useState(false);

  const load = () => {
    api<StorageReport>(routes.storage, "GET").then(setReport, (err: Error) => onNotice(err.message));
    void bridge?.get().then(setLocal);
  };
  const measure = () => {
    setReport(undefined);
    load();
  };
  useEffect(load, []);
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
    return <ChatFiles chatId={openChat} title={chatTitle(openChat)} api={api} onBack={() => setOpenChat(undefined)} onRemoved={removed} onNotice={onNotice} />;
  }
  if (!report) {
    return (
      <div className="flex items-center gap-3 px-5 py-8 text-[15px] text-muted" role="status">
        <Spinner size={16} />
        Measuring{scanned ? ` · ${scanned.toLocaleString()} files so far` : "…"}
      </div>
    );
  }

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
            ? `Chats and files kept for ${report.otherNetworks.count} ${report.otherNetworks.count === 1 ? "network" : "networks"} this computer isn't on now`
            : "Only this Wi-Fi's data is kept"
        }
        size={report.otherNetworks.bytes}
        disabled={!report.otherNetworks.count}
        onClick={() =>
          setAsk({
            title: `Delete data from ${report.otherNetworks.count} other ${report.otherNetworks.count === 1 ? "network" : "networks"} (${formatBytes(report.otherNetworks.bytes)})?`,
            body: "Their chats and files are deleted from this computer. If you go back to one of those Wi-Fi networks, it starts empty. This can't be undone.",
            action: "Delete",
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
  const [open, setOpen] = useState(false);
  const save = (cap: StorageCap) => api<PairedSettings>(routes.pairedSettings, "PUT", { storageCap: cap }).then(onChanged);
  const choose = (cap: StorageCap) => {
    setOpen(false);
    if (cap === kept.cap) return;
    const removes = kept.removes.find((r) => r.cap === cap);
    if (!removes?.files) return void save(cap).catch((err: Error) => onNotice(err.message));
    const files = `${removes.files.toLocaleString()} ${removes.files === 1 ? "file" : "files"}`;
    onAsk({
      title: `Remove ${files} (${formatBytes(removes.bytes)})?`,
      body: `To keep at most ${storageCapLabel(cap)}, the oldest photos, videos and zips you received are removed now. Their messages stay and say Removed to save space. This can't be undone.`,
      action: "Remove",
      run: () => save(cap),
    });
  };
  const hint = `${formatBytes(kept.bytes)} kept from others`;
  return (
    <div className={CARD}>
      {/* The whole card is the button, its bar included, so all of it lights up under the pointer. */}
      <button onClick={() => setOpen(true)} className="group block w-full text-left transition-colors hover:bg-hover">
        <span className="flex items-center px-[18px] py-3.5">
          <TileIcon icon={<StorageIcon size={20} />} tint="#0891b2" size={40} />
          <span className="ml-3.5 min-w-0 flex-1">
            <span className="block text-[16px] font-semibold">Keep at most</span>
            <span className="mt-0.5 block text-[13px] leading-[17px] text-muted">{hint}</span>
          </span>
          <span className="ml-2.5 shrink-0 pill bg-chip-on px-3 py-1.5 text-[13px] font-bold text-chip-on-ink">{storageCapLabel(kept.cap)}</span>
          <span className="ml-1 shrink-0 -rotate-90 text-muted">
            <ChevronIcon size={18} />
          </span>
        </span>
        {kept.cap > 0 && (
          <span className={`mb-4 ml-[72px] mr-[18px] block h-1.5 overflow-hidden pill ${TRACK}`} role="img" aria-label="Kept from others, of the limit">
            {kept.bytes > 0 && <Fill fraction={Math.min(1, Math.max(0.02, kept.bytes / kept.cap))} />}
          </span>
        )}
      </button>
      {open && (
        <Sheet label="Keep at most" onClose={() => setOpen(false)}>
          <div className="px-6 pb-2 pt-2">
            <h2 className="text-[17px] font-medium">Keep at most</h2>
            <p className="mt-1 text-[14px] text-muted">{hint}</p>
          </div>
          <div className="flex flex-col gap-1 px-3 pb-2">
            {STORAGE_CAP_CHOICES.map((cap) => {
              const on = cap === kept.cap;
              return (
                <button
                  key={cap}
                  onClick={() => choose(cap)}
                  className={`group flex w-full items-center sq-18 px-4 py-3.5 text-left transition-colors ${on ? "bg-chip-on" : "hover:bg-hover"}`}
                >
                  <span className={`min-w-0 flex-1 text-[16px] ${on ? "font-bold text-chip-on-ink" : "font-medium"}`}>{storageCapLabel(cap)}</span>
                  <span className={`flex size-6 shrink-0 items-center justify-center rounded-full ${on ? "bg-accent-fill text-white" : TRACK}`}>
                    {on && <TickIcon />}
                  </span>
                </button>
              );
            })}
          </div>
        </Sheet>
      )}
    </div>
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
  onBack,
  onRemoved,
  onNotice,
}: {
  chatId: string;
  title: string;
  api: Api;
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
        <ul>
          {files.map((f) => (
            <li key={f.messageId}>
              <label className="flex cursor-pointer items-center gap-4 px-5 py-2.5 hover:bg-hover">
                <input type="checkbox" checked={picked.has(f.messageId)} onChange={() => toggle(f.messageId)} className="size-5 shrink-0 accent-(--color-accent)" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px]">{f.name}</span>
                  <span className="block text-[13px] text-muted">{new Date(f.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</span>
                </span>
                <span className="shrink-0 text-[14px] tabular-nums text-muted">{formatBytes(f.size)}</span>
              </label>
            </li>
          ))}
        </ul>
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

/** The phones' Card: a rounded panel 16 in from the sides. */
const CARD = "mx-4 my-1.5 overflow-hidden sq-22 bg-bar";

/** The phones' GroupLabel: small capitals over a card. */
function GroupLabel({ children }: { children: ReactNode }) {
  return <h3 className="px-6 pb-2 pt-5 text-[11px] font-semibold uppercase tracking-[0.8px] text-muted">{children}</h3>;
}

/** The phones' InfoDivider, between rows in a card. */
function Divider() {
  return <div aria-hidden className="ml-[18px] h-[0.5px] bg-muted/20" />;
}

/** The phones' TileIcon: the icon in its colour on a soft wash of it, lighter in dark mode. */
function TileIcon({ icon, tint, size = 44 }: { icon: ReactNode; tint: string; size?: number }) {
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center text-(--tile) dark:text-[color-mix(in_srgb,var(--tile)_65%,white)] ${size === 44 ? "sq-14" : "sq-13"}`}
      style={{ width: size, height: size, "--tile": tint, background: "color-mix(in srgb, currentColor 14%, transparent)" } as React.CSSProperties}
    >
      {icon}
    </span>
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

/** A bar's empty track, or a choice's empty circle: the field colour, a shade darker while its row is under the pointer, whose hover is that colour. */
const TRACK = "bg-field transition-colors group-hover:bg-panel";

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
