import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The website's function that commits issues to GitHub (api/devissue.js): it holds the token, so the app needs none. */
export const ISSUES_URL = process.env.LANDROP_ISSUES_URL ?? "https://airvite.vercel.app/api/devissue";
/** How much log each issue keeps: the end of it, where the trouble is. The same as the Android app. */
export const LOG_KEEP = 400_000;
/** The website takes six screenshots an issue. */
export const MAX_SHOTS = 6;
/** A screen recording, at most: the website takes about 2 MB (video-1.mp4). */
export const MAX_VIDEO = 1_950_000;
/** The website's requests stop at 4.5 MB, base64 and all; an issue bigger than this can never go. */
const MAX_BODY = 4_300_000;

/** One problem written down in Developer mode, as kept on this computer. */
export interface DevIssue {
  id: string;
  title: string;
  points: string[];
  /** Screenshot file names in the shots folder. */
  shots: string[];
  /** Its screen recording's file name in the shots folder, if it has one. */
  video?: string;
  at: number;
  uploaded: boolean;
  /** Its folder in the repo, once it's been uploaded. */
  folder?: string;
  /** From the repo's issue.json: "fixed", "partly" or "closed" once the developer marks it. */
  status?: string;
  fixedIn?: string;
  /** The developer's note on what was done, from the repo's issue.json. */
  fixNote?: string;
}

/** An issue as the website lists it, from any device: its pictures and recording are paths in the repo. */
export interface SharedIssue extends DevIssue {
  folder: string;
  /** The device's model, e.g. "Samsung SM-S721B" or "Mac MacBookPro18,3". */
  device: string;
  /** Its LANDrop device name, when the app that wrote it sends one. */
  name?: string;
}

/** What the laptop's window is shown. */
export interface DevState {
  on: boolean;
  issues: DevIssue[];
  uploading?: string;
  problem?: string;
  /** A development build: Developer mode can fill the app with test data and take it out. */
  testData?: boolean;
}

/** This computer, for each issue's issue.json and issue.md. */
export interface DevMachine {
  version: string;
  /** "MacBook" or "Windows" with the model where known. */
  device: string;
  /** For example "macOS 15.2 (Apple silicon)". */
  system: string;
  /** This computer's LANDrop name, so the developer can tell whose issue it is and filter by it. */
  name?: string;
}

/**
 * A rolling log: each line goes on the end, and the oldest go once it's over `keep` characters, so it never grows past
 * that however long the app runs.
 */
export function rollingLog(keep = LOG_KEEP) {
  let lines: string[] = [];
  let size = 0;
  return {
    add(line: string) {
      // Counted with its newline, so a line as long as the whole log still fits.
      const text = line.length >= keep ? line.slice(-(keep - 1)) : line;
      lines.push(text);
      size += text.length + 1;
      let drop = 0;
      while (size > keep && drop < lines.length) size -= lines[drop++]!.length + 1;
      if (drop) lines = lines.slice(drop);
    },
    text: () => lines.join("\n"),
    size: () => size,
  };
}

/** An issue's own folder, named once by its first title so it stays put when it's edited (as the Android app names it). */
export function folderFor(issue: Pick<DevIssue, "id" | "title" | "at">): string {
  const d = new Date(issue.at);
  const two = (n: number) => String(n).padStart(2, "0");
  const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`;
  const slug = issue.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  const id = issue.id.replace(/[^0-9a-f]/g, "").slice(0, 6).padEnd(6, "0");
  return `dev-issues/${day}-${slug}-${id}`;
}

/** What goes into the folder, base64 as the website takes it: the issue to read on GitHub, its log, and its screenshots. */
export function issueFiles(issue: DevIssue, machine: DevMachine, log: string, shots: Buffer[], video?: Buffer): Record<string, string> {
  const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
  // The Android app reads issue.json back; its "android" field is the system line on a laptop.
  const about = { id: issue.id, title: issue.title, points: issue.points, shots: shots.length, at: issue.at, device: machine.device, android: machine.system, version: machine.version, video: video ? 1 : 0, ...(machine.name && { name: machine.name }) };
  const stamp = new Date(issue.at).toLocaleString("en-US", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
  const md = [
    `# ${issue.title}`,
    "",
    "**Status:** to discuss  ",
    `${stamp} · AirVite ${machine.version} · ${machine.name ? `${machine.name} · ` : ""}${machine.device} · ${machine.system}`,
    "",
    ...issue.points.map((p) => `- ${p}`),
    "",
    ...shots.map((_, i) => `<img src="shot-${i + 1}.jpg" width="480">`),
    "",
    ...(video ? ["[The screen recording](video-1.mp4)", ""] : []),
    "[The app's log when this was written](log.txt)",
    "",
  ].join("\n");
  const files: Record<string, string> = { "issue.md": b64(md), "issue.json": b64(JSON.stringify(about)), "log.txt": b64(log.slice(-LOG_KEEP)) };
  shots.slice(0, MAX_SHOTS).forEach((shot, i) => (files[`shot-${i + 1}.jpg`] = shot.toString("base64")));
  if (video) files["video-1.mp4"] = video.toString("base64");
  return files;
}

/** Sends one folder; undefined when it went, otherwise words saying why not. */
export type Post = (body: { folder: string; message: string; files: Record<string, string> }) => Promise<string | undefined>;

export const postToWebsite: Post = async (body) => {
  try {
    const response = await fetch(ISSUES_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
    if (response.ok) return undefined;
    const said = await response.json().then((r: { message?: unknown }) => (typeof r.message === "string" ? r.message : undefined)).catch(() => undefined);
    return `${said ?? `The website answered ${response.status}.`} It tries again later.`;
  } catch {
    return "Couldn't reach the internet. It sends when this computer is back online.";
  }
};

/** Each uploaded issue's status in the repo, by folder; undefined when it couldn't be read. */
export type ReadStatus = () => Promise<Record<string, { status?: string; fixedIn?: string; fixNote?: string }> | undefined>;

export const readFromWebsite: ReadStatus = async () => {
  try {
    const response = await fetch(ISSUES_URL, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) return undefined;
    const { items } = (await response.json()) as { items?: { folder?: unknown; status?: unknown; fixedIn?: unknown; fixNote?: unknown }[] };
    const out: Record<string, { status?: string; fixedIn?: string; fixNote?: string }> = {};
    for (const item of items ?? []) {
      if (typeof item.folder !== "string") continue;
      out[item.folder] = { status: text(item.status), fixedIn: text(item.fixedIn), fixNote: text(item.fixNote) };
    }
    return out;
  } catch {
    return undefined;
  }
};

/** A field from the website that should be words: undefined when it's anything else, or blank. */
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : undefined);

/** Every issue on the website, from every device, newest first; undefined when it couldn't be read. Odd items are skipped. */
export async function readShared(): Promise<SharedIssue[] | undefined> {
  try {
    const response = await fetch(ISSUES_URL, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) return undefined;
    const { items } = (await response.json()) as { items?: Record<string, unknown>[] };
    const out: SharedIssue[] = [];
    for (const item of Array.isArray(items) ? items : []) {
      const folder = text(item?.folder);
      const id = text(item?.id);
      const at = Number(item?.at);
      if (!folder || !id || !Number.isFinite(at)) continue;
      const shots = Math.max(0, Math.min(MAX_SHOTS, Math.floor(Number(item.shots) || 0)));
      out.push({
        id,
        title: text(item.title) ?? "Untitled",
        points: Array.isArray(item.points) ? item.points.filter((p): p is string => typeof p === "string") : [],
        shots: Array.from({ length: shots }, (_, i) => `${folder}/shot-${i + 1}.jpg`),
        video: Number(item.video) > 0 ? `${folder}/video-1.mp4` : undefined,
        at,
        uploaded: true,
        folder,
        device: text(item.device) ?? "Another device",
        name: text(item.name),
        status: text(item.status),
        fixedIn: text(item.fixedIn),
        fixNote: text(item.fixNote),
      });
    }
    return out.sort((a, b) => b.at - a.at);
  } catch {
    return undefined;
  }
}

/** Only a screenshot or the recording in an issue's folder can be fetched, as the website allows. */
const REMOTE_FILE = /^dev-issues\/[a-z0-9-]+\/(shot-[1-6]\.jpg|video-1\.mp4)$/;

/** Another device's screenshot or recording, from the website; undefined when it can't be had. */
export async function readRemoteFile(path: string): Promise<Buffer | undefined> {
  if (!REMOTE_FILE.test(path)) return undefined;
  try {
    const response = await fetch(`${ISSUES_URL}?file=${encodeURIComponent(path)}`, { signal: AbortSignal.timeout(60_000) });
    return response.ok ? Buffer.from(await response.arrayBuffer()) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Developer mode on a laptop, like the Android app's: while it's on, the app's log (with every network change) is kept,
 * a crash is written down as an issue, and issues written from the window's floating button go to the repo with the
 * log of that moment. One that can't go waits and is tried again. Off, nothing is recorded and its files are deleted;
 * what's in the repo stays. Nothing here may throw into the app: every outside call is caught.
 */
export function devMode({
  dir,
  machine,
  onState,
  post = postToWebsite,
  readStatus = readFromWebsite,
  nameNow = async () => undefined,
  testData = false,
  always,
}: {
  /**
   * The always-on journal (lan-server journal.ts): every note goes there too, Developer mode on or off, and each issue's
   * log starts with what it kept, from before Developer mode was turned on as well. `note` keeps a line; `text` reads all.
   */
  always?: { note(text: string): void; text(): string };
  dir: string;
  machine: DevMachine;
  /** This computer's LANDrop name as it is now: it can be changed any time. */
  nameNow?: () => Promise<string | undefined>;
  onState: (state: DevState) => void;
  /** A development build, where test data can be added: see DevState. */
  testData?: boolean;
  post?: Post;
  readStatus?: ReadStatus;
}) {
  let on = false;
  let issues: DevIssue[] = [];
  let uploading: string | undefined;
  let problem: string | undefined;
  let log = rollingLog();
  let busy: Promise<void> | undefined;
  let again = false;
  let saveTimer: NodeJS.Timeout | undefined;
  /** Errors already written up this run: the same one again isn't repeated. */
  const seen = new Set<string>();

  const issuesFile = () => join(dir, "issues.json");
  const logFile = () => join(dir, "log.txt");
  const shotPath = (name: string) => join(dir, "shots", name.replace(/[^a-z0-9.-]/gi, ""));
  const logOf = (id: string) => join(dir, "logs", `${id}.log`);
  const quietly = (work: () => void) => {
    try {
      work();
    } catch {
      // A full disk or a folder removed underneath: Developer mode carries on without it.
    }
  };
  const state = (): DevState => ({ on, issues, uploading, problem, ...(testData && { testData }) });
  const changed = () => quietly(() => onState(state()));
  const save = (list: DevIssue[]) => {
    issues = list;
    quietly(() => writeFileSync(issuesFile(), JSON.stringify(list)));
    changed();
  };
  /** The log is written down every few seconds, so a crash that takes the whole app leaves it for next time. */
  const keepLog = () => {
    if (saveTimer || !on) return;
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      if (on) quietly(() => writeFileSync(logFile(), log.text()));
    }, 5_000);
    saveTimer.unref?.();
  };

  /** An issue's log: the always-on journal first, then Developer mode's own log, each held to half of what's kept. */
  const logNow = () => {
    let kept = "";
    try {
      kept = always?.text() ?? "";
    } catch {
      // The log still goes without it.
    }
    const own = log.text();
    return kept ? `--- always-on journal ---\n${kept.slice(-LOG_KEEP / 2)}\n\n--- Developer mode log ---\n${own.slice(-LOG_KEEP / 2 + 200)}` : own;
  };

  const add = (issue: DevIssue, text: string) => {
    quietly(() => writeFileSync(logOf(issue.id), text.slice(-LOG_KEEP)));
    save([issue, ...issues]);
    upload();
  };

  /** Sends every issue not in the repo yet, one at a time; the first that can't go stops the round. */
  const upload = () => {
    if (!on) return;
    if (busy) {
      again = true;
      return;
    }
    busy = (async () => {
      const name = await nameNow().catch(() => undefined);
      const by = name ? { ...machine, name } : machine;
      for (const issue of issues.filter((i) => !i.uploaded)) {
        if (!on) return;
        uploading = issue.id;
        changed();
        const folder = issue.folder ?? folderFor(issue);
        let said: string | undefined;
        try {
          const shots = issue.shots.filter((s) => existsSync(shotPath(s))).map((s) => readFileSync(shotPath(s)));
          const text = existsSync(logOf(issue.id)) ? readFileSync(logOf(issue.id), "utf8") : "";
          const video = issue.video && existsSync(shotPath(issue.video)) ? readFileSync(shotPath(issue.video)) : undefined;
          said = await post({ folder, message: `${issue.folder ? "Updated" : "New"} issue: ${issue.title}`.slice(0, 200), files: issueFiles(issue, by, text, shots, video) });
        } catch (err) {
          said = `Couldn't send it: ${err instanceof Error ? err.message : String(err)}`;
        }
        uploading = undefined;
        problem = said;
        if (said) return changed();
        // Edited while it went: the newer words go next round.
        const now = issues.find((i) => i.id === issue.id);
        if (now) save(issues.map((i) => (i.id === issue.id ? { ...now, folder, uploaded: JSON.stringify(now) === JSON.stringify(issue) } : i)));
      }
      const statuses = await readStatus().catch(() => undefined);
      if (statuses && on) {
        save(issues.map((i) => (i.folder && statuses[i.folder] ? { ...i, ...statuses[i.folder] } : i)));
      }
    })()
      .catch(() => {})
      .finally(() => {
        busy = undefined;
        if (again) {
          again = false;
          upload();
        }
      });
  };

  const api = {
    get on() {
      return on;
    },
    state,
    start() {
      if (on) return;
      on = true;
      quietly(() => {
        mkdirSync(join(dir, "shots"), { recursive: true });
        mkdirSync(join(dir, "logs"), { recursive: true });
      });
      try {
        issues = JSON.parse(readFileSync(issuesFile(), "utf8")) as DevIssue[];
        if (!Array.isArray(issues)) issues = [];
      } catch {
        issues = [];
      }
      log = rollingLog();
      // The end of the run before, which may have ended in the crash being looked into.
      quietly(() => {
        if (existsSync(logFile())) log.add(`--- previous run ---\n${readFileSync(logFile(), "utf8").slice(-LOG_KEEP / 2)}\n--- this run ---`);
      });
      api.note(`Developer mode on: AirVite ${machine.version} on ${machine.device}, ${machine.system}`);
      changed();
      upload();
    },
    /** Off: recording stops and everything it kept is deleted, issues not yet sent among them. */
    stop() {
      on = false;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = undefined;
      issues = [];
      uploading = undefined;
      problem = undefined;
      log = rollingLog();
      seen.clear();
      quietly(() => rmSync(dir, { recursive: true, force: true }));
      changed();
    },
    /** A line in the log, stamped with the time. */
    note(text: string) {
      try {
        always?.note(text);
      } catch {
        // Never into the app.
      }
      if (!on) return;
      quietly(() => {
        log.add(`${new Date().toISOString()} ${text}`);
        keepLog();
      });
    },
    /**
     * Something failed (in the app, or in its window): it becomes an issue with the log, once per kind a run.
     * `where` is "Crashed" for the main process, "Window error" for the page.
     */
    failed(where: string, error: unknown) {
      if (!on) return;
      quietly(() => {
        const err = error instanceof Error ? error : new Error(String(error));
        const stack = (err.stack ?? `${err.name}: ${err.message}`).split("\n").map((l) => l.trim()).filter(Boolean);
        const key = `${where}|${stack.slice(0, 3).join("|")}`;
        if (seen.has(key)) return;
        seen.add(key);
        api.note(`${where}: ${stack.join("\n")}`);
        const id = randomUUID();
        add(
          { id, title: `${where}: ${(err.message || err.name).slice(0, 110)}`, points: [`Written down by Developer mode (${where.toLowerCase()})`, ...stack.slice(0, 8)], shots: [], at: Date.now(), uploaded: false },
          `${logNow()}\n\n--- ${where.toLowerCase()} ---\n${stack.join("\n")}`,
        );
      });
    },
    /** Keeps a screenshot (already a JPEG) and returns its name. */
    keepShot(jpeg: Buffer): string | undefined {
      if (!on) return undefined;
      const name = `${randomUUID()}.jpg`;
      try {
        writeFileSync(shotPath(name), jpeg);
        return name;
      } catch {
        return undefined;
      }
    },
    /** Keeps a screen recording (already an MP4 small enough to send) and returns its name. */
    keepVideo(mp4: Buffer): string | undefined {
      if (!on || mp4.length > MAX_VIDEO) return undefined;
      const name = `${randomUUID()}.mp4`;
      try {
        writeFileSync(shotPath(name), mp4);
        return name;
      } catch {
        return undefined;
      }
    },
    shot(name: string): Buffer | undefined {
      try {
        return readFileSync(shotPath(name));
      } catch {
        return undefined;
      }
    },
    /**
     * A browser guest's report from their page (the LAN server's guests.ts), filed as this computer's own, with its
     * screenshots: its id. Only while Developer mode is on, as everything it keeps is.
     */
    writeGuest(title: string, points: string[], shots: Buffer[]): string | undefined {
      if (!on) return undefined;
      const names = shots.slice(0, MAX_SHOTS).flatMap((jpeg) => api.keepShot(jpeg) ?? []);
      const id = randomUUID();
      api.note(`guest issue written: ${title}`);
      add({ id, title: title.trim().slice(0, 200) || "Untitled", points, shots: names, at: Date.now(), uploaded: false }, log.text());
      return id;
    },
    /** An issue kept here, by id. */
    issue(id: string): DevIssue | undefined {
      return issues.find((i) => i.id === id);
    },
    /** Screenshots taken for an issue that was then cancelled. */
    discard(names: string[]) {
      for (const name of names) if (!issues.some((i) => i.shots.includes(name) || i.video === name)) quietly(() => unlinkSync(shotPath(name)));
    },
    /**
     * A new issue, kept with the log as it is now; or saved changes to one, which go up again into the same folder.
     * Words saying why not when its pictures and recording together are more than the website takes; it isn't kept then.
     */
    write({ id, title, points, shots, video }: { id?: string; title: string; points: string[]; shots: string[]; video?: string }): string | undefined {
      if (!on) return undefined;
      const clean = { title: title.trim().slice(0, 200) || "Untitled", points: points.map((p) => p.trim()).filter(Boolean), shots: shots.slice(0, MAX_SHOTS), video };
      // Base64 makes each file a third bigger; the log goes too, at most LOG_KEEP.
      const size = (name: string) => (existsSync(shotPath(name)) ? statSync(shotPath(name)).size : 0);
      const body = ([...clean.shots, ...(video ? [video] : [])].reduce((sum, name) => sum + size(name), 0) * 4) / 3 + LOG_KEEP * 1.4;
      if (body > MAX_BODY) return video ? "Too big to send with the recording: take out a screenshot or two." : "Too big to send: take out a screenshot or two.";
      const old = id ? issues.find((i) => i.id === id) : undefined;
      if (old) {
        api.discard([...old.shots.filter((s) => !clean.shots.includes(s)), ...(old.video && old.video !== video ? [old.video] : [])]);
        save(issues.map((i) => (i.id === id ? { ...i, ...clean, uploaded: false } : i)));
        upload();
        return undefined;
      }
      api.note(`issue written: ${clean.title}`);
      add({ id: randomUUID(), ...clean, at: Date.now(), uploaded: false }, logNow());
      return undefined;
    },
    delete(id: string) {
      const issue = issues.find((i) => i.id === id);
      if (!issue) return;
      save(issues.filter((i) => i.id !== id));
      api.discard([...issue.shots, ...(issue.video ? [issue.video] : [])]);
      quietly(() => unlinkSync(logOf(id)));
    },
    /** Tries what's waiting again: on a network change, a timer, or the window asking. */
    retry: upload,
    /** Waits for the round going now; for tests. */
    settle: async () => {
      while (busy) await busy;
    },
  };
  return api;
}
