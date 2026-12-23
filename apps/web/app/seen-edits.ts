import { useCallback, useState } from "react";

const KEY = "landrop.seenEdits";
/** Streams others stopped or shared again that were looked at from the "stream off/on" pill, the same way. */
export const SEEN_STREAMS_KEY = "landrop.seenStreams";
/** Enough for any chat's recent edits, and an album of hundreds' streams counted whole; the oldest are let go. */
const KEEP = 10_000;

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
  const markSeen = useCallback((id: string, editedAt: number) => {
    setSeen((current) => {
      const next = Object.fromEntries([...Object.entries(current).filter(([k]) => k !== id), [id, editedAt]].slice(-KEEP));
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
