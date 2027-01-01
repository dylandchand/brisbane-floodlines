// The mouths of road, busway and railway tunnels, for the drawing only (roadbed.mjs puts them into roadsides.json; world/ledges.js and
// world/edges.js draw them). The model's ground is one height a place, so a road that goes into a hill ran into a bank of earth and stopped.
// Where OpenStreetMap has a road, a busway or a track go into a tunnel and the survey has the hill start, a concrete front stands across it
// with an opening for each way through, a dark room DEEP metres long behind it, and the hill laid over that as it was.
// The fronts' shapes are a plain guess: nobody measured them.
import { readOsm, wayCoords } from "./osm.mjs"; import { toLocal } from "./area.mjs"; import { RAW } from "./lidar.mjs"; import { carriageway } from "./roads.mjs";
export const DEEP = 10, WING = 5.4, LID = 14, CLEAR = 4.9, BEAM = 0.9;          // m: the room, the front past its openings, the strip laid over it, headroom, the concrete over that
const ROAD = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|busway|service)(_link)?$/, RAIL = /^(rail|light_rail)$/, yes = v => v && v !== "no";
const med = v => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; };

// ground(x, y): the survey; way(x, y): a road's own height there, or null; solid(x, y): a building stands there. → [{ x, y, d, t, foot, grade, clear, o }]:
// the front's middle, the way in, the way along it, the road's height at the front and how it goes on, the headroom, the openings along it.
export function findMouths({ ground, way, solid, width, height }) {
  const osm = readOsm(new URL("osm.xml", RAW)), ends = new Map(), one = [];
  for (const w of osm.ways.values()) {
    const t = w.tags, road = ROAD.test(t.highway || ""), rail = RAIL.test(t.railway || ""); if (!road && !rail) continue;
    const n = w.nodes || w.refs || w.nds; for (const id of [n[0], n.at(-1)]) (ends.get(id) || ends.set(id, []).get(id)).push([w, id === n[0], rail]);
  }
  for (const l of ends.values()) {
    const a = l.find(([w]) => yes(w.tags.tunnel) && w.tags.tunnel !== "building_passage"), b = l.find(([w, , r]) => !yes(w.tags.tunnel) && r === a?.[2]); if (!a || !b) continue;
    const [w, first, rail] = a, c = wayCoords(osm, w).map(([lo, la]) => toLocal(lo, la)), p = first ? c : c.reverse(), [x, y] = p[0]; if (x < 25 || y < 25 || x > width - 25 || y > height - 25) continue;
    let len = 0; for (let i = 0; i + 1 < p.length; i++) len += Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]); if (len < 12) continue;
    const q = p.find(v => Math.hypot(v[0] - x, v[1] - y) > 6) || p.at(-1), m = Math.hypot(q[0] - x, q[1] - y) || 1, d = [(q[0] - x) / m, (q[1] - y) / m], half = rail ? 2.3 : Math.max(2.4, carriageway(w.tags).k / 2 + 0.6);
    // The road's height before the hill, and how it goes on; then where the hill starts: over a metre up across the middle of the way, and more behind.
    const at = (s, v = 0) => [x + d[0] * s - d[1] * v, y + d[1] * s + d[0] * v], h = s => { const r = !rail && way(...at(s)), g = med([-1, -0.5, 0, 0.5, 1].map(v => ground(...at(s, v)))); return r && Math.abs(r.h - g) < 0.6 ? r.h : g; };      // (the nearest road can be another, below)
    const h0 = med([-9, -8, -7].map(h)), grade = Math.max(-0.07, Math.min(0.07, (h0 - med([-19, -18, -17].map(h))) / 10)), foot = s => h0 + grade * (s + 8), up = s => med([-1.5, -0.75, 0, 0.75, 1.5].map(v => ground(...at(s, v)))) - foot(s);
    let s = -5; while (s <= 9 && !(up(s) > 1.2 && up(s + 3) > 2)) s += 0.5; if (s > 9) { one.push({ name: w.tags.name, x, y, no: `no hill (${up(0).toFixed(1)}, ${up(6).toFixed(1)}, ${up(12).toFixed(1)})` }); continue; }
    s -= 0.7; const cover = med([5, 6, 7, 8, 9, 10].map(u => up(s + u))), P = at(s);
    if ([0, 2, 5].some(u => solid(...at(s + u)))) { one.push({ name: w.tags.name, x, y, no: "a building stands there" }); continue; }
    if (cover < 2.6) { one.push({ name: w.tags.name, x, y, no: `only ${cover.toFixed(1)} m of hill` }); continue; }
    one.push({ name: w.tags.name, rail, x: P[0], y: P[1], d, half, foot: foot(s), grade, cover });
  }
  // Ways that go in side by side share a front.
  const good = one.filter(m => !m.no).sort((a, b) => a.x - b.x), sets = [];
  for (const m of good) { const g = sets.find(g => g.some(o => Math.hypot(o.x - m.x, o.y - m.y) < o.half + m.half + 5 && o.d[0] * m.d[0] + o.d[1] * m.d[1] > 0.9 && Math.abs(o.foot - m.foot) < 1.5)); g ? g.push(m) : sets.push([m]); }
  const list = sets.map(g => {
    const k = Math.hypot(g.reduce((a, m) => a + m.d[0], 0), g.reduce((a, m) => a + m.d[1], 0)), d = [g.reduce((a, m) => a + m.d[0], 0) / k, g.reduce((a, m) => a + m.d[1], 0) / k], t = [-d[1], d[0]];
    const o0 = g[0], U = m => (m.x - o0.x) * d[0] + (m.y - o0.y) * d[1], V = m => (m.x - o0.x) * t[0] + (m.y - o0.y) * t[1], u = Math.min(...g.map(U)), far = Math.max(...g.map(U)) - u;
    let o = g.map(m => [V(m) - m.half, V(m) + m.half]).sort((a, b) => a[0] - b[0]); o = o.reduce((l, e) => { const p = l.at(-1); if (p && e[0] - p[1] < 1) p[1] = Math.max(p[1], e[1]); else l.push([...e]); return l; }, []);
    const mid = (o[0][0] + o.at(-1)[1]) / 2, cover = med(g.map(m => m.cover)), foot = med(g.map(m => m.foot));
    return { name: [...new Set(g.map(m => m.name).filter(Boolean))].join(", "), rail: g[0].rail, far, x: o0.x + d[0] * u + t[0] * mid, y: o0.y + d[1] * u + t[1] * mid, d, t, foot, grade: med(g.map(m => m.grade)), cover, clear: Math.min(CLEAR, Math.max(2.9, cover - BEAM + 0.6)), o: o.map(e => [e[0] - mid, e[1] - mid]) };
  });
  return { list, left: one.filter(m => m.no) };
}
export const inside = (m, x, y) => [(x - m.x) * m.d[0] + (y - m.y) * m.d[1], (x - m.x) * m.t[0] + (y - m.y) * m.t[1]];     // → [m in from the front, m along it from its middle]
