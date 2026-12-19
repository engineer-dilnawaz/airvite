"use client";

import { useEffect, useState, type ReactNode } from "react";
import { pairChatId, routes, type BluetoothState, type PeerDiagnostics as Peer, type PeerRouteSource, type PeerState, type PeersReport } from "@landrop/protocol";
import { ChatAvatar } from "./chat-list";
import { BackIcon, ICON_BUTTON, Spinner, TEXT_BUTTON } from "./ui";

type Api = <T>(path: string, method: string, body?: unknown) => Promise<T>;

/** "just now", "4 min ago", "3 hours ago", "2 days ago", or "never". */
function ago(at: number | undefined, now: number): string {
  if (!at) return "never";
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  if (s < 86_400) return plural(Math.round(s / 3600), "hour");
  return plural(Math.round(s / 86_400), "day");
}

const BLUETOOTH: Record<BluetoothState, string> = {
  on: "On",
  off: "Off",
  unsupported: "Not on this computer",
  denied: "Not allowed",
  unavailable: "Not running",
};

const STATE: Record<PeerState, string> = { here: "Connected", reaching: "Connecting…", away: "Away" };

/** How an address was learned, in words. */
const SOURCE: Record<PeerRouteSource, string> = {
  bonjour: "Found on the Wi-Fi",
  remembered: "Remembered",
  gossip: "Told by another device",
  qr: "From a QR code",
  manual: "Typed in",
  scan: "Wi-Fi scan",
  inbound: "It connected here",
  bluetooth: "Bluetooth",
  broadcast: "Wi-Fi broadcast",
  direct: "Direct",
};

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const face = (p: Peer) => ({
  id: p.paired ? pairChatId(p.id) : p.id,
  title: p.name || "Unnamed device",
  kind: "private" as const,
  online: p.state === "here",
  connecting: p.state === "reaching",
  offline: p.state === "away",
});

/**
 * This laptop's peer directory as it stands: a card for each other LANDrop, whether it's here and when it was last
 * reached, and behind each card every address it was found at, best first, with how it was learned. The one place
 * addresses are shown, for working out why a device shows as it does. Fetched again whenever the server says what it
 * knows has changed.
 */
export function PeerDiagnostics({ api, changed }: { api: Api; changed: number }) {
  const [report, setReport] = useState<PeersReport>();
  const [error, setError] = useState<string>();
  const [now, setNow] = useState(() => Date.now());
  const [openId, setOpenId] = useState<string>();
  const load = () =>
    api<PeersReport>(routes.peers, "GET").then(
      (r) => {
        setReport(r);
        setError(undefined);
        setNow(Date.now());
      },
      (err: Error) => setError(err.message),
    );
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load is a new function each render; fetched again on each change
  }, [changed]);

  if (error) return <p className="px-5 py-5 text-[14px] text-muted">{error}</p>;
  if (!report)
    return (
      <div className="flex justify-center py-10">
        <Spinner />
      </div>
    );
  const open = openId ? report.peers.find((p) => p.id === openId) : undefined;
  if (open) return <PeerDetail peer={open} now={now} onBack={() => setOpenId(undefined)} />;
  return (
    <section className="px-5 py-5">
      <div className="grid grid-cols-2 gap-2">
        <Tile label="Wi-Fi" value={report.network} />
        {report.bluetooth && <Tile label="Bluetooth" value={BLUETOOTH[report.bluetooth]} />}
      </div>
      <p className="mt-2 px-1 text-[12.5px] text-muted">
        A device shows as away after {Math.round(report.graceMs / 1000)} s without a word and a check that fails.
        {report.bluetooth && " Bluetooth finds paired devices nearby where the Wi-Fi hides them."}
      </p>
      <div className="mt-5 flex items-center justify-between gap-4">
        <h3 className="px-1 text-[12px] font-semibold uppercase tracking-wider text-muted">Devices this laptop knows · {report.peers.length}</h3>
        <button onClick={() => void load()} className={TEXT_BUTTON}>
          Refresh
        </button>
      </div>
      {report.peers.length === 0 ? (
        <p className="mt-4 px-1 text-[14px] text-muted">No other AirVite found yet.</p>
      ) : (
        <ul className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {report.peers.map((p) => (
            <li key={p.id}>
              <button
                onClick={() => setOpenId(p.id)}
                className="flex w-full flex-col gap-3 rounded-2xl bg-field p-4 text-left transition-all hover:bg-hover active:scale-[0.99]"
              >
                <span className="flex min-w-0 items-center gap-3">
                  <ChatAvatar chat={face(p)} size="header" />
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-medium">{p.name || "Unnamed device"}</span>
                    <span className="block truncate text-[13px] text-muted">
                      {STATE[p.state]} · {p.paired ? "Paired" : "Not paired"}
                    </span>
                  </span>
                </span>
                <span className="text-[13px] text-muted">
                  Last reached <span className="text-foreground">{ago(p.lastReachedAt, now)}</span>
                  {p.lastError && p.state !== "here" && <span className="mt-0.5 block truncate">{sentence(p.lastError)}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-2xl bg-field px-4 py-3">
      <p className="text-[12.5px] text-muted">{label}</p>
      <p className="truncate text-[15px] font-medium">{value}</p>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="shrink-0 text-[13.5px] text-muted">{label}</dt>
      <dd className="min-w-0 text-right text-[14px] break-words">{children}</dd>
    </div>
  );
}

/** One device: its state in rows, then every address it was found at, best first. */
function PeerDetail({ peer: p, now, onBack }: { peer: Peer; now: number; onBack: () => void }) {
  return (
    <section className="px-5 py-3">
      <button onClick={onBack} className={`${ICON_BUTTON} -ml-2 text-foreground`} aria-label="Back to all devices" title="All devices">
        <BackIcon />
      </button>
      <div className="mt-1 flex items-center gap-3.5">
        <ChatAvatar chat={face(p)} />
        <div className="min-w-0">
          <h3 className="truncate text-[18px] font-semibold">{p.name || "Unnamed device"}</h3>
          <p className="text-[13.5px] text-muted">
            {STATE[p.state]} · {p.paired ? "Paired" : "Not paired"}
          </p>
        </div>
      </div>
      <dl className="mt-4 rounded-2xl bg-field px-4 py-1">
        <Row label="Status">{STATE[p.state]}</Row>
        <Row label="Paired">{p.paired ? "Yes" : "No"}</Row>
        <Row label="Last heard of">{ago(p.lastSeenAt, now)}</Row>
        <Row label="Last reached">{ago(p.lastReachedAt, now)}</Row>
        <Row label="Last failure">{p.lastError ? sentence(p.lastError) : "None"}</Row>
      </dl>
      <h4 className="mt-5 px-1 text-[12px] font-semibold uppercase tracking-wider text-muted">
        Addresses · {p.routes.length}
      </h4>
      {p.routes.length === 0 ? (
        <p className="mt-2 px-1 text-[14px] text-muted">No address known.</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {p.routes.map((r, i) => (
            <li key={`${r.url} ${r.network}`} className="rounded-2xl bg-field px-4 py-3">
              <p className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate font-mono text-[14px]">{r.url.replace(/^http:\/\//, "")}</span>
                {i === 0 && <span className="shrink-0 text-[12px] text-muted">Tried first</span>}
              </p>
              <dl className="mt-1">
                <Row label="How it was learned">{SOURCE[r.source] ?? r.source}</Row>
                <Row label="On the Wi-Fi">{r.network}</Row>
                <Row label="Last heard of">{ago(r.seenAt, now)}</Row>
                <Row label="Last worked">{ago(r.workedAt, now)}</Row>
              </dl>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-5 px-1 text-[12px] text-muted">
        Device id <span className="break-all font-mono">{p.id}</span>
      </p>
    </section>
  );
}
