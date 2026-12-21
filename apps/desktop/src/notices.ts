import type { Message } from "@landrop/protocol";

/** What a new-message notification says. `preview: false` hides the message itself, for shared screens. */
export function describeMessage(
  { message, groupName, again, mentioned }: { message: Message; groupName?: string; again?: true; mentioned?: true },
  preview: boolean,
): { title: string; body: string } {
  // Named with an @mention: the title says so, so it isn't lost among the chat's others.
  const title = groupName && mentioned ? `${groupName} · ${message.senderName} mentioned you` : groupName ? `${message.senderName} in ${groupName}` : message.senderName;
  const { attachment, text } = message;
  if (again && attachment) return { title, body: preview ? `Shared “${attachment.name}” again` : "Shared a file again" };
  if (!preview) return { title, body: "New message" };
  if (!attachment) return { title, body: text ?? "New message" };
  if (attachment.folder) return { title, body: `Shared a folder: ${attachment.name}` };
  if (attachment.mimeType.startsWith("image/")) return { title, body: "Sent a photo" };
  if (attachment.mimeType.startsWith("video/")) return { title, body: "Sent a video" };
  if (attachment.mimeType.startsWith("audio/")) return { title, body: "Sent an audio message" };
  return { title, body: `Sent a file: ${attachment.name}` };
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
 * The installer a release attaches for this computer, named like LANDrop-mac-arm64.dmg; a beta's AirVite Test ones
 * are named like AirVite-Test-mac-arm64.dmg, so neither app ever picks up the other's.
 */
function installerName(platform: NodeJS.Platform, arch: string, test = false): string | undefined {
  const prefix = test ? "AirVite-Test" : "LANDrop";
  if (platform === "darwin") return `${prefix}-mac-${arch === "arm64" ? "arm64" : "x64"}.dmg`;
  if (platform === "win32") return `${prefix}-win-x64.exe`;
  return undefined;
}

type GitHubRelease = { tag_name: string; html_url: string; prerelease?: boolean; draft?: boolean; assets?: { name: string; browser_download_url: string; digest?: string }[] };

export function releaseFrom(json: GitHubRelease, platform: NodeJS.Platform = process.platform, arch: string = process.arch, test = false): Release {
  const wanted = installerName(platform, arch, test);
  const installer = json.assets?.find((a) => a.name === wanted);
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
  const wanted = installerName(platform, arch, true);
  const beta = releases.find((r) => r.prerelease && !r.draft && r.assets?.some((a) => a.name === wanted));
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
