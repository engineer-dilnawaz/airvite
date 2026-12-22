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
import { RadioSetting } from "./settings";
import { TOAST_AFTER_RELOAD_KEY, clearBrowserContent } from "./fresh-start";
import { BackIcon, FILLED_BUTTON, ICON_BUTTON, Sheet, Spinner, TEXT_BUTTON, formatBytes } from "./ui";

type Api = <T>(path: string, method: string, body?: unknown) => Promise<T>;

/** The bar's parts, in order. Their colours are only fills: every word beside them stays in the page's own text colours. */
const PARTS = [
  { key: "photosVideos", label: "Photos & videos", color: "var(--accent-fill)" },
  { key: "documents", label: "Documents & other files", color: "#6366f1" },
  { key: "chats", label: "Chats", color: "#f59e0b" },
  { key: "clipboard", label: "Clipboard", color: "#ec4899" },
  { key: "profilePhotos", label: "Profile photos", color: "#14b8a6" },
  { key: "cache", label: "Cache", color: "var(--muted)" },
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
  onOpenClipboard: () => void;
  onNotice: (text: string, done?: boolean) => void;
}) {
  return props.isHost ? <HostStorage {...props} /> : <BrowserStorage serverBase={props.serverBase} onNotice={props.onNotice} />;
}

function HostStorage({ api, scanned, chatTitle, onOpenClipboard, onNotice }: Parameters<typeof StoragePage>[0]) {
  const bridge = typeof window === "undefined" ? undefined : window.landrop?.storage;
  const [report, setReport] = useState<StorageReport>();
  const [local, setLocal] = useState<{ clipboard: number; cache: number }>();
  const [openChat, setOpenChat] = useState<string>();
  const [ask, setAsk] = useState<Ask>();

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

  const sizes: Record<Part, number | undefined> = { ...report, clipboard: local?.clipboard, cache: local?.cache };
  const parts = PARTS.filter((p) => sizes[p.key] !== undefined);
  const total = parts.reduce((n, p) => n + sizes[p.key]!, 0);
  return (
    <div className="px-5 py-5">
      <p className="text-[28px] font-semibold tabular-nums">{formatBytes(total)}</p>
      <p className="text-[13px] text-muted">used by AirVite on this computer, for this Wi-Fi</p>
      <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-field" role="img" aria-label="Storage by kind">
        {parts.map((p) => (
          <span key={p.key} style={{ width: `${total ? (sizes[p.key]! / total) * 100 : 0}%`, background: p.color }} />
        ))}
      </div>
      <ul className="mt-4 grid gap-2 text-[14px]">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-3">
            <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: p.color }} />
            <span className="flex-1">{p.label}</span>
            <span className="tabular-nums text-muted">{formatBytes(sizes[p.key]!)}</span>
          </li>
        ))}
      </ul>

      {report.kept && <KeepAtMost kept={report.kept} api={api} onAsk={setAsk} onChanged={measure} onNotice={onNotice} />}

      <Heading>Chats</Heading>
      {report.byChat.length === 0 ? (
        <p className="text-[14px] text-muted">No files are stored for your chats.</p>
      ) : (
        <div className="-mx-5">
          {report.byChat.map((c) => (
            <Row key={c.chatId} onClick={() => setOpenChat(c.chatId)} title={chatTitle(c.chatId)} hint={`${c.files.toLocaleString()} ${c.files === 1 ? "file" : "files"}`} size={c.bytes} />
          ))}
        </div>
      )}

      <Heading>Free up space</Heading>
      <div className="-mx-5">
        {bridge && local && (
          <Row
            title="Clear cache"
            hint="Safe: nothing is lost, AirVite just loads a little slower once"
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
        {report.olderThan.map((o) => {
          const { removable } = o;
          // One press removes at most MAX_STORAGE_REMOVE, the oldest first; the confirmation says exactly which.
          const some = removable.files < o.files;
          const files = (n: number) => `${n.toLocaleString()} ${n === 1 ? "file" : "files"}`;
          return (
            <Row
              key={o.days}
              title={`Delete files older than ${o.days} days`}
              hint={o.files ? `${files(o.files)}, for everyone` : "None that old"}
              size={o.bytes}
              disabled={!o.files}
              onClick={() =>
                setAsk({
                  title: some
                    ? `Delete the oldest ${files(removable.files)} of ${o.files.toLocaleString()} (${formatBytes(removable.bytes)}) for everyone?`
                    : `Delete ${files(o.files)} (${formatBytes(o.bytes)}) for everyone?`,
                  body: `${some ? `The oldest ${files(removable.files)} sent more than ${o.days} days ago are` : `Every file sent more than ${o.days} days ago is`} removed from every device's chats. The messages stay and say the file was removed. This can't be undone.${some ? " Run it again for the rest." : ""}`,
                  action: "Delete for everyone",
                  run: () => removeOlder(o.days),
                })
              }
            />
          );
        })}
        <Row
          title="Delete other Wi-Fi networks' data"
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
        {local && <Row title="Clipboard history" hint="Clear it in Clipboard settings" size={local.clipboard} onClick={onOpenClipboard} />}
      </div>

      {/* Clearing at once, this computer's copy only: each confirmed in the sheet below, then by the computer's owner
          (Touch ID, the password or Windows Hello), which the app asks for itself. Only the app's own window has the
          bridge, so a guest's browser never shows these. */}
      {bridge?.clearLounge && bridge.clearContent && (
        <>
          <Heading>Clear content</Heading>
          <div className="-mx-5">
            <DangerRow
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
            <DangerRow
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
      {ask && <Confirm ask={ask} onClose={() => setAsk(undefined)} onNotice={onNotice} />}
    </div>
  );
}

/**
 * Keep at most: how much of the photos, videos and zips received from others this computer keeps. A lower limit
 * applies at once, so it first says how many files that removes.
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
  return (
    <>
      <Heading>Keep at most</Heading>
      <p className="text-[14px] tabular-nums">
        {kept.cap ? `${formatBytes(kept.bytes)} of ${storageCapLabel(kept.cap)} kept from others` : `${formatBytes(kept.bytes)} kept from others`}
      </p>
      {kept.cap > 0 && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-field" role="img" aria-label="Kept from others, of the limit">
          <span className="block h-full bg-accent-fill" style={{ width: `${Math.min(100, (kept.bytes / kept.cap) * 100)}%` }} />
        </div>
      )}
      <RadioSetting
        id="storage-cap"
        title="Photos, videos and zips from others"
        options={STORAGE_CAP_CHOICES.map(
          (cap) => [String(cap), storageCapLabel(cap), cap ? "Over this, the oldest are removed first." : "Keep every one."] as const,
        )}
        value={String(kept.cap)}
        onChange={(v) => choose(Number(v) as StorageCap)}
        info={
          <>
            <p>Only photos, videos and zip files someone else sent you count, not the ones you sent. Pinned messages&apos; files are always kept.</p>
            <p>When a new one goes over the limit, the oldest are removed and their messages say Removed to save space. A file bigger than the whole limit isn&apos;t kept.</p>
            <p>
              In chats on this computer&apos;s AirVite its copy is the only one, so a removed file goes for everyone in that chat. A Wi-Fi Lounge file can be
              fetched again while its sender still shares it.
            </p>
          </>
        }
      />
    </>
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

function Heading({ children }: { children: ReactNode }) {
  return <h3 className="mb-1 mt-8 text-[13px] font-semibold uppercase tracking-wide text-muted">{children}</h3>;
}

function Row({ title, hint, size, disabled, onClick }: { title: string; hint: string; size: number; disabled?: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} disabled={disabled} className="flex w-full items-center gap-4 px-5 py-3 text-left hover:bg-hover disabled:opacity-50 disabled:hover:bg-transparent">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px]">{title}</span>
        <span className="block text-[13px] text-muted">{hint}</span>
      </span>
      <span className="shrink-0 text-[14px] tabular-nums text-muted">{formatBytes(size)}</span>
    </button>
  );
}

/** A row that deletes for good: its name in the danger colour, a few words under it. */
function DangerRow({ title, hint, onClick }: { title: string; hint: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-4 px-5 py-3 text-left hover:bg-hover">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium text-danger">{title}</span>
        <span className="block text-[13px] text-muted">{hint}</span>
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
