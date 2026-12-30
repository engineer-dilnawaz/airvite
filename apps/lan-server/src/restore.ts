/**
 * Restore connection's automatic run: a paired device believed here (or nearby) that has had messages waiting this
 * long is stuck, not just slow, and a quiet Restore is run for it, at most once in AUTO_RESTORE_EVERY_MS per device,
 * so a device that's really gone isn't hammered.
 */
export const AUTO_RESTORE_AFTER_MS = 60_000;
export const AUTO_RESTORE_EVERY_MS = 5 * 60_000;

export function autoRestoreDue({
  waitingSince,
  believedHere,
  lastRun,
  now,
}: {
  /** When messages first waited for it without going (undefined: nothing waits). */
  waitingSince: number | undefined;
  /** Shown here, or heard nearby over Bluetooth. */
  believedHere: boolean;
  /** When an automatic Restore last ran for it. */
  lastRun: number | undefined;
  now: number;
}): boolean {
  if (waitingSince === undefined || !believedHere) return false;
  if (now - waitingSince < AUTO_RESTORE_AFTER_MS) return false;
  return lastRun === undefined || now - lastRun >= AUTO_RESTORE_EVERY_MS;
}
