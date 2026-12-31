import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as admin } from "./admin/route";
import { POST as crash } from "./crash/route";
import { POST as saveConnections } from "./devconnections/route";
import { GET as issues, POST as saveIssue } from "./devissue/route";
import { POST as feedback } from "./feedback/route";
import { POST as ping } from "./ping/route";
import { GET as stats } from "./stats/route";

// These routes replaced landdrop.vercel.app's api/*.js, which installed apps keep calling through a redirect: every
// status and body here is what those apps were written against, so a change shows up as a failing test, not a lost report.

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://airvite.vercel.app${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const ID = "0123456789abcdef0123";

/** A stand-in Upstash: answers each pipelined command with `answer(command)` and keeps what was asked. */
function fakeStore(answer: (command: unknown[]) => unknown = () => 1) {
  const asked: unknown[][] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const commands = JSON.parse(String(init.body)) as unknown[][];
      asked.push(...commands);
      return Response.json(commands.map((c) => ({ result: answer(c) })));
    }),
  );
  return asked;
}

beforeEach(() => {
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://store.test");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "t");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("/api/ping", () => {
  it("counts a well-formed ping, with the country from Vercel's header", async () => {
    const asked = fakeStore();
    const r = await ping(post("/api/ping", { id: ID, version: "0.2.10", os: "darwin", arch: "arm64" }, { "x-vercel-ip-country": "PK" }));
    expect(r.status).toBe(204);
    expect(asked).toContainEqual(["SADD", "set:c", "PK"]);
  });
  it("refuses a ping without an install id, version or known system", async () => {
    fakeStore();
    expect((await ping(post("/api/ping", { version: "0.2.10", os: "darwin", arch: "arm64" }))).status).toBe(400);
    expect((await ping(post("/api/ping", { id: ID, version: "two", os: "darwin", arch: "arm64" }))).status).toBe(400);
    expect((await ping(post("/api/ping", { id: ID, version: "0.2.10", os: "beos", arch: "arm64" }))).status).toBe(400);
  });
  it("keeps the beta's pings apart from everyone's", async () => {
    const asked = fakeStore();
    await ping(post("/api/ping", { id: ID, version: "0.2.10-beta.3", os: "win32", arch: "x64", test: true }));
    expect(asked.every((c) => String(c[1]).startsWith("act:test:"))).toBe(true);
  });
  it("answers 204 without storing when the store isn't set up, so apps never retry", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    expect((await ping(post("/api/ping", {}))).status).toBe(204);
  });
});

describe("/api/crash", () => {
  it("keeps a crash with a known kind and a message", async () => {
    const asked = fakeStore();
    expect((await crash(post("/api/crash", { kind: "main", message: "boom", install: ID }))).status).toBe(204);
    expect(asked.some((c) => c[0] === "LPUSH" && c[1] === "cr:items")).toBe(true);
  });
  it("refuses an unknown kind or an empty message", async () => {
    fakeStore();
    expect((await crash(post("/api/crash", { kind: "nope", message: "boom" }))).status).toBe(400);
    expect((await crash(post("/api/crash", { kind: "main", message: "  " }))).status).toBe(400);
  });
  it("stops one install sending more than 20 a day", async () => {
    fakeStore((c) => (String(c[1]).startsWith("cr:inst:") ? 21 : 1));
    expect((await crash(post("/api/crash", { kind: "main", message: "boom", install: ID }))).status).toBe(429);
  });
  it("is unavailable without the store", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    expect((await crash(post("/api/crash", { kind: "main", message: "boom" }))).status).toBe(503);
  });
});

describe("/api/feedback", () => {
  it("keeps feedback and drops what the person wasn't shown", async () => {
    const asked = fakeStore();
    expect((await feedback(post("/api/feedback", { kind: "idea", message: "dark mode", ip: "1.2.3.4" }))).status).toBe(204);
    const item = JSON.parse(String(asked.find((c) => c[0] === "LPUSH")![2]));
    expect(item).toMatchObject({ kind: "idea", message: "dark mode", source: "web" });
    expect(item.ip).toBeUndefined();
  });
  it("tells the person what's wrong with their feedback", async () => {
    fakeStore();
    const short = await feedback(post("/api/feedback", { kind: "idea", message: "x" }));
    expect(short.status).toBe(400);
    expect(await short.json()).toEqual({ message: "Tick what happened or write a few words" });
    const email = await feedback(post("/api/feedback", { kind: "idea", message: "hello", email: "nope" }));
    expect(email.status).toBe(400);
    expect(await email.json()).toEqual({ message: "That email does not look right" });
  });
  it("pretends to take a bot's form without storing it", async () => {
    const asked = fakeStore();
    expect((await feedback(post("/api/feedback", { website: "spam", kind: "idea", message: "buy" }))).status).toBe(204);
    expect(asked).toEqual([]);
  });
});

describe("/api/admin", () => {
  it("shows the dashboard's data to no one without the owner's token", async () => {
    vi.stubEnv("ADMIN_TOKEN", "secret");
    const r = await admin(new Request("https://airvite.vercel.app/api/admin", { headers: { Authorization: "Bearer wrong" } }));
    expect(r.status).toBe(401);
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
  it("shows nothing at all while no token is set", async () => {
    vi.stubEnv("ADMIN_TOKEN", "");
    expect((await admin(new Request("https://airvite.vercel.app/api/admin", { headers: { Authorization: "Bearer " } }))).status).toBe(401);
  });
});

describe("/api/devissue", () => {
  it("says uploads aren't set up without the GitHub token", async () => {
    vi.stubEnv("DEV_ISSUES_TOKEN", "");
    expect((await saveIssue(post("/api/devissue", {}))).status).toBe(503);
  });
  it("refuses an issue outside the dev-issues folder or without its files", async () => {
    vi.stubEnv("DEV_ISSUES_TOKEN", "t");
    fakeStore();
    const outside = await saveIssue(post("/api/devissue", { folder: "../main", files: { "issue.md": "", "issue.json": "" } }));
    expect(outside.status).toBe(400);
    const noJson = await saveIssue(post("/api/devissue", { folder: "dev-issues/2026-12-29-1200-crash-abc123", files: { "issue.md": "" } }));
    expect(noJson.status).toBe(400);
  });
  it("hands out only screenshots and recordings from an issue folder", async () => {
    vi.stubEnv("DEV_ISSUES_TOKEN", "t");
    const r = await issues(new Request("https://airvite.vercel.app/api/devissue?file=dev-issues/2026-12-29-1200-crash-abc123/log.txt"));
    expect(r.status).toBe(400);
  });
  /**
   * Every device reads the list often: it must cost GitHub one call, not one per issue, and at most one a minute,
   * or the token runs out of its hourly calls and GitHub refuses every upload with 403.
   */
  it("lists every issue with one GitHub call, then from the store for a minute", async () => {
    vi.stubEnv("DEV_ISSUES_TOKEN", "t");
    const kept = new Map<string, string>();
    let github = 0;
    const issue = (id: string) => ({ name: "issue.json", object: { text: JSON.stringify({ id, title: id }) } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        if (String(url).startsWith("https://store.test")) {
          const commands = JSON.parse(String(init.body)) as string[][];
          return Response.json(commands.map(([op, key, value]) => ({ result: op === "GET" ? (kept.get(key) ?? null) : (op === "SET" && kept.set(key, value), "OK") })));
        }
        github++;
        expect(String(url)).toBe("https://api.github.com/graphql");
        return Response.json({ data: { repository: { object: { entries: [
          { name: "2026-12-29-1200-crash-abc123", type: "tree", object: { entries: [issue("a"), { name: "shot-1.jpg", object: { text: null } }] } },
          { name: "2026-12-30-0900-menu-def456", type: "tree", object: { entries: [issue("b")] } },
          { name: "connections", type: "tree", object: { entries: [] } },
          { name: "2026-12-31-1000-broken-0aa111", type: "tree", object: { entries: [{ name: "issue.json", object: { text: "{not json" } }] } },
        ] } } } });
      }),
    );
    const first = await (await issues(new Request("https://airvite.vercel.app/api/devissue"))).json();
    expect(first.items.map((i: { folder: string; id: string }) => [i.folder, i.id])).toEqual([
      ["dev-issues/2026-12-29-1200-crash-abc123", "a"],
      ["dev-issues/2026-12-30-0900-menu-def456", "b"],
    ]);
    expect(await (await issues(new Request("https://airvite.vercel.app/api/devissue"))).json()).toEqual(first);
    expect(github).toBe(1);
  });
});

describe("/api/stats", () => {
  it("shows nothing until downloads and weekly users reach the thresholds", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.startsWith("https://api.github.com")
          ? Response.json([{ prerelease: false, tag_name: "v0.2.1", assets: [{ name: "a.dmg", download_count: 10 }] }])
          : Response.json([{ result: 3 }, { result: ["PK"] }]),
      ),
    );
    const r = await stats();
    expect(await r.json()).toEqual({ show: false });
    expect(r.headers.get("cache-control")).toBe("public, s-maxage=3600, stale-while-revalidate=86400");
  });
});

describe("/api/devconnections", () => {
  const S25 = { id: "s25-1a2b", name: "Dilnawaz's S25 FE", platform: "android", model: "samsung SM-S731B", os: "Android 17", app: "0.2.33" };
  /** A stand-in GitHub holding files by path (and Upstash answering 1), keeping every write. */
  function fakeGitHub(files: Record<string, string> = {}) {
    const writes: { path: string; text: string; sha?: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        if (url.startsWith("https://store.test")) return Response.json(JSON.parse(String(init.body)).map(() => ({ result: 1 })));
        const path = decodeURIComponent(new URL(url).pathname.split("/contents/")[1]);
        if ((init.method ?? "GET") === "GET") {
          // A folder: its files' names, as GitHub lists them.
          if (!path.endsWith(".md")) {
            const names = Object.keys(files).filter((p) => p.startsWith(`${path}/`)).map((p) => ({ name: p.slice(path.length + 1) }));
            return names.length ? Response.json(names) : new Response(null, { status: 404 });
          }
          const text = files[path];
          if (text === undefined) return new Response(null, { status: 404 });
          // As GitHub's contents API: past 1 MB a file's text doesn't come back.
          const big = text.length > 1_000_000;
          return Response.json({ sha: `sha-${path}`, size: text.length, content: big ? "" : Buffer.from(text).toString("base64"), encoding: big ? "none" : "base64" });
        }
        const body = JSON.parse(String(init.body));
        const text = Buffer.from(body.content, "base64").toString("utf8");
        writes.push({ path, text, sha: body.sha });
        files[path] = text;
        return Response.json({});
      }),
    );
    return writes;
  }

  it("starts a device's day with who it is, then adds each upload under the last", async () => {
    vi.stubEnv("DEV_ISSUES_TOKEN", "t");
    const writes = fakeGitHub();
    expect((await saveConnections(post("/api/devconnections", { device: S25, day: "2026-12-30", lines: ["20:24:01.120 · Infinix NOTE 30 Pro unreachable: refused 192.168.100.5:4545"] }))).status).toBe(200);
    await saveConnections(post("/api/devconnections", { device: S25, day: "2026-12-30", lines: ["20:25:00.000 · Restore connection"] }));
    const [first, second] = writes;
    expect(first.path).toBe("dev-issues/connections/s25-1a2b/2026-12-30.md");
    expect(first.text).toContain("| Model | samsung SM-S731B |");
    expect(second.sha).toBe("sha-dev-issues/connections/s25-1a2b/2026-12-30.md");
    expect(second.text.indexOf("refused 192.168.100.5:4545")).toBeLessThan(second.text.indexOf("Restore connection"));
  });
  it("never writes outside the connections folder, whatever a device calls itself", async () => {
    vi.stubEnv("DEV_ISSUES_TOKEN", "t");
    const writes = fakeGitHub();
    for (const id of ["../main", "a/b", "", "UPPER/../x"]) {
      expect((await saveConnections(post("/api/devconnections", { device: { ...S25, id }, day: "2026-12-30", lines: ["x"] }))).status).toBe(400);
    }
    expect((await saveConnections(post("/api/devconnections", { device: S25, day: "../../x", lines: ["x"] }))).status).toBe(400);
    expect(writes).toEqual([]);
  });
  it("keeps a line from breaking the file: one bullet each, no new headings", async () => {
    vi.stubEnv("DEV_ISSUES_TOKEN", "t");
    const writes = fakeGitHub();
    await saveConnections(post("/api/devconnections", { device: S25, day: "2026-12-30", lines: ["one\n# not a heading"] }));
    expect(writes[0].text).toContain("- one # not a heading");
  });
  // A day's file stops short of GitHub's 1 MB, where its text no longer comes back to be added to.
  it("goes on in the next part once the day's file is full", async () => {
    vi.stubEnv("DEV_ISSUES_TOKEN", "t");
    const writes = fakeGitHub({ "dev-issues/connections/s25-1a2b/2026-12-30.md": "x".repeat(899_990) });
    await saveConnections(post("/api/devconnections", { device: S25, day: "2026-12-30", lines: ["late line"] }));
    expect(writes[0].path).toBe("dev-issues/connections/s25-1a2b/2026-12-30-2.md");
  });
  // The owner's rule: when things go wrong we need every line. A file GitHub won't send back must never be rewritten
  // with only the newest batch.
  it("goes straight to a busy day's newest part, so no part is skipped and no walk through them all can time out", async () => {
    vi.stubEnv("DEV_ISSUES_TOKEN", "t");
    const dir = "dev-issues/connections/s25-1a2b";
    const files: Record<string, string> = { [`${dir}/2026-12-29.md`]: "old day" };
    for (let n = 1; n <= 60; n++) files[`${dir}/2026-12-30${n > 1 ? `-${n}` : ""}.md`] = n < 60 ? "x".repeat(899_990) : "part 60\n";
    const writes = fakeGitHub(files);
    const long = "y".repeat(1_900);
    await saveConnections(post("/api/devconnections", { device: S25, day: "2026-12-30", lines: [`20:00:00.000 · ${long}`] }));
    expect(writes).toHaveLength(1);
    expect(writes[0]!.path).toBe(`${dir}/2026-12-30-60.md`);
    // A long line arrives whole: it may be the one that says what went wrong.
    expect(writes[0]!.text).toBe(`part 60\n- 20:00:00.000 · ${long}\n`);
    expect(vi.mocked(fetch).mock.calls.filter(([u]) => String(u).includes("/contents/")).length).toBe(3); // list, read, write
  });

  it("never rewrites a file too big for GitHub to send back", async () => {
    vi.stubEnv("DEV_ISSUES_TOKEN", "t");
    const writes = fakeGitHub({ "dev-issues/connections/s25-1a2b/2026-12-30.md": "x".repeat(1_500_000) });
    await saveConnections(post("/api/devconnections", { device: S25, day: "2026-12-30", lines: ["late"] }));
    expect(writes.map((w) => w.path)).toEqual(["dev-issues/connections/s25-1a2b/2026-12-30-2.md"]);
  });
});
