// Checks against Brisbane City Council's mapped flood extents on the CBD tile. Pure: reads S, no DOM.
//
// Scored on open land only: river cells and building footprints are left out on both sides. A cell is wet in
// the model when its deepest water during the run passed WET; it is wet in Council's map when the cell centre
// falls inside the event's extent (the bits in S.floods, built by tools/cbd/build.mjs).
//   hits         wet in both
//   misses       wet in Council's map only
//   false alarms wet in the model only
//   CSI          hits / (hits + misses + false alarms), the usual skill score for flood extents (Bates and
//                De Roo 2000): 1 is a perfect match, and it punishes both kinds of error
//   bias         (hits + false alarms) / (hits + misses): below 1 the model floods too little
// Misses are split by what would have had to happen for the cell to be wet:
//   above        its ground is above the river's peak surface beside it: the event's City gauge peak, carried
//                along the river's slope where the tile has one (peakSurface)
//   cutOff       below the peak but with no surface path to the river (water came another way: drains)
//   reachable    below the peak and connected, yet the model left it dry (timing or the 5 cm threshold)
import { S, KIND } from "./solver.js";

export const WET = 0.05;           // m, as in summary()
export const EVENTS = [
  { year: 2022, bit: 1, peak: 3.85, preset: "Feb 2022" },
  { year: 2011, bit: 2, peak: 4.46, preset: "Jan 2011" },
  { year: 1974, bit: 4, peak: 5.45, preset: "Jan 1974" },
];

// The peak river surface beside each cell for a City gauge reading (flat unless the tile has a river slope).
// When the gauge record running is that flood's and carries the reach gauges' slope (S.record.up), the slope
// changes through the flood, so each cell takes the highest surface over the record instead: upstream it
// can come before or after the City's peak.
export function peakSurface(level) {
  const n = S.NX * S.NY, out = new Float32Array(n);
  if (!S.riverKm || !S.profile) return out.fill(level);
  const r = S.record;
  if (r?.up && Math.abs(r.peakLevel - r.rise - level) < 0.005) {
    const k0 = Math.floor(r.t0 / r.step), k1 = Math.min(r.levels.length - 1, Math.ceil((r.t0 + r.end) / r.step));
    out.fill(-Infinity);
    for (let k = k0; k <= k1; k++) {
      const L = r.levels[k] - r.rise, up = r.up[k], down = r.down[k];
      for (let c = 0; c < n; c++) { const d = S.riverKm[c], v = L + d * (d > 0 ? up : down); if (v > out[c]) out[c] = v; }
    }
    return out;
  }
  const [up, down] = S.profile(level);
  for (let c = 0; c < n; c++) { const d = S.riverKm[c]; out[c] = level + d * (d > 0 ? up : down); }
  return out;
}

// "Bathtub" fill: every open cell lower than the river's surface beside it (at gauge reading `level`) that
// connects to the river through open cells (4-way). The simplest possible flood map, and the baseline the
// dynamic model has to beat.
export function bathtub(level) {
  const { NX, NY, kind } = S, n = NX * NY, ground = c => S.z0[c], wet = new Uint8Array(n), stack = [], top = peakSurface(level);
  for (let c = 0; c < n; c++) if (kind[c] === KIND.CHANNEL) { wet[c] = 1; stack.push(c); }
  while (stack.length) {
    const c = stack.pop(), i = c % NX, j = (c / NX) | 0;
    for (const e of [i > 0 ? c - 1 : -1, i < NX - 1 ? c + 1 : -1, j > 0 ? c - NX : -1, j < NY - 1 ? c + NX : -1])
      if (e >= 0 && !wet[e] && kind[e] !== KIND.BUILDING && ground(e) < top[e]) { wet[e] = 1; stack.push(e); }
  }
  return wet;
}

// Deepest water seen in each cell. Call update() as the run goes; the extents are peak maps.
export function peakTracker() {
  const peak = new Float32Array(S.NX * S.NY);
  return {
    peak,
    update() { const h = S.h; for (let c = 0; c < peak.length; c++) if (h[c] > peak[c]) peak[c] = h[c]; },
    wet() { const w = new Uint8Array(peak.length); for (let c = 0; c < peak.length; c++) w[c] = peak[c] > WET ? 1 : 0; return w; },
  };
}

// Patches of a mask (8-way connected), largest first, each an array of cells; those under minHa left out.
export function patches(mask, minHa = 0) {
  const { NX, NY, DX } = S, lab = new Uint8Array(mask.length), out = [];
  for (let c0 = 0; c0 < mask.length; c0++) {
    if (!mask[c0] || lab[c0]) continue;
    const cells = [], st = [c0]; lab[c0] = 1;
    while (st.length) {
      const c = st.pop(), i = c % NX, j = (c / NX) | 0; cells.push(c);
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = i + di, jj = j + dj, e = jj * NX + ii;
        if (ii >= 0 && jj >= 0 && ii < NX && jj < NY && mask[e] && !lab[e]) { lab[e] = 1; st.push(e); }
      }
    }
    if (cells.length * DX * DX / 1e4 >= minHa) out.push(cells);
  }
  return out.sort((a, b) => b.length - a.length);
}

// Score a wet mask (Uint8Array, 1 = wet) against one event's Council extent. Areas in hectares.
// `reach` (the bathtub fill at the event's peak) can be passed in when scoring repeatedly.
export function score(wet, ev, reach = bathtub(ev.peak)) {
  const { kind, floods, z0, DX } = S, n = kind.length;
  let hit = 0, miss = 0, fa = 0, above = 0, cutOff = 0, reachable = 0;
  const top = peakSurface(ev.peak);
  for (let c = 0; c < n; c++) {
    if (kind[c] === KIND.CHANNEL || kind[c] === KIND.BUILDING) continue;
    const mapped = floods[c] & ev.bit, w = wet[c];
    if (w && mapped) hit++;
    else if (w) fa++;
    else if (mapped) {
      miss++;
      if (z0[c] >= top[c]) above++; else if (!reach[c]) cutOff++; else reachable++;
    }
  }
  const ha = k => k * DX * DX / 1e4;
  return {
    hits: ha(hit), misses: ha(miss), falseAlarms: ha(fa), mapped: ha(hit + miss), modelled: ha(hit + fa),
    csi: hit / Math.max(1, hit + miss + fa), bias: (hit + fa) / Math.max(1, hit + miss),
    missAbove: ha(above), missCutOff: ha(cutOff), missReachable: ha(reachable),
  };
}
