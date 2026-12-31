// Where a bridge goes on past the end the map gives it. Run: npm run cbd:decks (after decks.mjs)
//
// OpenStreetMap often ends a bridge at a side street or a change of tags while the deck itself runs on, up on its viaduct, for another 30 to 100 m
// (Grey Street over Montague Road, the busway at South Bank, the Riverside Expressway's ramps). The page then brought the deck down to the ground
// at the mapped end, across the road that passes under it. The 2019 point cloud holds those decks (its bridge class), so from the end of every
// road bridge measured there the road that leaves it is followed for as long as the deck goes on, more than 40 cm above the ground, with no jump.
//
// Added to public/data/cbd/decks.json, read by src/world/approaches.js, which makes each stretch a bridge of its own and shortens the road:
//   on  [{ r, a, b, y, n, z: [...] }]: along road r of features.json from arc length a to b (m), a deck of layer y after bridge n; z: its height, cm AHD,
//       at each point of that stretch cut into 5 m steps (deckline.js); null where not measured
import fs from "node:fs";
import { OUT, RAW, W1, H1, dem } from "./lidar.mjs";
import { densify } from "../../src/world/deckline.js";
import { cutLine } from "../../src/world/approaches.js";

const F = JSON.parse(fs.readFileSync(new URL("features.json", OUT))), D = JSON.parse(fs.readFileSync(new URL("decks.json", OUT)));
const raw = fs.readFileSync(new URL("decks-low-1m.bin", RAW)), deck = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)), z19 = dem(2019), z14 = dem(2014);
const pix = (x, y) => Math.max(0, Math.min(H1 - 1, Math.floor(y))) * W1 + Math.max(0, Math.min(W1 - 1, Math.floor(x)));
const ground = (x, y) => { const p = pix(x, y); return z19[p] > z14[p] + 2 && z14[p] === z14[p] ? z14[p] : z19[p]; };
// The deck at a place, as decks.mjs reads it: the 40th percentile of the squares within its width, where a third of them hold one.
const at = (x, y, w) => { const r = Math.max(1.5, w / 2 - 0.5), v = []; let n = 0; for (let b = -Math.ceil(r); b <= r; b++) for (let a = -Math.ceil(r); a <= r; a++) if (a * a + b * b <= r * r) { n++; const d = deck[pix(x + a, y + b)]; if (d === d) v.push(d); } if (v.length < n / 3) return null; v.sort((a, b) => a - b); return v[Math.floor(v.length * 0.4)]; };
const inside = (x, y) => x > 3 && y > 3 && x < W1 - 3 && y < H1 - 3;
const lengths = p => { const s = [0]; for (let k = 2; k < p.length; k += 2) s.push(s.at(-1) + Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1])); return s; };

// Decks the cloud files under "building": the railway, the busway and a road cross one street at South Brisbane straight into the building over the
// tracks, and decks.mjs found nothing. A road or rail bridge without a height takes the lower edge of that class (trains and wires stand on the deck)
// where it is level along the whole bridge, to 30 cm, and 3 to 9 m above the ground.
const roof = (() => { const b = fs.readFileSync(new URL("roofs-1m.bin", RAW)); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); })();
const under = (X, Y, r) => { const v = []; let n = 0; for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) if (x * x + y * y <= r * r && inside(X + x, Y + y)) { n++; const h = roof[pix(X + x, Y + y)]; if (h === h) v.push(h); } if (!n || v.length < n / 2) return null; v.sort((a, b) => a - b); return v[Math.floor(v.length * 0.1)]; };
F.bridges.forEach((b, i) => {
  if (b.kind === "foot" || D.ways[i]) return; const q = densify(b.pts), r = Math.max(1.5, b.w / 2 - 1);
  const z = q.xs.map((X, k) => under(X, q.ys[k], r));
  if (z.some((h, k) => h == null || h - ground(q.xs[k], q.ys[k]) < 3 || h - ground(q.xs[k], q.ys[k]) > 9) || Math.max(...z) - Math.min(...z) > 0.3) return;
  D.ways[i] = z.map(h => Math.round(h * 100)); console.log(`  bridge ${i} (${b.kind}${b.name ? " " + b.name : ""}): ${z[0].toFixed(1)} m, from the building class`);
});

// The height a deck goes on at, z m after ds m: the bridge class, or the building class's lower edge where that carries on from it, up off the
// ground (the busway beside the railway at South Brisbane, 230 m from one bridge to the next, is all "building").
const deckAt = (x, y, w, z, ds) => { const h = at(x, y, w); if (h != null) return h; const u = inside(x, y) ? under(x, y, 2.5) : null; return u != null && Math.abs(u - z) <= 0.4 + 0.06 * ds && u - ground(x, y) > 2 ? u : null; };
const on = [], used = new Set();
// Follow the roads that go on from (x, y), in the direction (dx, dy), from a deck at height z.
function follow(x, y, dx, dy, z, layer, n, depth = 0) {
  if (depth > 6) return;
  F.roads.forEach((road, r) => {
    if (used.has(r)) return; const p = road.p, S = lengths(p), len = S.at(-1);
    for (let k = 0; k < p.length; k += 2) {
      if (Math.hypot(p[k] - x, p[k + 1] - y) > 1.2) continue;
      for (const dir of [2, -2]) {
        const j = k + dir; if (j < 0 || j >= p.length) continue; const l = Math.hypot(p[j] - p[k], p[j + 1] - p[k + 1]) || 1; if (((p[j] - p[k]) * dx + (p[j + 1] - p[k + 1]) * dy) / l < 0.6) continue;
        // A metre at a time, for as long as the deck goes on.
        const s0 = S[k / 2]; let last = s0, zl = z, sl = s0, top = 0;
        const point = s => { let i = 0; while (i + 2 < S.length && S[i + 1] < s) i++; const t = (s - S[i]) / (S[i + 1] - S[i] || 1); return [p[2 * i] + (p[2 * i + 2] - p[2 * i]) * t, p[2 * i + 1] + (p[2 * i + 3] - p[2 * i + 1]) * t]; };
        for (let q = 1; ; q++) {
          const s = s0 + Math.sign(dir) * q; if (s < 0 || s > len) break; const [px, py] = point(s); if (!inside(px, py)) { last = Math.sign(dir) > 0 ? len : 0; break; }
          const h = deckAt(px, py, road.k || road.w, zl, Math.abs(s - sl)); if (h == null || Math.abs(h - zl) > 0.5 + 0.12 * Math.abs(s - sl)) { if (Math.abs(s - sl) > 8) break; continue; }
          const up = h - ground(px, py); if (up < 0.4) { last = s; break; } top = Math.max(top, up); zl = h; sl = last = s;
        }
        if (Math.abs(last - s0) < 9 || top < 1) continue;
        const whole = dir > 0 ? len - last < 4 : last < 4; if (whole) last = dir > 0 ? len : 0;
        const a = Math.min(s0, last), b = Math.max(s0, last), q = densify(cutLine(p, a, b)), tall = q.xs.map(() => null); used.add(r);
        { let zk = z, was = 0; const order = q.xs.map((_, i) => i); if (dir < 0) order.reverse(); order.forEach((i, m) => { const X = q.xs[i], Y = q.ys[i], h = inside(X, Y) ? deckAt(X, Y, road.k || road.w, zk, 5 * (m - was) + 2) : null; if (h != null) { tall[i] = Math.round(h * 100); zk = h; was = m; } }); }
        on.push({ r, a: +a.toFixed(1), b: +b.toFixed(1), y: layer, n, z: tall });
        console.log(`  road ${r} (${road.c}) after bridge ${n}${F.bridges[n].name ? " " + F.bridges[n].name : ""}: ${a.toFixed(0)} to ${b.toFixed(0)} of ${len.toFixed(0)} m, up to ${top.toFixed(1)} m above the ground, at (${Math.round(point((a + b) / 2)[0] - 1000)}, ${Math.round(point((a + b) / 2)[1] - 1050)})`);
        if (whole) { const e = dir > 0 ? p.length - 2 : 0, f = dir > 0 ? e - 2 : 2, L = Math.hypot(p[e] - p[f], p[e + 1] - p[f + 1]) || 1; follow(p[e], p[e + 1], (p[e] - p[f]) / L, (p[e + 1] - p[f + 1]) / L, zl, layer, n, depth + 1); }
        return;
      }
    }
  });
}
F.bridges.forEach((b, i) => {
  if (b.kind !== "road" || !b.c || !D.ways[i]) return; const q = densify(b.pts), z = D.ways[i], N = q.xs.length;
  for (const [e, m] of [[N - 1, N - 2], [0, 1]]) { let k = e; const s = Math.sign(m - e); while (k >= 0 && k < N && z[k] == null) k += s; if (z[k] == null || Math.abs(k - e) > 4 || !inside(q.xs[e], q.ys[e])) continue;
    const l = Math.hypot(q.xs[e] - q.xs[m], q.ys[e] - q.ys[m]) || 1; follow(q.xs[e], q.ys[e], (q.xs[e] - q.xs[m]) / l, (q.ys[e] - q.ys[m]) / l, z[k] / 100, b.layer, i); }
});
// The tracks go on from a railway bridge on the same deck, into the building over them (rails.json, npm run cbd:rails, draws those on the ground).
//   rails  [{ p: [x, y, ...], y, n, z }]: a track that is up on a deck after bridge n, all of it
const up = []; {
  const ends = F.bridges.flatMap((b, i) => b.kind === "rail" && D.ways[i] ? [[b.pts[0], b.pts[1], D.ways[i][0]], [b.pts.at(-2), b.pts.at(-1), D.ways[i].at(-1)]].filter(e => e[2] != null).map(e => [...e, i]) : []);
  for (const l of JSON.parse(fs.readFileSync(new URL("rails.json", OUT))).lines) {
    let p = l.slice(1).map(v => v / 10); const e = ends.find(e => Math.hypot(p[0] - e[0], p[1] - e[1]) < 1.5 || Math.hypot(p.at(-2) - e[0], p.at(-1) - e[1]) < 1.5); if (!e) continue;
    if (Math.hypot(p[0] - e[0], p[1] - e[1]) >= 1.5) { const o = []; for (let k = p.length - 2; k >= 0; k -= 2) o.push(p[k], p[k + 1]); p = o; } p[0] = e[0]; p[1] = e[1];
    const q = densify(p), z = q.xs.map((X, k) => at(X, q.ys[k], 5) ?? under(X, q.ys[k], 2)); if (z.some((h, k) => h == null || Math.abs(h - e[2] / 100) > 0.5 || h - ground(q.xs[k], q.ys[k]) < 1.5)) continue;
    up.push({ p, y: F.bridges[e[3]].layer, n: e[3], z: z.map(h => Math.round(h * 100)) }); console.log(`  a track after bridge ${e[3]}: ${Math.round(q.s.at(-1))} m on a deck at ${z[0].toFixed(1)} m`);
  }
}
D.rails = up; D.on = on; fs.writeFileSync(process.env.DECKS_OUT || new URL("decks.json", OUT), JSON.stringify(D));
console.log(`approaches: ${on.length} stretches of road are up on a deck past the mapped end of their bridge, ${Math.round(on.reduce((a, o) => a + o.b - o.a, 0))} m`);
