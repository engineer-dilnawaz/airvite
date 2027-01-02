// The guest page's connection to the phone hosting it (wire: docs guest-v0 contract, sealed end to end), as the UI sees it.
// connection.ts implements it; guest-app.tsx draws it with the app's own components.

export interface GuestFile {
  name: string;
  size: number;
  mime: string;
  /** Small JPEG data URL made when it was picked (own files) or sent by the phone. */
  thumb?: string;
  ratio?: number;
  seconds?: number;
  /** The phone's file it no longer shares (it stopped the stream, or the file can't be read there): drawn blurred, as the apps draw a stopped stream. */
  stopped?: boolean;
}

/** One file of a share link (viewer mode): `id` is what /g/file reads it by. */
export interface ShareFile extends GuestFile {
  id: string;
  /** The shared folder it came in and where inside it ("Trip/Day 1"); none for a file picked alone. */
  folder?: string;
}

/**
 * Viewer mode (the address had `#s=…&k=…`): a share link's read-only bundle rather than a chat. `asked` is false only
 * for a private link (`m=p`) whose viewer hasn't typed their name yet; `name` is what they typed (prefilled with the one
 * typed last on this browser). `share` once the host showed it (sealed `shared`); gone again when the link stopped.
 */
export interface ShareView {
  private: boolean;
  asked: boolean;
  name?: string;
  share?: { id: string; text: string; files: ShareFile[]; until: number | null };
}

export interface GuestQuote {
  id: string;
  from: "guest" | "host";
  preview: string;
}

/** One side's reaction to a message: one each at most. */
export interface GuestReaction {
  by: "guest" | "host";
  emoji: string;
}

export interface GuestMsg {
  id: string;
  from: "guest" | "host";
  text?: string;
  file?: GuestFile;
  album?: { id: string; count: number; index: number };
  /** The message this one answers: whose it was and a line of it. */
  replyTo?: GuestQuote;
  at: number;
  /** When its sender last changed its words. */
  edited?: number;
  /** Deleted for everyone by its sender: shown as "This message was deleted". */
  deleted?: boolean;
  /** Who of the two reacted with what, as the phone last said (or as this page just did). */
  reactions?: GuestReaction[];
  /** Own message not yet echoed by the phone. */
  pending?: boolean;
  /** Own file's stream: live while this page can read it; changed when the file on disk no longer matches. */
  stream?: { live: boolean; stoppedByMe?: boolean; changed?: boolean; resumable?: boolean };
}

export interface GuestIssue {
  id: string;
  title: string;
  points: string[];
  /** How many screenshots it has: each read small from shotUrl. */
  shots: number;
  at: number;
  uploaded: boolean;
  status?: string;
  fixedIn?: string;
  link?: string;
}

export interface GuestState {
  /** "removed": the phone's owner ended this chat (now, or before this page opened). */
  status: "joining" | "online" | "offline" | "denied" | "removed";
  /** Sentence to show when denied. */
  why?: string;
  /** `apkSize`: bytes of the app the phone serves at /g/app.apk, when it said. */
  host?: { name: string; apkSize?: number; face?: string };
  me?: { guestId: string; name: string };
  /** Before the welcome: its owner is being asked who this browser is (it came with only an invite). Their name. */
  waiting?: string;
  /** Oldest first. */
  messages: GuestMsg[];
  issues: GuestIssue[];
  /** Something to say once in the pill toast (a queued edit or delete, or a new name, the phone refused); `n` tells one from the next. */
  notice?: { text: string; n: number };
  /** Viewer mode: a share link, not a chat (then `messages` stays empty and `status` "online" means shown it). */
  view?: ShareView;
}

export interface GuestConnection {
  state(): GuestState;
  /** Called after every change; returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** `replyTo`: the id of the message it answers. */
  sendText(text: string, replyTo?: string): void;
  /** New words for one of this page's own text messages, any time; shown at once, queued while offline (kept across reloads) and sent on reconnect. Throws GuestSendError when too long. */
  edit(id: string, text: string): void;
  /** This page's own messages among `ids`, within DELETE_FOR_EVERYONE_MS, deleted for everyone; queued while offline as edits are. */
  deleteForEveryone(ids: string[]): void;
  /** This guest's reaction to a message (null takes it back): shown at once, settled by the phone's updated msg. Throws GuestSendError offline. */
  react(id: string, emoji: string | null): void;
  /** Deleted for this browser alone: hidden here for good, the phone keeps them. */
  hide(ids: string[]): void;
  /** Shares picked files as streams (never uploaded); 2+ photos/videos become one album; caption sent after. A reply quotes on the first file. */
  share(items: Array<File | FileSystemFileHandle>, caption?: string, replyTo?: string): void;
  /** Opens the best picker this browser has (handles kept where possible) and shares what was picked. */
  pick(kind: "media" | "files" | "camera", caption?: string): Promise<void>;
  stopSharing(ids: string[]): void;
  /** Share again / Resume: re-shares unchanged saved files at once; opens the picker only when none can be. Needs a user gesture. */
  shareAgain(ids: string[]): Promise<void>;
  /**
   * The phone's file (or with `px`, its small picture at that size), read sealed and opened here: there's no plain
   * address for it. `onProgress`: bytes opened so far.
   */
  readFile(id: string, opts?: { px?: number; onProgress?: (bytes: number) => void; signal?: AbortSignal }): Promise<Blob>;
  /**
   * Plaintext bytes [start, end] of the phone's file, read sealed as the whole chunks covering them and opened here:
   * what a video or song streams from, a window at a time.
   */
  readRange(id: string, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array>;
  /**
   * A one-use, minute-long address that downloads the phone's file UNENCRYPTED (/g/plain/<token>): only for a file of
   * at least GUEST_PLAIN_MIN_BYTES, on an iPhone, after the guest said yes. Rejects with a GuestSendError to toast.
   */
  plainLink(id: string): Promise<string>;
  /** One of this guest's issues' screenshots, small (or `full` size, to open full screen), read sealed from the phone (n is 0-based). */
  readShot(issueId: string, n: number, full?: boolean): Promise<Blob>;
  /** This page's own picked file, while it can still be read. */
  localFile(id: string): File | undefined;
  /** Asks the phone to call this guest `name` (trimmed): shown at once, settled by the phone, which may refuse (a notice says why). Throws GuestSendError offline. */
  rename(name: string): void;
  report(issue: { title: string; points: string[]; shots: Blob[] }): void;
  askIssues(): void;
  /** A file of this page's is being read by the phone now (a pull answered in the last few seconds). */
  moving(): boolean;
  /** Viewer mode, private link: asks the host to open it as `name` (trimmed, 1–64 characters), then connects. Throws GuestSendError to toast. */
  ask(name: string): void;
  /** Viewer mode: "Join as guest" — the host answers with a guest invite the page then opens. Throws GuestSendError offline. */
  join(): void;
  /** Reconnect now (ConnectionBar "Try again"), resetting the backoff. */
  retry(): void;
}
