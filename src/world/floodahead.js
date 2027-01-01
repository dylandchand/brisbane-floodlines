// What the flood does next, for the people on the footpaths (people.js): when the drawn water will reach each bit of
// street round the viewer, and the latest moment somebody can leave it and still walk out dry.
//
// A recording plays at a minute of flood a second or more while people walk at their own pace, so nobody can wait
// until the water is at their feet. But a recording holds the whole flood: its next two to four hours are decoded
// already (sim/replay.js chunks), and spots.bin says when every cell first went under. So:
//   arrival   per 2 m square, the flood time at which water will be drawn there (now, if it is; Infinity if it won't
//             be), worked out from the recording's coming frames as water/field.js fills in the shoreline, and past
//             those from each cell's first wetting.
//   deadline  the flood time by which somebody there must set out to get away dry. A place that stays dry a good while
//             (SAFE; FAIR at a pinch) is a refuge, and so is a doorway: they go in, and upstairs. From those outward, a
//             square's deadline is the next square's less the time to walk there, and never later than its own arrival
//             (Dijkstra, latest first). So a corner the water will cut off is left before it is cut off. Each square
//             keeps the next one on its way out.
// Worked out a slice a frame, and again when the viewer moves, the flood has played on, or the speed changes.
// The live model has no future to read. There each square's water is taken to go on rising as it did since the last look,
// and a square the recorded flood wets later on to be wetted when it was, whatever has been changed since.
// Drawing only: the model never sees people.
import { S, KIND } from "../sim/solver.js";
import { DEPTH } from "../sim/replay.js";
import { fieldTex, fieldGround } from "../water/field.js";
import { spotEntry } from "../ui/spots.js";
import { evenCells } from "./layout.js";

export const SQ = 2, HALF = 190;              // m: a square, and how far from the middle the squares reach
// s of playing a refuge stays dry at least; second best, and how much less good that is; m/s, somebody walking out.
const SAFE = 100, FAIR = 70, LESS = 35, PACE = 1.25;
const OPEN = 3, SHUT = 7;                     // s: how much less good a doorway is than dry street (shut at that hour: somebody has to let them in)
const WET = 0.01, SLOWEST = 60;               // m that counts as water; flood s a second, when nothing plays
const n = 2 * HALF / SQ, N = n * n;

let src = { rec: null, key: "", rate: SLOWEST, dry: false }, fixed = 0;
// The recording playing (or null), its key in spots.bin, and how many flood seconds pass in a second (0: paused).
export function setFlood(rec, key, rate, dry = false) { src.rec = rec; src.key = key; src.rate = Math.max(SLOWEST, fixed || rate || 0); src.dry = dry; }
export const fixRate = v => { fixed = v; if (v) src.rate = Math.max(SLOWEST, v); };   // for people.js's measuring runs, which move the flood on themselves

const MS = 0.6, SOON_MS = 3;                 // ms a frame it may take, and when the speed or the moment has just jumped
let F = null, job = null, hurry = false, next = 0, cellOf = null, cellRec = null, before = null;
export const ahead = () => F;
export function forgetAhead() { F = job = before = null; next = 0; }

// Seconds of playing until the water is at (x, z) (`arrival`), and until somebody there has to leave (`slack`, under 0:
// late already). Infinity where none is coming, or nothing is known.
const sqAt = (x, z) => {
  if (!F) return -1;
  const i = Math.floor((x - F.x0) / SQ), j = Math.floor((z - F.z0) / SQ);
  return i < 0 || j < 0 || i >= n || j >= n ? -1 : j * n + i;
};
export function arrivalIn(x, z) { const k = sqAt(x, z); return k < 0 || !F.any ? Infinity : (F.arr[k] - S.time) / src.rate; }
export function slackAt(x, z) { const k = sqAt(x, z); return k < 0 || !F.any || F.due[k] === -Infinity ? Infinity : (F.due[k] - S.time) / src.rate; }
// The next point on the way out from (x, z): [x, z, door or null], or null (a refuge already, or no way known).
export function wayOut(x, z) {
  const k = sqAt(x, z);
  if (k < 0 || !F.any || F.due[k] === -Infinity) return null;
  const q = F.to[k], d = F.via[k] >= 0 ? F.doors[F.via[k]] : null;
  if (q < 0) return d ? [d.x + d.nx * 0.7, d.z + d.nz * 0.7, d] : null;
  return [F.x0 + (q % n + 0.5) * SQ, F.z0 + (((q / n) | 0) + 0.5) * SQ, d];
}
// A river deck's (or boardwalk's) own: seconds until the river held at the gauge's level is `up` metres higher.
export function riverIn(up) {
  const st = src.rec?.header.stage, step = src.rec?.header.step;
  if (up <= 0) return 0;
  if (!st || src.dry) return Infinity;
  const k = Math.floor(S.time / step), end = Math.min(st.length - 1, k + Math.ceil(SAFE * src.rate / step) + 1);
  for (let f = k + 1; f <= end; f++) if (st[f] - S.stage >= up) return Math.max(0, (f * step - S.time) / src.rate);
  return Infinity;
}

// Look again if it is time to (t: s, the page's own clock). `walk(x, z)`: 0 where nobody can walk, 1 on a footpath, more
// where the going is worse; `doors(x0, z0, x1, z1)`: [[door, open], …]. `all`: finish it now.
export function lookAhead(fx, fz, t, walk, doors, all = false) {
  const r = src.rec, step = r?.header.step, k = r ? Math.floor(S.time / step) : 0;
  if (!job) {
    const moved = !F || Math.hypot(fx - F.x0 - HALF, fz - F.z0 - HALF) > 40;
    const fast = F && Math.abs(Math.log(src.rate / F.rate)) > 0.3, other = F && (F.rec !== r || F.dry !== src.dry || S.time < F.t - 1);
    // Played on: three frames of the recording, or to the last one looked at; the live model, every 2 s.
    const on = F && S.time !== F.t && (!r || k >= F.k + 3 || k >= F.end - 1);
    if (!(moved || other || fast || (on && t > next))) return;
    hurry = fast || other;
    next = t + (r ? 1.5 : 2);
    job = build(fx, fz, walk, doors, moved || other ? null : F);
  }
  const t1 = performance.now();
  do { const s = job.next(); if (s.done) { F = s.value; job = null; return; } } while (all || performance.now() - t1 < (hurry ? SOON_MS : MS));
}

// Where each model cell's depths are in the recording's list of cells.
function cells(rec) {
  if (cellRec === rec) return cellOf;
  const m = new Int32Array(S.NX * S.NY).fill(-1);
  rec.cells.forEach((c, i) => { m[c] = i; });
  cellRec = rec; return cellOf = m;
}

function* build(fx, fz, walk, doors, old) {
  const { NX, NY, DX } = S, rec = src.dry ? null : src.rec, rate = src.rate, t0 = S.time;
  const x0 = old ? old.x0 : Math.round(fx / SQ) * SQ - HALF, z0 = old ? old.z0 : Math.round(fz / SQ) * SQ - HALF;
  // The squares: how good the going is (kept while the viewer stays).
  let cost = old?.cost;
  if (!cost) {
    cost = new Float32Array(N);
    for (let j = 0, q = 0; j < n; j++) {
      if (j % 12 === 11) yield;
      for (let i = 0; i < n; i++, q++) cost[q] = walk(x0 + (i + 0.5) * SQ, z0 + (j + 0.5) * SQ);
    }
  }
  // The cells under them, and one more all round.
  const gi = x => x / DX + (NX - 1) / 2, gj = z => z / DX + (NY - 1) / 2, cap = (v, hi) => Math.max(0, Math.min(hi, v));
  const ci = cap(Math.floor(gi(x0)) - 1, NX - 1), cj = cap(Math.floor(gj(z0)) - 1, NY - 1);
  const wi = cap(Math.ceil(gi(x0 + 2 * HALF)) + 1, NX - 1) - ci + 1, hj = cap(Math.ceil(gj(z0 + 2 * HALF)) + 1, NY - 1) - cj + 1, M = wi * hj;
  const arr = new Float64Array(N).fill(Infinity), dynamic = rec && cells(rec), first = !src.dry && src.key ? spotEntry(src.key) : null, H = rec?.header;
  const k0 = rec ? Math.floor(t0 / H.step) : 0;
  let last = k0;
  const ev = evenCells(), depth = new Float32Array(M), lvl = new Float32Array(M), sign = new Float32Array(M);
  // The signed depth of each cell as water/field.js draws it, from `depth`.
  const shore = () => {
    for (let j = 0, m = 0; j < hj; j++) for (let i = 0; i < wi; i++, m++) lvl[m] = depth[m] > 0.005 ? fieldGround((cj + j) * NX + ci + i) + depth[m] : -1e6;
    for (let j = 0, m = 0; j < hj; j++) for (let i = 0; i < wi; i++, m++) {
      const c = (cj + j) * NX + ci + i, e = ev ? ev[c] : 0;
      if (lvl[m] > -1e6) { sign[m] = depth[m] - e; continue; }
      let best = -1e6;
      for (let b = Math.max(0, j - 1); b <= Math.min(hj - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(wi - 1, i + 1); a++) best = Math.max(best, lvl[b * wi + a]);
      const g = fieldGround(c);
      sign[m] = best === -1e6 ? -1.5 : e && best <= g ? Math.max(-1.5, best - g - e) : -Math.min(1.5, Math.max(0.02, g - best));
    }
  };
  const over = q => {
    const u = cap(gi(x0 + (q % n + 0.5) * SQ), NX - 1.001) - ci, v = cap(gj(z0 + (((q / n) | 0) + 0.5) * SQ), NY - 1.001) - cj;
    const a = Math.floor(u), b = Math.floor(v), fu = u - a, fv = v - b, m = b * wi + a;
    const s = sign[m] + (sign[m + 1] - sign[m]) * fu, r = sign[m + wi] + (sign[m + wi + 1] - sign[m + wi]) * fu;
    return s + (r - s) * fv;
  };
  // The first frame past `from` at which one of the four cells round a square was wetted (spots.bin).
  const wetted = (s, q, from) => {
    const a = cap(Math.floor(gi(x0 + (q % n + 0.5) * SQ)), NX - 2), b = cap(Math.floor(gj(z0 + (((q / n) | 0) + 0.5) * SQ)), NY - 2), c = b * NX + a;
    let f = Infinity; for (const o of [c, c + 1, c + NX, c + NX + 1]) { const k = s.first[o]; if (k !== 0xffff && k > from && k < f) f = k; }
    return f;
  };
  // Now, as drawn.
  const d = fieldTex?.image?.data;
  if (d?.length === NX * NY * 4) for (let j = 0, m = 0; j < hj; j++) for (let i = 0; i < wi; i++, m++) sign[m] = d[4 * ((cj + j) * NX + ci + i) + 1];
  else sign.fill(-1.5);
  let was = new Float32Array(N), is = new Float32Array(N), open = 0;
  const live = []; for (let q = 0; q < N; q++) if (cost[q]) live.push(q);
  for (const q of live) { was[q] = over(q); if (was[q] > WET) arr[q] = t0; else open++; }
  yield;
  if (rec) {
    // The recording's coming frames, as far as they are decoded (this chunk and, mostly, the next).
    const ch = H.chunk, here = rec.chunkFor(k0), on = rec.chunkFor(k0 + ch), end = Math.min(H.frames - 1, here ? (Math.floor(k0 / ch) + (on ? 2 : 1)) * ch - 1 : k0);
    let tw = t0;
    for (let f = k0 + 1; f <= end; f++) {
      const cf = Math.floor(f / ch) === Math.floor(k0 / ch) ? here : on, fr = cf.d[f % ch], dS = (H.stage?.[f] ?? S.stage) - S.stage;
      let any = false;
      for (let j = 0, m = 0; j < hj; j++) for (let i = 0; i < wi; i++, m++) {
        const c = (cj + j) * NX + ci + i, di = dynamic[c];
        depth[m] = di >= 0 ? DEPTH[fr[di]] : S.kind[c] === KIND.CHANNEL ? Math.max(0, S.h[c] + dS) : 0;
        if (depth[m] > 0.005) any = true;
      }
      yield;
      if (any) {
        shore(); yield;
        for (const q of live) {
          const v = is[q] = over(q);
          if (v > WET && arr[q] === Infinity) arr[q] = was[q] >= WET ? tw : tw + (f * H.step - tw) * Math.min(1, Math.max(0, (WET - was[q]) / Math.max(1e-4, v - was[q])));
        }
        [was, is] = [is, was];
      } else was.fill(-1.5);
      tw = f * H.step; last = f;
      yield;
    }
    // Past those: the squares under water as drawn at each cell's deepest, from when the first of the cells round
    // them was wetted. (By its own cell alone a square at the water's furthest edge read as dry for good.) Where those
    // are wet already and only have to rise (a footpath beside a flooded road), when is not known: as soon as can be.
    // A cell whose deepest is behind it is left as it is now.
    if (first && here) {
      let top = S.stage; for (let f = last; f < H.frames; f++) top = Math.max(top, H.stage?.[f] ?? top);
      top -= S.stage;
      for (let j = 0, m = 0; j < hj; j++) for (let i = 0; i < wi; i++, m++) {
        const c = (cj + j) * NX + ci + i, di = dynamic[c];
        depth[m] = di >= 0 ? (first.peak[c] > here.peak[di] + 1 ? DEPTH[first.peak[c]] : S.h[c]) : S.kind[c] === KIND.CHANNEL ? Math.max(0, S.h[c] + top) : 0;
      }
      shore(); yield;
      for (const q of live) {
        if (arr[q] !== Infinity || !(over(q) > WET)) continue;
        const f = wetted(first, q, last);
        arr[q] = f < Infinity ? f * first.step : (last + 1) * H.step;
      }
    }
  } else if (!src.dry) {
    // No recording: on as it has gone since the last look.
    if (before && before.x0 === x0 && before.z0 === z0 && t0 > before.t) for (const q of live) {
      const up = (was[q] - before.v[q]) / (t0 - before.t);
      if (arr[q] === Infinity && was[q] > -1.4 && up > 1e-7) arr[q] = t0 + (WET - was[q]) / up;
    }
    before = { x0, z0, t: t0, v: was.slice() };
    if (first) {
      for (let j = 0, m = 0; j < hj; j++) for (let i = 0; i < wi; i++, m++) { const c = (cj + j) * NX + ci + i; depth[m] = Math.max(S.h[c], DEPTH[first.peak[c]]); }
      shore(); yield;
      for (const q of live) if (over(q) > WET) { const f = wetted(first, q, t0 / first.step); if (f * first.step < arr[q]) arr[q] = f * first.step; }
    }
  }
  yield;
  // Nothing wet here, and nothing coming: no more to do.
  let any = false; for (const q of live) if (arr[q] !== Infinity) { any = true; break; }
  const due = new Float64Array(N).fill(-Infinity), to = new Int32Array(N).fill(-1), via = new Int16Array(N).fill(-1), list = [];
  const out = { x0, z0, cost, arr, due, to, via, doors: list, any, t: t0, k: k0, end: last, rate, rec: src.rec, dry: src.dry };
  if (!any) return out;
  // The latest moment to leave, outward from the refuges, latest first (a binary heap).
  let hk = new Int32Array(8192), hv = new Float64Array(8192), hn = 0;
  const push = (k, v) => {
    if (hn >= hk.length) { const a = new Int32Array(hk.length * 2), b = new Float64Array(hk.length * 2); a.set(hk); b.set(hv); hk = a; hv = b; }
    let i = hn++;
    while (i > 0) { const p = (i - 1) >> 1; if (hv[p] >= v) break; hk[i] = hk[p]; hv[i] = hv[p]; i = p; }
    hk[i] = k; hv[i] = v;
  };
  const pop = () => {
    const k = hk[0], lastV = --hn, lk = hk[lastV], lv = hv[lastV];
    let i = 0;
    for (;;) { let c = 2 * i + 1; if (c >= hn) break; if (c + 1 < hn && hv[c + 1] > hv[c]) c++; if (hv[c] <= lv) break; hk[i] = hk[c]; hv[i] = hv[c]; i = c; }
    hk[i] = lk; hv[i] = lv;
    return k;
  };
  const late = t0 + SAFE * rate, fair = t0 + FAIR * rate;
  for (const q of live) if (cost[q] === 1 && arr[q] >= late) due[q] = Math.min(arr[q], t0 + 1e9);   // (1e9: for good)
  for (const q of live) if (due[q] > 0) {                             // only the refuges' edge squares start
    const i = q % n, j = (q / n) | 0;
    if ((i > 0 && cost[q - 1] && !(due[q - 1] > 0)) || (i < n - 1 && cost[q + 1] && !(due[q + 1] > 0)) || (j > 0 && cost[q - n] && !(due[q - n] > 0)) || (j < n - 1 && cost[q + n] && !(due[q + n] > 0))) push(q, due[q]);
  }
  for (const q of live) if (cost[q] === 1 && arr[q] >= fair && arr[q] < late) push(q, due[q] = arr[q] - LESS * rate);
  yield;
  for (const [dr, isOpen] of doors(x0, z0, x0 + 2 * HALF, z0 + 2 * HALF)) {
    const i = Math.floor((dr.x + dr.nx * 1.3 - x0) / SQ), j = Math.floor((dr.z + dr.nz * 1.3 - z0) / SQ), q = j * n + i;
    if (i < 0 || j < 0 || i >= n || j >= n || !cost[q]) continue;
    const v = Math.min(arr[q], late) - (isOpen ? OPEN : SHUT) * rate;
    if (v <= due[q]) continue;
    due[q] = v; to[q] = -1; via[q] = list.length; list.push(dr); push(q, v);
  }
  const pace = rate / PACE, done = new Uint8Array(N);
  let pops = 0;
  while (hn) {
    const q = pop();
    if (done[q]) continue;
    done[q] = 1;
    if (++pops % 2500 === 0) yield;
    const i = q % n, j = (q / n) | 0, v = due[q];
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      if (!a && !b) continue;
      const ii = i + a, jj = j + b;
      if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
      const p = jj * n + ii;
      if (!cost[p] || done[p] || (a && b && (!cost[j * n + ii] || !cost[jj * n + i]))) continue;   // no corners cut
      const w = Math.min(arr[p], v - (a && b ? 1.414 : 1) * SQ * (cost[p] + cost[q]) / 2 * pace);
      if (w > due[p]) { due[p] = w; to[p] = q; via[p] = via[q]; push(p, w); }
    }
  }
  return out;
}
if (import.meta.env.DEV) window.__ahead = { ahead, arrivalIn, slackAt, wayOut, riverIn, src: () => src };
