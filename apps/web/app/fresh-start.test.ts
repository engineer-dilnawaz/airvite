import { beforeEach, describe, expect, it } from "vitest";
import { CONTENT_KEYS, DATA_GENERATION, GENERATION_KEY, freshStart } from "./fresh-start";

// AirVite starts fresh once in every browser: drafts and what it kept of chats go, while the person's identity (so the
// host still knows this device), name, photo, appearance and preferences stay.
describe("fresh start in the browser", () => {
  let store: Map<string, string>;
  const deleted: string[] = [];
  beforeEach(() => {
    store = new Map();
    deleted.length = 0;
    globalThis.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    } as Storage;
    globalThis.indexedDB = { deleteDatabase: (name: string) => void deleted.push(name) } as unknown as IDBFactory;
  });

  const KEPT = ["landrop.identity", "landrop.theme", "landrop.accent", "landrop.avatar", "landrop.sendWay", "landrop.sidebar", "landrop:devices"];

  it("deletes drafts and kept chat state, and keeps identity, appearance and preferences", () => {
    for (const key of [...CONTENT_KEYS, ...KEPT]) store.set(key, "x");
    freshStart();
    for (const key of CONTENT_KEYS) expect(store.has(key), key).toBe(false);
    expect(deleted).toEqual(["landrop.drafts"]);
    for (const key of KEPT) expect(store.get(key), key).toBe("x");
  });

  it("runs once: drafts typed after it are kept", () => {
    freshStart();
    expect(store.get(GENERATION_KEY)).toBe(String(DATA_GENERATION));
    store.set("landrop.drafts", "new");
    freshStart();
    expect(store.get("landrop.drafts")).toBe("new");
    expect(deleted).toEqual(["landrop.drafts"]);
  });
});
