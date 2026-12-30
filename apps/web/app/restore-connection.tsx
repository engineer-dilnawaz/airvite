"use client";

import { useState, type ReactNode } from "react";
import { routes, type ConnectionBlocker, type ConnectionCheckResponse, type RestoreConnectionResponse } from "@landrop/protocol";
import { Sheet } from "./ui";

/** What the Toast says once Restore connection has run, for one device or for everyone. */
export function restoreResultText(result: RestoreConnectionResponse, device?: { name: string }): string {
  if (device) return result.back.includes(device.name) ? `Back in touch with ${device.name}` : `Still can't reach ${device.name} — is it on this Wi-Fi?`;
  if (result.still.length) return `Still can't reach ${result.still.map((s) => s.name).join(", ")} — is it on this Wi-Fi?`;
  return result.back.length ? `Back in touch with ${result.back.join(", ")}` : "Connection restored";
}

/**
 * Restore connection on this computer's own window (lan-server app.ts restoreConnection): first asks what may stop it
 * working (a VPN, no Wi-Fi, another network) and lists that to fix in a sheet, with "Restore anyway"; with nothing
 * in the way it runs straight off. Progress and the result go to the one Toast through `notify`.
 */
export function useRestoreConnection(
  api: <T>(path: string, method: string, body?: unknown) => Promise<T>,
  notify: (text: string, done?: boolean) => void,
): { start: (device?: { id: string; name: string }) => void; sheet: ReactNode } {
  const [asking, setAsking] = useState<{ device?: { id: string; name: string }; blockers: ConnectionBlocker[] }>();
  const [busy, setBusy] = useState(false);

  const run = (device?: { id: string; name: string }) => {
    setAsking(undefined);
    if (busy) return;
    setBusy(true);
    notify(device ? `Reconnecting to ${device.name}…` : "Restoring connection…");
    void api<RestoreConnectionResponse>(routes.restoreConnection, "POST", device ? { deviceId: device.id } : {})
      .then((result) => notify(restoreResultText(result, device), true), (err: Error) => notify(err.message))
      .finally(() => setBusy(false));
  };

  const start = (device?: { id: string; name: string }) => {
    if (busy) return;
    void api<ConnectionCheckResponse>(device ? `${routes.connectionCheck}?deviceId=${encodeURIComponent(device.id)}` : routes.connectionCheck, "GET")
      // A check that fails says nothing about the network: restore anyway.
      .then((check) => (check.blockers.length ? setAsking({ device, blockers: check.blockers }) : run(device)), () => run(device));
  };

  const sheet = asking && (
    <Sheet label="Before restoring the connection" onClose={() => setAsking(undefined)}>
      <div className="px-6 pb-2 pt-3">
        <h2 className="text-[18px] font-semibold">Fix this first</h2>
        <p className="mt-1 text-[14px] text-muted">
          {asking.device ? `This may be why ${asking.device.name} can't be reached.` : "This may be why your devices can't be reached."}
        </p>
      </div>
      <ul className="px-3">
        {asking.blockers.map((b) => (
          <li key={b.kind} className="mt-2 rounded-2xl bg-field px-4 py-3">
            <p className="text-[14.5px]">{b.text}</p>
            {b.openSettings && (
              <button
                onClick={() => window.open(b.openSettings)}
                className="mt-2 rounded-lg bg-accent-fill px-3 py-1.5 text-[13.5px] font-medium text-white transition-[filter] hover:brightness-110 active:scale-95"
              >
                Open settings
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="flex justify-end gap-2 px-6 pt-4">
        <button onClick={() => setAsking(undefined)} className="rounded-lg px-3 py-2 text-[14.5px] font-medium text-accent hover:bg-hover">
          Cancel
        </button>
        <button onClick={() => run(asking.device)} className="rounded-lg bg-accent-fill px-3 py-2 text-[14.5px] font-medium text-white hover:brightness-110">
          Restore anyway
        </button>
      </div>
    </Sheet>
  );

  return { start, sheet };
}
