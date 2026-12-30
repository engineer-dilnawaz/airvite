"use client";

import { EmptyState } from "./empty-state";
import type { BluetoothState, GuestInvite, KnownDevice, NetworkDevice, NetworkDeviceKind } from "@landrop/protocol";
import { ChatAvatar, SearchField, nameMatches } from "./chat-list";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { shareableLinks } from "./join-dialog";
import { SplashMark } from "./guest/splash-mark";
import { MAX_DEVICE_NAME_LENGTH, guestChatId, pairChatId } from "@landrop/protocol";
import { ChevronIcon, ComputerIcon, CopyIcon, copyText, DevicesIcon, EditIcon, FILLED_BUTTON, flashRow, ICON_BUTTON, PhoneIcon, PlusIcon, Segmented, SHEET_ITEM, ShareIcon, Sheet, Spinner, TEXT_BUTTON, TickIcon, UserIcon, WifiIcon } from "./ui";

export interface PickableDevice {
  /** The private chat with this device. */
  chatId: string;
  name: string;
  online: boolean;
  /** "online" or "last seen …". */
  status: string;
  /** Every LANDrop identity shown as this one device (its browsers). */
  deviceIds: string[];
}

/**
 * Every device that has joined LANDrop, to start a private chat with, like WhatsApp's "New chat".
 * Devices that are offline can still be messaged: the host keeps the messages until they're back.
 */
export function DevicePicker({
  devices,
  network,
  onPick,
  onInvite,
  onPair,
  paired,
  onUnpair,
  onRescan,
  localNetworkBlocked,
  bluetooth,
  onBluetoothOn,
  scanning,
  onMerge,
  onRenameNetwork,
  networkAddresses,
  guestInvite,
  wifiName,
  onWifiNamed,
  host = false,
  focus,
  onFocused,
  onShareLinks,
  onRestore,
}: {
  /**
   * Those on the same AirVite as this window: on the host's own window, the guests that joined it in a browser by its
   * QR code or link (and phones it passes chats on to); on a guest's, the host and the other guests.
   */
  devices: PickableDevice[];
  /** This is the host's own window: the devices above are its guests. */
  host?: boolean;
  /** Everything else on the Wi-Fi, from the host's last scan; undefined before the first. */
  network: NetworkDevice[] | undefined;
  /** A scan is running now: what's listed stays, and new finds appear below it. */
  scanning?: boolean;
  onPick: (chatId: string) => void;
  onInvite: () => void;
  /** Only on the host's own window: pairs with another laptop's LANDrop, so it shows in the chats from then on. */
  onPair?: (device: { id: string; name: string }) => void;
  /** Laptops already paired with (or unpaired since), by id. */
  /** This laptop's paired devices, by id: shown as Paired (with Unpair) or Unpaired where they're heard. */
  paired?: ReadonlyMap<string, KnownDevice>;
  onUnpair?: (device: KnownDevice) => void;
  onRescan: () => void;
  /** Only on the host's own window: it alone can change the setting. */
  localNetworkBlocked?: boolean;
  /** Only on the host's own window, where it has Bluetooth: asks for what it needs to find paired devices nearby. */
  bluetooth?: BluetoothState;
  onBluetoothOn?: () => void;
  /** Only on the host's own window: marks devices as one when LANDrop can't tell on its own. */
  onMerge?: (deviceIds: string[]) => Promise<void>;
  /** Only on the host's own window: names something on the Wi-Fi; an empty name clears it. */
  onRenameNetwork?: (address: string, name: string) => Promise<void>;
  /** The host's addresses on its networks, for the copy-link button. */
  networkAddresses: () => Promise<string[]>;
  /** Only on the host's own window: a fresh guest invite, which the copy-link button copies. */
  guestInvite?: () => Promise<GuestInvite>;
  /** Only on the host's own window: the Wi-Fi's name, once the app may read it. */
  wifiName?: string;
  /** The app has read the Wi-Fi's name again: the host is asked for it once more. */
  onWifiNamed?: () => void;
  /** A notification about pairing with this device: its row is brought into view and flashes, once it's listed. */
  focus?: { deviceId: string };
  onFocused?: () => void;
  /** Only on the host's own window: opens Share links, from the Share files & text button. */
  onShareLinks?: () => void;
  /** Only on the host's own window: Restore connection, for when paired devices can't be reached. */
  onRestore?: () => void;
}) {
  const [tab, setTab] = useState<"landrop" | "local">("landrop");
  const [search, setSearch] = useState("");
  const q = search.trim();
  /** Chats ticked while picking devices to merge; undefined when not picking. */
  const [merging, setMerging] = useState<string[]>();
  const toggle = (chatId: string) =>
    setMerging((ids) => (ids!.includes(chatId) ? ids!.filter((id) => id !== chatId) : [...ids!, chatId]));
  async function mergePicked() {
    const deviceIds = devices.filter((d) => merging!.includes(d.chatId)).flatMap((d) => d.deviceIds);
    await onMerge!(deviceIds);
    setMerging(undefined);
  }
  // Online first; the status line and avatar dot tell the two apart.
  const found = devices.filter((d) => nameMatches(d.name, q));
  const onLanDrop = [...found.filter((d) => d.online), ...found.filter((d) => !d.online)];
  const { online, away, old } = listDevices(network ?? [], paired, q);
  const listed = online.length + away.length + old.length;
  const [showOld, setShowOld] = useState(false);
  /** The + at the top: the ways to reach someone who isn't found by itself. */
  const [connecting, setConnecting] = useState(false);
  /** No one at all yet: nothing to search, so the search field waits until there is (as on the phones). */
  const nobody = !q && onLanDrop.length === 0 && listed === 0;
  const groupProps = { onPair, paired, onUnpair, chats: devices, onPick };
  // Unfiltered first; a device the Wi-Fi scan hasn't turned up (yet) is waited for until the scan is done.
  useEffect(() => {
    if (!focus) return;
    if (search) return setSearch("");
    if (!showOld && old.some((d) => d.id === focus.deviceId)) return setShowOld(true);
    const row = document.getElementById(`device-${focus.deviceId}`);
    if (row) flashRow(row);
    if (row || !scanning) onFocused?.();
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-16 shrink-0 items-center gap-2 px-2 pt-[env(safe-area-inset-top)] box-content md:box-border md:pt-0">
        <div className="min-w-0 flex-1 pl-3">
          <WifiTitle name={wifiName} onNamed={onWifiNamed} />
        </div>
        <button onClick={() => setConnecting(true)} className={ICON_BUTTON} aria-label="Connect a device" title="Connect a device">
          <PlusIcon />
        </button>
      </header>
      {!nobody && (
        <div className="shrink-0 pb-1">
          <SearchField value={search} onChange={setSearch} placeholder="Search devices" label="Search devices" />
        </div>
      )}
      {/* Hidden for now: only devices on LANDrop are listed. Restore this to bring back "Not on LANDrop".
      <div className="shrink-0 px-3 pb-1">
        <Segmented
          label="devices-title"
          options={[
            ["landrop", "On AirVite"],
            ["local", "Not on AirVite"],
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>
      */}

      <div className={`relative flex-1 overflow-y-auto ${onShareLinks ? "pb-20" : ""}`}>
        {localNetworkBlocked && <LocalNetworkNote />}
        {onBluetoothOn && (bluetooth === "denied" || bluetooth === "off") && <BluetoothNote state={bluetooth} onTurnOn={onBluetoothOn} />}
        {onRestore && away.length > 0 && (
          <div className="mx-3 mt-3 flex items-center gap-3 rounded-2xl bg-field px-4 py-3">
            <p className="min-w-0 flex-1 text-[13.5px] text-muted">A paired device can&rsquo;t be reached? Find it again and send what&rsquo;s waiting.</p>
            <button
              onClick={onRestore}
              className="shrink-0 rounded-lg bg-accent-fill px-3 py-1.5 text-[13.5px] font-medium text-white transition-[filter] hover:brightness-110 active:scale-95"
            >
              Restore connection
            </button>
          </div>
        )}
        {tab === "landrop" ? (
          <>
            <DeviceGroup title="Online" rows={online} loading={network === undefined || !!scanning} {...groupProps} />
            <DeviceGroup title="Offline" rows={away.map((d) => ({ paired: d }))} {...groupProps} />
            {/* A search opens the fold, so what it found is in view. */}
            <DeviceGroup title="Not seen lately" rows={old.map((d) => ({ paired: d }))} open={showOld || !!q} onToggle={q ? undefined : () => setShowOld(!showOld)} {...groupProps} />
            <DeviceSection
              title={host ? "Guests" : "On the same AirVite"}
              devices={onLanDrop}
              onPick={merging ? toggle : onPick}
              selected={merging}
              action={
                onMerge &&
                onLanDrop.length >= 2 && (
                  <button
                    onClick={() => setMerging(merging ? undefined : [])}
                    className="rounded-lg bg-chip-on px-2.5 py-1 text-[12.5px] font-medium text-chip-on-ink transition-[filter] hover:brightness-95 active:scale-95"
                  >
                    {merging ? "Cancel" : "Merge"}
                  </button>
                )
              }
            />
            {merging && (
              <div className="sticky bottom-0 bg-panel px-3 pb-3 pt-2">
                <p className="px-2 pb-2 text-[13px] text-muted">Tick the entries that are the same phone or computer, for example its different browsers.</p>
                <button
                  onClick={() => void mergePicked()}
                  disabled={merging.length < 2}
                  className="w-full rounded-xl bg-accent-fill py-2.5 text-[14.5px] font-medium text-white transition-transform active:scale-[0.99] disabled:opacity-50"
                >
                  {merging.length < 2 ? "Pick at least two" : `Show these ${merging.length.toLocaleString()} as one device`}
                </button>
              </div>
            )}
            {q && onLanDrop.length === 0 && listed === 0 && (
              <EmptyState kind="search" title="No devices found">
                Nothing matches “{q}”. Try a different name.
              </EmptyState>
            )}
            {nobody && network !== undefined && !scanning && <NoOneNearby onInvite={onInvite} />}
          </>
        ) : (
          <NetworkSection devices={network?.filter((d) => !d.landrop)} onInvite={onInvite} onRescan={onRescan} onRename={onRenameNetwork} />
        )}
      </div>
      {/* Share link, the way to hand files and text to anyone here: always in reach, at the panel's foot. */}
      {onShareLinks && (
        <div className="pointer-events-none relative h-0">
          <button
            onClick={onShareLinks}
            className="pointer-events-auto absolute bottom-4 right-4 flex h-[52px] items-center gap-2 bg-accent-fill px-[18px] text-[15px] font-semibold text-white transition-[filter,scale] sq-18 hover:brightness-105 active:scale-[0.97]"
          >
            <ShareIcon size={22} />
            Share files &amp; text
          </button>
        </div>
      )}
      {connecting && (
        <Sheet label="Connect" onClose={() => setConnecting(false)}>
          <h2 className="px-6 pb-2 pt-3 text-[20px] font-medium">Connect</h2>
          <button
            onClick={() => {
              setConnecting(false);
              onInvite();
            }}
            className={SHEET_ITEM}
          >
            <UserIcon size={22} />
            <span>
              <span className="block">Invite a guest</span>
              <span className="block text-[13px] text-muted">Chat with someone&apos;s phone browser, no app needed</span>
            </span>
          </button>
          <CopyLinkRow networkAddresses={networkAddresses} guestInvite={guestInvite} />
        </Sheet>
      )}
    </div>
  );
}

/**
 * No one here yet: devices go slowly round AirVite's name (the splash's), steadily and upright, while it keeps looking (still for
 * people who ask for less motion), with what to do on the other device and a guest invite for one without the app.
 * As the phones' Devices.
 */
function NoOneNearby({ onInvite }: { onInvite: () => void }) {
  const around = [ComputerIcon, PhoneIcon, DevicesIcon, PhoneIcon];
  return (
    <div className="flex flex-col items-center px-6 pt-8 text-center">
      <div className="relative size-[230px]">
        <div className="devices-orbit absolute inset-0">
          {around.map((Icon, i) => (
            <span key={i} className="absolute left-1/2 top-1/2 size-0" style={{ transform: `rotate(${i * 90}deg) translateY(-98px)` }}>
              <span className="devices-orbit-upright absolute -left-[13px] -top-[13px] flex size-[26px] items-center justify-center text-accent/45" style={{ "--a": `${i * 90}deg` } as CSSProperties}>
                <Icon size={26} />
              </span>
            </span>
          ))}
        </div>
        <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          <SplashMark width={104} />
        </span>
      </div>
      <p className="mt-5 text-[18px] font-semibold">No one nearby yet</p>
      <p className="mt-1.5 max-w-[280px] text-[13.5px] leading-normal text-muted">Devices with AirVite open on this Wi-Fi appear here on their own.</p>
      <ol className="mt-5 flex w-full max-w-[300px] flex-col gap-2.5 text-left text-[13.5px]">
        {["Open AirVite on the other phone or laptop", "Make sure it’s on the same Wi-Fi"].map((step, i) => (
          <li key={i} className="flex items-center gap-3">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent/12 text-[12px] font-semibold text-accent">{i + 1}</span>
            {step}
          </li>
        ))}
      </ol>
      <button onClick={onInvite} className="mt-4 rounded-full px-3 py-2 text-[14px] font-semibold text-accent transition-colors hover:bg-hover">
        No app on it? Invite them as a guest →
      </button>
    </div>
  );
}

function SectionTitle({
  children,
  count,
  loading,
  action,
  open,
  onToggle,
}: {
  children: ReactNode;
  count?: number;
  /** Still looking: the count shimmers in its place and the section can't be folded yet. */
  loading?: boolean;
  action?: ReactNode;
  /** With `onToggle`, the title folds its section away and back. */
  open?: boolean;
  onToggle?: () => void;
}) {
  const label = (
    <>
      {children}
      {loading ? (
        <span aria-hidden className="shimmer inline-block h-[1.5em] w-[1.6em] rounded-md bg-field" />
      ) : (
        count !== undefined && <span className="rounded-md bg-field px-1.5 tabular-nums">{count.toLocaleString()}</span>
      )}
    </>
  );
  return (
    <div className="flex items-center gap-2 px-5 pb-1.5 pt-5">
      <h2 className="flex flex-1 items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
        {onToggle ? (
          <button
            onClick={onToggle}
            aria-expanded={open}
            disabled={loading}
            className="-mx-1 flex items-center gap-2 rounded-md px-1 uppercase hover:text-foreground disabled:hover:text-muted"
          >
            {label}
            <span aria-hidden className={`transition-transform ${open ? "" : "-rotate-90"}`}>
              <ChevronIcon size={14} />
            </span>
          </button>
        ) : (
          label
        )}
      </h2>
      {open !== false && action}
    </div>
  );
}

function DeviceSection({
  title,
  devices,
  onPick,
  action,
  selected,
}: {
  title: string;
  devices: PickableDevice[];
  onPick: (chatId: string) => void;
  action?: ReactNode;
  /** While picking devices to merge: the ones ticked so far. */
  selected?: string[];
}) {
  const [open, setOpen] = useState(true);
  if (!devices.length) return null;
  return (
    <section aria-label={title}>
      <SectionTitle count={devices.length} action={action} open={open} onToggle={() => setOpen(!open)}>
        {title}
      </SectionTitle>
      <ul className="px-2" hidden={!open}>
        {devices.map((d) => (
          <li key={d.chatId}>
            <button
              onClick={() => onPick(d.chatId)}
              aria-pressed={selected ? selected.includes(d.chatId) : undefined}
              className="flex h-[68px] w-full items-center gap-3.5 rounded-2xl px-3 text-left transition-colors hover:bg-hover active:bg-field"
            >
              <ChatAvatar chat={{ id: d.chatId, title: d.name, kind: "private", online: d.online }} />
              <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                <p className="truncate text-[15.5px] font-medium">{d.name}</p>
                <p className="truncate text-[13.5px] text-muted">{d.status}</p>
              </div>
              {selected &&
                (selected.includes(d.chatId) ? (
                  <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-fill text-white">
                    <TickIcon />
                  </span>
                ) : (
                  // A ring in the muted text colour stays visible on the row's hover and pressed tones alike.
                  <svg aria-hidden viewBox="0 0 24 24" className="size-6 shrink-0 text-muted">
                    <circle cx="12" cy="12" r="10.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
                  </svg>
                ))}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Paired devices not heard from for this long go under Not seen lately, folded, as on the phone. */
const NOT_SEEN_LATELY_MS = 2 * 24 * 60 * 60_000;

/** A row of the device list: a paired device, or one found on the Wi-Fi running its own AirVite. */
type Listed = { paired: KnownDevice } | { seen: NetworkDevice };
const listedName = (r: Listed) => ("paired" in r ? r.paired.name : r.seen.landrop!.name).toLowerCase();
const listedId = (r: Listed) => ("paired" in r ? r.paired.id : (r.seen.landrop!.id ?? r.seen.address));

/**
 * The devices, in one list as on the phone: Online (paired ones here now, and others on the Wi-Fi running their own
 * AirVite, tagged "not on AirVite", by name), then Offline (paired, last seen first), then Not seen lately, folded.
 * Sorted here, where the lists are built, by name then id, so equal names never swap and rows only move when a device
 * comes or goes; the host already waits out a missed beat (PEER_GRACE_MS) before calling one away.
 */
function listDevices(network: NetworkDevice[], paired: ReadonlyMap<string, KnownDevice> | undefined, q: string) {
  const pairedHere = (id?: string) => !!id && !!paired?.get(id) && !paired.get(id)!.unpaired;
  const kept = [...(paired?.values() ?? [])].filter((d) => !d.unpaired && nameMatches(d.name, q));
  const online: Listed[] = [
    ...kept.filter((d) => d.here).map((d) => ({ paired: d })),
    // A paired device found on the Wi-Fi is listed once, as paired; one unpaired since shows as found, to connect again.
    ...network.filter((d) => d.landrop && !pairedHere(d.landrop.id) && nameMatches(d.landrop.name, q)).map((d) => ({ seen: d })),
  ].sort((a, b) => {
    const [x, y] = [listedName(a), listedName(b)];
    return x < y ? -1 : x > y ? 1 : listedId(a) < listedId(b) ? -1 : listedId(a) > listedId(b) ? 1 : 0;
  });
  const gone = kept.filter((d) => !d.here).sort((a, b) => b.lastSeen - a.lastSeen);
  const lately = Date.now() - NOT_SEEN_LATELY_MS;
  return { online, away: gone.filter((d) => d.lastSeen >= lately), old: gone.filter((d) => d.lastSeen < lately) };
}

/**
 * One group of the device list. From the host's own window, Connect pairs with a device found on the Wi-Fi, so the two
 * chat from then on; elsewhere Join opens theirs, as their QR code would. A paired device's row opens its chat.
 */
function DeviceGroup({
  title,
  rows,
  loading,
  open,
  onToggle,
  onPair,
  paired,
  onUnpair,
  chats,
  onPick,
}: {
  title: string;
  rows: Listed[];
  /** The Wi-Fi is still being searched: placeholders shaped like the rows, so nothing moves when they come. */
  loading?: boolean;
  /** With `onToggle`, folded away until opened, as Not seen lately is. */
  open?: boolean;
  onToggle?: () => void;
  /** The devices this one can already message: a phone the laptop passes messages to opens its chat from here. */
  chats: PickableDevice[];
  onPick: (chatId: string) => void;
  onPair?: (device: { id: string; name: string }) => void;
  paired?: ReadonlyMap<string, KnownDevice>;
  onUnpair?: (device: KnownDevice) => void;
}) {
  if (!rows.length && !loading) return null;
  return (
    <section aria-label={title} aria-busy={loading}>
      <SectionTitle count={rows.length} loading={loading && !rows.length} open={onToggle ? open : undefined} onToggle={onToggle}>
        {title}
      </SectionTitle>
      <ul className="px-2" hidden={!!onToggle && !open}>
        {rows.map((r) => {
          let row: { name: string; id?: string; online: boolean; connecting?: boolean; status: string; tag?: string; pairedDevice?: KnownDevice; url?: string; chat?: PickableDevice; phone?: boolean };
          if ("paired" in r) {
            const d = r.paired;
            const connecting = !d.here && d.state === "reaching";
            row = { name: d.name, id: d.id, online: !!d.here, connecting, status: d.here ? "Paired · online" : connecting ? "Paired · connecting…" : "Paired · offline", pairedDevice: d };
          } else {
            const { name, url, id } = r.seen.landrop!;
            const known = id ? paired?.get(id) : undefined;
            // A phone runs the app, with no page for a browser to open: it's messaged through this laptop once they're
            // paired, so Join would only open a blank page.
            const phone = r.seen.kind === "phone" && !onPair;
            const chat = phone && id ? chats.find((c) => c.deviceIds.includes(id)) : undefined;
            const status = phone && !chat ? "Pair it with this laptop to talk here" : known ? "Unpaired" : "Available";
            row = { name, id, online: true, status, tag: known ? undefined : "not on AirVite", url, chat, phone };
          }
          const { name, id, online, connecting, status, tag, pairedDevice, url, chat, phone } = row;
          // It runs LANDrop, so it has a face: the same one its chat shows. The plain icon is for what doesn't.
          const face = (
            <>
              {id ? (
                <ChatAvatar chat={{ id: pairChatId(id), title: name, kind: "private", online, connecting, offline: !online && !connecting }} />
              ) : (
                <span aria-hidden className="flex size-[49px] shrink-0 items-center justify-center rounded-full bg-field text-muted">
                  <DevicesIcon />
                </span>
              )}
              <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                <p className="truncate text-[15.5px] font-medium">{name}</p>
                <p className="flex min-w-0 items-center gap-1.5 text-[13.5px] text-muted">
                  <span className="truncate">{status}</span>
                  {/* Flat: muted on the field tone, 5.2:1 light and 4.9:1 dark. */}
                  {tag && <span className="shrink-0 rounded-full bg-field px-[7px] text-[12px]">{tag}</span>}
                </p>
              </div>
            </>
          );
          return (
            <li
              key={"paired" in r ? `p${r.paired.id}` : r.seen.address + url}
              id={id && `device-${id}`}
              className={`flex h-[68px] items-center gap-3.5 rounded-2xl px-3 transition-colors ${pairedDevice ? "hover:bg-hover active:bg-field" : ""}`}
            >
              {/* A paired device's row opens its chat; Unpair stays its own button. */}
              {pairedDevice ? (
                <button onClick={() => onPick(pairChatId(pairedDevice.id))} aria-label={`Message ${name}`} className="flex h-full min-w-0 flex-1 items-center gap-3.5 text-left">
                  {face}
                </button>
              ) : (
                face
              )}
              {pairedDevice && onUnpair && (
                <button
                  onClick={() => onUnpair(pairedDevice)}
                  aria-label={`Unpair ${name}`}
                  className="shrink-0 rounded-lg bg-danger/10 px-3.5 py-1.5 text-[13.5px] font-medium text-danger transition-colors hover:bg-danger/15 active:scale-95"
                >
                  Unpair
                </button>
              )}
              {chat && (
                <button
                  onClick={() => onPick(chat.chatId)}
                  aria-label={`Message ${name}`}
                  className="shrink-0 rounded-lg bg-chip-on px-3.5 py-1.5 text-[13.5px] font-medium text-chip-on-ink transition-[filter] hover:brightness-95 active:scale-95"
                >
                  Message
                </button>
              )}
              {!pairedDevice && !phone && (
                <button
                  onClick={() => (onPair && id ? onPair({ id, name }) : void window.open(url, "_blank"))}
                  aria-label={onPair && id ? `Connect with ${name}` : `Join ${name}'s AirVite`}
                  className="shrink-0 rounded-lg bg-chip-on px-3.5 py-1.5 text-[13.5px] font-medium text-chip-on-ink transition-[filter] hover:brightness-95 active:scale-95"
                >
                  {onPair && id ? "Connect" : "Join"}
                </button>
              )}
            </li>
          );
        })}
        {/* Two while there's nothing yet; one below what's listed while new ones may still turn up. */}
        {loading && Array.from({ length: rows.length ? 1 : 2 }, (_, i) => <DeviceRowPlaceholder key={i} />)}
      </ul>
    </section>
  );
}

/** A device row's exact shape, shimmering: the same sizes and line heights, so the real row takes its place unmoved. */
/**
 * A browser joining as a guest with only a fresh invite (its saved login lost), while this computer has past guests: is
 * it one of them? As the phone's GuestAskSheet. Only the owner's click gives it a past guest's chat; "No, someone new"
 * lets it in as someone new. Closing this decides nothing: the guest waits, and the question stays in Chats.
 */
export function GuestAskSheet({ past, onAnswer, onClose }: { past: { id: string; name: string; status: string }[]; onAnswer: (guestId?: string) => void; onClose: () => void }) {
  return (
    <Sheet labelledBy="guest-ask-title" onClose={onClose}>
      <div className="px-6 pb-2 pt-2">
        <h2 id="guest-ask-title" className="text-[17px] font-medium">
          A guest is joining
        </h2>
        <p className="mt-1 text-[14px] text-muted">Is this someone you've chatted with before?</p>
      </div>
      <ul className="max-h-[380px] overflow-y-auto px-2">
        {past.map((g) => (
          <li key={g.id}>
            <button onClick={() => onAnswer(g.id)} className="flex h-[68px] w-full items-center gap-3.5 rounded-2xl px-3 text-left transition-colors hover:bg-hover active:bg-field">
              <ChatAvatar chat={{ id: guestChatId(g.id), title: g.name, kind: "private", online: false }} />
              <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                <p className="truncate text-[15.5px] font-medium">{g.name}</p>
                <p className="truncate text-[13.5px] text-muted">{g.status}</p>
              </div>
            </button>
          </li>
        ))}
      </ul>
      <div className="flex justify-end px-4 pt-2">
        <button onClick={() => onAnswer()} className={FILLED_BUTTON}>
          No, someone new
        </button>
      </div>
    </Sheet>
  );
}

function DeviceRowPlaceholder() {
  return (
    <li aria-hidden className="flex h-[68px] items-center gap-3.5 rounded-2xl px-3">
      <span className="shimmer size-[49px] shrink-0 rounded-full bg-field" />
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
        <p className="text-[15.5px] font-medium">
          <span className="shimmer inline-block h-[0.85em] w-[45%] rounded-md bg-field align-middle" />
        </p>
        <p className="text-[13.5px]">
          <span className="shimmer inline-block h-[0.85em] w-[30%] rounded-md bg-field align-middle" />
        </p>
      </div>
      <span className="shimmer shrink-0 rounded-lg bg-field px-3.5 py-1.5 text-[13.5px] font-medium text-transparent">Connect</span>
    </li>
  );
}

/**
 * Shown when the scan found nothing at all, not even the router: macOS Local Network access is off,
 * or the Wi-Fi keeps devices apart. LANDrop then can't find other computers or list what's on the Wi-Fi.
 */

function LocalNetworkNote() {
  return (
    <div className="mx-3 mt-3 rounded-2xl bg-banner px-4 py-3 text-banner-ink">
      <p className="text-[14.5px] font-medium">AirVite can’t see other devices on this Wi-Fi</p>
      <p className="mt-0.5 text-[13.5px]">
        Check that AirVite is turned on in Local Network settings. Some Wi-Fi networks, like guest networks, also keep devices apart.
      </p>
      <button
        onClick={() => window.open("x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork")}
        className="mt-2.5 rounded-lg bg-banner-ink px-3 py-1.5 text-[13.5px] font-medium text-banner transition-[filter] hover:brightness-110 active:scale-95"
      >
        Open Settings
      </button>
    </div>
  );
}

/**
 * Bluetooth finds paired devices nearby where the Wi-Fi hides them. While it isn't allowed (a Mac's Privacy
 * settings), or it's off, this says what it's for and leads to the one click that fixes it.
 */
function BluetoothNote({ state, onTurnOn }: { state: "denied" | "off"; onTurnOn: () => void }) {
  return (
    <div className="mx-3 mt-3 rounded-2xl bg-banner px-4 py-3 text-banner-ink">
      <p className="text-[14.5px] font-medium">{state === "denied" ? "Find your devices on any Wi-Fi" : "Bluetooth is off"}</p>
      <p className="mt-0.5 text-[13.5px]">
        {state === "denied"
          ? "Turn AirVite on in Bluetooth settings, and it finds the devices you've paired with when they're close by, even where the Wi-Fi hides them."
          : "Turn it on, and AirVite finds the devices you've paired with when they're close by, even where the Wi-Fi hides them."}
      </p>
      <button
        onClick={() => (state === "denied" ? window.open("x-apple.systempreferences:com.apple.preference.security?Privacy_Bluetooth") : onTurnOn())}
        className="mt-2.5 rounded-lg bg-banner-ink px-3 py-1.5 text-[13.5px] font-medium text-banner transition-[filter] hover:brightness-110 active:scale-95"
      >
        {state === "denied" ? "Open Settings" : "Turn on"}
      </button>
    </div>
  );
}

/**
 * Copies this LANDrop's link, for someone on another computer to open in a browser. Worked out when Devices opens, so the click copies at once: some browsers only
 * allow copying straight from a click, not after waiting on the network. On this computer's own window it's a guest
 * invite (the same link as the QR code's), made again before it runs out.
 */
function CopyLinkRow({ networkAddresses, guestInvite }: { networkAddresses: () => Promise<string[]>; guestInvite?: () => Promise<GuestInvite> }) {
  const [link, setLink] = useState<string>();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fresh = () =>
      guestInvite!().then(
        (made) => {
          if (cancelled) return;
          setLink(made.url);
          // A minute before it runs out, a new one, so what's copied always still works.
          timer = setTimeout(fresh, Math.max(5_000, made.until - Date.now() - 60_000));
        },
        () => {},
      );
    if (guestInvite) void fresh();
    else
      shareableLinks(networkAddresses).then(
        (links) => !cancelled && setLink(links[0]),
        () => {},
      );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [networkAddresses, guestInvite]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  if (!link) return null;
  return (
    <button onClick={() => copyText(link) && setCopied(true)} className={SHEET_ITEM}>
      <span aria-live="polite" className={copied ? "text-accent" : undefined}>
        {copied ? <TickIcon /> : <CopyIcon size={22} />}
      </span>
      <span>
        <span className="block">{copied ? "Copied" : guestInvite ? "Copy a guest invite link" : "Copy this AirVite’s link"}</span>
        <span className="block text-[13px] text-muted">{guestInvite ? "The same link as the QR code, to send another way" : link.replace(/^https?:\/\//, "")}</span>
      </span>
    </button>
  );
}

/** The host's guess at what each device is; phones and tablets can't be told apart. */
const KIND_LABELS: Record<NetworkDeviceKind, string> = { router: "Router", phone: "Phone or tablet", computer: "Computer" };

/**
 * Devices on the same Wi-Fi that aren't using LANDrop. Nothing can be sent to them until someone
 * opens LANDrop there, so picking one shows the QR code to join.
 */
function NetworkSection({
  devices,
  onInvite,
  onRescan,
  onRename,
}: {
  devices: NetworkDevice[] | undefined;
  onInvite: () => void;
  onRescan: () => void;
  /** Only on the host's own window: its names are kept on the host. */
  onRename?: (address: string, name: string) => Promise<void>;
}) {
  const [naming, setNaming] = useState<NetworkDevice>();
  return (
    <section aria-label="Not on AirVite" aria-busy={!devices}>
      <SectionTitle
        count={devices?.length}
        action={
          devices && (
            <button onClick={onRescan} className="rounded-lg bg-chip-on px-2.5 py-1 text-[12.5px] font-medium text-chip-on-ink transition-[filter] hover:brightness-95 active:scale-95">
              Scan again
            </button>
          )
        }
      >
        Not on AirVite
      </SectionTitle>
      {!devices ? (
        <p className="flex items-center gap-2 px-5 py-2 text-[14px] text-muted">
          <Spinner size={12} />
          Looking for devices on this Wi-Fi…
        </p>
      ) : devices.length === 0 ? (
        <p className="px-5 py-2 text-[14px] text-muted">
          Nothing else found on this Wi-Fi. Phones that are asleep may not answer; wake them and scan again.
        </p>
      ) : (
        <ul className="px-2">
          {devices.map((d) => (
            <li key={d.address} className="flex items-center gap-1">
              <button
                onClick={onInvite}
                className="flex h-[68px] min-w-0 flex-1 items-center gap-3.5 rounded-2xl px-3 text-left transition-colors hover:bg-hover active:bg-field"
              >
                <span aria-hidden className="flex size-[49px] shrink-0 items-center justify-center rounded-full bg-field text-muted">
                  <WifiIcon />
                </span>
                <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                  <p className="truncate text-[15.5px] font-medium">{d.name ?? (d.kind ? KIND_LABELS[d.kind] : d.address)}</p>
                  <p className="truncate text-[13.5px] text-muted">
                    {[d.name && d.kind && KIND_LABELS[d.kind], (d.name || d.kind) && d.address, "tap to invite"].filter(Boolean).join(" · ")}
                  </p>
                </div>
              </button>
              {onRename && (
                <button onClick={() => setNaming(d)} className={ICON_BUTTON} aria-label={`Name ${d.name ?? d.address}`} title="Name this device">
                  <EditIcon />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {naming && onRename && (
        <NameDeviceSheet
          device={naming}
          onSave={async (name) => {
            await onRename(naming.address, name);
            setNaming(undefined);
          }}
          onClose={() => setNaming(undefined)}
        />
      )}
    </section>
  );
}

/** The host's own name for something on the Wi-Fi, for devices that don't announce one. */
function NameDeviceSheet({ device, onSave, onClose }: { device: NetworkDevice; onSave: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState(device.name ?? "");
  const trimmed = name.trim();
  return (
    <Sheet labelledBy="name-device-title" onClose={onClose}>
      <form
        className="px-6 pb-2 pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(trimmed);
        }}
      >
        <h2 id="name-device-title" className="text-[20px] font-medium tracking-tight">
          Name this device
        </h2>
        <p className="mt-1 text-[14px] text-muted">
          {device.address}. The name is kept on this computer and follows the device if its address changes. Leave it empty to show what the device calls itself.
        </p>
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={MAX_DEVICE_NAME_LENGTH}
          aria-label="Device name"
          placeholder={device.kind ? KIND_LABELS[device.kind] : "Device name"}
          className="mt-4 h-11 w-full rounded-xl bg-field px-4 text-[16px] outline-none transition-colors placeholder:text-muted focus:bg-hover select-text [-webkit-user-select:text]"
        />
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={TEXT_BUTTON}>
            Cancel
          </button>
          <button type="submit" className={FILLED_BUTTON}>
            Save
          </button>
        </div>
      </form>
    </Sheet>
  );
}

/**
 * The Devices title. In the LANDrop app on a Mac it says whether this computer is on a Wi-Fi, from its own network
 * state, and its name once macOS lets the app read it (Location access), as on Android. Clicking it asks for that
 * access, opens Location settings if it was turned down, or reads the name again. Elsewhere (a browser, Windows) it
 * stays Devices.
 */
function WifiTitle({ name, onNamed }: { name?: string; onNamed?: () => void }) {
  const network = typeof window === "undefined" ? undefined : window.landrop?.network;
  const wifi = typeof window === "undefined" ? undefined : window.landrop?.wifi;
  const mac = typeof navigator !== "undefined" && navigator.userAgent.includes("Mac");
  const [state, setState] = useState<string>("local");
  const [location, setLocation] = useState<"allowed" | "denied" | "ask" | "off">();
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!network || !mac) return;
    const stop = network.onState(setState);
    void network
      .get()
      .then((now) => now && setState(now))
      .catch(() => {});
    return stop;
  }, [network, mac]);
  useEffect(() => {
    if (!wifi || !mac) return;
    let cancelled = false;
    wifi
      .location()
      .then((answer) => {
        if (cancelled) return;
        setLocation(answer);
        // Allowed in System Settings since: the app read the name again.
        if (answer === "allowed") onNamed?.();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // Asked once each time Devices opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wifi, mac]);
  async function ask() {
    if (!wifi || asking) return;
    setAsking(true);
    try {
      const answer = await wifi.ask();
      setLocation(answer);
      if (answer === "allowed") onNamed?.();
    } catch {
      // Nothing changes: click again to try again.
    } finally {
      setAsking(false);
    }
  }
  if (!network || !mac)
    return (
      <>
        <h1 id="devices-title" className="text-[20px] font-semibold leading-tight tracking-tight">
          Devices
        </h1>
        <p className="truncate text-[13px] text-muted">Pick one to start a private chat</p>
      </>
    );
  const onWifi = state === "local";
  const hint =
    !onWifi || !wifi || name
      ? undefined
      : location === "off"
        ? "Turn on Location Services to show its name"
        : location === "allowed"
          ? undefined
          : "Click to show its name";
  const inner = (
    <>
      <span className={`shrink-0 ${state === "none" ? "text-muted" : "text-chip-on-ink"}`}>
        <WifiIcon />
      </span>
      <span className="min-w-0">
        <h1 id="devices-title" className={`truncate text-[20px] font-semibold leading-tight tracking-tight ${state === "none" ? "" : "text-chip-on-ink"}`}>
          {state === "none" ? "No Wi-Fi" : (onWifi && name) || "Wi-Fi"}
        </h1>
        <span className="block truncate text-[13px] text-muted">
          {state === "none" ? "Join a Wi-Fi to find devices" : state === "switching" ? "Moving to the new Wi-Fi…" : (hint ?? "Pick one to start a private chat")}
        </span>
      </span>
    </>
  );
  // A newer app on a Wi-Fi: the title is a button, pressed in like the others.
  if (wifi && onWifi)
    return (
      <button
        type="button"
        onClick={() => void ask()}
        aria-busy={asking}
        title={name ? "Read the Wi-Fi's name again" : "Show the Wi-Fi's name"}
        className="-ml-2 flex min-w-0 max-w-full items-center gap-2 rounded-xl px-2 py-1 text-left transition hover:bg-hover active:scale-[0.98] active:bg-hover"
      >
        {inner}
      </button>
    );
  return <div className="flex min-w-0 max-w-full items-center gap-2">{inner}</div>;
}
