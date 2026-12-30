// The phone app's opening (android/.../drawable/intro_green.xml, played by ui/Intro.kt), drawn for the browser while
// a guest waits: the A draws up and the V down, crossed as on the icon, the A's Wi-Fi arc pops in, then "ir" rises in
// after the A as the V glides out of it, and "ite" after the V: AirVite. Same paths, timings and curves as the phone's;
// the motion lives in globals.css (.splash-mark). Then, while still waiting, a soft light runs along the A and the V
// every few seconds. People who ask for less motion see the finished name, still.
import { useId, type CSSProperties } from "react";

const A = "M5,47 L23,5 L41,47";
const V = "M5,5 L23,47 L41,5";

/** One letter of "irite": where it grows from, when it rises (ms into the opening), and its strokes and dot. */
const LETTERS: { px: number; py: number; at: number; strokes: string[]; dot?: string }[] = [
  { px: 51, py: 37, at: 980, strokes: ["M51,29 L51,47"], dot: "M47.4,19 a3.6,3.6 0 1,0 7.2,0 a3.6,3.6 0 1,0 -7.2,0" },
  { px: 64, py: 38, at: 1090, strokes: ["M59,29 L59,47", "M59,37 Q60,29 69,29.5"] },
  { px: 115, py: 37, at: 1420, strokes: ["M115,29 L115,47"], dot: "M111.4,19 a3.6,3.6 0 1,0 7.2,0 a3.6,3.6 0 1,0 -7.2,0" },
  { px: 124, py: 35, at: 1520, strokes: ["M123,19 L123,42 Q123,47 128.5,47", "M119,29 L128,29"] },
  { px: 142.5, py: 38, at: 1620, strokes: ["M134,38 L151,38 Q151,29 142.5,29 Q134,29 134,38 Q134,47 143,47 Q148.5,47 150.5,44"] },
];

/** AirVite's name drawing itself in, as the phone app opens; `width` in CSS pixels. */
export function SplashMark({ width = 210 }: { width?: number }) {
  const gradient = `splash-${useId().replace(/:/g, "")}`;
  const stroke = `url(#${gradient})`;
  return (
    <svg width={width} height={(width * 52) / 155} viewBox="0 0 155 52" aria-hidden className="splash-mark" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <defs>
        {/* In each mark's own space, as on the phone, so the A and the V carry the same light-to-deep sweep. */}
        <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="46" y2="52">
          <stop offset="0" className="sm-s0" />
          <stop offset="0.5" className="sm-s1" />
          <stop offset="1" className="sm-s2" />
        </linearGradient>
      </defs>
      <g className="sm-slide">
        <path className="sm-draw" d={A} stroke={stroke} strokeWidth={9} />
        <path className="sm-glint" d={A} strokeWidth={3.5} />
        <g className="sm-bar">
          <path d="M14,36 Q23,28 32,36" stroke={stroke} strokeWidth={6} />
        </g>
        {LETTERS.map((l) => (
          <g key={l.px} className="sm-rise" style={{ "--px": `${l.px}px`, "--py": `${l.py}px`, animationDelay: `${l.at}ms` } as CSSProperties}>
            {l.strokes.map((d) => (
              <path key={d} d={d} className="sm-ink" strokeWidth={6.5} />
            ))}
            {l.dot && <path d={l.dot} className="sm-dot" />}
          </g>
        ))}
        <g className="sm-v">
          <path className="sm-draw sm-later" d={V} stroke={stroke} strokeWidth={9} />
          <path className="sm-glint sm-later" d={V} strokeWidth={3.5} />
        </g>
      </g>
    </svg>
  );
}
