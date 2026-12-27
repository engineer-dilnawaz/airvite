"use client";

import { useCallback, useRef, useSyncExternalStore } from "react";

/** How far a file has got, as the host last said. */
export interface Progress {
  bytesReceived: number;
  bytesPerSecond: number;
}

/**
 * Files on their way, by message id, kept outside React: a tick, several a second per file, redraws only the bubble or
 * tile showing that file, never the whole app. A file's entry goes once it's no longer on its way.
 */
const now = new Map<string, Progress>();
const listeners = new Map<string, Set<() => void>>();

export function setProgress(messageId: string, progress: Progress | undefined) {
  if (progress) now.set(messageId, progress);
  else if (!now.delete(messageId)) return;
  for (const l of listeners.get(messageId) ?? []) l();
}

function on(messageId: string, listener: () => void) {
  let set = listeners.get(messageId);
  if (!set) listeners.set(messageId, (set = new Set()));
  set.add(listener);
  return () => {
    set.delete(listener);
    if (!set.size) listeners.delete(messageId);
  };
}

/** One file's progress, redrawn as it ticks. */
export function useProgress(messageId: string): Progress | undefined {
  const subscribe = useCallback((l: () => void) => on(messageId, l), [messageId]);
  return useSyncExternalStore(subscribe, () => now.get(messageId), () => undefined);
}

const NONE: (Progress | undefined)[] = [];

/** Several files' progress, as an album's tiles show it: the same array until one of them ticks. */
export function useProgressOf(messageIds: string[]): (Progress | undefined)[] {
  const key = messageIds.join(" ");
  const subscribe = useCallback(
    (l: () => void) => {
      const offs = key.split(" ").map((id) => on(id, l));
      return () => offs.forEach((off) => off());
    },
    [key],
  );
  const last = useRef(NONE);
  const read = () => {
    const next = key ? key.split(" ").map((id) => now.get(id)) : NONE;
    const was = last.current;
    if (next.length === was.length && next.every((p, i) => p === was[i])) return was;
    return (last.current = next);
  };
  return useSyncExternalStore(subscribe, read, () => NONE);
}
