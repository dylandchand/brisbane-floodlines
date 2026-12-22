// The CPU solver's step (solver.js step()) worked only where there is water, for whole-flood runs on machines without
// WebGPU (wholeflood.js). Most of the CBD tile is dry land, buildings, or river held at the gauge level, and step()
// still visits every cell; here a list of faces and cells grows as cells get wet. Every number is worked in the same
// way, so the depths come out bit for bit the same (tests/tryit-test.mjs). Only for a scene with a held river, no
// rain and the flux limiter on: anything else must use step(). It keeps no water budget.
import { S, KIND, G, recordLevel } from "./solver.js";
import { stepDrains } from "./drains.js";

export function wetStepper() {
  const { NX, NY, DX, z, kind, held, riverKm: km } = S, N = NX * NY;
  if (!held || S.rain || !S.limit || !S.record || S.record.up) throw new Error("wetstep: not this scene");
  const isHeld = new Uint8Array(N); for (const c of held) isHeld[c] = 1;
  const NFX = (NX - 1) * NY, NF = NFX + NX * (NY - 1);
  // Faces in use: index (x faces, then y faces), its two cells, and the faces before and after it along the flow (itself at an edge).
  const fOn = new Uint8Array(NF), F = new Int32Array(NF), A = new Int32Array(NF), B = new Int32Array(NF), P = new Int32Array(NF), Q = new Int32Array(NF);
  const cOn = new Uint8Array(N), C = new Int32Array(N), open = new Uint8Array(N), bank = [];
  let nf = 0, nc = 0;
  const q = new Float32Array(NF + 1), old = new Float32Array(NF);   // the last one stays 0: the "face" past the tile's edge
  q.set(S.qx); q.set(S.qy, NFX);
  const L = new Int32Array(4 * N);                                 // each cell in C: its west, east, north and south faces
  const channel = new Uint8Array(N); for (let c = 0; c < N; c++) channel[c] = kind[c] === KIND.CHANNEL ? 1 : 0;
  const solid = c => kind[c] === KIND.BUILDING;
  function cell(c) {
    if (cOn[c] || isHeld[c]) return;
    const i = c % NX, j = (c - i) / NX, r = j * (NX - 1) + i, n = 4 * nc;
    L[n] = i > 0 ? r - 1 : NF; L[n + 1] = i < NX - 1 ? r : NF; L[n + 2] = j > 0 ? NFX + c - NX : NF; L[n + 3] = j < NY - 1 ? NFX + c : NF;
    cOn[c] = 1; C[nc++] = c;
  }
  function face(f, a, b, p, n) {
    if (fOn[f] || (isHeld[a] && isHeld[b]) || solid(a) || solid(b)) return;   // a wall 10 m high never carries water
    fOn[f] = 1; F[nf] = f; A[nf] = a; B[nf] = b; P[nf] = p; Q[nf] = n; nf++;
    cell(a); cell(b);
  }
  // Cell c holds water: its four faces carry flow from the next step on.
  function wet(c) {
    if (open[c]) return;
    open[c] = 1;
    const i = c % NX, j = (c - i) / NX, r = j * (NX - 1);
    const fx = i => face(r + i, j * NX + i, j * NX + i + 1, i > 0 ? r + i - 1 : r + i, i < NX - 2 ? r + i + 1 : r + i);
    const fy = j => { const a = j * NX + i, f = NFX + a; face(f, a, a + NX, j > 0 ? f - NX : f, j < NY - 2 ? f + NX : f); };
    if (i > 0) fx(i - 1); if (i < NX - 1) fx(i); if (j > 0) fy(j - 1); if (j < NY - 1) fy(j);
  }
  // From the start: the river's edge, every street drain's cell, and whatever is wet.
  for (let c = 0; c < N; c++) {
    if (!isHeld[c]) { if (S.h[c] > 0) wet(c); continue; }
    const i = c % NX;
    if ((i > 0 && !isHeld[c - 1]) || (i < NX - 1 && !isHeld[c + 1]) || (c >= NX && !isHeld[c - NX]) || (c < N - NX && !isHeld[c + NX])) { wet(c); bank.push(c); }
  }
  const D = S.drains;
  if (D) { for (const c of D.inCell) if (c >= 0) wet(c); for (const c of D.river) if (c >= 0 && isHeld[c]) bank.push(c); }

  const river = list => {
    const h = S.h, dn = S.stage;
    if (!km || !S.profile) { for (const c of list) h[c] = Math.max(0, dn - z[c]); return; }
    const [up, down] = S.profile(dn - S.rise);
    for (const c of list) { const d = km[c]; h[c] = Math.max(0, dn + d * (d > 0 ? up : down) - z[c]); }
  };
  return {
    get faces() { return nf; },
    step(dt) {
      const h = S.h, N2 = S.manning * S.manning, th = S.theta, side = (1 - th) / 2, smooth = th < 1;
      if (D) stepDrains(D, S, dt);
      if (smooth) for (let k = 0; k < nf; k++) old[F[k]] = q[F[k]];
      for (let k = 0; k < nf; k++) {
        const f = F[k], a = A[k], b = B[k], za = z[a], zb = z[b], ea = za + h[a], eb = zb + h[b];
        const hf = (ea > eb ? ea : eb) - (za > zb ? za : zb);
        if (hf <= 1e-3) { q[f] = 0; continue; }
        const v = smooth ? th * old[f] + side * (old[P[k]] + old[Q[k]]) : q[f];
        q[f] = (v - G * hf * dt * (eb - ea) / DX) / (1 + G * dt * N2 * Math.abs(v) / (hf * hf * Math.cbrt(hf)));
      }
      const kk = dt / DX;
      for (let n = 0; n < nc; n++) {
        const w = L[4 * n], e = L[4 * n + 1], u = L[4 * n + 2], d = L[4 * n + 3];
        const qw = q[w], qe = q[e], qu = q[u], qd = q[d];
        let out = 0;
        if (qw < 0) out -= qw;
        if (qe > 0) out += qe;
        if (qu < 0) out -= qu;
        if (qd > 0) out += qd;
        const have = h[C[n]];
        if (out * kk <= have) continue;
        const s = have / (out * kk);
        if (qw < 0) q[w] *= s;
        if (qe > 0) q[e] *= s;
        if (qu < 0) q[u] *= s;
        if (qd > 0) q[d] *= s;
      }
      let hm = 0;
      const n0 = nc;
      for (let n = 0; n < n0; n++) {
        const c = C[n];
        let v = h[c] + kk * (q[L[4 * n]] - q[L[4 * n + 1]] + q[L[4 * n + 2]] - q[L[4 * n + 3]]);
        if (v < 0) v = 0;
        h[c] = v;
        if (v > hm && !channel[c]) hm = v;
        if (v > 0 && !open[c]) wet(c);
      }
      S.stage = recordLevel(S.record, S.time + dt);
      river(bank);                                 // the river cells the land and the outlets touch
      S.hmax = Math.max(hm, 0.3);
      S.time += dt;
    },
    // Before S is read as a whole: the rest of the river at the stage, and the flows back where the solver keeps them.
    settle() { river(held); S.qx.set(q.subarray(0, NFX)); S.qy.set(q.subarray(NFX, NF)); },
  };
}
