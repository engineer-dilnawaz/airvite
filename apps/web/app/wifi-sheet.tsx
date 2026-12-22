"use client";

import type { WifiNetwork } from "@landrop/protocol";
import { useEffect, useState } from "react";
import { FILLED_BUTTON, SHEET_ITEM, Sheet, TickIcon, WifiIcon, formatDay } from "./ui";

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
  onNamed,
  onClose,
}: {
  current: WifiNetwork;
  past: WifiNetwork[];
  /** The other Wi-Fi shown now, or "all"; undefined for this one. */
  pickedId?: string;
  /** Undefined goes back to this Wi-Fi's live Lounge; "all" shows every Wi-Fi's together. */
  onPick: (wifi: WifiNetwork | "all" | undefined) => void;
  /** The app has read the Wi-Fi's name again: the list is read once more, so it shows the name and a Wi-Fi left a moment ago. */
  onNamed: () => void;
  onClose: () => void;
}) {
  const all = [current, ...past];
  // On a Mac that hides Wi-Fi names until LANDrop has Location access; undefined everywhere else.
  const [location, setLocation] = useState<"allowed" | "denied" | "ask" | "off">();
  const [asking, setAsking] = useState(false);
  // Windows has no prompt to show, only its Location settings to open; it words them its own way.
  const windows = typeof navigator !== "undefined" && /Windows/.test(navigator.userAgent);
  useEffect(() => {
    let cancelled = false;
    window.landrop?.wifi
      ?.location()
      .catch(() => undefined)
      .then((answer) => {
        if (cancelled) return;
        setLocation(answer);
        // Read after the app read the name again (on a Mac that allows it), once per opening.
        onNamed();
      });
    return () => {
      cancelled = true;
    };
    // Asked once per opening of the sheet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function allow() {
    setAsking(true);
    try {
      const answer = await window.landrop?.wifi?.ask();
      setLocation(answer);
      if (answer === "allowed") onNamed();
    } catch {
      // Nothing changes: the note stays, to try again.
    } finally {
      setAsking(false);
    }
  }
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
      {past.length > 0 && (
        // As the phones': every Wi-Fi's Lounge together, the others' only to read.
        <button className={SHEET_ITEM} aria-pressed={pickedId === "all"} onClick={() => onPick("all")}>
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-field text-muted">
            <WifiIcon size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate">All Wi-Fis</span>
            <span className="block truncate text-[13px] text-muted">Every Wi-Fi this computer has been in the Lounge on</span>
          </span>
          {pickedId === "all" && (
            <span className="shrink-0 text-chip-on-ink">
              <TickIcon />
            </span>
          )}
        </button>
      )}
      {location && location !== "allowed" && (
        <div className="mx-4 mb-2 mt-3 rounded-2xl bg-field px-4 py-3.5">
          <p className="text-[14px] font-medium">Show Wi-Fi names</p>
          <p className="mt-1 text-[13px] text-muted">
            {windows ? "Windows" : "macOS"} only tells apps a Wi-Fi&apos;s name when they have Location access, so AirVite shows the router&apos;s
            address instead. AirVite uses Location only to read the name, and never reads or keeps where you are.
          </p>
          <button className={`${FILLED_BUTTON} mt-3`} disabled={asking} onClick={() => void allow()}>
            {location === "ask" ? (asking ? "Waiting for macOS…" : "Allow") : "Open Location settings"}
          </button>
          {location !== "ask" && (
            <p className="mt-2 text-[13px] text-muted">
              {windows
                ? "Turn on Location services and “Let desktop apps access your location”."
                : location === "off"
                  ? "Turn on Location Services, then AirVite under it."
                  : "Turn on AirVite under Location Services."}{" "}
              Then open this again.
            </p>
          )}
        </div>
      )}
      {past.length === 0 && <p className="px-6 pb-2 pt-1 text-[13px] text-muted">The Lounge of other Wi-Fis this computer was on shows here.</p>}
    </Sheet>
  );
}

/**
 * Words for the Wi-Fi Lounge while this computer is on no Wi-Fi: which Wi-Fi's Lounge they wait for, as on the phones.
 * They go by themselves the next time this computer is on it.
 */
export function WifiSendSheet({ wifis, onPick, onClose }: { wifis: WifiNetwork[]; onPick: (wifi: WifiNetwork) => void; onClose: () => void }) {
  return (
    <Sheet labelledBy="wifi-send-title" onClose={onClose}>
      <h2 id="wifi-send-title" className="px-6 pb-2 pt-2 text-[17px] font-medium">
        Send it on which Wi-Fi?
      </h2>
      {wifis.map((wifi) => (
        <button key={wifi.id} className={SHEET_ITEM} onClick={() => onPick(wifi)}>
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-field text-muted">
            <WifiIcon size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate">{wifiLabel(wifi, wifis)}</span>
            <span className="block truncate text-[13px] text-muted">Goes when you&apos;re back on it</span>
          </span>
        </button>
      ))}
    </Sheet>
  );
}
