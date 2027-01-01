// Bridges that go on past the end the map gives them (decks.json `on`, found in the 2019 point cloud by tools/cbd/approaches.mjs): each such stretch
// of road becomes a bridge of its own, after the mapped ones, with the heights measured there, and the road is cut short by it. Done once, before
// anything reads the roads: cars, people, the drawing and the walker then find a deck where there is one. Pure: no DOM or three.js.

// The part of a line [x, y, ...] between two arc lengths.
export function cutLine(p, a, b) {
  const out = []; let s = 0; const put = (x, y) => { const n = out.length; if (!n || Math.hypot(out[n - 2] - x, out[n - 1] - y) > 0.05) out.push(+x.toFixed(1), +y.toFixed(1)); };
  for (let k = 0; k + 3 < p.length; k += 2) {
    const l = Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]), at = t => put(p[k] + (p[k + 2] - p[k]) * t / (l || 1), p[k + 1] + (p[k + 3] - p[k + 1]) * t / (l || 1));
    if (s + l > a && s < b) { at(Math.max(0, a - s)); at(Math.min(l, b - s)); }
    s += l;
  }
  return out;
}
// What is left of a road when only the stretch from s0 to s1 stays (null: nothing, and it keeps its number, as a stub off the tile): its line, and what counts along it.
function shorten(features, footpath, r, left) {
  const rd = features.roads[r], [s0, s1] = left || [0, 0]; rd.p = left ? cutLine(rd.p, s0, s1) : [-9000, -9000, -9001, -9000];
  const keep = (v, st) => { if (!v) return v; const o = []; for (let k = 0; k < v.length; k += st) if (left && v[k] >= s0 - 0.01 && v[k] <= s1 + 0.01) o.push(v[k] - s0, ...v.slice(k + 1, k + st)); return o; };
  if (rd.j) rd.j = keep(rd.j, 2); if (rd.sl) rd.sl = keep(rd.sl, 2);
  if (footpath?.slines) footpath.slines = footpath.slines.flatMap(q => q[0] !== r ? [q] : left && q[1] >= s0 && q[1] <= s1 ? [[r, q[1] - s0, ...q.slice(2)]] : []);
  if (footpath?.turns && !left) footpath.turns = footpath.turns.filter(q => q[0] !== r);
}
// Roads and tracks that go into a tunnel end at its front (roadsides.json `mouths`, tools/cbd/mouths.mjs): the map's own end is up to a few metres
// inside the hill, and the paint and the rails climbed the front to it. `rails`: rails.json, in tenths of a metre.
export function endAtFronts(features, mouths, footpath, rails, kerbmarks, ramps) {
  // (and at a car park's front: `ramps`, tools/cbd/ramps.mjs)
  mouths = [...(mouths || []), ...(ramps || []).map(r => { const l = r.floor.length ? r.len : 0; return { x: r.x - r.d[0] * l, y: r.y - r.d[1] * l, d: r.d, o: [[-r.e, r.e]], far: l + 16 }; })];      // (where there is a ramp, at its top)
  if (!mouths.length || features.fronted) return; features.fronted = true;
  const lengthIn = (p, m, off) => {                                               // how much of a line's end lies in behind the front, from its last point back; 0: none of it
    const u = k => (p[k] - m.x) * m.d[0] + (p[k + 1] - m.y) * m.d[1] + off, v = k => Math.abs((p[k + 1] - m.y) * m.d[0] - (p[k] - m.x) * m.d[1]); let s = 0;
    for (let k = p.length - 2; k >= 0; k -= 2) { if (u(k) <= 0) { if (k === p.length - 2) return 0; const l = Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]); return s + l * u(k + 2) / (u(k + 2) - u(k)); } if (u(k) > (m.far || 16) || v(k) > m.o.at(-1)[1] + 1) return 0; if (k < p.length - 2) s += Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]); }
    return s + 1e6;                                                          // (all of it)
  };
  const turned = p => { const o = []; for (let k = p.length - 2; k >= 0; k -= 2) o.push(p[k], p[k + 1]); return o; };
  const left = (p, off) => { let a = 0, b = 0; for (const m of mouths) { b = Math.max(b, lengthIn(p, m, off)); a = Math.max(a, lengthIn(turned(p), m, off)); } if (!a && !b) return undefined; let len = 0; for (let k = 0; k + 3 < p.length; k += 2) len += Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]); return len - a - b > 1 ? [a, len - b] : null; };
  features.roads.forEach((rd, r) => { const l = left(rd.p, 1.6); if (l !== undefined) shorten(features, footpath, r, l); });
  // (Council's yellow lines run on past it: a line's parts outside stay.)
  const within = (x, y) => mouths.some(m => { const u = (x - m.x) * m.d[0] + (y - m.y) * m.d[1], v = (y - m.y) * m.d[0] - (x - m.x) * m.d[1]; return u > -0.8 && u < (m.far || 16) && Math.abs(v) < m.o.at(-1)[1] + (m.far ? 0.4 : 1.5); });
  if (kerbmarks?.y) kerbmarks.y = kerbmarks.y.flatMap(p => {
    const q = []; for (let k = 0; k + 3 < p.length; k += 2) { const n = Math.max(1, Math.ceil(Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]))); for (let i = 0; i < n; i++) q.push([p[k] + (p[k + 2] - p[k]) * i / n, p[k + 1] + (p[k + 3] - p[k + 1]) * i / n]); } q.push(p.slice(-2));
    if (!q.some(v => within(...v))) return [p]; const o = []; let part = []; for (const v of [...q, null]) if (v && !within(...v)) part.push(+v[0].toFixed(1), +v[1].toFixed(1)); else { if (part.length > 3) o.push(part); part = []; } return o;
  });
  if (rails?.lines) rails.lines = rails.lines.flatMap(([g, ...q]) => { const p = q.map(v => v / 10), l = left(p, 0.9); return l === undefined ? [[g, ...q]] : l ? [[g, ...cutLine(p, ...l).map(v => Math.round(v * 10))]] : []; });
}
// `slines`, `turns`: footpath.json's stop lines [road, s, …] and turn lanes [road, …], which count along the roads.
// `rails`: rails.json; the tracks that go on from a railway bridge on the same deck (decks.json `rails`) leave the ground and become part of it.
export function carryOn(features, decks, footpath, rails) {
  if (!decks?.on || decks.carried) return; decks.carried = true;
  for (const { r, a, b, y, n, z } of decks.on) {
    const { j, sl, p, ...as } = features.roads[r]; let len = 0; for (let k = 0; k + 3 < p.length; k += 2) len += Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]);
    features.bridges.push({ ...as, kind: "road", layer: y, name: features.bridges[n]?.name || "", pts: cutLine(p, a, b), on: n }); decks.ways.push(z);
    // What is left of the road: the longer end piece, or nothing (it keeps its number, as a stub off the tile).
    const [s0, s1] = a > len - b ? [0, a] : [b, len], left = s1 - s0 > 1 ? [s0, s1] : null;
    shorten(features, footpath, r, left);
  }
  for (const { p, y, n, z } of decks.rails || []) {
    features.bridges.push({ ...features.bridges[n], layer: y, pts: p, on: n }); decks.ways.push(z);
    const far = l => Math.min(Math.hypot(l[1] / 10 - p.at(-2), l[2] / 10 - p.at(-1)), Math.hypot(l.at(-2) / 10 - p.at(-2), l.at(-1) / 10 - p.at(-1))), near = l => Math.min(Math.hypot(l[1] / 10 - p[0], l[2] / 10 - p[1]), Math.hypot(l.at(-2) / 10 - p[0], l.at(-1) / 10 - p[1]));
    if (rails?.lines) rails.lines = rails.lines.filter(l => far(l) > 0.2 || near(l) > 1.5);
  }
}
