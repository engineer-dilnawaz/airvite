import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROTOCOL_VERSION, routes, type PeersReport, type ServerEvent } from "@landrop/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContactsStore } from "../src/contacts.js";
import { fakeDiscovery } from "../src/discovery.js";
import { awayReason, checkFailed, heard, NEARBY_MS, ordered, PEER_GRACE_MS, PeerDirectory, reached, REACHING_SHOWN_AFTER_MS, RETRY_AWAY_MS, shown, trying, worthTrying, type Peer } from "../src/peers.js";
import { connect, laptop, pairDirectly, TEST_GRACE_MS, type Laptop } from "./peers.js";

const HOME = "http://192.168.1.20:4000";
const OFFICE = "http://10.0.0.7:4000";
/** John, heard at home at time 0, and reached there before. */
const john = (): Peer => ({
  id: "j".repeat(32),
  name: "John's MacBook",
  v: PROTOCOL_VERSION,
  routes: [
    { url: HOME, network: "home", source: "bonjour", seenAt: 0, workedAt: 0 },
    { url: OFFICE, network: "office", source: "remembered", seenAt: -1000 },
  ],
  state: "here",
  since: 0,
  lastSeenAt: 0,
});

// "Away" alone leaves the person guessing what to do. The reason under the name points the right way: move to the
// same Wi-Fi, open LANDrop on it, or know that this Wi-Fi is what's in the way.
describe("why a peer is away", () => {
  it("is on another Wi-Fi when it last answered on one, or never on this one", () => {
    expect(awayReason(john(), "office", 10_000)).toBe("elsewhere");
    expect(awayReason(john(), "cafe", 10_000)).toBe("elsewhere");
  });

  it("isn't answering when it last answered on this Wi-Fi", () => {
    expect(awayReason(john(), "home", 10_000)).toBe("quiet");
  });

  it("is nearby while Bluetooth heard it lately, whatever Wi-Fi it was last on", () => {
    const seen = { ...john(), routes: [...john().routes, { url: "http://10.1.1.9:4000", network: "home", source: "bluetooth" as const, seenAt: 5_000 }] };
    expect(awayReason(seen, "home", 5_000 + NEARBY_MS - 1)).toBe("nearby");
    // Not heard over Bluetooth for a while: back to what its Wi-Fi routes say.
    expect(awayReason(seen, "home", 5_000 + NEARBY_MS)).toBe("quiet");
  });
});

// Bonjour drops packets: a device mustn't flicker to Away because one announcement went missing or one request
// failed. Away needs both a quiet spell as long as the grace period and a failed check where it last answered.
describe("when a peer is here, reaching or away", () => {
  it("stays here when a check fails before it has been quiet for the grace period", () => {
    expect(checkFailed(john(), HOME, "no answer", PEER_GRACE_MS - 1).state).toBe("here");
  });

  it("is away once it has been quiet for the grace period and the check fails where it last answered", () => {
    const away = checkFailed(john(), HOME, "no answer", PEER_GRACE_MS);
    expect(away).toMatchObject({ state: "away", lastError: "no answer" });
    // Its routes are kept: away isn't forgotten.
    expect(away.routes).toEqual(john().routes);
  });

  it("stays here when, however long it's been quiet, the check failed somewhere it never answered", () => {
    expect(checkFailed(john(), OFFICE, "no answer", PEER_GRACE_MS * 10).state).toBe("here");
  });

  it("counts the quiet from the last time it was heard of, not the first", () => {
    const heardAgain = heard(john(), 20_000);
    expect(checkFailed(heardAgain, HOME, "no answer", PEER_GRACE_MS + 1).state).toBe("here");
    expect(checkFailed(heardAgain, HOME, "no answer", 20_000 + PEER_GRACE_MS).state).toBe("away");
  });

  it("is here the moment anything reaches it, and the route that worked goes first", () => {
    const away = { ...john(), state: "away" as const, since: 5000 };
    const back = reached(away, OFFICE, 60_000);
    expect(back).toMatchObject({ state: "here", lastReachedAt: 60_000, lastSeenAt: 60_000 });
    expect(ordered(back.routes)[0]!.url).toBe(OFFICE);
    expect(heard(away, 60_000).state).toBe("here");
  });

  // A reconnect that takes a moment shouldn't flash "reaching": it shows only once trying has lasted a second.
  it("shows reaching only after it has lasted a moment, and what it was until then", () => {
    const away = { ...john(), state: "away" as const, since: 0 };
    const reaching = trying(away, 100_000);
    expect(reaching.state).toBe("reaching");
    expect(shown(reaching, 100_000 + REACHING_SHOWN_AFTER_MS - 1)).toBe("away");
    expect(shown(reaching, 100_000 + REACHING_SHOWN_AFTER_MS)).toBe("reaching");
  });

  // A routine check of a quiet peer that's here, slow because a dead address times out, blinked "connecting…".
  it("keeps one that was here shown here while it's checked, as the phones do", () => {
    const checking = trying(john(), PEER_GRACE_MS);
    expect(checking.state).toBe("reaching");
    expect(shown(checking, PEER_GRACE_MS + 10 * REACHING_SHOWN_AFTER_MS)).toBe("here");
  });

  it("doesn't start reaching for one heard lately", () => {
    expect(trying(john(), PEER_GRACE_MS - 1).state).toBe("here");
    expect(trying(john(), PEER_GRACE_MS).state).toBe("reaching");
  });
});

// Phase 1: what worked on this Wi-Fi goes first. Back home, home's address is tried before the office's, even though
// the office's worked more recently, and it's home's that has to fail before the peer is away here.
describe("remembered addresses on each Wi-Fi", () => {
  const travelled = (): Peer => ({
    ...john(),
    routes: [
      { url: HOME, network: "home", source: "bonjour", seenAt: 0, workedAt: 0 },
      { url: OFFICE, network: "office", source: "bonjour", seenAt: 5000, workedAt: 5000 },
    ],
  });

  it("puts the address found on this Wi-Fi first, whatever worked last elsewhere", () => {
    expect(ordered(travelled().routes, "home")[0]!.url).toBe(HOME);
    expect(ordered(travelled().routes, "office")[0]!.url).toBe(OFFICE);
  });

  it("is away only when this Wi-Fi's address fails, not another's", () => {
    const quiet = PEER_GRACE_MS * 2;
    expect(checkFailed(travelled(), OFFICE, "no answer", quiet, { network: "home" }).state).toBe("here");
    expect(checkFailed(travelled(), HOME, "no answer", quiet, { network: "home" }).state).toBe("away");
  });

  it("marks only this Wi-Fi's route as working when the same address is known on two", () => {
    const both: Peer = { ...john(), routes: [{ url: HOME, network: "home", source: "bonjour", seenAt: 0 }, { url: HOME, network: "office", source: "bonjour", seenAt: 0 }] };
    expect(reached(both, HOME, 9000, "home").routes.map((r) => r.workedAt)).toEqual([9000, undefined]);
  });
});

describe("the peer directory", () => {
  const stores: ContactsStore[] = [];
  afterEach(() => {
    vi.useRealTimers();
    for (const s of stores.splice(0)) s.close();
  });
  // John is paired with this laptop, which is why it remembers him; strangers are tested on their own below.
  const contacts = async () => {
    const store = await ContactsStore.open(await mkdtemp(join(tmpdir(), "landrop-peers-")));
    stores.push(store);
    store.add({ id: "j".repeat(32), name: "John", publicKey: "B".repeat(87) });
    return store;
  };
  const STRANGER = "s".repeat(32);

  // What a phone can do (play streams, say) is learnt by checking it. After a restart, one that only writes in, from
  // where it was reached before, is checked once that run rather than trusted from before, and not on every message.
  it("checks a device known from before once a run when it writes in, not on every message", async () => {
    vi.useFakeTimers();
    const store = await contacts();
    const john = "j".repeat(32);
    const before = new PeerDirectory({ contacts: store, network: "home", onChange: () => {}, probe: async () => true });
    before.sighted(john, HOME, "bonjour", { name: "John", v: PROTOCOL_VERSION });
    await vi.advanceTimersByTimeAsync(0);
    before.close();
    const probes: string[] = [];
    const directory = new PeerDirectory({
      contacts: store,
      network: "home",
      onChange: () => {},
      probe: async (url) => {
        probes.push(url);
        return true;
      },
    });
    for (let i = 0; i < 3; i++) directory.heardFrom(john, "192.168.1.20");
    await vi.advanceTimersByTimeAsync(0);
    expect(probes).toEqual([HOME]);
    // Later in the run (past the wait for a failed one), writing in asks nothing more: it was checked.
    await vi.advanceTimersByTimeAsync(60_000);
    const asked = probes.length;
    directory.heardFrom(john, "192.168.1.20");
    await vi.advanceTimersByTimeAsync(0);
    expect(probes).toHaveLength(asked);
    expect(directory.here(john)).toBe(true);
    directory.close();
  });

  /**
   * John's app restarted and came back on another port. He keeps calling this laptop, so he shows here at the port he
   * was last reached on, which now refuses: every message to him sat waiting. The Wi-Fi's broadcast answer with his
   * real port was dropped because he was "here" already. It must be checked, and win once he proves it's him.
   */
  it("finds John at the port the Wi-Fi gives when he shows here at one that no longer answers", async () => {
    vi.useFakeTimers();
    const id = "j".repeat(32);
    const MOVED = "http://192.168.1.20:40000";
    let movedYet = false;
    const directory = new PeerDirectory({ contacts: await contacts(), network: "home", onChange: () => {}, probe: async (url) => (url === (movedYet ? MOVED : HOME) ? true : "couldn't connect") });
    directory.sighted(id, HOME, "bonjour", { name: "John", v: PROTOCOL_VERSION });
    await vi.advanceTimersByTimeAsync(0);
    movedYet = true;
    // A request from him: here, at the old port, though nothing answers there now.
    directory.heardFrom(id, "192.168.1.20");
    await vi.advanceTimersByTimeAsync(0);
    expect(directory.here(id)).toBe(true);
    expect(directory.url(id)).toBe(HOME);
    // The broadcast's answer: worth checking although he's here, as it's somewhere else. (The old rule, "only when
    // not here", said no, and nothing ever reached him again.)
    expect(worthTrying(true, directory.url(id), MOVED)).toBe(true);
    await vi.advanceTimersByTimeAsync(5);
    await directory.offered(id, MOVED, "broadcast");
    expect(directory.url(id)).toBe(MOVED);
    directory.close();
  });

  it("doesn't check the Wi-Fi's answer again where he's already reached, nor for one not paired", () => {
    expect(worthTrying(true, HOME, HOME)).toBe(false);
    expect(worthTrying(true, undefined, HOME)).toBe(true);
    expect(worthTrying(false, undefined, HOME)).toBe(false);
  });

  // Restore connection: "here" is only a belief (he keeps writing in from an address whose port is stale). Restore
  // drops it and checks afresh, so the screen and the retries stop trusting a route that no longer answers.
  it("restore forgets who's here and checks every paired device again", async () => {
    vi.useFakeTimers();
    const id = "j".repeat(32);
    let answering = true;
    const directory = new PeerDirectory({ contacts: await contacts(), network: "home", onChange: () => {}, probe: async () => answering || "couldn't connect" });
    directory.sighted(id, HOME, "bonjour", { name: "John", v: PROTOCOL_VERSION });
    await vi.advanceTimersByTimeAsync(0);
    answering = false;
    directory.heardFrom(id, "192.168.1.20");
    expect(directory.here(id)).toBe(true);
    await directory.restore();
    expect(directory.here(id)).toBe(false);
    expect(directory.get(id)?.lastError).toBe("couldn't connect");
    answering = true;
    await directory.restore();
    expect(directory.here(id)).toBe(true);
    directory.close();
  });


  it("checks a peer that went quiet only once the grace period has passed, and keeps its route when it's away", async () => {
    vi.useFakeTimers();
    let answering = true;
    const probes: string[] = [];
    const directory = new PeerDirectory({
      contacts: await contacts(),
      network: "home",
      onChange: () => {},
      probe: async (url) => {
        probes.push(url);
        return answering || "no answer";
      },
    });
    directory.sighted("j".repeat(32), HOME, "bonjour", { name: "John", v: PROTOCOL_VERSION });
    await vi.advanceTimersByTimeAsync(0);
    probes.length = 0;
    answering = false;
    directory.quiet("j".repeat(32));
    await vi.advanceTimersByTimeAsync(PEER_GRACE_MS - 1);
    expect(probes).toEqual([]);
    expect(directory.here("j".repeat(32))).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(probes).toEqual([HOME]);
    expect(directory.state("j".repeat(32))).toBe("away");
    expect(directory.get("j".repeat(32))!.routes.map((r) => r.url)).toEqual([HOME]);
    directory.close();
  });

  // Bonjour can be blocked: one that's away is tried again where it was on this Wi-Fi, waiting longer each time, and
  // without ever showing "reaching", since nobody asked for it.
  it("tries one that's away again at its address on this Wi-Fi, less often each time, and finds it back", async () => {
    vi.useFakeTimers();
    let answering = false;
    const probes: number[] = [];
    const store = await contacts();
    const before = new PeerDirectory({ contacts: store, network: "home", onChange: () => {}, probe: async () => true });
    before.worked("j".repeat(32), HOME, "bonjour", "John");
    before.close();
    const directory = new PeerDirectory({
      contacts: store,
      network: "home",
      onChange: () => {},
      probe: async () => {
        probes.push(Date.now());
        // A real try takes a while to give up: long enough that "reaching" would show, were it shown.
        await new Promise((r) => setTimeout(r, 1500));
        return answering || "no answer";
      },
    });
    const id = "j".repeat(32);
    directory.reconnect();
    await vi.advanceTimersByTimeAsync(1500);
    expect(directory.state(id)).toBe("away");
    probes.length = 0;
    await vi.advanceTimersByTimeAsync(RETRY_AWAY_MS[0]! + 1000);
    expect(probes).toHaveLength(1);
    expect(directory.state(id)).toBe("away");
    await vi.advanceTimersByTimeAsync(500);
    // The second wait is longer than the first.
    await vi.advanceTimersByTimeAsync(RETRY_AWAY_MS[0]!);
    expect(probes).toHaveLength(1);
    answering = true;
    await vi.advanceTimersByTimeAsync(RETRY_AWAY_MS[1]! - RETRY_AWAY_MS[0]! + 1500);
    expect(probes).toHaveLength(2);
    expect(directory.here(id)).toBe(true);
    directory.close();
  });

  it("doesn't keep trying one it has no address for on this Wi-Fi", async () => {
    vi.useFakeTimers();
    const store = await contacts();
    const atHome = new PeerDirectory({ contacts: store, network: "home", onChange: () => {}, probe: async () => true });
    atHome.worked("j".repeat(32), HOME, "bonjour", "John");
    atHome.close();
    const probes: string[] = [];
    const atWork = new PeerDirectory({ contacts: store, network: "office", onChange: () => {}, probe: async (url) => (probes.push(url), "no answer") });
    atWork.reconnect();
    await vi.advanceTimersByTimeAsync(RETRY_AWAY_MS.reduce((a, b) => a + b, 0));
    // Tried once on arriving, where it was at home, in case it's reachable from here; never again.
    expect(probes).toEqual([HOME]);
    atWork.close();
  });

  it("keeps peers and their routes for the next start, away until they're reached again", async () => {
    const store = await contacts();
    const first = new PeerDirectory({ contacts: store, network: "home", onChange: () => {}, probe: async () => true });
    first.worked("j".repeat(32), HOME, "bonjour", "John");
    first.close();
    const next = new PeerDirectory({ contacts: store, network: "home", onChange: () => {}, probe: async () => true });
    expect(next.get("j".repeat(32))).toMatchObject({ name: "John", state: "away", routes: [{ url: HOME, network: "home", source: "bonjour" }] });
    await next.check("j".repeat(32));
    expect(next.here("j".repeat(32))).toBe(true);
    next.close();
  });

  // Without Bonjour nothing says when it leaves: found again at its remembered address, or a Wi-Fi where Bonjour isn't heard.
  it("is away once one found without Bonjour stops answering, though nothing was sent to it", async () => {
    vi.useFakeTimers();
    let answering = true;
    const directory = new PeerDirectory({ contacts: await contacts(), network: "home", onChange: () => {}, probe: async () => answering || "no answer" });
    directory.worked("j".repeat(32), HOME, "remembered", "John");
    await vi.advanceTimersByTimeAsync(PEER_GRACE_MS * 2);
    expect(directory.here("j".repeat(32))).toBe(true);
    answering = false;
    await vi.advanceTimersByTimeAsync(PEER_GRACE_MS * 2);
    expect(directory.state("j".repeat(32))).toBe("away");
    directory.close();
  });

  // Every LANDrop ever heard on a busy Wi-Fi would otherwise pile up in Diagnostics and be tried again forever.
  it("forgets a LANDrop it never paired with once it's gone, and stops trying it", async () => {
    vi.useFakeTimers();
    const store = await contacts();
    const probes: string[] = [];
    const directory = new PeerDirectory({ contacts: store, network: "home", onChange: () => {}, probe: async (url) => (probes.push(url), "no answer") });
    directory.sighted(STRANGER, OFFICE, "bonjour", { name: "Someone's PC", v: PROTOCOL_VERSION });
    directory.quiet(STRANGER);
    await vi.advanceTimersByTimeAsync(PEER_GRACE_MS + 1000);
    expect(directory.get(STRANGER)).toBeUndefined();
    expect(store.knownPeers().map((p) => p.id)).not.toContain(STRANGER);
    probes.length = 0;
    await vi.advanceTimersByTimeAsync(RETRY_AWAY_MS.reduce((a, b) => a + b) * 2);
    expect(probes).toEqual([]);
    directory.close();
  });

  // A Mac's history file couldn't be opened for a moment ("unable to open database file"): the save a check made from
  // its timer threw, nothing caught it, and the app reported a crash. The directory must go on from memory.
  it("keeps working when saving a device's addresses fails, and lists it all the same", async () => {
    const store = await contacts();
    const directory = new PeerDirectory({ contacts: store, network: "home", onChange: () => {}, probe: async () => "no answer" });
    vi.spyOn(store, "keepPeer").mockImplementation(() => {
      throw new Error("AirVite can't save on this computer right now. Try again in a moment.");
    });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => directory.sighted(STRANGER, OFFICE, "bonjour", { name: "Someone's PC", v: PROTOCOL_VERSION })).not.toThrow();
    expect(directory.get(STRANGER)?.routes.map((r) => r.url)).toEqual([OFFICE]);
    quiet.mockRestore();
    directory.close();
  });

  it("drops LANDrops it never paired with that an earlier start kept, and keeps the paired ones", async () => {
    const store = await contacts();
    store.keepPeer({ id: STRANGER, name: "Someone's PC", v: PROTOCOL_VERSION, routes: [{ url: OFFICE, network: "home", source: "bonjour", seenAt: 1 }] });
    store.keepPeer({ id: "j".repeat(32), name: "John", v: PROTOCOL_VERSION, routes: [{ url: HOME, network: "home", source: "bonjour", seenAt: 1 }] });
    const directory = new PeerDirectory({ contacts: store, network: "home", onChange: () => {}, probe: async () => "no answer" });
    expect(directory.get(STRANGER)).toBeUndefined();
    expect(directory.get("j".repeat(32))?.routes.map((r) => r.url)).toEqual([HOME]);
    expect(store.knownPeers().map((p) => p.id)).toEqual(["j".repeat(32)]);
    directory.close();
  });
});

describe("paired laptops through the directory", () => {
  const open: Laptop[] = [];
  afterEach(async () => {
    for (const l of open.splice(0)) await l.close();
  });

  it("doesn't move John to Away when one of his announcements goes missing", async () => {
    const bus = fakeDiscovery.bus();
    const me = await laptop(bus, "Sayyam's Mac");
    const john = await laptop(bus, "John's MacBook");
    open.push(me, john);
    pairDirectly(me, john);
    me.window.events.length = 0;
    me.discovery.seen({ id: john.id, name: john.name, url: "", v: PROTOCOL_VERSION, gone: true });
    await new Promise((r) => setTimeout(r, TEST_GRACE_MS * 3));
    const wentAway = (e: ServerEvent) => e.type === "device:updated" && e.device.id === john.id && !e.device.here;
    expect(me.window.events.some(wentAway)).toBe(false);
    const { peers } = (await (await me.window.api("GET", routes.peers)).json()) as PeersReport;
    expect(peers.find((p) => p.id === john.id)?.state).toBe("here");
  });

  it("remembers John and where he is across a restart, and finds him there without hearing him announce", async () => {
    const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac");
    const john = await laptop(fakeDiscovery.bus(), "John's MacBook");
    open.push(john);
    pairDirectly(me, john);
    me.discovery.seen({ id: john.id, name: john.name, url: john.base, v: PROTOCOL_VERSION });
    const myDir = me.dataDir;
    await new Promise((r) => setTimeout(r, 100));
    await me.close();
    // Back on a Wi-Fi where nobody announces anything.
    const again = await laptop(fakeDiscovery.bus(), "Sayyam's Mac", myDir);
    open.push(again);
    // It may already have reached him before its window opened.
    const report = async () => ((await (await again.window.api("GET", routes.peers)).json()) as PeersReport).peers.find((p) => p.id === john.id);
    expect(await report()).toMatchObject({ paired: true, routes: [{ url: john.base, source: "bonjour" }] });
    const end = Date.now() + 4000;
    while ((await report())?.state !== "here" && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
    expect((await report())?.state).toBe("here");
    const tab = await connect(again.base, "Another tab");
    expect((await tab.waitFor("session:welcome")).directory.find((d) => d.id === john.id)).toMatchObject({ here: true });
    tab.close();
  });

  it("calls John by his new name once he renames his laptop, in his chat and after a restart", async () => {
    // Without this, a paired laptop keeps the name it had when paired forever, e.g. "Mac · Chrome".
    const me = await laptop(fakeDiscovery.bus(), "Sayyam's Mac");
    const john = await laptop(fakeDiscovery.bus(), "Mac · Chrome");
    open.push(john);
    pairDirectly(me, john);
    me.discovery.seen({ id: john.id, name: "John’s MacBook Pro", url: john.base, v: PROTOCOL_VERSION });
    const renamed = (e: ServerEvent) => e.type === "device:updated" && e.device.id === john.id && e.device.name === "John’s MacBook Pro";
    const end = Date.now() + 2000;
    while (!me.window.events.some(renamed) && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
    expect(me.window.events.some(renamed)).toBe(true);
    const myDir = me.dataDir;
    await me.close();
    const again = await laptop(fakeDiscovery.bus(), "Sayyam's Mac", myDir);
    open.push(again);
    const welcome = await (await connect(again.base, "Another tab")).waitFor("session:welcome");
    expect(welcome.directory.find((d) => d.id === john.id)?.name).toBe("John’s MacBook Pro");
  });
});
