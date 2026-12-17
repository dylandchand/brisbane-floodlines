// People on the CBD's footpaths (illustrative). Near the viewer only (walking, or the map camera within 450 m of
// what it looks at), up to a cap, one instanced mesh of simple low-poly figures posed in the vertex shader.
//
// Where they walk: the footpath field of the street layout (streets.webp G: distance inside the footpath, which
// runs from the kerb to the building line, and covers malls, plazas and park paths). Within 9 m of a kerb a
// walker follows it at a preferred distance (each their own, 0.9–3.1 m back, closer where the footpath is
// narrow), so footpaths fill in two loose streams and corners are walked round; farther from a kerb (the mall,
// South Bank, park paths) they keep a heading toward a long clear run of footpath, mostly onward, and pick
// another when the way closes or after 15–55 s.
// Crossing: walking past the end of a mapped crossing (features.json), about half cross. At signals they wait at
// the kerb for the walking man (the same cycle the lanterns show, streetlife.js `walkState`), at zebras until no
// moving car is within 20 m, then walk straight over.
// Standing still: some wait at bus stops (standing, or on the shelter's bench) and sit on benches (footpath.json).
// How many: per m² of footpath round the viewer, by the hour of the flood's own clock (a made-up weekday curve
// with a lunchtime peak, lower at weekends) and fewer as the river rises (a fifth of normal from 3.4 m at the
// City gauge). People leave and arrive out of sight, except on a jump (first in view, a scrub, a flight).
// Water: most people turn back at any water over the footpath (3 cm); about a quarter wade on through shallow water
// (to 15 cm over the footpath, which stands 15 cm over the road), slowly and with short steps. Seeing water too deep
// for them ahead, a walker turns back, and about a third stop at the edge for a while to look. Nobody crosses a
// flooded road.
// Doors: people come out of buildings' front doors (buildings.json `door`) and shop doors (every second 4 m bay of a
// shopfront, where the facade shader draws one), and now and then go in at one they pass, or stop at a shop window
// for a while. Groups: about a quarter walk in twos or threes side by side at one pace (single file where the
// footpath is narrow), and go in, cross and turn back together. Pace: each their own, slower in groups and pushing
// a pram, drifting over a walk. Carried: bags, shopping bags, backpacks, a few prams, and umbrellas up while it
// rains (the model's rain or the weather record's, world/weather.js), drawn as parts of the one figure mesh that show only for those who carry them.
// Decorative: the model never sees them.
import { sendFirst } from "../render/upload.js";
import * as THREE from "three/webgpu";
import { attribute, vec3, float, sin, cos, max, abs, mix, step, clamp, fract, varying, Fn, positionLocal, instancedDynamicBufferAttribute } from "three/tsl";
import { S, KIND } from "../sim/solver.js";
import { camera, controls, quality, isLite } from "../render/engine.js";
import { cellAt } from "./layout.js";
import { standAt } from "./kerb.js";
import { city } from "./city.js";
import { walkState } from "./streetlife.js";
import { carNear } from "./traffic.js";
import { deckOver } from "./bridges.js";
import { plazaSolids } from "./footpath.js";
import { southbankSolids } from "./southbank.js";
import { drawnRain } from "./weather.js";

const DRY = 0.03, WADE = 0.15;               // m of water over the footpath: most turn back at DRY, waders at WADE
const STRIDE = 24;                           // floats per instance in the pose buffer
const KNEE = 0.49, HIP = 0.92, SHOULDER = 1.44, SEAT = 0.53;   // m, on a 1.75 m figure
const SHOW = 450;                            // m: the map camera farther than this from its target shows nobody
const DRAW = 320;                            // m from the camera: people farther off aren't drawn
let FINE = 25; const FINE_CAP = 160;              // m from the camera: drawn with the finer figure (desktop), at most this many
const LITE = 0.35;                           // the lite render level keeps this share of the cap
export function setFinePeople(m) { FINE = m; }   // film mode: the finer figure farther out
const FOOT = 1 / 10;                         // people per m² of footpath at the busiest hour, before the cap
const BK = 25;                               // m: spawn buckets
const WALK = 0, APPROACH = 1, WAIT = 2, CROSS = 3, LOOK = 4, EXIT = 5, ENTER = 6, BROWSE = 7, FOLLOW = 8, MODES = 9;
// Share of the day's busiest footfall by hour (Brisbane time): a made-up CBD weekday, busiest at lunch.
const HOURS = [0.06, 0.04, 0.03, 0.02, 0.02, 0.04, 0.12, 0.45, 0.85, 0.55, 0.5, 0.65, 1, 0.95, 0.6, 0.55, 0.7, 0.9, 0.6, 0.4, 0.35, 0.3, 0.2, 0.1];

let mesh = null, data = null, fineMesh = null, fineData = null, F = null, CL = null, clFor = null, Wd = 0, Hd = 0, NBx = 0, NBz = 0, off = null, idx = null, MAXB = 1;
let xb = null, spots = [], people = [], pool = [], MAXW = 0, doors = [], DB = null, doorsNear = [];
let frame = 0, clock = null, lastClock = null, wasOn = false, focus = null, area = null, share = 0, wetClock = 0;
const stats = { walkers: 0, want: 0, drawn: 0, ms: 0 };
const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), sph = new THREE.Sphere();

// The flood's clock (ms), or null without one.
export const setPeopleClock = ms => { clock = ms; };

// ---------- the fields (1 m texels, bilinear) ----------
function samp(a, x, z, out = 0) {
  const u = x + Wd / 2 - 0.5, v = z + Hd / 2 - 0.5, i = Math.floor(u), j = Math.floor(v);
  if (i < 0 || j < 0 || i >= Wd - 1 || j >= Hd - 1) return out;
  const fx = u - i, fy = v - j, p = j * Wd + i;
  const a0 = a[p] + (a[p + 1] - a[p]) * fx, a1 = a[p + Wd] + (a[p + Wd + 1] - a[p + Wd]) * fx;
  return a0 + (a1 - a0) * fy;
}
const K = (x, z) => samp(F.r, x, z) / 255 * 16 - 4;      // behind the kerb line (negative on the road)
// How far inside the footpath (negative off it; streets.webp G is the signed distance to its edge, negative
// inside). The footpath never covers the carriageway, so people cross a road only by the crossing rules below.
// It does run on under buildings (they hide it), so it is cut back to 0.35 m clear of their walls.
const B = (x, z) => samp(CL, x, z) / 10;                   // clear of buildings (m, to 25)
// Nor under a road deck too low to stand under (a ramp's foot on its fill, where the street layout's footpath runs
// on beside where the carriageway it doesn't know about lies): cached per 2 m square.
let lowDecks = new Map();
function lowDeck(x, z) {
  const key = Math.floor(x / 2) * 65536 + Math.floor(z / 2);
  let v = lowDecks.get(key);
  if (v === undefined) { v = deckOver(x, z) - standAt(x, z) < 2.4; lowDecks.set(key, v); }
  return v;
}
const G = (x, z) => lowDeck(x, z) ? -1 : Math.min(4 - samp(F.g, x, z, 255) / 255 * 8, B(x, z) - 0.35);
// Water over the drawn surface: the footpath stands 15 cm over the model's ground near a kerb.
function wetAt(x, z) {
  const c = cellAt(x, z);
  return c < 0 || !S.h ? 0 : S.h[c] - (K(x, z) > 0 ? 0.15 : 0);
}

// ---------- the figure: one mesh, every part tagged (colour slot, leg side, shin, arm side; and forearm) ----------
// Rounded parts: lathed torso, hips and limbs (thigh and calf swell, wrist and ankle narrow), shoulder caps, hands,
// a head narrowing to the jaw. Faces +z. Three builds: `level` 2 for figures near the camera (finer, with a nose,
// ears, shaded eyes and brows, thumbs and soles), 1 for the rest, 0 on phones (coarse, the fewest triangles).
// Slots (colour, and what shows): 0 top, 1 trousers, 2 skin, 3 hair cap, 4 shoes, 5 lower leg (trousers, or skin in
// shorts), 6 bag, 7 backpack, 8 umbrella, 9 its shaft, 10 pram body, 11 pram frame, 12 lower arm (the top's colour
// in long sleeves, else skin), 13 eye shade, 14 collar, 15 long hair, 16 tied hair, 17 hat, 18 hem or belt, 19 sole,
// 20 brows.
const ELBOW = 1.13, ARM_X = 0.218;
function figure(level) {
  const parts = [], low = level === 0, fine = level === 2;
  const seg = [4, 8, 12][level], segT = [6, 10, 16][level];
  const add = (g, slot, leg = 0, shin = 0, arm = 0, fore = 0) => {
    g = g.index ? g.toNonIndexed() : g;
    if (g.attributes.uv) g.deleteAttribute("uv");
    const n = g.attributes.position.count, rig = new Float32Array(n * 4), f = new Float32Array(n).fill(fore);
    for (let k = 0; k < n; k++) rig.set([slot, leg, shin, arm], k * 4);
    g.setAttribute("rig", new THREE.BufferAttribute(rig, 4));
    g.setAttribute("fore", new THREE.BufferAttribute(f, 1));
    parts.push(g);
  };
  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  // A solid of revolution from [radius, y] pairs, squashed front to back by sz. On phones every other point between
  // the end caps and their rims is dropped, and spheres are coarse: the low tier keeps about the old box figure's cost.
  const thin = pts => low && pts.length > 5 ? pts.filter((p, i) => i < 2 || i > pts.length - 3 || i === pts.length >> 1) : pts;
  const lathe = (pts, sz = 1, s = seg) => new THREE.LatheGeometry(thin(pts).map(([r, y]) => new THREE.Vector2(r, y)), s).scale(1, 1, sz);
  const ell = (rx, ry, rz, x, y, z, w = low ? 5 : seg + 2, h = low ? 3 : Math.max(4, seg)) => new THREE.SphereGeometry(1, w, h).scale(rx, ry, rz).translate(x, y, z);
  for (const s of [1, -1]) {
    const x = 0.092 * s;
    // A shoe: a long rounded toe-box, flat underneath, and on the near figure a sole band round its foot.
    const shoe = ell(0.052, 0.05, 0.125, x, 0.045, 0.045), sp = shoe.attributes.position;
    for (let k = 0; k < sp.count; k++) sp.setY(k, Math.max(0.006, sp.getY(k)));
    shoe.computeVertexNormals();
    add(shoe, 4, s, 1);
    if (fine) add(ell(0.055, 0.012, 0.13, x, 0.013, 0.045), 19, s, 1);
    add(lathe([[0.001, 0.07], [0.04, 0.075], [0.046, 0.16], [0.056, 0.3], [0.053, 0.42], [0.05, 0.495], [0.001, 0.5]], 1.05).translate(x, 0, -0.004), 5, s, 1);   // calf
    if (!low) add(ell(0.052, 0.05, 0.055, x, 0.49, 0.004), 5, s);     // knee
    add(lathe([[0.001, 0.48], [0.054, 0.49], [0.064, 0.62], [0.001, 0.63]], 1.05).translate(x, 0, 0), 5, s);   // above the knee (skin in shorts)
    add(lathe([[0.001, 0.6], [0.071, 0.605], [0.076, 0.75], [0.082, 0.88], [0.07, 0.95], [0.001, 0.96]], 1.05).translate(x, 0, 0), 1, s);   // thigh, its hem standing proud
  }
  add(lathe([[0.001, 0.825], [0.07, 0.84], [0.148, 0.9], [0.166, 0.98], [0.158, 1.05], [0.001, 1.06]], 0.64, segT), 1);   // hips and seat
  add(lathe([[0.152, 1.0], [0.158, 1.08], [0.168, 1.18], [0.186, 1.3], [0.194, 1.375], [0.182, 1.43], [0.14, 1.478], [0.085, 1.51], [0.001, 1.53]], 0.6, segT), 0);   // torso
  if (!low) add(lathe([[0.157, 0.99], [0.164, 1.0], [0.164, 1.04], [0.157, 1.05]], 0.62, segT), 18);   // hem or belt
  if (!low) add(lathe([[0.054, 1.5], [0.068, 1.515], [0.064, 1.545], [0.05, 1.552]], 0.9, segT), 14);   // collar
  add(new THREE.CylinderGeometry(0.046, 0.052, 0.09, seg, 1, true).translate(0, 1.55, 0), 2);   // neck
  // Head: an egg narrowing to the jaw, a touch forward of the neck.
  const head = new THREE.SphereGeometry(1, fine ? 16 : low ? 6 : 10, fine ? 12 : low ? 4 : 8), hp = head.attributes.position;
  for (let k = 0; k < hp.count; k++) {
    const y = hp.getY(k), jaw = 1 - 0.2 * Math.max(0, -y) ** 1.5, back = hp.getZ(k) < 0 ? 1.04 : 1;
    hp.setXYZ(k, hp.getX(k) * 0.078 * jaw, y * 0.113 + 1.655, hp.getZ(k) * 0.098 * back + 0.008);
  }
  head.computeVertexNormals();
  add(head, 2);
  if (!low) for (const s of [1, -1]) add(ell(0.011, 0.028, 0.019, 0.077 * s, 1.652, -0.004, 6, 4), 2);   // ears
  if (fine) {
    add(ell(0.011, 0.024, 0.017, 0, 1.643, 0.1, 6, 4), 2);                                         // nose
    for (const s of [1, -1]) {
      add(ell(0.017, 0.009, 0.006, 0.03 * s, 1.672, 0.094, 8, 4), 13);                           // eye shade
      add(ell(0.02, 0.0045, 0.006, 0.031 * s, 1.69, 0.093, 6, 3), 20);                           // brow
    }
  }
  // Hair: a cap over the crown, its front edge at the hairline and its back at the nape; long hair to the shoulders
  // behind the face; a ponytail; or a sun hat. Each shows only on those who have it (see the material).
  add(new THREE.SphereGeometry(1, fine ? 16 : low ? 6 : 10, fine ? 8 : low ? 3 : 5, 0, Math.PI * 2, 0, Math.PI * 0.5).rotateX(-0.4).scale(0.085, 0.121, 0.106).translate(0, 1.66, 0.006), 3);
  add(lathe([[0.001, 1.778], [0.05, 1.774], [0.088, 1.745], [0.1, 1.7], [0.1, 1.64], [0.095, 1.56], [0.088, 1.47], [0.055, 1.44], [0.001, 1.44]], 1.02, low ? 5 : seg + 2).translate(0, 0, -0.03), 15);
  add(ell(0.032, 0.075, 0.034, 0, 1.6, -0.118, low ? 4 : 6, low ? 3 : 5), 16);
  if (!low) add(ell(0.024, 0.022, 0.024, 0, 1.672, -0.105, 6, 4), 16);
  add(new THREE.CylinderGeometry(0.088, 0.097, 0.075, low ? 6 : seg + 2).scale(1, 1, 1.13).translate(0, 1.76, 0.005), 17);   // hat crown
  add(new THREE.CylinderGeometry(0.16, 0.165, 0.012, low ? 6 : seg + 4).scale(1, 1, 1.08).translate(0, 1.722, 0.008), 17);   // and brim
  // Arms, from the shoulder (pivot 1.44) to the hand: a shoulder cap and the upper sleeve in the top's colour, the
  // rest of the upper arm, elbow and forearm by the sleeves, the hand. Forearm and hand bend at the elbow.
  for (const s of [1, -1]) {
    const x = ARM_X * s;
    if (!low) add(ell(0.05, 0.046, 0.057, 0.196 * s, 1.403, 0), 0, 0, 0, s);
    add(lathe([[0.001, 1.28], [0.05, 1.285], [0.05, 1.37], [0.044, 1.425], [0.001, 1.44]]).translate(x, 0, 0), 0, 0, 0, s);   // sleeve
    add(lathe([[0.001, ELBOW - 0.01], [0.041, ELBOW], [0.045, 1.22], [0.046, 1.3], [0.001, 1.31]]).translate(x, 0, 0), 12, 0, 0, s);
    if (!low) add(ell(0.041, 0.04, 0.043, x, ELBOW, 0, seg, 4), 12, 0, 0, s);
    add(lathe([[0.001, 0.86], [0.029, 0.865], [0.037, 1.0], [0.04, ELBOW], [0.001, ELBOW + 0.01]]).translate(x, 0, 0), 12, 0, 0, s, 1);   // forearm
    add(ell(0.023, 0.056, 0.041, x - 0.003 * s, 0.808, 0.008, low ? 4 : seg, low ? 3 : 5), 2, 0, 0, s, 1);              // hand
    if (fine) add(ell(0.011, 0.028, 0.013, x - 0.012 * s, 0.825, 0.042, 6, 4), 2, 0, 0, s, 1);       // thumb
  }
  // Things carried, each its own slot, hidden unless this person has one (see the material): 6 a bag in the left
  // hand (swinging with the arm), 7 a backpack, 8 an umbrella's canopy and 9 its shaft, from the right hand held up in
  // front (the arm turned 0.75 rad forward: the hand at about (0.23, 0.98, 0.42)), 10 a pram's body and 11 its frame
  // and wheels, pushed with both arms forward (0.55 rad: the hands at about y 0.91, z 0.33).
  const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion();
  const rod = (a, b, t, sg = 0) => {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), L = d.length();
    const g = sg ? new THREE.CylinderGeometry(t, t, L, sg) : new THREE.BoxGeometry(t, L, t);
    return g.applyQuaternion(q.setFromUnitVectors(up, d.normalize())).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  };
  add(box(0.08, 0.26, 0.3, -0.26, 0.6, 0.02), 6, 0, 0, -1, 1);            // bag
  add(box(0.02, 0.13, 0.16, -0.245, 0.78, 0.02), 6, 0, 0, -1, 1);          // its handles
  add(box(0.28, 0.38, 0.14, 0, 1.24, -0.17), 7);                            // backpack
  add(new THREE.ConeGeometry(0.52, 0.22, low ? 6 : 10).translate(0.08, 2.06, 0.15), 8);   // umbrella
  add(rod([0.215, 0.96, 0.42], [0.08, 2.17, 0.15], 0.018), 9);
  add(box(0.42, 0.3, 0.64, 0, 0.6, 0.97), 10);                              // pram: bassinet and hood
  add(box(0.44, 0.24, 0.28, 0, 0.84, 0.78), 10);
  add(box(0.52, 0.035, 0.035, 0, 0.89, 0.36), 11);                          // handle, side rails, wheels
  for (const s of [1, -1]) {
    add(rod([0.21 * s, 0.89, 0.36], [0.21 * s, 0.2, 0.8], 0.025), 11);
    add(rod([0.21 * s, 0.2, 0.62], [0.21 * s, 0.2, 1.2], 0.025), 11);
    for (const z of [0.66, 1.18]) add(new THREE.CylinderGeometry(0.11, 0.11, 0.04, low ? 6 : 10).rotateZ(Math.PI / 2).translate(0.23 * s, 0.11, z), 11);
  }
  const g = new THREE.BufferGeometry(), keys = ["position", "normal", "rig", "fore"];
  for (const k of keys) {
    const size = parts[0].attributes[k].itemSize, all = new Float32Array(parts.reduce((a, p) => a + p.attributes[k].count * size, 0));
    let o = 0; for (const p of parts) { all.set(p.attributes[k].array, o); o += p.attributes[k].array.length; }
    g.setAttribute(k, new THREE.BufferAttribute(all, size));
  }
  return g;
}

// Per instance, 24 floats: pose (walk phase, stride 0–1, sitting 0–1, heading), top colour and height scale,
// trouser colour and shorts, skin colour and hair tone, carried (bag: 0 none, 1 bag, 2 shopping bag, 3 backpack;
// umbrella up 0/1; pram 0/1; a tone for their colours), hair and dress (hair style: 0 short, 1 long, 2 tied, 3 bald;
// a hat 1, plus 2 for office dress; short sleeves 0/1; a tone for hat and shoes).
function material(buf) {
  const pose = instancedDynamicBufferAttribute(buf, "vec4", STRIDE, 0), top = instancedDynamicBufferAttribute(buf, "vec4", STRIDE, 4);
  const bot = instancedDynamicBufferAttribute(buf, "vec4", STRIDE, 8), skin = instancedDynamicBufferAttribute(buf, "vec4", STRIDE, 12);
  const ex = instancedDynamicBufferAttribute(buf, "vec4", STRIDE, 16), dress = instancedDynamicBufferAttribute(buf, "vec4", STRIDE, 20);
  const rig = attribute("rig", "vec4"), fore = attribute("fore", "float"), raw = attribute("position", "vec3");
  const inR = (a, b, x) => step(a, x).mul(step(x, b));
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0 });
  const style = dress.x, hat = dress.y.mod(2), office = step(1.5, dress.y), sleeve = dress.z, tone2 = dress.w;
  // The pose: legs swing from the hip (knees bending as each leg comes forward), arms swing against them with the
  // elbows bending more as the arm comes forward; the body drops a little as the legs spread, so the planted foot
  // stays down; sitting folds the thighs forward and the shins down, the forearms onto the lap, and drops the body
  // onto the seat. Worked on the figure's own shape, then added to the instanced position turned and scaled as the
  // instance is.
  mat.positionNode = Fn(() => {
    const ph = pose.x, amp = pose.y, sit = pose.z, hd = pose.w, leg = rig.y, shin = rig.z, arm = rig.w;
    const sw = sin(ph).mul(amp).mul(0.42);
    const hipA = leg.mul(sw).add(abs(leg).mul(sit).mul(-1.5));
    const kneeA = shin.mul(max(leg.mul(cos(ph)).negate(), 0).mul(amp).mul(0.85).add(sit.mul(1.5)));
    // An umbrella holds the right arm up in front; a pram both arms forward, barely moving; a bag pulls its arm straight.
    const swing = arm.mul(sw).mul(-0.75).add(abs(arm).mul(sit).mul(-0.3));
    const umbArm = ex.y.mul(step(0.5, arm)), pramArm = ex.z.mul(abs(arm)), bagArm = inR(0.5, 2.5, ex.x).mul(step(arm, -0.5));
    const armA = mix(mix(swing, float(-0.75), umbArm), sin(ph.mul(2)).mul(0.03).add(-0.55), pramArm);
    const bend = mix(max(swing.negate(), 0).mul(0.6).add(0.16).negate(), float(-1.05), sit)
      .mul(float(1).sub(umbArm).mul(float(1).sub(pramArm)).mul(float(1).sub(bagArm)));
    const rot = (q, y0, a) => { const dy = q.y.sub(y0), c = cos(a), s = sin(a); return vec3(q.x, dy.mul(c).sub(q.z.mul(s)).add(y0), dy.mul(s).add(q.z.mul(c))); };
    let q = rot(raw, KNEE, kneeA);
    q = rot(q, HIP, hipA);
    q = rot(q, ELBOW, bend.mul(fore));
    q = rot(q, SHOULDER, armA);
    q = vec3(q.x, q.y.sub(sit.mul(HIP - SEAT)).sub(float(1).sub(cos(sw)).mul(HIP * 0.85).mul(float(1).sub(sit))), q.z);
    // What isn't carried or worn folds to a point (no area: nothing is drawn).
    const slot = rig.x, bag = ex.x;
    const vis = inR(-1, 2.5, slot).add(inR(2.5, 3.5, slot).mul(step(style, 2.5))).add(inR(3.5, 5.5, slot))
      .add(inR(5.5, 6.5, slot).mul(inR(0.5, 2.5, bag))).add(inR(6.5, 7.5, slot).mul(step(2.5, bag)))
      .add(inR(7.5, 9.5, slot).mul(ex.y)).add(inR(9.5, 11.5, slot).mul(ex.z)).add(inR(11.5, 14.5, slot))
      .add(inR(14.5, 15.5, slot).mul(inR(0.5, 1.5, style))).add(inR(15.5, 16.5, slot).mul(inR(1.5, 2.5, style)))
      .add(inR(16.5, 17.5, slot).mul(hat)).add(inR(17.5, 21, slot));
    q = mix(vec3(0, 1, 0), q, vis);
    const d = q.sub(raw).mul(top.w), c = cos(hd), s = sin(hd);
    return positionLocal.add(vec3(d.x.mul(c).add(d.z.mul(s)), d.y, d.z.mul(c).sub(d.x.mul(s))));
  })();
  // Colours by part, worked out per vertex (every part is one colour) and passed on.
  const slot = rig.x, tone = ex.w, bag = ex.x;
  const hair = mix(mix(mix(vec3(0.012, 0.009, 0.007), vec3(0.09, 0.05, 0.022), clamp(skin.w.mul(2), 0, 1)), vec3(0.42, 0.3, 0.14), clamp(skin.w.mul(2).sub(1), 0, 1)),
    vec3(0.45, 0.44, 0.42), step(0.97, skin.w));                               // the last few grey
  const dark = step(top.x.add(top.y).add(top.z), 0.15);                         // a dark top: a jacket over a white shirt
  const sneaker = step(fract(tone2.mul(7.31)), 0.3);
  const shoe = mix(mix(vec3(0.02, 0.018, 0.016), vec3(0.12, 0.06, 0.03), step(0.65, fract(tone2.mul(3.7)))), vec3(0.7, 0.7, 0.68), sneaker.mul(float(1).sub(office)));
  const bagCol = mix(mix(vec3(0.015, 0.012, 0.01), vec3(0.3, 0.16, 0.07), tone), mix(vec3(0.72, 0.7, 0.64), vec3(0.42, 0.27, 0.13), tone), step(1.5, bag));
  const sel = (k, v) => step(k - 0.5, slot).mul(step(slot, k + 0.5)).mul(v);
  const col = sel(0, top.xyz).add(sel(1, bot.xyz)).add(sel(2, skin.xyz.mul(0.86))).add(sel(3, hair)).add(sel(4, shoe))
    .add(sel(5, mix(bot.xyz, skin.xyz.mul(0.86), bot.w))).add(sel(6, bagCol))
    .add(sel(7, mix(vec3(0.02, 0.024, 0.03), bot.xyz.mul(0.8), tone))).add(sel(8, mix(vec3(0.012, 0.012, 0.014), top.xyz.mul(0.6), step(0.6, tone))))
    .add(sel(9, vec3(0.03, 0.03, 0.03))).add(sel(10, mix(vec3(0.03, 0.035, 0.045), vec3(0.16, 0.17, 0.19), tone))).add(sel(11, vec3(0.02, 0.02, 0.022)))
    .add(sel(12, mix(top.xyz, skin.xyz.mul(0.86), sleeve))).add(sel(13, skin.xyz.mul(0.42)))
    .add(sel(14, mix(top.xyz.mul(0.78), vec3(0.82, 0.83, 0.84), office.mul(dark))))
    .add(sel(15, hair)).add(sel(16, hair)).add(sel(17, mix(vec3(0.62, 0.52, 0.34), mix(vec3(0.03, 0.04, 0.07), vec3(0.85, 0.84, 0.8), step(0.8, tone2)), step(0.45, tone2))))
    .add(sel(18, mix(top.xyz.mul(0.8), vec3(0.03, 0.022, 0.016), office))).add(sel(19, mix(vec3(0.03, 0.028, 0.026), vec3(0.85, 0.85, 0.83), sneaker)))
    .add(sel(20, hair.mul(0.8)));
  mat.colorNode = varying(col);
  return mat;
}

// ---------- looks ----------
const lin = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const TOPS = ["#f2f2ee", "#fbfbf8", "#1c1d22", "#2b3a55", "#8fa7c4", "#c9d6e3", "#5d6b75", "#b23a3a", "#3f6e4e", "#d9c27a", "#e8a0a8", "#7a4f8a", "#d96f32", "#2f8a9c", "#9b9b95", "#c5b59a", "#20242b", "#e6e1d3"].map(lin);
const SHIRT = ["#f2f2ee", "#dfe8f2", "#c4d4e8", "#fbfbf8"].map(lin);
const BOTS = ["#1b1c20", "#2a3242", "#34496a", "#4f5f7d", "#6b6b66", "#a8957a", "#2e2a26", "#d8d2c4", "#3d3f44"].map(lin);
const SKIN = ["#f1c7a5", "#e8b896", "#d6a07a", "#c68a62", "#a26a45", "#7a4a2e", "#5a3520", "#f5d5bd"].map(lin);
const pick = (r, a) => a[Math.floor(r() * a.length) % a.length];
// 20 floats: top rgb, height scale, trousers rgb, shorts, skin rgb, hair tone, then what they carry: bag (0 none,
// 1 a bag, 2 a shopping bag, 3 a backpack), an umbrella for the rain (1, or 0: they get wet), a pram (walkers only;
// `pram` gives the share), a tone for those things' colours; then hair style (0 short, 1 long, 2 tied, 3 bald), hat
// (1) plus 2 in office dress, short sleeves (1; most, in a Brisbane summer), a tone for hat and shoes.
function look(r, pram = 0) {
  const kid = r() < 0.06, office = !kid && r() < 0.28;
  const s = kid ? 0.6 + r() * 0.17 : 0.88 + r() * 0.2;
  const jacket = office && r() < 0.25;
  const top = office ? (jacket ? lin("#22262e") : pick(r, SHIRT)) : pick(r, TOPS);
  const bot = office ? pick(r, [BOTS[0], BOTS[1], BOTS[8], BOTS[4]]) : pick(r, BOTS);
  const shorts = !office && r() < (kid ? 0.7 : 0.33) ? 1 : 0;
  const hair = kid ? r() * 0.9 : r(), b = r();
  const bag = kid ? (b < 0.3 ? 3 : 0) : office ? (b < 0.3 ? 1 : b < 0.5 ? 3 : 0) : b < 0.16 ? 1 : b < 0.28 ? 2 : b < 0.38 ? 3 : 0;
  const umb = !kid && r() < 0.8 ? 1 : 0, pr = !kid && !office && r() < pram ? 1 : 0, tone = r();
  const h = r(), style = h < 0.42 ? 0 : h < 0.68 ? 1 : h < 0.86 ? 2 : kid ? 0 : 3;
  const hat = !office && r() < 0.1 ? 1 : 0, sleeves = jacket ? 0 : r() < (office ? 0.3 : 0.85) ? 1 : 0;
  return Float32Array.of(...top, s, ...bot, shorts, ...pick(r, SKIN), hair, bag, umb, pr, tone, style, hat + (office ? 2 : 0), sleeves, r());
}
const KID = 0.78;                            // height scale under which a figure is a child

// ---------- building ----------
export function buildPeople(scene) {
  for (const m of [mesh, fineMesh]) if (m) { scene.remove(m); m.geometry.dispose(); m.material.dispose(); }
  mesh = fineMesh = null;
  people = []; pool = []; spots = []; doors = []; DB = null; doorsNear = []; wasOn = false; focus = null; area = null; F = null;
  const d = city.data;
  if (S.scene !== "cbd" || !d?.kerb?.g || !d.meta) return;
  F = d.kerb; Wd = d.meta.width; Hd = d.meta.height;
  // Clear of buildings and of the malls' and squares' furniture (kiosks, planters, café tables, the stage, beds).
  if (clFor !== d.buildings) { CL = clearance([...(d.buildings || []), ...[...plazaSolids(d.footpath), ...southbankSolids()].map(r => ({ rings: [r] }))]); clFor = d.buildings; lowDecks = new Map(); }
  const low = quality === "low";
  MAXW = low ? 180 : 700;
  // Where people can be put: footpath texels every 2 m, at least half a metre in, off the rails and the river.
  NBx = Math.ceil(Wd / BK); NBz = Math.ceil(Hd / BK);
  const cnt = new Int32Array(NBx * NBz + 1), okAt = new Uint8Array(Math.ceil(Wd / 2) * Math.ceil(Hd / 2)), g0 = (4 - 0.5) / 8 * 255;
  let n = 0;
  for (let j = 0, m = 0; j < Hd; j += 2) for (let i = 0; i < Wd; i += 2, m++) {
    const p = j * Wd + i;
    if (F.g[p] > g0 || CL[p] < 9 || F.b[p] <= 20) continue;
    const c = cellAt(i + 0.5 - Wd / 2, j + 0.5 - Hd / 2);
    if (c < 0 || S.kind[c] === KIND.CHANNEL) continue;
    okAt[m] = 1; cnt[Math.floor(j / BK) * NBx + Math.floor(i / BK)]++; n++;
  }
  off = new Int32Array(NBx * NBz + 1); idx = new Int32Array(n);
  for (let b = 0; b < NBx * NBz; b++) off[b + 1] = off[b] + cnt[b];
  MAXB = Math.max(1, ...cnt);
  const fill = off.slice();
  for (let j = 0, m = 0; j < Hd; j += 2) for (let i = 0; i < Wd; i += 2, m++) if (okAt[m]) idx[fill[Math.floor(j / BK) * NBx + Math.floor(i / BK)]++] = j * Wd + i;

  // Crossings: a waiting spot 0.7 m behind each kerb, the walking man's cycle where a pedestrian lantern stands
  // within 6 m of either end.
  const lanterns = [];
  for (const s of d.footpath?.signals || []) for (let k = 5; k < s.length; k += 5) if (s[k] === 3) lanterns.push([s[0] - Wd / 2, s[1] - Hd / 2, s[k + 3], s[k + 4]]);
  xb = new Map();
  (d.features?.crossings || []).forEach(([lx, ly, dx, dy, k, kind], id) => {
    const L = Math.hypot(dx, dy) || 1, tx = dx / L, tz = dy / L, c = { id, x: lx - Wd / 2, z: ly - Hd / 2, tx, tz, nx: -tz, nz: tx, r: [0, 0], g: -1, ph: 0 };
    for (const s of [0, 1]) {
      const sg = s ? 1 : -1;
      let r = k / 2 + 0.7;
      while (r < k / 2 + 3 && G(c.x + c.nx * sg * r, c.z + c.nz * sg * r) < 0.2) r += 0.25;    // onto the footpath
      c.r[s] = r;
    }
    if (kind === 2) {
      let best = 36;
      for (const [x, z, g, ph] of lanterns) for (const s of [0, 1]) {
        const sg = s ? 1 : -1, e = (x - c.x - c.nx * sg * c.r[s]) ** 2 + (z - c.z - c.nz * sg * c.r[s]) ** 2;
        if (e < best) { best = e; c.g = g; c.ph = ph; }
      }
    }
    for (const s of [0, 1]) {
      const sg = s ? 1 : -1, ex = c.x + c.nx * sg * c.r[s], ez = c.z + c.nz * sg * c.r[s];
      if (G(ex, ez) < 0.2) continue;                                  // this end isn't on a footpath: not from here
      const key = Math.floor(ex / 20) * 4096 + Math.floor(ez / 20);
      (xb.get(key) || xb.set(key, []).get(key)).push([c, s, ex, ez]);
    }
  });

  // Standing and sitting spots: bus stops (the shelter's bench, and a few standing by the pole) and benches.
  const r = mulberry(7);
  const spot = (x, z, h, sit, w) => spots.push({ x, z, h, sit, w, roll: r(), look: look(r), y: standAt(x, z), dry: true, phase: 0, amp: 0 });
  for (const [lx, ly, ux, uy, shelter] of d.footpath?.stops || []) {
    const x = lx - Wd / 2, z = ly - Hd / 2, h = Math.atan2(ux, uy), cs = Math.cos(h), sn = Math.sin(h);
    const at = (a, c) => [x + a * cs + c * sn, z - a * sn + c * cs];
    if (shelter) for (const [a, w] of [[-0.2, 0.55], [0.55, 0.3], [1.15, 0.25]]) spot(...at(a, -0.66), h, 1, w);
    for (const [a, c, w] of [[2.6, 0.3, 0.45], [-2.7, 0.6, 0.35], [3.4, 0.8, 0.25], [-1.2, 1.0, 0.25]]) spot(...at(a, c), h + (r() - 0.5) * 1.4, 0, w);
  }
  for (const [lx, ly, ux, uy, kind] of d.footpath?.furniture || []) {
    if (kind !== 1) continue;
    const x = lx - Wd / 2, z = ly - Hd / 2, h = Math.atan2(-uy, ux), cs = Math.cos(h), sn = Math.sin(h);
    for (const [a, w] of [[-0.45, 0.3], [0.45, 0.16]]) spot(x + a * cs + 0.1 * sn, z - a * sn + 0.1 * cs, h + Math.PI, 1, w);
  }

  // Doors people come out of and go in at: each building's front door (buildings.json `door`: the middle of its wall
  // facing the street, and the outward normal) and, along shopfronts (city.frontage, power 1), every second 4 m bay's
  // door where the facade shader draws it (at 0.21 of each bay, counted along the wall from the world's origin);
  // only those opening onto a footpath.
  DB = new Map();
  const addDoor = (x, z, nx, nz, shop) => {
    if (G(x + nx * 1.6, z + nz * 1.6) < 0.3) return;
    const dr = { id: doors.length, x, z, nx, nz, shop }, key = Math.floor(x / 20) * 4096 + Math.floor(z / 20);
    doors.push(dr); (DB.get(key) || DB.set(key, []).get(key)).push(dr);
  };
  for (const b of d.buildings || []) if (b.door && !b.part && !b.hidden) addDoor(b.door[0] - Wd / 2, b.door[1] - Hd / 2, b.door[2], b.door[3], 0);
  for (const f of city.frontage) {
    if (f.power !== 1) continue;
    const tx = -f.nz, tz = f.nx, ua = f.ax * tx + f.az * tz, ub = f.bx * tx + f.bz * tz, lo = Math.min(ua, ub) + 0.8, hi = Math.max(ua, ub) - 0.8;
    for (let u = Math.ceil((lo - 0.84) / 8) * 8 + 0.84; u <= hi; u += 8) addDoor(f.ax + (u - ua) * tx, f.az + (u - ua) * tz, f.nx, f.nz, 1);
  }

  // Two meshes on desktop: the finer figure within FINE m of the camera, the plainer one beyond; phones one coarse one.
  const make = (level, cap) => {
    const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * STRIDE), STRIDE);
    // Not DynamicDrawUsage: three's WebGPU renderer sends such buffers whole on every draw; updatePeople sends the
    // figures in use (render/upload.js).
    const m = new THREE.InstancedMesh(figure(level), material(buf), cap);
    m.name = level === 2 ? "people-near" : "people";
    m.count = 0; m.frustumCulled = false;
    m.castShadow = !low; m.receiveShadow = true;
    m.visible = false;
    scene.add(m);
    return [m, buf];
  };
  [mesh, data] = make(low ? 0 : 1, MAXW + 400);
  if (!low) [fineMesh, fineData] = make(2, FINE_CAP);
}
// Distance clear of the buildings and plaza furniture (decimetres, to 25 m) on the 1 m texels: outlines filled, then a two-pass
// chamfer (10 straight, 14 diagonal). About a tenth of a second; once per city.
function clearance(bs) {
  const D = new Uint8Array(Wd * Hd).fill(250), xs = [];
  for (const b of bs || []) {
    if (b.open) continue;
    let y0 = Infinity, y1 = -Infinity;
    for (const r of b.rings) for (let k = 1; k < r.length; k += 2) { y0 = Math.min(y0, r[k]); y1 = Math.max(y1, r[k]); }
    for (let j = Math.max(0, Math.floor(y0)); j <= Math.min(Hd - 1, Math.ceil(y1)); j++) {
      const y = j + 0.5; xs.length = 0;
      for (const r of b.rings) for (let k = 0, n = r.length / 2; k < n; k++) {
        const ax = r[2 * k], ay = r[2 * k + 1], c = (k + 1) % n, bx = r[2 * c], by = r[2 * c + 1];
        if ((ay > y) !== (by > y)) xs.push(ax + (bx - ax) * (y - ay) / (by - ay));
      }
      xs.sort((a, c) => a - c);
      for (let k = 0; k + 1 < xs.length; k += 2)
        for (let i = Math.max(0, Math.ceil(xs[k] - 0.5)); i <= Math.min(Wd - 1, Math.floor(xs[k + 1] - 0.5)); i++) D[j * Wd + i] = 0;
    }
  }
  for (let j = 0; j < Hd; j++) for (let i = 0; i < Wd; i++) {
    const p = j * Wd + i; let m = D[p];
    if (!m) continue;
    if (i > 0) m = Math.min(m, D[p - 1] + 10);
    if (j > 0) { m = Math.min(m, D[p - Wd] + 10); if (i > 0) m = Math.min(m, D[p - Wd - 1] + 14); if (i < Wd - 1) m = Math.min(m, D[p - Wd + 1] + 14); }
    D[p] = m;
  }
  for (let j = Hd - 1; j >= 0; j--) for (let i = Wd - 1; i >= 0; i--) {
    const p = j * Wd + i; let m = D[p];
    if (!m) continue;
    if (i < Wd - 1) m = Math.min(m, D[p + 1] + 10);
    if (j < Hd - 1) { m = Math.min(m, D[p + Wd] + 10); if (i < Wd - 1) m = Math.min(m, D[p + Wd + 1] + 14); if (i > 0) m = Math.min(m, D[p + Wd - 1] + 14); }
    D[p] = m;
  }
  return D;
}
function mulberry(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------- how many ----------
function targetShare() {
  let f = 0.7;
  if (clock != null) {
    const d = new Date(clock + 10 * 3600e3), hr = d.getUTCHours() + d.getUTCMinutes() / 60, i = Math.floor(hr) % 24, u = hr - Math.floor(hr);
    f = HOURS[i] * (1 - u) + HOURS[(i + 1) % 24] * u;
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) f *= 0.6;
  }
  const x = Math.max(0, Math.min(1, ((S.stage ?? 0) - 1.8) / 1.6));
  return Math.max(0.02, Math.min(1, f * (1 - 0.8 * x * x * (3 - 2 * x))));
}
// Footpath area (m²) round the focus, from the spawn buckets.
function footArea(fx, fz, R) {
  let a = 0;
  const i0 = Math.max(0, Math.floor((fx - R + Wd / 2) / BK)), i1 = Math.min(NBx - 1, Math.floor((fx + R + Wd / 2) / BK));
  const j0 = Math.max(0, Math.floor((fz - R + Hd / 2) / BK)), j1 = Math.min(NBz - 1, Math.floor((fz + R + Hd / 2) / BK));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const cx = (i + 0.5) * BK - Wd / 2, cz = (j + 0.5) * BK - Hd / 2;
    if ((cx - fx) ** 2 + (cz - fz) ** 2 < R * R) a += (off[j * NBx + i + 1] - off[j * NBx + i]) * 4;
  }
  return a;
}
// In view: within 160 m of the camera and in its frustum.
function seen(x, z) {
  if ((x - camera.position.x) ** 2 + (z - camera.position.z) ** 2 > 160 * 160) return false;
  sph.center.set(x, standAt(x, z) + 0.9, z); sph.radius = 1.2;
  return frustum.intersectsSphere(sph);
}

// A person's own ways: pace, how close to the kerb, how deep they'll wade, what they carry.
function setUp(p, pram) {
  p.look = look(Math.random, pram);
  const kid = p.look[3] < KID;
  p.v = (1.1 + Math.random() * 0.45) * (p.look[14] ? 0.85 : 1); p.pref = 0.9 + Math.random() * 2.2;
  p.lim = !kid && !p.look[14] && Math.random() < 0.25 ? WADE : DRY;
  p.seed = Math.random(); p.vk = 1; p.stride = 1; p.sp = 0; p.wading = false;
  p.goal = null; p.goalT = 0; p.cool = 0; p.mode = WALK; p.timer = 0; p.next = Math.random() * 0.4;
  p.phase = Math.random() * 6.3; p.amp = 1; p.flee = 0; p.sit = 0; p.lastX = -1; p.lastDoor = -1; p.wetFor = 0; p.looked = false;
  p.gone = false; p.inside = false; p.lead = null; p.fol = [];
}
// Along the kerb, either way.
function kerbHeading(p) {
  const x = p.x, z = p.z;
  if (K(x, z) < 9) { const gx = K(x + 0.6, z) - K(x - 0.6, z), gz = K(x, z + 0.6) - K(x, z - 0.6); p.h = Math.atan2(-gz, gx) + (Math.random() < 0.5 ? Math.PI : 0); }
}
const putAt = (p, x, z) => { p.x = x; p.z = z; p.y = standAt(x, z); p.yx = x; p.yz = z; };

// A walker put on the footpath round the focus (out of sight unless `anywhere`), or, now and then, coming out of a
// door near the focus (in sight or not).
function spawn(p, anywhere) {
  const wasIn = p.inside;                                             // one who went in is matched by one coming out
  ungroup(p);
  const { x: fx, z: fz, r: R } = focus;
  if (!anywhere && doorsNear.length && Math.random() < (wasIn ? 0.6 : 0.25)) {
    const d = doorsNear[Math.floor(Math.random() * doorsNear.length)];
    if (wetAt(d.x + d.nx * 1.5, d.z + d.nz * 1.5) < DRY * 0.5) {
      setUp(p, 0.03);
      putAt(p, d.x - d.nx * 0.3, d.z - d.nz * 0.3);
      const j = (Math.random() - 0.5) * (d.shop ? 0.6 : 1.4), o = 1.3 + Math.random() * 1.2;
      p.tx = d.x + d.nx * o - d.nz * j; p.tz = d.z + d.nz * o + d.nx * j;
      p.h = Math.atan2(d.nx, d.nz); p.mode = EXIT; p.lastDoor = d.id; p.nxD = d.nx; p.nzD = d.nz;
      return true;
    }
  }
  for (let tries = 0; tries < 40; tries++) {
    const a = Math.random() * Math.PI * 2, rr = R * Math.sqrt(Math.random()), x = fx + Math.cos(a) * rr, z = fz + Math.sin(a) * rr;
    const bi = Math.floor((x + Wd / 2) / BK), bj = Math.floor((z + Hd / 2) / BK);
    if (bi < 0 || bj < 0 || bi >= NBx || bj >= NBz) continue;
    const b = bj * NBx + bi, n = off[b + 1] - off[b];
    if (!n || Math.random() * MAXB > n) continue;                     // as many as the footpath there holds
    const t = idx[off[b] + Math.floor(Math.random() * n)];
    const px = t % Wd + 0.5 - Wd / 2 + (Math.random() - 0.5) * 1.6, pz = Math.floor(t / Wd) + 0.5 - Hd / 2 + (Math.random() - 0.5) * 1.6;
    if ((px - fx) ** 2 + (pz - fz) ** 2 > R * R || G(px, pz) < 0.4 || wetAt(px, pz) > DRY * 0.5) continue;
    if (!anywhere && seen(px, pz)) continue;
    setUp(p, 0.03);
    putAt(p, px, pz);
    p.h = Math.random() * Math.PI * 2;
    kerbHeading(p);
    return true;
  }
  return false;
}

// ---------- groups: a leader and one or two walking beside it ----------
// Out of a group: a follower walks on alone; a leader's followers do.
function ungroup(p) {
  if (p.lead) { const f = p.lead.fol, i = f.indexOf(p); if (i >= 0) f.splice(i, 1); p.lead = null; if (p.mode === FOLLOW) { p.mode = WALK; p.goal = null; } }
  if (p.fol?.length) { for (const f of p.fol) { f.lead = null; if (f.mode === FOLLOW) { f.mode = WALK; f.goal = null; f.h = p.h; } } p.fol = []; }
}
// About a quarter of new walkers bring one or two others (who share their pace and how deep they'll wade).
function addGroup(p, room) {
  if (room < 1 || p.look[14] || Math.random() > 0.27) return 0;
  const n = room > 1 && Math.random() < 0.25 ? 2 : 1;
  p.v = Math.min(p.v, 1.15 + Math.random() * 0.15);
  const fx = Math.sin(p.h), fz = Math.cos(p.h);
  for (let k = 0; k < n; k++) {
    const f = pool.pop() || {};
    setUp(f, 0);
    f.lead = p; f.mode = FOLLOW; f.lim = p.lim; f.v = p.v;
    f.side = n === 1 ? (Math.random() < 0.5 ? -0.62 : 0.62) : (k ? 0.62 : -0.62); f.rank = k + 1;
    f.h = p.h; f.lastDoor = p.lastDoor;
    // Beside the leader; coming out of a door, behind it in the doorway.
    if (p.mode === EXIT) putAt(f, p.x - p.nxD * 0.8 * (k + 1), p.z - p.nzD * 0.8 * (k + 1));
    else putAt(f, p.x + fz * f.side, p.z - fx * f.side);
    p.fol.push(f); people.push(f);
  }
  return n;
}
// A follower each frame: to its place beside the leader (single file behind where the footpath is too narrow),
// at the leader's pace, a little faster to catch up; facing the way the leader faces once there.
function follow(p, dt) {
  const L = p.lead;
  if (!L) { p.mode = WALK; return true; }
  const fx = Math.sin(L.h), fz = Math.cos(L.h);
  let tx = L.x + fz * p.side, tz = L.z - fx * p.side;
  if (L.mode !== CROSS && L.mode !== ENTER && L.mode !== EXIT && G(tx, tz) < 0.25) { tx = L.x - fx * 0.95 * p.rank; tz = L.z - fz * 0.95 * p.rank; }
  const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz), ls = L.sp || 0;
  if (d < 0.06) { turnTo(p, L.h, 3, dt); p.sp = ls; return ls > 0.15; }
  const sp = Math.min(ls * 1.35 + 0.7, ls + d * 1.6), s = Math.min(d, sp * dt);
  p.x += dx / d * s; p.z += dz / d * s;
  turnTo(p, d > 0.5 && ls < 0.2 || d > 1.2 ? Math.atan2(dx, dz) : L.h, 3, dt);
  p.sp = s / Math.max(dt, 1e-3);
  return p.sp > 0.15;
}

// ---------- moving ----------
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
function turnTo(p, ang, rate, dt) { const d = wrap(ang - p.h); p.h += Math.max(-rate * dt, Math.min(rate * dt, d)); }
function stepTo(p, x, z, v, dt) {
  const dx = x - p.x, dz = z - p.z, L = Math.hypot(dx, dz);
  if (L < 0.05) return true;
  turnTo(p, Math.atan2(dx, dz), 4, dt);
  const s = Math.min(L, v * dt * Math.max(0.3, Math.cos(wrap(Math.atan2(dx, dz) - p.h))));
  p.x += dx / L * s; p.z += dz / L * s;
  return L < 0.3;
}
// Open ground (the mall, plazas, park paths): how far the footpath runs clear and dry from (x, z) along a.
function openRun(x, z, a, lim, max = 60) {
  const sx = Math.sin(a), sz = Math.cos(a);
  for (let s = 2; s <= max; s += 2) if (G(x + sx * s, z + sz * s) < 0.3 || wetAt(x + sx * s, z + sz * s) > lim) return s - 2;
  return max;
}
// A heading to keep for a while: a long clear run, mostly onward, now and then back the way they came.
function pickGoal(p) {
  let best = p.h, bw = -1;
  for (let k = 0; k < 16; k++) {
    const a = k * Math.PI / 8 + (Math.random() - 0.5) * 0.3, run = openRun(p.x, p.z, a, p.lim);
    const w = run * (1.4 + Math.cos(wrap(a - p.h))) * (0.5 + Math.random());
    if (w > bw) { bw = w; best = a; }
  }
  p.goal = best; p.goalT = 15 + Math.random() * 40; p.cool = 1.5;
}
// Along the footpath: follow the kerb at the walker's own distance, or on open ground keep a heading, never off
// the footpath.
function walk(p, dt, v) {
  const x = p.x, z = p.z, hx = Math.sin(p.h), hz = Math.cos(p.h), d = K(x, z);
  let ang;
  if (p.flee > 0) { p.flee -= dt; ang = p.h; }                          // out of the water first
  else if (d > -1 && d < 9) {
    let gx = K(x + 0.6, z) - K(x - 0.6, z), gz = K(x, z + 0.6) - K(x, z - 0.6);
    const gl = Math.hypot(gx, gz);
    if (gl > 1e-3) {
      gx /= gl; gz /= gl;
      let tx = -gz, tz = gx;
      if (tx * hx + tz * hz < 0) { tx = -tx; tz = -tz; }
      let want = Math.min(p.pref, d + B(x, z) - 0.8);              // a narrow footpath: between kerb and wall
      want = Math.max(0.6, want);
      const e = Math.max(-0.7, Math.min(0.7, (want - d) * 0.6));
      ang = Math.atan2(tx + gx * e, tz + gz * e);
    } else ang = p.h;
  } else {                                                            // open ground: a heading held, not a drift
    p.cool -= dt; p.goalT -= dt;
    if (p.goal == null || p.goalT <= 0 || (p.cool <= 0 && openRun(x, z, p.goal, p.lim, 6) < 4)) pickGoal(p);
    ang = p.goal + 0.06 * Math.sin(p.phase * 0.11 + p.pref * 3);      // a slight weave about it
  }
  // Keep off the footpath's edge: turn toward the side with more footpath until 1.3 m ahead is on it.
  const ok = a => G(x + Math.sin(a) * 1.3, z + Math.cos(a) * 1.3);
  if (G(x, z) < 0.1) {                                                // off it (a crossing's end, a narrow spot): back on
    const gx = G(x + 0.6, z) - G(x - 0.6, z), gz = G(x, z + 0.6) - G(x, z - 0.6);
    if (gx || gz) ang = Math.atan2(gx, gz);
  } else if (ok(ang) < 0.3) {
    let best = null;
    for (const da of [0.35, 0.7, 1.1, 1.6, 2.2, 2.8]) {
      const a = ok(ang + da), b = ok(ang - da);
      if (Math.max(a, b) >= 0.3) { best = ang + (a >= b ? da : -da); break; }
    }
    ang = best ?? ang + Math.PI;
  }
  turnTo(p, ang, 2.6, dt);
  const nx = x + Math.sin(p.h) * v * dt, nz = z + Math.cos(p.h) * v * dt;
  if (G(nx, nz) < 0.05 && G(x, z) >= 0.05) { p.h += Math.PI * 0.5 * (Math.random() < 0.5 ? 1 : -1); p.goal = null; }   // blocked
  else { p.x = nx; p.z = nz; }
}

// A door within 3 m ahead that they haven't just passed: going in now and then, or stopping at a shop's window.
function nearDoor(p) {
  const kx = Math.floor(p.x / 20), kz = Math.floor(p.z / 20), hx = Math.sin(p.h), hz = Math.cos(p.h);
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const d of DB.get((kx + a) * 4096 + kz + b) || []) {
    const dx = d.x - p.x, dz = d.z - p.z;
    if (d.id !== p.lastDoor && dx * dx + dz * dz < 9 && dx * hx + dz * hz > -0.5) return d;
  }
  return null;
}
function goIn(p, d, j = 0) {
  p.mode = ENTER; p.stage = 0; p.lastDoor = d.id;
  p.tx = d.x + d.nx * 0.7 - d.nz * j; p.tz = d.z + d.nz * 0.7 + d.nx * j;
  p.ix = d.x - d.nx * 0.6 - d.nz * j; p.iz = d.z - d.nz * 0.6 + d.nx * j;
}

// A few times a second: water, doors and crossings passed, and their pace.
function check(p, t) {
  const here = wetAt(p.x, p.z);
  p.wading = here > 0.02;
  p.vk = (1 + 0.09 * Math.sin(t * 0.23 + p.seed * 9)) * (p.wading ? 0.45 : 1);
  p.stride = p.wading ? 0.6 : 1;
  if (p.mode === FOLLOW || p.mode === ENTER || p.mode === EXIT) {
    if (p.mode === FOLLOW && here > p.lim + 0.05) ungroup(p);         // left behind in the water: on their own
    if (p.mode !== FOLLOW) return;
    if (p.lead) return;
  }
  const ax = p.x + Math.sin(p.h) * 2.5, az = p.z + Math.cos(p.h) * 2.5;
  if (here > p.lim) {                                                 // the water came to them: walk away
    p.mode = WALK;
    let best = Infinity;                                              // toward the shallowest water 4 m off
    for (let k = 0; k < 12; k++) {
      const a = k * Math.PI / 6, w = wetAt(p.x + Math.sin(a) * 4, p.z + Math.cos(a) * 4) - (G(p.x + Math.sin(a) * 4, p.z + Math.cos(a) * 4) > 0 ? 0.05 : 0);
      if (w < best) { best = w; p.h = a; }
    }
    p.flee = 3; p.goal = null;
    p.wetFor += 0.35; if (p.wetFor > 8) p.gone = true;
    return;
  }
  p.wetFor = 0;
  if (p.mode === WALK && wetAt(ax, az) > p.lim) {
    if (!p.looked && Math.random() < 0.35) { p.mode = LOOK; p.timer = 20 + Math.random() * 60; p.looked = true; }
    else { p.h += Math.PI; p.goal = null; }
    return;
  }
  if (p.mode !== WALK) return;
  // Doors: in now and then (the group too), or a look in a shop's window.
  const d = nearDoor(p);
  if (d) {
    p.lastDoor = d.id;
    const r = Math.random();
    if (r < (d.shop ? 0.05 : 0.12)) { goIn(p, d); p.fol.forEach((f, k) => { goIn(f, d, (k ? 0.45 : -0.45)); }); return; }
    if (d.shop && r < 0.12 && !p.wading) {
      const along = (p.x - d.x) * -d.nz + (p.z - d.z) * d.nx + (Math.random() - 0.5) * 2;
      p.mode = BROWSE; p.stage = 0; p.timer = 3 + Math.random() * 10; p.resumeH = p.h; p.faceH = Math.atan2(-d.nx, -d.nz);
      p.tx = d.x + d.nx * 0.9 - d.nz * along; p.tz = d.z + d.nz * 0.9 + d.nx * along;
      return;
    }
  }
  const key = Math.floor(p.x / 20), kz = Math.floor(p.z / 20);
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const e of xb.get((key + a) * 4096 + kz + b) || []) {
    const [c, s, ex, ez] = e;
    if (c.id === p.lastX || (ex - p.x) ** 2 + (ez - p.z) ** 2 > 6.25) continue;
    p.lastX = c.id;
    if (Math.random() > 0.5 || wetAt(c.x, c.z) > 0.05) return;        // walks on, or the road is flooded
    const far = 1 - s;
    if (G(c.x + c.nx * sideOf(far) * c.r[far], c.z + c.nz * sideOf(far) * c.r[far]) < 0.2) return;   // no footpath over there
    p.mode = APPROACH; p.cx = c; p.cs = s; p.jit = (Math.random() - 0.5) * 2.2; p.back = Math.random() * 0.7; p.goT = 0; p.react = 0.2 + Math.random() * 1.3; p.timer = 0;
    return;
  }
}
const sideOf = s => (s ? 1 : -1);
function waitPoint(p, s) {
  const c = p.cx, sg = sideOf(s), r = c.r[s] + p.back;
  return [c.x + c.nx * sg * r + c.tx * p.jit, c.z + c.nz * sg * r + c.tz * p.jit];
}

function advance(p, dt, t) {
  p.next -= dt;
  if (p.next <= 0) { p.next = 0.3 + Math.random() * 0.1; check(p, t); }
  let moving = true;
  const v = p.v * p.vk;
  switch (p.mode) {
    case WALK: walk(p, dt, v); break;
    case APPROACH: {
      const [x, z] = waitPoint(p, p.cs);
      if (stepTo(p, x, z, v, dt)) p.mode = WAIT;
      break;
    }
    case WAIT: {
      moving = false;
      const c = p.cx, sg = sideOf(p.cs);
      turnTo(p, Math.atan2(-c.nx * sg, -c.nz * sg), 3, dt);
      p.timer += dt;
      const go = c.g >= 0 ? walkState(c.g, c.ph, t) === 0 : !carNear(c.x, c.z, 20);
      p.goT = go ? p.goT + dt : 0;
      if (wetAt(c.x, c.z) > 0.05 || p.timer > 150) { p.mode = WALK; p.h += Math.PI; p.goal = null; }
      else if (p.goT > p.react) p.mode = CROSS;
      break;
    }
    case CROSS: {
      const [x, z] = waitPoint(p, 1 - p.cs);
      if (stepTo(p, x, z, v * 1.08, dt)) {
        const c = p.cx; p.mode = WALK; p.lastX = c.id;
        p.h = Math.atan2(c.tx, c.tz) + (Math.random() < 0.5 ? Math.PI : 0); p.goal = null;   // along the road, either way
      }
      break;
    }
    case LOOK:
      moving = false;
      p.timer -= dt;
      if (p.timer < 0) { p.mode = WALK; p.h += Math.PI; p.goal = null; }
      break;
    case EXIT:                                                         // out of the door onto the footpath, then along it
      if (stepTo(p, p.tx, p.tz, v * 0.9, dt)) { p.mode = WALK; p.goal = null; kerbHeading(p); }
      break;
    case ENTER:                                                        // to the door, then in (and gone)
      if (p.inside) { moving = false; break; }
      if (stepTo(p, p.stage ? p.ix : p.tx, p.stage ? p.iz : p.tz, v * 0.85, dt)) { if (p.stage) { p.inside = p.gone = true; } else p.stage = 1; }
      break;
    case BROWSE:                                                       // to the window, a look, then on the way they went
      if (!p.stage) { if (stepTo(p, p.tx, p.tz, v * 0.8, dt)) p.stage = 1; break; }
      moving = false;
      turnTo(p, p.faceH, 3, dt);
      p.timer -= dt;
      if (p.timer < 0) { p.mode = WALK; p.h = p.resumeH; p.goal = null; }
      break;
    case FOLLOW:
      moving = follow(p, dt);
      break;
  }
  if (p.mode !== FOLLOW) p.sp = moving ? v : 0;
  const sp = p.sp;
  p.amp += ((moving ? p.stride : 0) - p.amp) * Math.min(1, dt * 5);
  if (moving) p.phase += dt * Math.PI * 2 * sp / ((p.wading ? 1.0 : 1.5) * p.look[3]);
}

// ---------- each frame ----------
export function updatePeople(dt, walking) {
  if (!mesh) return;
  const t0 = performance.now(), camD = camera.position.distanceTo(controls.target), on = walking || camD < SHOW;
  mesh.visible = on; if (fineMesh) fineMesh.visible = on;
  if (!on) { wasOn = false; stats.drawn = 0; return; }
  dt = Math.min(dt, 0.1);
  const fx = walking ? camera.position.x : controls.target.x, fz = walking ? camera.position.z : controls.target.z;
  const R = walking ? 170 : Math.min(240, 130 + camD * 0.3);
  const jump = !wasOn || !focus || Math.hypot(fx - focus.x, fz - focus.z) > 60 || (clock == null) !== (lastClock == null) || clock != null && Math.abs(clock - lastClock) > 600e3;
  wasOn = true; lastClock = clock;
  focus = { x: fx, z: fz, r: R };
  if (!area || jump || Math.hypot(fx - area.x, fz - area.z) > 10 || Math.abs(R - area.r) > 10) {
    area = { x: fx, z: fz, r: R, a: footArea(fx, fz, R) };
    doorsNear = doors.filter(d => (d.x - fx) ** 2 + (d.z - fz) ** 2 < R * R);
  }
  camera.updateMatrixWorld();
  pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); frustum.setFromProjectionMatrix(pv);
  const raining = drawnRain() > 0.2;
  share = targetShare() * (raining ? 0.7 : 1);
  const want = Math.min(Math.round(MAXW * (isLite() ? LITE : 1)), Math.round(area.a * FOOT * share));
  stats.want = want;
  if (jump) {
    for (const p of people) { p.lead = null; p.fol = []; }
    pool.push(...people); people = [];
    for (let k = 0; k < want * 2 && people.length < want; k++) {
      const p = pool.pop() || {};
      if (!spawn(p, true)) { pool.push(p); continue; }
      people.push(p); addGroup(p, want - people.length);
    }
  } else {
    // Out of range, gone, or one too many: leave (and come back, if wanted, somewhere out of sight, or out of a
    // door). Someone who went in at a door is gone at once, in sight or not.
    let extra = people.length - want, added = 0;
    for (let k = people.length - 1; k >= 0; k--) {
      const p = people[k]; if (!p) continue;
      const far = (p.x - fx) ** 2 + (p.z - fz) ** 2 > (R + 15) ** 2;
      if (!far && !(p.gone || extra > 0)) continue;
      if (!far && !p.inside && seen(p.x, p.z)) continue;
      if (extra > 0) { ungroup(p); people.splice(k, 1); pool.push(p); extra--; continue; }
      if (!spawn(p, false)) { people.splice(k, 1); pool.push(p); }
      if (++added > 6) break;
    }
    for (let k = 0; k < 4 && people.length < want; k++) {
      const p = pool.pop() || {};
      if (spawn(p, false)) { people.push(p); addGroup(p, want - people.length); } else { pool.push(p); break; }
    }
  }
  // Walkers over 120 m from the eye move every third frame, three frames at a time (followers with their leader).
  const t = performance.now() / 1000, ex = camera.position.x, ez = camera.position.z;
  frame++;
  for (let k = 0; k < people.length; k++) {
    const p = people[k];
    p.acc = (p.acc || 0) + dt;
    if (!p.lead && (k + frame) % 3 && (p.x - ex) ** 2 + (p.z - ez) ** 2 > 120 * 120 && p.acc < 0.3) continue;
    if (p.lead && p.lead.acc > 0 && p.acc < 0.3) continue;
    advance(p, Math.min(p.acc, 0.3), t); p.acc = 0;
  }
  // The spots: present by the hour, dry, near the focus.
  const checkWet = jump || t - wetClock > 0.5;
  if (checkWet) wetClock = t;
  // ---------- draw ----------
  const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z, far = { m: mesh, d: data, n: 0 }, near = fineMesh ? { m: fineMesh, d: fineData, n: 0 } : far;
  const put = (p, sit) => {
    const d2 = (p.x - cx) ** 2 + (p.z - cz) ** 2;
    if (d2 > DRAW * DRAW) return;
    sph.center.set(p.x, p.y + 0.9, p.z); sph.radius = 1.6;
    if (!frustum.intersectsSphere(sph)) return;
    let L = d2 + (p.y + 1 - cy) ** 2 < FINE * FINE && near.n < near.m.instanceMatrix.count ? near : far;
    if (L.n >= L.m.instanceMatrix.count) return;
    const M = L.m.instanceMatrix.array, D = L.d.array, s = p.look[3], c = Math.cos(p.h), sn = Math.sin(p.h), o = L.n * 16, e = L.n * STRIDE;
    M[o] = c * s; M[o + 1] = 0; M[o + 2] = -sn * s; M[o + 3] = 0;
    M[o + 4] = 0; M[o + 5] = s; M[o + 6] = 0; M[o + 7] = 0;
    M[o + 8] = sn * s; M[o + 9] = 0; M[o + 10] = c * s; M[o + 11] = 0;
    M[o + 12] = p.x; M[o + 13] = p.y; M[o + 14] = p.z; M[o + 15] = 1;
    D[e] = p.phase; D[e + 1] = p.amp; D[e + 2] = sit; D[e + 3] = p.h;
    for (let i = 0; i < 12; i++) D[e + 4 + i] = p.look[i];
    D[e + 16] = p.look[12]; D[e + 17] = raining && !sit && p.look[13] && !p.look[14] ? 1 : 0; D[e + 18] = sit ? 0 : p.look[14]; D[e + 19] = p.look[15];
    for (let i = 16; i < 20; i++) D[e + 4 + i] = p.look[i];
    L.n++;
  };
  for (const p of people) {
    if (p.inside) continue;
    if ((p.x - p.yx) ** 2 + (p.z - p.yz) ** 2 > 0.16) { p.y = standAt(p.x, p.z); p.yx = p.x; p.yz = p.z; }
    put(p, 0);
  }
  for (const s of spots) {
    if ((s.x - fx) ** 2 + (s.z - fz) ** 2 > R * R || s.roll > share * s.w) continue;
    if (checkWet) s.dry = wetAt(s.x, s.z) <= DRY;
    if (s.dry) put(s, s.sit);
  }
  for (const L of fineMesh ? [far, near] : [far]) {
    L.m.count = L.n;
    sendFirst(L.m.instanceMatrix, L.n); sendFirst(L.d, L.n);
  }
  stats.walkers = people.length; stats.drawn = far.n + (fineMesh ? near.n : 0); stats.near = fineMesh ? near.n : 0;
  stats.ms = stats.ms * 0.95 + (performance.now() - t0) * 0.05;
}

// For checks from the console: walkers, how many wanted, drawn, and the update's cost (ms a frame, smoothed).
export const peopleState = () => ({ ...stats, share, crossEnds: xb ? [...xb.values()].reduce((a, l) => a + l.length, 0) : 0, doors: doors.length,
  modes: people.reduce((a, p) => (a[p.mode]++, a), new Array(MODES).fill(0)),
  groups: people.filter(p => p.fol?.length).length, followers: people.filter(p => p.lead).length, wading: people.filter(p => p.wading).length, waders: people.filter(p => p.lim > DRY).length,
  bags: people.filter(p => p.look[12]).length, prams: people.filter(p => p.look[14]).length });
export const peopleList = () => people;
export const crossingEnds = () => xb;
export const doorList = () => doors;
// For checks from the console: move everyone `seconds` on in steps of 1/30 s (the signals' clock runs on with
// them), and report how many stood where they shouldn't: off the footpath while walking (G under 0), in water
// deeper than they'd wade, and how many crossed, went in and came out of doors.
export function simulatePeople(seconds, t0 = performance.now() / 1000) {
  const out = { off: 0, wet: 0, samples: 0, crossed: 0, entered: 0, exited: 0, browsed: 0, apart: 0, modes: new Array(MODES).fill(0) };
  for (let k = 0; k < seconds * 30; k++) {
    const t = t0 + k / 30;
    for (const p of people) {
      if (p.inside) continue;
      const m = p.mode; advance(p, 1 / 30, t);
      if (m === CROSS && p.mode === WALK) out.crossed++;
      if (p.inside) out.entered++;
      if (m === EXIT && p.mode === WALK) out.exited++;
      if (m === WALK && p.mode === BROWSE) out.browsed++;
    }
    if (k % 15) continue;
    for (const p of people) {
      if (p.inside) continue;
      out.samples++; out.modes[p.mode]++;
      if (p.mode === WALK && G(p.x, p.z) < 0) out.off++;
      if (wetAt(p.x, p.z) > p.lim + 0.02) out.wet++;
      if (p.lead && Math.hypot(p.x - p.lead.x, p.z - p.lead.z) > 3) out.apart++;
    }
  }
  return out;
}
