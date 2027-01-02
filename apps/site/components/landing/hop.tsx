import type { CSSProperties, ReactNode } from "react";
import { CloseCircle, Mobile } from "iconsax-react";
import { Mark } from "./mark";
import { Shapes } from "./shapes";

/** How long the other device gets before the page says what to check. */
export const SLOW_MS = 7000;

/** Between a link and the device it leads to: this device, the steps across the Wi-Fi, and theirs. */
export function Hop({ state, title, text, children }: { state: "going" | "slow" | "bad"; title: string; text: string; children?: ReactNode }) {
  return (
    <div className="hop" data-state={state}>
      <Shapes key={title + text} />
      <div className="route" aria-hidden="true">
        <span className="orb"><Mobile size={40} color="currentColor" variant="Bold" /></span>
        {[0, 1, 2, 3, 4].map((i) => <i key={i} style={{ "--i": i } as CSSProperties} />)}
        <span className="orb">{state === "bad" ? <CloseCircle size={42} color="currentColor" variant="Bold" /> : <Mark />}</span>
      </div>
      <div className="say-it" data-shape role="status">
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
      {children && <div className="acts">{children}</div>}
    </div>
  );
}
