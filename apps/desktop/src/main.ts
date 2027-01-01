import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { link, open, readdir, rm, stat, writeFile } from "node:fs/promises";
import { homedir, networkInterfaces, release, tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { format } from "node:util";
import { joinUrls, type StorageProblem } from "@landrop/lan-server/app";
import { helperRadio } from "@landrop/lan-server/bluetooth";
import { startHost } from "@landrop/lan-server/host";
import { connectionJournal, journalLocal } from "@landrop/lan-server/journal";
import { currentMode, modeLine } from "@landrop/lan-server/mode";
import { isAllowedOrigin } from "@landrop/lan-server/origin";
import { DEFAULT_LAN_PORT, MAX_CLIP_PICTURE_BYTES, routes } from "@landrop/protocol";
import { hasShared, registerShareScheme, serveShared, shareIn, takeShared } from "./share-in";
import { BrowserWindow, WebContentsView, Menu, globalShortcut, screen, Notification, Tray, app, nativeImage, clipboard, dialog, ipcMain, powerMonitor, powerSaveBlocker, session, shell, type MenuItemConstructorOptions } from "electron";
import { DEFAULT_CLIPBOARD_SETTINGS, cleanSettings, clipboardHistory, type ClipboardSettings } from "./clipboard-history";
import { devMode, readRemoteFile, readShared } from "./dev-mode";
import { journalUploader } from "./connection-journal";
import { DEFAULT_NOTIFY_ABOUT, describeMessage, describeReaction, isNewer, newestBeta, releaseFrom, wantsMessage, wantsNotification, type NotifyAbout, type Release } from "./notices";
import { perfRecorder } from "./perf";
import { sendFeedback, sendUsagePing, type UsagePing } from "./usage";
import { windowsWifiReader, wifiReader } from "./wifi-name";
import { TEST } from "./variant";
import { canReplaceInPlace, checksumOf, downloadInstaller, fileSha256, installOnMac, installOnWindows, runningBundle } from "./updater";

/** HEIC photos bigger than this aren't turned into JPEGs to show: as the window's own limit on previews. */
const MAX_HEIC_BYTES = 30 * 1024 * 1024;

/**
 * LANDrop for Mac and Windows: runs the LANDrop host from the menu bar or system tray, so phones on this
 * Wi-Fi can reach it whenever the computer is awake. With the user's permission it starts at login and keeps
 * the computer from idling to sleep while plugged in.
 */

// Overridable like the terminal server's, so a development build can run beside the installed app. AirVite Test, the
// beta, uses the next port, so it runs beside AirVite; devices find either by Bonjour, whatever its port.
const PORT = Number(process.env.LANDROP_PORT ?? (TEST ? DEFAULT_LAN_PORT + 1 : DEFAULT_LAN_PORT));
// The same place `npm start` uses, so history is shared whichever way LANDrop runs. Each network gets its own folder in it.
// AirVite Test keeps its own, so a beta never reads or changes AirVite's history.
// The unpackaged dev app (`npx electron .`) keeps its own too, so trying things never touches the installed app's history.
const DATA_DIR = process.env.LANDROP_DATA_DIR ?? join(homedir(), TEST ? ".landrop-test" : app.isPackaged ? ".landrop" : ".landrop-dev");

/**
 * A file's picture from the computer itself, as Finder and Explorer show it (Quick Look on a Mac, the Windows shell):
 * photos, HEIC, videos, PDFs and drawings alike, fast, without reading the whole file here. A few at a time, so a grid
 * of thousands asks in turn; one it can't make is none, and the grid reads the file instead. Both tell a file's kind by
 * its extension, which a file kept here under its message's id hasn't got: it's read through a second name with its
 * own name's extension, beside it (the same file, no copy), gone again once read.
 */
const thumbnailing = { running: 0, waiting: [] as (() => void)[] };
async function osThumbnail(path: string, px: number, name: string): Promise<Buffer | undefined> {
  if (process.platform !== "darwin" && process.platform !== "win32") return undefined;
  if (thumbnailing.running >= THUMBNAILS_AT_ONCE) await new Promise<void>((go) => thumbnailing.waiting.push(go));
  thumbnailing.running++;
  const ext = extname(name).toLowerCase();
  // Only among the app's own files, never beside yours (a Downloads file streamed from where it is).
  const named = ext && extname(path).toLowerCase() !== ext && path.startsWith(DATA_DIR) ? join(dirname(path), `.thumb-${randomUUID()}${ext}`) : undefined;
  try {
    // A photo whose name says another kind (a JPEG called .png): Quick Look goes by the name and gives the kind's icon,
    // so it's read as what it is instead.
    const said = PICTURE_KIND[ext];
    const actually = said && (await pictureKind(path));
    if (actually && actually !== said) {
      const image = nativeImage.createFromPath(path);
      if (image.isEmpty()) return undefined;
      const { width, height } = image.getSize();
      const scale = Math.min(1, px / Math.max(width, height));
      return image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: "good" }).toJPEG(82);
    }
    if (named) await link(path, named);
    const image = await nativeImage.createThumbnailFromPath(named ?? path, { width: px, height: px });
    return image.isEmpty() ? undefined : image.toJPEG(82);
  } catch {
    return undefined;
  } finally {
    if (named) await rm(named, { force: true }).catch(() => {});
    thumbnailing.running--;
    thumbnailing.waiting.shift()?.();
  }
}
const THUMBNAILS_AT_ONCE = 8;
/** The kind of photo each name says. */
const PICTURE_KIND: Record<string, string | undefined> = { ".jpg": "jpeg", ".jpeg": "jpeg", ".png": "png", ".gif": "gif", ".webp": "webp" };
/** What kind of photo a file really is, by its first bytes; none if it isn't one of these. */
async function pictureKind(path: string): Promise<string | undefined> {
  const file = await open(path, "r");
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(12), 0, 12, 0);
    const head = buffer.subarray(0, bytesRead);
    if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
    if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
    if (head.subarray(0, 4).toString("latin1") === "GIF8") return "gif";
    if (head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
    return undefined;
  } finally {
    await file.close();
  }
}
/** AirVite Test and the dev app only ever meet each other on the Wi-Fi, never a real AirVite (see startHost's `test`). */
const TEST_NETWORK = TEST || !app.isPackaged;
/** The name in the menu, dialogs and tooltip. */
const NAME = TEST ? "AirVite Test" : "AirVite";
const WEB_DIR = app.isPackaged ? join(process.resourcesPath, "web") : join(__dirname, "../../web/out");
const MAC = process.platform === "darwin";
/** The Bluetooth helper built for this computer (native/): finds paired devices nearby where the Wi-Fi hides them. */
const BLUETOOTH_HELPER = join(app.isPackaged ? join(process.resourcesPath, "bluetooth") : join(__dirname, "../native/bin"), MAC ? "landrop-bluetooth" : "landrop-bluetooth.exe");
/** The Mac's Wi-Fi name module (native/mac/wifi): since macOS 15 only an app with Location access is told the name. */
const OWNER_HELPER = join(app.isPackaged ? join(process.resourcesPath, "owner") : join(__dirname, "../native/bin"), "landrop-owner");

/**
 * This computer's owner confirming it's them before so much goes at once: Touch ID or the login password on a Mac,
 * Windows Hello (face, fingerprint or PIN) on Windows. A computer with nothing to ask with goes ahead, as the sheet
 * before this already asked. "failed" when it couldn't ask at all.
 */
function confirmOwner(reason: string): Promise<"confirmed" | "cancelled" | "failed"> {
  return new Promise((resolve) => {
    const done = (err: (Error & { code?: unknown }) | null) =>
      resolve(!err || err.code === 2 ? "confirmed" : err.code === 1 ? "cancelled" : "failed");
    if (MAC) return void execFile(OWNER_HELPER, [reason], done);
    // Windows Hello through PowerShell; the reason is fixed here, never from a page, so quoting it is enough.
    const script = `
      Add-Type -AssemblyName System.Runtime.WindowsRuntime
      $v = [Windows.Security.Credentials.UI.UserConsentVerifier,Windows.Security.Credentials.UI,ContentType=WindowsRuntime]
      $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
      function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
      $can = Await ($v::CheckAvailabilityAsync()) ([Windows.Security.Credentials.UI.UserConsentVerifierAvailability])
      if ($can -ne 'Available') { exit 2 }
      $r = Await ($v::RequestVerificationAsync('AirVite wants to ${reason.replace(/'/g, "''")}')) ([Windows.Security.Credentials.UI.UserConsentVerificationResult])
      if ($r -eq 'Verified') { exit 0 } else { exit 1 }`;
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { windowsHide: true }, done);
  });
}

const WIFI_MODULE = join(app.isPackaged ? join(process.resourcesPath, "wifi") : join(__dirname, "../native/bin"), "landrop-wifi.node");
const readWifi = MAC ? (existsSync(WIFI_MODULE) ? wifiReader(WIFI_MODULE) : undefined) : process.platform === "win32" ? windowsWifiReader() : undefined;
// The Mac menu bar tints a template image to match; the Windows tray needs the full-colour icon.
const ICON = MAC
  ? join(__dirname, TEST ? "../assets/trayTestTemplate.png" : "../assets/trayTemplate.png")
  : nativeImage.createFromPath(join(__dirname, TEST ? "../assets/icon-test.png" : "../assets/icon.png")).resize({ width: 32, height: 32 });
const COMPUTER = MAC ? "Mac" : "computer";
const TRAY = MAC ? "menu bar" : "system tray";
const REPO = "engineer-dilnawaz/airvite";
const WEBSITE = "https://airvite.vercel.app";
// Overridable so feedback can be tried against a local stand-in; a development build never sends it otherwise.
const FEEDBACK_API = process.env.LANDROP_FEEDBACK_URL ?? `${WEBSITE}/api/feedback`;
// Overridable so the update flow can be tried against a local stand-in for GitHub.
// Overridable so the ping can be tried against a local stand-in; a development build never pings otherwise.
const USAGE_URL = process.env.LANDROP_USAGE_URL ?? `${WEBSITE}/api/ping`;
// The connection journal (beta: every install sends it, no consent yet; consent comes before the store launch).
// Overridable so it can be tried against a local stand-in; a development build never sends it otherwise.
const CONNECTIONS_URL = process.env.LANDROP_CONNECTIONS_URL ?? `${WEBSITE}/api/devconnections`;
// Overridable so crash reports can be tried against a local stand-in; a development build never sends them otherwise.
const CRASH_URL = process.env.LANDROP_CRASH_URL ?? `${WEBSITE}/api/crash`;
// GitHub's latest release is never a pre-release, so AirVite only updates to releases for everyone. AirVite Test reads
// the list instead and takes the newest beta pre-release (newestBeta).
const RELEASES_URL = process.env.LANDROP_RELEASES_URL ?? `https://api.github.com/repos/${REPO}/releases${TEST ? "?per_page=30" : "/latest"}`;

/** How often a running LANDrop looks for a newer release. */
const UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;
/** Coming back to a window looks again at most this often: GitHub allows 60 reads an hour without signing in. */
const FOCUS_CHECK_MS = 10 * 60 * 1000;
let lastUpdateCheck = 0;

interface Settings {
  askedAboutLogin: boolean;
  keepAwake: boolean;
  notifications: boolean;
  /** Show the message itself in notifications, not just that one arrived. */
  previews: boolean;
  /** Which kinds get a banner while notifications are on. Missing from older settings files: every kind is on then. */
  notifyAbout?: NotifyAbout;
  /** The newest release the user was already told about, so each one is announced once. */
  announcedVersion?: string;
  /** The version that last ran, so the first launch after an update can show what's new. */
  lastRunVersion?: string;
  /** Whether to send the anonymous usage ping (see usage.ts). On unless turned off in the menu. */
  usage: boolean;
  /** Random, made the first time a ping is sent; it tells installs apart and identifies no one. */
  installId?: string;
  /** Download new versions in the background, to install on restart or the next launch. On unless turned off in Settings. */
  autoUpdate: boolean;
  /** An update downloaded but not yet restarted into: it installs the next time LANDrop opens. */
  pendingUpdate?: { version: string; file: string; sha256?: string };
  /** Clipboard history: on or paused, how much to keep, and what to share as soon as it's copied (nothing unless chosen). */
  clipboard: ClipboardSettings;
  /** Phone mode: the chat window at a phone's size, drawn as the phones are. */
  phoneMode?: boolean;
  /** The chat window stays above other apps' windows. Phone mode turns it on; leaving it puts back what it was. */
  onTop?: boolean;
  /** Keep on top as it was before phone mode turned it on. */
  onTopBefore?: boolean;
  /** The chat window's place and size before phone mode, to go back to. */
  bigBounds?: { x: number; y: number; width: number; height: number };
  /** Developer mode (see dev-mode.ts): records the log and sends issues to LANDrop's repo. Off unless turned on in Settings. */
  devMode: boolean;
}

/** Where an update is: shown in the chat window's header and the menus. */
type UpdateState =
  | { phase: "idle" }
  | { phase: "available"; version: string }
  | { phase: "downloading"; version: string; received: number; total: number }
  | { phase: "ready"; version: string }
  | { phase: "failed"; version: string; message: string };

const settingsFile = () => join(app.getPath("userData"), "settings.json");
/** The installer LANDrop last updated with, kept for Get LANDrop to offer to others on the Wi-Fi. */
const installersDir = () => join(app.getPath("userData"), "installers");
const DEFAULT_SETTINGS: Settings = { askedAboutLogin: false, keepAwake: false, notifications: true, previews: true, usage: true, autoUpdate: true, clipboard: DEFAULT_CLIPBOARD_SETTINGS, devMode: false };
let settings: Settings = { ...DEFAULT_SETTINGS };
let availableUpdate: Release | undefined;
let updateState: UpdateState = { phase: "idle" };
/** The installer that finished downloading, ready to run when LANDrop restarts. */
let downloadedInstaller: string | undefined;
let downloadAbort: AbortController | undefined;
let tray: Tray | undefined;
let chatWindow: BrowserWindow | undefined;
/** How LANDrop runs on this computer, for the usage ping; started once the app is ready. */
let perf: ReturnType<typeof perfRecorder> | undefined;
/** Another computer's LANDrop, shown inside the chat window under a bar that leads back. */
let guest: { page: WebContentsView; bar: WebContentsView } | undefined;
let awakeBlocker: number | undefined;
/** Developer mode; made once the app is ready, recording only while it's on. */
let dev: ReturnType<typeof devMode> | undefined;
/** A fresh guest invite link from this computer's server, once it's running. */
let inviteGuest: (() => string | undefined) | undefined;
/** Where an uploaded issue's folder is on GitHub, as the window's Developer mode links it. */
const ISSUES_TREE = "https://github.com/engineer-dilnawaz/airvite/tree/dev-issues/";

// Everything LANDrop and its server write to the console also goes into Developer mode's log while it's on.
for (const level of ["log", "info", "warn", "error"] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => {
    original(...args);
    try {
      // Always kept (on this computer only), Developer mode on or off: see devMode's `always`.
      if (dev) dev.note(`${level} ${format(...args)}`);
      else journalLocal(`${level} ${format(...args)}`);
    } catch {
      // The log is never worth a crash.
    }
  };
}

// Settings and the chat window's storage live in "Application Support/LANDrop", not under the package's name.
// A development build gets its own, so it doesn't share settings or the single-instance lock with the installed app;
// so does AirVite Test, in "LANDrop Test" (the lock lives in this folder).
// The menu and dialogs use this name; without it Electron falls back to the package name, "@landrop/desktop".
app.setName(NAME);
app.setPath("userData", join(app.getPath("appData"), `${TEST ? "LANDrop Test" : "LANDrop"}${app.isPackaged ? "" : " Dev"}`));

// Windows shows toasts under this name; without it they appear as "electron.app.LANDrop". Windows only shows
// toasts for an id a Start Menu shortcut carries: the installer's has this one, while a development build has
// none, so it uses Electron's own path, the id Windows gives an unregistered app.
if (process.platform === "win32") app.setAppUserModelId(app.isPackaged ? (TEST ? "app.landrop.desktop.test" : "app.landrop.desktop") : process.execPath);

// Every crash is reported (while usage sharing is on), so it can be fixed without anyone writing in.
process.on("uncaughtException", (err) => {
  console.error(err);
  dev?.failed("Crashed", err);
  void reportCrash("main", err);
  void explainProblem("main", err, {
    message: "AirVite hit a problem",
    detail: `${err.message}\n\nAirVite keeps running. If something stops working, quit AirVite and open it again.`,
  });
});
process.on("unhandledRejection", (reason) => {
  console.error(reason);
  dev?.failed("Crashed", reason);
  void reportCrash("main", reason);
});
/** Set once LANDrop starts quitting: its window and helper processes stopping then is the quit, not a crash. */
let quitting = false;
app.on("before-quit", () => {
  quitting = true;
});
// Asked to close by the system or a terminal (logout, restart, kill): closed the same way as Quit LANDrop.
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
  process.on(signal, () => {
    quitting = true;
    app.quit();
  });
}
/** A process that stopped because LANDrop or the system was closing it: SIGTERM can reach the helpers before the app hears it. */
const closedNormally = (details: { reason: string; exitCode: number }) =>
  details.reason === "clean-exit" || quitting || (details.reason === "killed" && details.exitCode === 15);
/** When each window's page was last brought back, so one that stops again at once isn't reloaded forever. */
const reloadedAt = new WeakMap<Electron.WebContents, number>();
app.on("render-process-gone", (_event, contents, details) => {
  if (closedNormally(details)) return;
  dev?.failed("Window stopped", new Error(`A window's page stopped: ${details.reason} (exit code ${details.exitCode})`));
  void reportCrash("renderer", new Error(`A window's page stopped: ${details.reason} (exit code ${details.exitCode})`), details.reason);
  // Brought back rather than left blank; once a minute at most.
  if (contents.isDestroyed() || Date.now() - (reloadedAt.get(contents) ?? 0) < 60_000) return;
  reloadedAt.set(contents, Date.now());
  contents.reload();
});
app.on("child-process-gone", (_event, details) => {
  if (closedNormally(details)) return;
  dev?.failed("Crashed", new Error(`${details.name ?? details.type} stopped: ${details.reason} (exit code ${details.exitCode})`));
  void reportCrash("process", new Error(`${details.name ?? details.type} stopped: ${details.reason} (exit code ${details.exitCode})`), details.reason);
});

/** Windows' Send to starts AirVite with the files' paths after its own; Electron's own arguments aren't files and are left out. */
const sentPaths = (argv: string[]) => (app.isPackaged && !MAC ? argv.slice(1) : []);

/** Files sent to AirVite go to the chat window, which asks which chat they're for; a burst of them arrives as one. */
let sharing: ReturnType<typeof setTimeout> | undefined;
/** Set once the server is up and the chat window can open; files sent before then open it at the end of start. */
let started = false;
function shareFiles(paths: string[]) {
  if (!shareIn(paths)) return false;
  clearTimeout(sharing);
  sharing = setTimeout(() => {
    if (!started) return;
    openChat();
    chatWindow?.webContents.send("share:files");
  }, 150);
  return true;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  registerShareScheme();
  // Finder's Open With, one event per file, before or after the app is ready.
  app.on("open-file", (event, path) => {
    event.preventDefault();
    shareFiles([path]);
  });
  shareFiles(sentPaths(process.argv));
  // Opening LANDrop again (from Finder or Launchpad) brings up its window; with files sent to it, it asks where they go.
  app.on("second-instance", (_event, argv) => {
    if (!shareFiles(sentPaths(argv))) openChat();
  });
  // Closing windows leaves LANDrop running in the menu bar.
  app.on("window-all-closed", () => {});
  app.whenReady().then(start, (err) => fail(err));
}

async function start() {
  try {
    settings = { ...settings, ...JSON.parse(readFileSync(settingsFile(), "utf8")) };
  } catch {
    // First run: defaults.
  }
  if (await installPendingUpdate()) return;
  serveShared();
  dev = devMode({
    dir: join(app.getPath("userData"), "devmode"),
    machine: { version: app.getVersion(), device: MAC ? `Mac ${machineModel() ?? ""}`.trim() : "Windows PC", system: systemLine() },
    onState: (state) => chatWindow?.webContents.send("dev:state", state),
    testData: !app.isPackaged,
    always: { note: journalLocal, text: () => connectionJournal.text() },
    // The name this computer goes by in LANDrop, as its own server tells every device.
    nameNow: async () => {
      const health = (await fetch(`http://127.0.0.1:${PORT}${routes.health}`, { signal: AbortSignal.timeout(3_000) }).then((r) => r.json())) as { name?: unknown };
      return typeof health.name === "string" && health.name.trim() ? health.name.trim().slice(0, 80) : undefined;
    },
  });
  if (settings.devMode) dev.start();
  // What waits is tried again now and then, besides on every save and whenever the network comes back.
  setInterval(() => dev?.retry(), 10 * 60 * 1000).unref();
  // Shared files used to be cached by the chat window too, a second copy of what the host keeps; the host now
  // says not to, so this drops what earlier versions left behind. Nothing else is worth keeping: LANDrop's own
  // pages load from this computer.
  void session.defaultSession.clearCache();
  // Saving from the chat window goes straight into Downloads, no dialog per file; into a folder of that name when
  // the window asks (?saveIn=, from its Save sheet). A name already there gets " (2)", as the browser would.
  session.defaultSession.on("will-download", (_event, item, contents) => {
    if (contents !== chatWindow?.webContents) return;
    try {
      const asked = new URL(item.getURL()).searchParams.get("saveIn") ?? "";
      const folder = asked.replace(/[\\/:*?"<>|]/g, "_").replace(/[\u0000-\u001f\u007f]/g, "").replace(/^\.+/, "").trim().slice(0, 120);
      const dir = folder ? join(app.getPath("downloads"), folder) : app.getPath("downloads");
      mkdirSync(dir, { recursive: true });
      const name = item.getFilename() || "download";
      const dot = name.lastIndexOf(".");
      const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
      let path = join(dir, name);
      for (let n = 2; existsSync(path); n++) path = join(dir, `${stem} (${n})${ext}`);
      item.setSavePath(path);
    } catch {
      // Anything odd: Electron asks where to save it, as before.
    }
  });

  let server: Awaited<ReturnType<typeof startHost>>;
  let bluetooth: ReturnType<typeof helperRadio> | undefined;
  /** This start cleared an older LANDrop's data (pairing replaced how computers link): start this app fresh too. */
  let wiped = false;
  try {
    server = await startHost({
      dataDir: DATA_DIR,
      journal: true,
      port: PORT,
      thumbnail: osThumbnail,
      test: TEST_NETWORK,
      broadcast: true,
      ...(existsSync(BLUETOOTH_HELPER) && { bluetooth: (bluetooth = helperRadio(BLUETOOTH_HELPER)) }),
      ...(readWifi && { readWifiName: async () => (await readWifi()).name }),
      extraResetFiles: ["settings.json", "clipboard.json", "perf.json"].map((file) => join(app.getPath("userData"), file)),
      shareFilesDir: join(app.getPath("userData"), "share-pictures"),
      freshStartPaths: ["clipboard.json", "clipboard-pictures", "share-pictures"].map((file) => join(app.getPath("userData"), file)),
      onReset: () => {
        wiped = true;
        settings = { ...DEFAULT_SETTINGS };
      },
      appVersion: app.getVersion(),
      webDir: existsSync(join(WEB_DIR, "index.html")) ? WEB_DIR : undefined,
      installersDir: installersDir(),
      onMessage: notifyMessage,
      onNotification: notifyUpdate,
      onShareRequest: notifyShareRequest,
      onReaction: notifyReaction,
      // A browser guest's report from their page goes in with this computer's own, while Developer mode is on.
      guestIssues: {
        file: async (title, points, shots) => dev?.writeGuest(title, points, shots),
        get: (id) => {
          const issue = dev?.issue(id);
          if (!issue) return undefined;
          const { title, points, shots, at, uploaded, status, fixedIn, folder } = issue;
          return { title, points, shots: shots.length, at, uploaded, ...(status && { status }), ...(fixedIn && { fixedIn }), ...(folder && { link: `${ISSUES_TREE}${folder}` }) };
        },
        shot: async (id, n, px) => {
          const name = dev?.issue(id)?.shots[n];
          const jpeg = name ? dev?.shot(name) : undefined;
          if (!jpeg) return undefined;
          const picture = nativeImage.createFromBuffer(jpeg);
          const { width, height } = picture.getSize();
          if (!width || !height) return undefined;
          return (Math.max(width, height) > px ? picture.resize(width >= height ? { width: px } : { height: px }) : picture).toJPEG(80);
        },
      },
      onNetworkState: (state) => {
        chatWindow?.webContents.send("network:state", state);
        // Always noted (kept locally): devMode's note writes to the journal whether or not it's on.
        dev?.note(`network ${state}: ${ownAddressesLine()}`);
        if (dev?.on && state === "local") dev.retry();
      },
      onNetworkChange: (id) => dev?.note(`network changed to ${id}`),
      onDiskFull: (full) => {
        diskFull = full;
        chatWindow?.webContents.send("problem:disk-full", full);
        // A file refused for want of room: said once in a while (a save that failed says so as a storage problem).
        if (full) void explainProblem("storage", new Error("Disk too full to take a file"), {
          message: "This " + COMPUTER + "'s disk is full",
          detail: "AirVite keeps a little room free so your chats always save, so files wait to come until there's more. Everything saved before is safe.\n\nWhat to do: free up some space, for example by emptying the Trash or removing large downloads. Files that waited then come by themselves.",
        });
      },
      onStorageProblem: (problem) => {
        const error = new Error(`History file ${problem.kind}: ${problem.error}`);
        void reportCrash("storage", error, problem.kind);
        void explainProblem("storage", error, storageProblemText(problem));
      },
      onFeedback: async (feedback) => {
        if (!app.isPackaged && !process.env.LANDROP_FEEDBACK_URL) return false;
        return sendFeedback(FEEDBACK_API, {
          ...feedback,
          source: "app",
          install: settings.usage ? settings.installId : undefined,
          version: app.getVersion(),
          os: process.platform,
          ...(TEST && { test: true }),
        });
      },
    });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE") return fail(err);
    dialog.showErrorBox(
      "AirVite is already running",
      `Another copy of AirVite (perhaps started from Terminal) is using port ${PORT}. Quit it, then open AirVite again.`,
    );
    return app.exit(1);
  }
  // The connection journal goes to the website every quarter of an hour while there's something new, and soon after a
  // drop, a failed delivery or a Restore. A development build sends nothing unless LANDROP_CONNECTIONS_URL is set.
  if (app.isPackaged || process.env.LANDROP_CONNECTIONS_URL) {
    const host = server;
    const uploader = journalUploader({
      url: CONNECTIONS_URL,
      journal: connectionJournal,
      device: () => ({
        id: host.identityId().toLowerCase(),
        name: host.deviceName() ?? "AirVite computer",
        platform: MAC ? "mac" : "windows",
        model: machineModel() ?? (MAC ? "Mac" : "Windows PC"),
        os: systemLine(),
        app: `${TEST ? "AirVite Test" : "AirVite"} ${app.getVersion()}`,
        network: currentMode() ? modeLine(currentMode()!) : undefined,
      }),
    });
    setTimeout(() => void uploader.run(), 60_000).unref();
    app.on("will-quit", () => uploader.stop());
  }
  // Quitting waits for the server to close: devices are told it's gone, its history files are closed and the port
  // is free for the next start. A close that hangs never keeps LANDrop open past 3 seconds.
  let closed = false;
  app.on("will-quit", (event) => {
    globalShortcut.unregisterAll();
    if (closed) return;
    closed = true;
    event.preventDefault();
    const closing = Promise.allSettled([server.close(), bluetooth?.stop()]);
    void Promise.race([closing, new Promise((resolve) => setTimeout(resolve, 3_000))]).then(() => app.exit(0));
  });
  // The window's own storage keeps its name and identity: cleared before any window opens, so it starts from nothing.
  if (wiped) await session.defaultSession.clearStorageData();

  app.setAboutPanelOptions({
    applicationName: NAME,
    applicationVersion: app.getVersion(),
    version: "",
    copyright: "© 2026 AirVite",
    credits: "Share messages and files with every device on your Wi-Fi.",
  });
  // Rebuilt on focus, so its checkboxes match changes made from the menu bar icon.
  app.on("browser-window-focus", () => Menu.setApplicationMenu(appMenu()));
  Menu.setApplicationMenu(appMenu());
  // From any app: phone mode on or off, bringing AirVite up. Taken by another app, it's just not there.
  if (!globalShortcut.register(PHONE_KEY, togglePhoneMode)) console.warn(`[window] ${PHONE_KEY} is taken by another app`);
  // Only the chat window may read or change its own mode.
  ipcMain.handle("window:get", (event) => (event.sender === chatWindow?.webContents ? windowMode() : undefined));
  ipcMain.handle("window:set", (event, change: { phone?: unknown; onTop?: unknown }) => {
    if (event.sender !== chatWindow?.webContents) return undefined;
    if (typeof change?.phone === "boolean") setPhoneMode(change.phone);
    if (typeof change?.onTop === "boolean") setOnTop(change.onTop);
    return windowMode();
  });
  // Only the chat window's settings page may read or change these.
  const notificationSettings = () => ({ notifications: settings.notifications, previews: settings.previews, about: notifyAbout() });
  ipcMain.handle("notifications:get", (event) => (event.sender === chatWindow?.webContents ? notificationSettings() : undefined));
  ipcMain.handle("notifications:set", (event, change: { notifications?: unknown; previews?: unknown; about?: Record<string, unknown> }) => {
    if (event.sender !== chatWindow?.webContents) return undefined;
    if (typeof change?.notifications === "boolean") settings.notifications = change.notifications;
    if (typeof change?.previews === "boolean") settings.previews = change.previews;
    // Only the known switches, and only true or false, are kept.
    const about = notifyAbout();
    for (const key of Object.keys(about) as (keyof NotifyAbout)[]) {
      const on = change?.about?.[key];
      if (typeof on === "boolean") about[key] = on;
    }
    settings.notifyAbout = about;
    saveSettings();
    return notificationSettings();
  });
  // The chat window shows update progress in its header and asks to restart; nothing else may.
  const fromChat = (event: Electron.IpcMainInvokeEvent) => event.sender === chatWindow?.webContents;
  ipcMain.handle("problem:disk-full", (event) => fromChat(event) && diskFull);
  ipcMain.handle("problem:report", async (event, id: unknown) => {
    const told = fromChat(event) && typeof id === "string" ? toldProblems.get(id) : undefined;
    if (!told) return false;
    toldProblems.delete(id as string);
    return reportCrash(told.kind, told.error, undefined, true);
  });
  ipcMain.handle("update:get", (event) => (fromChat(event) ? updateState : undefined));
  ipcMain.handle("update:install", (event) => {
    if (!fromChat(event)) return;
    if (MOCK_UPDATE) return mockUpdate(0);
    void installDownloadedUpdate();
  });
  // Settings asks, without the dialogs the menu's Check for Updates shows: is there a newer version?
  ipcMain.handle("update:check", async (event) => {
    if (!fromChat(event)) return undefined;
    if (MOCK_UPDATE) return { latest: "0.2.5" };
    try {
      const latest = await latestRelease();
      offerUpdate(isNewer(latest.version, app.getVersion()) ? latest : undefined);
      if (availableUpdate) autoDownload(availableUpdate);
      return { latest: availableUpdate?.version };
    } catch {
      return { offline: true };
    }
  });
  ipcMain.handle("update:auto", (event, on?: unknown) => {
    if (!fromChat(event)) return undefined;
    if (typeof on === "boolean") {
      settings.autoUpdate = on;
      saveSettings();
      if (on && availableUpdate) autoDownload(availableUpdate);
    }
    return settings.autoUpdate;
  });
  ipcMain.handle("update:download", (event) => {
    if (!fromChat(event)) return;
    if (MOCK_UPDATE) return mockUpdate(1);
    const release = availableUpdate;
    if (!release || updateState.phase === "downloading" || updateState.phase === "ready") return;
    // No installer for this computer in the release: its page opens instead, as the menu's update does.
    if (!release.installerUrl) return void shell.openExternal(release.url);
    void downloadUpdate(release, release.installerUrl);
  });
  if (MOCK_UPDATE) mockUpdate(0);
  ipcMain.handle("app:info", (event) => (fromChat(event) ? { version: app.getVersion(), previous: settings.lastRunVersion, system: systemLine() } : undefined));
  ipcMain.handle("app:seen", (event) => {
    if (!fromChat(event)) return;
    settings.lastRunVersion = app.getVersion();
    saveSettings();
  });
  // A first install has nothing to compare with, so there is nothing new to explain.
  if (!settings.lastRunVersion) {
    settings.lastRunVersion = app.getVersion();
    saveSettings();
  }
  // The clipboard history is private to this computer: only its own chat window can read or change it.
  settings.clipboard = cleanSettings(settings.clipboard, DEFAULT_CLIPBOARD_SETTINGS);
  perf = perfRecorder(join(app.getPath("userData"), "perf.json"), () => settings.usage, () => !!chatWindow);
  const copiedPictures = join(app.getPath("userData"), "clipboard-pictures");
  const copied = clipboardHistory(join(app.getPath("userData"), "clipboard.json"), copiedPictures, settings.clipboard, (state) =>
    chatWindow?.webContents.send("clipboard:state", state),
  );
  ipcMain.handle("share:take", (event) => (fromChat(event) ? takeShared() : []));
  ipcMain.handle("clipboard:get", (event) => (fromChat(event) ? copied.state() : undefined));
  ipcMain.handle("clipboard:configure", (event, change: unknown) => {
    if (!fromChat(event)) return;
    settings.clipboard = cleanSettings(change, settings.clipboard);
    saveSettings();
    copied.configure(settings.clipboard);
  });
  ipcMain.handle("clipboard:shared", (event, id: unknown) => {
    if (fromChat(event) && typeof id === "string") copied.shared(id);
  });
  ipcMain.handle("clipboard:remove", (event, id: unknown) => {
    if (fromChat(event) && typeof id === "string") copied.remove(id);
  });
  ipcMain.handle("clipboard:clear", (event) => {
    if (fromChat(event)) copied.clear();
  });
  // A Clipboard picture added to a new share link: written into AirVite's own folder (a share link is read from a
  // file on this computer) under its own name, so it stays while the link does even if the Clipboard drops it.
  ipcMain.handle("files:keep", async (event, data: unknown, name: unknown) => {
    if (!fromChat(event) || !(data instanceof Uint8Array) || data.length > MAX_CLIP_PICTURE_BYTES || typeof name !== "string") return undefined;
    const safe = name.replace(/[/\\:]/g, "_").slice(-120) || "picture";
    const dir = join(app.getPath("userData"), "share-pictures", randomUUID());
    try {
      mkdirSync(dir, { recursive: true });
      const path = join(dir, safe);
      await writeFile(path, data);
      return path;
    } catch {
      return undefined;
    }
  });
  // A file kept above that never went into a link (a note taken out before Create link): it goes, with its folder.
  ipcMain.handle("files:forget", async (event, path: unknown) => {
    if (!fromChat(event) || typeof path !== "string") return;
    const dir = dirname(resolve(path));
    if (dirname(dir) === resolve(app.getPath("userData"), "share-pictures")) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  });
  // A copied picture's bytes, to show or share; and a picture to put on this computer's clipboard.
  ipcMain.handle("clipboard:picture", async (event, id: unknown) => (fromChat(event) && typeof id === "string" ? copied.picture(id) : undefined));
  ipcMain.handle("clipboard:write-picture", async (event, data: unknown) =>
    fromChat(event) && data instanceof Uint8Array && data.length <= MAX_CLIP_PICTURE_BYTES ? copied.writePicture(Buffer.from(data)) : false,
  );
  // A HEIC or HEIF photo the window can't draw, as a JPEG made by the computer (macOS reads them; Windows with its
  // HEIF extension). Nothing when it can't: the window makes one itself then. The photo itself is never changed.
  ipcMain.handle("picture:jpeg", async (event, data: unknown, side: unknown) => {
    if (!fromChat(event) || !(data instanceof Uint8Array) || data.length > MAX_HEIC_BYTES || typeof side !== "number" || !(side > 0 && side <= 4096)) return undefined;
    const path = join(tmpdir(), `landrop-${randomUUID()}.heic`);
    try {
      await writeFile(path, data);
      const picture = await nativeImage.createThumbnailFromPath(path, { width: side, height: side });
      return picture.isEmpty() ? undefined : picture.toJPEG(85);
    } catch {
      return undefined;
    } finally {
      void rm(path, { force: true });
    }
  });
  ipcMain.handle("clipboard:copied", async (event) => {
    if (fromChat(event)) await copied.copied();
  });
  ipcDevMode(fromChat, (fill) => server.testData(fill));
  inviteGuest = () => server.guestInvite()?.url;
  // This computer's own network, for the pill at the top of its window: a window opened mid-change asks once.
  ipcMain.handle("network:get", (event) => (fromChat(event) ? server.networkState() : undefined));
  // The Wi-Fi sheet explains why LANDrop asks for Location before asking; only it may ask, and only on a Mac.
  ipcMain.handle("wifi:location", async (event) => {
    if (!fromChat(event) || !readWifi) return undefined;
    const { location } = await readWifi();
    // Allowed in System Settings since: the name is read now, not only on the next network change.
    if (location === "allowed") await server.readWifiName();
    return location;
  });
  ipcMain.handle("wifi:ask", async (event) => {
    if (!fromChat(event) || !readWifi) return undefined;
    const { location } = await readWifi(true);
    if (location === "allowed") await server.readWifiName();
    // Said no before: macOS won't ask again, so its Location settings open instead.
    else if (location === "denied" || location === "off")
      void shell.openExternal(MAC ? "x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices" : "ms-settings:privacy-location");
    return location;
  });
  // Settings → Storage: what this app keeps besides the chats, which the host measures itself.
  ipcMain.handle("storage:get", async (event) => {
    if (!fromChat(event)) return undefined;
    const pictures = await readdir(copiedPictures).catch(() => [] as string[]);
    const sizes = await Promise.all(["clipboard.json", ...pictures.map((p) => join("clipboard-pictures", p))].map((f) => stat(join(app.getPath("userData"), f)).then((s) => s.size, () => 0)));
    const clipboard = sizes.reduce((a, b) => a + b, 0);
    return { clipboard, cache: await session.defaultSession.getCacheSize() };
  });
  ipcMain.handle("storage:clear-cache", async (event) => {
    if (fromChat(event)) await session.defaultSession.clearCache();
  });
  // Settings → Storage → Clear Wi-Fi Lounge now / Clear all content now: the chat window only, never a guest's browser,
  // and only once this computer's owner confirms it's them. Says why it didn't, when it didn't.
  ipcMain.handle("storage:clear-lounge", async (event) => {
    if (!fromChat(event)) return;
    const owner = await confirmOwner("clear the Wi-Fi Lounge on this computer");
    if (owner !== "confirmed") return owner;
    await server.clearLounge();
  });
  ipcMain.handle("storage:clear-content", async (event) => {
    if (!fromChat(event)) return;
    const owner = await confirmOwner("clear all its chats, files and clipboard history");
    if (owner !== "confirmed") return owner;
    // The clipboard history in memory too, not only its files; then the host's chats, files and Lounge (see clearContent).
    copied.clear();
    await server.clearContent();
  });
  // Settings → Storage → Delete old files, a chat's files, or a lower Keep at most: the owner confirms it's them first.
  ipcMain.handle("storage:confirm-delete", async (event) => {
    if (!fromChat(event)) return "failed";
    const owner = await confirmOwner("delete files from this computer");
    if (owner !== "confirmed") return owner;
  });
  ipcMain.handle("guest:leave", (event) => {
    if (event.sender === guest?.bar.webContents) closeGuest();
  });

  tray = new Tray(ICON);
  tray.setToolTip(NAME);
  // Built on every click, so the address and checkboxes are always current.
  const popUp = () => tray?.popUpContextMenu(menu());
  tray.on("click", popUp);
  tray.on("right-click", popUp);

  powerMonitor.on("on-ac", updateKeepAwake);
  powerMonitor.on("on-battery", updateKeepAwake);
  updateKeepAwake();

  void checkForUpdates({ quiet: true });
  setInterval(() => void checkForUpdates({ quiet: true }), UPDATE_CHECK_MS).unref();
  // Every time AirVite comes to the front, so a new version is offered without Check for Updates.
  app.on("browser-window-focus", () => {
    if (Date.now() - lastUpdateCheck >= FOCUS_CHECK_MS) void checkForUpdates({ quiet: true });
  });
  // A minute after start, so it never competes with opening, then about once a day while LANDrop stays open.
  setTimeout(() => void reportUsage(), 60_000).unref();
  setInterval(() => void reportUsage(), 24 * 60 * 60 * 1000).unref();

  if (app.isPackaged && !settings.askedAboutLogin) await askAboutLogin();
  // Started by the Mac at login: stay quietly in the menu bar or tray, unless files were sent to it.
  started = true;
  if (!app.getLoginItemSettings().wasOpenedAtLogin || hasShared()) openChat();
}

function menu(): Menu {
  const urls = joinUrls(PORT);
  return Menu.buildFromTemplate([
    {
      label: urls.length ? `Running at ${urls[0].replace("http://", "")}` : "Not connected to a network",
      enabled: false,
    },
    ...quickActions(),
    { type: "separator" },
    ...optionItems(),
    { type: "separator" },
    ...updateMenuItems(),
    { label: "About AirVite", click: () => app.showAboutPanel() },
    { label: "Check for Updates…", click: () => void checkForUpdates() },
    { type: "separator" },
    { label: "Quit AirVite", click: () => app.quit() },
  ]);
}

function quickActions(): MenuItemConstructorOptions[] {
  return [
    { label: "Open AirVite", accelerator: "CmdOrCtrl+O", click: () => openChat() },
    // The key works from any app (registered in start); here it's only shown.
    { label: "Phone Mode", type: "checkbox", checked: !!settings.phoneMode, accelerator: PHONE_KEY, registerAccelerator: false, click: (item) => setPhoneMode(item.checked) },
    { label: "Keep on Top", type: "checkbox", checked: !!settings.onTop, click: (item) => setOnTop(item.checked) },
    // A browser joins as a guest, from the window's Invite a guest.
    { label: "Invite a Guest…", accelerator: "CmdOrCtrl+J", click: () => openChat("#/invite") },
    // Files and words for anyone on the Wi-Fi, from a link or QR: the window's Share links, on a new one.
    { label: "New Share Link…", click: () => openChat("#/shares/new") },
    {
      label: "Copy Guest Invite Link",
      accelerator: "CmdOrCtrl+Shift+C",
      enabled: joinUrls(PORT).length > 0,
      click: () => {
        const url = inviteGuest?.();
        if (url) clipboard.writeText(url);
      },
    },
  ];
}

function optionItems(): MenuItemConstructorOptions[] {
  return [
    {
      label: "Start at Login",
      type: "checkbox",
      checked: app.getLoginItemSettings().openAtLogin,
      // Only the installed app can be a login item; a development build would register Electron itself.
      enabled: app.isPackaged,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }),
    },
    {
      label: "Notify Me About New Messages",
      type: "checkbox",
      checked: settings.notifications,
      click: (item) => {
        settings.notifications = item.checked;
        saveSettings();
      },
    },
    {
      label: "Show Message Text in Notifications",
      type: "checkbox",
      checked: settings.previews,
      enabled: settings.notifications,
      click: (item) => {
        settings.previews = item.checked;
        saveSettings();
      },
    },
    { type: "separator" },
    {
      label: "Share Anonymous Usage Statistics",
      type: "checkbox",
      checked: settings.usage,
      click: (item) => {
        settings.usage = item.checked;
        saveSettings();
        // Turned off: what was measured so far is dropped, never sent later.
        if (!settings.usage) perf?.reset();
      },
    },
    // Beta: the connection journal always goes (connection-journal.ts); consent comes before the store launch.
    { label: "Beta: Connection Logs Are Sent (Device Names, Wi-Fi Addresses)", enabled: false },
    { label: "What Is Shared…", click: () => void shell.openExternal(`${WEBSITE}/privacy.html`) },
    { type: "separator" },
    {
      label: `Keep ${COMPUTER === "Mac" ? "Mac" : "Computer"} Awake While Plugged In`,
      type: "checkbox",
      checked: settings.keepAwake,
      click: (item) => {
        settings.keepAwake = item.checked;
        saveSettings();
        updateKeepAwake();
      },
    },
  ];
}

/** The menu at the top of the screen, shown while a LANDrop window is open. */
function appMenu(): Menu {
  return Menu.buildFromTemplate([
    {
      label: "AirVite",
      submenu: [
        { label: "About AirVite", click: () => app.showAboutPanel() },
        { label: "Check for Updates…", click: () => void checkForUpdates() },
        { type: "separator" },
        ...optionItems(),
        { type: "separator" },
        ...(MAC ? ([{ role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }] as const) : []),
        { label: "Quit AirVite", accelerator: "CmdOrCtrl+Q", click: () => app.quit() },
      ],
    },
    { label: "File", submenu: [...quickActions(), { type: "separator" }, { role: "close" }] },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        ...(app.isPackaged ? [] : [{ role: "toggleDevTools" } as const]),
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        { label: "AirVite Website", click: () => void shell.openExternal(WEBSITE) },
        { label: "Release Notes", click: () => void shell.openExternal(`https://github.com/${REPO}/releases`) },
      ],
    },
  ]);
}

/**
 * LANDrop lives in the menu bar, with no Dock icon or app menu. While one of its windows is open it
 * becomes a regular app, so the window can be found with Cmd-Tab and the menu at the top of the screen.
 */
function trackWindow(window: BrowserWindow) {
  void app.dock?.show();
  window.on("closed", () => {
    if (BrowserWindow.getAllWindows().length === 0) app.dock?.hide();
  });
}

/** The per-kind switches, each on unless turned off: a settings file from before them has none. */
function notifyAbout(): NotifyAbout {
  return { ...DEFAULT_NOTIFY_ABOUT, ...settings.notifyAbout };
}

/** Tells the user a message arrived, unless they're already looking at LANDrop. */
function notifyMessage(event: Parameters<typeof describeMessage>[0]) {
  if (!settings.notifications || !wantsMessage(event, notifyAbout()) || !Notification.isSupported() || chatWindow?.isFocused()) return;
  const { title, body } = describeMessage(event, settings.previews);
  const notification = new Notification({ title, body });
  // Opens on the message itself, as the web app's address for it says.
  notification.on("click", () => openChat(`#/chat/${encodeURIComponent(event.message.chatId)}/${event.message.id}`));
  // Windows says when it won't show one (notifications off for LANDrop, or no shortcut to show it under).
  notification.on("failed", (_event, error) => console.error("Windows didn't show a notification:", error));
  notification.show();
}

/**
 * Tells the user someone reacted to one of their own messages, as a message in that chat would (its switch, and never
 * while they're looking at AirVite). This computer has no per-chat mute: turning that chat's kind off silences it.
 */
function notifyReaction(event: Parameters<typeof describeReaction>[0]) {
  if (!settings.notifications || !wantsMessage({ message: event.message }, notifyAbout()) || !Notification.isSupported() || chatWindow?.isFocused()) return;
  const { title, body } = describeReaction(event, settings.previews);
  const notification = new Notification({ title, body });
  notification.on("click", () => openChat(`#/chat/${encodeURIComponent(event.message.chatId)}/${event.message.id}`));
  notification.show();
}

/** Tells the user about something new in the Notifications tab, like a new device joining. Opens what it's about. */
function notifyUpdate({ kind, text, link }: { kind: Parameters<typeof wantsNotification>[0]; text: string; link: string }) {
  if (!settings.notifications || !wantsNotification(kind, notifyAbout()) || !Notification.isSupported() || chatWindow?.isFocused()) return;
  const notification = new Notification({ title: "AirVite", body: text });
  notification.on("click", () => openChat(link));
  notification.show();
}

/**
 * Someone on the Wi-Fi asks to open one of this computer's private share links: said even with the window in front,
 * as they're waiting for an answer. Opens that link's screen, where Allow and Reject are.
 */
function notifyShareRequest({ name, link }: { name: string; link: string }) {
  if (!settings.notifications || !Notification.isSupported()) return;
  const notification = new Notification({ title: "AirVite", body: `${name} wants to open your link` });
  notification.on("click", () => openChat(link));
  notification.show();
}

/**
 * Asks GitHub for the latest release. A manual check always answers; the background one stays quiet
 * unless there is something new it hasn't announced yet. LANDrop itself never needs the internet.
 */
/** The newest release on GitHub. Throws when it can't be reached. */
async function latestRelease(): Promise<Release> {
  const response = await fetch(RELEASES_URL, {
    headers: { Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  if (!TEST) return releaseFrom((await response.json()) as Parameters<typeof releaseFrom>[0]);
  // No beta out yet: this one is as new as it gets.
  return newestBeta((await response.json()) as Parameters<typeof newestBeta>[0]) ?? { version: app.getVersion(), url: `https://github.com/${REPO}/releases` };
}

async function checkForUpdates({ quiet = false } = {}) {
  let latest: Release;
  lastUpdateCheck = Date.now();
  try {
    latest = await latestRelease();
  } catch {
    if (quiet) return;
    await dialog.showMessageBox({
      type: "warning",
      message: "Couldn't check for updates",
      detail: "Checking needs an internet connection. AirVite itself keeps working on your Wi-Fi without one.",
    });
    return;
  }
  if (!isNewer(latest.version, app.getVersion())) {
    offerUpdate(undefined);
    if (!quiet) await dialog.showMessageBox({ message: "AirVite is up to date", detail: `You have the latest version, ${app.getVersion()}.` });
    return;
  }
  offerUpdate(latest);
  if (!quiet) return showUpdate(latest);
  if (autoDownload(latest)) return;
  if (settings.announcedVersion === latest.version) return;
  settings.announcedVersion = latest.version;
  saveSettings();
  if (!Notification.isSupported()) return void showUpdate(latest);
  const notification = new Notification({ title: `AirVite ${latest.version} is available`, body: "Click to update." });
  notification.on("click", () => void showUpdate(latest));
  notification.show();
}

/** Preview only: LANDROP_MOCK_UPDATE=1 walks the header through offered, downloading and ready; Restart starts over. */
const MOCK_UPDATE = process.env.LANDROP_MOCK_UPDATE === "1";
let mockTimer: NodeJS.Timeout | undefined;
function mockUpdate(step: 0 | 1) {
  const version = "0.2.5";
  const total = 133_000_000;
  clearInterval(mockTimer);
  if (step === 0) return setUpdateState({ phase: "available", version });
  let received = 0;
  setUpdateState({ phase: "downloading", version, received, total });
  mockTimer = setInterval(() => {
    received = Math.min(total, received + total / 40);
    setUpdateState(received < total ? { phase: "downloading", version, received, total } : { phase: "ready", version });
    if (received >= total) clearInterval(mockTimer);
  }, 250);
}

/** Sends today's anonymous usage ping, unless it's turned off or this is a development build. */
/** Crashes already sent this run: a crash that repeats in a loop is reported once. */
const reportedCrashes = new Set<string>();

/** Sends what failed and on which computer to the developer's website, unless usage sharing is off or this is a development build. */
type CrashKind = "main" | "renderer" | "process" | "storage";

/**
 * Sends what failed and on which computer to the developer's website; resolves whether it was accepted. On its own
 * it reports each crash once a run, and only while usage sharing is on. `asked` is the user pressing Report: that
 * always sends, however often. A development build sends nothing unless LANDROP_CRASH_URL is set.
 */
async function reportCrash(kind: CrashKind, error: unknown, reason?: string, asked = false): Promise<boolean> {
  if (!app.isPackaged && !process.env.LANDROP_CRASH_URL) return false;
  if (!asked && !settings.usage) return false;
  const err = error instanceof Error ? error : new Error(String(error));
  // Paths under the home folder would carry the user's account name.
  const scrub = (text: string) => text.split(homedir()).join("~");
  const key = `${kind}:${err.message}:${err.stack?.split("\n")[1] ?? ""}`;
  if (!asked && reportedCrashes.has(key)) return false;
  reportedCrashes.add(key);
  if (!settings.installId) {
    settings.installId = randomUUID();
    saveSettings();
  }
  return sendFeedback(CRASH_URL, {
    kind,
    asked,
    message: scrub(err.message || err.name),
    stack: err.stack && scrub(err.stack),
    reason,
    version: app.getVersion(),
    os: process.platform,
    system: app.isReady() ? systemLine() : undefined,
    model: machineModel(),
    uptime: process.uptime(),
    install: settings.installId,
    ...(TEST && { test: true }),
  });
}

/** Problems told in the window, by the id its Report button sends back. */
/** Whether the disk is too full to take more (space.ts `room`), for a window opened while it is. */
let diskFull = false;
const toldProblems = new Map<string, { kind: CrashKind; error: unknown }>();

/** Problems whose popup was shown lately, by kind: one that repeats doesn't bury the user in popups. */
const problemShownAt = new Map<string, number>();
const PROBLEM_QUIET_MS = 5 * 60 * 1000;

/**
 * Tells the user what went wrong and what to do, with a button to report it, for when it keeps happening.
 * The same kind of problem shows again only after a quiet spell.
 */
async function explainProblem(kind: CrashKind, error: unknown, text: { message: string; detail: string }) {
  const key = `${kind}:${text.message}`;
  if (Date.now() - (problemShownAt.get(key) ?? 0) < PROBLEM_QUIET_MS) return;
  problemShownAt.set(key, Date.now());
  if (!app.isReady()) return dialog.showErrorBox(text.message, text.detail);
  // In the window when it's showing, as its own sheet, rather than a system popup over it.
  if (chatWindow && !chatWindow.isDestroyed() && chatWindow.isVisible()) {
    const id = randomUUID();
    toldProblems.set(id, { kind, error });
    chatWindow.webContents.send("problem:show", { id, message: text.message, detail: text.detail });
    return;
  }
  const { response } = await dialog.showMessageBox({
    type: "warning",
    message: text.message,
    detail: text.detail,
    buttons: ["OK", "Report This Problem"],
    defaultId: 0,
    cancelId: 0,
  });
  if (response !== 1) return;
  const sent = await reportCrash(kind, error, undefined, true);
  await dialog.showMessageBox({
    type: sent ? "info" : "warning",
    message: sent ? "Thanks, it's been reported" : "Couldn't send the report",
    detail: sent ? "The details went to AirVite's developer, so it can be fixed." : "Check this computer's internet connection, then try Report again next time it happens.",
  });
}

/** What the user is told when LANDrop's history folder gets in the way. */
function storageProblemText(problem: StorageProblem): { message: string; detail: string } {
  const folder = problem.folder.split(homedir()).join("~");
  if (problem.kind === "full") {
    return {
      message: "This " + COMPUTER + "'s disk is full",
      detail: `AirVite couldn't save the latest message or file because there's no free space left. Everything saved before is safe.\n\nWhat to do: free up some space, for example by emptying the Trash or removing large downloads, then send again.`,
    };
  }
  if (problem.kind === "lost") {
    return {
      message: "AirVite's history folder was removed",
      detail: `The folder that keeps this network's chats and files (${folder}) was deleted or moved while AirVite was running, so AirVite started a new one. New chats are saved as usual.\n\nWhat to do: if you moved it yourself, quit AirVite, put the folder back, then open AirVite again.`,
    };
  }
  return {
    message: "AirVite can't save right now",
    detail: `Something on this ${COMPUTER} is keeping AirVite out of its history folder (${folder}). This can happen for a moment after waking from sleep, or when a cleanup, sync or security app is working on that folder.\n\nWhat to do: try again in a moment. If it keeps happening, quit AirVite and open it again, and make sure no app is cleaning or syncing the .landrop folder in your home folder.`,
  };
}

/** The computer's model, for example "MacBookPro18,3"; unknown elsewhere. */
function machineModel(): string | undefined {
  if (!MAC) return undefined;
  try {
    return execFileSync("sysctl", ["-n", "hw.model"], { encoding: "utf8", timeout: 2000 }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** This computer's IPv4 addresses, for Developer mode's notes of each network change. */
function ownAddressesLine(): string {
  return (
    Object.entries(networkInterfaces())
      .flatMap(([name, list]) => (list ?? []).filter((n) => n.family === "IPv4" && !n.internal).map((n) => `${name} ${n.address}`))
      .join(", ") || "no addresses"
  );
}

/** A screenshot made small enough to send: at most 1280 on its long side, as a JPEG, kept by Developer mode. */
function keepShot(image: Electron.NativeImage): { name: string; url: string } | undefined {
  if (!dev?.on || image.isEmpty()) return undefined;
  const { width, height } = image.getSize();
  const scale = 1280 / Math.max(width, height);
  const small = scale < 1 ? image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: "good" }) : image;
  // The website takes about 900 KB a file; a busy screen at 70% is far under that, but a photo may not be.
  let jpeg = small.toJPEG(70);
  for (let quality = 55; jpeg.length > 850_000 && quality >= 25; quality -= 15) jpeg = small.toJPEG(quality);
  if (jpeg.length > 850_000) return undefined;
  const name = dev.keepShot(jpeg);
  return name ? { name, url: `data:image/jpeg;base64,${jpeg.toString("base64")}` } : undefined;
}

/** Developer mode's calls from the chat window, the only window that may make them. Nothing here may throw into the app. */
function ipcDevMode(fromChat: (event: Electron.IpcMainInvokeEvent) => boolean, testData: (fill: boolean) => Promise<string>) {
  const guard =
    <A extends unknown[], R>(work: (...args: A) => R) =>
    async (event: Electron.IpcMainInvokeEvent, ...args: A) => {
      if (!fromChat(event) || !dev) return undefined;
      try {
        return await work(...args);
      } catch (err) {
        console.error("Developer mode:", err);
        return undefined;
      }
    };
  ipcMain.handle("dev:get", guard(() => dev!.state()));
  ipcMain.handle(
    "dev:set",
    guard((on: unknown) => {
      if (typeof on !== "boolean") return dev!.state();
      settings.devMode = on;
      saveSettings();
      if (on) dev!.start();
      else dev!.stop();
      return dev!.state();
    }),
  );
  ipcMain.handle("dev:capture", guard(async () => (chatWindow ? keepShot(await chatWindow.webContents.capturePage()) : undefined)));
  ipcMain.handle(
    "dev:attach",
    guard((bytes: unknown) => (bytes instanceof Uint8Array && bytes.length < 40_000_000 ? keepShot(nativeImage.createFromBuffer(Buffer.from(bytes))) : undefined)),
  );
  // A screen recording is made in the window from these frames: no screen-recording permission is needed for its own window.
  ipcMain.handle(
    "dev:frame",
    guard(async () => {
      if (!chatWindow) return undefined;
      const image = await chatWindow.webContents.capturePage();
      const { width, height } = image.getSize();
      const scale = 1280 / Math.max(width, height);
      return (scale < 1 ? image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: "best" }) : image).toJPEG(85);
    }),
  );
  ipcMain.handle("dev:keepVideo", guard((bytes: unknown) => (bytes instanceof Uint8Array ? dev!.keepVideo(Buffer.from(bytes)) : undefined)));
  ipcMain.handle("dev:video", guard((name: unknown) => (typeof name === "string" && name.endsWith(".mp4") ? dev!.shot(name) : undefined)));
  ipcMain.handle(
    "dev:shot",
    guard((name: unknown) => {
      const jpeg = typeof name === "string" ? dev!.shot(name) : undefined;
      return jpeg && `data:image/jpeg;base64,${jpeg.toString("base64")}`;
    }),
  );
  ipcMain.handle(
    "dev:save",
    guard((issue: { id?: unknown; title?: unknown; points?: unknown; shots?: unknown; video?: unknown }) => {
      const strings = (list: unknown) => (Array.isArray(list) ? list.filter((s): s is string => typeof s === "string") : []);
      if (typeof issue?.title !== "string") return;
      return dev!.write({
        id: typeof issue.id === "string" ? issue.id : undefined,
        title: issue.title,
        points: strings(issue.points),
        shots: strings(issue.shots),
        video: typeof issue.video === "string" ? issue.video : undefined,
      });
    }),
  );
  ipcMain.handle("dev:discard", guard((names: unknown) => dev!.discard(Array.isArray(names) ? names.filter((s): s is string => typeof s === "string") : [])));
  ipcMain.handle("dev:delete", guard((id: unknown) => typeof id === "string" && dev!.delete(id)));
  ipcMain.handle("dev:retry", guard(() => dev!.retry()));
  // Development builds only, as on the Android app's debug builds: made-up devices, chats and files to try the app with.
  ipcMain.handle(
    "dev:testData",
    guard((fill: unknown) =>
      dev!.on && !app.isPackaged && typeof fill === "boolean" ? testData(fill).catch((err: Error) => `Couldn't: ${err.message}`) : undefined,
    ),
  );
  // Every device's issues, and their pictures and recordings, from the website: the window can't fetch it across origins.
  ipcMain.handle("dev:shared", guard(() => (dev!.on ? readShared() : undefined)));
  ipcMain.handle("dev:remote", guard((path: unknown) => (dev!.on && typeof path === "string" ? readRemoteFile(path) : undefined)));
  ipcMain.handle(
    "dev:error",
    guard((error: { message?: unknown; stack?: unknown }) => {
      const err = new Error(typeof error?.message === "string" ? error.message.slice(0, 500) : "Unknown error");
      if (typeof error?.stack === "string") err.stack = error.stack.slice(0, 4000);
      dev!.failed("Window error", err);
    }),
  );
}

/** This computer as shown to the person sending feedback, for example "macOS 15.2 (Apple silicon)". */
function systemLine(): string {
  const name = MAC ? "macOS" : process.platform === "win32" ? "Windows" : "Linux";
  const chip = process.arch === "arm64" ? (MAC ? "Apple silicon" : "ARM") : MAC ? "Intel" : "64-bit";
  return `${name} ${process.getSystemVersion()} (${chip})`;
}

async function reportUsage() {
  if (!settings.usage || (!app.isPackaged && !process.env.LANDROP_USAGE_URL)) return;
  if (!settings.installId) {
    settings.installId = randomUUID();
    saveSettings();
  }
  const counts = (await fetch(`http://localhost:${PORT}${routes.usage}`)
    .then((r) => (r.ok ? r.json() : undefined))
    .catch(() => undefined)) as { devices?: number; messages?: number; files?: number; platforms?: Partial<UsagePing["platforms"]> } | undefined;
  const performance = await perf?.summary(DATA_DIR);
  const sent = await sendUsagePing(USAGE_URL, {
    id: settings.installId,
    version: app.getVersion(),
    os: process.platform,
    arch: process.arch,
    guests: counts?.devices ?? 0,
    messages: counts?.messages ?? 0,
    files: counts?.files ?? 0,
    platforms: {
      ios: counts?.platforms?.ios ?? 0,
      android: counts?.platforms?.android ?? 0,
      desktop: counts?.platforms?.desktop ?? 0,
      other: counts?.platforms?.other ?? 0,
    },
    ...(performance && { perf: performance }),
    ...(TEST && { test: true }),
  });
  if (sent && performance) perf?.reset();
}

/** The menu entry for an update: what's new, progress while downloading, or restart once it's here. */
function updateMenuItems(): MenuItemConstructorOptions[] {
  if (updateState.phase === "downloading") {
    const percent = updateState.total ? Math.round((updateState.received / updateState.total) * 100) : 0;
    return [{ label: `Downloading AirVite ${updateState.version}… ${percent}%`, enabled: false }];
  }
  if (updateState.phase === "ready") {
    return [{ label: `Restart to Update to AirVite ${updateState.version}…`, click: () => void installDownloadedUpdate() }];
  }
  return availableUpdate ? [{ label: `Update Available: AirVite ${availableUpdate.version}…`, click: () => void showUpdate(availableUpdate!) }] : [];
}

/**
 * Keeps the newest release on offer, and the chat window's update strip saying so with its Update button, until it's
 * taken: it stays up whenever the window is open. A download under way or done is left alone.
 */
function offerUpdate(release: Release | undefined) {
  availableUpdate = release;
  if (updateState.phase === "downloading" || updateState.phase === "ready") return;
  if (release) setUpdateState({ phase: "available", version: release.version });
  else if (updateState.phase === "available") setUpdateState({ phase: "idle" });
}

function setUpdateState(next: UpdateState) {
  updateState = next;
  chatWindow?.webContents.send("update:state", next);
  tray?.setToolTip(next.phase === "downloading" ? `${NAME}: downloading ${next.version}` : NAME);
}

/**
 * Offers a release to download and install right here. The words are always the same, never the release's own
 * notes: a native window can't scroll, and What's new in the app tells it better (it opens after the update).
 */
async function showUpdate(release: Release) {
  if (updateState.phase === "downloading") return openChat();
  if (updateState.phase === "ready") return void installDownloadedUpdate();
  const { response } = await dialog.showMessageBox({
    message: `AirVite ${release.version} is available`,
    detail: [
      `You have ${app.getVersion()}.`,
      "",
      "See what's new in AirVite after it updates: it opens on its own, and stays in Settings → About AirVite → What's new.",
      "",
      release.installerUrl
        ? "AirVite downloads it here, then restarts into the new version."
        : "This release has no installer for this computer yet; the release page opens instead.",
    ].join("\n"),
    buttons: [release.installerUrl ? "Download and Install" : "Open Release Page", "Later"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) return;
  if (!release.installerUrl) return void shell.openExternal(release.url);
  void downloadUpdate(release, release.installerUrl);
}

/**
 * With Update automatically on, starts downloading a new version in the background; the chat window's
 * banner then offers Restart. True when it took the update, so it isn't announced as well. Only the
 * installed app does this: a development build would fetch real installers it can't use.
 */
function autoDownload(release: Release): boolean {
  if (!settings.autoUpdate || !release.installerUrl || !app.isPackaged) return false;
  if (updateState.phase === "idle" || updateState.phase === "available" || updateState.phase === "failed") {
    void downloadUpdate(release, release.installerUrl, { background: true });
  }
  return true;
}

/**
 * An update downloaded earlier and never restarted into installs now, before anything opens, and the new
 * version starts in its place. True when LANDrop is quitting for it. A file that's gone, altered or no
 * longer newer is forgotten, and the background check fetches it again.
 */
async function installPendingUpdate(): Promise<boolean> {
  const pending = settings.pendingUpdate;
  if (!pending) return false;
  const usable =
    isNewer(pending.version, app.getVersion()) &&
    existsSync(pending.file) &&
    (!pending.sha256 || (await fileSha256(pending.file).catch(() => undefined)) === pending.sha256);
  if (!usable) {
    settings.pendingUpdate = undefined;
    saveSettings();
    return false;
  }
  downloadedInstaller = pending.file;
  // Where LANDrop can't replace itself (a development build, or a Mac copy outside a writable folder), the
  // banner offers Restart instead, which explains the way by hand.
  if (!app.isPackaged || (MAC && !(await canReplaceInPlace(runningBundle())))) {
    setUpdateState({ phase: "ready", version: pending.version });
    return false;
  }
  // Forgotten first: if the installer fails, the old version opens normally next time instead of trying again forever.
  settings.pendingUpdate = undefined;
  saveSettings();
  if (MAC) installOnMac(pending.file, runningBundle());
  else installOnWindows(pending.file);
  app.quit();
  return true;
}

async function downloadUpdate(release: Release, installerUrl: string, { background = false } = {}) {
  downloadAbort = new AbortController();
  if (!background) openChat();
  setUpdateState({ phase: "downloading", version: release.version, received: 0, total: 0 });
  try {
    downloadedInstaller = await downloadInstaller(
      installersDir(),
      installerUrl,
      checksumOf(release.installerDigest),
      (received, total) => setUpdateState({ phase: "downloading", version: release.version, received, total }),
      downloadAbort.signal,
    );
    settings.pendingUpdate = { version: release.version, file: downloadedInstaller, sha256: checksumOf(release.installerDigest) };
    saveSettings();
    setUpdateState({ phase: "ready", version: release.version });
    if (Notification.isSupported()) {
      const notification = new Notification({
        title: `AirVite ${release.version} is ready`,
        body: "Restart AirVite to update now, or it updates the next time it opens.",
      });
      notification.on("click", () => openChat());
      notification.show();
    }
  } catch (err) {
    // A background download fails quietly; the next check, a few hours on, tries again.
    if (background) return setUpdateState({ phase: "idle" });
    setUpdateState({ phase: "failed", version: release.version, message: (err as Error).message });
    const { response } = await dialog.showMessageBox({
      type: "warning",
      message: "Couldn't download the update",
      detail: `${(err as Error).message}. Your current version keeps working.`,
      buttons: ["Try Again", "Open Release Page", "Cancel"],
      defaultId: 0,
      cancelId: 2,
    });
    setUpdateState({ phase: "idle" });
    if (response === 0) void downloadUpdate(release, installerUrl);
    if (response === 1) void shell.openExternal(release.url);
  }
}

/** Quits LANDrop and lets the installer swap in the downloaded version, which then opens. */
async function installDownloadedUpdate() {
  const installer = downloadedInstaller;
  if (updateState.phase !== "ready" || !installer) return;
  // Only the installed app can replace itself; a development build just shows where the file is.
  if (!app.isPackaged) return void shell.showItemInFolder(installer);
  if (MAC) {
    const bundle = runningBundle();
    if (!(await canReplaceInPlace(bundle))) {
      await dialog.showMessageBox({
        message: "Finish the update by hand",
        detail: "AirVite can't replace itself where it is now. The installer opens next: drag AirVite into Applications.",
      });
      return void shell.openPath(installer);
    }
    installOnMac(installer, bundle);
  } else {
    installOnWindows(installer);
  }
  app.quit();
}

async function askAboutLogin() {
  const { response } = await dialog.showMessageBox({
    type: "question",
    message: "Start AirVite when you log in?",
    detail:
      `AirVite runs quietly in the ${TRAY}, so phones on this Wi-Fi can reach it whenever this ${COMPUTER} is awake. You can change this anytime from the ${TRAY} icon.`,
    buttons: ["Start at Login", "Not Now"],
    defaultId: 0,
    cancelId: 1,
  });
  app.setLoginItemSettings({ openAtLogin: response === 0 });
  settings.askedAboutLogin = true;
  saveSettings();
}

/** Stops idle sleep while on power, if the user asked; a closed lid still sleeps, which neither macOS nor Windows lets apps prevent. */
function updateKeepAwake() {
  const wanted = settings.keepAwake && !powerMonitor.isOnBatteryPower();
  if (wanted && awakeBlocker === undefined) awakeBlocker = powerSaveBlocker.start("prevent-app-suspension");
  if (!wanted && awakeBlocker !== undefined) {
    powerSaveBlocker.stop(awakeBlocker);
    awakeBlocker = undefined;
  }
}

function saveSettings() {
  writeFileSync(settingsFile(), JSON.stringify(settings));
}

/**
 * Another computer's LANDrop on this Wi-Fi (Devices → Join) opens inside the chat window; links to
 * other sites open in the browser, not inside LANDrop.
 */
function openLinks(contents: Electron.WebContents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (isLanDropAddress(url)) openOtherLanDrop(url);
    else if (/^https?:/.test(url) || SETTINGS_PAGES.includes(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  // Nor may a page take the window itself anywhere but its own LANDrop: a public site would look like
  // LANDrop, and another computer's page must never inherit this window's preload.
  const stayHome = (event: { preventDefault(): void }, url: string) => {
    if (sameOrigin(url, contents.getURL())) return;
    event.preventDefault();
    if (isLanDropAddress(url)) openOtherLanDrop(url);
    else if (/^https?:/.test(url)) void shell.openExternal(url);
  };
  contents.on("will-navigate", (event) => stayHome(event, event.url));
  contents.on("will-redirect", (event) => stayHome(event, event.url));
}

/**
 * The System Settings pages the window links to: Local Network access, Bluetooth access, Bluetooth itself, and notifications.
 * Only these: a page can't open any other app through the window.
 */
const SETTINGS_PAGES = [
  "x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork",
  "x-apple.systempreferences:com.apple.preference.security?Privacy_Bluetooth",
  "x-apple.systempreferences:com.apple.BluetoothSettings",
  // Settings › Notifications' strip: the system's own notification settings.
  "x-apple.systempreferences:com.apple.Notifications-Settings.extension",
  "ms-settings:notifications",
  // Restore connection's check: a VPN on, no Wi-Fi, no local address (lan-server app.ts connectionCheck).
  "x-apple.systempreferences:com.apple.Network-Settings.extension",
  "ms-settings:network-status",
  "ms-settings:network-vpn",
  "ms-settings:network-wifi",
];

function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

/** A plain-HTTP address on the local network, the only kind a LANDrop host serves. */
function isLanDropAddress(url: string): boolean {
  try {
    const { protocol, origin } = new URL(url);
    return protocol === "http:" && isAllowedOrigin(origin);
  } catch {
    return false;
  }
}

/** Height of the bar above another computer's LANDrop. */
const GUEST_BAR = 36;

/**
 * Someone else's LANDrop is a guest page, as on a phone: no preload, so it can't reach this app. It
 * covers the chat window, one at a time, under a bar back to this computer's own LANDrop.
 */
function openOtherLanDrop(url: string) {
  openChat();
  const window = chatWindow!;
  if (!guest) {
    const page = new WebContentsView();
    // The bar is LANDrop's own page, so it gets the preload for its one button.
    const bar = new WebContentsView({ webPreferences: { preload: join(__dirname, "preload.cjs") } });
    openLinks(page.webContents);
    window.contentView.addChildView(page);
    window.contentView.addChildView(bar);
    guest = { page, bar };
    layoutGuest();
  }
  const host = new URL(url).host;
  void guest.bar.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(guestBarPage(host))}`);
  void guest.page.webContents.loadURL(url);
}

function layoutGuest() {
  if (!guest || !chatWindow) return;
  const { width, height } = chatWindow.getContentBounds();
  guest.bar.setBounds({ x: 0, y: 0, width, height: GUEST_BAR });
  guest.page.setBounds({ x: 0, y: GUEST_BAR, width, height: Math.max(0, height - GUEST_BAR) });
}

/** Back to this computer's own LANDrop. */
function closeGuest() {
  if (!guest) return;
  for (const view of [guest.page, guest.bar]) {
    chatWindow?.contentView.removeChildView(view);
    view.webContents.close();
  }
  guest = undefined;
}

/** The bar over another computer's LANDrop. The host is an IPv4 address and port, so it needs no escaping. */
function guestBarPage(host: string): string {
  return `<!doctype html>
<html><head><meta charset="utf-8">
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; height: ${GUEST_BAR}px; display: flex; align-items: center; gap: 10px; padding: 0 12px; font: 13px -apple-system, system-ui, sans-serif; background: color-mix(in srgb, CanvasText 6%, Canvas); color: CanvasText; user-select: none; }
  button { font: inherit; padding: 4px 10px; border: 0; border-radius: 6px; background: color-mix(in srgb, CanvasText 10%, transparent); color: CanvasText; }
  button:active { opacity: .7; }
  span { opacity: .7; }
</style></head><body>
  <button onclick="window.landrop.leaveOther()">← This ${COMPUTER}'s AirVite</button>
  <span>Viewing AirVite on ${host}</span>
</body></html>`;
}

/** Shows the chat window; with `at`, a web app address such as a chat or a message in one. */
function openChat(at?: string) {
  if (chatWindow) {
    chatWindow.show();
    app.focus({ steal: true });
    if (at) void chatWindow.webContents.executeJavaScript(`location.hash = ${JSON.stringify(at)}`).catch(() => {});
    return;
  }
  // Never narrower than an iPhone (390 points): the phone layout is the narrowest the page is drawn for.
  const size = settings.phoneMode ? PHONE_SIZE : { width: 1100, height: 760 };
  chatWindow = new BrowserWindow({ ...size, minWidth: PHONE_SIZE.width, useContentSize: true, title: "AirVite", webPreferences: { preload: join(__dirname, "preload.cjs") } });
  if (settings.onTop) chatWindow.setAlwaysOnTop(true, "floating");
  if (settings.phoneMode) fitOnScreen(chatWindow);
  chatWindow.on("closed", () => {
    closeGuest();
    chatWindow = undefined;
  });
  chatWindow.on("resize", layoutGuest);
  chatWindow.on("resize", leavePhoneModeIfResized);
  trackWindow(chatWindow);
  openLinks(chatWindow.webContents);
  void chatWindow.loadURL(`http://localhost:${PORT}/${at ?? ""}`);
  app.focus({ steal: true });
}

/** An iPhone's screen, in points: phone mode's window. */
const PHONE_SIZE = { width: 390, height: 844 };
const PHONE_KEY = "Alt+CmdOrCtrl+A";

/** The key: phone mode on or off, with the window brought up either way. */
function togglePhoneMode() {
  const open = !!chatWindow;
  openChat();
  // A window just opened is already in the mode last used; the key then only brings it up.
  if (open) setPhoneMode(!settings.phoneMode);
}

/** Keeps a window wholly in its screen's free area, above the Dock or taskbar and below the menu bar, shrinking it to fit. */
function fitOnScreen(window: BrowserWindow) {
  const bounds = window.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  const width = Math.min(bounds.width, area.width);
  const height = Math.min(bounds.height, area.height);
  const x = Math.max(area.x, Math.min(bounds.x, area.x + area.width - width));
  const y = Math.max(area.y, Math.min(bounds.y, area.y + area.height - height));
  window.setBounds({ x, y, width, height }, true);
}

/**
 * Resized away from a phone's size (wider, narrower or taller) while in phone mode: phone mode is off from that moment,
 * the window keeping the size it was given and Keep on top going back to what it was. Shorter only (a small screen, or
 * dragged down) is still a phone.
 */
let phoneModeSince = 0;
function leavePhoneModeIfResized() {
  // Not its own sizing: leaving full screen and shrinking to a phone send resizes of their own for a moment.
  if (!settings.phoneMode || !chatWindow || chatWindow.isFullScreen() || Date.now() - phoneModeSince < 1000) return;
  const [width, height] = chatWindow.getContentSize();
  const slack = 16;
  if (Math.abs(width - PHONE_SIZE.width) <= slack && height <= PHONE_SIZE.height + slack) return;
  settings.phoneMode = false;
  settings.onTop = !!settings.onTopBefore;
  chatWindow.setAlwaysOnTop(settings.onTop, "floating");
  windowModeChanged();
}

const windowMode = () => ({ phone: !!settings.phoneMode, onTop: !!settings.onTop });

/** Tells the chat window and the menus its mode changed. */
function windowModeChanged() {
  saveSettings();
  Menu.setApplicationMenu(appMenu());
  chatWindow?.webContents.send("window:mode", windowMode());
}

/** Phone mode: the window shrinks to a phone's size and comes on top; leaving it puts back its size, place and Keep on top. */
function setPhoneMode(on: boolean) {
  if (!!settings.phoneMode === on) return;
  settings.phoneMode = on;
  if (on) {
    phoneModeSince = Date.now();
    settings.onTopBefore = !!settings.onTop;
    settings.onTop = true;
  } else settings.onTop = !!settings.onTopBefore;
  if (chatWindow) {
    chatWindow.setAlwaysOnTop(settings.onTop, "floating");
    if (chatWindow.isFullScreen()) chatWindow.setFullScreen(false);
    if (on) {
      settings.bigBounds = chatWindow.getBounds();
      chatWindow.setContentSize(PHONE_SIZE.width, PHONE_SIZE.height);
      fitOnScreen(chatWindow);
    } else if (settings.bigBounds) chatWindow.setBounds(settings.bigBounds, true);
    else chatWindow.setContentSize(1100, 760, true);
  }
  windowModeChanged();
}

function setOnTop(on: boolean) {
  settings.onTop = on;
  chatWindow?.setAlwaysOnTop(on, "floating");
  windowModeChanged();
}

/**
 * AirVite couldn't start, most often as its chats couldn't be opened: what happened, that nothing was deleted, and Try
 * Again, which starts it afresh, rather than a bare error. Before the app is ready, only a plain error box can show.
 */
function fail(err: unknown) {
  const text = err instanceof Error ? err.message : String(err);
  if (!app.isReady()) {
    dialog.showErrorBox("AirVite couldn't start", text);
    return app.exit(1);
  }
  const full = /SQLITE_FULL|ENOSPC|disk is full|no space left/i.test(text) || (err as { errcode?: unknown })?.errcode === 13;
  const response = dialog.showMessageBoxSync({
    type: "warning",
    message: full ? "This " + COMPUTER + "'s disk is full" : "AirVite couldn't open your chats",
    detail:
      (full
        ? "AirVite needs a little free space to open your chats. Nothing has been deleted.\n\nWhat to do: free up some space, for example by emptying the Trash or removing large downloads, then try again."
        : "Something on this " + COMPUTER + " stopped AirVite opening them. Nothing has been deleted.\n\nWhat to do: try again, or restart your " + COMPUTER + " if it keeps happening.") +
      `\n\n(${text})`,
    buttons: ["Try Again", "Quit"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) app.relaunch();
  app.exit(1);
}
