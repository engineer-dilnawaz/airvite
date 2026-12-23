import { useEffect, useRef, useState } from "react";
import type { Message } from "@landrop/protocol";
import { Avatar, formatBytes } from "./ui";

export interface OnlinePerson {
  /** The private chat id: the same seed the chat list's avatar uses. */
  id: string;
  name: string;
}

/** Eases the shown number from where it was to the new value, so changes are seen rather than swapped. */
export function useCountUp(value: number) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = from.current;
    const duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 700;
    const began = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      // A frame's timestamp can be from just before `began`, so clamp at 0 too or the ease swings below the start value.
      const k = duration ? Math.min(1, Math.max(0, (now - began) / duration)) : 1;
      from.current = start + (value - start) * (1 - (1 - k) ** 3);
      setShown(from.current);
      if (k < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return shown;
}

/** Keeps a device that just went offline on screen long enough to fade out. */
function useLeaving(people: OnlinePerson[]) {
  const [list, setList] = useState<(OnlinePerson & { leaving?: boolean })[]>(people);
  const key = people.map((p) => `${p.id}:${p.name}`).join();
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- presence arrives from the socket; departures linger to animate out
    setList((prev) => {
      const next: (OnlinePerson & { leaving?: boolean })[] = [...people];
      prev.forEach((p, i) => {
        if (!people.some((q) => q.id === p.id)) next.splice(Math.min(i, next.length), 0, { ...p, leaving: true });
      });
      return next;
    });
    const timer = setTimeout(() => setList((prev) => prev.filter((p) => !p.leaving)), 260);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is what changed in `people`
  }, [key]);
  return list;
}

function Stat({ label, value, format, delay }: { label: string; value: number; format?: (n: number) => string; delay: number }) {
  const shown = useCountUp(value);
  return (
    <div className="page-in flex flex-col items-center gap-1 rounded-xl bg-panel px-3 py-4" style={{ animationDelay: `${delay}ms` }}>
      {/* Keyed by the value so each change replays the small bump. */}
      <span key={value} className="stat-bump text-[24px] font-semibold tabular-nums tracking-tight">
        {format ? format(Math.round(shown)) : Math.round(shown).toLocaleString()}
      </span>
      <span className="text-[12px] text-muted">{label}</span>
    </div>
  );
}

/** The welcome pane's live numbers: what this device has sent, and who is connected right now. */
export function WelcomeStats({ messages, selfId, online, vpn }: { messages: Message[]; selfId?: string; online: OnlinePerson[]; vpn?: boolean }) {
  const mine = selfId ? messages.filter((m) => m.senderId === selfId) : [];
  const sent = mine.filter((m) => m.text && !m.attachment).length;
  const files = mine.filter((m) => m.attachment);
  const bytes = files.reduce((sum, m) => sum + (m.attachment?.size ?? 0), 0);
  const people = useLeaving(online);

  return (
    <div className="mt-4 flex w-full max-w-md flex-col gap-6">
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Messages sent" value={sent} delay={0} />
        <Stat label="Files shared" value={files.length} delay={60} />
        <Stat label="Data sent" value={bytes} format={formatBytes} delay={120} />
      </div>

      <div className="page-in flex flex-col gap-3" style={{ animationDelay: "180ms" }}>
        <p className="flex items-center justify-center gap-2 text-[13px] text-muted">
          <span className="relative flex size-2">
            {online.length > 0 && <span className="live-ping absolute inset-0 rounded-full bg-accent" />}
            <span className={`relative size-2 rounded-full ${online.length > 0 ? "bg-accent" : "bg-muted"}`} />
          </span>
          {online.length === 0 ? "No other devices connected" : `${online.length.toLocaleString()} ${online.length === 1 ? "device" : "devices"} connected now`}
        </p>
        {people.length > 0 ? (
          <ul className="flex flex-wrap justify-center gap-2">
            {people.map((p) => (
              <li
                key={p.id}
                className={`${p.leaving ? "presence-out" : "pop-in"} flex items-center gap-2 rounded-full bg-panel py-1 pl-1 pr-3 text-[13px]`}
              >
                <Avatar name={p.name} seed={p.id} />
                <span className="max-w-[10rem] truncate">{p.name}</span>
              </li>
            ))}
          </ul>
        ) : vpn ? (
          // Said here too, not only in Devices: this is the screen someone looks at when nothing turns up.
          <p className="text-[13px] text-muted">A VPN is on, so devices may not find each other. Turn it off, or add one from Devices.</p>
        ) : (
          <p className="text-[13px] text-muted">Open AirVite on another device on this Wi-Fi and it appears here.</p>
        )}
      </div>
    </div>
  );
}
