import { GROUP_CHAT_ID, type AppNotification, type Message } from "@landrop/protocol";

/** Which kinds of notification the user wants as pop-up banners; the Notifications tab keeps every one regardless. */
export interface NotifyAbout {
  messages: boolean;
  /** Mentions and replies to the user's own messages, even with Messages or Wi-Fi Lounge off. */
  mentions: boolean;
  lounge: boolean;
  clipboard: boolean;
  /** Pairing and chat-history requests, and how they ended. */
  pairing: boolean;
  groups: boolean;
}

export const DEFAULT_NOTIFY_ABOUT: NotifyAbout = { messages: true, mentions: true, lounge: true, clipboard: true, pairing: true, groups: true };

/** Whether a new message gets a banner: one aimed at the user goes by Mentions, else the Lounge's own switch or Messages. */
export function wantsMessage(event: { message: Message; mentioned?: true; repliedToMe?: true }, about: NotifyAbout): boolean {
  if ((event.mentioned || event.repliedToMe) && about.mentions) return true;
  return event.message.chatId === GROUP_CHAT_ID ? about.lounge : about.messages;
}

/** Whether something new in the Notifications tab gets a banner. A new device and files removed to save space always do. */
export function wantsNotification(kind: AppNotification["kind"], about: NotifyAbout): boolean {
  if (kind.startsWith("clip-")) return about.clipboard;
  if (kind.startsWith("pair-") || kind.startsWith("history-")) return about.pairing;
  if (kind.startsWith("group-")) return about.groups;
  return true;
}

/** What a new-message notification says. `preview: false` hides the message itself, for shared screens. */
export function describeMessage(
  { message, groupName, again, mentioned, streams }: { message: Message; groupName?: string; again?: true; mentioned?: true; repliedToMe?: true; streams?: { off: number; on: number } },
  preview: boolean,
): { title: string; body: string } {
  // Named with an @mention: the title says so, so it isn't lost among the chat's others.
  const title = groupName && mentioned ? `${groupName} · ${message.senderName} mentioned you` : groupName ? `${message.senderName} in ${groupName}` : message.senderName;
  const { attachment, text } = message;
  if (streams) return { title, body: streamNewsText(streams) };
  if (again && attachment) return { title, body: preview ? `Shared “${attachment.name}” again` : "Shared a file again" };
  if (!preview) return { title, body: "New message" };
  if (!attachment) return { title, body: text ?? "New message" };
  if (attachment.folder) return { title, body: `Shared a folder: ${attachment.name}` };
  if (attachment.mimeType.startsWith("image/")) return { title, body: "Sent a photo" };
  if (attachment.mimeType.startsWith("video/")) return { title, body: "Sent a video" };
  if (attachment.mimeType.startsWith("audio/")) return { title, body: "Sent an audio message" };
  return { title, body: `Sent a file: ${attachment.name}` };
}

/**
 * What a notification of a reaction to the user's own message says: "<name> reacted ❤️ to: <message>". `preview: false`
 * leaves out what the message said.
 */
export function describeReaction({ message, name, emoji, groupName }: { message: Message; name: string; emoji: string; groupName?: string }, preview: boolean): { title: string; body: string } {
  const title = groupName ? `${name} in ${groupName}` : name;
  if (!preview) return { title, body: `${name} reacted ${emoji} to your message` };
  const a = message.attachment;
  const what = !a
    ? (message.text ?? "your message")
    : a.folder
      ? `Folder: ${a.name}`
      : a.mimeType.startsWith("image/")
        ? "Photo"
        : a.mimeType.startsWith("video/")
          ? "Video"
          : a.mimeType.startsWith("audio/")
            ? "Audio message"
            : a.name;
  return { title, body: `${name} reacted ${emoji} to: ${what.length > 120 ? `${what.slice(0, 119)}…` : what}` };
}

/** Streams stopped or shared again, as the chat's strip says it: "3 media stream off", "…on", or "off/on" for both. */
export function streamNewsText({ off, on }: { off: number; on: number }): string {
  return `${off + on} media stream ${off && on ? "off/on" : off ? "off" : "on"}`;
}

export interface Release {
  version: string;
  /** The release page, the fallback when no installer for this computer is attached. */
  url: string;
  /** Direct link to this computer's installer, when the release has one. */
  installerUrl?: string;
  /** SHA-256 of that installer, when GitHub lists it, so a download can be checked. */
  installerDigest?: string;
}

/**
 * The installers a release attaches for this computer, in the order they're looked for: named like
 * AirVite-mac-arm64.dmg, or LANDrop-mac-arm64.dmg as releases before the rename were (and still are, for the apps
 * from then). A beta's AirVite Test ones are named like AirVite-Test-mac-arm64.dmg, so neither app picks up the other's.
 */
function installerNames(platform: NodeJS.Platform, arch: string, test = false): string[] {
  const prefixes = test ? ["AirVite-Test"] : ["AirVite", "LANDrop"];
  if (platform === "darwin") return prefixes.map((p) => `${p}-mac-${arch === "arm64" ? "arm64" : "x64"}.dmg`);
  if (platform === "win32") return prefixes.map((p) => `${p}-win-x64.exe`);
  return [];
}

type GitHubRelease = { tag_name: string; html_url: string; prerelease?: boolean; draft?: boolean; assets?: { name: string; browser_download_url: string; digest?: string }[] };

export function releaseFrom(json: GitHubRelease, platform: NodeJS.Platform = process.platform, arch: string = process.arch, test = false): Release {
  const wanted = installerNames(platform, arch, test);
  const installer = wanted.map((name) => json.assets?.find((a) => a.name === name)).find(Boolean);
  return {
    version: json.tag_name.replace(/^v/, ""),
    url: json.html_url,
    installerUrl: installer?.browser_download_url,
    installerDigest: installer?.digest,
  };
}

/**
 * AirVite Test's update: the newest beta pre-release (GitHub lists newest first) that has this computer's AirVite
 * Test installer. Releases for everyone are never picked, so the beta stays the beta.
 */
export function newestBeta(releases: GitHubRelease[], platform: NodeJS.Platform = process.platform, arch: string = process.arch): Release | undefined {
  const wanted = installerNames(platform, arch, true);
  const beta = releases.find((r) => r.prerelease && !r.draft && r.assets?.some((a) => wanted.includes(a.name)));
  return beta && releaseFrom(beta, platform, arch, true);
}

/** Compares versions like 0.1.10 and 0.1.9; a beta (0.2.27-beta.3) comes after the one before it and before its own release. */
export function isNewer(candidate: string, current: string): boolean {
  const parse = (v: string) => {
    const [main, beta] = v.split("-beta.");
    const parts = main.split(".");
    return [0, 1, 2].map((i) => Number(parts[i] ?? 0)).concat(beta === undefined ? Infinity : Number(beta));
  };
  const a = parse(candidate);
  const b = parse(current);
  const i = a.findIndex((n, j) => n !== b[j]);
  return i >= 0 && a[i] > b[i];
}
