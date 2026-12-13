// Flood solver: 2D local-inertial shallow water (Bates et al. 2010, as in LISFLOOD-FP).
// Pure model code: no DOM, no three.js. The page and tests/solver-test.mjs both import it.
import { stepDrains, resetDrains, setDrainLevels, fillPipes } from "./drains.js";

export const G = 9.81;
export const MANNING = 0.035;
export const RISE = 1.5 / 3600;            // river stage moves toward the target at 1.5 m per hour
export const KIND = { GROUND: 0, CHANNEL: 1, ROAD: 2, ROOF: 3, LEVEE: 4, BUILDING: 5, PARK: 6 };

// All model state. qx is (NX-1)×NY (face between i and i+1); qy is NX×(NY-1) (face between c and c+NX, stored at c).
export const S = {
  NX: 160, NY: 160, DX: 6,
  z: null, z0: null, h: null, qx: null, qy: null, kind: null,
  houses: [], proc: true, scene: "sample",    // scene: "sample", "cbd" or "dem"
  floods: null,                              // CBD only: Council flood-extent bits per cell (1 = 2022, 2 = 2011, 4 = 1974)
  stage: 1.5, target: 3.9, rain: 30 / 3.6e6, // rain in m/s
  time: 0, hmax: 1, edgeUp: 0.25, levKind: null,
  start: 1.5,                                // stage at reset (capped at the target); null starts 0.5 m below it
  held: null,                                // cells held at the stage (the CBD river); null holds every edge cell
  riverKm: null,                             // per cell: km upstream of the City gauge along the river (CBD), or null
  manning: MANNING,                          // Manning n everywhere (tools/cbd/ensemble.mjs varies it)
  profile: null,                             // stage => [rise per km upstream, fall per km downstream], or null (flat)
  rise: 0,                                   // what-if sea-level rise (m): the whole river surface stands this much higher
  theta: 1,                                  // face-flow smoothing (de Almeida et al. 2012); 1 = none, as on the sample
  cfl: 0.7,                                  // Courant number for the time step (the CBD needs 0.6, see terrain.js)
  debt: 0,                                   // simulated seconds owed to the next frame (see advance)
  drains: null,                              // CBD: the stormwater network (drains.js), or null
  record: null,                              // a gauge record the stage follows instead of easing to the target:
                                             // { levels (m), step (s), t0 (s into the record at time 0) }, or null;
                                             // with up and down (m per km) where gauges up and down the reach read it
  slope: null,                               // the river's slope now, [up, down] m per km, from such a record; else null
  limit: true,                               // flux limiter: no cell gives more water in a step than it holds
  ledger: null,                              // the water budget of the free (not held) cells since the last reset, m³
};

// The stage a gauge record gives at simulated time t (linear between readings, held past either end).
const seriesAt = (a, r, t) => {
  const x = (r.t0 + t) / r.step, n = a.length;
  if (x <= 0) return a[0];
  if (x >= n - 1) return a[n - 1];
  const k = Math.floor(x), f = x - k;
  return a[k] + (a[k + 1] - a[k]) * f;
};
export const recordLevel = (r, t) => seriesAt(r.levels, r, t);
// The river's slope [up, down] (m per km) a record gives at time t, from the gauges up and down the reach
// (gauge.json, terrain.js gaugeReplay); null for a record without them (1974), whose slope follows the stage.
export const recordSlope = (r, t) => (r?.up ? [seriesAt(r.up, r, t), seriesAt(r.down, r, t)] : null);
function setFromRecord(t) { S.stage = recordLevel(S.record, t); S.slope = recordSlope(S.record, t); }

export function alloc() {
  const n = S.NX * S.NY;
  S.h = new Float32Array(n);
  S.qx = new Float32Array((S.NX - 1) * S.NY);
  S.qy = new Float32Array(S.NX * (S.NY - 1));
  S.kind = S.kind && S.kind.length === n ? S.kind : new Uint8Array(n);
}

// Cell-centred velocity (m/s, interleaved east, south) from the face flows, for drawing ripples and foam and
// for recordings. Shallow cells use a floor depth so a film of water doesn't produce absurd speeds.
export function cellVelocities() {
  const { NX, NY, h, qx, qy } = S, v = new Float32Array(NX * NY * 2);
  for (let j = 0; j < NY; j++) {
    const rf = j * (NX - 1);
    for (let i = 0; i < NX; i++) {
      const c = j * NX + i, d = h[c];
      if (d < 0.01) continue;
      const fx = (i > 0 ? qx[rf + i - 1] : 0) + (i < NX - 1 ? qx[rf + i] : 0);
      const fy = (j > 0 ? qy[c - NX] : 0) + (j < NY - 1 ? qy[c] : 0);
      const k = 0.5 / Math.max(d, 0.05);
      v[c * 2] = Math.max(-6, Math.min(6, fx * k));
      v[c * 2 + 1] = Math.max(-6, Math.min(6, fy * k));
    }
  }
  return v;
}

// Fill river and creek channels up to the current stage (along the river's slope, where it has one).
export function fillChannels() {
  const { z, h, kind } = S;
  for (let c = 0; c < z.length; c++) if (kind[c] === KIND.CHANNEL) h[c] = Math.max(0, S.stage - z[c]);
  holdRiver(S.stage);
}

// The river surface at cell c when the gauge reads `stage`. With a profile it rises upstream of the gauge and
// falls downstream of it, by an amount per km that depends on the stage (terrain.js); otherwise it is flat.
// With a what-if sea-level rise (S.rise) the stage includes it, but the slope is the flood's own: the profile
// is read at the stage the flood had without the rise, and the whole surface lifted by it.
// While a record with reach gauges plays, the slope is theirs at that moment (S.slope) instead.
export function riverLevel(stage, c) {
  const km = S.riverKm;
  if (!km || !S.profile) return stage;
  const [up, down] = S.slope || S.profile(stage - S.rise), d = km[c];
  return stage + d * (d > 0 ? up : down);
}

// Hold the listed river cells at the river surface for the current stage. The river's own flow isn't
// modelled, so faces between two held cells carry none. On a sloped river those faces would otherwise run at
// river speed (about 2 m/s at a flood gradient), and the face-flow smoothing (θ < 1) would leak 15% of that
// into the bank faces beside them, pushing water along the bank until it piled up above the river.
let still = null, stillFor = null;
function stillFaces() {
  if (stillFor === S.held) return still;
  const { NX, NY, held } = S, on = new Uint8Array(NX * NY), fx = [], fy = [];
  for (const c of held) on[c] = 1;
  for (const c of held) {
    const i = c % NX, j = (c - i) / NX;
    if (i < NX - 1 && on[c + 1]) fx.push(j * (NX - 1) + i);
    if (j < NY - 1 && on[c + NX]) fy.push(c);
  }
  stillFor = held;
  return (still = { fx: Int32Array.from(fx), fy: Int32Array.from(fy) });
}
function holdRiver(dn) {
  const { z, h, held, riverKm: km } = S;
  if (!held) return;
  const { fx, fy } = stillFaces();
  for (const f of fx) S.qx[f] = 0;
  for (const f of fy) S.qy[f] = 0;
  if (!km || !S.profile) { for (const c of held) h[c] = Math.max(0, dn - z[c]); return; }
  const [up, down] = S.slope || S.profile(dn - S.rise);   // the flood's own slope, as riverLevel
  for (const c of held) { const d = km[c]; h[c] = Math.max(0, dn + d * (d > 0 ? up : down) - z[c]); }
}

// Free cells: those the model moves water through. Held cells (the CBD river, or every edge cell on the
// sample and DEMs) are set from the stage each step, so they are the boundary: what crosses from them into
// free cells is the river's inflow.
let freeM = null, freeFor = null, freeN = 0;
export function freeMask() {
  const key = S.held || S.z;
  if (freeFor === key && freeM?.length === S.NX * S.NY) return freeM;
  const { NX, NY } = S, m = new Uint8Array(NX * NY).fill(1);
  if (S.held) for (const c of S.held) m[c] = 0;
  else for (let i = 0; i < NX; i++) for (let j = 0; j < NY; j++) if (i === 0 || j === 0 || i === NX - 1 || j === NY - 1) m[j * NX + i] = 0;
  freeN = 0; for (const v of m) freeN += v;
  freeFor = key;
  return (freeM = m);
}

// Water on the free cells, m³.
export function freeVolume() {
  const m = freeMask(), h = S.h; let v = 0;
  for (let c = 0; c < h.length; c++) if (m[c]) v += h[c];
  return v * S.DX * S.DX;
}

// The water budget since the last reset or hand-off, m³: what the river gave the land across the held cells
// (negative when land drained back into it), rain on the land, what the drains took in and spilled back, and
// what the depth clamp made from nothing (a negative depth set to zero; with the flux limiter only rounding).
// `stored` is the change in water on the land; `error` what the ledger doesn't explain.
// startBudget() starts it afresh (resetWater and loadState call it); it belongs to the grid it started on.
export function startBudget() {
  const D = S.drains;
  S.ledger = { v0: freeVolume(), river: 0, rain: 0, created: 0, d0: D ? D.fromSurface - D.toSurface : 0, z: S.z };
}
export function budget() {
  const L = S.ledger; if (!L || L.z !== S.z) return null;
  const D = S.drains, drains = D ? (D.fromSurface - D.toSurface) - L.d0 : 0;   // into the pipes, net
  const stored = freeVolume() - L.v0, explained = L.river + L.rain - drains + L.created;
  return { river: L.river, rain: L.rain, drains, created: L.created, stored, error: stored - explained };
}

// Empty the land and restart the clock, keeping terrain and levees.
export function resetWater() {
  alloc();
  S.time = 0; S.debt = 0;
  if (S.record) setFromRecord(0);
  else { S.stage = S.start != null ? Math.min(S.start, S.target) : S.target - 0.5; S.slope = null; }
  fillChannels();
  if (S.record) fillBanks();
  if (S.drains) { resetDrains(S.drains); if (S.record) fillPipes(S.drains, S); }
  startBudget();
}

// Start from a recorded moment (the page's player handing over to the live model): depths, the clock, and
// the drain levels, with every face and pipe flow at rest. The river is held from the stage at that time.
export function loadState({ h, time, drains = null }) {
  alloc();
  S.h.set(h); S.time = time; S.debt = 0;
  if (S.record) setFromRecord(time);
  fillChannels();
  if (S.drains && drains) setDrainLevels(S.drains, drains);
  startBudget();
}

// A gauge record starts with the river already up (2 m), so open land below the river surface that joins it
// (4-way, not through buildings) starts filled to that surface, as it would be after hours at that level.
// Starting it dry sent a dam-break wave up the bank whose leading film ran 11–17 cm above the river.
// Each cell's level is the best over paths from the river of the lowest level along the way, so cells are
// settled highest first from a heap (a depth-first fill, as before 13 Dec 2026, gives the same levels but
// revisited cells so often that 2 m cells never finished).
function fillBanks() {
  const { NX, NY, z, h, kind } = S, n = NX * NY, lev = new Float32Array(n).fill(-Infinity), heap = maxHeap();
  const done = new Uint8Array(n);
  for (let c = 0; c < n; c++) if (kind[c] === KIND.CHANNEL) { lev[c] = z[c] + h[c]; heap.push(lev[c], c); }
  while (heap.size()) {
    const c = heap.pop()[1];
    if (done[c]) continue;                       // settled already, at its highest level (the first pop)
    done[c] = 1;
    const i = c % NX, j = (c / NX) | 0;
    for (const e of [i > 0 ? c - 1 : -1, i < NX - 1 ? c + 1 : -1, j > 0 ? c - NX : -1, j < NY - 1 ? c + NX : -1]) {
      if (e < 0 || kind[e] === KIND.BUILDING || kind[e] === KIND.CHANNEL) continue;
      // The river surface beside the cell, but never above the water it fills from (land beyond the river's
      // upstream end would otherwise get a level higher than any river cell).
      const top = Math.min(riverLevel(S.stage, e), lev[c]);
      if (done[e] || z[e] >= top || top <= lev[e]) continue;
      lev[e] = top; h[e] = top - z[e]; heap.push(lev[e], e);
    }
  }
}

// A binary max-heap of (key, cell) pairs.
function maxHeap() {
  let k = new Float64Array(1024), v = new Int32Array(1024), n = 0;
  const swap = (a, b) => { const tk = k[a], tv = v[a]; k[a] = k[b]; v[a] = v[b]; k[b] = tk; v[b] = tv; };
  return {
    size: () => n,
    push(key, val) {
      if (n === k.length) { const k2 = new Float64Array(n * 2), v2 = new Int32Array(n * 2); k2.set(k); v2.set(v); k = k2; v = v2; }
      let a = n++; k[a] = key; v[a] = val;
      while (a > 0) { const p = (a - 1) >> 1; if (k[p] >= k[a]) break; swap(a, p); a = p; }
    },
    pop() {
      const out = [k[0], v[0]]; n--; k[0] = k[n]; v[0] = v[n];
      for (let a = 0; ;) {
        const l = 2 * a + 1, r = l + 1; let m = a;
        if (l < n && k[l] > k[m]) m = l; if (r < n && k[r] > k[m]) m = r;
        if (m === a) break; swap(a, m); a = m;
      }
      return out;
    },
  };
}

// One explicit step of length dt seconds.
let qxOld = null, qyOld = null;
export function step(dt) {
  const N2 = S.manning * S.manning;
  const { NX, NY, DX, z, h, qx, qy } = S;

  // The pipes first (sub-stepped inside), so what the gullies take in or give back moves with this step's flows.
  if (S.drains) stepDrains(S.drains, S, dt);

  // Face flows: q = (q* − g·hf·dt·∂η/∂x) / (1 + g·dt·n²·|q| / hf^(7/3)). With θ < 1, q* blends the face's
  // last flow with its two neighbours along the flow direction, q* = θ·q + (1 − θ)/2·(q₋ + q₊), which damps
  // the checkerboard ripples this scheme grows in deep, low-friction water (de Almeida et al. 2012).
  const th = S.theta, side = (1 - th) / 2, smooth = th < 1;
  if (smooth) {
    if (qxOld?.length !== qx.length) { qxOld = new Float32Array(qx.length); qyOld = new Float32Array(qy.length); }
    qxOld.set(qx); qyOld.set(qy);
  }
  for (let j = 0; j < NY; j++) {
    const r = j * NX, rf = j * (NX - 1);
    for (let i = 0; i < NX - 1; i++) {
      const a = r + i, b = a + 1, f = rf + i, za = z[a], zb = z[b], ea = za + h[a], eb = zb + h[b];
      const hf = (ea > eb ? ea : eb) - (za > zb ? za : zb);
      if (hf <= 1e-3) { qx[f] = 0; continue; }
      let q = qx[f];
      if (smooth) q = th * qxOld[f] + side * ((i > 0 ? qxOld[f - 1] : qxOld[f]) + (i < NX - 2 ? qxOld[f + 1] : qxOld[f]));
      qx[f] = (q - G * hf * dt * (eb - ea) / DX) / (1 + G * dt * N2 * Math.abs(q) / (hf * hf * Math.cbrt(hf)));
    }
  }
  for (let j = 0; j < NY - 1; j++) {
    const r = j * NX;
    for (let i = 0; i < NX; i++) {
      const a = r + i, b = a + NX, za = z[a], zb = z[b], ea = za + h[a], eb = zb + h[b];
      const hf = (ea > eb ? ea : eb) - (za > zb ? za : zb);
      if (hf <= 1e-3) { qy[a] = 0; continue; }
      let q = qy[a];
      if (smooth) q = th * qyOld[a] + side * ((j > 0 ? qyOld[a - NX] : qyOld[a]) + (j < NY - 2 ? qyOld[a + NX] : qyOld[a]));
      qy[a] = (q - G * hf * dt * (eb - ea) / DX) / (1 + G * dt * N2 * Math.abs(q) / (hf * hf * Math.cbrt(hf)));
    }
  }

  // Flux limiter: where a free cell's outgoing flows would take more than it holds (its water plus this step's
  // rain), they are all scaled down to take exactly that. A face is outgoing for one of its two cells only, so
  // the scalings don't interact, and the cell's neighbours get what it gives. Without it, a draining film or a
  // flow carried on by its own momentum overdrew a cell and the clamp below made water from nothing.
  const k = dt / DX, rn = S.rain * dt, kind = S.kind, freeAll = !S.held, free = freeMask();
  if (S.limit) for (let j = 0; j < NY; j++) {
    const rf = j * (NX - 1);
    for (let i = 0; i < NX; i++) {
      const c = j * NX + i;
      if (!free[c]) continue;
      let out = 0, q;
      if (i > 0 && (q = qx[rf + i - 1]) < 0) out -= q;
      if (i < NX - 1 && (q = qx[rf + i]) > 0) out += q;
      if (j > 0 && (q = qy[c - NX]) < 0) out -= q;
      if (j < NY - 1 && (q = qy[c]) > 0) out += q;
      const have = h[c] + rn;
      if (out * k <= have) continue;
      const s = have / (out * k);
      if (i > 0 && qx[rf + i - 1] < 0) qx[rf + i - 1] *= s;
      if (i < NX - 1 && qx[rf + i] > 0) qx[rf + i] *= s;
      if (j > 0 && qy[c - NX] < 0) qy[c - NX] *= s;
      if (j < NY - 1 && qy[c] > 0) qy[c] *= s;
    }
  }

  // Continuity: h += dt/Δx · (net face inflow) + rain·dt, clamped at 0. The faces between free cells cancel in
  // the sum, so what the free cells gain from faces is what crossed from held cells: the river's inflow.
  // Held river cells are reset below and don't set the time step: between two of them the surface is flat.
  let hm = 0, inflow = 0, made = 0;
  for (let j = 0; j < NY; j++) {
    const rf = j * (NX - 1);
    for (let i = 0; i < NX; i++) {
      const c = j * NX + i;
      let d = 0;
      if (i > 0) d += qx[rf + i - 1];
      if (i < NX - 1) d -= qx[rf + i];
      if (j > 0) d += qy[c - NX];
      if (j < NY - 1) d -= qy[c];
      let v = h[c] + k * d + rn;
      if (free[c]) { inflow += k * d; if (v < 0) made -= v; }
      if (v < 0) v = 0;
      h[c] = v;
      if (v > hm && (freeAll || kind[c] !== KIND.CHANNEL)) hm = v;
    }
  }

  // Boundaries: stage follows the gauge record, or eases toward the target. Either the listed river cells are
  // held at the stage (land at the tile edge is then a closed wall), or every edge cell is (top edge higher).
  if (S.record) setFromRecord(S.time + dt);
  else { const ds = S.target - S.stage, lim = RISE * dt; S.stage += ds > lim ? lim : ds < -lim ? -lim : ds; }
  const up = S.stage + S.edgeUp, dn = S.stage;
  if (S.held) holdRiver(dn);
  else for (let i = 0; i < NX; i++) {
    let c = i; h[c] = Math.max(0, up - z[c]);
    c = (NY - 1) * NX + i; h[c] = Math.max(0, dn - z[c]);
  }
  if (!S.held) for (let j = 1; j < NY - 1; j++) {
    let c = j * NX; h[c] = Math.max(0, dn - z[c]);
    c += NX - 1; h[c] = Math.max(0, dn - z[c]);
  }

  const L = S.ledger?.z === z ? S.ledger : null, A = DX * DX;
  if (L) { L.river += inflow * A; L.rain += rn * freeN * A; L.created += made * A; }
  S.hmax = Math.max(hm, 0.3);
  S.time += dt;
}

// Stable step from the wave speed: dt = min(3, cfl·Δx/√(g·hmax)), cfl 0.7 unless the scene sets it.
export const stepDt = () => Math.min(3, S.cfl * S.DX / Math.sqrt(G * S.hmax));

// Advance by `want` simulated seconds within `budgetMs` of wall time; returns seconds actually simulated.
// Steps are never cut short to land exactly on a frame boundary: a full step followed by a short leftover
// step excites an instability in this scheme (water piles up metres deep within minutes). Overshoot is
// carried to the next call as negative debt. If the budget runs out, the backlog is dropped and the page
// reports the slower speed it really reached.
export function advance(want, budgetMs = Infinity) {
  S.debt += want;
  const t0 = performance.now();
  let done = 0;
  while (S.debt > 0 && performance.now() - t0 < budgetMs) {
    const dt = stepDt();
    step(dt);
    S.debt -= dt;
    done += dt;
  }
  if (S.debt > 0) S.debt = 0;
  return done;
}

// A house counts as wet when any cell in the ring around it is deeper than 0.15 m.
export const houseWet = hs => hs.ring.some(c => S.h[c] > 0.15);

// Figures shown in the panel; the test uses the same numbers.
export function summary() {
  const { h, z0, kind, NX, NY, DX } = S, n = NX * NY;
  let wet = 0, deepest = 0, housesWet = 0;
  for (let c = 0; c < n; c++) {
    if (kind[c] === KIND.CHANNEL || kind[c] === KIND.ROOF || kind[c] === KIND.BUILDING) continue;
    if (S.proc && z0[c] < 1) continue;     // sample terrain: skip the river bed below 1 m
    if (h[c] > 0.05) { wet++; if (h[c] > deepest) deepest = h[c]; }
  }
  for (const hs of S.houses) if (houseWet(hs)) housesWet++;
  let nan = 0;
  for (let c = 0; c < n; c++) if (!Number.isFinite(h[c])) nan++;
  return { wetHa: wet * DX * DX / 1e4, deepest, housesWet, housesTotal: S.houses.length, nan };
}

// Levee tool: raise a small plus-shaped patch to the crest height (in m AHD).
export function raiseLevee(i0, j0, crest) {
  const { NX, NY, z, h, kind } = S;
  if (!S.levKind) S.levKind = new Uint8Array(NX * NY);
  let changed = false;
  for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
    if (x * x + y * y > 1) continue;
    const i = i0 + x, j = j0 + y;
    if (i < 1 || j < 1 || i >= NX - 1 || j >= NY - 1) continue;
    const c = j * NX + i;
    if (z[c] < crest) {
      if (kind[c] !== KIND.LEVEE) S.levKind[c] = kind[c];
      h[c] = Math.max(0, h[c] + z[c] - crest);
      z[c] = crest; kind[c] = KIND.LEVEE; changed = true;
    }
  }
  return changed;
}

export function clearLevees() {
  if (!S.levKind) return false;
  for (let c = 0; c < S.z.length; c++) if (S.kind[c] === KIND.LEVEE) { S.z[c] = S.z0[c]; S.kind[c] = S.levKind[c]; }
  return true;
}
