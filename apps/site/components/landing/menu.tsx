"use client";

import { useEffect, useRef } from "react";
import { goTo } from "./glide";
import { Mark } from "./mark";

const LINKS = [["app", "The app"], ["features", "Features"], ["questions", "Questions"]] as const;

/** Fades the page out, moves to the section, and fades it in: a jump this long is never seen scrolling past. */
async function jumpTo(root: HTMLElement, id: string) {
  const target = document.getElementById(id);
  const page = root.querySelector<HTMLElement>(".page");
  if (!target || !page) return;
  // A feature's own tab: shown picked, in its section.
  const section = target.closest<HTMLElement>("[data-ch], section") ?? target;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fade = (to: number, ms: number) => page.animate({ opacity: to }, { duration: calm ? 0 : ms, easing: "ease-in-out", fill: "forwards" });
  const out = fade(0, 240);
  await out.finished;
  goTo(id === "top" ? 0 : Math.round(section.getBoundingClientRect().top + scrollY));
  if (target instanceof HTMLButtonElement) target.click();
  history.pushState(null, "", id === "top" ? location.pathname : `#${id}`);
  root.dispatchEvent(new Event("jump"));
  section.tabIndex = -1;
  section.focus({ preventScroll: true });
  // The stage draws the new place before it is seen.
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const back = fade(1, 460);
  await back.finished;
  out.cancel();
  back.cancel();
}

/** The menu: a clear bar over the hero, frosted once you scroll, that gathers into a smaller pill past the hero, its marker on the section you're in. */
export function Menu() {
  const bar = useRef<HTMLElement>(null);

  useEffect(() => {
    const nav = bar.current;
    const root = nav?.closest<HTMLElement>(".lp");
    if (!nav || !root) return;
    const life = new AbortController();
    const on = { signal: life.signal };
    const links = [...nav.querySelectorAll<HTMLAnchorElement>("[data-link]")];
    const sections = LINKS.map(([id]) => document.getElementById(id)!);
    const end = document.getElementById("download")!;
    const hero = root.querySelector<HTMLElement>("[data-ch]")!;
    let here = -1;
    let over = -1;
    let busy = false;

    const point = () => {
      const link = links[over >= 0 ? over : here];
      nav.style.setProperty("--on", link ? "1" : "0");
      if (!link) return;
      nav.style.setProperty("--x", `${link.offsetLeft}px`);
      nav.style.setProperty("--w", `${link.offsetWidth}px`);
    };
    const read = () => {
      const gone = scrollY / hero.offsetHeight;
      nav.toggleAttribute("data-solid", gone > 0.04);
      nav.toggleAttribute("data-float", gone > 0.7);
      const line = innerHeight * 0.45;
      const past = (el: HTMLElement) => el.getBoundingClientRect().top <= line;
      here = past(end) ? -1 : sections.findLastIndex(past);
      links.forEach((l, i) => (i === here ? l.setAttribute("aria-current", "true") : l.removeAttribute("aria-current")));
      point();
    };
    links.forEach((l, i) => {
      l.addEventListener("pointerenter", () => { over = i; point(); }, on);
      l.addEventListener("pointerleave", () => { over = -1; point(); }, on);
    });
    // Every link within the page, the footer's and the download tiles' too.
    root.addEventListener("click", (e) => {
      const link = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
      if (!link || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      if (busy) return;
      busy = true;
      void jumpTo(root, link.hash.slice(1)).finally(() => (busy = false));
    }, on);
    addEventListener("scroll", read, { passive: true, ...on });
    addEventListener("resize", read, on);
    read();
    return () => life.abort();
  }, []);

  return (
    <header className="top"><nav ref={bar} aria-label="Main">
      <a className="logo" data-logo href="#top" aria-label="AirVite, to the top">
        <Mark /><span>AirVite</span>
      </a>
      <div className="links">
        <i className="spot" />
        {LINKS.map(([id, name]) => <a key={id} className="x" data-link href={`#${id}`}>{name}</a>)}
        <a className="get" href="#download">Download</a>
      </div>
    </nav></header>
  );
}
