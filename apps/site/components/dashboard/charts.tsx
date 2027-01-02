"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";

export const num = (n: number | undefined) => Number(n ?? 0).toLocaleString();
export const shortDay = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** A tile's trend: the line, ending in a dot on the last day. */
export function Spark({ values }: { values: number[] }) {
  const max = Math.max(...values, 1);
  const at = values.map((v, i) => [values.length > 1 ? (i / (values.length - 1)) * 100 : 0, 30 - (v / max) * 26] as const);
  const [x, y] = at.at(-1) ?? [0, 30];
  return (
    <svg viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={at.map((p) => p.join(",")).join(" ")} fill="none" stroke="#1baf7a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <path d={`M${x} ${y}h.01`} stroke="#1baf7a" strokeWidth="8" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** One bar a day. Pointing at a day, or moving through them with the arrow keys, says its number. */
export function Days({ days, label, unit }: { days: { day: string; value: number }[]; label: string; unit: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  const H = 270, L = 46, T = 10, B = 30, room = H - T - B;
  const max = Math.max(...days.map((d) => d.value), 1);
  // Steps of 1, 2 or 5 tens, hundreds…, so the axis reads in round numbers.
  const ten = 10 ** Math.floor(Math.log10(max / 4 || 1));
  const step = Math.max(1, [1, 2, 5, 10].map((n) => n * ten).find((n) => n * 4 >= max)!);
  const top = step * 4;
  const slot = (width - L) / Math.max(1, days.length), bar = Math.min(24, slot * 0.68);
  const every = Math.ceil(days.length / Math.max(2, Math.floor((width - L) / 92)));
  const here = at === null ? undefined : days[at];

  const point = (e: PointerEvent) => {
    const i = Math.floor((e.clientX - box.current!.getBoundingClientRect().left - L) / slot);
    setAt(i >= 0 && i < days.length ? i : null);
  };
  const keys = (e: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!by) return;
    e.preventDefault();
    setAt(Math.min(days.length - 1, Math.max(0, (at ?? (by > 0 ? -1 : days.length)) + by)));
  };

  return (
    <div className="days" ref={box} data-at={at ?? undefined} tabIndex={0} role="group" aria-label={`${label} per day, highest ${num(max)}. Use the arrow keys to read each day.`}
      onPointerMove={point} onPointerDown={point} onPointerLeave={() => setAt(null)} onKeyDown={keys} onBlur={() => setAt(null)}>
      <svg height={H} viewBox={`0 0 ${Math.max(1, width)} ${H}`} aria-hidden="true">
        {width > 0 && <>
          {[0, 1, 2, 3, 4].map((i) => {
            const y = T + room - (room * i) / 4;
            return <g key={i}><line x1={L} x2={width} y1={y} y2={y} /><text x={L - 12} y={y + 4} textAnchor="end">{num(step * i)}</text></g>;
          })}
          {days.map((d, i) => {
            const x = L + i * slot + (slot - bar) / 2, h = (d.value / top) * room, r = Math.min(4, h, bar / 2), y = T + room - h;
            return (
              <g key={d.day}>
                {h > 0 && <path className={i === at ? "on" : undefined} d={`M${x} ${T + room}V${y + r}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}V${T + room}Z`} />}
                {(days.length - 1 - i) % every === 0 && <text x={Math.min(x + bar / 2, width - 22)} y={H - 6} textAnchor="middle">{shortDay(d.day)}</text>}
              </g>
            );
          })}
        </>}
      </svg>
      {here && <div className="tip sq" role="status" style={at! < days.length / 2 ? { left: L + (at! + 1) * slot + 6 } : { right: width - L - at! * slot + 6 }}><b>{num(here.value)}</b> {unit}<small>{shortDay(here.day)}</small></div>}
    </div>
  );
}

/** Names with their counts, each as long as its share of the largest. */
export function Ranks({ rows }: { rows: [name: string, count: number, badge?: string][] }) {
  const max = Math.max(...rows.map(([, n]) => n), 1);
  if (!rows.length) return <p className="note">Nothing yet. It fills in as people use AirVite.</p>;
  return (
    <ul className="ranks">
      {rows.map(([name, n, badge]) => <li key={name}><span>{name}{badge && <em className="badge sq not-italic">{badge}</em>}</span><b>{num(n)}</b><i style={{ "--w": `${(n / max) * 100}%` } as CSSProperties} /></li>)}
    </ul>
  );
}
