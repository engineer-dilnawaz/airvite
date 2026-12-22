"use client";

import { useEffect, useState } from "react";
import type { HostNetwork } from "./host-update";
import { Spinner, TEXT_BUTTON, TickIcon, WifiIcon, WifiSignal } from "./ui";

/** Android Chrome says whether the phone is on Wi-Fi or mobile data; other browsers don't. */
type NetworkInfo = EventTarget & { type?: string };
const networkInfo = () => (navigator as Navigator & { connection?: NetworkInfo }).connection;

/** Why LANDrop can't be reached, as far as the device can tell. */
function problem(): { title: string; detail: string } {
  if (!navigator.onLine) return { title: "You're offline", detail: "Turn on Wi-Fi and join the same network as the computer running AirVite." };
  if (networkInfo()?.type === "cellular")
    return { title: "You're on mobile data", detail: "AirVite works over Wi-Fi. Join the same Wi-Fi as the computer running AirVite." };
  return {
    title: "Can't reach AirVite",
    detail: "Check this device is on the same Wi-Fi as the computer running AirVite, and that AirVite is open there.",
  };
}

/** "Connecting…" only shows if it takes a moment, so a quick reconnect doesn't flash. */
const CONNECTING_GRACE_MS = 800;

/**
 * Shown across the whole app, on every screen, while LANDrop can't be reached: what's wrong, what to do,
 * and a button to try now. It keeps trying by itself too.
 */
export function ConnectionBar({ connection, onRetry }: { connection: "connecting" | "online" | "offline"; onRetry: () => void }) {
  const [, rerender] = useState(0);
  const [slow, setSlow] = useState(false);

  // The reason can change while the bar is up: Wi-Fi turned off, or the phone moved to mobile data.
  useEffect(() => {
    const update = () => rerender((n) => n + 1);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    networkInfo()?.addEventListener("change", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      networkInfo()?.removeEventListener("change", update);
    };
  }, []);

  useEffect(() => {
    if (connection !== "connecting") return;
    const timer = setTimeout(() => setSlow(true), CONNECTING_GRACE_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [connection]);

  if (connection === "online" || (connection === "connecting" && !slow)) return null;
  const offline = connection === "offline";
  const { title, detail } = offline ? problem() : { title: "Connecting…", detail: "Finding AirVite on this Wi-Fi" };
  return (
    <div role="status" aria-live="polite" className="page-in flex shrink-0 items-center gap-3 bg-bar px-3 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] md:px-4">
      <span
        className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${
          offline ? "bg-amber-500/15 text-amber-700 dark:text-amber-400" : "bg-field text-muted"
        }`}
      >
        <WifiIcon size={18} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold leading-5">{title}</p>
        <p className="text-[13px] leading-[18px] text-muted">{detail}</p>
        {offline && (
          <p className="mt-0.5 flex items-center gap-1.5 text-[12px] leading-4 text-muted">
            <Spinner size={11} />
            Trying again automatically
          </p>
        )}
      </div>
      {offline && (
        <button onClick={onRetry} className={`${TEXT_BUTTON} shrink-0`}>
          Try again
        </button>
      )}
    </div>
  );
}

/** What the network pill says, if anything. */
export type NetPillShow = "switching" | "none" | "back";

/** How long "Back on Wi-Fi" stays before the pill slides away, as on the phones. */
const BACK_MS = 2_000;

/** The pill for a change of the host's network: nothing while it's on one, except "back" right after being off it. */
export function netPillAfter(before: HostNetwork, now: HostNetwork): NetPillShow | undefined {
  if (now !== "local") return now;
  return before === "local" ? undefined : "back";
}

const NET_PILL: Record<NetPillShow, { text: string; className: string }> = {
  // On the bar-coloured row, the switching pill takes the panel's colour so it still stands apart.
  switching: { text: "Switching networks…", className: "bg-panel text-foreground" },
  none: { text: "No Wi-Fi · messages will wait", className: "bg-banner text-banner-ink" },
  back: { text: "Back on Wi-Fi", className: "bg-accent-fill text-white" },
};

/**
 * The laptop's own window, when the laptop itself loses its Wi-Fi or moves to another: its server stays up on
 * localhost, so the connection bar never sees it. A slim pill at the top, like the Android app's; the row opens and
 * closes smoothly, so the screen under it slides rather than jumps. Only the host app has `window.landrop.network`.
 */
export function NetPill() {
  const [show, setShow] = useState<NetPillShow>();
  // Kept while the pill slides away, so its words don't vanish before it does.
  const [last, setLast] = useState<NetPillShow>("back");

  useEffect(() => {
    const network = window.landrop?.network;
    if (!network) return;
    let before: HostNetwork = "local";
    let backTimer: ReturnType<typeof setTimeout> | undefined;
    const apply = (now: HostNetwork) => {
      const next = netPillAfter(before, now);
      before = now;
      clearTimeout(backTimer);
      setShow(next);
      if (next) setLast(next);
      if (next === "back") backTimer = setTimeout(() => setShow(undefined), BACK_MS);
    };
    const stop = network.onState(apply);
    // A window opened mid-change; a quiet start is "local" and shows nothing.
    void network
      .get()
      .then((now) => now && now !== "local" && apply(now))
      .catch(() => {});
    return () => {
      stop();
      clearTimeout(backTimer);
    };
  }, []);

  const { text, className } = NET_PILL[last];
  return (
    <div
      aria-hidden={!show}
      // The window's own colour (the rail's and the open pane's), so only the pill seems to slide down and back up.
      className={`grid shrink-0 bg-bar transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${
        show ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
      }`}
    >
      {/* Only the pill fades: the row keeps the window's colour all the way, so no darker band shows as it opens. */}
      <div className={`min-h-0 overflow-hidden transition-opacity duration-300 ease-out motion-reduce:transition-none ${show ? "opacity-100" : "opacity-0"}`}>
        <div className="flex justify-center pt-[max(0.375rem,env(safe-area-inset-top))] pb-1">
          <div
            role="status"
            aria-live="polite"
            className={`flex items-center gap-2.5 rounded-full py-1.5 pl-1.5 pr-4 text-[13.5px] font-semibold leading-5 transition-colors duration-300 ${className}`}
          >
            <span key={last} className="pop-in flex size-[26px] shrink-0 items-center justify-center rounded-full bg-current/15">
              {last === "switching" ? <Spinner size={14} className="text-accent" /> : last === "back" ? <TickIcon /> : <WifiIcon size={15} />}
            </span>
            {text}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Shown across the whole app, on every screen, while this computer is on a VPN: devices stop finding each
 * other, because a VPN takes LANDrop's announcements down its tunnel instead of out over the Wi-Fi. It can be
 * put away — it comes back if the VPN goes off and on again.
 */
export function VpnBar({ on, onDismiss }: { on: boolean; onDismiss: () => void }) {
  if (!on) return null;
  return (
    // The warning colours the Devices tab already uses for its own notice, so the two read as one voice.
    <div
      role="status"
      aria-live="polite"
      className="page-in flex shrink-0 items-center gap-3 bg-banner px-3 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] text-banner-ink md:px-4"
    >
      {/* The round mark a device wears in the Devices list, with the signal going out of it. */}
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-banner-ink/15 text-banner-ink">
        <WifiSignal size={20} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold leading-5">A VPN is on</p>
        <p className="text-[13px] leading-[18px]">
          Devices may stop finding each other while it is: a VPN sends AirVite&rsquo;s announcements down its tunnel instead of over your Wi-Fi. Turn
          it off, or add a device by its address from Devices.
        </p>
      </div>
      {/* Only where the mark can take it on: on a phone there's no rail, so the banner stays until the VPN goes. */}
      <button
        onClick={onDismiss}
        className="hidden shrink-0 rounded-lg bg-banner-ink px-3 py-1.5 text-[13.5px] font-medium text-banner transition-[filter] hover:brightness-110 active:scale-95 md:block"
      >
        Got it
      </button>
    </div>
  );
}
