"use client";

import { useEffect, useRef, useState } from "react";
import { SplashMark } from "../../../web/app/guest/splash-mark";
import "../../../web/app/guest/splash-mark.css";

/**
 * The app's own opening over the page while it loads: the name draws itself in, then flies up to its place in the menu as
 * the dark opens from the middle and the hero comes in behind it. A tap, a scroll or a key skips ahead to that. The
 * timings are in landing.css, so the page opens by itself even if this never runs.
 */
export function Splash() {
  const box = useRef<HTMLDivElement>(null);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    const el = box.current;
    const root = el?.closest<HTMLElement>(".lp");
    if (!el || !root) return;
    const life = new AbortController();
    const iris = el.firstElementChild!.getAnimations()[0];
    const delay = iris ? Number(iris.effect!.getTiming().delay) : 0;
    const open = () => {
      life.abort();
      clearTimeout(timer);
      // The stage's devices arrive now too (see stage.js).
      root.setAttribute("data-open", "");
      if (!iris) return setGone(true);
      // Skipped early: everything waiting for the splash to end is brought forward by as much.
      const early = delay - Number(iris.currentTime);
      if (early > 0) for (const a of root.getAnimations({ subtree: true })) if (a instanceof CSSAnimation && a.animationName.startsWith("lp-")) a.currentTime = Number(a.currentTime) + early;
      const from = el.querySelector("svg")!.getBoundingClientRect();
      const home = root.querySelector<HTMLElement>("[data-logo]")!;
      const to = home.getBoundingClientRect();
      const fly = el.querySelector<HTMLElement>(".fly")!;
      fly.style.animation = "none";
      // It becomes the small logo there: one fades into the other as it lands.
      home.animate({ opacity: [0, 0, 1] }, { duration: 900 });
      fly.animate(
        [{ transform: "none", opacity: 1 }, { opacity: 1, offset: 0.65 }, { transform: `translate(${to.left + to.width / 2 - from.left - from.width / 2}px, ${to.top + to.height / 2 - from.top - from.height / 2}px) scale(${to.width / from.width})`, opacity: 0 }],
        { duration: 900, easing: "cubic-bezier(.7, 0, .15, 1)", fill: "forwards" },
      ).finished.then(() => setGone(true), () => {});
    };
    const timer = window.setTimeout(open, Math.max(0, delay - Number(iris?.currentTime ?? 0)));
    for (const act of ["pointerdown", "wheel", "touchmove", "keydown"]) addEventListener(act, open, { passive: true, signal: life.signal });
    return () => {
      clearTimeout(timer);
      life.abort();
    };
  }, []);

  return gone ? null : <div ref={box} className="splash" aria-hidden="true"><i /><span className="fly"><SplashMark width={250} /></span></div>;
}
