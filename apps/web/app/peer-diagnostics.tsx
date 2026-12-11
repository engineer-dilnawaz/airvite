"use client";

import { useEffect, useState } from "react";
import { routes, type BluetoothState, type PeersReport } from "@landrop/protocol";
import { Spinner, TEXT_BUTTON } from "./ui";

type Api = <T>(path: string, method: string, body?: unknown) => Promise<T>;

/** "12 s ago", "4 min ago", "3 h ago", "2 d ago": dense, for a developer's eye. */
function ago(at: number | undefined, now: number): string {
  if (!at) return "never";
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}

const BLUETOOTH: Record<BluetoothState, string> = {
  on: "on",
  off: "off",
  unsupported: "not on this computer",
  denied: "not allowed: turn LANDrop on in System Settings → Privacy & Security → Bluetooth",
  unavailable: "not running",
};

/**
 * This laptop's peer directory as it stands: each other LANDrop, whether it's here, and every address it was found
 * at, best first. A developer's view for working out why a device shows as it does, so the one place addresses
 * and how they were learned are shown. Fetched again whenever the server says what it knows has changed.
 */
export function PeerDiagnostics({ api, changed }: { api: Api; changed: number }) {
  const [report, setReport] = useState<PeersReport>();
  const [error, setError] = useState<string>();
  const [now, setNow] = useState(() => Date.now());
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
  return (
    <section className="px-5 py-5 text-[13px]">
      <div className="flex items-baseline justify-between gap-4">
        <p className="text-muted">
          Wi-Fi <span className="font-mono text-foreground">{report.network}</span> · away after {Math.round(report.graceMs / 1000)} s quiet and a failed check
        </p>
        <button onClick={() => void load()} className={TEXT_BUTTON}>
          Refresh
        </button>
      </div>
      {report.bluetooth && (
        <p className="mt-1 text-muted">
          Bluetooth <span className="text-foreground">{BLUETOOTH[report.bluetooth]}</span> · finds paired devices nearby where the Wi-Fi hides them
        </p>
      )}
      {report.peers.length === 0 && <p className="mt-6 text-muted">No other LANDrop found yet.</p>}
      {report.peers.map((p) => (
        <div key={p.id} className="mt-6">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="min-w-0 truncate text-[15px] font-semibold">{p.name || "(no name)"}</h3>
            <span className="shrink-0 font-semibold uppercase tracking-wide">{p.state}</span>
          </div>
          <p className="font-mono text-[12px] text-muted">{p.id}</p>
          <p className="mt-1 text-muted">
            {p.paired ? "Paired" : "Not paired"} · seen {ago(p.lastSeenAt, now)} · reached {ago(p.lastReachedAt, now)}
            {p.lastError && <> · last failure: {p.lastError}</>}
          </p>
          <table className="mt-2 w-full table-fixed text-left">
            <thead className="text-muted">
              <tr>
                <th className="w-[38%] py-1 font-normal">Address</th>
                <th className="py-1 font-normal">Wi-Fi</th>
                <th className="py-1 font-normal">Learned by</th>
                <th className="py-1 font-normal">Seen</th>
                <th className="py-1 font-normal">Worked</th>
              </tr>
            </thead>
            <tbody>
              {p.routes.map((r) => (
                <tr key={`${r.url} ${r.network}`} className="align-top">
                  <td className="truncate py-1 pr-2 font-mono text-[12px]">{r.url.replace(/^http:\/\//, "")}</td>
                  <td className="truncate py-1 pr-2 font-mono text-[12px]">{r.network}</td>
                  <td className="py-1 pr-2">{r.source}</td>
                  <td className="py-1 pr-2 tabular-nums">{ago(r.seenAt, now)}</td>
                  <td className="py-1 tabular-nums">{ago(r.workedAt, now)}</td>
                </tr>
              ))}
              {p.routes.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-1 text-muted">
                    No address known
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ))}
    </section>
  );
}
