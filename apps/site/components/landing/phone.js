import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/*
 * A phone built to the outline of a real one: 72 x 152.8 x 8.5 mm, with the display, bezel, camera and buttons
 * where they really are. One unit is 1000 px of its 1080 x 2424 display.
 */
export const BODY = { w: 1.19, h: 2.531, d: 0.14 };
export const SCREEN = { w: 1.08, h: 2.424 };
const RADIUS = 0.2;
const FRONT = BODY.d / 2;

/** A rounded rectangle whose corners ease into the sides, as machined ones do, instead of starting abruptly. */
function outline(w, h, r) {
  const e = r * 1.175, c = e * 0.332, x = w / 2, y = h / 2, s = new T.Shape();
  s.moveTo(-x + e, -y);
  s.lineTo(x - e, -y); s.bezierCurveTo(x - c, -y, x, -y + c, x, -y + e);
  s.lineTo(x, y - e); s.bezierCurveTo(x, y - c, x - c, y, x - e, y);
  s.lineTo(-x + e, y); s.bezierCurveTo(-x + c, y, -x, y - c, -x, y - e);
  s.lineTo(-x, -y + e); s.bezierCurveTo(-x, -y + c, -x + c, -y, -x + e, -y);
  return s;
}

/** The outline given thickness, with softly rounded edges and smooth shading round the corners. */
export function slab(w, h, r, depth, edge, segments = 6, round = 40) {
  const g = new T.ExtrudeGeometry(outline(w, h, r), { depth: depth - edge * 2, bevelEnabled: true, bevelSize: edge, bevelOffset: -edge, bevelThickness: edge, bevelSegments: segments, curveSegments: round });
  g.translate(0, 0, -(depth - edge * 2) / 2);
  return toCreasedNormals(g, 0.6);
}

/** A flat face cut to the outline, its picture filling it edge to edge. */
export function face(w, h, r) {
  const g = new T.ShapeGeometry(outline(w, h, r), 40), p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, p.getY(i) / h + 0.5);
  return g;
}

let parts; // one set for every device; forgotten when the stage closes
export const forgetParts = () => { parts = undefined; };
export function shared(env) {
  if (parts) return parts;
  const metal = new T.MeshPhysicalMaterial({ color: "#6d7274", metalness: 1, roughness: 0.27, clearcoat: 0.25, clearcoatRoughness: 0.3 });
  const band = new T.MeshStandardMaterial({ color: "#3b3f40", metalness: 0.2, roughness: 0.55 });
  const glass = new T.MeshPhysicalMaterial({ color: "#020303", roughness: 0.04, metalness: 0 });
  // The lens: black rings round a faint blue coating.
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const x = c.getContext("2d");
  const disc = (r, fill, dx = 0, dy = 0) => { x.fillStyle = fill; x.beginPath(); x.arc(128 + dx, 128 + dy, r, 0, 7); x.fill(); };
  disc(128, "#000"); disc(92, "#0b0c0e"); disc(78, "#030304"); disc(58, "#0c0e13");
  const coat = x.createRadialGradient(118, 112, 4, 128, 128, 42); coat.addColorStop(0, "#3a4f8c"); coat.addColorStop(0.45, "#16204a"); coat.addColorStop(1, "#04050a");
  disc(42, coat); disc(5, "rgba(255,255,255,.75)", -13, -15);
  const lens = new T.CanvasTexture(c); lens.colorSpace = T.SRGBColorSpace; lens.anisotropy = 8;
  // Glass mirrors the studio only faintly. The screen's share is added after gamma, so a quarter of it there matches
  // a twentieth of the light on the bezel, and a dark screen stays black and seamless.
  const gloss = new T.MeshPhysicalMaterial({ color: "#000", roughness: 0.04, metalness: 0, transparent: true, opacity: 0.25, blending: T.AdditiveBlending, depthWrite: false });
  glass.envMap = gloss.envMap = env; glass.envMapIntensity = 0.05;
  parts = {
    metal, band, glass,
    lens: new T.MeshBasicMaterial({ map: lens, toneMapped: false }),
    gloss, // only what the glass reflects, added over the lit picture
    frameG: slab(BODY.w, BODY.h, RADIUS, BODY.d, 0.03, 10),
    frontG: slab(BODY.w - 0.04, BODY.h - 0.04, RADIUS - 0.02, 0.02, 0.008),
    screenG: face(SCREEN.w, SCREEN.h, RADIUS - 0.055),
    lensG: new T.CircleGeometry(0.041, 48),
    slitG: new T.PlaneGeometry(0.34, 0.006),
    powerG: new RoundedBoxGeometry(0.03, 0.197, 0.048, 6, 0.012),
    volumeG: new RoundedBoxGeometry(0.03, 0.363, 0.048, 6, 0.012),
    bandG: slab(0.06, BODY.d + 0.0008, 0.03, 0.024, 0.001, 1),
  };
  return parts;
}

/** The whole of a picture, as [left, bottom, width, height]. */
export const ALL = new T.Vector4(0, 0, 1, 1);
/** Reads one part of a picture. Video frames arrive undecoded (`raw`), unlike pictures. */
export const PART = `vec3 part(sampler2D m, vec4 r, vec2 at, float raw){ vec4 c = texture2D(m, r.xy + clamp(at, 0., 1.) * r.zw); return raw > .5 ? sRGBTransferEOTF(c).rgb : c.rgb; }`;

/** One phone. `show(a, b, slide, rect, raw)` lights its screen with that part of picture a, and slides b in over it. `light(v)` dims it. */
export function makePhone(env) {
  const m = shared(env), g = new T.Group();
  const add = (geo, mat, x = 0, y = 0, z = 0) => { const o = new T.Mesh(geo, mat); o.position.set(x, y, z); g.add(o); return o; };
  const fromTop = (px) => BODY.h / 2 - px / 1000;

  add(m.frameG, m.metal);
  add(m.frontG, m.glass, 0, 0, FRONT - 0.0065);
  add(m.slitG, new T.MeshBasicMaterial({ color: "#17191a" }), 0, fromTop(34), FRONT + 0.0037);
  const lit = add(m.screenG, new T.ShaderMaterial({
    toneMapped: false, uniforms: { a: { value: null }, b: { value: null }, slide: { value: 0 }, rect: { value: ALL }, raw: { value: 0 }, lit: { value: 1 } },
    vertexShader: "varying vec2 v; void main(){ v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    // The next screen slides in from the right over the one before, which drifts left and dims, as Android does it.
    fragmentShader: `uniform sampler2D a, b; uniform float slide, raw, lit; uniform vec4 rect; varying vec2 v; ${PART}
      void main(){
        vec3 was = part(a, rect, vec2(v.x + slide * .25, v.y), raw) * (1. - slide * .45), now = texture2D(b, vec2(v.x - 1. + slide, v.y)).rgb;
        gl_FragColor = vec4((v.x > 1. - slide ? now : was) * lit, 1.);
        #include <colorspace_fragment>
      }`,
  }), 0, 0, FRONT + 0.0045);
  add(m.lensG, m.lens, 0, SCREEN.h / 2 - 0.0855, FRONT + 0.0062).renderOrder = 2;
  add(m.screenG, m.gloss, 0, 0, FRONT + 0.0068).renderOrder = 3;

  add(m.powerG, m.metal, BODY.w / 2 - 0.007, fromTop(787));
  add(m.volumeG, m.metal, BODY.w / 2 - 0.007, fromTop(1182));
  // The plastic breaks that let the radio out.
  for (const side of [-1, 1]) for (const y of [406, 2125]) add(m.bandG, m.band, side * (BODY.w / 2 - 0.0296), fromTop(y)).rotation.set(Math.PI / 2, 0, 0);

  const show = (a, b = a, slide = 0, rect = ALL, raw = false) => { const u = lit.material.uniforms; u.a.value = a; u.b.value = b; u.slide.value = slide; u.rect.value = rect; u.raw.value = +raw; };
  const light = (v) => { lit.material.uniforms.lit.value = v; };
  return { group: g, show, light, glassZ: FRONT + 0.0045 };
}

/** The studio the metal and glass reflect: a bright room, tall soft lights either side and dark cards for crisp edges. */
export function studio(renderer) {
  const s = new T.Scene();
  const card = (w, h, x, y, z, v) => { const o = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(v, v, v), side: T.DoubleSide })); o.position.set(x, y, z); o.lookAt(0, 0, 0); s.add(o); };
  s.background = new T.Color(0.32, 0.34, 0.34);
  card(5, 14, -9, 1, 4, 5); card(2.2, 14, 9, 2, 1.5, 7); card(12, 5, 0, 10, 1, 4); // soft lights
  card(3, 16, -7, 0, -7, 0.02); card(4, 16, 8, 0, 7, 0.02); card(14, 4, 0, -9, 0, 0.12); // dark cards, floor
  const p = new T.PMREMGenerator(renderer), env = p.fromScene(s, 0.015).texture;
  p.dispose();
  return env;
}
