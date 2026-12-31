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
// `slines`, `turns`: footpath.json's stop lines [road, s, …] and turn lanes [road, …], which count along the roads.
// `rails`: rails.json; the tracks that go on from a railway bridge on the same deck (decks.json `rails`) leave the ground and become part of it.
export function carryOn(features, decks, footpath, rails) {
  if (!decks?.on || decks.carried) return; decks.carried = true;
  for (const { r, a, b, y, n, z } of decks.on) {
    const rd = features.roads[r], p = rd.p, { j, sl, p: _, ...as } = rd; let len = 0; for (let k = 0; k + 3 < p.length; k += 2) len += Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]);
    features.bridges.push({ ...as, kind: "road", layer: y, name: features.bridges[n]?.name || "", pts: cutLine(p, a, b), on: n }); decks.ways.push(z);
    // What is left of the road: the longer end piece, or nothing (it keeps its number, as a stub off the tile).
    const [s0, s1] = a > len - b ? [0, a] : [b, len], left = s1 - s0 > 1 ? [s0, s1] : null;
    rd.p = left ? cutLine(p, s0, s1) : [-9000, -9000, -9001, -9000];
    const keep = (v, st) => { if (!v) return v; const o = []; for (let k = 0; k < v.length; k += st) if (left && v[k] >= s0 - 0.01 && v[k] <= s1 + 0.01) o.push(v[k] - s0, ...v.slice(k + 1, k + st)); return o; };
    if (j) rd.j = keep(j, 2); if (sl) rd.sl = keep(sl, 2);
    if (footpath?.slines) footpath.slines = footpath.slines.flatMap(q => q[0] !== r ? [q] : left && q[1] >= s0 && q[1] <= s1 ? [[r, q[1] - s0, ...q.slice(2)]] : []);
    if (footpath?.turns && !left) footpath.turns = footpath.turns.filter(q => q[0] !== r);
  }
  for (const { p, y, n, z } of decks.rails || []) {
    features.bridges.push({ ...features.bridges[n], layer: y, pts: p, on: n }); decks.ways.push(z);
    const far = l => Math.min(Math.hypot(l[1] / 10 - p.at(-2), l[2] / 10 - p.at(-1)), Math.hypot(l.at(-2) / 10 - p.at(-2), l.at(-1) / 10 - p.at(-1))), near = l => Math.min(Math.hypot(l[1] / 10 - p[0], l[2] / 10 - p[1]), Math.hypot(l.at(-2) / 10 - p[0], l.at(-1) / 10 - p[1]));
    if (rails?.lines) rails.lines = rails.lines.filter(l => far(l) > 0.2 || near(l) > 1.5);
  }
}
