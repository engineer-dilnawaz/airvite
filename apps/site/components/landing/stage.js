import * as T from "three";
import { makeLaptop } from "./laptop.js";
import { SCREEN, forgetParts, makePhone, studio } from "./phone.js";

/*
 * The story's stage. A phone and a laptop play one recording of the two really chatting; then the phone comes forward,
 * opens a photo, the laptop returns, the neighbours join, and the lights go out. Every pose is a function of the scroll position,
 * so nothing but the recording moves while the page is still.
 */
const DIST = 14, VIEW = 3.2; // a long lens: 3.2 units tall at the phone
const TALL = 2.62; // a phone of size 1, with room for its tilt
// The recording holds both screens in one video, so they can't drift apart: each one's [left, bottom, width, height] in it.
const FILM = { phone: new T.Vector4(0.68, 2 / 1440, 0.32, 1436 / 1440), laptop: new T.Vector4(0, 590 / 1440, 0.678, 847.5 / 1440) };
const SHOTS = ["stream", "viewer", "list", "lounge", "album", "call"];

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, u) => a + (b - a) * u;
const ease = (u) => u * u * u * (u * (u * 6 - 15) + 10);
const seg = (t, a, b) => ease(clamp((t - a) / (b - a)));
// A chapter's scene is at rest at .2, and everything between two chapters happens from .5 on.
const REST = 0.2;

// One pose per chapter: x (of half the width), y, z, turn x/y/z, size. Wide windows, then tall ones (words on top).
const MAIN = [
  undefined, // the hero: see DUO
  [[0.5, -0.1, 0, 0, -0.34, 0, 1.02], [0, -0.72, 0, 0, -0.16, 0, 0.9]],
  [[0.47, -0.4, 0, 0.04, 0.42, 0.03, 1.3], [0, -0.78, 0, 0.03, 0.3, 0.02, 0.98]],
  [[0.73, -0.6, 2, 0.05, -0.4, 0.02, 0.5], [0.5, -0.9, 2, 0.05, -0.3, 0.02, 0.27]],
  [[0.5, -0.1, 0.4, 0, 0, 0, 0.94], [0, -0.66, 0.4, 0, 0, 0, 0.72]],
  [[0.5, -0.12, 0, 0.02, -0.5, -0.04, 1.04], [0, -0.74, 0, 0.02, -0.34, -0.03, 0.94]],
];
const SIDE = [[0.24, -0.14, -0.5, 0, 0.42, 0, 0.84], [-0.62, -0.64, -0.5, 0, 0.42, 0, 0.62]];
const DESK = [[0.35, -0.72, 0, 0.24, -0.3, 0, 0.5], [-0.05, -0.84, 0, 0.28, -0.2, 0, 0.235]];
// In the hero whoever is writing or sending comes forward and the other waits behind: the laptop's turn, then the phone's.
const DUO = [
  { laptop: [[0.345, -0.66, 0.4, 0.13, 0.14, 0, 0.53], [0.33, -0.44, -2.4, 0.12, 0.34, 0, 0.47]], phone: [[0.89, -0.42, -1.6, 0.02, -0.36, 0.01, 0.56], [0.6, -0.14, 2.2, 0.02, -0.26, 0.015, 0.84]] },
  { laptop: [[-0.17, -0.97, 0, 0.24, 0.12, 0, 0.215], [-0.34, -1.02, -2, 0.16, 0.3, 0, 0.21]], phone: [[0.76, -0.68, -1.6, 0.02, -0.3, 0.01, 0.4], [0.3, -0.72, 2, 0.02, -0.22, 0.015, 0.47]] },
];
// When the turn passes, in seconds into the recording: to the phone, back to the laptop, and so on.
const TURNS = [2.3, 18.2, 23, 34.9, 37.9, 41];
// The app's dark chat background, and darker still when the internet goes out.
const DAY = new T.Color("#0b1013"), DUSK = new T.Color("#050709");

export function startStage(canvas, root) {
  const life = new AbortController(), on = { signal: life.signal }, calm = matchMedia("(prefers-reduced-motion: reduce)");
  const R = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  R.toneMapping = T.ACESFilmicToneMapping;
  const world = new T.Scene(), cam = new T.PerspectiveCamera((2 * Math.atan(VIEW / 2 / DIST) * 180) / Math.PI, 1, 1, 40);
  cam.position.z = DIST;
  const env = (world.environment = studio(R));

  let dirty = true;
  const loader = new T.TextureLoader(), sharp = R.capabilities.getMaxAnisotropy();
  const load = (url) => loader.load(url, (x) => { R.initTexture(x); dirty = true; });
  const picture = (url) => { const x = load(url); x.colorSpace = T.SRGBColorSpace; x.anisotropy = sharp; return x; };
  const tex = Object.fromEntries(SHOTS.map((s) => [s, picture(`/shots/${s}.webp`)]));

  const desk = picture("/shots/desk.webp");
  const laptop = makeLaptop(env, desk), main = makePhone(env), left = makePhone(env), right = makePhone(env);
  left.show(tex.lounge); right.show(tex.album);
  world.add(laptop.group, main.group, left.group, right.group);

  // The recording: a still of it until the video's first frame, and instead of it for people who ask for less motion.
  const still = picture("/shots/film.webp"), video = document.createElement("video");
  Object.assign(video, { muted: true, loop: true, playsInline: true, preload: "auto", src: "/shots/film.mp4" });
  const film = new T.VideoTexture(video, undefined, undefined, undefined, undefined, T.LinearMipmapLinearFilter);
  film.generateMipmaps = true; film.anisotropy = sharp;
  let rolling = false, stopped = calm.matches;
  const frame = () => { rolling = dirty = true; video.requestVideoFrameCallback?.(frame); };
  if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(frame); else video.addEventListener("timeupdate", frame, on);
  /** Plays only while it can be seen. */
  const roll = (seen) => { if (seen && !stopped) { if (video.paused) video.play().catch(() => { stopped = true; }); } else if (!video.paused) video.pause(); };

  const chapters = [...root.querySelectorAll("[data-ch]")], words = chapters.map((s) => s.querySelector(".say")), LAST = chapters.length - 1;
  // The hero devices' size, and where the headline ends (-1 to 1 across the window).
  let W = 1, H = 1, tall = 0, fit = 1, edge = 0, poses = MAIN;
  const size = () => {
    W = Math.max(1, canvas.clientWidth); H = Math.max(1, canvas.clientHeight); tall = W < 820 || W < H ? 1 : 0;
    R.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); R.setSize(W, H, false);
    cam.aspect = W / H; cam.updateProjectionMatrix(); dirty = true;
    // The poses were set for 1.49 units under the words on a phone, and 3.24 beside them on a wide window.
    const say = words[0];
    edge = ((say.offsetLeft + say.offsetWidth + 24) / W) * 2 - 1;
    fit = clamp(tall ? Math.min((1 - (say.offsetTop + say.offsetHeight + 18) / H) * VIEW / 1.49, W / H / 0.46) : ((0.95 - edge) * VIEW * W) / H / 2 / 3.24, 0.5, 1);
    // The story scrolls away with the last phone in view, so on a tall window that one is whole, in the room under its words.
    const end = words[LAST], room = (1 - (end.offsetTop + end.offsetHeight + 16) / H) * VIEW - 0.12, whole = clamp(room / TALL, 0.3, 0.9);
    poses = MAIN.map((p, i) => (i === LAST ? [p[0], [0, 0.1 - VIEW / 2 + (TALL * whole) / 2, 0, 0.02, -0.34, 0, whole]] : p));
  };
  addEventListener("resize", size, on); size();
  const grown = new ResizeObserver(size); grown.observe(words[0]); grown.observe(words[LAST]);

  const story = root.querySelector("[data-story]");
  const readScroll = () => {
    let t = 0;
    chapters.forEach((s, i) => { const r = s.getBoundingClientRect(); if (r.top <= 1) t = i + clamp(-r.top / Math.max(1, r.height), 0, 0.999); });
    return t;
  };

  const a = new T.Object3D(), b = new T.Object3D(), paper = new T.Color();
  const wide = () => (VIEW * W) / H / 2;
  const put = (o, p) => { o.position.set(p[0] * wide(), p[1], p[2]); o.rotation.set(p[3], p[4], p[5]); o.scale.setScalar(p[6]); };
  const between = (o, p, q, u) => { put(a, p); put(b, q); o.position.lerpVectors(a.position, b.position, u); o.quaternion.slerpQuaternions(a.quaternion, b.quaternion, u); o.scale.lerpVectors(a.scale, b.scale, u); };
  
  /**
   * Partway from one hero pose to another, swinging out to the side so neither passes through the other. The pair is then
   * fitted into the room the headline leaves, beside it or below, so a device never runs under the words.
   */
  const swing = ([p, q], f, out = 0) => {
    const o = p.map((v, k) => mix(v, q[k], f));
    o[0] += Math.sin(f * Math.PI) * out;
    o[6] *= fit;
    if (tall) { o[0] *= Math.min(1, (fit * 0.46 * H) / W); o[1] = (o[1] + VIEW / 2) * fit - VIEW / 2; }
    else o[0] = edge + ((o[0] + 0.19) * (0.95 - edge)) / 1.14;
    return o;
  };

  /** The room's light for the words' chapter, back to normal as the story leaves the window. */
  const paint = (t, out) => root.style.setProperty("--paper", `#${paper.copy(DAY).lerp(DUSK, seg(t, 4.6, 4.95) * (1 - seg(out, 0.1, 0.7))).getHexString()}`);

  const draw = (t, mx, my, born, f, away) => {
    const i = Math.min(LAST, Math.floor(t)), p = t - i, n = Math.min(LAST, i + 1), go = seg(p, 0.56, 1);
    const g = main.group;
    between(g, i ? poses[i][tall] : swing(DUO[tall].phone, f, 0.1), poses[n][tall], go);
    g.rotateY((p - 0.3) * 0.12 * (1 - go) + mx * 0.16); g.rotateX(my * 0.08);

    // They arrive in turn: the laptop rises and opens, then the phone swings in from the side.
    const late = 1 - ease(clamp(born * 1.5 - 0.5));
    g.position.y -= late * 1.5; g.position.x += late * 1.4; g.rotateY(late * -1.5); g.rotateZ(late * -0.22);

    // Its screen: the recording, the chat, the photo opened and closed again, the chat list, then a call.
    const now = rolling ? film : still;
    main.light(t < 1.2 ? mix(mix(0.42, 1, f), 1, go) : 1);
    if (t < 1.2) main.show(now, tex.stream, seg(t, 0.58, 0.76), FILM.phone, rolling);
    else if (t < 3.5) main.show(tex.stream, tex.viewer, seg(t, 1.78, 1.94) * (1 - seg(t, 2.64, 2.8)));
    else if (t < 4.5) main.show(tex.stream, tex.list, seg(t, 3.72, 3.88));
    else main.show(tex.list, tex.call, seg(t, 4.74, 4.9));

    // The laptop rises as it opens, and sinks away as it shuts: once in the hero, once at the desk.
    const hero = t < 1.8, up = hero ? ease(clamp(born * 1.25)) * (1 - seg(t, 0.52, 0.94)) : seg(t, 2.56, 3.02) * (1 - seg(t, 3.6, 3.98));
    laptop.group.visible = up > 0.001;
    if (up > 0.001) {
      put(laptop.group, hero ? swing(DUO[tall].laptop, f) : DESK[tall]); laptop.group.position.y -= (1 - up) * 3.2;
      laptop.group.rotateY((t - (hero ? REST : 3.2)) * 0.1 + mx * 0.1);
      if (hero) { laptop.show(now, FILM.laptop, rolling); laptop.open(seg(born, 0.3, 1) * (1 - seg(t, 0.56, 0.88))); laptop.light(seg(born, 0.7, 1) * (1 - seg(t, 0.6, 0.74)) * mix(1, 0.42, f)); }
      else { laptop.show(desk); laptop.open(seg(t, 2.7, 3.14) * (1 - seg(t, 3.56, 3.88))); laptop.light(seg(t, 2.94, 3.1) * (1 - seg(t, 3.58, 3.7))); }
    }

    // The neighbours slide out from behind the phone, and back.
    const out = seg(t, 3.66, 4.05) * (1 - seg(t, 4.55, 4.95));
    left.group.visible = right.group.visible = out > 0.001;
    if (out > 0.001) {
      const s = SIDE[tall], m = MAIN[4][tall], mirror = [2 * m[0] - s[0], s[1], s[2], s[3], -s[4], s[5], s[6]], home = [m[0], s[1], -0.9, 0, 0, 0, s[6]];
      between(left.group, home, s, out); between(right.group, home, mirror, out);
      left.group.rotateY(mx * 0.12); right.group.rotateY(mx * 0.12);
    }

    paint(t, away);
    // The words hold still: one chapter's drift up and away before the next one's come in, as they share the same place.
    words.forEach((w, n) => {
      const come = n ? seg(t, n - 0.33, n - 0.08) : 1, go = n === LAST ? 0 : seg(t, n + 0.42, n + 0.66), o = come * (1 - go);
      w.style.opacity = String(o); w.style.visibility = o < 0.01 ? "hidden" : ""; w.style.transform = `translateY(${(1 - come) * 44 - go * 44 - (n === LAST ? away * innerHeight : 0)}px)`;
    });
    world.environmentIntensity = mix(1, 0.62, seg(t, 4.6, 4.95));
    R.render(world, cam);
  };

  let mx = 0, my = 0, px = 0, py = 0, cur = readScroll(), last = 0, raf = 0, born = 0, turn = 0, pace = 0, gone = false;
  addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" && !calm.matches) { mx = e.clientX / innerWidth - 0.5; my = e.clientY / innerHeight - 0.5; } }, { passive: true, ...on });
  // A menu jump lands in place, not travelling through the chapters between (see menu.tsx).
  root.addEventListener("jump", () => { cur = readScroll(); dirty = true; }, on);
  const loop = (now) => {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const out = clamp(1 - story.getBoundingClientRect().bottom / innerHeight);
    if (document.hidden || out === 1) { if (!gone) { paint(5, 1); for (const w of words) w.style.visibility = "hidden"; } gone = out === 1; return roll(false); }
    if (gone) { gone = false; dirty = true; }
    const gap = readScroll() - cur;
    cur = calm.matches || Math.abs(gap) > 1.2 || Math.abs(gap) < 0.0004 ? cur + gap : cur + gap * (1 - Math.exp(-dt * 14));
    px += (mx - px) * 0.07; py += (my - py) * 0.07;
    // They arrive once the splash leaves and their screens are ready.
    if (born < 1 && still.image && root.hasAttribute("data-open")) { root.classList.add("live"); born = calm.matches ? 1 : Math.min(1, born + dt / 1.9); dirty = true; }
    roll(born === 1 && cur < 0.9);
    // The turn passes on a soft spring, without overshooting.
    const whose = TURNS.filter((s) => video.currentTime >= s).length % 2;
    pace += ((whose - turn) * 26 - pace * 10.2) * dt; turn += pace * dt;
    if (Math.abs(whose - turn) + Math.abs(pace) > 0.001) dirty = true;
    if (!dirty && Math.abs(gap) < 0.0001 && Math.abs(mx - px) + Math.abs(my - py) < 0.0008) return;
    dirty = false; draw(cur + REST, px, py, born, clamp(turn), out);
  };
  raf = requestAnimationFrame(loop);
  return () => { life.abort(); grown.disconnect(); cancelAnimationFrame(raf); video.pause(); video.removeAttribute("src"); video.load(); root.classList.remove("live"); R.dispose(); forgetParts(); };
}
