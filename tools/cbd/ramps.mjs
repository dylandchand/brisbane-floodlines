// Car park ramps in open ground, for the drawing only (roadbed.mjs lays them last and puts them into roadsides.json; world/ledges.js,
// world/edges.js and world/carparks.js draw them).
//
// OpenStreetMap has where a car park is driven into (amenity=parking_entrance), which way the cars go, the drive to it and the signed height. The
// 2019 survey has the ramps themselves: straight cuts about 4.3 m wide that fall 1 in 5.5, metre for metre. Over the model's 5 m cells such a
// cut is a hollow in the paving, as if the ground had sunk. So each is laid here as it is built:
//   the street  as the survey has it, right up to the cut
//   the floor   from the street down to the front, straight, as the survey has it, and never so shallow that the opening has no roof
//   the walls   at the cut's two sides and its end; the ground beside them carried up to them as strips, as behind any wall here
// Where a raised square or a bank ends at a street and the cars drive in under it there is only the front, with what walls the step needs.
// Measured by hand against the survey: a line down the middle of the cut, where its floor leaves the street and where it ends, and its two edges.
//
//   a, b    two points down the middle (world metres); s counts along them from a, v to the right of it
//   s, v    where it leaves the street and where its front stands; its left and right edge
//   bank    no cut: the road runs in under a raised square or a bank, and is the street itself up to the front
//   L, R    there, the step's own line on that side [s, v], from its outer end to the front (roadbed.mjs had found most of it)
//   wall    "L" or "R": a building stands there, so no strip and no railing; "F": its front is a building's wall
//   h       the signed height, m (none: not in the map); way: "in", "out" or "both"; own: not for the public
export const RAMPS = [
  { a: [-136, -4.5], b: [-152.5, -23.5], s: [2, 26], v: [-1.35, 2.75], h: 1.9, way: "in" },
  { a: [58, -460], b: [46.5, -474.5], s: [-3, 20.3], v: [-1.2, 2.8], h: 2.2, way: "out" },
  { a: [24, -499], b: [35.5, -487.5], s: [0, 18.8], v: [-2.5, 1.7], h: 2.2, way: "in" },
  { a: [367, -985.5], b: [379.5, -996], s: [0, 18.6], v: [-2.75, 2.75], h: 1.9, way: "out" },
  { a: [74, -583], b: [84.5, -592], s: [-2, 15.7], v: [-1.4, 3.2], h: 1.9, way: "in" },
  { a: [112, -613.5], b: [101, -604.5], s: [-2, 15.1], v: [-1.9, 3], h: 1.9, way: "out" },
  { a: [126, -605.5], b: [136.5, -614], s: [-1, 15], v: [-1.05, 3], h: 1.9, way: "out" },
  { a: [47.5, -151.5], b: [32, -169.5], s: [-8, 25.1], v: [-2.5, 1.65], h: 2, way: "out" },
  { a: [-195, 41], b: [-208.5, 26.5], s: [1, 22.2], v: [-1.4, 2.75], way: "out" },
  { a: [-78, -147], b: [-90, -137], s: [-1, 17.6], v: [-3.1, 1.3], h: 2, way: "out", wall: "R" },
  { a: [-594, 420.5], b: [-583, 414], s: [-3, 13.7], v: [-3, 3.05], way: "both", own: true, wall: "LF" },
  { a: [-127, -391], b: [-137.5, -404], s: [8, 19], v: [-1.75, 4.4], L: [[14.5, -2], [19, -1.75]], R: [[13.82, 6.92], [14.1, 4.4], [19, 4.4]], h: 1.9, way: "both", bank: true },      // in under King George Square
  { a: [-627, 146], b: [-624, 154], s: [2, 11], v: [-2.4, 3.6], L: [[11.41, -10.78], [9.3, -10.25], [9.4, -8.25], [10, -5.65], [10.6, -3.4], [11, -2.4]], R: [[-5.35, -1.69], [-3.7, -0.25], [-2.9, 0.35], [-1.7, 1.35], [-0.5, 2.15], [0.5, 2.75], [1.8, 3.55], [3.2, 4.15], [4.6, 4.55], [6.9, 4.95], [8.6, 4.75], [9.9, 4.35], [11, 3.6]], h: 2, way: "both", bank: true },      // in under the theatres at South Bank
];
const BACK = 0.2, LID = 0.42, CUT = 0.22, LEAD = 3, STEP = 1.25, COLS = 8;              // how far behind a front's line the ground over it starts (its edge reaches 18 cm out again: ledges.js); the slab over an opening; how far the ground goes under the floor; the level length before it; a strip's points
const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, med = v => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; };

// In a ramp's own frame (local metres in, s along and v across out), and back.
export const frames = (W, H) => RAMPS.map(r => {
  const ax = r.a[0] + W / 2, ay = r.a[1] + H / 2, l = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]), d = [(r.b[0] - r.a[0]) / l, (r.b[1] - r.a[1]) / l];
  return { ...r, d, at: (s, v) => [ax + d[0] * s - d[1] * v, ay + d[1] * s + d[0] * v], of: (x, y) => [(x - ax) * d[0] + (y - ay) * d[1], (y - ay) * d[0] - (x - ax) * d[1]] };
});
// How far a place lies outside a ramp, m (negative inside), its level lead taken with it.
export const off = (r, x, y, lead = LEAD) => { const [s, v] = r.of(x, y), a = Math.max(r.s[0] - lead - s, s - r.s[1]), b = Math.max(r.v[0] - v, v - r.v[1]); return a > 0 && b > 0 ? Math.hypot(a, b) : Math.max(a, b); };

// `out`: the ground's offsets, a point every 2.5 m (roadbed.mjs); `cell(x, y)`: the model's ground; `survey` at 1 m; `kerb`: m behind the kerb;
// `built(x, y)`: a building there. → the ramps as the site needs them; `out` is moved.
export function layRamps({ out, MX, MY, node, cell, survey, kerb, built, kept, W, H, log }) {
  const list = [];
  const tri = (x, y) => { const a = Math.max(0, Math.min(MX - 1.0001, (x - node(0)) / 2.5)), b = Math.max(0, Math.min(MY - 1.0001, (y - node(0)) / 2.5)), i = Math.floor(a), j = Math.floor(b), s = a - i, t = b - j, o = j * MX + i; return s + t <= 1 ? [[o, 1 - s - t], [o + 1, s], [o + MX, t]] : [[o + MX + 1, s + t - 1], [o + MX, 1 - s], [o + 1, 1 - t]]; };
  const high = (o, e) => e[o] + cell(node(o % MX), node((o / MX) | 0)), surf = (x, y, e) => tri(x, y).reduce((h, [o, w]) => h + high(o, e) * w, 0);
  // On a footpath the drawn kerb adds its own 15 cm, which the survey already has.
  const kerbed = (x, y) => { const d = kerb(x, y); return d <= 0 ? 0 : 0.14 * ss(0, 0.6, d) * (1 - ss(6, 11, d)); };
  for (const r of frames(W, H)) {
    if (r.bank) { list.push(bankFront(r)); continue; }
    const [s0, s1] = r.s, [v0, v1] = r.v, R = 9, mid = (v0 + v1) / 2, has = k => r.wall?.includes(k);
    // The street at its edges, from the survey 1.8 to 3 m out (nearer, the survey's own metre is part wall), smoothed along it.
    const rimAt = (s, k) => med([1.8, 2.2, 2.6, 3].flatMap(e => [-0.6, 0, 0.6].map(g => survey(...r.at(s + g, k < 0 ? v0 - e : v1 + e))))), cut = s => med([-1, -0.5, 0, 0.5, 1].map(v => survey(...r.at(s, mid + v))));
    const rows = []; for (let s = s0 - 6; s <= s1 + 3; s += 0.5) rows.push([s, has("L") ? null : rimAt(s, -1), has("R") ? null : rimAt(s, 1)]);
    for (const q of rows) { q[1] ??= q[2]; q[2] ??= q[1]; }
    const rim = (s, k) => { const u = Math.max(0, Math.min(rows.length - 1.001, (s - s0 + 6) / 0.5)), i = Math.round(u), w = rows.slice(Math.max(0, i - 3), i + 4).map(q => q[k < 0 ? 1 : 2]); return w.reduce((a, b) => a + b, 0) / w.length; };
    const end = v => med([1.8, 2.2, 2.6, 3].map(e => survey(...r.at(s1 + e, v))));
    // The street without the cut.
    const street = (x, y) => {
      const [s, v] = r.of(x, y), past = s - s1, side = Math.max(v0 - v, v - v1); let h;
      if (past > 1.8 || side > 1.8 || s < s0 - 1) h = [-1, 0, 1].reduce((a, i) => a + survey(x + i, y) + survey(x, y + i), 0) / 6;
      else { const t = Math.max(0, Math.min(1, (v - v0 + 1.8) / (v1 - v0 + 3.6))), across = rim(Math.min(s, s1), -1) * (1 - t) + rim(Math.min(s, s1), 1) * t; h = past > -1 ? across + (end(Math.max(v0 - 1, Math.min(v1 + 1, v))) - across) * ss(-1, 1.5, past) : across; if (has("F") && past > -1) h = across; }
      return h - kerbed(x, y);
    };
    const [cx, cy] = r.at((s0 + s1) / 2, mid), reach = (s1 - s0) / 2 + R + 6, near = []; for (let b = Math.ceil((cy - reach - node(0)) / 2.5); b <= (cy + reach - node(0)) / 2.5; b++) for (let a = Math.ceil((cx - reach - node(0)) / 2.5); a <= (cx + reach - node(0)) / 2.5; a++) if (a >= 0 && b >= 0 && a < MX && b < MY) near.push(b * MX + a);
    let moved = 0; for (const o of near) { const x = node(o % MX), y = node((o / MX) | 0), e = off(r, x, y, 0), k = 1 - ss(5, R, e); if (k <= 0 || (built(x, y) && e > 1)) continue; const to = street(x, y) - cell(x, y), d = (to - out[o]) * k; moved = Math.max(moved, Math.abs(d)); out[o] += d; }
    const flat = out.slice(), walk = (x, y) => surf(x, y, flat) + 0.15 / 0.14 * kerbed(x, y);
    // The floor: a straight line through the survey's own middle, held to what it meets at the top and to a roof's thickness at the front.
    const clear = (r.h || 2.1) + 0.1, top = Math.min(...[v0 + 0.3, mid, v1 - 0.3].map(v => walk(...r.at(s0, v)))), P = []; for (let s = s0 + (s1 - s0) * 0.3; s < s1 - 2; s += 0.5) P.push([s, cut(s)]);
    const ms = P.reduce((a, p) => a + p[0], 0) / P.length, mh = P.reduce((a, p) => a + p[1], 0) / P.length, g = P.reduce((a, p) => a + (p[0] - ms) * (p[1] - mh), 0) / P.reduce((a, p) => a + (p[0] - ms) ** 2, 0), over = Math.min(rim(s1 - 1, -1), rim(s1 - 1, 1), has("F") ? 99 : end(mid));
    const foot = Math.min(mh + g * (s1 - ms), Math.max(rim(s1 - 1, -1), rim(s1 - 1, 1)) - clear - LID), fall = (s1 - s0) > 9 ? 2.5 : 1, drop = top - foot, run = s1 - s0 - fall / 2;
    // (Where the street leans, the floor takes its lean up over the first five metres.)
    const lean = (s, v) => (walk(...r.at(s0, v)) - top) * (1 - ss(s0, s0 + 5, s)), floor = s => s <= s0 ? null : top - drop * (s < s0 + fall ? (s - s0) ** 2 / (2 * fall) : s - s0 - fall / 2) / run;
    const level = (s, v) => s <= s0 ? walk(...r.at(s, v)) : floor(s) + lean(s, v);
    // The ground goes under it: every point of every square that reaches into it.
    const steps = (a, b) => Array.from({ length: Math.ceil((b - a) / 0.25) + 1 }, (_, k, n = Math.ceil((b - a) / 0.25)) => a + (b - a) * k / n);
    for (const s of steps(s0, s1 + 0.1)) for (const v of steps(v0 - 0.1, v1 + 0.1)) for (const [o] of tri(...r.at(s, v))) { const [u, q] = r.of(node(o % MX), node((o / MX) | 0)), want = u <= s0 ? flat[o] + cell(node(o % MX), node((o / MX) | 0)) - 0.02 : level(Math.min(u, s1), Math.max(v0, Math.min(v1, q))) - CUT, h = want - cell(node(o % MX), node((o / MX) | 0)); if (h < out[o]) out[o] = h; }
    // The strips beside it, as far out as the ground was taken down.
    const strip = (pts, n, s) => {
      let w = 0; for (const [x, y] of pts) for (let u = 0; u <= 9; u += 0.25) { const X = x + n[0] * u, Y = y + n[1] * u; if (Math.abs(surf(X, Y, out) - surf(X, Y, flat)) > 0.01) w = Math.max(w, u + 0.3); }
      return w ? { s, p: pts.flatMap(([x, y]) => { const h = u => surf(x + n[0] * u, y + n[1] * u, flat) + 0.012; return [x, y, h(0), h(0), w, h(w / 3), h(w * 2 / 3), h(w)].map(q => +q.toFixed(2)); }) } : null;
    };
    const line = (p, q) => { const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / STEP)); return Array.from({ length: n + 1 }, (_, k) => r.at(p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n)); }, d = r.d, t = [-d[1], d[0]], back = s0 - 3.5;
    const strips = [strip(line([back, v0], [s1, v0]), [-t[0], -t[1]], 1), strip(line([back, v1], [s1, v1]), t, -1), strip(line([s1 + BACK, v0 - 8], [s1 + BACK, v1 + 8]), d, 1)].filter(Boolean);
    // The walls: the two sides from where the street stands a hand above the floor, and the front. foot and top a point; `rail`: a railing on top.
    const side = (v, from, k, solid) => { const p = []; for (let s = from; ; s = Math.min(s1, s + 2)) { const [x, y] = r.at(s, v), T = Math.max(walk(...r.at(s, v + k * 0.3)), walk(...r.at(s, v + k * 1.2))); if (T - level(s, v) > 0.12 || p.length) p.push([x, y, level(s, v), Math.max(T, level(s, v) + 0.1)]); if (s >= s1) break; } return p.length > 1 ? { s: k < 0 ? 1 : -1, rail: solid ? 0 : 1, p: p.flat().map(q => +q.toFixed(2)) } : null; };
    const walls = [side(v0, s0, -1, has("L")), side(v1, s0, 1, has("R"))].filter(Boolean);
    const brow = Math.max(foot + clear + LID, ...[v0, mid, v1].map(v => walk(...r.at(s1 + (has("F") ? -0.5 : 0.6), v)))), [fx, fy] = r.at(s1, mid);
    const F = []; for (let s = s0 - LEAD; s < s1 + 0.01; s = s < s0 ? Math.min(s0, s + 0.75) : s < s0 + fall ? Math.min(s0 + fall, s + 0.5) : Math.min(s1, s + 2)) { F.push(s, level(s, v0), level(s, mid), level(s, v1)); if (s >= s1) break; }
    list.push({ x: +fx.toFixed(2), y: +fy.toFixed(2), d: d.map(q => +q.toFixed(4)), e: +((v1 - v0) / 2).toFixed(2), len: +(s1 - s0).toFixed(2), foot: +foot.toFixed(2), clear: +clear.toFixed(2), brow: +brow.toFixed(2), h: r.h || 0, way: r.way, own: r.own ? 1 : 0, house: has("F") ? 1 : 0, floor: F.map((q, k) => +(k % 4 ? q : q - s1).toFixed(2)), strips, walls });
    log(`ramp at ${(fx - W / 2).toFixed(0)}, ${(fy - H / 2).toFixed(0)}: ${(s1 - s0).toFixed(0)} m long, ${(v1 - v0).toFixed(1)} wide, falls ${drop.toFixed(2)} m (1 in ${(run / drop).toFixed(1)}; the survey's floor ${(mh + g * (s1 - ms)).toFixed(2)}, laid ${foot.toFixed(2)}), street over the front ${over.toFixed(2)}, brow ${brow.toFixed(2)}, ground moved ${moved.toFixed(2)} m`);
  }
  return list;

  // A front in the side of a raised square or a bank: one line of wall, from the outer end of the left step across the front to the outer end of the
  // right one, the high ground on its left all the way. The ground either side of it is the survey's from 1.6 m out, carried up to the wall.
  function bankFront(r) {
    const [, s1] = r.s, [v0, v1] = r.v, mid = (v0 + v1) / 2, clear = r.h + 0.1, line = [...r.L, ...r.R.slice().reverse()], nl = r.L.length, P = [];
    line.forEach((p, k) => { const q = line[k + 1]; if (!q) { P.push([...r.at(...p), k]); return; } const n = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.9)); for (let i = 0; i < n; i++) P.push([...r.at(p[0] + (q[0] - p[0]) * i / n, p[1] + (q[1] - p[1]) * i / n), k + i / n]); });
    const seg = k => { const a = P[Math.max(0, Math.min(P.length - 2, k))], b = P[Math.max(1, Math.min(P.length - 1, k + 1))], l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; };
    const N = P.map((_, k) => { const a = seg(k - 1), b = seg(k), x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y) || 1; return [x / l, y / l, Math.min(2, 2 / l)]; });      // out to the high side; the last: how much longer at a corner
    const mean = (x, y) => med([[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]].map(([a, b]) => survey(x + a, y + b)));
    const beside = (k, u) => { const q = (u < 0 ? -1 : 1) * Math.max(1.6, Math.abs(u)); return mean(P[k][0] + N[k][0] * q, P[k][1] + N[k][1] * q); };
    const nearest = (x, y) => { let b = 0, d = 1e9; P.forEach((p, k) => { const e = Math.hypot(x - p[0], y - p[1]); if (e < d) { d = e; b = k; } }); return [b, d, (x - P[b][0]) * N[b][0] + (y - P[b][1]) * N[b][1] > 0 ? 1 : -1]; };
    const [cx, cy] = r.at(s1 - 4, mid), pts = []; let moved = 0;
    for (let b = Math.ceil((cy - 26 - node(0)) / 2.5); b <= (cy + 26 - node(0)) / 2.5; b++) for (let a = Math.ceil((cx - 26 - node(0)) / 2.5); a <= (cx + 26 - node(0)) / 2.5; a++) pts.push(b * MX + a);
    for (const o of pts) { const x = node(o % MX), y = node((o / MX) | 0), [k, d, up] = nearest(x, y), w = 1 - ss(3.5, 6.5, d); if (w <= 0 || (built(x, y) && d > 1) || kept(x, y) < 2.6) continue; const h = (beside(k, up * d) - kerbed(x, y) - cell(x, y) - out[o]) * w; moved = Math.max(moved, Math.abs(h)); out[o] += h; }
    // Where a square reaches over the line to the low side, its high points go down to the foot; the strip behind the wall carries the high ground.
    const was = out.slice(), low = P.map((_, k) => beside(k, -1.6)), high_ = P.map((_, k) => beside(k, 1.6));
    P.forEach((p, k) => { const q = P[Math.min(P.length - 1, k + 1)]; for (const u of [0, 0.15, 0.35]) for (const t of [0, 0.25, 0.5, 0.75]) for (const [o] of tri(p[0] + (q[0] - p[0]) * t - N[k][0] * u, p[1] + (q[1] - p[1]) * t - N[k][1] * u)) { const x = node(o % MX), y = node((o / MX) | 0), h = low[k] - 0.06 - cell(x, y); if (nearest(x, y)[2] > 0 && h < out[o]) out[o] = h; } });
    const reach = P.map((p, k) => { let w = 1; for (let u = 0; u <= 7; u += 0.25) { const x = p[0] + N[k][0] * u, y = p[1] + N[k][1] * u; if (Math.abs(surf(x, y, out) - surf(x, y, was)) > 0.02) w = u + 0.4; } return w; });
    const strips = [{ s: 1, p: P.flatMap((p, k) => { const w = Math.max(...reach.slice(Math.max(0, k - 2), k + 3)) * N[k][2], h = u => { const x = p[0] + N[k][0] * u, y = p[1] + N[k][1] * u; return (u > w - 0.01 ? surf(x, y, out) : Math.max(surf(x, y, out), beside(k, u) - kerbed(x, y))) + 0.012; }; const o = p[2] > nl - 1.01 && p[2] < nl + 0.01 ? BACK : 0; return [p[0] + N[k][0] * o, p[1] + N[k][1] * o, h(0), h(0), w, h(w / 3), h(w * 2 / 3), h(w)].map(q => +q.toFixed(2)); }) }];
    // (A wall's top runs evenly: over the dips in the ground behind it, never under it.)
    const part = (a, b) => { const p = [], on = P.map((q, k) => k).filter(k => P[k][2] >= a - 0.01 && P[k][2] <= b + 0.01), most = on.map((_, i) => Math.max(...on.slice(Math.max(0, i - 2), i + 3).map(k => high_[k]))), top = on.map((k, i) => { const w = most.slice(Math.max(0, i - 2), i + 3); return Math.max(high_[k], low[k] + 0.1, w.reduce((x, y) => x + y, 0) / w.length); });
      on.forEach((k, i) => p.push(P[k][0], P[k][1], low[k], top[i])); return { s: 1, rail: 1, p: p.map(q => +q.toFixed(2)) }; };
    const foot = mean(...r.at(s1 - 1.6, mid)), brow = Math.max(foot + clear + LID, ...[v0 + 0.5, mid, v1 - 0.5].map(v => mean(...r.at(s1 + 1.6, v)))), [fx, fy] = r.at(s1, mid);
    log(`front at ${(fx - W / 2).toFixed(0)}, ${(fy - H / 2).toFixed(0)}, in a bank: foot ${foot.toFixed(2)}, the ground over it ${brow.toFixed(2)}, ${P.length} points of wall, ground moved ${moved.toFixed(2)} m`);
    return { x: +fx.toFixed(2), y: +fy.toFixed(2), d: r.d.map(q => +q.toFixed(4)), e: +((v1 - v0) / 2).toFixed(2), len: +(s1 - r.s[0]).toFixed(2), foot: +foot.toFixed(2), clear: +clear.toFixed(2), brow: +brow.toFixed(2), h: r.h, way: r.way, own: 0, house: 0, floor: [], strips, walls: [part(0, nl - 1), part(nl, line.length - 1)] };
  }
}
