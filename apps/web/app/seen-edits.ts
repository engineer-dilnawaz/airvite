import { useCallback, useState } from "react";

const KEY = "landrop.seenEdits";
/** Streams others stopped or shared again that were looked at from the "stream off/on" pill, the same way. */
export const SEEN_STREAMS_KEY = "landrop.seenStreams";
/** Enough for any chat's recent edits, and albums of thousands' streams counted whole; the oldest are let go. */
const KEEP = 50_000;

/**
 * Others' edits this device was taken to from the "edited" pill, by message, with the edit's time: an edit made
 * again later counts as new. Kept on this device only.
 */
export function useSeenEdits(key = KEY) {
  const [seen, setSeen] = useState<Record<string, number>>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, number>;
    } catch {
      return {};
    }
  });
  /** Many at once, saved once: a whole album's streams don't write the list thousands of times. */
  const markSeen = useCallback((seenNow: readonly (readonly [id: string, at: number])[]) => {
    if (!seenNow.length) return;
    setSeen((current) => {
      const ids = new Set(seenNow.map(([id]) => id));
      const next = Object.fromEntries([...Object.entries(current).filter(([k]) => !ids.has(k)), ...seenNow].slice(-KEEP));
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Storage full or off: still counts as seen until the window closes.
      }
      return next;
    });
  }, [key]);
  return [seen, markSeen] as const;
}
