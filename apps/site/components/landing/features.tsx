"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Category, ClipboardText, Link21, People, Scan, Wifi, type Icon } from "iconsax-react";
import { goTo } from "./glide";
import { Rain } from "./rain";

const FEATURES: { id: string; name: string; text: string; shot?: string; alt?: string; Icon: Icon }[] = [
  { id: "clipboard", name: "Copy here, paste there", text: "Shared text lands everywhere.", shot: "clip", alt: "The shared clipboard, with text from four devices", Icon: ClipboardText },
  { id: "links", name: "Send a link", text: "Public or private, ends by itself.", shot: "links", alt: "Three live share links with their views and time left", Icon: Link21 },
  { id: "groups", name: "Plan it in a group", text: "Phones and laptops in one chat.", shot: "group", alt: "A group chat called Lake trip with a photo of the lake", Icon: People },
  { id: "lounge", name: "Tell the whole Wi‑Fi", text: "The Lounge reaches everyone.", shot: "lounge", alt: "The Wi‑Fi Lounge, where everyone on the network can talk", Icon: Wifi },
  { id: "guests", name: "Let guests scan in", text: "They chat in the browser, no app.", shot: "qr", alt: "The invite screen with its QR code", Icon: Scan },
  { id: "more", name: "And a whole lot more", text: "Players, viewers, backup, calls.", Icon: Category },
];

/**
 * The features. The section holds still while you scroll and each one takes its turn, top to bottom; a click goes straight
 * to one. Where the window is too short to hold it still (see landing.css) only the clicks remain.
 */
export function Features() {
  const [[on, was], turn] = useState([0, 0]);
  const setOn = (i: number) => turn((now) => (now[0] === i ? now : [i, now[0]]));
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const steps = useRef<(HTMLElement | null)[]>([]);

  useEffect(() => {
    const read = () => {
      if (!steps.current[0]?.getClientRects().length) return;
      const at = steps.current.findLastIndex((s) => s!.getBoundingClientRect().top <= innerHeight * 0.3);
      setOn(Math.max(0, at));
    };
    read();
    addEventListener("scroll", read, { passive: true });
    return () => removeEventListener("scroll", read);
  }, []);

  // The section is pinned, so going to a feature's place in the scroll moves nothing but the feature.
  const pick = (i: number) => {
    setOn(i);
    const step = steps.current[i];
    if (step?.getClientRects().length) goTo(Math.round(step.getBoundingClientRect().top + scrollY));
  };
  const keys = (e: KeyboardEvent) => {
    const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const next = (on + by + FEATURES.length) % FEATURES.length;
    pick(next);
    tabs.current[next]?.focus({ preventScroll: true });
  };
  /** A drop of light spreads from where it was pressed. */
  const press = (e: PointerEvent<HTMLButtonElement>) => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const box = e.currentTarget.getBoundingClientRect();
    const drop = document.createElement("i");
    drop.className = "drop";
    drop.style.left = `${e.clientX - box.left}px`;
    drop.style.top = `${e.clientY - box.top}px`;
    e.currentTarget.append(drop);
    drop.animate({ transform: ["translate(-50%,-50%) scale(0)", "translate(-50%,-50%) scale(1)"], opacity: [0.5, 0] }, { duration: 650, easing: "cubic-bezier(.2,.7,.2,1)" }).finished.finally(() => drop.remove());
  };

  return (
    <section className="band" id="features">
      {FEATURES.map((f, i) => <i key={f.id} className="step" data-step style={{ top: `calc(${i} * var(--turn))` }} ref={(el) => { steps.current[i] = el; }} />)}
      <div className="pin"><div className="wrap">
        <h2 data-shape>Everything you pass around, in one app.</h2>
        <div className="tour" data-on={FEATURES[on].id}>
          <div className="tabs" role="tablist" aria-orientation="vertical" aria-label="Features" onKeyDown={keys}>
            <i className="pick" style={{ transform: `translateY(calc(${on} * (100% + var(--gap))))` }} />
            {FEATURES.map((f, i) => (
              <button key={f.id} id={f.id} ref={(el) => { tabs.current[i] = el; }} type="button" role="tab" aria-selected={i === on} aria-controls="feature" tabIndex={i === on ? 0 : -1}
                onPointerDown={press} onClick={() => pick(i)}>
                <f.Icon size={30} color="currentColor" variant={i === on ? "Bold" : "Linear"} aria-hidden="true" />
                <span><b>{f.name}</b><small>{f.text}</small></span>
              </button>
            ))}
          </div>
          {/* A laptop whose screen is a cube: the side going and the side coming turn together. */}
          <div className="mac" id="feature" role="tabpanel" aria-labelledby={FEATURES[on].id} data-tilt>
            <div className="screen"><div className="cube" data-beat={on % 2}>
              {FEATURES.map((f, i) => (
                <div key={f.id} className="face" data-at={i === on ? "on" : i < on ? "before" : "after"} data-was={i === was || undefined}>
                  {f.shot ? <img src={`/shots/tour-${f.shot}.webp`} width={1600} height={1200} alt={i === on ? f.alt : ""} loading="lazy" decoding="async" /> : <Rain on={i === on} />}
                </div>
              ))}
            </div></div>
          </div>
        </div>
      </div></div>
    </section>
  );
}
