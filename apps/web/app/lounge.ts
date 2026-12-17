import type { Message } from "@landrop/protocol";

/** What the chat everyone on the Wi-Fi shares is called until someone names it. */
export const DEFAULT_LOUNGE_NAME = "Wi-Fi Lounge";

const HIDE_ENDED_KEY = "landrop.loungeHideEnded";

/** Hide expired files: kept per device (per browser for a guest). Off by default. */
export function hidesEndedFiles(): boolean {
  try {
    return localStorage.getItem(HIDE_ENDED_KEY) === "on";
  } catch {
    return false;
  }
}

export function setHidesEndedFiles(on: boolean) {
  try {
    localStorage.setItem(HIDE_ENDED_KEY, on ? "on" : "off");
  } catch {
    // Private browsing: the choice still applies until reload.
  }
}

/** Someone's Lounge file that ended or was stopped before it was fetched here: nothing left to get. */
export function endedHere(m: Message, now = Date.now()): boolean {
  const a = m.attachment;
  return !!a && a.status !== "ready" && (!!a.stopped || (!!a.expiresAt && a.expiresAt <= now));
}

const LOUNGE_SEEN_KEY = "landrop.loungeSeen";
/** Someone back in the Lounge within this long of last being there isn't announced as joining again. */
export const JOINED_AGAIN_AFTER_MS = 30 * 60_000;

/** When each device was last in the Lounge, as this browser saw it: only the last half hour matters. */
export function readLoungeSeen(): Map<string, number> {
  try {
    const kept = JSON.parse(localStorage.getItem(LOUNGE_SEEN_KEY) ?? "{}") as Record<string, unknown>;
    const since = Date.now() - JOINED_AGAIN_AFTER_MS;
    return new Map(Object.entries(kept).filter((e): e is [string, number] => typeof e[1] === "number" && e[1] > since));
  } catch {
    return new Map();
  }
}

export function keepLoungeSeen(seen: Map<string, number>) {
  const since = Date.now() - JOINED_AGAIN_AFTER_MS;
  try {
    localStorage.setItem(LOUNGE_SEEN_KEY, JSON.stringify(Object.fromEntries([...seen].filter(([, at]) => at > since))));
  } catch {
    // Private browsing: remembered until reload.
  }
}
