// Brisbane City Council's stormwater network (public/data/cbd/drains.json, built by tools/cbd/drains.mjs) as a
// 1D pipe model coupled to the 2D surface. Pure: no DOM; the solver's step() calls stepDrains() once a step.
//
// Pipes. Each pipe carries a flow Q (m³/s) from node a to node b, by the same local-inertial momentum equation
// as the surface, written for a whole pipe:
//   Q = (Q − g·A·dt·(H_b − H_a)/L) / (1 + g·dt·n²·|Q| / (R^(4/3)·A))
// A and R are the flow area and hydraulic radius of the circle (or box) at the depth y = max(H) − max(invert)
// over the pipe's two ends, so a full pipe runs under pressure at its full area. Manning n = 0.013 (concrete).
// Pipes shorter than LMIN count as LMIN long for the pressure gradient ("conduit lengthening", as in SWMM):
// splitting at T-junctions left pieces under a metre long, which would need a tiny time step.
//
// Nodes. Each node stores a volume: its pit (area A_pit) up to the water level H, plus half of every pipe that
// meets it, filled to H. H is read back from a table of volume against level, so water is conserved exactly
// apart from what a node cannot give (counted in `lost`). A_pit = max(1 m², π/4·(D + 0.6 m)²) for the largest
// pipe D at the node, a chamber 0.3 m wider than its pipe all round.
//
// The surface. Gullies (street and field inlets) exchange water with the surface cell they stand in:
//   in    the lesser of weir flow, Cw·Lw·d^1.5, and orifice flow, Co·Ao·√(2g·d), d = the depth over the inlet
//         (or over the pit's own water, if that is higher than the street)
//   out   when the pit's water stands above the street's, orifice flow back out, Co·Ao·√(2g·(H − η))
// Lw is the kerb lintel plus three sides of the grate; Ao is half the grate (the bars) plus the kerb opening
// (0.15 m high). Grates count 50% blocked and kerb openings 20%, the usual design allowances. A transfer is
// capped at half the volume that would bring pit and street level, so it cannot overshoot. Manholes, joints
// and junctions are sealed.
//
// The river. Outlet nodes are held at the river's level in the cell they discharge to (never below their
// invert). With valves on, a valved outlet lets water out only. Water that leaves by an outlet is counted in
// `toRiver` (negative when the river backs up into the pipes).
//
// Sub-steps. The network runs in sub-steps of at most dtMax, set at load from the stiffest node: the pipes
// meeting it against its pit area, ω² = Σ g·A_full / (L·A_pit), dtMax = 0.5/ω.
const G = 9.81;
export const PIPE_N = 0.013, LMIN = 5, CW = 1.66, CO = 0.6, BLOCK_GRATE = 0.5, BLOCK_KERB = 0.2, KERB_H = 0.15, GRATE = 0.54;
export const TYPE = { JOINT: 0, GULLY: 1, MANHOLE: 2, JUNCTION: 3, OUTLET: 4, EDGE: 5 };
const CHANNEL = 1, BUILDING = 5;
export const DH = 0.05;

// Flow area and wetted perimeter at depth y in a circle of diameter d, or a box d high and w wide.
function areaPerim(y, d, w) {
  if (y <= 0) return [0, 0];
  if (w > 0) { const yy = y < d ? y : d; return [w * yy, y < d ? w + 2 * yy : 2 * (w + d)]; }
  if (y >= d) return [Math.PI * d * d / 4, Math.PI * d];
  const th = 2 * Math.acos(1 - 2 * y / d);
  return [d * d * (th - Math.sin(th)) / 8, d * th / 2];
}

// Build the network state from drains.json, on the grid already loaded into S (terrain.js).
// Gully inlet capacity with grates and kerb openings blocked by these shares (0–1). D.inlet holds, per node, the
// unblocked weir length of the grate and of the kerb, then the open area of each.
export function setBlockage(D, grate, kerb) {
  const a = D.inlet;
  for (let n = 0; n < D.nn; n++) {
    D.weir[n] = (1 - grate) * a[4 * n] + (1 - kerb) * a[4 * n + 1];
    D.orifice[n] = (1 - grate) * a[4 * n + 2] + (1 - kerb) * a[4 * n + 3];
  }
}

export function initDrains(json, S) {
  const { nodes: N, pipes: P } = json, nn = N.x.length, np = P.a.length, { NX, NY, kind, z } = S;
  const D = {
    nn, np, on: true, valves: true,
    a: Int32Array.from(P.a), b: Int32Array.from(P.b), d: Float32Array.from(P.d), w: Float32Array.from(P.w),
    len: Float32Array.from(P.len), ia: Float32Array.from(P.ia), ib: Float32Array.from(P.ib),
    type: Uint8Array.from(N.type), cell: Int32Array.from(N.cell), river: Int32Array.from(N.river), valve: Uint8Array.from(N.valve),
    ground: Float32Array.from(N.ground), floor: new Float32Array(nn), pit: new Float32Array(nn),
    inCell: new Int32Array(nn).fill(-1), weir: new Float32Array(nn), orifice: new Float32Array(nn), inlet: new Float32Array(4 * nn),
    Q: new Float64Array(np), V: new Float64Array(nn), H: new Float32Array(nn), dV: new Float64Array(nn),
    tOff: new Int32Array(nn + 1), table: null, dtMax: 1,
    toRiver: 0, fromSurface: 0, toSurface: 0, lost: 0,
    x: Float32Array.from(N.x), y: Float32Array.from(N.y),
    line: P.line,                                   // pipe polylines (local metres), for drawing
    km: P.len.reduce((s, v) => s + v, 0) / 1000,
  };
  // Floors, pits.
  const dmax = new Float32Array(nn);
  for (let n = 0; n < nn; n++) D.floor[n] = N.invert[n];
  for (let k = 0; k < np; k++) {
    const a = D.a[k], b = D.b[k];
    if (D.ia[k] < D.floor[a]) D.floor[a] = D.ia[k];
    if (D.ib[k] < D.floor[b]) D.floor[b] = D.ib[k];
    dmax[a] = Math.max(dmax[a], D.d[k]); dmax[b] = Math.max(dmax[b], D.d[k]);
  }
  for (let n = 0; n < nn; n++) D.pit[n] = Math.max(1, Math.PI / 4 * (dmax[n] + 0.6) ** 2);
  // Gully inlets: the open cell they drain (their own, or the nearest open land within 10 m).
  for (let n = 0; n < nn; n++) {
    if (D.type[n] !== TYPE.GULLY) continue;
    let c = D.cell[n];
    if (kind[c] === CHANNEL || kind[c] === BUILDING) {
      const i0 = c % NX, j0 = (c / NX) | 0; let best = -1, bd = 5;
      for (let j = j0 - 2; j <= j0 + 2; j++) for (let i = i0 - 2; i <= i0 + 2; i++) {
        if (i < 0 || j < 0 || i >= NX || j >= NY) continue; const e = j * NX + i;
        if (kind[e] === CHANNEL || kind[e] === BUILDING) continue; const dd = Math.hypot(i - i0, j - j0); if (dd < bd) { bd = dd; best = e; }
      }
      c = best;
    }
    if (c < 0) continue;
    const g = N.grate[n] || GRATE, lintel = N.lintel[n] || 0, sa = Math.sqrt(g * 1.5), sb = Math.sqrt(g / 1.5);
    D.inCell[n] = c;
    D.inlet[4 * n] = sa + 2 * sb; D.inlet[4 * n + 1] = lintel; D.inlet[4 * n + 2] = 0.5 * g; D.inlet[4 * n + 3] = KERB_H * lintel;
  }
  setBlockage(D, BLOCK_GRATE, BLOCK_KERB);
  // Volume tables: V at levels floor, floor + DH, ... up to 2 m above the ground or the highest pipe crown.
  const ends = Array.from({ length: nn }, () => []);
  for (let k = 0; k < np; k++) { ends[D.a[k]].push([k, D.ia[k]]); ends[D.b[k]].push([k, D.ib[k]]); }
  const volAt = (n, H) => {
    let v = D.pit[n] * Math.max(0, H - D.floor[n]);
    for (const [k, inv] of ends[n]) v += 0.5 * D.len[k] * areaPerim(H - inv, D.d[k], D.w[k])[0];
    return v;
  };
  const rows = [];
  let off = 0;
  for (let n = 0; n < nn; n++) {
    let top = D.ground[n] + 2;
    for (const [k, inv] of ends[n]) top = Math.max(top, inv + D.d[k] + 2);
    const m = Math.max(2, Math.ceil((top - D.floor[n]) / DH) + 1), row = new Float64Array(m);
    for (let i = 0; i < m; i++) row[i] = volAt(n, D.floor[n] + i * DH);
    rows.push(row); D.tOff[n] = off; off += m;
  }
  D.tOff[nn] = off; D.table = new Float64Array(off);
  rows.forEach((r, n) => D.table.set(r, D.tOff[n]));
  // Stiffness: the sub-step limit.
  const w2 = new Float64Array(nn);
  for (let k = 0; k < np; k++) {
    const af = areaPerim(1e9, D.d[k], D.w[k])[0], L = Math.max(LMIN, D.len[k]);
    w2[D.a[k]] += G * af / (L * D.pit[D.a[k]]); w2[D.b[k]] += G * af / (L * D.pit[D.b[k]]);
  }
  let wmax = 0; for (let n = 0; n < nn; n++) if (D.type[n] !== TYPE.OUTLET && w2[n] > wmax) wmax = w2[n];
  D.dtMax = Math.min(1, 0.5 / Math.sqrt(wmax || 1));
  resetDrains(D);
  return D;
}

// Empty every pipe.
export function resetDrains(D) {
  D.Q.fill(0); D.V.fill(0);
  for (let n = 0; n < D.nn; n++) D.H[n] = D.floor[n];
  D.toRiver = D.fromSurface = D.toSurface = D.lost = 0;
}

// Start the pipes as they would stand with the river already up (a gauge replay starts at 2 m or more, with the
// banks filled to the river by fillBanks): every node a pipe path joins to an outlet that lets water in (not
// valved, or valves open) fills to that outlet's river level, capped at its own ground; nodes reached from
// several outlets take the nearest one's (by pipe steps). Starting them empty sent a surge from the outlets
// up through the street drains in the first minutes, 0.7 m above the river (1.6 m with a higher sea).
export function fillPipes(D, S) {
  const { z, h } = S, level = new Float32Array(D.nn).fill(NaN), adj = Array.from({ length: D.nn }, () => []);
  for (let k = 0; k < D.np; k++) { adj[D.a[k]].push(D.b[k]); adj[D.b[k]].push(D.a[k]); }
  let q = [];
  for (let n = 0; n < D.nn; n++) if (D.type[n] === TYPE.OUTLET && !(D.valves && D.valve[n])) { level[n] = z[D.river[n]] + h[D.river[n]]; q.push(n); }
  while (q.length) {
    const next = [];
    for (const n of q) for (const m of adj[n]) if (Number.isNaN(level[m])) { level[m] = level[n]; next.push(m); }
    q = next;
  }
  for (let n = 0; n < D.nn; n++) {
    if (D.type[n] === TYPE.OUTLET || Number.isNaN(level[n])) continue;
    D.H[n] = Math.max(D.floor[n], Math.min(level[n], D.ground[n]));
    D.V[n] = volumeOf(D, n, D.H[n]);
  }
}

// Level for node n's stored volume (beyond the table, the pit alone).
function levelOf(D, n, v) {
  const t = D.table, lo0 = D.tOff[n], hi0 = D.tOff[n + 1] - 1, fl = D.floor[n];
  if (v <= 0) return fl;
  if (v >= t[hi0]) return fl + (hi0 - lo0) * DH + (v - t[hi0]) / D.pit[n];
  let lo = lo0, hi = hi0;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= v) lo = m; else hi = m; }
  return fl + (lo - lo0 + (v - t[lo]) / (t[hi] - t[lo] || 1)) * DH;
}
function volumeOf(D, n, H) {
  const t = D.table, lo0 = D.tOff[n], hi0 = D.tOff[n + 1] - 1, x = (H - D.floor[n]) / DH;
  if (x <= 0) return 0;
  if (x >= hi0 - lo0) return t[hi0] + (H - D.floor[n] - (hi0 - lo0) * DH) * D.pit[n];
  const i = Math.floor(x), f = x - i;
  return t[lo0 + i] * (1 - f) + t[lo0 + i + 1] * f;
}

// Fill the network to given node levels (a recorded moment), with every pipe at rest; totals carry over.
export function setDrainLevels(D, { H, toRiver = 0, toSurface = 0, fromSurface = 0 }) {
  D.Q.fill(0);
  for (let n = 0; n < D.nn; n++) { D.H[n] = Math.max(D.floor[n], H[n]); D.V[n] = volumeOf(D, n, D.H[n]); }
  D.toRiver = toRiver; D.toSurface = toSurface; D.fromSurface = fromSurface; D.lost = 0;
}

// Water held in the pipes and pits now (m³).
export function drainVolume(D) { let v = 0; for (let n = 0; n < D.nn; n++) if (D.type[n] !== TYPE.OUTLET) v += D.V[n]; return v; }

// Advance the network by dt seconds, trading water with S.h (surface depths) and the river.
export function stepDrains(D, S, dt) {
  if (!D.on) return;
  const ns = Math.ceil(dt / D.dtMax - 1e-9), dts = dt / ns, { z, h, DX } = S, cellA = DX * DX;
  const { a, b, d, w, len, ia, ib, Q, V, H, dV, type, valve } = D, kf = G * dts * PIPE_N * PIPE_N;
  for (let s = 0; s < ns; s++) {
    // Outlets: held at the river beside them.
    for (let n = 0; n < D.nn; n++) if (type[n] === TYPE.OUTLET) {
      const c = D.river[n], lev = z[c] + h[c];
      H[n] = lev > D.floor[n] ? lev : D.floor[n]; V[n] = volumeOf(D, n, H[n]);
    }
    // Pipe flows.
    dV.fill(0);
    for (let k = 0; k < D.np; k++) {
      const A = a[k], B = b[k], Ha = H[A], Hb = H[B];
      const y = (Ha > Hb ? Ha : Hb) - (ia[k] > ib[k] ? ia[k] : ib[k]);
      if (y <= 1e-3) { Q[k] = 0; continue; }
      const [ar, pe] = areaPerim(y, d[k], w[k]), R = ar / pe, L = len[k] > LMIN ? len[k] : LMIN, q = Q[k];
      let qn = (q - G * ar * dts * (Hb - Ha) / L) / (1 + kf * Math.abs(q) / (Math.pow(R, 4 / 3) * ar));
      if (D.valves && ((valve[B] && qn < 0) || (valve[A] && qn > 0))) qn = 0;   // valved outlet: out only
      Q[k] = qn; dV[A] -= qn * dts; dV[B] += qn * dts;
    }
    // Node volumes; outlets pass their share to the river.
    for (let n = 0; n < D.nn; n++) {
      if (type[n] === TYPE.OUTLET) { D.toRiver += dV[n]; continue; }
      let v = V[n] + dV[n];
      if (v < 0) { D.lost -= v; v = 0; }
      V[n] = v; H[n] = levelOf(D, n, v);
    }
    // Gullies and the street.
    for (let n = 0; n < D.nn; n++) {
      const c = D.inCell[n]; if (c < 0) continue;
      const zc = z[c], hc = h[c], eta = zc + hc, Hn = H[n];
      let vol = 0;
      if (Hn > eta + 1e-4 && Hn > zc) {                         // surcharge: out onto the street
        const head = Hn - eta, eq = head / (1 / D.pit[n] + 1 / cellA);
        vol = -Math.min(CO * D.orifice[n] * Math.sqrt(2 * G * head) * dts, 0.5 * eq, V[n]);
      } else if (hc > 1e-3) {                                   // street water into the inlet
        const dd = eta - (Hn > zc ? Hn : zc);
        if (dd > 1e-4) {
          let q = Math.min(CW * D.weir[n] * Math.pow(dd, 1.5), CO * D.orifice[n] * Math.sqrt(2 * G * dd)) * dts;
          if (Hn > zc) q = Math.min(q, 0.5 * (eta - Hn) / (1 / D.pit[n] + 1 / cellA));
          vol = Math.min(q, 0.25 * hc * cellA);
        }
      }
      if (vol) {
        h[c] -= vol / cellA; V[n] += vol; H[n] = levelOf(D, n, V[n]);
        if (vol > 0) D.fromSurface += vol; else D.toSurface -= vol;
      }
    }
  }
}
