import { MAX_MODE_CHARS, routes as api, type AwayReason, type PeerDiagnostics, type PeerRoute, type PeerRouteSource, type PeerState } from "@landrop/protocol";
import { randomBytes } from "node:crypto";
import type { ContactsStore, StoredPeer } from "./contacts.js";
import { journal, peerRef, shortMode } from "./journal.js";
import { healthProven } from "./pair-crypto.js";

/**
 * How long another LANDrop may go unheard before a failed check makes it away. One missed announcement, a
 * goodbye from one just renamed, a moment's Wi-Fi hiccup: none of these lasts this long.
 */
export const PEER_GRACE_MS = 25_000;
/** "Reaching" shows only once trying has lasted this long, so a quick reconnect never flashes it. */
export const REACHING_SHOWN_AFTER_MS = 1_000;
/** How long a check waits for another LANDrop to answer at one address. */
const PROBE_TIMEOUT_MS = 1_500;
/** A check tries this many of a peer's best routes at once. */
const ROUTES_TRIED = 3;
/**
 * A peer that's away is tried again at its remembered addresses on this Wi-Fi, quietly, waiting longer each time:
 * it may be back with nothing to say it is (Bonjour blocked, nothing waiting to send). One request each time, at most.
 */
export const RETRY_AWAY_MS = [15_000, 30_000, 60_000, 120_000, 300_000];

/** A peer in the directory: what's kept across restarts, and whether it can be reached now. */
export interface Peer extends StoredPeer {
  state: PeerState;
  /** When `state` last changed. */
  since: number;
  /** While reaching: what it was before, which shows until reaching has lasted REACHING_SHOWN_AFTER_MS. */
  was?: "here" | "away";
}

// ---------- The rules, apart from any clock or network, so they can be tested as they are ----------

/**
 * Best first: those found on `network` (the Wi-Fi this laptop is on now) before any other, then the last to work,
 * then the last heard of. Back home, home's address goes first, not the office's that worked an hour ago. A route
 * that went quiet is never removed, only ranked lower.
 */
export function ordered(routes: PeerRoute[], network?: string): PeerRoute[] {
  const here = (r: PeerRoute) => Number(r.network === network);
  return [...routes].sort((a, b) => here(b) - here(a) || (b.workedAt ?? 0) - (a.workedAt ?? 0) || b.seenAt - a.seenAt);
}

/** The route a failed check must fail at before the peer can be away: the best one on this Wi-Fi, as ordered. */
export function lastKnownGood(peer: Peer, network?: string): PeerRoute | undefined {
  return ordered(peer.routes, network)[0];
}

const moved = (peer: Peer, state: PeerState, now: number): Peer =>
  peer.state === state ? peer : { ...peer, state, since: now, was: undefined };

/** Something says it's there (an announcement, a request from it): here at once. */
export function heard(peer: Peer, now: number): Peer {
  return { ...moved(peer, "here", now), lastSeenAt: now };
}

/** A request to it at `url` worked: here at once, and that route (the one on `network`, when given) goes to the top. */
export function reached(peer: Peer, url: string, now: number, network?: string): Peer {
  const routes = peer.routes.map((r) => (r.url === url && (network === undefined || r.network === network) ? { ...r, workedAt: now } : r));
  return { ...heard(peer, now), routes, lastReachedAt: now, lastError: undefined };
}

/** Whether it has gone unheard for the whole grace period. */
export const silent = (peer: Peer, now: number, graceMs = PEER_GRACE_MS) => now - (peer.lastSeenAt ?? 0) >= graceMs;

/** A check is starting. Only one that's away, or here but silent, is "reaching": a peer heard lately stays here. */
export function trying(peer: Peer, now: number, graceMs = PEER_GRACE_MS): Peer {
  if (peer.state === "reaching" || (peer.state === "here" && !silent(peer, now, graceMs))) return peer;
  return { ...peer, state: "reaching", since: now, was: peer.state };
}

/**
 * A check failed at `url`. Away only when both hold: it has been silent for the grace period, and the check failed
 * at its last known-good route. Anything less leaves it as it was.
 */
export function checkFailed(peer: Peer, url: string, reason: string, now: number, { graceMs = PEER_GRACE_MS, network }: { graceMs?: number; network?: string } = {}): Peer {
  const failed = { ...peer, lastError: reason };
  if (silent(peer, now, graceMs) && lastKnownGood(peer, network)?.url === url) return moved(failed, "away", now);
  if (peer.state === "reaching") return moved(failed, peer.was ?? "away", now);
  return failed;
}

/** Heard over Bluetooth this recently, a device that's away is nearby. */
export const NEARBY_MS = 5 * 60_000;

/** Why one that's away is, from its routes: see AwayReason. */
export function awayReason(peer: Peer, network: string | undefined, now: number): AwayReason {
  if (peer.routes.some((r) => r.source === "bluetooth" && now - r.seenAt < NEARBY_MS)) return "nearby";
  const lastWorked = peer.routes.filter((r) => r.workedAt !== undefined).sort((a, b) => b.workedAt! - a.workedAt!)[0];
  return lastWorked?.network === network ? "quiet" : "elsewhere";
}

/**
 * What the window is shown: "reaching" only once it has lasted a moment, what it was until then. One that was here stays
 * here while it's checked, as on the phones (shownHere): a routine check never blinks it to "connecting…".
 */
export function shown(peer: Peer, now: number): PeerState {
  if (peer.state === "reaching" && peer.was === "here") return "here";
  return peer.state === "reaching" && now - peer.since < REACHING_SHOWN_AFTER_MS ? (peer.was ?? "away") : peer.state;
}

/**
 * Whether an address the Wi-Fi gave for a paired device (a broadcast's answer) is worth checking: when it isn't here, or
 * when it is but at another address. A device shown here only because it keeps calling this laptop (heardFrom) is kept
 * at the port it was last reached on; once it comes back on another port (after a restart) that one refuses, and the
 * answer with its real port was thrown away for being "here" already, so nothing ever reached it again. As on the
 * phones (Peers.kt worthTrying).
 */
export const worthTrying = (paired: boolean, hereAt: string | undefined, url: string) => paired && hereAt !== url;

// ---------- The directory ----------

export interface PeerDirectoryOptions {
  contacts: ContactsStore;
  /** The Wi-Fi this laptop is on, which each route found now is tagged with. */
  network: string;
  /** Whether `id` answers at `url` as itself: true, or why not. */
  probe?: (url: string, id: string) => Promise<true | string>;
  /** This is a test build (AirVite Test, the dev app): only other test builds are peers, and a real one only real ones. */
  test?: boolean;
  /** Something about `id` changed: whether it's here, its routes, its face. */
  onChange: (id: string) => void;
  graceMs?: number;
  now?: () => number;
}

/** probeHealth's answer for an AirVite of the other kind: a test build (AirVite Test, the dev app) to a real one, or back. */
/** How often a device heard from but not yet checked this run is tried again. */
const RECHECK_MS = 30_000;
export const OTHER_BUILD = "a test build and a real one don't connect";

/** Each paired device's mode as it last said, so the journal notes only a change. */
const modes = new Map<string, string>();
function heardMode(id: string, name: string, mode: string) {
  const line = shortMode(mode.replace(/[\r\n]+/g, " ").slice(0, MAX_MODE_CHARS));
  if (modes.get(id) === line) return;
  modes.set(id, line);
  journal(`${peerRef(name, id)} · their mode: ${line}`);
}
/** A paired device's mode as it last said, in the short form ("Wi-Fi "Home", no VPN"), for the journal's "here" lines. */
export const peerMode = (id: string) => modes.get(id);

/**
 * Asks a LANDrop's health route whether it's there and is who it should be. A paired device is asked to prove it,
 * by signing a fresh challenge with the key it paired with: an answer that only claims its id is someone else's,
 * once it has proved itself before. (One that never has is on an older LANDrop, and is taken at its word.)
 */
export async function probeHealth(url: string, id: string, contacts?: ContactsStore, test = false): Promise<true | string> {
  try {
    const challenge = randomBytes(16).toString("base64url");
    const res = await fetch(`${url}${api.health}?challenge=${challenge}`, { redirect: "error", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    if (!res.ok) return `answered ${res.status}`;
    const health = (await res.json()) as { id?: string; proof?: string; streams?: boolean; groups?: boolean; test?: boolean; mode?: unknown };
    // Someone else at its old address (a phone running both AirVite and AirVite Test, say): only a wrong address, not
    // a reason to think it's the other kind of build.
    if (health.id !== id) return "another AirVite answers there";
    // Test builds and real ones never treat each other as peers.
    if ((health.test === true) !== test) return OTHER_BUILD;
    const device = contacts?.byId(id);
    if (!device) return true;
    if (health.proof === undefined) {
      if (device.proves) return "didn't prove who it is";
    } else {
      if (!healthProven(device.publicKey, id, challenge, health.proof)) return "didn't prove who it is";
      if (!device.proves) contacts!.markProves(id);
    }
    // How it's connected (Wi-Fi, VPN, hotspot…), as it says now: noted in the journal when it changes.
    if (typeof health.mode === "string") heardMode(id, device.name, health.mode);
    // Whether it plays streams, as it says now, once it's shown it's itself.
    contacts!.setPlaysStreams(id, health.streams === true);
    // One updated to an AirVite that can be put in groups stops being greyed out; one that doesn't say so stays as it was.
    if (health.groups === true) contacts!.setCanDoGroups(id, true);
    return true;
  } catch (err) {
    return err instanceof Error && err.name === "TimeoutError" ? "no answer" : "couldn't connect";
  }
}

/**
 * Every other LANDrop this laptop knows, by identity, with the addresses it was found at and whether it can be
 * reached now. Ways of finding peers (Bonjour now, others later) only add routes here; the window reads only this.
 * What it knows is kept in the contacts store, so it outlasts a restart; whether each is here starts afresh.
 */
export class PeerDirectory {
  private readonly peers = new Map<string, Peer>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly checking = new Set<string>();
  /** Quiet tries made since each away peer was last reached, for how long to wait before the next. */
  private readonly retries = new Map<string, number>();
  /** Those Bonjour lists now: it says when one goes, so nothing else needs to check them. */
  private readonly listed = new Set<string>();
  private closed = false;
  private readonly graceMs: number;
  private readonly now: () => number;
  private readonly probe: (url: string, id: string) => Promise<true | string>;
  /** Those that answered as a build of the other kind (test or real): never here, whatever finds them. */
  private readonly otherBuild = new Set<string>();
  /** Those checked at an address this run (what they can do, as they say now), or when one was last tried. */
  private readonly checked = new Map<string, number | true>();

  constructor(private readonly options: PeerDirectoryOptions) {
    this.graceMs = options.graceMs ?? PEER_GRACE_MS;
    this.now = options.now ?? Date.now;
    const probe = options.probe ?? ((url, id) => probeHealth(url, id, options.contacts, options.test));
    this.probe = async (url, id) => {
      const answer = await probe(url, id);
      if (answer === OTHER_BUILD) this.otherBuild.add(id);
      return answer;
    };
    const now = this.now();
    for (const p of options.contacts.knownPeers()) {
      // One never paired is no use remembered: Bonjour finds it again if it's still around.
      if (!options.contacts.byId(p.id)) options.contacts.forgetPeer(p.id);
      else this.peers.set(p.id, { ...p, state: "away", since: now });
    }
  }

  get(id: string): Peer | undefined {
    return this.peers.get(id);
  }

  /** Here, reaching or away, as the window shows it. */
  state(id: string): PeerState {
    if (this.otherBuild.has(id)) return "away";
    const peer = this.peers.get(id);
    return peer ? shown(peer, this.now()) : "away";
  }

  /** Why it's away, when the window shows it away. */
  awayWhy(id: string): AwayReason | undefined {
    const peer = this.peers.get(id);
    if (!peer) return "elsewhere";
    return this.state(id) === "away" ? awayReason(peer, this.options.network, this.now()) : undefined;
  }

  /** Whether the window shows it here. */
  here(id: string): boolean {
    return this.state(id) === "here";
  }

  /** Where to reach it now: its best route. */
  url(id: string): string | undefined {
    if (this.otherBuild.has(id)) return undefined;
    const peer = this.peers.get(id);
    return peer && lastKnownGood(peer, this.options.network)?.url;
  }

  /** Those the window shows here, each with where to reach it. */
  hereNow(): (Peer & { url: string })[] {
    return [...this.peers.values()].filter((p) => this.here(p.id) && this.url(p.id)).map((p) => ({ ...p, url: this.url(p.id)! }));
  }

  /** A way of finding peers says it's at `url` now, and how it describes itself. */
  sighted(id: string, url: string, source: PeerRouteSource, info: { name: string; v: number; avatarAt?: number; face?: string }): void {
    if (this.otherBuild.has(id)) return;
    const now = this.now();
    if (source === "bonjour") this.listed.add(id);
    const peer = this.routed(id, url, source, info.name, now);
    this.set(heard({ ...peer, name: info.name, v: info.v, avatarAt: info.avatarAt, face: info.face ?? peer.face }, now));
    // Being heard of at an address isn't the same as reaching it there: find out, so the route can rank by that.
    void this.verify(id, url);
  }

  /** A way of finding peers lost track of it (a Bonjour goodbye). Changes nothing until the grace period has passed. */
  quiet(id: string): void {
    this.listed.delete(id);
    if (this.peers.has(id)) this.checkAt(id, this.now() + this.graceMs);
  }

  /**
   * Its held-open link closed: its app ended, or the Wi-Fi between went. Checked now, as if it had been quiet the whole
   * grace period: away if it doesn't answer, here as before if it does (the link was only replaced or blipped).
   */
  async linkLost(id: string): Promise<void> {
    const peer = this.peers.get(id);
    if (!peer || peer.state !== "here") return;
    this.set({ ...peer, lastSeenAt: Math.min(peer.lastSeenAt ?? 0, this.now() - this.graceMs) });
    await this.check(id);
  }

  /** It sent a request from `address`: it's here, and may be reached there on the port it was last reached at. */
  heardFrom(id: string, address: string): void {
    if (this.otherBuild.has(id)) return;
    const best = this.url(id);
    if (!best) return;
    const url = new URL(best);
    if (url.hostname === address) {
      const peer = this.peers.get(id)!;
      this.set(heard(peer, this.now()));
      // Heard from, but not checked this run: what it can do (play streams, say) is asked, not taken from before.
      const tried = this.checked.get(id);
      if (tried !== true && (tried === undefined || this.now() - tried >= RECHECK_MS)) {
        this.checked.set(id, this.now());
        void this.verify(id, best);
      }
      return;
    }
    url.hostname = address;
    const peer = this.routed(id, url.origin, "inbound", undefined, this.now());
    this.set(heard(peer, this.now()));
    void this.verify(id, url.origin);
  }

  /**
   * Someone says it's reached at `url` (another paired device, or a scan that read its id). Unverified: kept as a
   * route only once it proves itself there, so a wrong or stale address, or an impostor, leaves nothing behind.
   */
  async offered(id: string, url: string, source: PeerRouteSource): Promise<void> {
    // Only paired devices: never one this laptop hasn't chosen, perhaps never reached before (paired elsewhere).
    const device = this.options.contacts.byId(id);
    if (!device || device.unpaired) return;
    if ((await this.probe(url, id)) === true && !this.closed) this.worked(id, url, source, this.peers.get(id)?.name || device.name);
  }

  /** A request to it at `url` worked (a delivery, a pairing, a scan found it there). */
  worked(id: string, url: string, source: PeerRouteSource, name?: string): void {
    const now = this.now();
    this.set(reached(this.routed(id, url, source, name, now), url, now, this.options.network));
  }

  /** A request to it failed. Not a reason to call it away: that takes a check, once the grace period has passed. */
  failed(id: string, reason: string): void {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.set({ ...peer, lastError: reason });
    if (peer.state !== "away") this.checkAt(id, Math.max(this.now(), (peer.lastSeenAt ?? 0) + this.graceMs));
  }

  /** Tries each one that's not here at its remembered routes, without waiting for anyone to announce it. */
  reconnect(): void {
    for (const peer of this.peers.values()) if (peer.state === "away" && peer.routes.length) void this.check(peer.id);
  }

  /**
   * Restore connection: what this laptop believed about who's here is dropped, and every paired device is checked again
   * now at its routes (the health challenge is the handshake), with retries starting over from the shortest wait.
   * Resolves once every check has ended.
   */
  async restore(): Promise<void> {
    this.retries.clear();
    const now = this.now();
    const checks: Promise<void>[] = [];
    for (const peer of [...this.peers.values()]) {
      const device = this.options.contacts.byId(peer.id);
      if (!device || device.unpaired || !peer.routes.length) continue;
      clearTimeout(this.timers.get(peer.id));
      this.timers.delete(peer.id);
      // Silent, as if unheard for the whole grace period: a check decides afresh instead of trusting the last word.
      if (peer.state !== "away") this.set({ ...peer, state: "reaching", since: now, was: "away", lastSeenAt: Math.min(peer.lastSeenAt ?? 0, now - this.graceMs) });
      checks.push(this.check(peer.id));
    }
    await Promise.all(checks);
  }

  /** What the Settings diagnostics show. */
  report(paired: (id: string) => boolean): PeerDiagnostics[] {
    const now = this.now();
    return [...this.peers.values()]
      .map((p) => ({
        id: p.id,
        name: p.name,
        paired: paired(p.id),
        state: shown(p, now),
        routes: ordered(p.routes, this.options.network),
        ...(p.lastSeenAt && { lastSeenAt: p.lastSeenAt }),
        ...(p.lastReachedAt && { lastReachedAt: p.lastReachedAt }),
        ...(p.lastError && { lastError: p.lastError }),
      }))
      .sort((a, b) => Number(b.paired) - Number(a.paired) || a.name.localeCompare(b.name));
  }

  close(): void {
    this.closed = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  /**
   * Checks it at its best routes: here if any answers; away if it has been silent and its last known-good route doesn't.
   * A quiet check (a retry of one that's away) never shows "reaching": nobody asked for it.
   */
  async check(id: string, quiet = false): Promise<void> {
    const start = this.peers.get(id);
    if (!start || this.closed || this.checking.has(id)) return;
    // A retry planned for one that has since come back.
    if (quiet && start.state !== "away") return;
    const now = this.now();
    // Heard of since this check was planned: not due yet.
    if (start.state === "here" && !silent(start, now, this.graceMs)) return this.checkAt(id, (start.lastSeenAt ?? 0) + this.graceMs);
    const network = this.options.network;
    const routes = ordered(start.routes, network).slice(0, ROUTES_TRIED);
    if (!routes.length) return;
    this.checking.add(id);
    try {
      const peer = quiet ? start : trying(start, now, this.graceMs);
      if (peer !== start) {
        this.set(peer);
        // The window is told once "reaching" has lasted long enough to show.
        const shownAt = setTimeout(() => !this.closed && this.peers.get(id)?.state === "reaching" && this.options.onChange(id), REACHING_SHOWN_AFTER_MS);
        shownAt.unref();
      }
      const answers = await Promise.all(routes.map((r) => this.probe(r.url, id)));
      if (this.closed) return;
      const worked = routes.find((_, i) => answers[i] === true);
      const latest = this.peers.get(id);
      // Forgotten while it was being checked (a LANDrop never paired with that has gone).
      if (!latest) return;
      // One that answered at an address found on another Wi-Fi is reachable there on this one too.
      if (worked) this.set(reached(this.routed(id, worked.url, worked.source, undefined, this.now()), worked.url, this.now(), network));
      else this.set(checkFailed(latest, routes[0]!.url, answers[0] as string, this.now(), { graceMs: this.graceMs, network }));
    } finally {
      this.checking.delete(id);
    }
    if (this.peers.get(id)?.state === "away") this.retryLater(id);
  }

  /** Plans the next quiet try of one that's away, if it has an address on this Wi-Fi to try. */
  private retryLater(id: string): void {
    const peer = this.peers.get(id);
    if (!peer?.routes.some((r) => r.network === this.options.network)) return;
    const tries = this.retries.get(id) ?? 0;
    this.retries.set(id, tries + 1);
    this.checkAt(id, this.now() + RETRY_AWAY_MS[Math.min(tries, RETRY_AWAY_MS.length - 1)]!, true);
  }

  /** Whether `id` answers at `url`, a route just heard of; the outcome ranks the route. */
  private async verify(id: string, url: string): Promise<void> {
    const answer = await this.probe(url, id);
    const peer = this.peers.get(id);
    if (this.closed || !peer) return;
    if (answer === true) {
      this.checked.set(id, true);
      this.set(reached(peer, url, this.now(), this.options.network));
    }
    else this.failed(id, answer);
  }

  /** The peer, known now at `url` (found by `source` if that's new); a peer not known yet is added. */
  private routed(id: string, url: string, source: PeerRouteSource, name: string | undefined, now: number): Peer {
    const peer = this.peers.get(id) ?? { id, name: name ?? "", v: 0, routes: [], state: "away" as const, since: now };
    const network = this.options.network;
    const known = peer.routes.some((r) => r.url === url && r.network === network);
    const routes = known
      ? peer.routes.map((r) => (r.url === url && r.network === network ? { ...r, seenAt: now } : r))
      : [...peer.routes, { url, network, source, seenAt: now }];
    return { ...peer, routes };
  }

  private set(peer: Peer): void {
    if (this.closed) return;
    this.peers.set(peer.id, peer);
    const { state: _state, since: _since, was: _was, ...kept } = peer;
    // Kept on disk for the next start; saved again with its next change. A save that fails (the history file can't be
    // opened for a moment) must not take the app down with it: this runs from timers, where nothing else would catch it.
    try {
      this.options.contacts.keepPeer(kept);
    } catch (err) {
      console.error(`Couldn't keep ${peer.id}'s addresses for now:`, err);
    }
    // Away is decided: nothing left to check until something new about it plans another (or a quiet retry).
    if (peer.state === "away") {
      clearTimeout(this.timers.get(peer.id));
      this.timers.delete(peer.id);
    }
    // Back: the next time it's away, retries start again from the shortest wait.
    if (peer.state === "here") this.retries.delete(peer.id);
    this.options.onChange(peer.id);
    // A LANDrop never paired with is forgotten once it's gone, rather than kept and tried again forever.
    if (peer.state === "away" && !this.options.contacts.byId(peer.id)) {
      this.peers.delete(peer.id);
      this.retries.delete(peer.id);
      this.options.contacts.forgetPeer(peer.id);
      return;
    }
    // Here without Bonjour to say when it goes (found again by its remembered address, a Wi-Fi where Bonjour isn't
    // heard): checked again once each grace period, or it would stay here forever.
    if (peer.state === "here" && !this.listed.has(peer.id) && !this.timers.has(peer.id)) this.checkAt(peer.id, (peer.lastSeenAt ?? this.now()) + this.graceMs);
  }

  private checkAt(id: string, at: number, quiet = false): void {
    if (this.closed) return;
    clearTimeout(this.timers.get(id));
    const timer = setTimeout(() => {
      this.timers.delete(id);
      void this.check(id, quiet);
    }, Math.max(0, at - this.now()));
    timer.unref();
    this.timers.set(id, timer);
  }
}
