/**
 * AirVite's one-time fresh start in this browser, as the computer does with its own data (DATA_GENERATION in the
 * server's reset.ts): what this browser kept of chats goes, settings and identity stay. The marker is written last,
 * so a page closed mid-way just deletes again next time.
 */
export const DATA_GENERATION = 1;
export const GENERATION_KEY = "landrop.dataGeneration";

/**
 * Kept chat content: unsent drafts (their words here, their picked files in the IndexedDB of the same name), how far
 * each chat was read, pinned chats, chats last forwarded to, edits and Lounge messages already seen, and copy offers
 * handled. Everything else (identity, name, photo, appearance, preferences) stays.
 */
export const CONTENT_KEYS = ["landrop.drafts", "landrop.read", "landrop.pinned.chats", "landrop.forwardedTo", "landrop.seenEdits", "landrop.loungeSeen", "landrop.copyOffer.handled"];
const DRAFT_FILES_DB = "landrop.drafts";

export function freshStart(): void {
  try {
    if (Number(localStorage.getItem(GENERATION_KEY)) >= DATA_GENERATION) return;
    for (const key of CONTENT_KEYS) localStorage.removeItem(key);
    if (typeof indexedDB !== "undefined") indexedDB.deleteDatabase(DRAFT_FILES_DB);
    localStorage.setItem(GENERATION_KEY, String(DATA_GENERATION));
  } catch {
    // Storage off or blocked: nothing was kept to delete.
  }
}
