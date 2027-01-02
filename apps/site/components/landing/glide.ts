import Lenis from "lenis";

let lenis: Lenis | undefined;

/** Scrolling with some weight to it: the page follows the wheel and coasts to a stop wherever that is. Touch keeps the phone's own. */
export function startGlide() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const mine = (lenis = new Lenis({ lerp: 0.085, autoRaf: true }));
  return () => {
    mine.destroy();
    if (lenis === mine) lenis = undefined;
  };
}

/** Goes straight to a place, ending any glide still under way. */
export function goTo(top: number) {
  if (lenis) lenis.scrollTo(top, { immediate: true, force: true });
  else scrollTo({ top, behavior: "instant" });
}

/** Glides just far enough to show everything between `top` and `bottom` of the window, clear of the menu; the top wins if it can't all fit. */
export function reveal(top: number, bottom: number) {
  const roof = 92;
  const by = top < roof ? top - roof : Math.min(top - roof, Math.max(0, bottom - innerHeight + 28));
  if (!by) return;
  if (lenis) lenis.scrollTo(scrollY + by, { duration: 0.7 });
  else scrollTo({ top: scrollY + by, behavior: "instant" });
}
