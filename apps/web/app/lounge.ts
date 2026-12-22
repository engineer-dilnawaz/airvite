import { GROUP_CHAT_ID, previewKind, type Message } from "@landrop/protocol";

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

/**
 * Someone's Lounge file not on this computer yet, still shared: it can be read from their device through this computer
 * (nothing kept), while Download fetches it here as before. Also while that download comes.
 */
export function onSenderNow(m: Message): boolean {
  const a = m.attachment;
  if (!a || m.chatId !== GROUP_CHAT_ID || a.folder || endedHere(m)) return false;
  return a.status === "remote" || (a.status === "uploading" && !!a.wanted);
}

/**
 * A file a paired phone streamed to this laptop, its sender here and still sharing it: read from them as it's shown,
 * kept nowhere here unless saved. (One whose sender is away, or stopped sharing it, shows as "offline": streamShown.)
 */
export function streamedHere(m: Message): boolean {
  const a = m.attachment;
  return !!a?.streamed && a.status === "live" && !a.stopped;
}

/** One of those that's a photo, video or audio: shown or played read from its sender, while they're on the Wi-Fi. */
export function readFromSender(m: Message): boolean {
  return ((onSenderNow(m) && !m.attachment!.away) || streamedHere(m)) && !!previewKind(m.attachment!);
}

/** Someone's Lounge file not here yet as the chat shows it: `away` while its LANDrop isn't on the Wi-Fi (`here`). */
export function loungeShown(m: Message, here: (holder: string) => boolean): Message {
  const a = m.attachment;
  if (!a?.holder || a.status === "ready" || here(a.holder)) return m;
  return { ...m, attachment: { ...a, away: true } };
}

/** A file streamed to this laptop as the chat shows it: "offline" while its sender is away or after they stopped sharing it. */
export function streamShown(m: Message, here: (id: string) => boolean): Message {
  const a = m.attachment;
  if (!a?.streamed || a.status !== "live" || (!a.stopped && here(m.senderId))) return m;
  return { ...m, attachment: { ...a, status: "offline" } };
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
