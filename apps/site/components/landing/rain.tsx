"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import {
  ArchiveBox, Call, ClipboardText, CloudConnection, Code, DocumentText, Edit2, EmojiHappy, FolderOpen, Forward, Gallery, Lock1, MessageText1, Microphone2,
  MusicPlay, Notification, RecordCircle, SearchNormal1, Setting4, TableDocument, Trash, UserTag, Video, VideoPlay, type Icon,
} from "iconsax-react";

/** Everything else the app does; "soon" ones aren't in the app yet; "spare" ones are left out on a small phone. */
const DROPS: { name: string; Icon: Icon; tone: "green" | "teal" | "slate" | "sand"; soon?: boolean; spare?: boolean }[] = [
  { name: "Voice messages", Icon: Microphone2, tone: "green" },
  { name: "Video player", Icon: VideoPlay, tone: "slate" },
  { name: "JSON viewer", Icon: Code, tone: "teal" },
  { name: "Emoji reactions", Icon: EmojiHappy, tone: "green" },
  { name: "File previews", Icon: DocumentText, tone: "slate" },
  { name: "Audio player", Icon: MusicPlay, tone: "teal" },
  { name: "Chat backup", Icon: CloudConnection, tone: "green" },
  { name: "Voice calls", Icon: Call, tone: "teal" },
  { name: "PDF reader", Icon: DocumentText, tone: "slate" },
  { name: "Clipboard history", Icon: ClipboardText, tone: "green" },
  { name: "Look inside zips", Icon: ArchiveBox, tone: "teal" },
  { name: "Tables from CSV", Icon: TableDocument, tone: "slate" },
  { name: "Search every chat", Icon: SearchNormal1, tone: "green" },
  { name: "Whole folders", Icon: FolderOpen, tone: "slate" },
  { name: "Encrypted chats", Icon: Lock1, tone: "teal" },
  { name: "Edit what you sent", Icon: Edit2, tone: "slate" },
  { name: "Mentions", Icon: UserTag, tone: "green", spare: true },
  { name: "Notifications", Icon: Notification, tone: "teal", spare: true },
  { name: "Forward", Icon: Forward, tone: "slate", spare: true },
  { name: "Photo albums", Icon: Gallery, tone: "green" },
  { name: "Notes to yourself", Icon: MessageText1, tone: "teal" },
  { name: "Trash you can undo", Icon: Trash, tone: "slate", spare: true },
  { name: "Storage limits", Icon: Setting4, tone: "green", spare: true },
  { name: "Video calls", Icon: Video, tone: "sand", soon: true },
  { name: "Call recording", Icon: RecordCircle, tone: "sand", soon: true },
];
const EMOJI = ["❤️", "😂", "🎉", "👍", "😍", "🙌"];

const STEP = 1000 / 120;

/**
 * The rest of the features, raining into a heap when `on`. Take hold of one to drag it about and throw it; a quick press
 * makes it hop. On a touch screen a swipe still scrolls the page: a chip is held by resting on it, or by pulling it sideways.
 * With less motion they just sit in rows.
 */
export function Rain({ on }: { on: boolean }) {
  const box = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const el = box.current!;
    if (!on || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let over = false;
    let stop = () => {};
    const start = async () => {
      const { Bodies, Body, Composite, Constraint, Engine, Sleeping } = (await import("matter-js")).default;
      if (over) return;
      stop();
      const W = el.clientWidth;
      const H = el.clientHeight;
      const engine = Engine.create({ enableSleeping: true, positionIterations: 10, velocityIterations: 8 });
      const wall = { isStatic: true, friction: 0.5, restitution: 0.3 };
      const tall = H + 8000;
      Composite.add(engine.world, [
        Bodies.rectangle(W / 2, H + 200, W + 1600, 400, wall),
        Bodies.rectangle(-200, H - tall / 2, 400, tall, wall),
        Bodies.rectangle(W + 200, H - tall / 2, 400, tall, wall),
      ]);
      const drops = [...el.children].filter((li) => (li as HTMLElement).offsetWidth).map((li, i) => {
        const node = li as HTMLElement;
        const w = node.offsetWidth;
        const h = node.offsetHeight;
        // Left, right and middle in turn, each a little higher than the last, so they arrive as rain and spread evenly.
        const x = ((i * 0.382 + 0.2) % 1) * (W - w) + w / 2;
        const look = { restitution: 0.42, friction: 0.3, frictionAir: 0.014, density: 0.001, angle: (Math.random() - 0.5) * 0.5 };
        const y = -h - i * h * 1.5;
        const body = w === h ? Bodies.circle(x, y, w / 2, look) : Bodies.rectangle(x, y, w, h, { ...look, chamfer: { radius: h * 0.46 } });
        return { node, body, w, h, landed: false };
      });
      Composite.add(engine.world, drops.map((d) => d.body));
      const place = () => drops.forEach(({ node, body, w, h }) => {
        node.style.transform = `translate(${(body.position.x - w / 2).toFixed(1)}px, ${(body.position.y - h / 2).toFixed(1)}px) rotate(${body.angle.toFixed(4)}rad)`;
      });
      place();
      el.dataset.ready = "";

      let raf = 0;
      let last = 0;
      let owed = 0;
      const tick = (now: number) => {
        // Fixed steps, so it falls the same on a 60 and a 120 Hz screen.
        owed = Math.min(50, owed + (last ? now - last : 0));
        last = now;
        for (; owed >= STEP; owed -= STEP) {
          // Each leans back towards level, so the words in the heap can be read.
          for (const { body } of drops) if (!body.isSleeping) body.torque = -Math.sin(body.angle) * body.inertia * 1.6e-5;
          Engine.update(engine, STEP);
          // Thrown up, one is slowed over the top edge as if by a soft net and floats back down, never lost above it.
          for (const d of drops) {
            const over = d.h - d.body.position.y;
            if (over < 0) d.landed = true;
            else if (d.landed && !d.body.isSleeping) {
              const v = Body.getVelocity(d.body);
              Body.setVelocity(d.body, { x: v.x * 0.99, y: (v.y < 0 ? v.y * 0.82 : Math.min(v.y, 5)) + Math.min(0.12, over * 0.003) });
            }
          }
        }
        place();
        // Nothing runs once the heap is still.
        raf = !held && drops.every((d) => d.body.isSleeping) ? 0 : requestAnimationFrame(tick);
      };
      const wake = () => {
        drops.forEach((d) => Sleeping.set(d.body, false));
        if (!raf) { last = 0; raf = requestAnimationFrame(tick); }
      };

      let held: { drop: (typeof drops)[number]; string: ReturnType<typeof Constraint.create>; id: number } | undefined;
      let asked: { drop: (typeof drops)[number]; x: number; y: number; id: number; at: number; timer: number } | undefined;
      const inside = (e: PointerEvent) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      const hold = () => {
        if (!asked) return;
        const { drop, x, y, id } = asked;
        const p = drop.body.position;
        // Held by a short, stiff string from where it was taken, so it swings from the finger.
        const string = Constraint.create({ pointA: { x, y }, bodyB: drop.body, pointB: { x: x - p.x, y: y - p.y }, length: 0, stiffness: 0.12, damping: 0.12 });
        Composite.add(engine.world, string);
        held = { drop, string, id };
        drop.node.dataset.held = "";
        try { drop.node.setPointerCapture(id); } catch { /* already lifted */ }
        wake();
      };
      const down = (e: PointerEvent) => {
        const drop = drops.find((d) => d.node.contains(e.target as Node));
        if (!drop || asked) return;
        asked = { drop, ...inside(e), id: e.pointerId, at: e.timeStamp, timer: 0 };
        if (e.pointerType === "mouse") { e.preventDefault(); hold(); } else asked.timer = window.setTimeout(hold, 130);
      };
      const move = (e: PointerEvent) => {
        if (e.pointerId !== asked?.id) return;
        const to = inside(e);
        if (!held && Math.abs(to.x - asked.x) > 5 && Math.abs(to.x - asked.x) > Math.abs(to.y - asked.y)) { clearTimeout(asked.timer); hold(); }
        if (held) held.string.pointA = { x: Math.min(W, Math.max(0, to.x)), y: Math.min(H, Math.max(0, to.y)) };
      };
      const up = (e: PointerEvent) => {
        if (e.pointerId !== asked?.id) return;
        clearTimeout(asked.timer);
        const { body, node } = asked.drop;
        const to = inside(e);
        const pressed = e.type === "pointerup" && e.timeStamp - asked.at < 220 && Math.hypot(to.x - asked.x, to.y - asked.y) < 6;
        if (held) Composite.remove(engine.world, held.string);
        delete node.dataset.held;
        held = asked = undefined;
        if (pressed) {
          wake();
          Body.setVelocity(body, { x: (Math.random() - 0.5) * 6, y: -11 });
          Body.setAngularVelocity(body, (Math.random() - 0.5) * 0.2);
          return;
        }
        // Thrown: it keeps the speed it had, short of going through a wall.
        const v = Body.getVelocity(body);
        const fast = Math.hypot(v.x, v.y) / 34;
        if (fast > 1) Body.setVelocity(body, { x: v.x / fast, y: v.y / fast });
      };
      // While one is held the page stays where it is.
      const still = (e: TouchEvent) => { if (held && e.cancelable) e.preventDefault(); };
      el.addEventListener("pointerdown", down);
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
      el.addEventListener("touchmove", still, { passive: false });
      raf = requestAnimationFrame(tick);
      stop = () => {
        cancelAnimationFrame(raf);
        clearTimeout(asked?.timer);
        if (held) delete held.drop.node.dataset.held;
        el.removeEventListener("pointerdown", down);
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        el.removeEventListener("pointercancel", up);
        el.removeEventListener("touchmove", still);
        Engine.clear(engine);
      };
    };
    // Once the cube has turned to it, and again if the box changes size.
    let width = 0;
    let soon = 0;
    const sized = new ResizeObserver(() => {
      if (Math.abs(el.clientWidth - width) < 3) return;
      width = el.clientWidth;
      delete el.dataset.ready;
      clearTimeout(soon);
      soon = window.setTimeout(() => void start(), 520);
    });
    sized.observe(el);
    return () => { over = true; clearTimeout(soon); stop(); sized.disconnect(); };
  }, [on]);

  return (
    <ul ref={box} className="rain" aria-label="More features" aria-hidden={!on}>
      {DROPS.map(({ name, Icon, tone, soon, spare }) => (
        <li key={name} data-tone={tone} data-spare={spare}><Icon size={22} color="currentColor" variant="Bold" aria-hidden="true" />{name}{soon && <em>Soon</em>}</li>
      ))}
      {EMOJI.map((e, i) => <li key={e} className="mood" aria-hidden="true" style={{ "--i": i } as CSSProperties}>{e}</li>)}
    </ul>
  );
}
