"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Danger, DocumentDownload, Lamp, LogoutCurve, Message, Refresh2, Warning2, type Icon } from "iconsax-react";
import { Segments, type Option } from "@/components/landing/controls";
import { Mark } from "@/components/landing/mark";
import { Shapes } from "@/components/landing/shapes";
import { Days, num, Ranks, shortDay, Spark } from "./charts";

type Metric = "active" | "guests" | "messages" | "files";
type Day = { day: string; installs: number } & Record<Metric, number>;
type Counts = Record<string, number>;
type Feedback = { id: string; at: number; kind: string; message?: string; area?: string; frequency?: string; tags?: string[]; device?: Record<string, string>; email?: string; source?: string; version?: string; test?: boolean };
type Crash = { id: string; at: number; kind: string; message: string; stack?: string; system?: string; model?: string; version?: string; install?: string; uptime?: number; reason?: string; asked?: boolean; test?: boolean };
type Perf = { installs: number; memMedian: number; memPeak: number; serverPeak: number; windowPeak: number; cpuAvg: number; cpuPeak: number; windowHours: number; hoursMeasured: number; cacheMB: number; dataMB: number; peakBands: { to1000: number; over1000: number } };
/** What app/api/admin answers. */
type Data = {
  configured: boolean; active7: number; active30: number; testActive7?: number; series: Day[];
  byOs: Counts; byVersion: Counts; byCountry: Counts; guestsByPlatform: Counts;
  downloads?: { total: number; byAsset?: Counts; byRelease?: Counts };
  feedback: Feedback[]; crashes: Crash[]; perfByVersion?: Record<string, { all?: Perf; lowRam?: Perf }>;
};

const KEY = "landrop-dash";
const HOSTS: Record<string, string> = { "darwin-arm64": "Mac, Apple silicon", "darwin-x64": "Mac, Intel", "win32-x64": "Windows", "win32-arm64": "Windows, ARM", "linux-x64": "Linux" };
const ASSETS: Record<string, string> = { "LANDrop-mac-arm64.dmg": "Mac, Apple silicon", "LANDrop-mac-x64.dmg": "Mac, Intel", "LANDrop-win-x64.exe": "Windows" };
// Colours checked together on the card for colour-blind readers; each row also has its name and number.
const GUESTS = [["android", "Android", "#1baf7a"], ["ios", "iPhone or iPad", "#3987e5"], ["desktop", "Computer browser", "#d95926"], ["other", "Other", "#9085e9"]] as const;
const KINDS: Record<string, [string, Icon]> = { problem: ["Problem", Warning2], idea: ["Idea", Lamp], other: ["Something else", Message] };
const AREAS: Record<string, string> = { joining: "Joining or the QR code", sending: "Sending files", chat: "Chat and messages", clipboard: "Clipboard", folders: "Folders", install: "Installing or updating", other: "Something else" };
const OFTEN: Record<string, string> = { always: "Every time", sometimes: "Sometimes", once: "Just once" };
const TAGS: Record<string, string> = { "wont-connect": "Won’t connect", slow: "Too slow", froze: "Froze or crashed", failed: "File didn’t arrive", confusing: "Confusing", "looks-wrong": "Looks wrong" };
const CRASHES: Record<string, string> = { main: "App crash", renderer: "Window crash", process: "Helper crash", storage: "Saving failed" };
const METRICS: Record<Metric, [title: string, tab: string, unit: string, text: string]> = {
  active: ["Computers in use", "Computers", "computers", "Macs and PCs that opened AirVite that day."],
  guests: ["Devices joined", "Devices", "devices", "Phones and computers that joined someone’s AirVite that day."],
  messages: ["Messages sent", "Messages", "messages", "Sent between devices, counted without their content."],
  files: ["Files shared", "Files", "files", "Sent between devices, counted without their names."],
};

const newer = (a: string, b: string) => b.localeCompare(a, undefined, { numeric: true });
const sum = (days: Day[], key: Metric | "installs") => days.reduce((n, d) => n + (d[key] || 0), 0);
const many = (n: number, one: string, more = `${one}s`) => `${num(n)} ${n === 1 ? one : more}`;

function country(code: string) {
  if (!/^[A-Z]{2}$/.test(code) || code === "ZZ") return "Unknown";
  const flag = String.fromCodePoint(...[...code].map((c) => 127397 + c.charCodeAt(0)));
  let name: string | undefined;
  try {
    name = new Intl.DisplayNames(["en"], { type: "region" }).of(code);
  } catch {
    // An older browser: the code says enough.
  }
  return `${flag} ${name ?? code}`;
}

/** How long before `now` something was. */
function ago(at: number, now: number) {
  const min = Math.round((now - at) / 60_000);
  if (min < 1) return "Just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${many(h, "hour")} ago`;
  const d = Math.round(h / 24);
  return d < 14 ? `${many(d, "day")} ago` : new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** The owner's dashboard: a token opens it, and it's kept for this tab only. */
export function Dashboard() {
  const [got, setGot] = useState<{ data: Data; at: number } | null>(null);
  const [wrong, setWrong] = useState("");
  const [busy, setBusy] = useState(false);
  const [range, setRange] = useState<"7" | "30">("30");

  const load = async (token: string) => {
    try {
      const res = await fetch("/api/admin", { headers: { Authorization: `Bearer ${token}` } });
      if (res.status === 401) {
        sessionStorage.removeItem(KEY);
        setGot(null);
        return setWrong("That token isn’t right. Check it and try again.");
      }
      if (!res.ok) return setWrong(`The numbers didn’t load (error ${res.status}). Try again in a moment.`);
      const data = (await res.json()) as Data;
      sessionStorage.setItem(KEY, token);
      setWrong("");
      setGot({ data, at: Date.now() });
    } catch {
      setWrong("The numbers didn’t load. Check your internet and try again.");
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    const saved = sessionStorage.getItem(KEY);
    if (!saved) return;
    const soon = setTimeout(() => void load(saved));
    return () => clearTimeout(soon);
  }, []);

  const signIn = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    void load(String(new FormData(e.currentTarget).get("token")));
  };
  const refresh = () => {
    setBusy(true);
    void load(sessionStorage.getItem(KEY) ?? "");
  };
  const signOut = () => {
    sessionStorage.removeItem(KEY);
    setGot(null);
    setWrong("");
  };

  return (
    <div className="lp dash" id="top">
      <header className="top"><nav data-solid={got ? "" : undefined} aria-label="Dashboard">
        <a className="logo" href="#top" aria-label="AirVite dashboard"><Mark /><span>AirVite</span></a>
        {got && <div className="tools">
          <Segments name="range" label="Time range" options={[["7", "7 days"], ["30", "30 days"]] as Option<"7" | "30">[]} value={range} onChange={setRange} />
          <button className="tool sq" type="button" onClick={refresh} disabled={busy} aria-label="Refresh" title={`Updated ${new Date(got.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`}><Refresh2 size={20} color="currentColor" aria-hidden="true" /><span>Refresh</span></button>
          <button className="tool sq" type="button" onClick={signOut} aria-label="Sign out"><LogoutCurve size={20} color="currentColor" aria-hidden="true" /><span>Sign out</span></button>
        </div>}
      </nav></header>

      {got ? (
        <div className="wrap board">
          {wrong && <p className="wrong" role="alert">{wrong}</p>}
          {got.data.configured ? <Board data={got.data} now={got.at} range={Number(range)} /> : <None title="The store isn’t connected">Add the Upstash Redis integration to the Vercel project, then refresh.</None>}
        </div>
      ) : (
        <div className="wrap gate">
          <Shapes />
          <div className="say-it" data-shape><h1>How AirVite is doing</h1><p>Who uses it, how it runs, and what people say.</p></div>
          <form className="sq" onSubmit={signIn}>
            <label className="field"><b>Dashboard token</b><input name="token" type="password" autoComplete="current-password" required /></label>
            <button className="btn" type="submit" disabled={busy}>{busy ? "Opening…" : "Open dashboard"}</button>
            {wrong && <p className="wrong" role="alert">{wrong}</p>}
          </form>
        </div>
      )}
    </div>
  );
}

const None = ({ title, children }: { title: string; children: ReactNode }) => <div className="none"><b>{title}</b><p className="note">{children}</p></div>;

const Pane = ({ title, text, children }: { title: string; text?: ReactNode; children: ReactNode }) => (
  <section className="pane sq"><header><h2>{title}</h2>{text && <p className="note">{text}</p>}</header>{children}</section>
);

function Tile({ n, label, trend, Icon: I }: { n: number; label: string; trend?: number[]; Icon?: Icon }) {
  return <div className="tile sq"><div><b>{num(n)}</b><small>{label}</small></div>{trend ? <Spark values={trend} /> : I && <span className="orb"><I size={22} color="currentColor" variant="Bold" aria-hidden="true" /></span>}</div>;
}

function Board({ data: d, now, range }: { data: Data; now: number; range: number }) {
  const [metric, setMetric] = useState<Metric>("active");
  const days = d.series.slice(-range);
  const [thisWeek, lastWeek] = [sum(d.series.slice(-7), "active"), sum(d.series.slice(-14, -7), "active")];
  const change = lastWeek ? Math.round(((thisWeek - lastWeek) / lastWeek) * 100) : 0;
  const fresh = d.feedback.filter((f) => now - f.at < 7 * 864e5).length;
  const headline = `${many(d.active7, "computer")} used AirVite this week`;

  const guests = GUESTS.reduce((n, [key]) => n + (d.guestsByPlatform[key] || 0), 0);
  const opened = sum(d.series, "installs");
  const versions = Object.entries(d.byVersion);
  const latest = versions.map(([v]) => v).sort(newer)[0];
  const [title, , unit, text] = METRICS[metric];

  return (
    <>
      <Shapes key={headline} />
      <div className="say-it" data-shape>
        <h1>{headline}</h1>
        <p>{change ? `Daily use is ${change > 0 ? "up" : "down"} ${Math.abs(change)}% on the week before. ` : ""}{fresh ? `${many(fresh, "new note")} from people this week.` : "No new feedback this week."}</p>
      </div>

      <div className="tiles">
        <Tile n={d.active30} label="Computers this month" trend={d.series.map((x) => x.active)} />
        <Tile n={sum(days, "messages")} label={`Messages, last ${range} days`} trend={days.map((x) => x.messages)} />
        <Tile n={sum(days, "files")} label={`Files, last ${range} days`} trend={days.map((x) => x.files)} />
        <Tile n={d.downloads?.total ?? 0} label="Installers downloaded, ever" Icon={DocumentDownload} />
      </div>

      <section className="pane sq">
        <header className="split">
          <div><h2>{title} per day</h2><p className="note">{text}{d.testActive7 ? ` AirVite Test isn’t counted: ${many(d.testActive7, "computer")} this week.` : ""}</p></div>
          <div style={{ width: 440, maxWidth: "100%" }}><Segments name="metric" label="What to chart" options={(Object.keys(METRICS) as Metric[]).map((m) => [m, METRICS[m][1]] as Option<Metric>)} value={metric} onChange={setMetric} /></div>
        </header>
        <Days days={days.map((x) => ({ day: x.day, value: x[metric] || 0 }))} label={title} unit={unit} />
        <details className="as-table"><summary>Show as a table</summary><div className="scroll"><table>
          <thead><tr><th>Day</th>{(Object.keys(METRICS) as Metric[]).map((m) => <th key={m}>{METRICS[m][0]}</th>)}</tr></thead>
          <tbody>{days.toReversed().map((x) => <tr key={x.day}><th scope="row">{shortDay(x.day)}</th>{(Object.keys(METRICS) as Metric[]).map((m) => <td key={m}>{num(x[m])}</td>)}</tr>)}</tbody>
        </table></div></details>
      </section>

      <div className="two-up">
        <Pane title="Where people are" text="Computers in the last 30 days."><Ranks rows={Object.entries(d.byCountry).slice(0, 8).map(([c, n]) => [country(c), n])} /></Pane>
        <Pane title="What joins them" text={`${many(guests, "device")} in the last 30 days, about ${opened ? (guests / opened).toFixed(1) : 0} a day for each computer.`}>
          {guests > 0 && <div className="share-bar" aria-hidden="true">{GUESTS.filter(([key]) => d.guestsByPlatform[key]).map(([key, , c]) => <i key={key} style={{ flex: d.guestsByPlatform[key], ["--c" as string]: c }} />)}</div>}
          <ul className="keys">{GUESTS.map(([key, name, c]) => <li key={key}><i style={{ ["--c" as string]: c }} />{name}<b>{num(d.guestsByPlatform[key])}</b></li>)}</ul>
        </Pane>
        <Pane title="Which computers" text="What AirVite runs on, in the last 30 days."><Ranks rows={Object.entries(d.byOs).map(([os, n]) => [HOSTS[os] ?? os, n])} /></Pane>
        <Pane title="Which version" text="Computers on each, in the last 30 days."><Ranks rows={versions.slice(0, 8).map(([v, n]) => [v, n, v === latest ? "Newest" : undefined])} /></Pane>
        <Pane title="Downloads by computer" text="Updates from inside the app count too, so this runs higher than new people."><Ranks rows={Object.entries(d.downloads?.byAsset ?? {}).map(([a, n]) => [ASSETS[a] ?? a, n])} /></Pane>
        <Pane title="Downloads by version" text="Since each one came out."><Ranks rows={Object.entries(d.downloads?.byRelease ?? {}).slice(0, 8)} /></Pane>
      </div>

      <Pane title="How it runs" text="Averages for each computer over 30 days. Memory includes shared system libraries, so compare versions, not the size itself."><PerfTable byVersion={d.perfByVersion ?? {}} /></Pane>
      <Inbox items={d.feedback} now={now} />
      <Pane title="Crashes" text={d.crashes.length ? "Sent by the Mac and PC app on its own, newest first." : undefined}><CrashList items={d.crashes} now={now} /></Pane>
    </>
  );
}

/** Newest version first; the "8 GB or less" rows are the computers it must suit most. */
function PerfTable({ byVersion }: { byVersion: NonNullable<Data["perfByVersion"]> }) {
  const rows = Object.keys(byVersion).sort(newer).flatMap((v) => ([[v, byVersion[v].all], [`${v}, 8 GB or less`, byVersion[v].lowRam]] as const).filter((r): r is [string, Perf] => !!r[1]));
  if (!rows.length) return <None title="No measurements yet">They come with the daily count, once AirVite has run for about an hour.</None>;
  const mb = (n: number) => `${num(Math.round(n))} MB`;
  return (
    <div className="scroll" tabIndex={0} role="group" aria-label="How each version runs"><table>
      <thead><tr>{["Version", "Computers", "Typical memory", "Peak memory", "Server peak", "Window peak", "CPU average", "CPU peak", "Window open", "Cache", "History", "Peaks over 600 MB"].map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map(([name, g]) => (
        <tr key={name}><th scope="row">{name}</th>{[num(g.installs), mb(g.memMedian), mb(g.memPeak), mb(g.serverPeak), mb(g.windowPeak), `${g.cpuAvg}%`, `${num(g.cpuPeak)}%`, `${g.windowHours} of ${g.hoursMeasured} h`, mb(g.cacheMB), mb(g.dataMB), `${Math.round(((g.peakBands.to1000 + g.peakBands.over1000) / g.installs) * 100)}%`].map((c, i) => <td key={i}>{c}</td>)}</tr>
      ))}</tbody>
    </table></div>
  );
}

function Inbox({ items, now }: { items: Feedback[]; now: number }) {
  const [kind, setKind] = useState("all");
  const [find, setFind] = useState("");
  const q = find.trim().toLowerCase();
  const shown = items.filter((f) => (kind === "all" || f.kind === kind)
    && (!q || [f.message, f.email, ...Object.values(f.device ?? {}), AREAS[f.area ?? ""], ...(f.tags ?? []).map((t) => TAGS[t])].join(" ").toLowerCase().includes(q)));
  const count = (k: string) => items.filter((f) => f.kind === k).length;
  return (
    <Pane title="What people say" text={items.length ? "From the app and this website, newest first." : undefined}>
      {items.length > 0 && <div className="sift">
        <Segments name="kind" label="Which feedback" options={[["all", `All ${items.length}`], ["problem", `Problems ${count("problem")}`], ["idea", `Ideas ${count("idea")}`], ["other", `Other ${count("other")}`]]} value={kind} onChange={setKind} />
        <div className="field"><input type="search" placeholder="Search feedback" aria-label="Search feedback" value={find} onChange={(e) => setFind(e.target.value)} /></div>
      </div>}
      {!shown.length && (items.length ? <None title="Nothing matches">Try another kind or other words.</None> : <None title="No feedback yet">Notes sent from the app or <a href="/feedback">the feedback page</a> show up here.</None>)}
      <ul className="notes">{shown.map((f) => {
        const [name, I] = KINDS[f.kind] ?? KINDS.other;
        const tags = [...(f.tags ?? []).map((t) => TAGS[t] ?? t), f.area && (AREAS[f.area] ?? f.area), f.frequency && (OFTEN[f.frequency] ?? f.frequency)].filter(Boolean);
        const from = [f.device && ["device", "os", "browser", "screen", "language"].map((k) => f.device![k]).filter(Boolean).join(", "), f.version && `AirVite ${f.version}`].filter(Boolean);
        return (
          <li key={f.id} className="sq">
            <span className="orb" data-bad={f.kind === "problem" || undefined}><I size={22} color="currentColor" variant="Bold" aria-hidden="true" /></span>
            <div>
              <p className="meta"><b>{name}</b><span>{f.source === "app" ? "From the app" : "From the website"}</span><time title={new Date(f.at).toLocaleString()}>{ago(f.at, now)}</time>{f.test && <em className="badge sq not-italic">Test</em>}</p>
              {f.message && <p className="words">{f.message}</p>}
              {tags.length > 0 && <div className="tags">{tags.map((t) => <span key={t} className="sq">{t}</span>)}</div>}
              {(from.length > 0 || f.email) && <p className="meta">{from.map((x) => <span key={x}>{x}</span>)}{f.email && <a href={`mailto:${f.email}`}>Reply to {f.email}</a>}</p>}
            </div>
          </li>
        );
      })}</ul>
    </Pane>
  );
}

function CrashList({ items, now }: { items: Crash[]; now: number }) {
  if (!items.length) return <None title="No crashes">Reports from the Mac and PC app show up here.</None>;
  return (
    <ul className="notes">{items.map((c) => (
      <li key={c.id} className="sq">
        <span className="orb" data-bad><Danger size={22} color="currentColor" variant="Bold" aria-hidden="true" /></span>
        <div>
          <p className="meta"><b>{CRASHES[c.kind] ?? c.kind}</b><time title={new Date(c.at).toLocaleString()}>{ago(c.at, now)}</time>{c.asked && <span>Reported by the person</span>}{c.test && <em className="badge sq not-italic">Test</em>}</p>
          <p className="words">{c.message}</p>
          <p className="meta">{[[c.system, c.model].filter(Boolean).join(", "), c.version && `AirVite ${c.version}`, c.install && `Install ${c.install.slice(0, 8)}`, c.uptime !== undefined && `After ${num(Math.round(c.uptime / 60))} min`, c.reason].filter(Boolean).map((x) => <span key={String(x)}>{x}</span>)}</p>
          {c.stack && <details><summary>Where in the code</summary><pre>{c.stack}</pre></details>}
        </div>
      </li>
    ))}</ul>
  );
}
