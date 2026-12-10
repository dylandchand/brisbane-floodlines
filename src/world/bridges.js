// CBD bridges and viaducts from OpenStreetMap (bridge=yes ways: road, rail, foot), drawn as decks on piers.
// OSM gives a bridge's line and class, not its height, so heights are estimated: ways that share end points
// are chained into one structure, its free ends sit on the ground (the abutments), and in between the deck
// rises at no more than 8% to clear the ground by a fixed margin (more over the river, 30 m for the Story
// Bridge). The flow model ignores decks: water passes under every bridge.
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { S, KIND } from "../sim/solver.js";
import { W, groundCell } from "./layout.js";
import { city } from "./city.js";

const SLOPE = 0.08, THICK = 1.4, PIER_EVERY = 38;
const CLEAR = { road: [6.5, 10], rail: [6.5, 10], foot: [4, 9] };   // [over land, over the river], m
const TALL = { "Bradfield Highway": 30 };                            // the Story Bridge deck
const TOP = { road: new THREE.Color("#55585c"), rail: new THREE.Color("#6d655b"), foot: new THREE.Color("#a59e8e") };
const SIDE = new THREE.Color("#bdb7aa"), UNDER = new THREE.Color("#8d887e"), PIER = new THREE.Color("#b3ad9f");
// OSM names the roads on the two big road bridges, not the bridges themselves.
const BRIDGE_NAME = { "Bradfield Highway": "Story Bridge", "Pacific Motorway": "Captain Cook Bridge" };
let mesh = null;
export const bridgeLabels = [];                  // { name, x, y, z } in world space, for ui/labels.js
// Cells where a deck runs 0.3–4.5 m above the ground: a ramp you would walk into, not under. Walk mode's facing
// treats them as walls (ui/walkhud.js). Null on the sample.
export let rampCells = null;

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

  const parts = [], decks = [], hx = (S.NX - 1) / 2 * S.DX, hz = (S.NY - 1) / 2 * S.DX;
  bridgeLabels.length = 0;
  for (const chain of chains(features.bridges)) {
    const pts = chain.pts, n = pts.length / 2;
    // Arc length, ground and required deck height at each vertex (densified to ~5 m so the river is seen).
    const xs = [], ys = [], s = [];
    for (let k = 0; k < n; k++) {
      const x = pts[k * 2], y = pts[k * 2 + 1];
      if (k) {
        const px = xs[xs.length - 1], py = ys[ys.length - 1], L = Math.hypot(x - px, y - py), m = Math.ceil(L / 5);
        for (let q = 1; q <= m; q++) { xs.push(px + (x - px) * q / m); ys.push(py + (y - py) * q / m); s.push(s[s.length - 1] + L / m); }
      } else { xs.push(x); ys.push(y); s.push(0); }
    }
    const N = xs.length, len = s[N - 1];
    if (len < 8) continue;
    const g = xs.map((x, k) => ground(x, ys[k]));
    const [land, wet] = CLEAR[chain.kind], tall = TALL[chain.name];
    const need = g.map((v, k) => v + (river(xs[k], ys[k]) ? tall ?? wet : land));
    const a0 = chain.free0 ? g[0] : need[0], a1 = chain.free1 ? g[N - 1] : need[N - 1];
    const deck = new Float64Array(N);
    for (let k = 0; k < N; k++) {
      let d = a0 + (a1 - a0) * s[k] / len;
      for (let q = 0; q < N; q++) d = Math.max(d, need[q] - SLOPE * Math.abs(s[k] - s[q]));
      if (chain.free0) d = Math.min(d, a0 + SLOPE * s[k]);
      if (chain.free1) d = Math.min(d, a1 + SLOPE * (len - s[k]));
      deck[k] = d;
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

// Join bridge ways whose ends meet (within 1 m) into chains. A chain end that meets no other bridge way is
// free: it lands on the ground.
function chains(ways) {
  const key = (x, y) => `${Math.round(x)},${Math.round(y)}`;
  const ends = new Map(), add = (k, i) => { if (!ends.has(k)) ends.set(k, []); ends.get(k).push(i); };
  const info = ways.map((w, i) => {
    const p = w.pts, a = key(p[0], p[1]), b = key(p[p.length - 2], p[p.length - 1]);
    add(a, i); add(b, i); return { a, b };
  });
  const used = new Uint8Array(ways.length), out = [];
  const nextAt = (k, not) => (ends.get(k) || []).find(i => !used[i] && i !== not && ways[i].kind === ways[not].kind);
  for (let i = 0; i < ways.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    let pts = ways[i].pts.slice(), head = info[i].a, tail = info[i].b;
    // Grow forward from the tail, then backward from the head; reverse ways as needed.
    for (let j; (j = nextAt(tail, i)) !== undefined;) {
      used[j] = 1;
      const p = info[j].a === tail ? ways[j].pts : reverse(ways[j].pts);
      pts = pts.concat(p.slice(2)); tail = info[j].a === tail ? info[j].b : info[j].a;
    }
    for (let j; (j = nextAt(head, i)) !== undefined;) {
      used[j] = 1;
      const p = info[j].b === head ? ways[j].pts : reverse(ways[j].pts);
      pts = p.slice(0, -2).concat(pts); head = info[j].b === head ? info[j].a : info[j].b;
    }
    const free = k => (ends.get(k) || []).length < 2;
    out.push({ pts, kind: ways[i].kind, w: ways[i].w, name: ways[i].name, free0: free(head), free1: free(tail) });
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
