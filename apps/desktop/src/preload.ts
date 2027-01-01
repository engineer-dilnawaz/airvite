import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { NotifyAbout } from "./notices";

// The only ways LANDrop's own windows reach the app. The main process checks which window is asking.
contextBridge.exposeInMainWorld("landrop", {
  /** The bar over another computer's LANDrop goes back to this one's. */
  leaveOther: (): Promise<void> => ipcRenderer.invoke("guest:leave"),
  update: {
    get: (): Promise<unknown> => ipcRenderer.invoke("update:get"),
    install: (): Promise<void> => ipcRenderer.invoke("update:install"),
    download: (): Promise<void> => ipcRenderer.invoke("update:download"),
    /** Asks GitHub for a newer version, quietly: `latest` is set when there is one, `offline` when it couldn't ask. */
    check: (): Promise<{ latest?: string; offline?: true } | undefined> => ipcRenderer.invoke("update:check"),
    /** Whether new versions download on their own; pass a value to change it. */
    auto: (on?: boolean): Promise<boolean | undefined> => ipcRenderer.invoke("update:auto", on),
    onState: (listener: (state: unknown) => void): (() => void) => {
      const handler = (_event: unknown, state: unknown) => listener(state);
      ipcRenderer.on("update:state", handler);
      return () => void ipcRenderer.removeListener("update:state", handler);
    },
  },
  /** Where a file picked in this window is on this computer, so a stream to a paired phone is read from there. */
  files: {
    path: (file: File): string => webUtils.getPathForFile(file),
    /** A picture held in the window (a Clipboard one) written into AirVite's folder, for a share link: its path, or nothing. */
    keep: (data: Uint8Array, name: string): Promise<string | undefined> => ipcRenderer.invoke("files:keep", data, name),
    /** A file kept with `keep` that's no longer wanted, deleted (only ever one in AirVite's own folder). */
    forget: (path: string): Promise<void> => ipcRenderer.invoke("files:forget", path),
  },
  app: {
    info: (): Promise<{ version: string; previous?: string; system?: string } | undefined> => ipcRenderer.invoke("app:info"),
    seen: (): Promise<void> => ipcRenderer.invoke("app:seen"),
  },
  /** What was copied on this computer. Private to it; the main process answers only the chat window. */
  clipboard: {
    get: (): Promise<unknown> => ipcRenderer.invoke("clipboard:get"),
    configure: (change: unknown): Promise<void> => ipcRenderer.invoke("clipboard:configure", change),
    /** An entry matched a "share automatically" rule and the window shared it. */
    shared: (id: string): Promise<void> => ipcRenderer.invoke("clipboard:shared", id),
    remove: (id: string): Promise<void> => ipcRenderer.invoke("clipboard:remove", id),
    clear: (): Promise<void> => ipcRenderer.invoke("clipboard:clear"),
    /** A copied picture's PNG or JPEG bytes. */
    picture: (id: string): Promise<Uint8Array | undefined> => ipcRenderer.invoke("clipboard:picture", id),
    /** Puts a picture on this computer's clipboard; false when it isn't one. */
    writePicture: (data: Uint8Array): Promise<boolean> => ipcRenderer.invoke("clipboard:write-picture", data),
    /** The window just copied a shared entry: it's recorded as a copy made here, even when it was on the clipboard already. */
    copied: (): Promise<void> => ipcRenderer.invoke("clipboard:copied"),
    onState: (listener: (state: unknown) => void): (() => void) => {
      const handler = (_event: unknown, state: unknown) => listener(state);
      ipcRenderer.on("clipboard:state", handler);
      return () => void ipcRenderer.removeListener("clipboard:state", handler);
    },
  },
  /** A HEIC or HEIF photo as a JPEG no longer than `side`, made by the computer, to show it. The chat window only. */
  picture: {
    jpeg: (bytes: Uint8Array, side: number): Promise<Uint8Array | undefined> => ipcRenderer.invoke("picture:jpeg", bytes, side),
  },
  /** A problem told in the window rather than in a system popup while the window is showing; `report` sends it on. */
  problems: {
    onShow: (listener: (problem: { id: string; message: string; detail: string }) => void): (() => void) => {
      const handler = (_event: unknown, problem: { id: string; message: string; detail: string }) => listener(problem);
      ipcRenderer.on("problem:show", handler);
      return () => void ipcRenderer.removeListener("problem:show", handler);
    },
    report: (id: string): Promise<boolean> => ipcRenderer.invoke("problem:report", id),
    /** Whether this computer's disk is too full to take more, and as it changes: the window's pill says so until there's room. */
    diskFull: (): Promise<boolean> => ipcRenderer.invoke("problem:disk-full"),
    onDiskFull: (listener: (full: boolean) => void): (() => void) => {
      const handler = (_event: unknown, full: boolean) => listener(full);
      ipcRenderer.on("problem:disk-full", handler);
      return () => void ipcRenderer.removeListener("problem:disk-full", handler);
    },
  },
  /** This computer's own network ("local", "switching", "none"): its window can't tell, as its server stays up on localhost. */
  network: {
    get: (): Promise<string | undefined> => ipcRenderer.invoke("network:get"),
    onState: (listener: (state: string) => void): (() => void) => {
      const handler = (_event: unknown, state: string) => listener(state);
      ipcRenderer.on("network:state", handler);
      return () => void ipcRenderer.removeListener("network:state", handler);
    },
  },
  /** Whether macOS tells LANDrop the Wi-Fi's name, which needs Location access; `ask` shows its prompt. Macs only. */
  wifi: {
    location: (): Promise<string | undefined> => ipcRenderer.invoke("wifi:location"),
    ask: (): Promise<string | undefined> => ipcRenderer.invoke("wifi:ask"),
  },
  /** What this app keeps besides the chats: its clipboard history and cache, in bytes. The main process answers only the chat window. */
  storage: {
    get: (): Promise<{ clipboard: number; cache: number } | undefined> => ipcRenderer.invoke("storage:get"),
    clearCache: (): Promise<void> => ipcRenderer.invoke("storage:clear-cache"),
    /** This computer's copy of the Wi-Fi Lounge, on every Wi-Fi, goes, once its owner confirms it's them; else why not. */
    clearLounge: (): Promise<"cancelled" | "failed" | undefined> => ipcRenderer.invoke("storage:clear-lounge"),
    /** Every chat, message, file, the Lounge, notifications and clipboard history go; settings and paired devices stay. The window reloads after. */
    clearContent: (): Promise<"cancelled" | "failed" | undefined> => ipcRenderer.invoke("storage:clear-content"),
    /** Before Settings → Storage deletes files: nothing once the owner confirms it's them; else why not. */
    confirmDelete: (): Promise<"cancelled" | "failed" | undefined> => ipcRenderer.invoke("storage:confirm-delete"),
  },
  /** Developer mode: the log, crashes written down as issues, and issues sent to LANDrop's repo. The chat window only. */
  dev: {
    get: (): Promise<unknown> => ipcRenderer.invoke("dev:get"),
    set: (on: boolean): Promise<unknown> => ipcRenderer.invoke("dev:set", on),
    capture: (): Promise<unknown> => ipcRenderer.invoke("dev:capture"),
    attach: (bytes: Uint8Array): Promise<unknown> => ipcRenderer.invoke("dev:attach", bytes),
    shot: (name: string): Promise<unknown> => ipcRenderer.invoke("dev:shot", name),
    frame: (): Promise<unknown> => ipcRenderer.invoke("dev:frame"),
    keepVideo: (bytes: Uint8Array): Promise<unknown> => ipcRenderer.invoke("dev:keepVideo", bytes),
    video: (name: string): Promise<unknown> => ipcRenderer.invoke("dev:video", name),
    save: (issue: unknown): Promise<unknown> => ipcRenderer.invoke("dev:save", issue),
    discard: (names: string[]): Promise<void> => ipcRenderer.invoke("dev:discard", names),
    remove: (id: string): Promise<void> => ipcRenderer.invoke("dev:delete", id),
    retry: (): Promise<void> => ipcRenderer.invoke("dev:retry"),
    testData: (fill: boolean): Promise<unknown> => ipcRenderer.invoke("dev:testData", fill),
    shared: (): Promise<unknown> => ipcRenderer.invoke("dev:shared"),
    remote: (path: string): Promise<unknown> => ipcRenderer.invoke("dev:remote", path),
    error: (error: { message: string; stack?: string }): Promise<void> => ipcRenderer.invoke("dev:error", error),
    onState: (listener: (state: unknown) => void): (() => void) => {
      const handler = (_event: unknown, state: unknown) => listener(state);
      ipcRenderer.on("dev:state", handler);
      return () => void ipcRenderer.removeListener("dev:state", handler);
    },
  },
  /** Files sent to AirVite from Finder's Open With or Windows' Send to, each fetched from its url. The chat window only. */
  share: {
    take: (): Promise<{ url: string; name: string; size: number; path: string }[]> => ipcRenderer.invoke("share:take"),
    onFiles: (listener: () => void): (() => void) => {
      const handler = () => listener();
      ipcRenderer.on("share:files", handler);
      return () => void ipcRenderer.removeListener("share:files", handler);
    },
  },
  // Only the host's own chat window gets these; guests' browsers have no `window.landrop`.
  window: {
    get: (): Promise<{ phone: boolean; onTop: boolean }> => ipcRenderer.invoke("window:get"),
    set: (change: { phone?: boolean; onTop?: boolean }): Promise<{ phone: boolean; onTop: boolean }> => ipcRenderer.invoke("window:set", change),
    onMode: (listener: (mode: { phone: boolean; onTop: boolean }) => void): (() => void) => {
      const handler = (_: unknown, mode: { phone: boolean; onTop: boolean }) => listener(mode);
      ipcRenderer.on("window:mode", handler);
      return () => void ipcRenderer.removeListener("window:mode", handler);
    },
  },
  notifications: {
    get: (): Promise<{ notifications: boolean; previews: boolean; about: NotifyAbout }> => ipcRenderer.invoke("notifications:get"),
    set: (change: { notifications?: boolean; previews?: boolean; about?: Partial<NotifyAbout> }): Promise<{ notifications: boolean; previews: boolean; about: NotifyAbout }> =>
      ipcRenderer.invoke("notifications:set", change),
  },
});
