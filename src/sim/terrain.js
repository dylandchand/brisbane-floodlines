// Terrain loaders. The sample: a seeded, made-up Brisbane-style river bend with a creek, a street grid and
// 130 houses. The CBD: a real tile built offline by tools/cbd/build.mjs. Pure: writes into the solver state,
// no DOM and no fetching (the page or the test reads the files and hands the bytes over).
import { S, KIND, MANNING, alloc, fillChannels } from "./solver.js";
import { initDrains } from "./drains.js";

export const HOUSE_H = 3.2;                 // houses are 3×3 cell blocks raised this far above the ground
export const WALL = 10;                     // CBD building cells stand this far above the ground: walls to the water
export const SAMPLE_NOTE = "Sample suburb: made-up terrain shaped like a Brisbane river bend, 960 m across.";

// Scenarios for the sample. Levels are Brisbane City gauge peaks; rain rates are illustrative.
export const PRESETS = [
  { n: "Normal day", lvl: 0.8, rain: 0, note: "River at a normal high tide, no rain." },
  { n: "Like 2022", lvl: 3.9, rain: 30, note: "River near the Feb 2022 City gauge peak (3.85 m AHD) with heavy rain; creeks back up first." },
  { n: "Like 2011", lvl: 4.5, rain: 0, note: "River near the Jan 2011 City gauge peak (4.46 m AHD), little local rain." },
  { n: "Like 1974", lvl: 5.5, rain: 15, note: "River near the 1974 City gauge peak (5.45 m AHD) with steady rain." },
  { n: "Storm only", lvl: 0.8, rain: 90, note: "A short, intense storm with a normal river: overland flow fills the low streets." },
];

// Build the sample into S and fill its channels at a 1.5 m starting stage.
export function loadSample() {
  Object.assign(S, { NX: 160, NY: 160, DX: 6, proc: true, scene: "sample", record: null, edgeUp: 0.25, levKind: null, stage: 1.5, time: 0, debt: 0,
    start: 1.5, held: null, riverKm: null, profile: null, theta: 1, cfl: 0.7, floods: null, drains: null, manning: MANNING });
  const { z, kind, houses } = genSample(S.NX, S.NY);
  S.z = z; S.z0 = Float32Array.from(z); S.kind = kind; S.houses = houses;
  alloc();
  fillChannels();
}

// Scenarios for the CBD: the City gauge peak of each event, reached from a 1 m tide at 1.5 m an hour. No
// rain in the event presets, because the Council extents they are checked against leave out overland flow.
// No storm preset either: with no pipes and closed land edges, CBD rain can only pond in low ground (a
// 90 mm/h test left 11 m in one hollow), which says nothing true about a city storm.
// `valves`: whether the Margaret Street backflow valves are shut against the river. Council fitted them after
// 2011, so 2011 and 1974 run without them, on today's pipes otherwise.
export const CBD_PRESETS = [
  { n: "High tide", lvl: 1.2, rain: 0, valves: true, note: "A normal spring high tide at the City gauge, no rain." },
  { n: "Feb 2022", lvl: 3.85, rain: 0, valves: true, note: "The river rises to the Feb 2022 City gauge peak, 3.85 m AHD (Brisbane City Council). River only, as in Council's map." },
  { n: "Jan 2011", lvl: 4.46, rain: 0, valves: false, note: "The river rises to the Jan 2011 City gauge peak, 4.46 m AHD (Queensland Reconstruction Authority). River only, as in Council's map, and without the backflow valves fitted since." },
  { n: "Jan 1974", lvl: 5.45, rain: 0, valves: false, note: "The river rises to the Jan 1974 City gauge peak, 5.45 m AHD (Bureau of Meteorology), on today's ground, buildings and drains, without backflow valves." },
];
export const CBD_EVENTS = { 1: { year: 2022, bit: 1 }, 2: { year: 2011, bit: 2 }, 3: { year: 1974, bit: 4 } };   // preset index → Council extent

// A gauge record from gauge.json (one event) as a replay for S.record. It starts at the last reading at or
// below `from` before the peak (the river already that high in the held cells, the land dry) and is scored up
// to `after` seconds past the peak; past the end of the record the last reading holds. Times are seconds of
// simulated time; `clock0` is the real time (ms since 1970) at simulated time 0, for the page's clock.
// rise: a what-if sea-level rise (m) added to every reading; the window is the flood's own, so a what-if runs
// over the same hours as the real event and the two can be compared moment by moment.
// slope: take the river's slope from the gauges up and down the reach (e.slope, from data-raw/cbd/gauge-slope.json,
// 2022 and 2011; gauge.mjs) instead of
// from the City level. A trial (13 Dec 2026), off until the recordings are made with it: the player draws the
// river from a recording's own slopes, and a hand-off to the live model must find the same river.
export function gaugeReplay(e, { from = 2.0, after = 12 * 3600, rise = 0, slope = false } = {}) {
  const L = e.levels, k = L.indexOf(Math.max(...L));
  let i0 = 0;
  for (let i = k; i >= 0; i--) if (L[i] <= from) { i0 = i; break; }
  const t0 = i0 * e.step;
  const sl = slope && e.slope && { up: Float32Array.from(e.slope.up_), down: Float32Array.from(e.slope.down_) };
  return {
    levels: Float32Array.from(L, v => v + rise), step: e.step, t0, rise, ...sl,
    clock0: Date.parse(e.start) + t0 * 1000, peak: (k - i0) * e.step, peakLevel: L[k] + rise, end: (k - i0) * e.step + after,
  };
}

// What-if scenarios: a historic flood with one thing changed, recorded like the real ones (replay-<key>.bin).
// Sea-level rise: 0.8 m is the allowance for 2100 in Queensland's State Planning Policy (coastal hazards). The
// whole river is lifted by it, an upper bound: in a big flood the City reach rises by less than the sea does.
export const SCENARIOS = [
  { key: "2022-sea80", kind: "sea80", year: 2022, rise: 0.8, name: "Feb 2022 on a sea 0.8 m higher", short: "Sea 0.8 m higher" },
  { key: "2011-sea80", kind: "sea80", year: 2011, rise: 0.8, name: "Jan 2011 on a sea 0.8 m higher", short: "Sea 0.8 m higher" },
];

// Build the CBD tile into S from meta.json and the bytes of grid.bin: per cell, ground (Int16 cm), kind
// (Uint8) and Council flood-extent bits (Uint8). Building cells become walls; river cells are held at the stage.
// Holding the river makes it a stiff boundary: the wide 3 m-deep strip under the Kangaroo Point cliffs grew
// metre-high ripples at the usual time step. Face-flow smoothing (θ = 0.7) with a Courant number of 0.6
// keeps it within a centimetre of the river (either alone does not); the sample keeps θ = 1 and 0.7.
// With buildings.json, each building the grid resolves becomes a "house" for the wet count: its cells, and the
// ring of open cells around them (wet when any is deeper than 0.15 m, as on the sample). The worker skips it.
// `drains` is drains.json (the stormwater network), or null to leave the pipes out.
export function loadCbd(meta, buf, buildings = null, drains = null) {
  const { NX, NY, DX } = meta, n = NX * NY;
  if (buf.byteLength !== n * 4) throw new Error(`grid.bin is ${buf.byteLength} bytes, expected ${n * 4}`);
  const zcm = new Int16Array(buf, 0, n), kind = new Uint8Array(buf.slice(n * 2, n * 3)), floods = new Uint8Array(buf.slice(n * 3, n * 4));
  const z = new Float32Array(n), held = [];
  for (let c = 0; c < n; c++) {
    z[c] = zcm[c] / 100 + (kind[c] === KIND.BUILDING ? WALL : 0);
    if (kind[c] === KIND.CHANNEL) held.push(c);
  }
  Object.assign(S, { NX, NY, DX, z, z0: Float32Array.from(z), kind, floods, houses: [], proc: false, scene: "cbd", record: null,
    edgeUp: 0, levKind: null, start: 1.0, held: Int32Array.from(held), theta: 0.7, cfl: 0.6, stage: 1.0, time: 0, debt: 0, manning: MANNING,
    riverKm: meta.river ? riverKm(meta.river, NX, NY, DX) : null, profile: meta.river ? riverProfile(meta.river.gauge) : null });
  if (buildings) S.houses = cbdHouses(buildings);
  alloc();
  fillChannels();
  S.drains = drains ? initDrains(drains, S) : null;
}

// The river's slope through the tile. The Brisbane River Catchment Flood Study (Milestone Report 3, BMT WBM 2015, Table 3-4) lists
// peak levels at the City gauge, upstream at Highgate Hill (AMTD 30.91 km) and downstream at the Breakfast
// Creek mouth (AMTD 15.46 km), recorded where a gauge read the peak and modelled everywhere. Each slope uses
// recorded levels at both ends where there are two, otherwise the study's modelled levels at both ends, so a
// slope never mixes a gauge with the model. None of this comes from Council's extent maps, which would be
// circular. The table is interpolated by the City stage, flat at a high tide and held at the 1974 slope above.
// 2022 is not in the study (it predates it), so its slope is read off between 2013 and 2011.
const HIGHGATE_HILL = 30.91, BREAKFAST_CREEK = 15.46;   // AMTD, km
export const PROFILE_EVENTS = [
  // m AHD, [recorded, modelled]; null where no gauge read the peak
  { year: 2013, city: [2.32, 2.23], up: [null, 2.62], down: [2.12, 2.06] },
  { year: 2011, city: [4.46, 4.44], up: [null, 7.31], down: [2.50, 2.62] },
  { year: 1974, city: [5.45, 5.60], up: [8.36, 8.79], down: [null, 3.10] },
];
export function profileTable(gauge) {
  const slope = (a, b, km) => (a[0] != null && b[0] != null ? Math.abs(a[0] - b[0]) : Math.abs(a[1] - b[1])) / km;
  return [[1.2, 0, 0], ...PROFILE_EVENTS.map(e => [e.city[0], slope(e.up, e.city, HIGHGATE_HILL - gauge), slope(e.city, e.down, gauge - BREAKFAST_CREEK)])];
}
function riverProfile(gauge) {
  const T = profileTable(gauge);
  // The table rides on the function, so the GPU solver (gpu.js) can interpolate the same breakpoints.
  return Object.assign(stage => {
    if (stage <= T[0][0]) return [0, 0];
    for (let k = 1; k < T.length; k++) if (stage <= T[k][0]) {
      const [s0, u0, d0] = T[k - 1], [s1, u1, d1] = T[k], f = (stage - s0) / (s1 - s0);
      return [u0 + f * (u1 - u0), d0 + f * (d1 - d0)];
    }
    const last = T[T.length - 1]; return [last[1], last[2]];
  }, { table: T });
}

// Per cell, km upstream of the City gauge (negative downstream): the cell centre's nearest point on the river
// centreline (meta.river: local metres, x east, y south; AMTD at each vertex, built by tools/cbd/build.mjs).
function riverKm(river, NX, NY, DX) {
  const P = river.pts, A = river.amtd, m = A.length, out = new Float32Array(NX * NY);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const x = (i + 0.5) * DX, y = (j + 0.5) * DX;
    let best = Infinity, at = 0;
    for (let k = 0; k < m - 1; k++) {
      const ax = P[2 * k], ay = P[2 * k + 1], dx = P[2 * k + 2] - ax, dy = P[2 * k + 3] - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const ex = ax + t * dx - x, ey = ay + t * dy - y, d2 = ex * ex + ey * ey;
      if (d2 < best) { best = d2; at = A[k] + t * (A[k + 1] - A[k]); }
    }
    out[j * NX + i] = at - river.gauge;
  }
  return out;
}

// Footprints (local metres, x east, y south from the tile's north-west corner) to model cells. Only outlines
// that block water count: not building:part pieces, open canopies or overhangs.
function cbdHouses(buildings) {
  const { NX, NY, DX, kind } = S, out = [], owner = new Int32Array(NX * NY).fill(-1);
  const rr = Math.max(1, Math.round(5 / DX));   // the door ring is about 5 m deep at any cell size (one cell at 5 m)
  buildings.forEach((b, k) => {
    if (b.part || b.open || b.mh) return;
    const cells = [];
    fillCells(b.rings, NX, NY, DX, c => { if (kind[c] === KIND.BUILDING && owner[c] < 0) { owner[c] = k; cells.push(c); } });
    if (!cells.length) return;
    const ring = new Set();
    let si = 0, sj = 0;
    for (const c of cells) {
      const i = c % NX, j = (c / NX) | 0;
      si += i; sj += j;
      for (let dj = -rr; dj <= rr; dj++) for (let di = -rr; di <= rr; di++) {
        const ii = i + di, jj = j + dj, e = jj * NX + ii;
        if (ii < 0 || jj < 0 || ii >= NX || jj >= NY) continue;
        if (kind[e] !== KIND.BUILDING && kind[e] !== KIND.CHANNEL) ring.add(e);
      }
    }
    if (!ring.size) return;                    // inside a solid block: no door on open ground
    out.push({ cells, ring: [...ring], i: Math.round(si / cells.length), j: Math.round(sj / cells.length), b: k, name: b.name || "" });
  });
  return out;
}

// Cells whose centres fall inside the rings (even-odd, so holes are left out).
function fillCells(rings, NX, NY, DX, hit) {
  let y0 = Infinity, y1 = -Infinity;
  for (const r of rings) for (let k = 1; k < r.length; k += 2) { y0 = Math.min(y0, r[k]); y1 = Math.max(y1, r[k]); }
  const xs = [];
  for (let j = Math.max(0, Math.floor(y0 / DX)); j <= Math.min(NY - 1, Math.ceil(y1 / DX)); j++) {
    const y = (j + 0.5) * DX;
    xs.length = 0;
    for (const r of rings) {
      const n = r.length / 2;
      for (let k = 0; k < n; k++) {
        const ax = r[2 * k], ay = r[2 * k + 1], m = (k + 1) % n, bx = r[2 * m], by = r[2 * m + 1];
        if ((ay > y) !== (by > y)) xs.push(ax + (bx - ax) * (y - ay) / (by - ay));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let i = Math.max(0, Math.ceil(xs[k] / DX - 0.5)); i <= Math.min(NX - 1, Math.floor(xs[k + 1] / DX - 0.5)); i++) hit(j * NX + i);
  }
}

function genSample(NX, NY) {
  const n = NX * NY, z = new Float32Array(n), kind = new Uint8Array(n);
  let seed = 7;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const gw = 17, gn = [];
  for (let k = 0; k < gw * gw; k++) gn.push(rnd());
  const noise = (u, v) => {
    const x = u * (gw - 1), y = v * (gw - 1), i = Math.min(gw - 2, x | 0), j = Math.min(gw - 2, y | 0), fx = x - i, fy = y - j;
    const a = gn[j * gw + i], b = gn[j * gw + i + 1], c = gn[(j + 1) * gw + i], d = gn[(j + 1) * gw + i + 1];
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
  const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const hw = 0.05, creekY = u => 0.72 + 0.035 * Math.sin(u * 12);
  const riverX = v => 0.36 + 0.1 * Math.sin(v * 6.2 + 0.8) + 0.025 * Math.sin(v * 15);

  // River bend: bed −4 m, natural levee about 4.3 m, backswamp about 2.9 m, hills beyond. Then a creek.
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const u = i / (NX - 1), v = j / (NY - 1), c = j * NX + i;
    const d = u - riverX(v), ad = Math.abs(d);
    let e;
    if (ad < hw) { const bank = d < 0 ? 4.6 : 4.3; e = -4 + (bank + 4) * (ad / hw) ** 2; kind[c] = KIND.CHANNEL; }
    else if (d < 0) { e = 4.6 + 170 * Math.max(0, -d - hw) ** 1.5; e = Math.min(e, 32); }
    else { const t = d - hw; e = 4.3 - 1.4 * ss(0, 0.12, t) + 46 * Math.max(0, t - 0.14) ** 1.6; }
    e += (noise(u, v) - 0.5) * 0.5;
    const cd = Math.abs(v - creekY(u));
    if (d > hw * 0.5 && cd < 0.014) {
      const bed = 0.6 + 5 * Math.max(0, u - 0.72) + (cd / 0.014) ** 2 * 1.6;
      if (bed < e) { e = bed; kind[c] = KIND.CHANNEL; }
    }
    z[c] = e;
  }

  // Suburb: streets lowered 0.25 m, then houses as raised 3×3 blocks with a ring of cells around each.
  const houses = [];
  const zone = (i, j) => {
    const u = i / (NX - 1), v = j / (NY - 1), t = u - riverX(v) - hw;
    return t > 0.13 && t < 0.47 && v > 0.05 && v < 0.95 && Math.abs(v - creekY(u)) > 0.04;
  };
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    if (!zone(i, j)) continue;
    if (j % 18 < 2 || i % 20 < 2) { const c = j * NX + i; if (!kind[c]) { z[c] -= 0.25; kind[c] = KIND.ROAD; } }
  }
  for (let bj = 0; bj < NY; bj += 18) for (let bi = 0; bi < NX; bi += 20) for (const oj of [3, 7, 11, 14]) for (const oi of [4, 13]) {
    const i0 = bi + oi, j0 = bj + oj;
    if (i0 + 3 >= NX || j0 + 3 >= NY) continue;
    let ok = true;
    for (let y = -1; y < 4 && ok; y++) for (let x = -1; x < 4; x++) {
      const ii = i0 + x, jj = j0 + y;
      if (!zone(ii, jj) || kind[jj * NX + ii] === KIND.CHANNEL) ok = false;
    }
    if (!ok) continue;
    const cells = [], ring = [];
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) { const c = (j0 + y) * NX + i0 + x; z[c] += HOUSE_H; kind[c] = KIND.ROOF; cells.push(c); }
    for (let y = -1; y < 4; y++) for (let x = -1; x < 4; x++) {
      if (y >= 0 && y < 3 && x >= 0 && x < 3) continue;
      ring.push((j0 + y) * NX + i0 + x);
    }
    houses.push({ cells, ring, i: i0 + 1, j: j0 + 1 });
  }
  return { z, kind, houses };
}
