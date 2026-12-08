// Terrain loaders. The sample: a seeded, made-up Brisbane-style river bend with a creek, a street grid and
// 130 houses. The CBD: a real tile built offline by tools/cbd/build.mjs. Pure: writes into the solver state,
// no DOM and no fetching (the page or the test reads the files and hands the bytes over).
import { S, KIND, alloc, fillChannels } from "./solver.js";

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
  Object.assign(S, { NX: 160, NY: 160, DX: 6, proc: true, scene: "sample", edgeUp: 0.25, levKind: null, stage: 1.5, time: 0, debt: 0,
    start: 1.5, held: null, floods: null });
  const { z, kind, houses } = genSample(S.NX, S.NY);
  S.z = z; S.z0 = Float32Array.from(z); S.kind = kind; S.houses = houses;
  alloc();
  fillChannels();
}

// Scenarios for the CBD: the City gauge peak of each event, reached from a 1 m tide at 1.5 m an hour. No
// rain in the event presets, because the Council extents they are checked against leave out overland flow.
export const CBD_PRESETS = [
  { n: "High tide", lvl: 1.2, rain: 0, note: "A normal spring high tide at the City gauge, no rain." },
  { n: "Feb 2022", lvl: 3.85, rain: 0, note: "The river rises to the Feb 2022 City gauge peak, 3.85 m AHD (Brisbane City Council). River only, as in Council's map." },
  { n: "Jan 2011", lvl: 4.46, rain: 0, note: "The river rises to the Jan 2011 City gauge peak, 4.46 m AHD. River only, as in Council's map." },
  { n: "Jan 1974", lvl: 5.45, rain: 0, note: "The river rises to the Jan 1974 City gauge peak, 5.45 m AHD, on today's ground and buildings." },
  { n: "Storm only", lvl: 1.2, rain: 90, note: "An intense storm on a high tide: no pipes in this model, so all rain runs over the ground." },
];
export const CBD_EVENTS = { 1: { year: 2022, bit: 1 }, 2: { year: 2011, bit: 2 }, 3: { year: 1974, bit: 4 } };   // preset index → Council extent

// Build the CBD tile into S from meta.json and the bytes of grid.bin: per cell, ground (Int16 cm), kind
// (Uint8) and Council flood-extent bits (Uint8). Building cells become walls; river cells are held at the stage.
export function loadCbd(meta, buf) {
  const { NX, NY, DX } = meta, n = NX * NY;
  if (buf.byteLength !== n * 4) throw new Error(`grid.bin is ${buf.byteLength} bytes, expected ${n * 4}`);
  const zcm = new Int16Array(buf, 0, n), kind = new Uint8Array(buf.slice(n * 2, n * 3)), floods = new Uint8Array(buf.slice(n * 3, n * 4));
  const z = new Float32Array(n), held = [];
  for (let c = 0; c < n; c++) {
    z[c] = zcm[c] / 100 + (kind[c] === KIND.BUILDING ? WALL : 0);
    if (kind[c] === KIND.CHANNEL) held.push(c);
  }
  Object.assign(S, { NX, NY, DX, z, z0: Float32Array.from(z), kind, floods, houses: [], proc: false, scene: "cbd",
    edgeUp: 0, levKind: null, start: 1.0, held: Int32Array.from(held), stage: 1.0, time: 0, debt: 0 });
  alloc();
  fillChannels();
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
