import * as store from "../../../lib/store";

// Every device's connection journal (beta: every install sends it, no consent yet; the owner adds consent before the
// store launch), appended to one file per device per day on the dev-issues branch: dev-issues/connections/<device>/
// <day>.md, the device's details on top, then its timeline. The devices hold no token: this route does
// (DEV_ISSUES_TOKEN, the same fine-grained token the issues use: Contents read and write on the repo).
const API = process.env.GITHUB_API || "https://api.github.com";
const REPO = process.env.DEV_ISSUES_REPO || "engineer-dilnawaz/airvite";
const BRANCH = "dev-issues";
const DEVICE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
/** One upload: a device sends what it noted since its last one, every quarter of an hour or soon after a drop. */
const MAX_LINES = 2000;
const MAX_LINE = 2_100;
/**
 * A day's file grows to about this, then the day goes on in <day>-2.md, -3 and so on. Under GitHub's 1 MB: past it
 * the contents API stops sending a file's text, and adding to what came back would wipe the day.
 */
const MAX_DAY_FILE = 900_000;
/** Parts a day can have: GitHub lists up to 1,000 files in a folder, so a day stays findable. */
const MAX_PARTS = 900;
const PER_DEVICE_HOUR = 30;
const PER_HOUR = 3000; // uploads across everyone, a ceiling against floods
const NO_STORE = { "Cache-Control": "no-store" };

async function gh(method: string, path: string, body?: unknown) {
  return fetch(`${API}/repos/${REPO}${path}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.DEV_ISSUES_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "landrop-dev-issues" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

/** What a device says about itself; each value one short line. */
type Device = { id: string; name: string; platform: string; model?: string; os?: string; app?: string; network?: string };
const line = (v: unknown, max = 120) => (typeof v === "string" ? v.replace(/[\r\n|]/g, " ").trim().slice(0, max) : undefined);

function deviceOf(v: unknown): Device | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const id = typeof o.id === "string" ? o.id.toLowerCase() : "";
  const name = line(o.name);
  const platform = line(o.platform, 20);
  if (!DEVICE.test(id) || !name || !platform) return undefined;
  return { id, name, platform, model: line(o.model), os: line(o.os), app: line(o.app, 40), network: line(o.network) };
}

/** A day's file as it starts: who the device is, then its timeline below. */
export function headerOf(d: Device, day: string): string {
  const rows: [string, string | undefined][] = [["Device", d.name], ["Platform", d.platform], ["Model", d.model], ["OS", d.os], ["AirVite", d.app], ["Network", d.network], ["Id", d.id]];
  return [`# ${d.name} · ${day}`, "", "| | |", "|---|---|", ...rows.filter(([, v]) => v).map(([k, v]) => `| ${k} | ${v} |`), "", "## Timeline", ""].join("\n") + "\n";
}

/** The day's newest part from one listing of the device's folder (1 when it has none), so a busy day never walks them all. */
async function lastPart(d: Device, day: string): Promise<number> {
  const got = await gh("GET", `/contents/dev-issues/connections/${d.id}?ref=${BRANCH}`);
  if (!got.ok) return 1;
  const files = (await got.json().catch(() => [])) as { name?: string }[];
  let last = 1;
  for (const f of Array.isArray(files) ? files : []) {
    const m = f.name?.match(/^(\d{4}-\d{2}-\d{2})(?:-(\d+))?\.md$/);
    if (m && m[1] === day) last = Math.max(last, Number(m[2] ?? 1));
  }
  return last;
}

/** Adds `text` to the end of the device's file for the day (made with its header when new), as one commit. */
async function append(d: Device, day: string, text: string) {
  for (let part = await lastPart(d, day); part <= MAX_PARTS; part++) {
    const path = `dev-issues/connections/${d.id}/${day}${part > 1 ? `-${part}` : ""}.md`;
    for (let attempt = 0; attempt < 4; attempt++) {
      const got = await gh("GET", `/contents/${path}?ref=${BRANCH}`);
      if (!got.ok && got.status !== 404) throw new Error(`GitHub answered ${got.status}`);
      const old = got.ok ? ((await got.json()) as { sha: string; content: string; size: number; encoding?: string }) : undefined;
      // Full, or too big for GitHub to send its text (it would come back empty): the next part, never a rewrite.
      if (old && (old.size + text.length > MAX_DAY_FILE || old.encoding === "none" || (old.size > 0 && !old.content))) break;
      const before = old ? Buffer.from(old.content, "base64").toString("utf8") : headerOf(d, day);
      const put = await gh("PUT", `/contents/${path}`, {
        message: `Connections: ${d.name}, ${day}`,
        content: Buffer.from(before + text, "utf8").toString("base64"),
        branch: BRANCH,
        ...(old ? { sha: old.sha } : {}),
      });
      if (put.ok) return path;
      // Someone else wrote first (another upload, an issue): read again and add on top of theirs.
      if (put.status !== 409 && put.status !== 422) throw new Error(`GitHub answered ${put.status}`);
    }
  }
  throw new Error("Couldn't add to the journal");
}

/** POST { device, day, lines: ["20:24:01.123 · …"] } adds those lines to that device's journal for the day. */
export async function POST(request: Request) {
  if (!process.env.DEV_ISSUES_TOKEN) return Response.json({ message: "Connection journals aren't set up on the website yet" }, { status: 503, headers: NO_STORE });
  try {
    const body = await store.bodyOf(request);
    const device = deviceOf(body.device);
    const lines = Array.isArray(body.lines) ? body.lines : [];
    const ok = device && typeof body.day === "string" && DAY.test(body.day) && lines.length > 0 && lines.length <= MAX_LINES && lines.every((l: unknown) => typeof l === "string");
    if (!ok) return Response.json({ message: "That journal doesn't look right" }, { status: 400, headers: NO_STORE });
    if (store.configured()) {
      const hour = Math.floor(Date.now() / 3_600_000);
      const [all, mine] = await store.run([["INCR", `devconn:${hour}`], ["INCR", `devconn:${hour}:${device.id}`]]);
      await store.run([["EXPIRE", `devconn:${hour}`, 7200], ["EXPIRE", `devconn:${hour}:${device.id}`, 7200]]);
      if (all > PER_HOUR || mine > PER_DEVICE_HOUR) return Response.json({ message: "Too many journal uploads this hour. They'll go later." }, { status: 429, headers: NO_STORE });
    }
    // One line each, as "- …", never markdown that could break the file's table or headings.
    const text = (lines as string[]).map((l) => `- ${l.replace(/[\r\n]+/g, " ").slice(0, MAX_LINE)}`).join("\n") + "\n";
    const path = await append(device, body.day, text);
    return Response.json({ path }, { headers: NO_STORE });
  } catch (err) {
    return Response.json({ message: String((err as Error).message || err) }, { status: 502, headers: NO_STORE });
  }
}
