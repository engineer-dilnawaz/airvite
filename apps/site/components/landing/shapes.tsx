"use client";

import { useEffect } from "react";

/** How round a shape's corners are, how much its right-hand ones are cut off, and how far apart two lines' ends must be for a step. */
const ROUND = 5;
const CUT = 22;
const STEP = 56;
type Point = [number, number];

/** The outline through these points with softened corners: each bends over as much of its sides as it has room for. */
function smooth(points: Point[]) {
  const toward = ([x, y]: Point, [u, v]: Point, by: number): Point => {
    const long = Math.hypot(u - x, v - y) || 1;
    return [x + ((u - x) / long) * by, y + ((v - y) / long) * by];
  };
  const far = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const at = (p: Point) => p.map((n) => n.toFixed(1)).join(" ");
  return points.map((p, i) => {
    const a = points.at(i - 1)!, b = points[(i + 1) % points.length];
    const bend = Math.min(ROUND * 1.5, far(a, p) / 2, far(p, b) / 2);
    return `${i ? "L" : "M"}${at(toward(p, a, bend))} C${at(toward(p, a, bend * 0.3))} ${at(toward(p, b, bend * 0.3))} ${at(toward(p, b, bend))}`;
  }).join(" ") + "Z";
}

/** What each part of `el` covers, measured on a still copy so nothing moving in the page counts: headlines line by line, the rest as blocks. */
function rowsOf(el: HTMLElement) {
  const copy = el.cloneNode(true) as HTMLElement;
  copy.querySelector(".shape")?.remove();
  copy.classList.add("measure");
  copy.style.cssText = `width:${getComputedStyle(el).width}`; // to the fraction, so every line breaks where the real one does
  el.parentElement!.append(copy);
  const home = copy.getBoundingClientRect();
  const rows: { right: number; top: number; bottom: number }[] = [];
  for (const block of /^H\d$/.test(copy.tagName) ? [copy] : ([...copy.children] as HTMLElement[])) {
    const range = document.createRange();
    range.selectNodeContents(block);
    const first = rows.length;
    for (const r of range.getClientRects()) {
      const row = rows.at(-1);
      const same = row && rows.length > first && (!/^H\d$/.test(block.tagName) || r.top - home.top < (row.top + row.bottom) / 2);
      if (same) {
        row.right = Math.max(row.right, r.right - home.left);
        row.bottom = Math.max(row.bottom, r.bottom - home.top);
      } else rows.push({ right: r.right - home.left, top: r.top - home.top, bottom: r.bottom - home.top });
    }
  }
  copy.remove();
  return rows;
}

function draw(el: HTMLElement) {
  const rows = rowsOf(el);
  if (!rows.length) return;
  const box = el.getBoundingClientRect();
  // On a phone or tablet the shape fills the page's width like the cards do, and lines that nearly reach its end reach it.
  const narrow = innerWidth <= 900;
  const edge = narrow ? parseFloat(getComputedStyle(el.closest(".wrap")!).paddingLeft) : 8;
  const side = narrow ? 16 : Math.min(32, Math.max(8, el.offsetParent ? box.left - edge : 32));
  const widest = document.documentElement.clientWidth - box.left - edge;
  const ends = rows.map((r) => (r.right + side > widest - (narrow ? STEP : 0) ? widest : r.right + side))
    // A short line between longer ones leaves no dent.
    .map((end, i, all) => Math.max(end, Math.min(Math.max(...all.slice(0, i + 1)), Math.max(...all.slice(i)))));
  // Ends that nearly line up are made to.
  for (let moved = true; moved; ) {
    moved = false;
    for (let i = 1; i < ends.length; i++) {
      if (ends[i] === ends[i - 1] || Math.abs(ends[i] - ends[i - 1]) >= STEP) continue;
      ends[i] = ends[i - 1] = Math.max(ends[i], ends[i - 1]);
      moved = true;
    }
  }
  const top = rows[0].top - 16, bottom = rows.at(-1)!.bottom + 18;
  // Down the right-hand side; centred words get the same side on their left, others a straight one.
  const points: Point[] = [[ends[0] - CUT, top], [ends[0], top + CUT]];
  for (let i = 1; i < rows.length; i++) {
    if (ends[i] === ends[i - 1]) continue;
    // A step sits in the gap between its lines, leaning to the shorter one so the longer keeps its room.
    const gap = rows[i].top - rows[i - 1].bottom, mid = (rows[i].top + rows[i - 1].bottom) / 2;
    const y = mid + (ends[i] > ends[i - 1] ? -1 : 1) * Math.min(6, Math.max(0, gap / 4));
    if (ends[i] > ends[i - 1]) points.push([ends[i - 1], y], [ends[i] - CUT, y], [ends[i], y + CUT]);
    else points.push([ends[i - 1], y - CUT], [ends[i - 1] - CUT, y], [ends[i], y]);
  }
  points.push([ends.at(-1)!, bottom - CUT], [ends.at(-1)! - CUT, bottom]);
  const style = getComputedStyle(el);
  if (style.textAlign === "center") points.push(...points.toReversed().map(([x, y]): Point => [parseFloat(style.width) - x, y]));
  else points.push([-side, bottom], [-side, top]);

  let svg = el.querySelector<SVGSVGElement>(":scope > .shape");
  if (!svg) {
    svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "shape");
    svg.setAttribute("aria-hidden", "true");
    svg.append(document.createElementNS(svg.namespaceURI!, "path"));
    el.append(svg);
  }
  svg.firstElementChild!.setAttribute("d", smooth(points));
}

/** Behind each [data-shape]: one quiet shape cut to the words in it, so the doodles never run under them. */
export function Shapes() {
  useEffect(() => {
    const all = [...document.querySelectorAll<HTMLElement>("[data-shape]")];
    const due = new Set<HTMLElement>();
    let frame = 0;
    const again = (els: HTMLElement[]) => {
      els.forEach((el) => due.add(el));
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        due.forEach(draw);
        due.clear();
      });
    };
    const watch = new ResizeObserver((seen) => again(seen.map((s) => s.target.closest<HTMLElement>("[data-shape]")!)));
    for (const el of all) [el, ...el.children].forEach((e) => e instanceof HTMLElement && watch.observe(e));
    void document.fonts.ready.then(() => again(all));
    return () => {
      watch.disconnect();
      cancelAnimationFrame(frame);
      all.forEach((el) => el.querySelector(":scope > .shape")?.remove());
    };
  }, []);
  return null;
}
