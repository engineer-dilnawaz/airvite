import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Journal } from "@landrop/lan-server/journal";
import { LOG_KEEP, MAX_VIDEO, devMode, folderFor, issueFiles, rollingLog, type DevState, type Post } from "../src/dev-mode";

// What api/devissue.js accepts. If the laptop's folders or file names drift from these, the website turns every issue away.
const FOLDER = /^dev-issues\/[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{4}-[a-z0-9-]{0,40}-[0-9a-f]{6}$/;
const NAMES = /^(issue\.md|issue\.json|log\.txt|shot-[1-6]\.jpg|video-1\.mp4)$/;
const MAX_FILE = 1_200_000;

const machine = { version: "0.2.99", device: "Mac MacBookPro18,3", system: "macOS 15.2 (Apple silicon)" };
const decode = (b64: string) => Buffer.from(b64, "base64").toString("utf8");

describe("the rolling log", () => {
  it("never grows past its cap however long the app runs, and keeps the newest lines, where the trouble is", () => {
    const log = rollingLog(1_000);
    for (let i = 0; i < 500; i++) log.add(`line ${i} ${"x".repeat(20)}`);
    expect(log.text().length).toBeLessThanOrEqual(1_000);
    expect(log.text().endsWith(`line 499 ${"x".repeat(20)}`)).toBe(true);
    expect(log.text()).not.toContain("line 0 ");
  });

  it("keeps the end of a single line bigger than the cap rather than dropping everything", () => {
    const log = rollingLog(100);
    log.add("a".repeat(50) + "b".repeat(200));
    expect(log.text()).toBe("b".repeat(99));
  });
});

describe("an issue's folder and files", () => {
  it("are named the way the website accepts, even for odd titles", () => {
    for (const title of ["Crashed: TypeError: x is not a function", "   ", "Ünïcødé — ✨ only", "a".repeat(300)]) {
      expect(folderFor({ id: "3f2a9c1e-0000-4000-8000-000000000000", title, at: Date.UTC(2026, 11, 16, 9, 5) })).toMatch(FOLDER);
    }
  });

  it("stay within the website's limits with the longest log and every screenshot", () => {
    const issue = { id: "abcdef12", title: "T", points: ["one"], shots: [], at: Date.now(), uploaded: false };
    const files = issueFiles(issue, machine, "z".repeat(LOG_KEEP * 2), Array.from({ length: 8 }, () => Buffer.alloc(800_000)));
    const names = Object.keys(files);
    expect(names).toEqual(expect.arrayContaining(["issue.md", "issue.json", "log.txt"]));
    expect(names.length).toBeLessThanOrEqual(9);
    for (const name of names) {
      expect(name).toMatch(NAMES);
      expect(files[name]!.length).toBeLessThanOrEqual(MAX_FILE);
    }
  });

  it("carry the fields the Android app needs to list a laptop's issue (it requires `android` and `version`)", () => {
    const issue = { id: "abcdef12", title: "Window froze", points: ["Opened Files", "Nothing happened"], shots: [], at: 1, uploaded: false };
    const about = JSON.parse(decode(issueFiles(issue, machine, "", [Buffer.from("jpg")])["issue.json"]!));
    expect(about).toMatchObject({ id: "abcdef12", title: "Window froze", points: ["Opened Files", "Nothing happened"], shots: 1, at: 1, device: machine.device, android: machine.system, version: "0.2.99" });
  });
});

describe("the queue of issues", () => {
  const setup = (post: Post) => {
    const dir = join(mkdtempSync(join(tmpdir(), "landrop-dev-")), "devmode");
    const states: DevState[] = [];
    const dev = devMode({ dir, machine, post, readStatus: async () => ({}), onState: (s) => states.push(s) });
    return { dir, dev, states };
  };

  it("records nothing and sends nothing while Developer mode is off", async () => {
    let sent = 0;
    const { dir, dev } = setup(async () => void sent++);
    dev.note("hello");
    dev.failed("Crashed", new Error("boom"));
    dev.write({ title: "x", points: [], shots: [] });
    await dev.settle();
    expect(sent).toBe(0);
    expect(dev.state().issues).toEqual([]);
    expect(existsSync(dir)).toBe(false);
  });

  it("keeps an issue that couldn't go, says why, and sends it on the next try", async () => {
    let online = false;
    const bodies: { folder: string; files: Record<string, string> }[] = [];
    const { dev } = setup(async (body) => {
      if (!online) return "Couldn't reach the internet.";
      bodies.push(body);
      return undefined;
    });
    dev.start();
    dev.note("before the problem");
    dev.write({ title: "Send failed", points: ["Tapped send", ""], shots: [] });
    await dev.settle();
    expect(dev.state().issues[0]).toMatchObject({ title: "Send failed", points: ["Tapped send"], uploaded: false });
    expect(dev.state().problem).toContain("internet");

    online = true;
    dev.retry();
    await dev.settle();
    expect(dev.state().issues[0]).toMatchObject({ uploaded: true });
    expect(dev.state().problem).toBeUndefined();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.folder).toMatch(FOLDER);
    // The log of the moment it was written goes with it.
    expect(decode(bodies[0]!.files["log.txt"]!)).toContain("before the problem");
  });

  it("sends a changed issue again into the same folder", async () => {
    const folders: string[] = [];
    const { dev } = setup(async ({ folder }) => void folders.push(folder));
    dev.start();
    dev.write({ title: "First words", points: [], shots: [] });
    await dev.settle();
    const id = dev.state().issues[0]!.id;
    dev.write({ id, title: "Better words", points: ["more"], shots: [] });
    await dev.settle();
    expect(folders).toHaveLength(2);
    expect(folders[1]).toBe(folders[0]);
    expect(dev.state().issues).toHaveLength(1);
    expect(dev.state().issues[0]).toMatchObject({ title: "Better words", uploaded: true });
  });

  it("sends a screen recording as the website's video-1.mp4, and refuses one bigger than the website takes", async () => {
    const bodies: Parameters<Post>[0][] = [];
    const { dev } = setup(async (body) => void bodies.push(body));
    dev.start();
    expect(dev.keepVideo(Buffer.alloc(MAX_VIDEO + 1))).toBeUndefined();
    const video = dev.keepVideo(Buffer.alloc(MAX_VIDEO, 7))!;
    expect(dev.write({ title: "Scroll jumps", points: [], shots: [], video })).toBeUndefined();
    await dev.settle();
    const files = bodies[0]!.files;
    // api/devissue.js turns away a video over 2.7M base64 characters.
    expect(files["video-1.mp4"]!.length).toBeLessThanOrEqual(2_700_000);
    expect(JSON.parse(decode(files["issue.json"]!)).video).toBe(1);
  });

  it("won't keep an issue too big for the website to take, and says what to take out", async () => {
    const { dev } = setup(async () => undefined);
    dev.start();
    const video = dev.keepVideo(Buffer.alloc(MAX_VIDEO))!;
    const shots = Array.from({ length: 4 }, () => dev.keepShot(Buffer.alloc(800_000))!);
    expect(dev.write({ title: "Too much", points: [], shots, video })).toMatch(/take out a screenshot/);
    expect(dev.state().issues).toEqual([]);
    expect(dev.write({ title: "Fits", points: [], shots: shots.slice(0, 1), video })).toBeUndefined();
    expect(dev.state().issues).toHaveLength(1);
  });

  it("names the computer in each issue by its LANDrop name, so the developer can filter issues by device", async () => {
    const bodies: Parameters<Post>[0][] = [];
    const dir = join(mkdtempSync(join(tmpdir(), "landrop-dev-")), "devmode");
    const dev = devMode({ dir, machine, post: async (b) => void bodies.push(b), readStatus: async () => ({}), onState: () => {}, nameNow: async () => "Waseem's MacBook Pro" });
    dev.start();
    dev.write({ title: "x", points: [], shots: [] });
    await dev.settle();
    expect(JSON.parse(decode(bodies[0]!.files["issue.json"]!))).toMatchObject({ name: "Waseem's MacBook Pro", device: machine.device });
  });

  // Diagnostics are always on: the line that explains a problem was usually noted before anyone thought to turn
  // Developer mode on, so an issue filed later must carry it.
  it("puts lines noted with Developer mode off in the log of an issue filed later", async () => {
    const bodies: Parameters<Post>[0][] = [];
    const dir = join(mkdtempSync(join(tmpdir(), "landrop-dev-")), "devmode");
    const journal = new Journal();
    const dev = devMode({ dir, machine, post: async (b) => void bodies.push(b), readStatus: async () => ({}), onState: () => {}, always: journal });
    dev.note("network local: en0 192.168.1.5");
    journal.note("Infinix (ab12cd) away: no answer");
    dev.start();
    dev.write({ title: "Lost the phone", points: [], shots: [] });
    await dev.settle();
    const log = decode(bodies[0]!.files["log.txt"]!);
    expect(log).toContain("network local: en0 192.168.1.5");
    expect(log).toContain("Infinix (ab12cd) away: no answer");
  });

  it("writes the same crash down once a run, not once per repeat", async () => {
    const { dev } = setup(async () => undefined);
    dev.start();
    const err = new Error("loop");
    for (let i = 0; i < 5; i++) dev.failed("Crashed", err);
    dev.failed("Window error", err);
    await dev.settle();
    expect(dev.state().issues.map((i) => i.title)).toEqual(["Window error: loop", "Crashed: loop"]);
  });

  it("deletes everything it kept on this computer when turned off", async () => {
    const { dir, dev } = setup(async () => "offline");
    dev.start();
    dev.write({ title: "Waiting", points: [], shots: [dev.keepShot(Buffer.from("jpg"))!] });
    await dev.settle();
    expect(existsSync(dir)).toBe(true);
    dev.stop();
    expect(existsSync(dir)).toBe(false);
    expect(dev.state()).toMatchObject({ on: false, issues: [] });
  });
});
