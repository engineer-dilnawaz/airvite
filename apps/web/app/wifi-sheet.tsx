"use client";

import type { WifiNetwork } from "@landrop/protocol";
import { SHEET_ITEM, Sheet, TickIcon, WifiIcon, formatDay } from "./ui";

/** A Wi-Fi's name, with its router's address when another in the list has the same name. */
export function wifiLabel(wifi: WifiNetwork, all: readonly WifiNetwork[]): string {
  const twin = all.some((w) => w.id !== wifi.id && w.name === wifi.name);
  return twin && wifi.address && wifi.address !== wifi.name ? `${wifi.name} · ${wifi.address}` : wifi.name;
}

/**
 * Which Wi-Fi's Lounge to show, on this computer's own window: the one it's on first, then the others it kept a
 * Lounge for, last used first. Picking another shows its messages read only.
 */
export function WifiSheet({
  current,
  past,
  pickedId,
  onPick,
  onClose,
}: {
  current: WifiNetwork;
  past: WifiNetwork[];
  /** The other Wi-Fi shown now; undefined for this one. */
  pickedId?: string;
  /** Undefined goes back to this Wi-Fi's live Lounge. */
  onPick: (wifi: WifiNetwork | undefined) => void;
  onClose: () => void;
}) {
  const all = [current, ...past];
  return (
    <Sheet labelledBy="wifi-sheet-title" onClose={onClose}>
      <h2 id="wifi-sheet-title" className="px-6 pb-2 pt-2 text-[17px] font-medium">
        Show messages from
      </h2>
      {all.map((wifi, i) => {
        const picked = i === 0 ? !pickedId : wifi.id === pickedId;
        return (
          <button key={wifi.id} className={SHEET_ITEM} aria-pressed={picked} onClick={() => onPick(i === 0 ? undefined : wifi)}>
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-field text-muted">
              <WifiIcon size={20} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate">{wifiLabel(wifi, all)}</span>
              <span className="block truncate text-[13px] text-muted">{i === 0 ? "This Wi-Fi" : `Last used · ${formatDay(wifi.lastUsed)}`}</span>
            </span>
            {picked && (
              <span className="shrink-0 text-chip-on-ink">
                <TickIcon />
              </span>
            )}
          </button>
        );
      })}
      {past.length === 0 && <p className="px-6 pb-2 pt-1 text-[13px] text-muted">The Lounge of other Wi-Fis this computer was on shows here.</p>}
    </Sheet>
  );
}
