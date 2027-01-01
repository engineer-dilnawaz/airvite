import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { routes } from "@landrop/protocol";

/** Every release file, on GitHub; the way to get LANDrop when this laptop doesn't have the one asked for. */
const RELEASE_DOWNLOADS = "https://github.com/engineer-dilnawaz/airvite/releases/latest/download/";
/**
 * The Android app, which the release puts in the web app's files as LANDrop.apk: phones from before the rename fetch it
 * there to update. People download it at /AirVite.apk, under the app's name.
 */
const APK = "LANDrop.apk";
export const APK_DOWNLOAD = "/AirVite.apk";

type Os = "android" | "ios" | "mac" | "windows";

/**
 * The only installers this laptop ever serves at /get/<file>, by their exact release names: the one the updater
 * downloaded is kept in the app's own folder. No other name is looked up, so nothing else on disk can be reached.
 */
const INSTALLERS = [
  { file: "AirVite-mac-arm64.dmg", os: "mac", label: "Mac (Apple silicon)" },
  { file: "AirVite-mac-x64.dmg", os: "mac", label: "Mac (Intel)" },
  { file: "AirVite-win-x64.exe", os: "windows", label: "Windows" },
] as const;

/** Where this laptop may have kept an installer: under its name, or as LANDrop-… when it updated before the rename. */
const keptAs = (file: string) => [file, file.replace(/^AirVite-/, "LANDrop-")];

/** The first of `paths` that's a plain file, with its size. */
const firstFile = async (paths: string[]) => {
  for (const path of paths) {
    const size = await sizeOf(path);
    if (size) return { path, size };
  }
  return undefined;
};

/** The visitor's system from its browser, so the page leads with the right download. */
export function osOf(userAgent: string | undefined): Os | undefined {
  const ua = userAgent ?? "";
  if (/Android/.test(ua)) return "android";
  if (/iPhone|iPad|iPod/.test(ua)) return "ios";
  if (/Windows/.test(ua)) return "windows";
  if (/Macintosh|Mac OS X/.test(ua)) return "mac";
  return undefined;
}

/**
 * Opening this laptop's address in an Android phone's browser jumps into the AirVite app, which joins this laptop
 * itself: an intent link Chrome follows when the app is installed, else it comes back here with ?web=1 to the page,
 * which offers the app. Undefined where the page is wanted: other systems, Firefox (which doesn't follow these links),
 * the page asked for by name, or an address that isn't a plain host and port (so nothing odd from the request can get
 * into the link).
 */
export function appJump(userAgent: string | undefined, host: string | undefined, web: boolean): string | undefined {
  if (web || osOf(userAgent) !== "android" || /Firefox/.test(userAgent ?? "") || !host || !/^[A-Za-z0-9.-]+(:\d{1,5})?$|^\[[0-9A-Fa-f:.]+\](:\d{1,5})?$/.test(host)) return undefined;
  const back = encodeURIComponent(`http://${host}/?web=1`);
  return `intent://join?at=${encodeURIComponent(host)}#Intent;scheme=airvite;S.browser_fallback_url=${back};end`;
}

/** A file's size if it's a plain file there, else undefined: a missing installer just isn't offered from here. */
const sizeOf = (path: string) => stat(path).then((s) => (s.isFile() ? s.size : undefined), () => undefined);

/**
 * "Get LANDrop" (routes.getLanDrop): a page anyone on the Wi-Fi can open to install LANDrop, even with no internet.
 * The Android app always comes from this laptop when its build has one; a Mac or Windows installer comes from here
 * when this laptop kept the one it updated with, else from GitHub. Read-only: a fixed list of names, no listing.
 */
export function registerInstallers(app: FastifyInstance, { installersDir, webDir }: { installersDir?: string; webDir?: string }) {
  app.get(routes.getLanDrop, async (request, reply) => {
    const [apk, ...sizes] = await Promise.all([
      webDir ? sizeOf(join(webDir, APK)) : undefined,
      ...INSTALLERS.map((i) => (installersDir ? firstFile(keptAs(i.file).map((f) => join(installersDir, f))).then((k) => k?.size) : undefined)),
    ]);
    const options: Download[] = [
      { os: "android", label: "Android", href: apk ? APK_DOWNLOAD : RELEASE_DOWNLOADS + "AirVite.apk", size: apk },
      ...INSTALLERS.map((i, n) => ({ os: i.os, label: i.label, href: sizes[n] ? `${routes.getLanDrop}/${i.file}` : RELEASE_DOWNLOADS + i.file, size: sizes[n] })),
    ];
    return reply.header("cache-control", "no-cache").type("text/html; charset=utf-8").send(getPage(options, osOf(request.headers["user-agent"])));
  });

  app.get<{ Params: { file: string } }>(`${routes.getLanDrop}/:file`, async (request, reply) => {
    // Its AirVite name, or the LANDrop one a page from before the rename links to; downloaded as AirVite either way.
    const installer = INSTALLERS.find((i) => keptAs(i.file).includes(request.params.file));
    const kept = installer && installersDir ? await firstFile(keptAs(installer.file).map((f) => join(installersDir, f))) : undefined;
    if (!installer || !kept) return reply.code(404).send({ error: "Not found" });
    const { path, size } = kept;
    return reply
      .header("content-length", size)
      .header("content-disposition", `attachment; filename="${installer.file}"`)
      .header("cache-control", "no-cache")
      .type("application/octet-stream")
      .send(createReadStream(path));
  });

  // The Android app, downloaded as AirVite.apk: the same file phones update from at /LANDrop.apk.
  app.get(APK_DOWNLOAD, async (_request, reply) => {
    const path = webDir ? join(webDir, APK) : undefined;
    const size = path && (await sizeOf(path));
    if (!path || !size) return reply.redirect(RELEASE_DOWNLOADS + "AirVite.apk", 302);
    return reply
      .header("content-length", size)
      .header("content-disposition", 'attachment; filename="AirVite.apk"')
      .header("cache-control", "no-cache")
      .type("application/vnd.android.package-archive")
      .send(createReadStream(path));
  });
}

interface Download {
  os: Os;
  label: string;
  href: string;
  /** Set when the file comes from this laptop; otherwise it's GitHub's, which needs the internet. */
  size?: number;
}

const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;
const source = (d: Download) => (d.size ? `From this laptop · ${megabytes(d.size)}` : "From GitHub · needs internet");

const LOGO =
  '<svg viewBox="0 0 24 24" width="56" height="56" aria-hidden="true"><rect width="24" height="24" rx="6" fill="var(--accent)"/>' +
  '<g fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"><path d="M4.3 8.2a9.6 9.6 0 0 1 15.4 0" opacity=".55"/><path d="M6.4 10.6a6.8 6.8 0 0 1 11.2 0" opacity=".8"/></g>' +
  '<path fill="#fff" d="M12 8.6S8.9 13 8.9 14.9a3.1 3.1 0 0 0 6.2 0C15.1 13 12 8.6 12 8.6Z"/></svg>';

/** The page itself. Everything in it is fixed text, names from INSTALLERS and numbers, so nothing needs escaping. */
function getPage(downloads: Download[], os: Os | undefined): string {
  // A Mac browser can't tell Apple silicon from Intel; Apple silicon is the one sold today.
  const first = downloads.find((d) => d.os === os);
  const others = downloads.filter((d) => d !== first);
  const lead = first
    ? `<a class="primary" href="${first.href}" download>Download for ${first.label}</a><p class="note">${source(first)}</p>`
    : os === "ios"
      ? `<p class="lead">iPhone and iPad use AirVite in the browser. Nothing to install.</p><a class="primary" href="/">Open AirVite</a>`
      : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Get AirVite</title>
<style>
  :root { color-scheme: light dark; --bg: #fbfcfc; --row: #eceff2; --ink: #18222a; --muted: #566570; --accent: #04855d; --link: #047857; }
  @media (prefers-color-scheme: dark) { :root { --bg: #141b20; --row: #27323a; --ink: #e7ecef; --muted: #93a1aa; --link: #6ee7b7; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.45 -apple-system, system-ui, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 420px; margin: 0 auto; padding: 48px 16px 40px; text-align: center; }
  h1 { font-size: 26px; letter-spacing: -0.02em; margin: 16px 0 4px; }
  p { margin: 0; }
  .sub { color: var(--muted); }
  .lead { margin-top: 28px; }
  .primary { display: block; margin-top: 28px; padding: 14px 20px; border-radius: 14px; background: var(--accent); color: #fff; font-weight: 600; text-decoration: none; }
  .lead + .primary { margin-top: 14px; }
  .primary:active, .row:active { opacity: .75; }
  .note { margin-top: 8px; font-size: 13px; color: var(--muted); }
  h2 { margin: 40px 0 10px; font-size: 13px; font-weight: 600; color: var(--muted); text-align: left; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 6px; padding: 12px 14px; border-radius: 12px; background: var(--row); color: var(--ink); text-decoration: none; text-align: left; }
  .row span:last-child { font-size: 13px; color: var(--muted); white-space: nowrap; }
  .fine { margin-top: 32px; font-size: 13px; color: var(--muted); }
  .fine a { color: var(--link); }
</style></head><body><main>
  ${LOGO}
  <h1>Get AirVite</h1>
  <p class="sub">Share messages and files with every device on your Wi-Fi.</p>
  ${lead}
  <h2>${first || os === "ios" ? "Other devices" : "Choose your device"}</h2>
  ${others.map((d) => `<a class="row" href="${d.href}" download><span>${d.label}</span><span>${source(d)}</span></a>`).join("\n  ")}
  ${os === "ios" ? "" : '<p class="fine">iPhones need no app: they use AirVite in the browser. <a href="/">Open AirVite here</a></p>'}
</main></body></html>`;
}
