"use client";

import { useEffect } from "react";
import { reveal, startGlide } from "./glide";

/** The page's own movement: a scroll that glides, and [data-tilt] cards that lean gently towards the pointer. */
export function Motion() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".lp")!;
    const stop = startGlide();
    const life = new AbortController();
    const on = { passive: true, signal: life.signal };
    let card: HTMLElement | null = null;
    const lean = (el: HTMLElement | null, x: number, y: number) => {
      el?.style.setProperty("--lx", x.toFixed(3));
      el?.style.setProperty("--ly", y.toFixed(3));
    };
    root.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const next = (e.target as Element).closest<HTMLElement>("[data-tilt]");
      if (card !== next) lean(card, 0, 0);
      card = next;
      if (!card) return;
      const box = card.getBoundingClientRect();
      lean(card, (e.clientX - box.left) / box.width - 0.5, (e.clientY - box.top) / box.height - 0.5);
    }, on);
    root.addEventListener("pointerleave", () => { lean(card, 0, 0); card = null; }, on);
    // An answer that opens is brought fully into view as it unfolds.
    root.addEventListener("click", (e) => {
      const item = (e.target as Element).closest("summary")?.parentElement as HTMLDetailsElement | null | undefined;
      if (!item || item.open) return;
      requestAnimationFrame(() => reveal(item.getBoundingClientRect().top, item.lastElementChild!.getBoundingClientRect().bottom));
    }, on);
    return () => {
      stop();
      life.abort();
    };
  }, []);
  return null;
}
