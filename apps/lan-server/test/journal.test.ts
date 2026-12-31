import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Journal, JOURNAL_MAX_AGE_MS, JOURNAL_MAX_LINES, JOURNAL_MAX_UNSENT, TransferTally, formatLine, peerRef, restoreMissLine, shortMode } from "../src/journal.js";
import { blockersOf, modeLine, readMode } from "../src/mode.js";
import { AUTO_RESTORE_AFTER_MS, AUTO_RESTORE_EVERY_MS, autoRestoreDue } from "../src/restore.js";

const dirs: string[] = [];
const folder = async () => {
  const dir = await mkdtemp(join(tmpdir(), "journal-"));
  dirs.push(dir);
  return dir;
};
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe("the connection journal", () => {
  // The question it answers is "why did these two lose each other yesterday?": what was noted before a quit or crash
  // must still be there, and still waiting to upload, after the app starts again.
  it("survives a restart, with what wasn't uploaded still waiting", async () => {
    const root = await folder();
    const first = new Journal();
    await first.open(root);
    first.note("server on port 4545");
    first.note("Infinix (ab12cd) away: no answer");
    first.markSent(1);
    await first.flushed();

    const again = new Journal();
    await again.open(root);
    expect(again.pending().map((e) => e.text)).toEqual(["Infinix (ab12cd) away: no answer"]);
    // Numbering carries on, so the uploaded mark never covers a new line.
    again.note("restore: started (asked)");
    expect(again.pending().map((e) => e.seq)).toEqual([2, 3]);
  });

  // A device that keeps losing its peer for a week must not fill the disk: the newest 5000 lines, none past 7 days.
  // When things go wrong every line is needed: a line the website doesn't have yet is never trimmed, however old or
  // however many; only lines already uploaded keep to the bounds.
  it("never trims a line before it's uploaded; uploaded ones stay bounded by lines and by age", async () => {
    const root = await folder();
    let now = Date.now();
    const journal = new Journal(() => now);
    await journal.open(root);
    journal.note("a week ago");
    now += JOURNAL_MAX_AGE_MS + 1;
    for (let i = 0; i < JOURNAL_MAX_LINES + 2_600; i++) journal.note(`line ${i}`);
    await journal.flushed();
    expect(journal.pending()).toHaveLength(JOURNAL_MAX_LINES + 2_601);
    expect(journal.pending()[0]!.text).toBe("a week ago");

    // Uploaded: now they keep to the bounds, the week-old one first to go.
    journal.markSent(journal.pending().at(-1)!.seq);
    await journal.flushed();
    const reopened = new Journal(() => now);
    await reopened.open(root);
    expect(reopened.pending()).toHaveLength(0);
    await reopened.flushed();
    const file = (await readFile(join(root, "journal", "journal.log"), "utf8")).trim().split("\n");
    expect(file).toHaveLength(JOURNAL_MAX_LINES);
    expect(file.at(-1)).toContain(`line ${JOURNAL_MAX_LINES + 2_599}`);
  }, 60_000); // tens of thousands of lines: slow when every test file runs at once

  it("past the safety ceiling of waiting lines drops the oldest and says how many, never silently", async () => {
    const journal = new Journal();
    await journal.open(await folder());
    for (let i = 0; i < JOURNAL_MAX_UNSENT + 2_100; i++) journal.note(`line ${i}`);
    const waiting = journal.pending();
    expect(waiting.length).toBeLessThanOrEqual(JOURNAL_MAX_UNSENT + 2_001);
    expect(waiting.some((e) => /journal: \d+ oldest lines dropped unsent/.test(e.text))).toBe(true);
    expect(waiting.at(-1)!.text).toBe(`line ${JOURNAL_MAX_UNSENT + 2_099}`);
    await journal.flushed();
  }, 60_000); // tens of thousands of lines: slow when every test file runs at once

  // Read side by side with the phone's journal: both name a peer with its short id the first time each day, then by
  // name alone, so two devices of the same name stay apart without every line carrying the id.
  it("writes one line each, in the website's format, naming peers with their short id once a day", () => {
    const at = new Date(2026, 11, 30, 20, 24, 1, 120).getTime();
    expect(formatLine({ at, text: `${peerRef("Infinix", "ab12cd34ef", at)} here` })).toBe("20:24:01.120 · Infinix (ab12cd) here");
    expect(peerRef("Infinix", "ab12cd34ef", at)).toBe("Infinix");
    expect(peerRef("Infinix", "ab12cd34ef", at + 86_400_000)).toBe("Infinix (ab12cd)");
    const journal = new Journal(() => at);
    journal.note("two\nlines");
    expect(journal.pending()[0]!.text).toBe("two lines");
  });

  // Always-on diagnostics: a line noted with Developer mode off must be in the log of an issue filed later.
  it("keeps local lines for issues' logs, never for upload", () => {
    const journal = new Journal();
    journal.note("screen devices", { local: true });
    journal.note("bonjour: found Infinix (ab12cd)");
    expect(journal.pending().map((e) => e.text)).toEqual(["bonjour: found Infinix (ab12cd)"]);
    expect(journal.text()).toContain("screen devices");
  });
});

describe("the doc's line kinds", () => {
  // "here" lines carry the other device's mode short; the full one with its address is only in its own "mode:" lines.
  it("shortens another device's mode, phone's or computer's", () => {
    expect(shortMode('Wi-Fi "Home-5G" · VPN off · data on · hotspot off · 192.168.100.5/24 (wlan0)')).toBe('Wi-Fi "Home-5G", no VPN, data on');
    expect(shortMode('Wi-Fi "Home-5G" · Ethernet off · VPN off · 192.168.100.4 (en0)')).toBe('Wi-Fi "Home-5G", no VPN');
    expect(shortMode("Wi-Fi off · Ethernet on · VPN on (utun3) · 10.0.0.2 (en5)")).toBe("Ethernet, VPN on");
  });

  // A Restore that fails must say which way of finding the device failed, or the journal can't tell Bonjour blocked
  // by the router from a device that's simply off.
  it("says how each way of finding a device went when Restore doesn't find it", () => {
    expect(restoreMissLine("Infinix", { bonjour: false, broadcast: true })).toBe("restore: Infinix not found (Bonjour ✗, broadcast ✓)");
    expect(restoreMissLine("Infinix", { bonjour: false, broadcast: false, bluetooth: { seen: true, agoMs: 60_000 } })).toBe("restore: Infinix not found (Bonjour ✗, broadcast ✗, bluetooth ✓ seen 1 min ago)");
  });

  // An album of 77 files is one line when it's done (counts, never a line per file or chunk), and one when it stalls.
  it("sums a transfer into one line when it ends, and one when it stops short", () => {
    const lines: string[] = [];
    let now = 0;
    const tally = new TransferTally((t) => lines.push(t), () => now);
    const label = () => "from Infinix";
    tally.start("a");
    tally.start("a");
    now = 2_000;
    tally.end("a", "2b91", label, 3, 1_000_000);
    tally.end("a", "2b91", label, 3, 0, "connection refused");
    expect(lines).toEqual(["transfer 2b91 from Infinix failed after 1/3 files · 2.0 s: connection refused"]);
    tally.start("a");
    tally.start("a");
    now = 41_000;
    tally.end("a", "2b91", label, 3, 64_000_000);
    tally.end("a", "2b91", label, 3, 64_000_000);
    expect(lines[1]).toBe("transfer 2b91 from Infinix: 3 files · 129 MB · 1 retry · 41 s");
  });
});

describe("how this computer is connected", () => {
  const iface = (address: string, netmask = "255.255.255.0") => [{ address, netmask, family: "IPv4" as const, internal: false, mac: "00:00:00:00:00:00", cidr: null }];
  it("names Wi-Fi, the VPN and the address others reach it at", () => {
    const mode = readMode({ en0: iface("192.168.1.5"), utun3: iface("10.8.0.2") }, { wifiName: "Home", wifiPorts: new Set(["en0"]), gateway: "192.168.1.1" });
    expect(modeLine(mode)).toBe('Wi-Fi "Home" · Ethernet off · VPN on (utun3) · 192.168.1.5 (en0)');
  });

  // Restore can't fix these: the person is asked to first, or the Restore just fails again and they blame the app.
  it("finds what stops a Restore from working: VPN, no network, no address, another network", () => {
    const home = readMode({ en0: iface("192.168.1.5") }, { wifiPorts: new Set(["en0"]) });
    expect(blockersOf(home, { name: "Infinix", address: "192.168.1.9" })).toEqual([]);
    expect(blockersOf(home, { name: "Infinix", address: "10.42.0.12" })).toEqual([{ kind: "different-network", name: "Infinix", address: "10.42.0.12" }]);
    expect(blockersOf(readMode({ en0: iface("192.168.1.5"), utun3: iface("10.8.0.2") }, { wifiPorts: new Set(["en0"]) })).map((b) => b.kind)).toEqual(["vpn"]);
    expect(blockersOf(readMode({})).map((b) => b.kind)).toEqual(["offline", "no-address"]);
  });
});

describe("automatic Restore", () => {
  const now = 1_000_000_000;
  // Messages stuck over a minute to a device shown here means the link is broken, not slow: restore once, quietly.
  it("runs once messages have waited a minute for a device believed here", () => {
    expect(autoRestoreDue({ waitingSince: now - AUTO_RESTORE_AFTER_MS, believedHere: true, lastRun: undefined, now })).toBe(true);
    expect(autoRestoreDue({ waitingSince: now - AUTO_RESTORE_AFTER_MS + 1, believedHere: true, lastRun: undefined, now })).toBe(false);
    // Away for real: Restore can't bring it back, the normal retries do once it's back.
    expect(autoRestoreDue({ waitingSince: now - 10 * AUTO_RESTORE_AFTER_MS, believedHere: false, lastRun: undefined, now })).toBe(false);
  });

  // A device that stays unreachable must not have Restore (re-announcing, re-checking everyone) every 15 seconds.
  it("runs at most once every five minutes per device", () => {
    const stuck = { waitingSince: now - 10 * AUTO_RESTORE_AFTER_MS, believedHere: true };
    expect(autoRestoreDue({ ...stuck, lastRun: now - AUTO_RESTORE_EVERY_MS + 1, now })).toBe(false);
    expect(autoRestoreDue({ ...stuck, lastRun: now - AUTO_RESTORE_EVERY_MS, now })).toBe(true);
  });
});
