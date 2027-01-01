"use client";

import { useEffect } from "react";

// A slightly underdamped spring: scenes glide after the scroll and settle with a hint of overshoot.
const STIFFNESS = 120;
const DAMPING = 2 * Math.sqrt(STIFFNESS) * 0.78;
const REST = 0.0005;

/**
 * The page's motion, in one rAF loop that sleeps when nothing moves:
 * - every [data-scene] gets --p, its scroll progress (0 → 1) pulled along by a spring, so motion has weight;
 * - every [data-vel] gets --vel, the smoothed scroll speed, so things lean a little as you fling the page;
 * - [data-reveal] and [data-lines] get data-in once they come into view, which CSS turns into an entrance.
 * With reduce-motion every scene shows its end state and everything is in view from the start.
 */
export function ScrollScenes() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".lp");
    if (!root) return;
    const scenes = [...root.querySelectorAll<HTMLElement>("[data-scene]")].map((el) => ({ el, x: 0, v: 0 }));
    const leaners = [...root.querySelectorAll<HTMLElement>("[data-vel]")];
    const entering = [...root.querySelectorAll<HTMLElement>("[data-reveal], [data-lines]")];
    const count = root.querySelector<HTMLElement>("[data-count]");
    const time = root.querySelector<HTMLElement>("[data-time]");
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

    root.classList.add("js");
    if (still) {
      entering.forEach((el) => el.setAttribute("data-in", ""));
      scenes.forEach((s) => s.el.style.setProperty("--p", "1"));
      if (count) count.textContent = count.dataset.count + (count.dataset.unit ?? "");
      return () => root.classList.remove("js");
    }

    const seen = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.setAttribute("data-in", "");
          seen.unobserve(e.target);
        }
      },
      { rootMargin: "0px 0px -12% 0px" },
    );
    entering.forEach((el) => seen.observe(el));

    const target = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      return Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - innerHeight)));
    };

    let frame = 0;
    let last = 0;
    let lastY = scrollY;
    let vel = 0;
    const step = (now: number) => {
      const dt = Math.min(0.05, last ? (now - last) / 1000 : 1 / 60);
      last = now;
      let moving = false;

      const y = scrollY;
      vel += ((y - lastY) / Math.max(dt, 0.001) / 60 - vel) * 0.2;
      lastY = y;
      if (Math.abs(vel) < 0.05) vel = 0;
      else moving = true;
      const lean = Math.max(-40, Math.min(40, vel)).toFixed(2);
      for (const el of leaners) el.style.setProperty("--vel", lean);

      const vh = innerHeight;
      for (const s of scenes) {
        const r = s.el.getBoundingClientRect();
        if (r.bottom < -vh || r.top > vh * 2) continue;
        const goal = target(s.el);
        s.v += (STIFFNESS * (goal - s.x) - DAMPING * s.v) * dt;
        s.x += s.v * dt;
        if (Math.abs(goal - s.x) < REST && Math.abs(s.v) < REST) {
          s.x = goal;
          s.v = 0;
        } else moving = true;
        s.el.style.setProperty("--p", s.x.toFixed(4));
        const p = Math.min(1, Math.max(0, s.x));
        if (count && s.el.contains(count)) count.textContent = (Number(count.dataset.count) * p).toFixed(1) + count.dataset.unit;
        if (time && s.el.contains(time)) {
          const t = Math.round(p * 102);
          time.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
        }
      }
      frame = moving ? requestAnimationFrame(step) : 0;
      if (!frame) last = 0;
    };
    const wake = () => {
      if (!frame) frame = requestAnimationFrame(step);
    };
    // Start where the page already is (a reload halfway down), not from 0.
    for (const s of scenes) s.x = target(s.el);
    addEventListener("scroll", wake, { passive: true });
    addEventListener("resize", wake);
    wake();
    return () => {
      removeEventListener("scroll", wake);
      removeEventListener("resize", wake);
      cancelAnimationFrame(frame);
      seen.disconnect();
      root.classList.remove("js");
    };
  }, []);
  return null;
}
