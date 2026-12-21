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
// Giving way: near the camera people keep out of each other's way (passing on the left, as Brisbane does) and out of
// the walker's, and walk round tree trunks, lamp, signal and sign posts, bollards, bins, benches and bus shelters
// (stamped into the clearance map with the buildings).
// Seats (smart objects, as games call them): each bench, bus shelter seat, place to wait by a bus stop and café chair
// says where a person can sit or stand and which way they face. A passer-by takes a free one now and then, by the hour
// (cafés at breakfast, lunch and dinner), stays a while (on a phone, eating, talking with company) and goes on; a group
// takes a table together. Some are already sitting when the streets come into view.
// Watching the flood: every few seconds the dry footpath beside water 30 cm deep or more (and beside the river once it
// is in flood) is searched for places to stand; a few are kept, spread out, and passers-by gather there in a loose arc
// facing the water, some taking photos, some pointing, arms folded, and leave when it reaches them or after a while.
// Noticing the walker: within a few metres and in front of them, people glance at you (the head turns, not the body),
// some nod, children now and then wave, and someone you walk into stops a moment. Gestures and head turns are posed in
// the shader from a seventh vec4 per figure.
// Small things on the footpath: spots by office and public buildings' front doors (a phone call, texting, a coffee in
// hand), a queue of up to three at each mall kiosk that moves up as the front leaves, a drink at a bubbler, two who
// pass stopping to talk, and now and then a jogger near the river (mornings and evenings, not in heavy rain).
// Rain and the hour: in the rain those without an umbrella keep to the shopfronts (under the awnings) and hurry, and
// bus shelters fill; in the evening a few stand outside bars and pubs with drinks; cafés and kiosks are busiest at
// breakfast and lunch.
// What they say: one bubble at a time near the walker (ui/bubble.js draws it): mostly an icon, now and then one of a
// few lines from the model about the water, and a call to get out of water over 0.4 m deep.
// Decorative: the model never sees them.
import { sendFirst } from "../render/upload.js";
import * as THREE from "three/webgpu";
import { attribute, vec3, float, sin, cos, max, abs, mix, step, clamp, fract, varying, Fn, positionLocal, instancedDynamicBufferAttribute } from "three/tsl";
import { S, KIND } from "../sim/solver.js";
import { camera, controls, quality, isLite } from "../render/engine.js";
import { cellAt, groundAt, W } from "./layout.js";
import { standAt } from "./kerb.js";
import { city } from "./city.js";
import { walkState } from "./streetlife.js";
import { carNear } from "./traffic.js";
import { deckOver, deckWalks } from "./bridges.js";
import { plazaSolids } from "./footpath.js";
import { southbankSolids } from "./southbank.js";
import { drawnRain } from "./weather.js";
import { obstacles as propObstacles } from "./props.js";
import { edgeSolids } from "./edges.js";
import { kitSolids } from "./kit.js";
import { cellX, cellZ, gridI, gridJ, inTile } from "./layout.js";
import { fieldTex } from "../water/field.js";

const DRY = 0.03, WADE = 0.22;               // m of water over the footpath as drawn: most turn back at DRY, waders at WADE
const STRIDE = 28;                           // floats per instance in the pose buffer
const KNEE = 0.49, HIP = 0.92, SHOULDER = 1.44, SEAT = 0.53, NECK = 1.55;   // m, on a 1.75 m figure
const SHOW = 450;                            // m: the map camera farther than this from its target shows nobody
const DRAW = 320;                            // m from the camera: people farther off aren't drawn
let FINE = 25; const FINE_CAP = 160;              // m from the camera: drawn with the finer figure (desktop), at most this many
const LITE = 0.35;                           // the lite render level keeps this share of the cap
export function setFinePeople(m) { FINE = m; }   // film mode: the finer figure farther out
const FOOT = 1 / 10;                         // people per m² of footpath at the busiest hour, before the cap
const BK = 25;                               // m: spawn buckets
const WALK = 0, APPROACH = 1, WAIT = 2, CROSS = 3, LOOK = 4, EXIT = 5, ENTER = 6, BROWSE = 7, FOLLOW = 8, SIT = 9, WATCH = 10, ESCAPE = 11, DECK = 12, MODES = 13;
// Gestures (the shader's act.z): none, a wave, a phone at the ear, texting, a photo with the phone held up, pointing,
// eating or drinking, arms folded, talking with the hands.
const G_WAVE = 1, G_EAR = 2, G_TEXT = 3, G_PHOTO = 4, G_POINT = 5, G_EAT = 6, G_FOLD = 7, G_TALK = 8, G_SIP = 9, G_DRINK = 10, G_RUN = 11;
const BENCH = 0, SHELTER = 1, STAND = 2, CAFE = 3, WALL = 4, QUEUE = 5, BUBBLER = 6, CHAT = 7, PUB = 8;   // kinds of seat (or spot)
// Share of café tables in use by hour (Brisbane time), made up: breakfast, lunch and dinner.
const EAT_H = [0, 0, 0, 0, 0, 0.05, 0.25, 0.6, 0.8, 0.5, 0.3, 0.6, 1, 0.9, 0.4, 0.25, 0.25, 0.4, 0.75, 0.9, 0.7, 0.45, 0.25, 0.1];
// Share of the day's busiest footfall by hour (Brisbane time): a made-up CBD weekday, busiest at lunch.
const HOURS = [0.06, 0.04, 0.03, 0.02, 0.02, 0.04, 0.12, 0.45, 0.85, 0.55, 0.5, 0.65, 1, 0.95, 0.6, 0.55, 0.7, 0.9, 0.6, 0.4, 0.35, 0.3, 0.2, 0.1];

let mesh = null, data = null, fineMesh = null, fineData = null, F = null, CL = null, clFor = null, Wd = 0, Hd = 0, NBx = 0, NBz = 0, off = null, idx = null, MAXB = 1;
let W2 = 0, patch = null, xb = null, seats = [], SB = null, people = [], pool = [], MAXW = 0, doors = [], DB = null, doorsNear = [];
let vants = [], vantJob = null, vantNext = 0, vantId = 0, VMAX = 8;
let frame = 0, uidN = 0, fakeT = null, tOff = 0, holdOut = false, clock = null, lastClock = null, wasOn = false, focus = null, area = null, share = 0;
const stats = { walkers: 0, want: 0, drawn: 0, ms: 0, glancing: 0 };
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

// Water as drawn over the footpath (m): the field's signed depth (water/field.js), bilinear over the cells, as the
// water material fades it at the shoreline, less the 15 cm the footpath stands over the model's ground near a kerb.
// Between a wet cell and a dry one the drawn water runs part way into the dry cell, so this is what is seen there,
// where the model's own cell (wetAt) said dry.
function drawnDepth(x, z) {
  const d = fieldTex?.image?.data;
  if (!d || d.length !== S.NX * S.NY * 4) return 0;
  const gi = Math.max(0, Math.min(S.NX - 1.001, gridI(x))), gj = Math.max(0, Math.min(S.NY - 1.001, gridJ(z)));
  const i = Math.floor(gi), j = Math.floor(gj), fx = gi - i, fy = gj - j, o = (j * S.NX + i) * 4, o2 = o + S.NX * 4;
  const a = d[o + 1] + (d[o + 5] - d[o + 1]) * fx, b = d[o2 + 1] + (d[o2 + 5] - d[o2 + 1]) * fx;
  return a + (b - a) * fy;
}
function waterAt(x, z) {
  const g = drawnDepth(x, z);
  if (g <= 0) return 0;
  const k = K(x, z);
  return Math.max(0, g - (k > 0 && k < 11 ? 0.15 : 0));
}

// ---------- the figure: one mesh, every part tagged (colour slot, leg side, shin, arm side; and forearm) ----------
// Rounded parts: lathed torso, hips and limbs (thigh and calf swell, wrist and ankle narrow), shoulder caps, hands,
// a head narrowing to the jaw. Faces +z. Three builds: `level` 2 for figures near the camera (finer, with a nose,
// ears, shaded eyes and brows, thumbs and soles), 1 for the rest, 0 on phones (coarse, the fewest triangles).
// The `fore` attribute: 1 on the forearm and hand (bent at the elbow), 2 on the head, face, hair and hat (turned at
// the neck). Slots (colour, and what shows): 0 top, 1 trousers, 2 skin, 3 hair cap, 4 shoes, 5 lower leg (trousers, or skin in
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
  add(head, 2, 0, 0, 0, 2);
  if (!low) for (const s of [1, -1]) add(ell(0.011, 0.028, 0.019, 0.077 * s, 1.652, -0.004, 6, 4), 2, 0, 0, 0, 2);   // ears
  if (fine) {
    add(ell(0.011, 0.024, 0.017, 0, 1.643, 0.1, 6, 4), 2, 0, 0, 0, 2);                                         // nose
    for (const s of [1, -1]) {
      add(ell(0.017, 0.009, 0.006, 0.03 * s, 1.672, 0.094, 8, 4), 13, 0, 0, 0, 2);                           // eye shade
      add(ell(0.02, 0.0045, 0.006, 0.031 * s, 1.69, 0.093, 6, 3), 20, 0, 0, 0, 2);                           // brow
    }
  }
  // Hair: a cap over the crown, its front edge at the hairline and its back at the nape; long hair to the shoulders
  // behind the face; a ponytail; or a sun hat. Each shows only on those who have it (see the material).
  add(new THREE.SphereGeometry(1, fine ? 16 : low ? 6 : 10, fine ? 8 : low ? 3 : 5, 0, Math.PI * 2, 0, Math.PI * 0.5).rotateX(-0.4).scale(0.085, 0.121, 0.106).translate(0, 1.66, 0.006), 3, 0, 0, 0, 2);
  add(lathe([[0.001, 1.778], [0.05, 1.774], [0.088, 1.745], [0.1, 1.7], [0.1, 1.64], [0.095, 1.56], [0.088, 1.47], [0.055, 1.44], [0.001, 1.44]], 1.02, low ? 5 : seg + 2).translate(0, 0, -0.03), 15, 0, 0, 0, 2);
  add(ell(0.032, 0.075, 0.034, 0, 1.6, -0.118, low ? 4 : 6, low ? 3 : 5), 16, 0, 0, 0, 2);
  if (!low) add(ell(0.024, 0.022, 0.024, 0, 1.672, -0.105, 6, 4), 16, 0, 0, 0, 2);
  add(new THREE.CylinderGeometry(0.088, 0.097, 0.075, low ? 6 : seg + 2).scale(1, 1, 1.13).translate(0, 1.76, 0.005), 17, 0, 0, 0, 2);   // hat crown
  add(new THREE.CylinderGeometry(0.16, 0.165, 0.012, low ? 6 : seg + 4).scale(1, 1, 1.08).translate(0, 1.722, 0.008), 17, 0, 0, 0, 2);   // and brim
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

// Per instance, 28 floats: pose (walk phase, stride 0–1, sitting 0–1, heading), top colour and height scale,
// trouser colour and shorts, skin colour and hair tone, carried (bag: 0 none, 1 bag, 2 shopping bag, 3 backpack;
// umbrella up 0/1; pram 0/1; a tone for their colours), hair and dress (hair style: 0 short, 1 long, 2 tied, 3 bald;
// a hat 1, plus 2 for office dress; short sleeves 0/1; a tone for hat and shoes), act (head turn, head tilt down,
// gesture: its code plus 0.9 × how far it is taken up, the gesture's own clock).
function material(buf) {
  const pose = instancedDynamicBufferAttribute(buf, "vec4", STRIDE, 0), top = instancedDynamicBufferAttribute(buf, "vec4", STRIDE, 4);
  const bot = instancedDynamicBufferAttribute(buf, "vec4", STRIDE, 8), skin = instancedDynamicBufferAttribute(buf, "vec4", STRIDE, 12);
  const ex = instancedDynamicBufferAttribute(buf, "vec4", STRIDE, 16), dress = instancedDynamicBufferAttribute(buf, "vec4", STRIDE, 20);
  const act = instancedDynamicBufferAttribute(buf, "vec4", STRIDE, 24);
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
    // A gesture takes the arms over: for each arm its swing forward at the shoulder (negative), its bend at the
    // elbow (negative folds the forearm up and forward) and its lift out to the side (negative: across the body).
    const code = act.z.floor(), gb = clamp(fract(act.z).div(0.9), 0, 1), gph = act.w;
    const isG = k => inR(k - 0.5, k + 0.5, code);
    const right = step(0.5, arm), lift = clamp(sin(gph).mul(3).sub(2), 0, 1), talk = sin(gph.mul(2.3).add(arm.mul(1.7))).mul(0.3);
    const sum = l => l.reduce((a, [k, v]) => a.add(isG(k).mul(v)), float(0));
    const rF = sum([[G_WAVE, -2.75], [G_EAR, -1.55], [G_TEXT, -0.42], [G_PHOTO, -1.2], [G_POINT, -1.45], [G_EAT, mix(float(-0.45), float(-0.55), lift)], [G_FOLD, -0.5], [G_TALK, -0.22], [G_SIP, mix(float(-0.42), float(-0.55), lift)], [G_DRINK, -0.95]]);
    const rB = sum([[G_WAVE, sin(gph.mul(7)).mul(0.35).sub(0.35)], [G_EAR, -2.4], [G_TEXT, -1.3], [G_PHOTO, -0.85], [G_POINT, -0.08], [G_EAT, mix(float(-1.05), float(-2.35), lift)], [G_FOLD, -1.95], [G_TALK, talk.sub(0.95)], [G_SIP, mix(float(-1.25), float(-2.35), lift)], [G_DRINK, -0.35]]);
    const rA = sum([[G_WAVE, 0.2], [G_EAR, 0.62], [G_TEXT, -0.22], [G_PHOTO, -0.32], [G_POINT, 0.05], [G_EAT, lift.mul(-0.3)], [G_FOLD, -0.5], [G_TALK, -0.08], [G_SIP, lift.mul(-0.3)], [G_DRINK, -0.1]]);
    const lF = sum([[G_TEXT, -0.42], [G_PHOTO, -1.2], [G_EAT, -0.45], [G_FOLD, -0.5], [G_TALK, -0.22]]);
    const lB = sum([[G_TEXT, -1.3], [G_PHOTO, -0.85], [G_EAT, -1.05], [G_FOLD, -1.95], [G_TALK, talk.sub(0.95)]]);
    const lA = sum([[G_TEXT, -0.22], [G_PHOTO, -0.32], [G_FOLD, -0.5], [G_TALK, -0.08]]);
    const both = isG(G_TEXT).add(isG(G_PHOTO)).add(isG(G_EAT)).add(isG(G_FOLD)).add(isG(G_TALK));
    const gOn = gb.mul(mix(both, step(0.5, code), right)).mul(abs(arm));
    // Running: both arms bent near a right angle, swinging wider than walking's.
    const run = isG(G_RUN).mul(gb);
    const armG = mix(mix(armA, mix(lF, rF, right), gOn), swing.mul(1.5), run), bendG = mix(mix(bend, mix(lB, rB, right), gOn), float(-1.5), run), outG = mix(lA, rA, right).mul(gOn);
    const rot = (q, y0, a) => { const dy = q.y.sub(y0), c = cos(a), s = sin(a); return vec3(q.x, dy.mul(c).sub(q.z.mul(s)).add(y0), dy.mul(s).add(q.z.mul(c))); };
    let q = rot(raw, KNEE, kneeA);
    q = rot(q, HIP, hipA);
    q = rot(q, ELBOW, bendG.mul(inR(0.5, 1.5, fore)));
    q = rot(q, SHOULDER, armG);
    {                                                   // out to the side, about the shoulder (each arm its own way)
      const px = arm.mul(ARM_X), dx = q.x.sub(px), dy = q.y.sub(SHOULDER), a = outG.mul(arm), c = cos(a), s = sin(a);
      q = vec3(dx.mul(c).sub(dy.mul(s)).add(px), dx.mul(s).add(dy.mul(c)).add(SHOULDER), q.z);
    }
    {                                                   // the head: tilted down (act.y) and turned (act.x) at the neck
      const hq = rot(q, NECK, act.y), c = cos(act.x), s = sin(act.x);
      q = mix(q, vec3(hq.x.mul(c).add(hq.z.mul(s)), hq.y, hq.z.mul(c).sub(hq.x.mul(s))), step(1.5, fore));
    }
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
  people = []; pool = []; seats = []; SB = null; doors = []; DB = null; doorsNear = []; wasOn = false; focus = null; area = null; F = null;
  vants = []; vantJob = null; vantNext = 0; dryF = null; dryJob = null; dryVer = -1;
  const d = city.data;
  if (S.scene !== "cbd" || !d?.kerb?.g || !d.meta) return;
  F = d.kerb; Wd = d.meta.width; Hd = d.meta.height;
  // Clear of buildings and of the malls' and squares' furniture (kiosks, planters, café tables, the stage, beds), and
  // round the trunks, posts, bins, benches and bus shelters on the footpaths.
  const key = `${(d.buildings || []).length}:${propObstacles.length}:${d.footpath?.plaza?.length}`;
  if (clFor !== d.buildings || CL?.key !== key) {
    CL = clearance([...(d.buildings || []), ...[...plazaSolids(d.footpath), ...southbankSolids(), ...edgeSolids(), ...kitSolids()].map(r => ({ rings: [r] }))], footDots(d.footpath));
    CL.key = key; clFor = d.buildings; lowDecks = new Map();
  }
  const low = quality === "low";
  MAXW = low ? 180 : 700; VMAX = low ? 3 : 8;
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
  // Footpath patches by size (2 m squares joined side to side): a small one (a traffic island, a tiny block's
  // footpath ring) is a loop that following the kerb would walk round and round, so walkers there cross soon.
  W2 = Math.ceil(Wd / 2); patch = new Uint16Array(okAt.length);
  for (let m0 = 0, q = []; m0 < okAt.length; m0++) {
    if (!okAt[m0] || patch[m0]) continue;
    q.length = 0; q.push(m0); patch[m0] = 1;
    for (let h = 0; h < q.length; h++) {
      const m = q[h], i = m % W2;
      for (const o of [i > 0 ? -1 : 0, i < W2 - 1 ? 1 : 0, -W2, W2]) { const k = m + o; if (o && k >= 0 && k < okAt.length && okAt[k] && !patch[k]) { patch[k] = 1; q.push(k); } }
    }
    const size = Math.min(65535, q.length);
    for (const m of q) patch[m] = size;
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

  // Seats (smart objects): where to sit or stand, which way to face, where to step to first. Bus stops (the shelter's
  // bench, and a few places to stand by the pole), benches (two seats each) and café tables (a chair each).
  const seat = (x, z, h, sit, kind, w, ax, az, tbl = null) => { const st = { id: seats.length, x, z, h, sit, kind, w, ax, az, tbl, y: standAt(x, z), taken: null }; seats.push(st); return st; };
  for (const [lx, ly, ux, uy, shelter] of d.footpath?.stops || []) {
    const x = lx - Wd / 2, z = ly - Hd / 2, h = Math.atan2(ux, uy), cs = Math.cos(h), sn = Math.sin(h);
    const at = (a, c) => [x + a * cs + c * sn, z - a * sn + c * cs];
    if (shelter) for (const [a, w] of [[-0.2, 0.55], [0.55, 0.3], [1.15, 0.25]]) seat(...at(a, -0.66), h, 1, SHELTER, w, ...at(a, -0.05));
    for (const [a, c, w] of [[2.6, 0.3, 0.45], [-2.7, 0.6, 0.35], [3.4, 0.8, 0.25], [-1.2, 1.0, 0.25]]) { const q = at(a, c); seat(...q, h + Math.round(a * 7) % 3 * 0.35, 0, STAND, w, ...q); }
  }
  for (const [lx, ly, ux, uy, kind] of d.footpath?.furniture || []) {
    if (kind !== 1) continue;
    const x = lx - Wd / 2, z = ly - Hd / 2, h = Math.atan2(-uy, ux), cs = Math.cos(h), sn = Math.sin(h);
    for (const [a, w] of [[-0.45, 0.3], [0.45, 0.16]]) {
      const sx = x + a * cs + 0.1 * sn, sz = z - a * sn + 0.1 * cs;
      seat(sx, sz, h + Math.PI, 1, BENCH, w, sx - sn * 0.6, sz - cs * 0.6);
    }
  }
  // Café tables (footpath.json plaza kind 4): the chairs as footpath.js stands them, backs away from the table.
  for (const [kind, lx, ly, fx, fy, , n] of d.footpath?.plaza || []) {
    if (kind !== 4) continue;
    const x = lx - Wd / 2, z = ly - Hd / 2, h = Math.atan2(fx, fy), tbl = { x, z, seats: [] };
    for (let k = 0; k < (n || 3); k++) {
      const t = h + Math.PI * 0.25 + k * Math.PI * 2 / (n || 3), sx = x + Math.sin(t) * 0.66, sz = z + Math.cos(t) * 0.66;
      tbl.seats.push(seat(sx, sz, t + Math.PI, 1, CAFE, 1, sx + Math.sin(t) * 0.55, sz + Math.cos(t) * 0.55, tbl));
    }
  }
  // Spots to stand at (no seat): by office and public buildings' front doors, a place or two along the wall either
  // side (on the phone, texting, a coffee in hand); a queue of three in front of each kiosk's counter (kiosks face
  // their `f`, and the counter is the long side facing it); in front of each bubbler.
  for (const b of d.buildings || []) {
    if (!b.door || b.part || b.hidden || !(["off", "civ", "edu", "hotel"].includes(b.use) || (!b.use && b.h >= 20))) continue;
    const [lx, ly, nx, nz] = b.door, x = lx - Wd / 2, z = ly - Hd / 2, tx = -nz, tz = nx;
    for (const sg of [-1, 1]) for (const a of [2.4, 4.1]) {
      const sx = x + nx * 0.5 + tx * sg * a, sz = z + nz * 0.5 + tz * sg * a;
      if (G(sx, sz) < 0.05 || G(sx + nx * 0.9, sz + nz * 0.9) < 0.3) continue;
      seat(sx, sz, Math.atan2(nx, nz) + sg * 0.35, 0, WALL, 1, sx + nx * 0.9, sz + nz * 0.9);
    }
  }
  for (const [kind, lx, ly, fx, fy, a, b] of d.footpath?.plaza || []) {
    if (kind !== 1 && kind !== 6) continue;
    const x = lx - Wd / 2, z = ly - Hd / 2, h = Math.atan2(fx, fy);
    if (kind === 6) {                                                  // a bubbler: lean over it from the front
      const sx = x + Math.sin(h) * 0.5, sz = z + Math.cos(h) * 0.5;
      if (G(sx, sz) > 0) seat(sx, sz, h + Math.PI, 0, BUBBLER, 1, sx + Math.sin(h) * 0.5, sz + Math.cos(h) * 0.5);
      continue;
    }
    const q = [], out = (b || 3) / 2 + 0.55;                         // a kiosk: a queue out from the counter
    for (let k = 0; k < 3; k++) {
      const sx = x + Math.sin(h) * (out + k * 0.85), sz = z + Math.cos(h) * (out + k * 0.85);
      if (G(sx, sz) < 0.1) break;
      const st = seat(sx, sz, h + Math.PI, 0, QUEUE, 1, sx + Math.sin(h) * 0.5, sz + Math.cos(h) * 0.5);
      st.q = q; st.qi = k; q.push(st);
    }
  }
  SB = new Map();
  for (const st of seats) { const k = Math.floor(st.x / 20) * 4096 + Math.floor(st.z / 20); (SB.get(k) || SB.set(k, []).get(k)).push(st); }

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
  // Outside bars and pubs (OSM names on dining places, buildings.json `sn`, that say bar, pub, hotel, tavern and the
  // like): a ring of three standing places in front of the nearest shop door within 12 m, for a group with drinks
  // in the evening.
  const BAR = /\b(bar|pub|hotel|tavern|brew\w*|lounge|saloon|arms|bier\w*|alehouse|wine|beer\w*)\b/i;
  for (const b of d.buildings || []) for (const [lx, ly, name, kind] of b.sn || []) {
    if (kind !== 4 || !BAR.test(name) || /burrito/i.test(name)) continue;
    const x = lx - Wd / 2, z = ly - Hd / 2;
    let dr = null, best = 144;
    for (const q of doors) { const e = (q.x - x) ** 2 + (q.z - z) ** 2; if (q.shop && e < best) { best = e; dr = q; } }
    if (!dr) continue;
    const cx = dr.x + dr.nx * 2.2 + dr.nz * 1.4, cz = dr.z + dr.nz * 2.2 - dr.nx * 1.4, tbl = { x: cx, z: cz, seats: [] };
    for (let k = 0; k < 3; k++) {
      const a = Math.atan2(dr.nx, dr.nz) + Math.PI + k * Math.PI * 2 / 3 + 0.4, sx = cx + Math.sin(a) * 0.55, sz = cz + Math.cos(a) * 0.55;
      if (G(sx, sz) < 0.15) continue;
      tbl.seats.push(seat(sx, sz, a + Math.PI, 0, PUB, 1, sx + Math.sin(a) * 0.5, sz + Math.cos(a) * 0.5, tbl));
    }
    if (tbl.seats.length < 2) for (const q of tbl.seats) q.tbl = null, q.kind = -1;   // no room: not used
    else for (const q of tbl.seats) { const k = Math.floor(q.x / 20) * 4096 + Math.floor(q.z / 20); (SB.get(k) || SB.set(k, []).get(k)).push(q); }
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
// Small things on the footpaths as discs [x, y, radius] in local metres: trunks and lamp poles (props.js), signal,
// parking-sign and road-sign posts, bollards, bins, benches (along the seat) and bus shelters (their glass back and
// end, or the stop's pole).
function footDots(F) {
  const out = [];
  for (const [x, z, r] of propObstacles) out.push([x + Wd / 2, z + Hd / 2, r]);
  if (!F) return out;
  for (const sg of F.signals || []) out.push([sg[0], sg[1], 0.12]);
  for (const ps of F.psigns || []) out.push([ps[0], ps[1], 0.05]);
  for (const rs of F.rsigns || []) out.push([rs[0], rs[1], 0.05]);
  for (let k = 0; k < (F.bollards || []).length; k += 2) out.push([F.bollards[k], F.bollards[k + 1], 0.1]);
  for (const [x, y, ux, uy, kind] of F.furniture || []) {
    if (kind === 2) { out.push([x, y, 0.3]); continue; }
    const L = Math.hypot(ux, uy) || 1;
    for (const a of [-0.6, 0, 0.6]) out.push([x + ux / L * a, y + uy / L * a, 0.28]);
  }
  for (const [x, y, ux, uy, shelter] of F.stops || []) {
    const h = Math.atan2(ux, uy), cs = Math.cos(h), sn = Math.sin(h), at = (a, c, r) => out.push([x + a * cs + c * sn, y - a * sn + c * cs, r]);
    if (!shelter) { at(0, 0.3, 0.06); continue; }
    for (let a = -1.8; a <= 1.85; a += 0.6) at(a, -0.8, 0.1);
    for (const c of [-0.4, 0]) at(-1.85, c, 0.1);
  }
  return out;
}
// Distance clear of the buildings, plaza furniture and the small things above (decimetres, to 25 m) on the 1 m texels:
// outlines filled, discs seeded with their true distance, then a two-pass chamfer (10 straight, 14 diagonal). About a
// tenth of a second; once per city.
function clearance(bs, dots = []) {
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
  for (const [x, y, r] of dots) {
    for (let j = Math.max(0, Math.floor(y - r - 1)); j <= Math.min(Hd - 1, Math.floor(y + r + 1)); j++)
      for (let i = Math.max(0, Math.floor(x - r - 1)); i <= Math.min(Wd - 1, Math.floor(x + r + 1)); i++) {
        const v = Math.round(Math.max(0, Math.hypot(i + 0.5 - x, j + 0.5 - y) - r) * 10), p = j * Wd + i;
        if (v < D[p]) D[p] = v;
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
// On a small patch of footpath (under 600 m²: 150 squares of 2 m), or none known.
function smallPatch(x, z) {
  if (!patch) return false;
  const i = Math.floor((x + Wd / 2) / 2), j = Math.floor((z + Hd / 2) / 2);
  if (i < 0 || j < 0 || i >= W2) return false;
  const v = patch[j * W2 + i];
  return v > 0 && v < 150;
}
// Dry footpath area (m²) round the focus, from the spawn buckets: each bucket's footpath, less the share of eight of
// its squares under water (so a flood doesn't squeeze the street's whole crowd onto the few dry corners left).
function footArea(fx, fz, R) {
  let a = 0;
  const i0 = Math.max(0, Math.floor((fx - R + Wd / 2) / BK)), i1 = Math.min(NBx - 1, Math.floor((fx + R + Wd / 2) / BK));
  const j0 = Math.max(0, Math.floor((fz - R + Hd / 2) / BK)), j1 = Math.min(NBz - 1, Math.floor((fz + R + Hd / 2) / BK));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const cx = (i + 0.5) * BK - Wd / 2, cz = (j + 0.5) * BK - Hd / 2;
    const b = j * NBx + i, n = off[b + 1] - off[b];
    if (!n || (cx - fx) ** 2 + (cz - fz) ** 2 >= R * R) continue;
    let dry = 0;
    for (let k = 0; k < 8; k++) { const t = idx[off[b] + Math.floor((k + 0.5) / 8 * n)]; if (waterAt(t % Wd + 0.5 - Wd / 2, Math.floor(t / Wd) + 0.5 - Hd / 2) <= DRY) dry++; }
    a += n * 4 * dry / 8;
  }
  return a;
}
// In view: within 160 m of the camera and in its frustum.
function seen(x, z) {
  if ((x - camera.position.x) ** 2 + (z - camera.position.z) ** 2 > 160 * 160) return false;
  sph.center.set(x, standAt(x, z) + 0.9, z); sph.radius = 1.2;
  return frustum.intersectsSphere(sph);
}

// Every person has the same fields, created in the same order, so the engine keeps one shape for them all (fields
// added later, in an order that depends on what each did first, made every walker's update several times slower).
const newPerson = () => ({
  x: 0.5, z: 0.5, y: 0.5, yx: 0.5, yz: 0.5, h: 0.5, look: null, v: 0.5, pref: 0.5, lim: 0.5, seed: 0.5, vk: 0.5, stride: 0.5, sp: 0.5,
  wading: false, goal: null, goalT: 0.5, cool: 0.5, mode: 0, timer: 0.5, next: 0.5, phase: 0.5, amp: 0.5, sit: 0.5,
  lastX: -1, lastDoor: -1, wetFor: 0.5, looked: false, gone: false, inside: false, lead: null, fol: [], seat: null, slot: null,
  vant: null, sitAmt: 0.5, sitT: 0.5, stage: 0, slow: 0.5, hy: 0.5, hp: 0.5, g: 0, gw: 0, gb: 0.5, gph: 0.5, gT: 0.5, waveT: 0.5,
  walkG: 0, noticed: false, glance: 0.5, nodT: 0.5, bump: 0.5, lookT: 0.5, lookYaw: 0.5, mate: null, lastSeat: -1, seatCool: 0.5,
  lastVant: -1, watchCool: 0.5, acc: 0.5, near: false, lx: 0.5, lz: 0.5, rank: 0, side: 0.5, tx: 0.5, tz: 0.5, ix: 0.5, iz: 0.5,
  uid: 0, dir: 0.5, turnT: 0.5, deT: 0.5, gx: null, gz: 0.5, ex: null, ez: 0.5, ox: 0.5, oz: 0.5, escT: 0.5, escHold: 0.5, sawT: 0.5, stuckT: 0.5, wadeT: 0.5, crossT: 0.5, islT: 0.5, stall: 0.5, sx: 0.5, sz: 0.5, faceH: 0.5, cx: null, cs: 0, jit: 0.5, back: 0.5, goT: 0.5, react: 0.5, resumeH: 0.5, nxD: 0.5, nzD: 0.5, tick: 0, push: 0.5, jog: false,
  dk: -1, ds: 0.5, dl: 0.5, dd: 1,
});
// A person's own ways: pace, how close to the kerb, how deep they'll wade, what they carry.
function setUp(p, pram) {
  p.look = look(Math.random, pram);
  const kid = p.look[3] < KID;
  p.v = (1.1 + Math.random() * 0.45) * (p.look[14] ? 0.85 : 1); p.pref = 0.9 + Math.random() * 2.2;
  p.lim = !kid && !p.look[14] && Math.random() < 0.12 ? WADE : DRY;
  p.uid = ++uidN; p.dir = NaN; p.turnT = -1e9; p.deT = 0; p.gx = null; p.ex = null; p.escT = 0; p.escHold = 0; p.sawT = 0; p.stuckT = -1e9; p.wadeT = 0; p.crossT = -1e9; p.islT = 0; p.stall = 0; p.sx = 0; p.sz = 0; p.faceH = 0; p.seed = Math.random(); p.vk = 1; p.stride = 1; p.sp = 0; p.wading = false;
  p.goal = null; p.goalT = 0; p.cool = 0; p.mode = WALK; p.timer = 0; p.next = Math.random() * 0.4;
  p.phase = Math.random() * 6.3; p.amp = 1; p.sit = 0; p.lastX = -1; p.lastDoor = -1; p.wetFor = 0; p.looked = false;
  p.gone = false; p.inside = false; p.lead = null; p.fol = [];
  p.seat = null; p.slot = null; p.vant = null; p.sitAmt = 0; p.sitT = 0; p.stage = 0; p.slow = 1; p.push = 0; p.tick = 0;
  p.hy = 0; p.hp = 0; p.g = 0; p.gw = 0; p.gb = 0; p.gph = Math.random() * 6; p.gT = 0; p.waveT = 0;
  // Now and then on a phone while they walk (not a child, not with a pram; a bag in the other hand rules out texting).
  const hand = p.look[12] === 1 || p.look[12] === 2;
  p.walkG = !kid && !p.look[14] && Math.random() < 0.12 ? (hand || Math.random() < 0.45 ? G_EAR : G_TEXT) : 0;
  p.noticed = false; p.glance = 0; p.nodT = 0; p.bump = 0; p.lookT = 0; p.lookYaw = 0; p.mate = null;
  p.lastSeat = -1; p.seatCool = 0; p.lastVant = -1; p.watchCool = 0; p.jog = false; p.dk = -1;
}
// Out of a seat or a place at the water.
function release(p) {
  if (p.seat) { if (p.seat.taken === p) p.seat.taken = null; p.seat = null; }
  if (p.slot) { if (p.slot.taken === p) p.slot.taken = null; p.slot = null; }
  p.vant = null; p.sitAmt = 0;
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
  release(p); ungroup(p);
  const { x: fx, z: fz, r: R } = focus;
  if (!anywhere && doorsNear.length && Math.random() < (wasIn ? 0.6 : 0.25)) {
    const d = doorsNear[Math.floor(Math.random() * doorsNear.length)];
    if (waterAt(d.x + d.nx * 1.5, d.z + d.nz * 1.5) < DRY * 0.5) {
      setUp(p, 0.03);
      putAt(p, d.x - d.nx * 0.3, d.z - d.nz * 0.3);
      const j = (Math.random() - 0.5) * (d.shop ? 0.6 : 1.4), o = 1.3 + Math.random() * 1.2;
      p.tx = d.x + d.nx * o - d.nz * j; p.tz = d.z + d.nz * o + d.nx * j;
      p.h = Math.atan2(d.nx, d.nz); p.mode = EXIT; p.lastDoor = d.id; p.nxD = d.nx; p.nzD = d.nz;
      return true;
    }
  }
  if (area?.deck && Math.random() * area.a < area.deck && spawnDeck(p, anywhere)) return true;
  for (let tries = 0; tries < 40; tries++) {
    const a = Math.random() * Math.PI * 2, rr = R * Math.sqrt(Math.random()), x = fx + Math.cos(a) * rr, z = fz + Math.sin(a) * rr;
    const bi = Math.floor((x + Wd / 2) / BK), bj = Math.floor((z + Hd / 2) / BK);
    if (bi < 0 || bj < 0 || bi >= NBx || bj >= NBz) continue;
    const b = bj * NBx + bi, n = off[b + 1] - off[b];
    if (!n || Math.random() * MAXB > n) continue;                     // as many as the footpath there holds
    const t = idx[off[b] + Math.floor(Math.random() * n)];
    const px = t % Wd + 0.5 - Wd / 2 + (Math.random() - 0.5) * 1.6, pz = Math.floor(t / Wd) + 0.5 - Hd / 2 + (Math.random() - 0.5) * 1.6;
    if ((px - fx) ** 2 + (pz - fz) ** 2 > R * R || G(px, pz) < 0.4 || waterAt(px, pz) > DRY * 0.5) continue;
    if (!anywhere && seen(px, pz)) continue;
    setUp(p, 0.03);
    putAt(p, px, pz);
    p.h = Math.random() * Math.PI * 2;
    kerbHeading(p);
    jogger(p);
    return true;
  }
  return false;
}

// ---------- on the decks: footbridges, and the footpaths of road bridges (bridges.js deckWalks) ----------
// A walker on a deck keeps to it: along its line at its height, in a lane (keeping left), turning back at an end that
// doesn't come down to the street, or, mostly, stepping off onto the street where one does and walking on as anyone.
// Footway area of the decks round the focus (m²), and the decks it is on, weighted by their length there.
function deckArea(fx, fz, R) {
  let a = 0; const cand = [];
  for (let i = 0; i < deckWalks.length; i++) {
    const w = deckWalks[i]; let n = 0;
    for (let k = 0; k < w.xs.length; k++) if ((w.xs[k] - fx) ** 2 + (w.zs[k] - fz) ** 2 < R * R) n++;
    if (!n) continue;
    const width = w.lanes.reduce((t, [lo, hi]) => t + Math.max(0.5, hi - lo), 0), len = w.len * n / w.xs.length;
    a += len * width; cand.push([i, len * width]);
  }
  return { a, cand };
}
const dp = { x: 0, z: 0, y: 0, h: 0 };
// The point s along deck walk w, `lane` left of its line: x, z, y and the heading along it.
function deckPoint(w, s, lane) {
  const S_ = w.s, n = S_.length;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S_[m] <= s) lo = m; else hi = m; }
  const u = Math.max(0, Math.min(1, (s - S_[lo]) / Math.max(1e-6, S_[hi] - S_[lo])));
  const dx = w.xs[hi] - w.xs[lo], dz = w.zs[hi] - w.zs[lo], l = Math.hypot(dx, dz) || 1;
  dp.x = w.xs[lo] + dx * u - dz / l * lane; dp.z = w.zs[lo] + dz * u + dx / l * lane;
  dp.y = w.ys[lo] + (w.ys[hi] - w.ys[lo]) * u; dp.h = Math.atan2(dx, dz);
  return dp;
}
const inView = (x, y, z) => {
  if ((x - camera.position.x) ** 2 + (z - camera.position.z) ** 2 > 160 * 160) return false;
  sph.center.set(x, y + 0.9, z); sph.radius = 1.2; return frustum.intersectsSphere(sph);
};
function spawnDeck(p, anywhere) {
  const { x: fx, z: fz, r: R } = focus, cand = area.cand, tot = area.deck;
  for (let tries = 0; tries < 20; tries++) {
    let r = Math.random() * tot, i = 0;
    while (i < cand.length - 1 && (r -= cand[i][1]) > 0) i++;
    const wi = cand[i][0], w = deckWalks[wi], s = Math.random() * w.len, [lo, hi] = w.lanes[Math.floor(Math.random() * w.lanes.length)];
    const dd = Math.random() < 0.5 ? 1 : -1, mid = (lo + hi) / 2, half = (hi - lo) / 2;
    // Keeping left: the left half of the lane going up the line, the right half coming back (a footpath's own lane
    // the same way, mirrored in it).
    const lane = mid + half * (0.15 + Math.random() * 0.75) * (dd > 0 ? 1 : -1);
    const q = deckPoint(w, s, lane);
    if ((q.x - fx) ** 2 + (q.z - fz) ** 2 > R * R || !inTile(q.x, q.z) || deckWet(q.x, q.y, q.z)) continue;
    if (q.y < 8 && fieldTex?.image?.data?.length !== S.NX * S.NY * 4) continue;   // the water not in yet: not on a low deck
    if (!anywhere && inView(q.x, q.y, q.z)) continue;
    setUp(p, 0.03);
    p.mode = DECK; p.dk = wi; p.ds = s; p.dl = lane; p.dd = dd; p.lim = DRY;
    p.x = q.x; p.z = q.z; p.y = q.y; p.yx = q.x; p.yz = q.z; p.h = dd > 0 ? q.h : q.h + Math.PI;
    return true;
  }
  return false;
}
// Water over a deck's surface there (a boardwalk under the flood).
// The model's own depth there: over the river the drawn field doesn't carry it.
const deckWet = (x, y, z) => { const c = cellAt(x, z); return c >= 0 && !!S.h && S.h[c] > 0.01 && groundAt(x, z) + S.h[c] * W.vex > y - 0.05; };
function deckWalk(p, dt, v) {
  const w = deckWalks[p.dk];
  if (!w) { p.mode = WALK; p.dk = -1; newWay(p); return; }
  p.ds += p.dd * v * dt;
  if (p.ds < 0 || p.ds > w.len) {
    const e = p.ds < 0 ? 0 : 1; p.ds = e ? w.len : 0;
    const q = deckPoint(w, p.ds, p.dl);
    if (w.down[e] && G(q.x, q.z) > 0 && Math.random() < 0.8) {          // down onto the street, and on along it
      p.mode = WALK; p.dk = -1; p.x = q.x; p.z = q.z; p.y = standAt(q.x, q.z); p.yx = p.x; p.yz = p.z; newWay(p);
      return;
    }
    p.dd = -p.dd; const [lo, hi] = w.lanes.find(([a, b]) => p.dl >= a - 0.01 && p.dl <= b + 0.01) || w.lanes[0]; p.dl = lo + hi - p.dl;
  }
  const q = deckPoint(w, p.ds, p.dl);
  // The water over the deck where they stand (it rose, or they were put there before the water was in): away from
  // it, and gone once out of sight. Off the model's edge, or water over the deck ahead: back the other way.
  p.tick ^= 1;
  if (p.tick && !p.gone && deckWet(q.x, q.y, q.z)) p.gone = true;
  const ax = q.x + Math.sin(q.h) * p.dd * 2.5, az = q.z + Math.cos(q.h) * p.dd * 2.5;
  if (!inTile(ax, az) || (!p.tick && deckWet(ax, q.y, az))) {
    p.dd = -p.dd; const [lo, hi] = w.lanes.find(([a, b]) => p.dl >= a - 0.01 && p.dl <= b + 0.01) || w.lanes[0]; p.dl = lo + hi - p.dl;
  }
  p.x = q.x; p.z = q.z; p.y = q.y; p.yx = q.x; p.yz = q.z;
  turnTo(p, p.dd > 0 ? q.h : q.h + Math.PI, 5, dt);
}
// Near the river, now and then a jogger: in running gear (shorts, short sleeves, nothing carried), 2.6–3.3 m/s,
// mornings and evenings most; not at night or in more than a drizzle.
const RIVER = [12, 24, 36, 48].flatMap(r => Array.from({ length: 8 }, (_, k) => [Math.sin(k * Math.PI / 4) * r, Math.cos(k * Math.PI / 4) * r]));
function jogger(p) {
  if (p.look[3] < KID || p.look[14] || drawnRain() > 2 || HR < 5 || HR >= 21) return;   // drizzle doesn't stop them
  if (Math.random() > (HR < 9 || (HR >= 16 && HR < 20) ? 0.45 : 0.2)) return;
  if (!RIVER.some(([dx, dz]) => { const c = cellAt(p.x + dx, p.z + dz); return c >= 0 && S.kind[c] === KIND.CHANNEL; })) return;
  p.jog = true; p.v = 2.6 + Math.random() * 0.7; p.walkG = G_RUN; p.lim = DRY;
  const L = p.look;
  L[7] = 1; L[12] = 0; L[13] = 0; L[18] = 1; if (L[17] >= 2) L[17] -= 2;
}
// ---------- groups: a leader and one or two walking beside it ----------
// Out of a group: a follower walks on alone; a leader's followers do.
function ungroup(p) {
  if (p.lead) { const f = p.lead.fol, i = f.indexOf(p); if (i >= 0) f.splice(i, 1); p.lead = null; if (p.mode === FOLLOW) { p.mode = WALK; newWay(p); } }
  if (p.fol?.length) { for (const f of p.fol) { f.lead = null; if (f.mode === FOLLOW) { f.mode = WALK; newWay(f); f.h = p.h; } } p.fol = []; }
}
// About a quarter of new walkers bring one or two others (who share their pace and how deep they'll wade).
function addGroup(p, room) {
  if (room < 1 || p.look[14] || p.jog || p.mode === DECK || Math.random() > 0.27) return 0;
  const n = room > 1 && Math.random() < 0.25 ? 2 : 1;
  p.v = Math.min(p.v, 1.15 + Math.random() * 0.15);
  const fx = Math.sin(p.h), fz = Math.cos(p.h);
  for (let k = 0; k < n; k++) {
    const f = pool.pop() || newPerson();
    setUp(f, 0);
    f.lead = p; f.mode = FOLLOW; f.lim = p.lim; f.v = p.v;
    f.side = n === 1 ? (Math.random() < 0.5 ? -0.62 : 0.62) : (k ? 0.62 : -0.62); f.rank = k + 1;
    f.h = p.h; f.lastDoor = p.lastDoor;
    // Beside the leader; coming out of a door, behind it in the doorway.
    if (p.mode === EXIT) putAt(f, p.x - p.nxD * 0.8 * (k + 1), p.z - p.nzD * 0.8 * (k + 1));
    else {
      const bx = p.x + fz * f.side, bz = p.z - fx * f.side;
      if (roomAt(bx, bz, p.lim) >= 0.3) putAt(f, bx, bz);
      else if (roomAt(p.x - fx * 0.95 * (k + 1), p.z - fz * 0.95 * (k + 1), p.lim) >= 0.3) putAt(f, p.x - fx * 0.95 * (k + 1), p.z - fz * 0.95 * (k + 1));
      else putAt(f, p.x - fx * 0.4, p.z - fz * 0.4);
    }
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
  if (L.mode === ESCAPE || (L.mode !== CROSS && L.mode !== ENTER && L.mode !== EXIT && roomAt(tx, tz, p.lim) < 0.25)) {
    tx = L.x - fx * 0.95 * p.rank; tz = L.z - fz * 0.95 * p.rank;
    if (L.mode !== ESCAPE && roomAt(tx, tz, p.lim) < 0.1) { tx = L.x - fx * 0.5; tz = L.z - fz * 0.5; }
  }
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
  for (let s = 2; s <= max; s += 2) if (G(x + sx * s, z + sz * s) < 0.3 || waterAt(x + sx * s, z + sz * s) > lim) return s - 2;
  return max;
}
// Fresh plans: a new way to go is chosen (open ground), and the way along the kerb is taken from where they face.
function newWay(p) { p.goal = null; p.gx = null; p.dir = NaN; }
// Where they mean to go next on open ground: a point along the longest clear, dry run of footpath, mostly onward,
// 10–40 m off. Kept until reached (or blocked); with nowhere 4 m clear, it's a dead end.
function pickGoal(p) {
  let best = p.h, bw = -1, br = 0;
  const on = p.dir === p.dir ? p.dir : p.h;
  for (let k = 0; k < 16; k++) {
    const a = k * Math.PI / 8 + (Math.random() - 0.5) * 0.3, run = openRun(p.x, p.z, a, p.lim);
    const w = run * (1.4 + Math.cos(wrap(a - on))) * (0.5 + Math.random());
    if (w > bw) { bw = w; best = a; br = run; }
  }
  if (br < 4) { p.gx = null; return false; }
  // Back the way they came counts as turning round: the second time in 90 s, it's a dead end (deadEnd chooses).
  const back = Math.cos(wrap(best - on)) < -0.3;
  if (back && tNow - p.turnT < 90 && !p.lead) { p.gx = null; return false; }
  if (back) p.turnT = tNow;
  const L = Math.min(br - 1.5, 10 + Math.random() * 30);
  p.gx = p.x + Math.sin(best) * L; p.gz = p.z + Math.cos(best) * L; p.goalT = L / p.v + 8; p.cool = 1.5;
  return true;
}
// Room to stand on: the footpath, less where the water is deeper than they'll go.
const roomAt = (x, z, lim) => { const g = G(x, z); return g < 0.3 ? g : waterAt(x, z) > lim ? -1 : g; };
// Along the footpath: follow the kerb at the walker's own distance the way they're going, or on open ground walk to
// the point they're making for; never off the footpath or into water deeper than they'll wade. Where the way ends
// (the footpath stops, the water starts, the model's edge), `deadEnd` decides what they do, once.
function walk(p, dt, v) {
  const x = p.x, z = p.z, d = K(x, z);
  if (p.dir !== p.dir) p.dir = p.h;
  let ang;
  if (d > -1 && d < 9) {
    let gx = K(x + 0.6, z) - K(x - 0.6, z), gz = K(x, z + 0.6) - K(x, z - 0.6);
    const gl = Math.hypot(gx, gz);
    if (gl > 1e-3) {
      gx /= gl; gz /= gl;
      let tx = -gz, tz = gx;
      if (tx * Math.sin(p.dir) + tz * Math.cos(p.dir) < 0) { tx = -tx; tz = -tz; }
      let want = Math.min(p.pref, d + B(x, z) - 0.8);              // a narrow footpath: between kerb and wall
      if (raining && !umbrellaUp(p) && B(x, z) < 8) want = d + B(x, z) - 0.8;   // rain, no umbrella: along the shopfronts, under the awnings
      want = Math.max(0.6, want);
      const e = Math.max(-0.7, Math.min(0.7, (want - d) * 0.6));
      ang = Math.atan2(tx + gx * e, tz + gz * e);
    } else ang = p.dir;
    p.gx = null;
  } else {                                                            // open ground: to the point they're making for
    p.goalT -= dt;
    if ((p.gx == null || p.goalT <= 0 || (p.gx - x) ** 2 + (p.gz - z) ** 2 < 4) && !pickGoal(p)) { deadEnd(p, "way"); if (p.mode !== WALK) return; }
    ang = p.gx == null ? p.dir : Math.atan2(p.gx - x, p.gz - z) + 0.06 * Math.sin(p.phase * 0.11 + p.pref * 3);
  }
  // Where they mean to go: from the kerb or the point ahead only, never from the steering below (which turns them
  // round poles and along the footpath's edge, and would otherwise wind their intent round, a little a frame, until
  // they walked back the way they came).
  p.dir = ang;
  ang = avoid(p, ang);                                                // give way to people near the camera
  // Keep to dry footpath: turn toward the side with more room until 1.3 m ahead has some; up to a right angle
  // either way. Past that the way has ended.
  const ok = a => roomAt(x + Math.sin(a) * 1.3, z + Math.cos(a) * 1.3, p.lim);
  if (G(x, z) < 0.1) {                                                // off it (a crossing's end, a narrow spot): back on
    const gx = G(x + 0.6, z) - G(x - 0.6, z), gz = G(x, z + 0.6) - G(x, z - 0.6);
    if (gx || gz) ang = Math.atan2(gx, gz);
  } else if (ok(ang) < 0.3) {
    let best = null;
    for (const da of [0.35, 0.7, 1.1, 1.5]) {
      const a = ok(ang + da), b = ok(ang - da);
      if (Math.max(a, b) >= 0.3) { best = ang + (a >= b ? da : -da); break; }
    }
    if (best == null && p.gx != null && tNow > p.cool) { p.cool = tNow + 1.5; if (pickGoal(p)) best = Math.atan2(p.gx - x, p.gz - z); }
    if (best == null) { deadEnd(p, waterAt(x + Math.sin(ang) * 1.3, z + Math.cos(ang) * 1.3) > p.lim ? "water" : "way"); if (p.mode !== WALK) return; ang = p.dir; }
    else ang = best;
  }
  turnTo(p, ang, 2.6, dt);
  v *= p.slow * Math.max(0.15, Math.cos(wrap(ang - p.h)));          // slowing to turn round
  const nx = x + Math.sin(p.h) * v * dt, nz = z + Math.cos(p.h) * v * dt;
  if (roomAt(nx, nz, p.lim) < 0.05 && roomAt(x, z, p.lim) >= 0.05) { if (Math.cos(wrap(ang - p.h)) > 0.7) deadEnd(p, "way"); }   // blocked: don't step
  else { p.x = nx; p.z = nz; }
}
// The way on has ended. Once in a while that's nothing: they turn round and go back the way they came. A second
// time within 90 s they're on a closed stretch, and do something else, once: cross the road at a crossing near by,
// or straight over where it's dry and quiet, or go in at a door, or else stand and look (at the water, if that's
// what stopped them) and leave once nobody sees. At the model's edge they turn back and leave once out of sight.
function deadEnd(p, why) {
  const t = tNow;
  if (t < p.deT) return;
  p.deT = t + 1.5;
  if (p.wading && !p.lead) { startEscape(p); return; }                // never turned round in the water: out of it
  if (!inTile(p.x, p.z, 8)) p.gone = true;                          // the model's edge: they leave once out of sight
  if (t - p.turnT > 90 || p.lead) { p.turnT = t; turnBack(p); return; }
  p.turnT = -1e9;
  const again = t - p.stuckT < 150;                                   // shut in over there too: no more crossing back
  p.stuckT = t;
  if ((!again && t - p.crossT > 40 && (crossNear(p) || jaywalk(p))) || doorOut(p)) return;
  p.mode = LOOK; p.timer = 40 + Math.random() * 80; p.faceH = p.h; p.looked = true; p.gone = true;
}
function turnBack(p) { p.goal = null; p.gx = null; p.dir = wrap(p.h + Math.PI); }
// A mapped crossing within 40 m that they can walk to along dry footpath, with the road dry and footpath over there.
function crossNear(p) {
  const kx = Math.floor(p.x / 20), kz = Math.floor(p.z / 20);
  let best = null, bd = 1600;
  for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (const e of xb.get((kx + a) * 4096 + kz + b) || []) {
    const [c, s, ex, ez] = e, d2 = (ex - p.x) ** 2 + (ez - p.z) ** 2;
    if (d2 > bd || c.id === p.lastX || waterAt(c.x, c.z) > 0.05) continue;
    const far = 1 - s, fx = c.x + c.nx * sideOf(far) * c.r[far], fz = c.z + c.nz * sideOf(far) * c.r[far];
    if (G(fx, fz) < 0.2 || waterAt(fx, fz) > DRY || !clearWay(p.x, p.z, ex, ez)) continue;
    bd = d2; best = e;
  }
  if (!best) return false;
  const [c, s] = best;
  p.mode = APPROACH; p.cx = c; p.cs = s; p.lastX = c.id; p.jit = (Math.random() - 0.5) * 1.2; p.back = Math.random() * 0.4; p.goT = 0; p.react = 0.2 + Math.random() * 1.3; p.timer = 0;
  return true;
}
// Straight over the road from where they stand, where it's dry and the far kerb is within 26 m: a crossing of their
// own, taken like a zebra (when no moving car is within 20 m).
function jaywalk(p) {
  const x0 = p.x, z0 = p.z, k0 = K(x0, z0);
  if (k0 > 8 || p.look[14]) return false;
  let gx = K(x0 + 0.6, z0) - K(x0 - 0.6, z0), gz = K(x0, z0 + 0.6) - K(x0, z0 - 0.6);
  const gl = Math.hypot(gx, gz);
  if (gl < 1e-3) return false;
  gx /= gl; gz /= gl;
  let a = -1, b = -1;
  for (let s = 0.5; s < k0 + 32; s += 0.5) {
    const x = x0 - gx * s, z = z0 - gz * s, k = K(x, z);
    if (B(x, z) < 0.2 || !inTile(x, z, 4)) return false;
    if (a < 0) { if (k < 0) a = s; continue; }
    if (waterAt(x, z) > 0.05) return false;
    if (k > 0.3) { b = s; break; }
  }
  if (a < 0 || b < 0 || b - a > 26) return false;
  let e = b;
  while (e < b + 4 && G(x0 - gx * e, z0 - gz * e) < 0.4) e += 0.25;
  if (G(x0 - gx * e, z0 - gz * e) < 0.4 || waterAt(x0 - gx * e, z0 - gz * e) > DRY) return false;
  const m = (a + b) / 2;
  const c = { id: -1, x: x0 - gx * m, z: z0 - gz * m, tx: -gz, tz: gx, nx: gx, nz: gz, r: [e - m, m - a + 0.7], g: -1, ph: 0 };
  p.mode = APPROACH; p.cx = c; p.cs = 1; p.jit = 0; p.back = 0; p.goT = 0; p.react = 0.3 + Math.random(); p.timer = 0;
  return true;
}
// A door within 25 m reached along dry footpath: in they go (their group too).
function doorOut(p) {
  if (p.jog) return false;
  const kx = Math.floor(p.x / 20), kz = Math.floor(p.z / 20);
  let best = null, bd = 625;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const d of DB.get((kx + a) * 4096 + kz + b) || []) {
    const fx = d.x + d.nx * 0.7, fz = d.z + d.nz * 0.7, d2 = (fx - p.x) ** 2 + (fz - p.z) ** 2;
    if (d2 < bd && waterAt(fx, fz) <= DRY && clearWay(p.x, p.z, fx, fz)) { bd = d2; best = d; }
  }
  if (!best) return false;
  goIn(p, best); p.fol.forEach((f, k) => goIn(f, best, k ? 0.45 : -0.45));
  return true;
}

// ---------- out of the water ----------
// Anyone the water reaches (deeper than they'd wade) walks out by the shortest way to dry footpath, and keeps to it.
// The way is a field of distances to dry ground over the walkable 2 m squares round the focus (footpath, open ground,
// the road; not buildings, the river or the tile's edge), each step costing more the deeper the water, worked out a
// slice a frame whenever the drawn water changes (Dijkstra from the dry footpath outward). A walker steps to the
// neighbouring square nearest dry ground, and on to the next once there; out of the field, toward the shallowest
// water near by, held for a few seconds.
const DG = 2, DRAD = 130;
let dryF = null, dryJob = null, dryNext = 0, dryVer = -1;
function* dryBuild(fx, fz, ver) {
  const n = Math.ceil(2 * DRAD / DG), x0 = fx - DRAD, z0 = fz - DRAD, N = n * n;
  const d = new Float32Array(N).fill(Infinity), cost = new Float32Array(N), src = [];
  const g0 = (4 - 0.3) / 8 * 255;
  for (let j = 0; j < n; j++) {
    if (j % 20 === 19) yield;
    for (let i = 0; i < n; i++) {
      const x = x0 + (i + 0.5) * DG, z = z0 + (j + 0.5) * DG, k = j * n + i;
      if (!inTile(x, z, 1) || B(x, z) < 0.3) continue;
      const c = cellAt(x, z);
      if (c < 0 || S.kind[c] === KIND.CHANNEL) continue;
      const foot = samp(F.g, x, z, 255) <= g0 && B(x, z) > 0.65, w = waterAt(x, z);
      if (w < 0.02 && foot) { d[k] = 0; src.push(k); cost[k] = 1; continue; }
      cost[k] = (foot ? 1 : 1.25) + 3 * Math.min(w, 1.5);
    }
  }
  // Dijkstra from the dry footpath, a binary heap of (distance, square).
  let hk = new Int32Array(4096), hd = new Float32Array(4096), hn = 0;
  const push = (k, v) => {
    if (hn >= hk.length) { const a = new Int32Array(hk.length * 2), b = new Float32Array(hk.length * 2); a.set(hk); b.set(hd); hk = a; hd = b; }
    let i = hn++;
    while (i > 0) { const q = (i - 1) >> 1; if (hd[q] <= v) break; hk[i] = hk[q]; hd[i] = hd[q]; i = q; }
    hk[i] = k; hd[i] = v;
  };
  const pop = () => {
    const k = hk[0], last = --hn, lk = hk[last], lv = hd[last];
    let i = 0;
    for (;;) { let c = 2 * i + 1; if (c >= hn) break; if (c + 1 < hn && hd[c + 1] < hd[c]) c++; if (hd[c] >= lv) break; hk[i] = hk[c]; hd[i] = hd[c]; i = c; }
    hk[i] = lk; hd[i] = lv;
    return k;
  };
  for (const k of src) {                                              // only the dry squares at the edge of wet or road
    const i = k % n, j = (k / n) | 0;
    if ((i > 0 && cost[k - 1] && d[k - 1]) || (i < n - 1 && cost[k + 1] && d[k + 1]) || (j > 0 && cost[k - n] && d[k - n]) || (j < n - 1 && cost[k + n] && d[k + n])) push(k, 0);
  }
  let pops = 0;
  while (hn) {
    const k = pop(), dk = d[k], i = k % n, j = (k / n) | 0;
    if (++pops % 3000 === 0) yield;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
      const q = jj * n + ii;
      if (!cost[q] || (di && dj && (!cost[j * n + ii] || !cost[jj * n + i]))) continue;   // no corners cut
      const v = dk + (di && dj ? 1.414 : 1) * DG * (cost[k] + cost[q]) / 2;
      if (v < d[q]) { d[q] = v; push(q, v); }
    }
  }
  return { x0, z0, n, d, cost, ver };
}
// The next point toward dry ground from (x, z), or null (dry already, or no way known).
function dryStep(x, z) {
  const f = dryF;
  if (!f) return null;
  const i = Math.floor((x - f.x0) / DG), j = Math.floor((z - f.z0) / DG), n = f.n;
  if (i < 1 || j < 1 || i >= n - 1 || j >= n - 1) return null;
  const k = j * n + i;
  let best = f.d[k], bk = -1;
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
    if (!di && !dj) continue;
    const q = (j + dj) * n + i + di;
    if (di && dj && (!f.cost[j * n + i + di] || !f.cost[(j + dj) * n + i])) continue;
    if (f.d[q] < best) { best = f.d[q]; bk = q; }
  }
  if (bk < 0 || best === Infinity) return null;
  return [f.x0 + (bk % n + 0.5) * DG, f.z0 + (((bk / n) | 0) + 0.5) * DG];
}
function startEscape(p) {
  release(p);
  if (p.mode === SIT || p.mode === WATCH) p.sitAmt = 0;
  for (const f of p.fol) if (f.mode === SIT || f.mode === WATCH) { release(f); f.mode = FOLLOW; }
  p.mode = ESCAPE; p.ex = null; p.escT = 0; p.ox = p.x; p.oz = p.z; p.goal = null; p.gx = null;
}
// Once dry: about four in ten stop and look back at the water a while; the rest walk on, away from it.
function endEscape(p) {
  p.mode = WALK; p.ex = null; p.turnT = tNow; p.deT = tNow + 1.5; p.wetFor = 0;
  const back = Math.atan2(p.ox - p.x, p.oz - p.z);
  if (!p.jog && !p.lead && Math.random() < 0.4) { p.mode = LOOK; p.timer = 15 + Math.random() * 50; p.faceH = back; p.looked = true; return; }
  p.dir = wrap(back + Math.PI); p.gx = null;
}
function escape(p, dt, v) {
  if (p.ex == null || (p.ex - p.x) ** 2 + (p.ez - p.z) ** 2 < 0.36) {
    const q = dryStep(p.x, p.z);
    if (q) { p.ex = q[0] + (Math.random() - 0.5) * 0.6; p.ez = q[1] + (Math.random() - 0.5) * 0.6; }
    else if (p.ex == null || tNow > p.escHold) {                       // no way known: the shallowest water near by
      let best = Infinity;
      for (let k = 0; k < 16; k++) {
        const a = k * Math.PI / 8, x = p.x + Math.sin(a) * 3, z = p.z + Math.cos(a) * 3, w = waterAt(x, z) - (G(x, z) > 0.2 ? 0.05 : 0);
        if (B(x, z) > 0.3 && w < best) { best = w; p.ex = x; p.ez = z; }
      }
      p.escHold = tNow + 3;
    }
  }
  if (p.ex != null) stepTo(p, p.ex, p.ez, v, dt);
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
  if (p.mode === DECK) { p.wading = false; p.stride = 1; p.vk = (1 + 0.09 * Math.sin(t * 0.23 + p.seed * 9)) * (raining && !umbrellaUp(p) ? 1.3 : 1); return; }
  const here = waterAt(p.x, p.z);
  p.wading = here > 0.02;
  p.vk = (1 + 0.09 * Math.sin(t * 0.23 + p.seed * 9)) * (p.wading ? 0.45 : 1) * (raining && !p.jog && !umbrellaUp(p) ? 1.3 : 1);   // hurrying in the rain
  p.stride = p.wading ? 0.6 : p.jog ? 1.35 : 1;
  if (p.mode === ESCAPE) {                                            // on the way out: dry footpath underfoot ends it
    p.escT += 0.35;
    if (here < DRY + 0.01 && G(p.x, p.z) > 0.1) endEscape(p);
    else if (p.escT > 30) p.gone = true;                              // no way out found: they leave once out of sight
    return;
  }
  if (p.mode === SIT) { if (here > DRY * 0.5) standUp(p); return; }
  if (p.mode === WATCH) { if (here > DRY * 0.5 || (p.slot && waterAt(p.slot.x, p.slot.z) > DRY) || (p.stage && p.vant?.gone)) leaveWatch(p); return; }
  if (p.mode === FOLLOW || p.mode === ENTER || p.mode === EXIT) {
    if (p.mode === FOLLOW && here > p.lim + 0.05 && p.lead?.mode !== ESCAPE) ungroup(p);   // left behind in the water: on their own
    if (p.mode !== FOLLOW) return;
    if (p.lead) return;
  }
  // The water came to them (deeper than they'd wade, or any at all where they stand still): out of it.
  if (here > p.lim + 0.01 || (here > DRY + 0.02 && (p.mode === LOOK || p.mode === WAIT || p.mode === BROWSE || p.mode === APPROACH))) { startEscape(p); return; }
  p.wetFor = 0;
  // A wader crosses shallow water; one still in it after 20 s heads for dry ground.
  p.wadeT = p.wading ? p.wadeT + 0.35 : 0;
  if (p.wadeT > 20 && !p.lead) { startEscape(p); return; }
  // Water ahead, first seen: about a third stop at the edge to look a while (not wading, not with a group in tow).
  if (p.mode === WALK && t > p.sawT && !p.looked && !p.jog && !p.wading) {
    const a = p.dir === p.dir ? p.dir : p.h, w = waterAt(p.x + Math.sin(a) * 2.5, p.z + Math.cos(a) * 2.5);
    if (w > p.lim) {
      p.sawT = t + 20;
      if (Math.random() < 0.35) { p.mode = LOOK; p.timer = 20 + Math.random() * 60; p.looked = true; p.faceH = a; return; }
    }
  }
  if (p.mode !== WALK) return;
  // Stalled where they stand while meaning to walk (wedged on a footpath's edge, say): decide afresh.
  if ((p.x - p.sx) ** 2 + (p.z - p.sz) ** 2 < 0.01 && p.slow > 0.5) { p.stall += 0.35; if (p.stall > 2.5) { p.stall = 0; p.deT = 0; deadEnd(p, "way"); return; } }
  else p.stall = 0;
  p.sx = p.x; p.sz = p.z;
  // On a small patch of footpath: over the road within 20 s, at a crossing near by or straight over.
  const isl = smallPatch(p.x, p.z);
  p.islT = isl ? p.islT + 0.35 : 0;
  if (isl && p.islT > 20 && t - p.crossT > 20) { p.islT = 0; if (crossNear(p) || jaywalk(p)) return; }
  if (p.jog) return;                                                  // a jogger runs on
  // Two who pass each other near the walker now and then stop to talk a while.
  if (p.near && !p.fol.length && !p.walkG && !p.wading && p.look[3] >= KID && t > p.seatCool && Math.random() < 0.05 && chat(p, t)) return;
  // A seat they pass (a bench, a bus stop, a café table for the whole group), or a place to watch the flood from.
  if (!p.wading && !p.look[14] && t > p.seatCool && nSeated < people.length * 0.25) {
    const st = seatNear(p);
    if (st) { p.lastSeat = st.tbl ? st.tbl.seats[0].id : st.id; if (Math.random() < seatWant(st)) { takeSeat(p, st, t); return; } }
  }
  if (vants.length && !p.wading && !p.look[14] && t > p.watchCool && joinWatch(p, t)) return;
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
    if (c.id === p.lastX || t - p.crossT < 40 || (ex - p.x) ** 2 + (ez - p.z) ** 2 > 6.25) continue;
    p.lastX = c.id;
    if (Math.random() > (isl ? 1 : 0.5) || waterAt(c.x, c.z) > 0.05) return;        // walks on, or the road is flooded
    const far = 1 - s;
    const fx = c.x + c.nx * sideOf(far) * c.r[far], fz = c.z + c.nz * sideOf(far) * c.r[far];
    if (G(fx, fz) < 0.2 || waterAt(fx, fz) > p.lim) return;           // no footpath over there, or it's under water
    p.mode = APPROACH; p.cx = c; p.cs = s; p.jit = (Math.random() - 0.5) * 2.2; p.back = Math.random() * 0.7; p.goT = 0; p.react = 0.2 + Math.random() * 1.3; p.timer = 0;
    return;
  }
}
const sideOf = s => (s ? 1 : -1);
// Someone coming the other way within a few steps, on their own too: both stop where they are, facing each other.
function chat(p, t) {
  const n = near(p.x, p.z, 2.6), hx = Math.sin(p.h), hz = Math.cos(p.h);
  for (let k = 0; k < n; k++) {
    const e = NB[k];
    if (e === p || e.walker || e.mode !== WALK || e.jog || e.fol.length || e.walkG || e.wading || e.look[3] < KID || e.look[14] || p.look[14] || t < e.seatCool) continue;
    const dx = e.x - p.x, dz = e.z - p.z, d = Math.hypot(dx, dz);
    if (d < 0.9 || d > 2.6 || dx * hx + dz * hz < 0.5 * d || Math.sin(e.h) * hx + Math.cos(e.h) * hz > -0.6) continue;
    const dur = 12 + Math.random() * 35, mk = (m, o) => {
      const st = { id: -1, x: m.x, z: m.z, h: Math.atan2(o.x - m.x, o.z - m.z), sit: 0, kind: CHAT, w: 1, ax: m.x, az: m.z, tbl: null, y: m.y, taken: m };
      m.mode = SIT; m.seat = st; m.stage = 2; m.sitT = 0.9; m.sitAmt = 0; m.timer = dur; m.seatCool = t + 120; m.gT = 0; m.mate = o; m.gw = 0;
    };
    mk(p, e); mk(e, p);
    return true;
  }
  return false;
}
function waitPoint(p, s) {
  const c = p.cx, sg = sideOf(s), r = c.r[s] + p.back;
  return [c.x + c.nx * sg * r + c.tx * p.jit, c.z + c.nz * sg * r + c.tz * p.jit];
}

function advance(p, dt, t) {
  p.next -= dt;
  if (p.next <= 0) { p.next = 0.3 + Math.random() * 0.1; check(p, t); }
  let moving = true;
  const v = p.v * p.vk;
  if (p.bump > t && (p.mode === WALK || p.mode === FOLLOW)) {        // walked into: a moment's stop
    p.sp = 0; p.amp += -p.amp * Math.min(1, dt * 5);
    return;
  }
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
      if (waterAt(c.x, c.z) > 0.05 || p.timer > 150) { p.mode = WALK; newWay(p); kerbHeading(p); }
      else if (p.goT > p.react) p.mode = CROSS;
      break;
    }
    case CROSS: {
      const [x, z] = waitPoint(p, 1 - p.cs);
      if (stepTo(p, x, z, v * 1.08, dt)) {
        const c = p.cx; p.mode = WALK; p.lastX = c.id; p.crossT = tNow;
        // along the road, the drier way (either, if both are)
        const a = Math.atan2(c.tx, c.tz), w0 = waterAt(p.x + c.tx * 6, p.z + c.tz * 6), w1 = waterAt(p.x - c.tx * 6, p.z - c.tz * 6);
        newWay(p); p.dir = Math.abs(w0 - w1) > 0.02 ? (w0 < w1 ? a : a + Math.PI) : a + (Math.random() < 0.5 ? Math.PI : 0);
      }
      break;
    }
    case LOOK:                                                         // a while looking (at the water), then away
      moving = false;
      turnTo(p, p.faceH, 2.5, dt);
      p.timer -= dt;
      if (p.timer < 0) { p.mode = WALK; p.gx = null; p.dir = p.h; p.deT = 0; deadEnd(p, "water"); }
      break;
    case ESCAPE:
      escape(p, dt, v);
      break;
    case DECK:
      deckWalk(p, dt, v);
      break;
    case EXIT:                                                         // out of the door onto the footpath, then along it
      if (stepTo(p, p.tx, p.tz, v * 0.9, dt)) { p.mode = WALK; newWay(p); kerbHeading(p); }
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
      if (p.timer < 0) { p.mode = WALK; newWay(p); p.dir = p.resumeH; }
      break;
    case FOLLOW:
      moving = follow(p, dt);
      break;
    case SIT: {                                                        // to the seat, sit (or stand) a while, up and on
      const st = p.seat;
      if (!st) { p.mode = p.lead ? FOLLOW : WALK; break; }
      if (p.stage === 0) { if (stepTo(p, st.ax, st.az, v * 0.85, dt)) { p.stage = 1; p.sitT = 0; } break; }
      moving = false;
      if (p.stage === 1) {
        turnTo(p, st.h, 4, dt);
        const k = Math.min(1, (p.sitT += dt) / 0.9), e = k * k * (3 - 2 * k);
        p.x = st.ax + (st.x - st.ax) * e; p.z = st.az + (st.z - st.az) * e; p.sitAmt = st.sit * e;
        if (k >= 1) p.stage = 2;
        break;
      }
      if (p.stage === 2) {
        turnTo(p, st.h, 3, dt);
        if (!(st.q && st.qi)) p.timer -= dt;                          // in a queue, the wait counts at the front
        if (st.q && st.qi && !st.q[st.qi - 1].taken) {                // the queue moves up a place
          const nx = st.q[st.qi - 1]; st.taken = null; p.seat = nx; nx.taken = p; p.stage = 0; p.timer = Math.max(p.timer, 6);
          break;
        }
        if (p.timer < 0 && !(p.lead && p.lead.mode === SIT)) {
          standUp(p); for (const f of p.fol) if (f.mode === SIT) standUp(f);
          if (st.kind === CHAT && p.mate?.mode === SIT && p.mate.seat?.kind === CHAT) standUp(p.mate);
        }
        break;
      }
      const k = Math.max(0, (p.sitT -= dt) / 0.9), e = k * k * (3 - 2 * k);
      p.x = st.ax + (st.x - st.ax) * e; p.z = st.az + (st.z - st.az) * e; p.sitAmt = st.sit * e;
      if (k <= 0) {
        release(p); p.mode = p.lead ? FOLLOW : WALK; newWay(p); p.gw = 0;
        p.h = st.h + (Math.random() < 0.5 ? 1.4 : -1.4); kerbHeading(p);
      }
      break;
    }
    case WATCH: {                                                      // to a place at the water, and a long look
      const sl = p.slot, vt = p.vant;
      if (!sl || !vt) { p.mode = p.lead ? FOLLOW : WALK; break; }
      if (p.stage === 0) { if (stepTo(p, sl.x, sl.z, v * 0.9, dt)) p.stage = 1; break; }
      moving = false;
      turnTo(p, Math.atan2(vt.wx - p.x, vt.wz - p.z), 2.5, dt);
      p.timer -= dt;
      if (p.timer < 0 && !(p.lead && p.lead.mode === WATCH)) { leaveWatch(p); for (const f of p.fol) if (f.mode === WATCH) leaveWatch(f); }
      break;
    }
  }
  if (p.near && moving && p.mode !== SIT && p.mode !== WATCH && p.mode !== DECK) separate(p, p.mode !== WALK && p.mode !== FOLLOW);
  else if (p.near && moving && p.stage === 0) separate(p, true);
  else if (meOn && !moving && !(p.mode === SIT && p.stage) && !(p.mode === WATCH && p.stage)) {
    // Standing still (at a window, waiting to cross): step aside for the walker set down or standing on them.
    const dx = p.x - me.x, dz = p.z - me.z, d2 = dx * dx + dz * dz;
    if (d2 < 0.49 && d2 > 1e-6) { const f = (0.7 - Math.sqrt(d2)) / Math.sqrt(d2), nx = p.x + dx * f, nz = p.z + dz * f; if (G(nx, nz) > 0) { p.x = nx; p.z = nz; } }
  }
  if (p.mode !== FOLLOW) p.sp = moving ? v : 0;
  const sp = p.sp;
  p.amp += ((moving ? p.stride : 0) - p.amp) * Math.min(1, dt * 5);
  if (moving) p.phase += dt * Math.PI * 2 * sp / ((p.wading ? 1.0 : p.jog ? 2.2 : 1.5) * p.look[3]);
}

// ---------- seats: benches, bus stops and café tables (smart objects) ----------
let HR = 13, nSeated = 0, raining = false;
function seatNear(p) {
  const kx = Math.floor(p.x / 20), kz = Math.floor(p.z / 20), hx = Math.sin(p.h), hz = Math.cos(p.h), party = 1 + p.fol.length;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const st of SB.get((kx + a) * 4096 + kz + b) || []) {
    const dx = st.x - p.x, dz = st.z - p.z;
    if (st.taken || dx * dx + dz * dz > 20 || dx * hx + dz * hz < -0.5) continue;
    if (st.tbl) {
      if (st.tbl.seats[0].id === p.lastSeat || party > 3) continue;
      let free = 0; for (const q of st.tbl.seats) if (!q.taken) free++;
      if (free < party || free < st.tbl.seats.length) continue;          // a table to themselves
      return st;
    }
    if (st.id === p.lastSeat || party > 1 || p.jog) continue;
    if (st.q && st.qi && !st.q[st.qi - 1].taken) continue;               // a queue: join at its end
    return st;
  }
  return null;
}
// The chance a passer-by takes this seat, by the hour and the weather (made up).
function seatWant(st) {
  if (st.kind === CAFE) return 0.4 * EAT_H[HR];
  if (st.kind === BENCH) return (HR >= 11 && HR < 14 ? 0.3 : 0.14) * (raining ? 0.25 : 1) * (HR < 6 || HR > 21 ? 0.3 : 1);
  if (st.kind === SHELTER) return raining ? 0.5 : 0.25;
  if (st.kind === WALL) return (HR >= 7 && HR < 19 ? 0.14 : 0.03) * (raining ? 0.3 : 1);
  if (st.kind === QUEUE) return 0.35 * EAT_H[HR];
  if (st.kind === BUBBLER) return HR >= 7 && HR < 20 && !raining ? 0.2 : 0;
  if (st.kind === PUB) return HR >= 17 || HR < 1 ? 0.45 : HR >= 12 && HR < 14 ? 0.08 : 0;
  if (st.kind < 0) return 0;
  return raining ? 0.05 : 0.12;
}
const seatTime = st => st.kind === CAFE ? 90 + Math.random() * 210 : st.kind === BENCH ? 40 + Math.random() * 160 : st.kind === SHELTER ? 30 + Math.random() * 110
  : st.kind === WALL ? 30 + Math.random() * 90 : st.kind === PUB ? 60 + Math.random() * 180 : st.kind === QUEUE ? 12 + Math.random() * 20 : st.kind === BUBBLER ? 4 + Math.random() * 3 : 20 + Math.random() * 70;
function takeSeat(p, st, t) {
  const party = [p, ...p.fol], free = st.tbl ? st.tbl.seats.filter(q => !q.taken) : [st], dur = seatTime(st);
  party.forEach((m, k) => {
    const q = free[k];
    m.mode = SIT; m.seat = q; q.taken = m; m.stage = 0; m.sitT = 0; m.timer = dur; m.seatCool = t + 90; m.gT = 0; m.mate = null;
  });
}
function standUp(p) {
  if (p.mode !== SIT) return;
  if (p.stage < 2) { release(p); p.mode = p.lead ? FOLLOW : WALK; newWay(p); return; }
  p.stage = 3; p.sitT = Math.min(0.9, p.sitT); p.gw = 0;
}
// What they do while sitting or waiting: on a phone, eating, talking with the people at their table, now and then
// changing; a child doesn't have a phone.
function seatGesture(p) {
  const st = p.seat, kid = p.look[3] < KID, r = Math.random();
  let company = false;
  if (st?.tbl) for (const q of st.tbl.seats) if (q.taken && q.taken !== p) { company = true; p.mate = q.taken; }
  if (!st) p.gw = 0;
  else if (st.kind === CAFE) p.gw = r < 0.5 ? G_EAT : company && r < 0.85 ? G_TALK : kid ? 0 : G_TEXT;
  else if (kid) p.gw = r < 0.25 ? G_EAT : 0;
  else if (st.kind === BENCH) p.gw = r < 0.35 ? G_TEXT : r < 0.5 && HR >= 11 && HR < 14 ? G_EAT : r < 0.57 ? G_EAR : 0;
  else if (st.kind === SHELTER) p.gw = r < 0.4 ? G_TEXT : r < 0.48 ? G_EAR : 0;
  else if (st.kind === WALL) p.gw = r < 0.4 ? G_EAR : r < (HR < 10 ? 0.6 : 0.8) ? G_TEXT : G_SIP;   // mornings, a coffee more often
  else if (st.kind === QUEUE) p.gw = r < 0.3 ? G_TEXT : 0;
  else if (st.kind === BUBBLER) p.gw = G_DRINK;
  else if (st.kind === CHAT) p.gw = r < 0.75 ? G_TALK : r < 0.9 ? G_SIP : 0;
  else if (st.kind === PUB) p.gw = kid ? 0 : r < 0.5 ? G_SIP : company && r < 0.9 ? G_TALK : G_TEXT;
  else p.gw = r < 0.4 ? G_TEXT : r < 0.5 ? G_EAR : r < 0.65 ? G_FOLD : 0;
  p.gT = tNow + 15 + Math.random() * 30;
}

// ---------- watching the flood ----------
// Places to stand beside water 30 cm deep or more (the river too once the City gauge is over 2 m): the edge cells
// of deep water near the focus, and for each the first dry footpath 3–6.5 m out from it in eight directions; the best
// in each 12 m square, then the best few at least 20 m apart. A generator, so a search can run a few hundred cells a
// frame.
const D8 = Array.from({ length: 8 }, (_, k) => [Math.sin(k * Math.PI / 4), Math.cos(k * Math.PI / 4)]);
function* vantSearch(fx, fz, R) {
  const { NX, NY, DX, h: H, kind } = S, riverOn = (S.stage ?? 0) >= 2.0, cands = new Map();
  if (!H) return [];
  const i0 = Math.max(1, Math.floor((fx - R) / DX + (NX - 1) / 2)), i1 = Math.min(NX - 2, Math.ceil((fx + R) / DX + (NX - 1) / 2));
  const j0 = Math.max(1, Math.floor((fz - R) / DX + (NY - 1) / 2)), j1 = Math.min(NY - 2, Math.ceil((fz + R) / DX + (NY - 1) / 2));
  let n = 0;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    if (++n % 600 === 0) yield;
    const c = j * NX + i, d = H[c];
    if (!(d >= 0.3)) continue;
    const river = kind[c] === KIND.CHANNEL;
    if (river && !riverOn) continue;
    if (H[c - 1] >= 0.3 && H[c + 1] >= 0.3 && H[c - NX] >= 0.3 && H[c + NX] >= 0.3) continue;   // not at the edge
    const x = cellX(i), z = cellZ(j);
    if ((x - fx) ** 2 + (z - fz) ** 2 > R * R) continue;
    for (const [dx, dz] of D8) for (const dist of [3, 4.5, 6.5]) {
      const px = x + dx * dist, pz = z + dz * dist;
      if (G(px, pz) < 0.6 || waterAt(px, pz) > 0.01 || waterAt(px - dx, pz - dz) > 0.05) continue;
      const score = Math.min(d, 1.5) + (river ? 0.5 : 0) - dist * 0.04, key = Math.floor(px / 12) * 4096 + Math.floor(pz / 12), o = cands.get(key);
      if (!o || o.score < score) cands.set(key, { x: px, z: pz, fx: -dx, fz: -dz, wx: x, wz: z, score });
      break;
    }
  }
  const out = [];
  for (const c of [...cands.values()].sort((a, b) => b.score - a.score)) {
    if (out.length >= VMAX) break;
    if (!out.some(o => (o.x - c.x) ** 2 + (o.z - c.z) ** 2 < 400)) out.push(c);
  }
  return out;
}
function runSearch(job, steps) {
  for (let k = 0; k < steps; k++) { const r = job.next(); if (r.done) { setVants(r.value || []); return true; } }
  return false;
}
// Keep the places that are still there (within 6 m), so their watchers stay; new ones get a loose arc of places
// to stand: a front row along the edge 0.9 m apart, a second row a metre back between them.
function setVants(list) {
  const next = [];
  for (const c of list) {
    const old = vants.find(o => !o.gone && (o.x - c.x) ** 2 + (o.z - c.z) ** 2 < 36);
    if (old) { old.score = c.score; if (!next.includes(old)) next.push(old); continue; }
    const v = { id: vantId++, ...c, slots: [], gone: false }, low = quality === "low";
    // Spaced along the water's edge, 1.6–2.2 m apart, one row (a second, a step back, only behind a gap).
    const n = Math.round((low ? 2 : 3) + (low ? 1 : 3) * Math.min(1, c.score / 1.5)), tx = c.fz, tz = -c.fx;
    for (const [a, b] of [[0, 0], [1.9, 0], [-1.9, 0], [3.9, 0.2], [-3.8, 0.2], [0.95, -1.5], [5.8, 0], [-5.9, 0], [-2.9, -1.5]]) {
      if (v.slots.length >= n) break;
      const x = c.x + tx * a + c.fx * b + (Math.random() - 0.5) * 0.4, z = c.z + tz * a + c.fz * b + (Math.random() - 0.5) * 0.4;
      if (G(x, z) >= 0.35 && waterAt(x, z) <= 0.01 && waterAt(x + c.fx * 0.6, z + c.fz * 0.6) <= 0.03 && v.slots.every(o => (o.x - x) ** 2 + (o.z - z) ** 2 > 2.2)) v.slots.push({ x, z, taken: null });
    }
    if (v.slots.length >= 2) next.push(v);
  }
  for (const o of vants) if (!next.includes(o)) o.gone = true;
  vants = next;
}
const curiosity = () => (HR >= 6 && HR < 22 ? 1 : 0.45);
// A straight, dry way along the footpath (1 m steps).
function clearWay(x0, z0, x1, z1) {
  const L = Math.hypot(x1 - x0, z1 - z0);
  for (let s = 1; s < L; s += 1) { const x = x0 + (x1 - x0) * s / L, z = z0 + (z1 - z0) * s / L; if (G(x, z) < 0.05 || waterAt(x, z) > DRY) return false; }
  return true;
}
// A passer-by within 30 m of a place at the water: once per place, a chance (by the hour) to go and look, with their group.
function joinWatch(p, t) {
  for (const v of vants) {
    if (v.gone || v.id === p.lastVant || (v.x - p.x) ** 2 + (v.z - p.z) ** 2 > 900) continue;
    p.lastVant = v.id;
    if (Math.random() > 0.4 * curiosity()) return false;
    const party = [p, ...p.fol], free = v.slots.filter(sl => !sl.taken).sort((a, b) => (a.x - p.x) ** 2 + (a.z - p.z) ** 2 - (b.x - p.x) ** 2 - (b.z - p.z) ** 2);
    if (free.length < party.length || !clearWay(p.x, p.z, free[0].x, free[0].z)) return false;
    const dur = 30 + Math.random() * 120;
    party.forEach((m, k) => { m.mode = WATCH; m.vant = v; m.slot = free[k]; free[k].taken = m; m.stage = 0; m.timer = dur; m.watchCool = t + 150; m.gT = 0; });
    return true;
  }
  return false;
}
function leaveWatch(p) {
  const h = p.vant ? Math.atan2(p.vant.wx - p.x, p.vant.wz - p.z) : p.h;
  release(p); p.mode = p.lead ? FOLLOW : WALK; newWay(p); p.gw = 0;
  p.dir = wrap(h + Math.PI + (Math.random() - 0.5)); p.watchCool = tNow + 150;
}
// At the water: photos with the phone held up, pointing, arms folded, a look at the phone; a child points or just looks.
function watchGesture(p) {
  const r = Math.random();
  p.gw = p.look[3] < KID ? (r < 0.3 ? G_POINT : 0) : r < 0.1 ? G_PHOTO : r < 0.22 ? G_POINT : r < 0.5 ? G_FOLD : r < 0.56 ? G_TEXT : 0;   // phones up: only a few
  p.gT = tNow + (p.gw === G_POINT ? 2.5 + Math.random() * 2 : 6 + Math.random() * 14);
  p.lookT = 0;
}

// ---------- giving way ----------
// A grid of who is where (2 m cells, 256 m square round the camera), rebuilt each frame; the walker is in it too.
const GC = 2, GN = 128, gHead = new Int32Array(GN * GN), gNext = new Int32Array(1400), NB = [];
let ents = [], gx0 = 0, gz0 = 0, meOn = false, meV = 0, tNow = 0;
const me = { x: 0, z: 0, y: 0, h: 0, sp: 0, walker: true, inside: false };
function gridBuild(cx, cz) {
  gHead.fill(-1); ents.length = 0;
  gx0 = Math.floor(cx / GC) - GN / 2; gz0 = Math.floor(cz / GC) - GN / 2;
  const add = e => {
    const i = Math.floor(e.x / GC) - gx0, j = Math.floor(e.z / GC) - gz0;
    if (i < 0 || j < 0 || i >= GN || j >= GN || ents.length >= gNext.length) return;
    gNext[ents.length] = gHead[j * GN + i]; gHead[j * GN + i] = ents.length; ents.push(e);
  };
  for (const p of people) if (!p.inside) add(p);
  if (meOn) add(me);
}
// Who stands within r (a square), into NB; returns how many.
function near(x, z, r) {
  let n = 0;
  const i0 = Math.max(0, Math.floor((x - r) / GC) - gx0), i1 = Math.min(GN - 1, Math.floor((x + r) / GC) - gx0);
  const j0 = Math.max(0, Math.floor((z - r) / GC) - gz0), j1 = Math.min(GN - 1, Math.floor((z + r) / GC) - gz0);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) for (let k = gHead[j * GN + i]; k >= 0; k = gNext[k]) NB[n++] = ents[k];
  return n;
}
const together = (p, e) => e.lead === p || p.lead === e || (p.lead && e.lead === p.lead);
// Steer round whoever is in the way within a few steps (the walker from farther): someone dead ahead or coming the
// other way is passed on the left, as Brisbane keeps left; someone off to one side, by moving away from them. Slow
// down behind someone standing or slower.
function avoid(p, ang) {
  if (!p.near) { p.slow = 1; return ang; }
  if ((p.tick ^= 1)) return ang - p.push * 0.9;              // worked out every other step
  p.slow = 1;
  const fx = Math.sin(ang), fz = Math.cos(ang), rx = -fz, rz = fx;
  let push = 0;
  const n = near(p.x, p.z, 4.2);
  for (let k = 0; k < n; k++) {
    const e = NB[k];
    if (e === p || together(p, e) || Math.abs(e.y - p.y) > 1.8) continue;   // not one on a deck over them
    const dx = e.x - p.x, dz = e.z - p.z, ahead = dx * fx + dz * fz, lat = dx * rx + dz * rz;
    const reach = e.walker ? 4 : 2.6, wide = e.walker ? 1.0 : 0.72;
    if (ahead < 0.05 || ahead > reach || lat > wide || lat < -wide) continue;
    const side = lat > 0.12 ? -1 : lat < -0.12 ? 1 : -1;
    push += side * (1 - ahead / reach) * (1 - Math.abs(lat) / wide) * (e.walker ? 1.6 : 1);
    if (ahead < 1.1 && Math.abs(lat) < 0.45 && (e.sp || 0) < p.v * 0.6) p.slow = Math.min(p.slow, Math.max(0.15, (ahead - 0.45) / 0.65));
  }
  p.push = Math.max(-1, Math.min(1, push));
  return ang - p.push * 0.9;
}
// Keep a body's width from everyone (the walker more): a moving person gives way to someone standing, sitting or
// to the walker, and two moving people half each; never off the footpath unless `free` (to a door, a seat, a crossing).
function separate(p, free) {
  const n = near(p.x, p.z, 0.8);
  for (let k = 0; k < n; k++) {
    const e = NB[k];
    if (e === p || Math.abs(e.y - p.y) > 1.8) continue;
    const dx = p.x - e.x, dz = p.z - e.z, d2 = dx * dx + dz * dz, min = e.walker ? 0.7 : together(p, e) ? 0.4 : 0.5;
    if (d2 >= min * min || d2 < 1e-6) continue;
    const d = Math.sqrt(d2), f = (min - d) * (e.walker || !e.sp ? 1 : 0.5) / d, nx = p.x + dx * f, nz = p.z + dz * f;
    if (free || G(nx, nz) > 0) { p.x = nx; p.z = nz; }
    if (e.walker && meV > 0.5 && d < 0.62 && p.bump < tNow - 2) { p.bump = tNow + 0.9; p.glance = tNow + 1.8; p.noticed = true; }
  }
}
// The walker in walk mode is kept a body's width from everyone too (walk.js). Returns the moved point (reused).
const pushed = { x: 0, z: 0 };
export function keepOffPeople(x, z, r, feet = null) {
  pushed.x = x; pushed.z = z;
  if (!mesh || !ents.length) return pushed;
  const n = near(x, z, r + 0.6);
  for (let k = 0; k < n; k++) {
    const e = NB[k];
    if (e.walker || e.inside || (feet != null && Math.abs(e.y - feet) > 1.2)) continue;   // at your level only
    const dx = pushed.x - e.x, dz = pushed.z - e.z, d = Math.hypot(dx, dz), min = r + 0.22;
    if (d < min && d > 1e-4) { pushed.x = e.x + dx / d * min; pushed.z = e.z + dz / d * min; }
  }
  return pushed;
}

// ---------- what they do with their hands, and where they look ----------
const camDir = new THREE.Vector3();
let glancing = 0;
// Within a few metres and in front of them, a walker gets a glance from about half the people they pass; one in five
// of those nods; a child the walker is looking at may wave. Once per pass; at most three looking at once.
function notice(p) {
  const dx = me.x - p.x, dz = me.z - p.z, d = Math.hypot(dx, dz);
  if (d > 10) { p.noticed = false; return; }
  if (p.noticed || d > 6.5) return;
  const rel = wrap(Math.atan2(dx, dz) - p.h);
  if (Math.abs(rel) > 1.25) return;
  p.noticed = true;
  if (glancing >= 3) return;
  const r = Math.random(), seen = -(camDir.x * dx + camDir.z * dz) / (d * Math.hypot(camDir.x, camDir.z) || 1);
  if (p.look[3] < KID && seen > 0.85 && r < 0.4 && !p.look[14]) { p.waveT = tNow + 1.8; p.glance = tNow + 2; }
  else if (r < 0.55) { p.glance = tNow + 0.8 + Math.random() * 1.2; if (Math.random() < 0.2) p.nodT = tNow + 0.3; }
}
const umbrellaUp = p => raining && p.look[13] && !p.look[14] && !p.sitAmt;
function mind(p, dt, close) {
  const t = tNow;
  // The gesture wanted now: walking, the phone some carry (not under an umbrella, which needs the hand); sitting,
  // waiting or watching, what they chose, chosen again now and then; a child's wave over all.
  let gw = p.gw;
  if (p.mode === SIT ? p.stage === 2 : p.mode === WATCH ? p.stage === 1 : false) { if (t > p.gT) (p.mode === SIT ? seatGesture : watchGesture)(p); gw = p.gw; }
  else if (p.mode === WAIT) gw = p.walkG === G_TEXT || p.walkG === G_EAR ? p.walkG : 0;
  else if (p.mode === SIT || p.mode === WATCH) gw = 0;
  else gw = umbrellaUp(p) || (p.walkG === G_RUN && !p.sp) ? 0 : p.walkG;
  if (p.waveT > t) gw = G_WAVE;
  if (p.g !== gw) { p.gb -= dt * 3; if (p.gb <= 0) { p.gb = 0; p.g = gw; } }
  else if (p.g) p.gb = Math.min(1, p.gb + dt * 2.5);
  p.gph += dt * (p.g === G_EAT ? 0.8 : 1);
  // Where the head turns: the walker for a glance; the water, looking along it; a table mate; now and then round about.
  let ty = 0, tp = p.g === G_TEXT && p.gb > 0.5 ? 0.45 : 0;
  if (close) {
    if (p.glance > t) {
      const dx = me.x - p.x, dz = me.z - p.z;
      ty = wrap(Math.atan2(dx, dz) - p.h);
      tp = Math.max(-0.4, Math.min(0.3, -Math.atan2(camera.position.y - p.y - (p.sitAmt ? 1.2 : 1.6) * p.look[3], Math.hypot(dx, dz))));
      glancing++;
    } else if (p.mode === WATCH && p.stage === 1 && p.vant) {
      if (t > p.lookT) { p.lookT = t + 3 + Math.random() * 4; p.lx = p.vant.wx + (Math.random() - 0.5) * 14; p.lz = p.vant.wz + (Math.random() - 0.5) * 14; }
      ty = wrap(Math.atan2(p.lx - p.x, p.lz - p.z) - p.h); tp = p.g === G_PHOTO ? -0.05 : 0.15;
    } else if (p.mode === SIT && p.stage === 2 && p.mate && p.mate.seat?.tbl === p.seat?.tbl && p.g !== G_TEXT) {
      if (t > p.lookT) { p.lookT = t + 3 + Math.random() * 5; p.lookYaw = Math.random() < 0.6 ? 1 : 0; }
      ty = p.lookYaw ? wrap(Math.atan2(p.mate.x - p.x, p.mate.z - p.z) - p.h) : 0; tp = 0.1;
    } else if ((p.mode === SIT && p.stage === 2) || p.mode === WAIT || p.mode === LOOK || p.mode === BROWSE) {
      if (t > p.lookT) { p.lookT = t + 3 + Math.random() * 7; p.lookYaw = Math.random() < 0.4 ? (Math.random() - 0.5) * 1.6 : 0; }
      ty = p.lookYaw; if (p.mode === LOOK) tp = 0.25;
    }
  }
  if (p.nodT < t && t < p.nodT + 0.6) tp += 0.25 * Math.sin((t - p.nodT) / 0.6 * Math.PI);
  ty = Math.max(-1.25, Math.min(1.25, ty));
  p.hy += Math.max(-3 * dt, Math.min(3 * dt, ty - p.hy));
  p.hp += Math.max(-2.5 * dt, Math.min(2.5 * dt, tp - p.hp));
}

// ---------- what they say ----------
// One bubble at a time, near the walker only, drawn by ui/bubble.js over the speaker's head. Mostly an icon for what
// is happening (a wave from someone who noticed you, a start from someone you bumped, the camera of someone filming
// the water, a cup at a café table, rain); then nothing for 30–60 s. And a few plain lines, all from the model: a
// bystander on dry ground calls you out of water deeper than 0.4 m; someone watching the water says how deep it is
// down there, or that it's still coming up or going down (the river at the City gauge over the last half hour).
export const speech = { p: null, id: 0, icon: "", text: "", t0: 0, t1: 0, seq: 0 };
let sayNext = 0, sayCheck = 0, callNext = 0;
const hist = { t: [], s: [] };                          // the river at the gauge, every 5 flood minutes
const depthWord = d => d < 0.2 ? "ankle" : d < 0.5 ? "knee" : d < 1 ? "waist" : d < 1.5 ? "chest" : null;
function say(p, icon, text, dur) {
  speech.p = p; speech.id = p.seed; speech.icon = icon; speech.text = text; speech.t0 = tNow; speech.t1 = tNow + dur; speech.seq++;
}
function riverTrend() {
  if (S.stage == null) return 0;
  const n = hist.t.length;
  if (n && (S.time < hist.t[n - 1] || S.time - hist.t[n - 1] > 3600)) { hist.t.length = 0; hist.s.length = 0; }
  if (!hist.t.length || S.time - hist.t[hist.t.length - 1] >= 300) { hist.t.push(S.time); hist.s.push(S.stage); if (hist.t.length > 12) { hist.t.shift(); hist.s.shift(); } }
  for (let k = hist.t.length - 1; k >= 0; k--) if (S.time - hist.t[k] >= 1500) { const d = S.stage - hist.s[k]; return d > 0.04 ? 1 : d < -0.04 ? -1 : 0; }
  return 0;
}
function chooseSpeech() {
  const t = tNow, cur = speech.p;
  if (cur && (cur.seed !== speech.id || cur.inside || t > speech.t1)) speech.p = null;   // done, or gone from the street
  if (!meOn) { speech.p = null; return; }
  const trend = riverTrend();
  // Out of your depth: the nearest person standing on dry ground within 15 m calls you out, and waves.
  const deep = wetAt(me.x, me.z);
  if (deep > 0.4 && t > callNext) {
    callNext = t + 25;
    let best = null, bd = 900;
    const n = near(me.x, me.z, 15);
    for (let k = 0; k < n; k++) {
      const e = NB[k];
      if (e.walker || e.inside || e.mode === SIT || e.look[3] < KID || waterAt(e.x, e.z) > 0.03) continue;
      const dx = e.x - me.x, dz = e.z - me.z, d2 = dx * dx + dz * dz;
      const sd = d2 * (dx * camDir.x + dz * camDir.z > 0.5 * Math.sqrt(d2) ? 1 : 4);   // someone in view, if any
      if (d2 > 4 && sd < bd) { bd = sd; best = e; }
    }
    if (best) { say(best, "", "Get out of the water!", 3.5); best.glance = t + 3.5; best.waveT = t + 2.5; sayNext = Math.max(sayNext, t + 12); return; }
  }
  if (speech.p || t < sayNext || t < sayCheck) return;
  sayCheck = t + 0.5;
  let pick = null, pri = 0, icon = "", text = "";
  const n = near(me.x, me.z, 6);
  for (let k = 0; k < n; k++) {
    const p = NB[k];
    if (p.walker || p.inside || (p.x - me.x) ** 2 + (p.z - me.z) ** 2 > 36) continue;
    let q = 0, ic = "", tx = "";
    if (p.bump > t) { q = 5; ic = "bump"; }
    else if (p.mode === WATCH && p.stage === 1 && p.vant && p.look[3] >= KID) {
      const c = cellAt(p.vant.wx, p.vant.wz), w = c >= 0 && S.h ? depthWord(S.h[c]) : null, r = Math.random();
      if (r < 0.3 && w) { q = 4; tx = w === "ankle" ? "It's ankle deep down there" : `It's ${w} deep down there`; }
      else if (r < 0.55 && trend) { q = 4; tx = trend > 0 ? "It's still coming up" : "It's going down now"; }
      else { q = 3; ic = p.g === G_PHOTO ? "photo" : "water"; }
    } else if (p.waveT > t) { q = 3; ic = "hand"; }
    else if (p.glance > t) {
      if (p.mode === SIT && p.seat?.kind === CAFE) { q = 2; ic = "cup"; }
      else if (raining) { q = 2; ic = "rain"; }
      else if (Math.random() < 0.35) { q = 1; ic = "hand"; }
    }
    if (q > pri) { pri = q; pick = p; icon = ic; text = tx; }
  }
  if (!pick) return;
  say(pick, icon, text, text ? 3.5 : 3);
  if (text) pick.glance = t + 2.5;
  sayNext = t + 3 + 30 + Math.random() * 30;
}

// ---------- filled when the streets come into view ----------
function seatPerson(st, lead) {
  const p = pool.pop() || newPerson();
  setUp(p, 0);
  putAt(p, st.x, st.z); p.h = st.h; p.mode = SIT; p.seat = st; st.taken = p; p.stage = 2; p.sitAmt = st.sit; p.sitT = 0.9;
  p.timer = Math.random() * seatTime(st); p.seatCool = tNow + 60;
  if (lead) { p.lead = lead; lead.fol.push(p); p.rank = lead.fol.length; p.side = p.rank === 1 ? 0.62 : -0.62; p.lim = lead.lim; p.v = lead.v; p.timer = lead.timer; }
  people.push(p);
  return p;
}
function fillSeats(fx, fz, R, budget) {
  let n = 0;
  const done = new Set(), N = seats.length, k0 = Math.floor(Math.random() * N);
  for (let i = 0; i < N; i++) {                                       // from a random place in the list, so no kind of seat starves
    const st = seats[(k0 + i) % N];
    if (n >= budget) break;
    if (st.taken || st.kind < 0 || (st.x - fx) ** 2 + (st.z - fz) ** 2 > R * R || waterAt(st.x, st.z) > DRY * 0.5) continue;
    if (st.q && st.qi && !st.q[st.qi - 1].taken) continue;               // a queue fills from the front
    if (st.tbl) {
      if (done.has(st.tbl)) continue;
      done.add(st.tbl);
      if (Math.random() > (st.kind === PUB ? seatWant(st) : EAT_H[HR] * 0.8)) continue;
      const size = Math.min(st.tbl.seats.length, 1 + Math.floor(Math.random() * 3)), lead = seatPerson(st.tbl.seats[0]);
      for (let k = 1; k < size; k++) seatPerson(st.tbl.seats[k], lead);
      n += size;
    } else if (Math.random() < share * st.w * (st.kind === BENCH ? 1.4 : st.kind >= WALL ? seatWant(st) * 2.5 : 1)) { seatPerson(st); n++; }
  }
  return n;
}
function fillVants(budget) {
  let n = 0;
  for (const v of vants) for (const sl of v.slots) {
    if (n >= budget || sl.taken || Math.random() > 0.55 * curiosity()) continue;
    const p = pool.pop() || newPerson();
    setUp(p, 0);
    putAt(p, sl.x, sl.z); p.h = Math.atan2(v.wx - sl.x, v.wz - sl.z); p.mode = WATCH; p.vant = v; p.slot = sl; sl.taken = p; p.stage = 1;
    p.timer = 10 + Math.random() * 130; p.watchCool = tNow + 150;
    people.push(p); n++;
  }
  return n;
}

// ---------- each frame ----------
export function updatePeople(dt, walking) {
  if (!mesh) return;
  if (holdOut && fakeT == null) return;                              // measurePeople is driving
  const t0 = performance.now(), camD = camera.position.distanceTo(controls.target), on = walking || camD < SHOW;
  mesh.visible = on; if (fineMesh) fineMesh.visible = on;
  if (!on) { wasOn = false; stats.drawn = 0; meOn = false; ents.length = 0; speech.p = null; return; }
  dt = Math.min(dt, 0.1);
  const t = fakeT ?? performance.now() / 1000 + tOff;
  tNow = t;
  // The walker (walk mode), for giving way, glances and bumps: where the eyes are, and how fast they move.
  if (walking) {
    const mv = meOn ? Math.hypot(camera.position.x - me.x, camera.position.z - me.z) / Math.max(dt, 1e-3) : 0;
    meV += (Math.min(mv, 8) - meV) * Math.min(1, dt * 8);
    me.h = meOn && mv > 0.05 ? Math.atan2(camera.position.x - me.x, camera.position.z - me.z) : me.h; me.sp = meV;
    me.x = camera.position.x; me.z = camera.position.z; me.y = camera.position.y - 1.65;
  } else meV = 0;
  meOn = walking;
  const fx = walking ? camera.position.x : controls.target.x, fz = walking ? camera.position.z : controls.target.z;
  const R = walking ? 170 : Math.min(240, 130 + camD * 0.3);
  const jump = !wasOn || !focus || Math.hypot(fx - focus.x, fz - focus.z) > 60 || (clock == null) !== (lastClock == null) || clock != null && Math.abs(clock - lastClock) > 600e3;
  wasOn = true; lastClock = clock;
  focus = { x: fx, z: fz, r: R };
  if (!area || jump || Math.hypot(fx - area.x, fz - area.z) > 10 || Math.abs(R - area.r) > 10 || t > area.t + 5) {
    const dk = deckArea(fx, fz, R);
    area = { x: fx, z: fz, r: R, t, a: footArea(fx, fz, R) + dk.a, deck: dk.a, cand: dk.cand };
    doorsNear = doors.filter(d => (d.x - fx) ** 2 + (d.z - fz) ** 2 < R * R);
  }
  camera.updateMatrixWorld();
  pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); frustum.setFromProjectionMatrix(pv);
  raining = drawnRain() > 0.2;
  if (clock != null) HR = new Date(clock + 10 * 3600e3).getUTCHours(); else HR = 13;
  share = targetShare() * (raining ? 0.7 : 1);
  const want = Math.min(Math.round(MAXW * (isLite() ? LITE : 1)), Math.round(area.a * FOOT * share));
  stats.want = want;
  if (jump) {
    for (const p of people) { p.lead = null; p.fol = []; release(p); }
    pool.push(...people); people = [];
    for (const st of seats) st.taken = null;
    // Places to watch the water from, found now in one go, then some at them and on the seats before the walkers.
    vants = []; vantJob = null; vantNext = t + 2.5;
    runSearch(vantSearch(fx, fz, R), 1e9);
    let room = Math.round(want * 0.45);
    room -= fillVants(Math.min(room, Math.round(want * 0.25)));
    fillSeats(fx, fz, R, room);
    for (let k = 0; k < want * 2 && people.length < want; k++) {
      const p = pool.pop() || newPerson();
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
      if (extra > 0) { release(p); ungroup(p); people.splice(k, 1); pool.push(p); extra--; continue; }
      if (!spawn(p, false)) { release(p); people.splice(k, 1); pool.push(p); }
      if (++added > 6) break;
    }
    for (let k = 0; k < 4 && people.length < want; k++) {
      const p = pool.pop() || newPerson();
      if (spawn(p, false)) { people.push(p); addGroup(p, want - people.length); } else { pool.push(p); break; }
    }
    // Places to watch the water from: searched again every few seconds, a slice a frame.
    if (vantJob) { if (runSearch(vantJob, 1)) vantJob = null; }
    else if (t > vantNext) { vantJob = vantSearch(fx, fz, R); vantNext = t + 2.5; }
  }
  // The way out of the water: worked out again, a slice a frame, when the drawn water changes (at most every 2 s) or
  // the focus moves 40 m.
  const fv = fieldTex?.version ?? 0;
  if (dryJob) { const r = dryJob.next(); if (r.done) { dryF = r.value; dryJob = null; } }
  else if (!dryF || (fv !== dryVer && t > dryNext) || Math.hypot(fx - dryF.x0 - DRAD, fz - dryF.z0 - DRAD) > 40) { dryVer = fv; dryNext = t + 2; dryJob = dryBuild(fx, fz, fv); }
  // Walkers over 120 m from the eye move every third frame, three frames at a time (followers with their leader).
  // Those within 110 m (45 m on phones) give way to each other and to the walker; within 30 m they look about.
  const ex = camera.position.x, ez = camera.position.z, ey = camera.position.y, NEAR2 = quality === "low" ? 45 * 45 : 110 * 110;
  camera.getWorldDirection(camDir);
  gridBuild(ex, ez);
  frame++; glancing = 0; nSeated = 0;
  for (let k = 0; k < people.length; k++) {
    const p = people[k];
    if (p.mode === SIT) nSeated++;
    p.acc = (p.acc || 0) + dt;
    const d2 = (p.x - ex) ** 2 + (p.z - ez) ** 2;
    if (!p.lead && (k + frame) % 3 && d2 > 120 * 120 && p.acc < 0.3) continue;
    if (p.lead && p.lead.acc > 0 && p.acc < 0.3) continue;
    p.near = d2 < NEAR2 && ey - (p.y || 0) < 150;
    const step_ = Math.min(p.acc, 0.3);
    advance(p, step_, t); p.acc = 0;
    const close = d2 < 900 && !p.inside;
    if (close && meOn) notice(p);
    mind(p, step_, close);
  }
  chooseSpeech();
  // ---------- draw ----------
  const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z, far = { m: mesh, d: data, n: 0 }, nearL = fineMesh ? { m: fineMesh, d: fineData, n: 0 } : far;
  const put = (p, sit) => {
    const d2 = (p.x - cx) ** 2 + (p.z - cz) ** 2;
    if (d2 > DRAW * DRAW) return;
    sph.center.set(p.x, p.y + 0.9, p.z); sph.radius = 1.6;
    if (!frustum.intersectsSphere(sph)) return;
    let L = d2 + (p.y + 1 - cy) ** 2 < FINE * FINE && nearL.n < nearL.m.instanceMatrix.count ? nearL : far;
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
    D[e + 24] = p.hy; D[e + 25] = p.hp; D[e + 26] = p.g ? p.g + 0.9 * p.gb : 0; D[e + 27] = p.gph;
    L.n++;
  };
  for (const p of people) {
    if (p.inside) continue;
    if (p.mode !== DECK && (p.x - p.yx) ** 2 + (p.z - p.yz) ** 2 > 0.16) { p.y = standAt(p.x, p.z); p.yx = p.x; p.yz = p.z; }
    put(p, p.sitAmt);
  }
  for (const L of fineMesh ? [far, nearL] : [far]) {
    L.m.count = L.n;
    sendFirst(L.m.instanceMatrix, L.n); sendFirst(L.d, L.n);
  }
  stats.walkers = people.length; stats.drawn = far.n + (fineMesh ? nearL.n : 0); stats.near = fineMesh ? nearL.n : 0;
  stats.ms = stats.ms * 0.95 + (performance.now() - t0) * 0.05; stats.glancing = glancing;
}

// For checks from the console: walkers, how many wanted, drawn, and the update's cost (ms a frame, smoothed).
export const peopleState = () => ({ ...stats, share, crossEnds: xb ? [...xb.values()].reduce((a, l) => a + l.length, 0) : 0, doors: doors.length,
  modes: people.reduce((a, p) => (a[p.mode]++, a), new Array(MODES).fill(0)),
  groups: people.filter(p => p.fol?.length).length, followers: people.filter(p => p.lead).length, wading: people.filter(p => p.wading).length, waders: people.filter(p => p.lim > DRY).length,
  bags: people.filter(p => p.look[12]).length, prams: people.filter(p => p.look[14]).length,
  seats: seats.length, tables: new Set(seats.filter(q => q.tbl).map(q => q.tbl)).size, sitting: people.filter(p => p.mode === SIT && p.stage === 2).length,
  spots: seats.reduce((a, q) => (a[q.kind] = (a[q.kind] || 0) + 1, a), {}), using: people.reduce((a, p) => (p.mode === SIT && p.seat && (a[p.seat.kind] = (a[p.seat.kind] || 0) + 1), a), {}),
  joggers: people.filter(p => p.jog).length,
  watching: people.filter(p => p.mode === WATCH).length, places: vants.length, gestures: people.reduce((a, p) => (p.g && (a[p.g] = (a[p.g] || 0) + 1), a), {}) });
export const watchPlaces = () => vants;
export const peopleList = () => people;
export const crossingEnds = () => xb;
export const doorList = () => doors;
// For checks from the console: move everyone `seconds` on in steps of 1/30 s (the signals' clock runs on with
// them), and report how many stood where they shouldn't: off the footpath while walking (G under 0), in water
// deeper than they'd wade, and how many crossed, went in and came out of doors.
export function simulatePeople(seconds, t0 = performance.now() / 1000) {
  const out = { off: 0, wet: 0, samples: 0, crossed: 0, entered: 0, exited: 0, browsed: 0, apart: 0, modes: new Array(MODES).fill(0), wetModes: new Array(MODES).fill(0), offWhy: [0, 0, 0, 0] };
  for (let k = 0; k < seconds * 30; k++) {
    const t = t0 + k / 30;
    tNow = t;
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
      if (p.mode === WALK && G(p.x, p.z) < 0) { out.off++; out.offWhy[p.watchCool > t ? 0 : p.seatCool > t ? 1 : 3]++; }
      if (waterAt(p.x, p.z) > p.lim + 0.02) { out.wet++; out.wetModes[p.mode]++; }
      if (p.lead && Math.hypot(p.x - p.lead.x, p.z - p.lead.z) > 3) out.apart++;
    }
  }
  return out;
}
// For checks from the console: run the whole update (`updatePeople`) for `seconds` in steps of 1/30 s on a clock of
// its own, the recording moved on `rate` seconds of flood time per second (0: paused), and report, over everyone seen:
// time in water as drawn over 0.15, 0.3 and 0.5 m (each person's longest spell, and how many were in it at once),
// back-and-forth (a reversal: two half-second moves of 20 cm or more at over 150° to each other, within 4 m of the
// last; people with three or more in 30 s), circling (net over walked distance under 0.35 in a 20 s window of 8 m
// or more, while walking or following), and the places (20 m squares) where each happens.
let lastTrack = null;
export const measured = () => lastTrack;
export async function measurePeople(seconds = 60, { walking = false, rate = 0, seek = null } = {}) {
  const T0 = performance.now() / 1000 + tOff, steps = Math.round(seconds * 30), track = new Map(), cost = [];
  holdOut = true;
  const out = { seen: 0, wet15: 0, wet30: 0, wet50: 0, most15: 0, most30: 0, longest15: 0, longest30: 0, standWet30: 0, waderMoving: 0,
    reversers: 0, circlers: 0, samples: 0, waders: 0, waderStill: 0, nw15: 0, nwLong15: 0, where: { wet: {}, rev: {}, circ: {} }, ms: 0 };
  const sq = (x, z) => `${Math.round(x / 20) * 20},${Math.round(z / 20) * 20}`;
  const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };
  for (let k = 0; k < steps; k++) {
    fakeT = T0 + k / 30;
    if (rate && seek && k % 30 === 0 && k) await seek(rate);
    const a = performance.now(); updatePeople(1 / 30, walking); cost.push(performance.now() - a);
    if (k % 15) continue;
    let n15 = 0, n30 = 0;
    for (const p of people) {
      if (p.inside) continue;
      let r = track.get(p.uid);
      if (!r) track.set(p.uid, r = { wader: p.lim > DRY, still: 0, pts: [], w15: 0, w30: 0, w50: 0, s15: 0, s30: 0, still30: 0, rev: [], circ: false, lx: p.x, lz: p.z });
      const w = waterAt(p.x, p.z), dtS = 0.5, walkM = p.mode === WALK || p.mode === FOLLOW || p.mode === ESCAPE;
      out.samples++;
      if (w > 0.15) { r.w15 += dtS; r.s15 += dtS; n15++; bump(out.where.wet, sq(p.x, p.z)); } else r.s15 = 0;
      if (w > 0.3) { r.w30 += dtS; r.s30 += dtS; n30++; if (!p.sp) r.still30 += dtS; } else r.s30 = 0;
      if (w > 0.5) r.w50 += dtS;
      if (w > 0.05 && !p.sp && !p.sitAmt) r.still += dtS;
      out.longest15 = Math.max(out.longest15, r.s15); out.longest30 = Math.max(out.longest30, r.s30);
      // Travel over the last 2 s; a U-turn when it points back against the last way they were going.
      const P0 = r.pts[r.pts.length - 4];
      if (P0) {
        const mx = p.x - P0[1], mz = p.z - P0[2], ml = Math.hypot(mx, mz);
        if (ml > 1) {
          const ux = mx / ml, uz = mz / ml;
          if (r.ux == null) { r.ux = ux; r.uz = uz; }
          else { const dot = ux * r.ux + uz * r.uz; if (dot < -0.6) { r.rev.push([fakeT, p.x, p.z]); r.ux = ux; r.uz = uz; } else if (dot > 0.6) { r.ux = ux; r.uz = uz; } }
        }
      }
      r.lx = p.x; r.lz = p.z;
      r.pts.push([fakeT, p.x, p.z, walkM ? 1 : 0, p.mode, +w.toFixed(2), p.lead ? 1 : 0, p.fol.length, +p.h.toFixed(2), p.mode === ESCAPE ? 1 : 0]);
    }
    out.most15 = Math.max(out.most15, n15); out.most30 = Math.max(out.most30, n30);
  }
  tOff = fakeT + 1 / 30 - performance.now() / 1000; fakeT = null; holdOut = false; lastTrack = track;
  for (const r of track.values()) {
    out.seen++;
    if (r.w15 > 0) out.wet15++;
    if (r.wader) { out.waders++; out.waderStill = Math.max(out.waderStill, r.still); }
    else if (r.w15 > 0) { out.nw15++; out.nwLong15 = Math.max(out.nwLong15, r.w15); }
    if (r.w30 > 0) out.wet30++;
    if (r.w50 > 0) out.wet50++;
    if (r.still30 > 0) out.standWet30++;
    // back and forth: two U-turns within 60 s
    for (let i = 1; i < r.rev.length; i++) if (r.rev[i][0] - r.rev[i - 1][0] < 60) { out.reversers++; bump(out.where.rev, sq(r.rev[i][1], r.rev[i][2])); r.back = true; break; }
    // circling: in a 30 s window of walking, 12 m or more walked without leaving a 5 m circle
    const P = r.pts;
    for (let i = 0, j = 0; i < P.length; i++) {
      while (j < P.length && P[j][0] - P[i][0] < 30) j++;
      if (j >= P.length) break;
      let path = 0, walkAll = true, cx = 0, cz = 0;
      for (let q = i; q <= j; q++) { cx += P[q][1]; cz += P[q][2]; if (q > i) path += Math.hypot(P[q][1] - P[q - 1][1], P[q][2] - P[q - 1][2]); if (!P[q][3]) walkAll = false; }
      if (!walkAll || path < 12) continue;
      cx /= j - i + 1; cz /= j - i + 1;
      let far = 0;
      for (let q = i; q <= j; q++) far = Math.max(far, Math.hypot(P[q][1] - cx, P[q][2] - cz));
      if (far < 5) { out.circlers++; r.circ = true; bump(out.where.circ, sq(cx, cz)); break; }
    }
  }
  cost.sort((a, b) => a - b);
  out.ms = { mean: cost.reduce((a, b) => a + b, 0) / cost.length, p50: cost[cost.length >> 1], p90: cost[Math.floor(cost.length * 0.9)] };
  out.people = people.length;
  for (const k in out.where) out.where[k] = Object.entries(out.where[k]).sort((a, b) => b[1] - a[1]).slice(0, 6);
  return out;
}
if (import.meta.env.DEV) window.__people = { measurePeople, measured, waterAt, probe: (x, z) => ({ G: +G(x, z).toFixed(2), K: +K(x, z).toFixed(2), B: +B(x, z).toFixed(2), wet: +wetAt(x, z).toFixed(2), water: +waterAt(x, z).toFixed(2), h: S.h[cellAt(x, z)] }), peopleState, peopleList, watchPlaces, simulatePeople, seatList: () => seats, speech };
