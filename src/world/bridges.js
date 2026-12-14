// CBD bridges and viaducts from OpenStreetMap (bridge=yes ways: road, rail, foot), drawn as decks on piers.
// OSM gives a bridge's line and class, not its height. Where the 2019 LiDAR saw the deck, its height is measured
// (decks.json, tools/cbd/decks.mjs: at every 5 m along each way). Elsewhere it is estimated: ways that share end
// points are chained into one structure, its free ends sit on the ground (the abutments), and in between the deck
// rises at no more than 8% to clear the ground by a fixed margin. Over the river, heights are measured from the
// highest tide, never from the bed (the tile's bed is a made-up channel 9.8 m deep, and a clearance over it put
// the Captain Cook Bridge under the 2022 flood): a deck that crosses to the other bank keeps the published
// clearance of its navigation span; one that runs along the river (the Riverside Expressway, riverwalks) clears
// the tide like land. The flow model ignores decks: water passes under every bridge.
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { S, KIND } from "../sim/solver.js";
import { W, groundCell } from "./layout.js";
import { city } from "./city.js";
import { densify } from "./deckline.js";

const SLOPE = 0.08, THICK = 1.4, PIER_EVERY = 38;
const CLEAR = { road: 6.5, rail: 6.5, foot: 4 };                    // over land (and along the river, over the tide), m
// Highest astronomical tide at the City, m AHD: about 2.7 m above LAT at the Port Office gauge, whose LAT is
// 1.254 m below AHD (see the 1974 gauge record). Approximate; the figures it bases are clearances above HAT.
const HAT = 1.5;
// Air draft above HAT under each bridge's navigation span: Maritime Safety Queensland, Port Procedures and
// Information for Shipping (Brisbane), Table 23, August 2023; Neville Bonner from the 2018 edition; Kangaroo
// Point's final 12.7 m from Council. Keyed by any name on the chained ways (OSM names the roads on the two big
// road bridges). Unnamed crossings take the lowest listed in the reach, 11.4 m (Victoria and Merivale: 11.4,
// 11.5).
const AIR = { "Bradfield Highway": 30, "Pacific Motorway": 12.7, "Goodwill Bridge": 13.25, "William Jolly Bridge": 12,
  "Kurilpa Bridge": 11.4, "Neville Bonner Bridge": 11.8, "Kangaroo Point Bridge": 12.7, "Victoria Bridge": 11.4 };
const AIR_DEFAULT = 11.4;
// Walkways along the bank sit just above it: a boardwalk 0.6 m over the ground, 1.2 m over the tide offshore.
const LOW = /boardwalk|riverwalk|mangrove walk/i;
const TOP = { road: new THREE.Color("#55585c"), rail: new THREE.Color("#6d655b"), foot: new THREE.Color("#a59e8e") };
const SIDE = new THREE.Color("#bdb7aa"), UNDER = new THREE.Color("#8d887e"), PIER = new THREE.Color("#b3ad9f");
// OSM names the roads on the two big road bridges, not the bridges themselves.
const BRIDGE_NAME = { "Bradfield Highway": "Story Bridge", "Pacific Motorway": "Captain Cook Bridge" };
let mesh = null;
export const bridgeLabels = [];                  // { name, x, y, z } in world space, for ui/labels.js
// Cells where a deck runs 0.3–4.5 m above the ground: a ramp you would walk into, not under. Walk mode's facing
// treats them as walls (ui/walkhud.js). Null on the sample.
export let rampCells = null;
// Per structure over the river: its names, whether it crosses, and the lowest underside over water (m AHD).
export const bridgeAudit = [];

// Land cells labelled by bank (4-connected, not through the river): 0 for river, 1, 2 … for each landmass.
function banks() {
  const { NX, NY } = S, lab = new Int32Array(NX * NY), q = new Int32Array(NX * NY);
  let id = 0;
  for (let s0 = 0; s0 < NX * NY; s0++) {
    if (lab[s0] || S.kind[s0] === KIND.CHANNEL) continue;
    lab[s0] = ++id; let h = 0, t = 0; q[t++] = s0;
    while (h < t) {
      const c = q[h++], i = c % NX;
      for (const n of [i > 0 ? c - 1 : -1, i < NX - 1 ? c + 1 : -1, c - NX, c + NX])
        if (n >= 0 && n < NX * NY && !lab[n] && S.kind[n] !== KIND.CHANNEL) { lab[n] = id; q[t++] = n; }
    }
  }
  return lab;
}

export function buildBridges(scene) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh = null; }
  rampCells = null;
  if (S.scene !== "cbd" || !city.data?.features?.bridges) return;
  rampCells = new Uint8Array(S.NX * S.NY);
  const { meta, features } = city.data, ox = meta.width / 2, oz = meta.height / 2;
  const cellOf = (x, y) => {
    const i = Math.min(S.NX - 1, Math.max(0, Math.floor(x / S.DX))), j = Math.min(S.NY - 1, Math.max(0, Math.floor(y / S.DX)));
    return j * S.NX + i;
  };
  const ground = (x, y) => groundCell(cellOf(x, y));
  const river = (x, y) => S.kind[cellOf(x, y)] === KIND.CHANNEL;
  const bank = banks();
  bridgeAudit.length = 0;

  const parts = [], decks = [], hx = (S.NX - 1) / 2 * S.DX, hz = (S.NY - 1) / 2 * S.DX;
  bridgeLabels.length = 0;
  // Pass 1: each chain densified to ~5 m (so the river is seen), with its ground, which points lie off the tile
  // or over the river, and its runs over the river with the bank before and after (−1 off the tile).
  const bankAt = (x, y, off) => off ? -1 : bank[cellOf(x, y)];
  const all = [];
  // Each way cut into 5 m steps as decks.mjs cut it, with its measured heights (m AHD, null where unmeasured).
  const measured = city.data.decks?.ways;
  const ways = features.bridges.map((w, i) => {
    const d = densify(w.pts), z = measured?.[i];
    const pts = []; for (let k = 0; k < d.xs.length; k++) pts.push(d.xs[k], d.ys[k]);
    return { ...w, pts, z: z && z.length === d.xs.length ? z.map(v => v == null ? null : v / 100) : null };
  });
  // Where a road at ground level (features.json roads: bridges and tunnels left out) touches a bridge way, the deck
  // meets the street: an abutment, even where two bridge ways start there (the Creek Street and Wickham Terrace
  // ramps fork off Creek Street at grade behind Central Station).
  const grade = new Set();
  for (const r of features.roads || []) for (let k = 0; k < r.p.length; k += 2) grade.add(`${Math.round(r.p[k])},${Math.round(r.p[k + 1])}`);
  for (const chain of chains(ways, grade)) {
    const { xs, ys, s, z: mz } = densify(chain.pts, chain.z);
    const N = xs.length, len = s[N - 1];
    if (len < 8) continue;
    const off = xs.map((x, k) => Math.abs(x - ox) > hx + S.DX / 2 || Math.abs(ys[k] - oz) > hz + S.DX / 2);
    const g = xs.map((x, k) => ground(x, ys[k])), wet = xs.map((x, k) => !off[k] && river(x, ys[k]));
    const runs = [];
    for (let k = 0; k < N;) {
      if (!wet[k]) { k++; continue; }
      let e = k; while (e < N && wet[e]) e++;
      // Before and after the run: a bank, the river (0: the chain itself starts or ends over water, a pontoon),
      // or −1 off the tile.
      runs.push({ k, e, a: k > 0 ? bankAt(xs[k - 1], ys[k - 1], off[k - 1]) : 0, b: e < N ? bankAt(xs[e], ys[e], off[e]) : 0 });
      k = e;
    }
    const air = [...chain.names].map(nm => AIR[nm]).find(v => v !== undefined);
    // A crossing: land on different banks before and after. A run cut by the tile edge crosses only if the
    // structure is a known bridge (named in AIR) or runs beside one (pass 2).
    for (const r of runs) r.cross = r.a > 0 && r.b > 0 && r.a !== r.b ? 1 : (r.a < 0 || r.b < 0) && r.e - r.k > 8 ? (air !== undefined ? 1 : -1) : 0;
    all.push({ chain, xs, ys, s, N, len, off, g, wet, runs, air, mz });
  }
  // Pass 2: an unnamed run cut by the edge (the Story Bridge's footways, a second carriageway) takes the
  // clearance of a named crossing within 30 m of its middle, else counts as running along the river.
  for (const c of all) for (const r of c.runs) {
    if (r.cross !== -1) continue;
    const m = (r.k + r.e) >> 1, mx = c.xs[m], my = c.ys[m];
    const twin = all.find(o => o.air !== undefined && o.runs.some(q => q.cross === 1) && o.xs.some((x, k) => (x - mx) ** 2 + (o.ys[k] - my) ** 2 < 900));
    r.cross = twin ? 1 : 0;
    if (twin) c.air = twin.air;
  }
  // Pass 3: deck heights. Over a crossing the underside clears the tide by the published air draft across the
  // middle half of the river (the navigation span; all of a run cut by the edge, whose middle is unknown); over
  // other river the deck clears the tide as it would land; off the tile nothing is required. A free end lands
  // on the ground (on a tidal flat, no lower than the tide); an end off the tile is not an end.
  let nMeasured = 0;
  for (const { chain, xs, ys, s, N, len, off, g, wet, runs, air: a, mz } of all) {
    const low = [...chain.names].some(nm => LOW.test(nm)), land = low ? 0.6 : CLEAR[chain.kind], air = a ?? AIR_DEFAULT;
    const ge = g.map((v, k) => wet[k] ? Math.max(v, HAT) : v);
    const need = g.map((v, k) => off[k] ? -Infinity : wet[k] ? HAT + (low ? 1.2 : land) : v + land);
    const cross = new Uint8Array(N);
    for (const r of runs) {
      if (r.cross !== 1) continue;
      const cut = r.a < 0 || r.b < 0, s0 = s[r.k], s1 = s[r.e - 1], q0 = s0 + (s1 - s0) * 0.25, q1 = s1 - (s1 - s0) * 0.25;
      for (let k = r.k; k < r.e; k++) { cross[k] = 1; if (cut || (s[k] >= q0 && s[k] <= q1)) need[k] = HAT + air + THICK; }
    }
    const firstIn = off.indexOf(false), lastIn = off.lastIndexOf(false);
    if (firstIn < 0) continue;
    const free0 = chain.free0 && !off[0], free1 = chain.free1 && !off[N - 1];
    const a0 = free0 ? ge[0] : Math.max(ge[firstIn], need[firstIn]), a1 = free1 ? ge[N - 1] : Math.max(ge[lastIn], need[lastIn]);
    const deck = new Float64Array(N);
    for (let k = 0; k < N; k++) {
      let d = a0 + (a1 - a0) * s[k] / len;
      for (let q = 0; q < N; q++) d = Math.max(d, need[q] - SLOPE * Math.abs(s[k] - s[q]));
      if (free0) d = Math.min(d, a0 + SLOPE * s[k]);
      if (free1) d = Math.min(d, a1 + SLOPE * (len - s[k]));
      deck[k] = d;
    }
    // Measured: where the LiDAR saw the deck, its height; between two measured points, the line between them; from
    // the last one to a free end, straight down to the ground there; to an end that isn't free, level. A structure
    // seen along under a third of its length keeps the estimate: it was built after the 2019 flight (the Kangaroo
    // Point and Neville Bonner bridges), and what was seen is something else at its landing.
    const seen = []; for (let k = 0; k < N; k++) if (mz[k] != null) seen.push(k);
    if (seen.length >= N / 3) {
      nMeasured++;
      const f = seen[0], l = seen[seen.length - 1];
      for (let k = 0, p = f; k < N; k++) {
        if (mz[k] != null) { deck[k] = mz[k]; p = k; continue; }
        if (k < f) deck[k] = free0 ? ge[0] + (mz[f] - ge[0]) * s[k] / Math.max(1e-6, s[f]) : mz[f];
        else if (k > l) deck[k] = free1 ? ge[N - 1] + (mz[l] - ge[N - 1]) * (len - s[k]) / Math.max(1e-6, len - s[l]) : mz[l];
        else { let q = k + 1; while (mz[q] == null) q++; deck[k] = mz[p] + (mz[q] - mz[p]) * (s[k] - s[p]) / (s[q] - s[p]); }
      }
      // Where the survey kept a deck in its ground (along the river, below 8 m: tools/cbd/build.mjs), deck and
      // ground are one surface: keep the deck just over it.
      // A free end is an abutment: the deck comes down to the street there at no more than 10% (the squares nearest
      // an end read the ramp beyond it).
      for (let k = 0; k < N; k++) {
        if (free0) deck[k] = Math.min(deck[k], ge[0] + 0.1 * s[k]);
        if (free1) deck[k] = Math.min(deck[k], ge[N - 1] + 0.1 * (len - s[k]));
        deck[k] = Math.max(deck[k], g[k] + 0.15);
      }
    }
    if (wet.some(Boolean)) {
      let lo = Infinity, span = -Infinity;
      for (let k = 0; k < N; k++) if (wet[k]) { lo = Math.min(lo, deck[k] - THICK); if (cross[k]) span = Math.max(span, deck[k] - THICK); }
      bridgeAudit.push({ names: [...chain.names].join(" / ") || "(unnamed " + chain.kind + ")", crosses: cross.some(Boolean),
        span: span > -Infinity ? +span.toFixed(2) : null, lowest: +lo.toFixed(2), air: cross.some(Boolean) ? air : null });
    }
    for (let k = 0; k < N; k++) {
      const up = deck[k] - g[k];
      if (up < 0.3 || up > 4.5) continue;
      const r = Math.ceil(chain.w / 2 / S.DX);
      const i0 = Math.floor(xs[k] / S.DX), j0 = Math.floor(ys[k] / S.DX);
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        const i = i0 + di, j = j0 + dj;
        if (i >= 0 && j >= 0 && i < S.NX && j < S.NY && Math.hypot(di, dj) * S.DX <= chain.w / 2 + S.DX / 2) rampCells[j * S.NX + i] = 1;
      }
    }
    // Lift into the view: terrain is stretched by W.vex, decks keep true size above the stretched ground line.
    const base = k => (a0 + (a1 - a0) * s[k] / len) * (W.vex - 1);
    const Y = Array.from(deck, (d, k) => d + base(k));
    // The tile is a model on a plinth: decks are cut at its edge, like a model's, rather than reaching out
    // over the floor. Heights come from the whole chain, so the cut part stands where it would.
    const inside = k => Math.abs(xs[k] - ox) <= hx && Math.abs(ys[k] - oz) <= hz;
    for (let k = 0, k0 = -1; k <= N; k++) {
      if (k < N && inside(k)) { if (k0 < 0) k0 = k; continue; }
      if (k0 >= 0 && k - k0 >= 2) parts.push(ribbon(xs.slice(k0, k), ys.slice(k0, k), Y.slice(k0, k), chain.w, chain.kind, ox, oz));
      k0 = -1;
    }
    decks.push({ xs, ys, Y });
    // Piers where the deck stands clear of the ground.
    for (let at = PIER_EVERY / 2; at < len - 6; at += PIER_EVERY) {
      let k = 1; while (k < N - 1 && s[k] < at) k++;
      const t = (at - s[k - 1]) / Math.max(1e-6, s[k] - s[k - 1]);
      const x = xs[k - 1] + (xs[k] - xs[k - 1]) * t, y = ys[k - 1] + (ys[k] - ys[k - 1]) * t;
      if (Math.abs(x - ox) > hx || Math.abs(y - oz) > hz) continue;
      const top = Y[k - 1] + (Y[k] - Y[k - 1]) * t - THICK, bot = ground(x, y) * W.vex - 1;
      if (top - bot < 3) continue;
      const pw = Math.min(chain.w * 0.5, 3.5), p = new THREE.BoxGeometry(pw, top - bot, 1.6).toNonIndexed();
      p.rotateY(-Math.atan2(ys[k] - ys[k - 1], xs[k] - xs[k - 1]) + Math.PI / 2);
      p.translate(x - ox, (top + bot) / 2, y - oz);
      paint(p, () => PIER);
      p.deleteAttribute("uv");
      parts.push(p);
    }
  }
  bridgeAudit.measured = nMeasured;
  labelBridges(features.bridges, decks, ox, oz);
  if (!parts.length) return;
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  mesh = new THREE.Mesh(merged, new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.02, side: THREE.DoubleSide }));
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
}

// One label per named bridge, at the deck point nearest the middle of its longest way.
function labelBridges(ways, decks, ox, oz) {
  const best = new Map();
  for (const w of ways) {
    const name = BRIDGE_NAME[w.name] || (/bridge/i.test(w.name) && !/^ramp/i.test(w.name) ? w.name : null);
    if (!name) continue;
    const p = w.pts; let len = 0;
    for (let k = 2; k < p.length; k += 2) len += Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]);
    if ((best.get(name)?.len || 0) < len) best.set(name, { len, x: (p[0] + p[p.length - 2]) / 2, y: (p[1] + p[p.length - 1]) / 2 });
  }
  for (const [name, m] of best) {
    let near = null, dmin = 40 * 40;
    for (const d of decks) for (let k = 0; k < d.xs.length; k++) {
      const e = (d.xs[k] - m.x) ** 2 + (d.ys[k] - m.y) ** 2;
      if (e < dmin) { dmin = e; near = [d.xs[k], d.ys[k], d.Y[k]]; }
    }
    if (near && Math.abs(near[0] - ox) < ox && Math.abs(near[1] - oz) < oz) bridgeLabels.push({ name, x: near[0] - ox, y: near[2] + 2, z: near[1] - oz });
  }
}

// Join bridge ways whose ends meet (within 1 m) into chains. A chain end that meets no other bridge way, or meets a
// road at ground level (`grade`: keys of their points), is free: it lands on the ground.
function chains(ways, grade = new Set()) {
  const key = (x, y) => `${Math.round(x)},${Math.round(y)}`;
  const ends = new Map(), add = (k, i) => { if (!ends.has(k)) ends.set(k, []); ends.get(k).push(i); };
  const info = ways.map((w, i) => {
    const p = w.pts, a = key(p[0], p[1]), b = key(p[p.length - 2], p[p.length - 1]);
    add(a, i); add(b, i); return { a, b };
  });
  const used = new Uint8Array(ways.length), out = [];
  const nextAt = (k, not) => grade.has(k) ? undefined : (ends.get(k) || []).find(i => !used[i] && i !== not && ways[i].kind === ways[not].kind);
  for (let i = 0; i < ways.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const zOf = j => ways[j].z || new Array(ways[j].pts.length / 2).fill(null);
    let pts = ways[i].pts.slice(), zs = zOf(i), head = info[i].a, tail = info[i].b;
    const names = new Set(ways[i].name ? [ways[i].name] : []);
    // Grow forward from the tail, then backward from the head; reverse ways as needed.
    for (let j; (j = nextAt(tail, i)) !== undefined;) {
      used[j] = 1; if (ways[j].name) names.add(ways[j].name);
      const fwd = info[j].a === tail, p = fwd ? ways[j].pts : reverse(ways[j].pts), zp = fwd ? zOf(j) : zOf(j).slice().reverse();
      pts = pts.concat(p.slice(2)); zs = zs.concat(zp.slice(1)); tail = fwd ? info[j].b : info[j].a;
    }
    for (let j; (j = nextAt(head, i)) !== undefined;) {
      used[j] = 1; if (ways[j].name) names.add(ways[j].name);
      const fwd = info[j].b === head, p = fwd ? ways[j].pts : reverse(ways[j].pts), zp = fwd ? zOf(j) : zOf(j).slice().reverse();
      pts = p.slice(0, -2).concat(pts); zs = zp.slice(0, -1).concat(zs); head = fwd ? info[j].a : info[j].b;
    }
    const free = k => (ends.get(k) || []).length < 2 || grade.has(k);
    out.push({ pts, z: zs, kind: ways[i].kind, w: ways[i].w, name: ways[i].name, names, free0: free(head), free1: free(tail) });
  }
  return out;
}
function reverse(p) { const r = []; for (let k = p.length - 2; k >= 0; k -= 2) r.push(p[k], p[k + 1]); return r; }

// A deck: top, underside and two side faces along the line, as one non-indexed geometry.
function ribbon(xs, ys, Y, w, kind, ox, oz) {
  const N = xs.length, L = [], R = [];
  for (let k = 0; k < N; k++) {
    const a = Math.max(0, k - 1), b = Math.min(N - 1, k + 1);
    let dx = xs[b] - xs[a], dy = ys[b] - ys[a]; const m = Math.hypot(dx, dy) || 1; dx /= m; dy /= m;
    const nx = -dy * w / 2, ny = dx * w / 2;
    L.push([xs[k] + nx - ox, ys[k] + ny - oz]); R.push([xs[k] - nx - ox, ys[k] - ny - oz]);
  }
  const pos = [], col = [], top = TOP[kind];
  const quad = (p0, p1, p2, p3, c) => { pos.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3); for (let i = 0; i < 6; i++) col.push(c.r, c.g, c.b); };
  for (let k = 0; k < N - 1; k++) {
    const y0 = Y[k], y1 = Y[k + 1], u0 = y0 - THICK, u1 = y1 - THICK;
    const l0 = L[k], l1 = L[k + 1], r0 = R[k], r1 = R[k + 1];
    quad([l0[0], y0, l0[1]], [r0[0], y0, r0[1]], [r1[0], y1, r1[1]], [l1[0], y1, l1[1]], top);
    quad([l0[0], u0, l0[1]], [l1[0], u1, l1[1]], [r1[0], u1, r1[1]], [r0[0], u0, r0[1]], UNDER);
    quad([l0[0], u0, l0[1]], [l0[0], y0 + 0.9, l0[1]], [l1[0], y1 + 0.9, l1[1]], [l1[0], u1, l1[1]], SIDE);
    quad([r0[0], u0, r0[1]], [r1[0], u1, r1[1]], [r1[0], y1 + 0.9, r1[1]], [r0[0], y0 + 0.9, r0[1]], SIDE);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

function paint(g, f) {
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) { const c = f(v); a[v * 3] = c.r; a[v * 3 + 1] = c.g; a[v * 3 + 2] = c.b; }
  g.setAttribute("color", new THREE.BufferAttribute(a, 3));
}
