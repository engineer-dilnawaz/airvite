import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ALL, PART, face, shared, slab } from "./phone.js";

/*
 * A laptop to the same scale as the phone: 304 x 215 x 11.3 mm with a 13.6 inch display and full-size keys. Its origin is
 * the middle of the base; the lid turns on the hinge behind it.
 */
const W = 5.03, D = 3.56, BASE = 0.12, LID = 0.06, UP = BASE / 2;
const SHOW = { w: 4.8, h: 3.0 }; // a full-screen app's 16:10, under the camera strip
const KEY = 0.3145, GAP = 0.045;

// Rows of [label, width in keys]; each adds up to 14.5.
const ROWS = [
  [["esc", 1.5], ..."F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12".split(" ").map((k) => [k, 1]), ["", 1]],
  [..."` 1 2 3 4 5 6 7 8 9 0 - =".split(" ").map((k) => [k, 1]), ["delete", 1.5]],
  [["tab", 1.5], ..."Q W E R T Y U I O P [ ] \\".split(" ").map((k) => [k, 1])],
  [["caps lock", 1.75], ..."A S D F G H J K L ; '".split(" ").map((k) => [k, 1]), ["return", 1.75]],
  [["shift", 2.25], ..."Z X C V B N M , . /".split(" ").map((k) => [k, 1]), ["shift", 2.25]],
  [["fn", 1], ["control", 1], ["option", 1], ["command", 1.25], ["", 5], ["command", 1.25], ["option", 1], ["◀", 1], ["▲▼", 1], ["▶", 1]],
];

/** The keyboard: every key its own soft-edged cap, with the lettering laid over them in one picture. */
function keyboard(dark) {
  const g = new T.Group(), w = 14.5 * KEY, h = ROWS.length * KEY, px = 2400 / w, caps = [];
  const c = document.createElement("canvas"); c.width = 2400; c.height = Math.round(h * px);
  const x = c.getContext("2d"); x.fillStyle = "#e9eded"; x.textAlign = "center"; x.textBaseline = "middle";
  ROWS.forEach((row, r) => {
    let at = 0;
    for (const [label, u] of row) {
      const cx = (at + u / 2) * KEY, cy = (r + 0.5) * KEY, split = label === "▲▼";
      for (const half of split ? [-1, 1] : [0]) {
        const cap = slab(u * KEY - GAP, split ? (KEY - GAP) / 2 - 0.008 : KEY - GAP, split ? 0.025 : 0.04, 0.026, 0.007, 2, 5);
        cap.rotateX(-Math.PI / 2); cap.translate(cx - w / 2, 0, cy - h / 2 + (half * (KEY - GAP)) / 4); caps.push(cap);
      }
      x.font = `400 ${label.length > 1 && !split ? 15 : split ? 17 : 27}px system-ui, sans-serif`;
      if (split) { x.fillText("▲", cx * px, (cy - 0.07) * px); x.fillText("▼", cx * px, (cy + 0.07) * px); } else x.fillText(label, cx * px, cy * px);
      at += u;
    }
  });
  g.add(new T.Mesh(mergeGeometries(caps), dark));
  const ink = new T.CanvasTexture(c); ink.colorSpace = T.SRGBColorSpace; ink.anisotropy = 8;
  const letters = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: ink, transparent: true, depthWrite: false, toneMapped: false }));
  letters.rotation.x = -Math.PI / 2; letters.position.y = 0.0145; g.add(letters);
  return { group: g, w, h };
}

/** `open(u)` lifts the lid from shut (0) to its working angle (1); `light(v)` brings the screen up, `show` changes what is on it. */
export function makeLaptop(env, picture) {
  const { glass, gloss } = shared(env), g = new T.Group(), lid = new T.Group();
  const metal = new T.MeshPhysicalMaterial({ color: "#e2e5e6", metalness: 1, roughness: 0.4 });
  const pad = new T.MeshPhysicalMaterial({ color: "#d6dadb", metalness: 1, roughness: 0.32 });
  const dark = new T.MeshStandardMaterial({ color: "#121415", metalness: 0, roughness: 0.62 });
  const well = new T.MeshBasicMaterial({ color: "#060707" }), line = new T.MeshBasicMaterial({ color: "#8b9091" });
  const add = (to, geo, mat, x = 0, y = 0, z = 0) => { const o = new T.Mesh(geo, mat); o.position.set(x, y, z); to.add(o); return o; };
  const lay = (geo, mat, z, lift) => { add(g, geo, mat, 0, UP + lift, z).rotation.x = -Math.PI / 2; };

  const base = slab(W, D, 0.18, BASE, 0.035, 8); base.rotateX(-Math.PI / 2); add(g, base, metal);
  const keys = keyboard(dark), keysZ = -D / 2 + 0.22 + keys.h / 2, padZ = keysZ + keys.h / 2 + 0.09 + 0.63;
  lay(face(keys.w + 0.035, keys.h + 0.035, 0.06), well, keysZ, 0.0012);
  keys.group.position.set(0, UP + 0.008, keysZ); g.add(keys.group);
  lay(face(2.162, 1.272, 0.076), line, padZ, 0.001); lay(face(2.15, 1.26, 0.07), pad, padZ, 0.002);

  const hinge = new T.CylinderGeometry(0.036, 0.036, W * 0.8, 24); hinge.rotateZ(Math.PI / 2);
  lid.position.set(0, UP + LID / 2 + 0.008, -D / 2 + 0.035); g.add(lid); add(lid, hinge, dark);
  add(lid, slab(W, D, 0.18, LID, 0.022, 6), metal, 0, D / 2);
  add(lid, slab(W - 0.05, D - 0.05, 0.158, 0.012, 0.004, 3), glass, 0, D / 2, LID / 2 - 0.002);
  const screen = add(lid, new T.PlaneGeometry(SHOW.w, SHOW.h), new T.ShaderMaterial({
    toneMapped: false, uniforms: { map: { value: picture }, lit: { value: 0 }, rect: { value: ALL }, raw: { value: 0 } },
    vertexShader: "varying vec2 v; void main(){ v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    fragmentShader: `uniform sampler2D map; uniform float lit, raw; uniform vec4 rect; varying vec2 v; ${PART}
      void main(){ gl_FragColor = vec4(part(map, rect, v, raw) * lit, 1.);
        #include <colorspace_fragment>
      }`,
  }), 0, D - 0.115 - 0.12 - SHOW.h / 2, LID / 2 + 0.0055);
  add(lid, face(W - 0.06, D - 0.06, 0.153), gloss, 0, D / 2, LID / 2 + 0.008).renderOrder = 3;

  return {
    group: g,
    open: (u) => { lid.rotation.x = Math.PI / 2 - u * 1.9; },
    show: (map, rect = ALL, raw = false) => { const u = screen.material.uniforms; u.map.value = map; u.rect.value = rect; u.raw.value = +raw; },
    light: (v) => { screen.material.uniforms.lit.value = v; },
  };
}
