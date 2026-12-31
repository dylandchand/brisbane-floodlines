// Towers that are in the data twice (npm run cbd:doubles; tools/cbd/roofs.mjs runs it too, as its last step). A tower mapped as a
// building of its own can stand inside a bigger outline (its podium, or the whole block), and roofs.mjs measured the same tower again,
// as a tier of that bigger outline. Drawn twice, the two roofs lay at one height and showed through each other in spikes, above all when
// a flood turned one of them pink: the model gives the ground to the bigger outline alone, so only its tiers ever went pink. Here the
// measured copy is left out where a mapped building stands in its place (`hidden`, with `by`: who draws it), and a building inside
// another's outline is told which (`within`), so that its roof turns pink with the block it stands in (linkParts in src/world/city.js).
// Drawing only: the model reads the outlines, which don't change. Reads and writes public/data/cbd/buildings.json; safe to repeat.
//
// First (trueHeights) the heights that were read off something else, found by the walker's scan on 31 Dec 2026:
//   - a podium or a lower wing whose outline holds a mapped tower got the tower's height, so it was drawn as a second, fatter tower
//     round it: it takes the middle of the 2019 LiDAR's roof outside what stands on it, where three quarters of that is 2 m lower;
//   - an open roof (a canopy) beside or under a tower got the tower's, as a slab in the sky: it takes the middle of its own;
//   - a building under an open roof got that roof's: it ends just under it;
//   - an open roof mapped from its floor up with no top (`mh` = `h`) had no thickness at all: it is a roof at that height.
import fs from "node:fs";
import { inFlat } from "../../src/world/shopwalls.js";
import { surface, W1, H1, CLASS } from "./lidar.mjs";
import { fillRings } from "./raster.mjs";

const r1 = v => Math.round(v * 10) / 10, mid = (s, p = 0.5) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
export async function trueHeights(B) {
  const roof = await surface([CLASS.BUILDING], "roofs-1m.bin", "building"), said = [];
  const plan = B.map(b => { const s = new Set(); fillRings(b.rings, W1, H1, 1, (x, y) => s.add(y * W1 + x)); return s; });
  const seen = (b, cells) => { const v = []; for (const c of cells) { const z = roof[c]; if (z === z) v.push(z - b.base); } return v.sort((a, c) => a - c); };
  const share = (k, h) => { let n = 0; for (const c of plan[k]) if (plan[h].has(c)) n++; return n / (plan[k].size || 1); };
  const set = (k, h, why) => { const b = B[k], old = b.h; b.h = Math.max(2.5, r1(h)); for (const t of B) if (t.of === k && t.mh === old) t.mh = b.h; said.push([k, old, b.h, why]); };
  B.forEach((b, k) => {
    if (!b.open || b.hidden) return;
    if (b.mh >= b.h) { delete b.mh; said.push([k, b.h, b.h, "an open roof with no thickness"]); }
    const v = seen(b, plan[k]); if (b.src !== "lidar" || v.length < 20 || mid(v, 0.9) < b.h - 1.5) return;
    const h = mid(v, 0.75) - mid(v, 0.25) > 10 ? mid(v, 0.25) : mid(v); if (h < b.h - 2 && h > (b.mh || 0)) set(k, h, "an open roof beside something taller");
  });
  B.forEach((b, k) => {
    if (b.hidden || b.withParts || b.open || b.src !== "lidar") return;
    const on = B.flatMap((u, i) => i !== k && !u.hidden && !u.open && u.of !== k && plan[i].size < plan[k].size && u.base + u.h > b.base + b.h - 1.5 && share(i, k) > 0.9 ? [i] : []);
    if (!on.some(i => Math.abs(B[i].base + B[i].h - b.base - b.h) < 1.5)) return;
    const under = new Set(); for (const i of on) for (const c of plan[i]) for (const d of [0, 1, -1, 2, -2, W1, -W1, 2 * W1, -2 * W1, W1 + 1, W1 - 1, 1 - W1, -1 - W1]) under.add(c + d);
    const out = [...plan[k]].filter(c => !under.has(c)), v = seen(b, out);
    if (v.length > 100 && v.length > out.length / 2 && mid(v, 0.75) < b.h - 2 && mid(v) > (b.mh || 0) + 2.5) set(k, mid(v), `measured round ${on.join(", ")}`);
  });
  B.forEach((b, k) => {
    if (b.hidden || b.open || b.part) return;
    const o = B.findIndex((u, i) => u.open && !u.hidden && Math.abs(u.base + u.h - b.base - b.h) < 0.6 && share(k, i) > 0.75);
    if (o >= 0) set(k, B[o].base + B[o].h - 0.75 - b.base, `under open roof ${o}`);
  });
  return said;
}

const SAME = 1, COVER = 0.7, INSIDE = 0.97, SIDE = 50;   // m of height; shares of the plan; points along an outline's longer side
const boxOf = r => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); } return { x0, y0, x1, y1 }; };
const holds = (b, x, y) => { const n = b.n || 1; let on = false; for (let i = 0; i < b.rings.length; i++) if (inFlat(x, y, b.rings[i])) { if (i >= n) return false; on = true; } return on; };
const whole = b => b.of == null && !b.part && !b.open && !b.hidden && !(b.mh > 2);

export function foldDoubles(B) {
  for (const b of B) { if (b.by) { delete b.hidden; delete b.by; } delete b.within; }
  const box = B.map(b => boxOf(b.rings[0])), top = b => b.base + b.h, points = new Map();
  const pointsOf = k => {                            // a grid of points over building k's plan
    if (points.has(k)) return points.get(k);
    const { x0, y0, x1, y1 } = box[k], s = Math.max(0.5, Math.max(x1 - x0, y1 - y0) / SIDE), l = [];
    for (let x = x0 + s / 2; x < x1; x += s) for (let y = y0 + s / 2; y < y1; y += s) if (holds(B[k], x, y)) l.push([x, y]);
    points.set(k, l); return l;
  };
  const share = (k, others) => { const l = pointsOf(k); return l.length ? l.filter(([x, y]) => others.some(o => holds(B[o], x, y))).length / l.length : 0; };
  // Which buildings stand inside another's outline.
  const inside = new Map();
  B.forEach((b, k) => {
    if (!whole(b)) return;
    const A = box[k], h = B.findIndex((u, h) => h !== k && whole(u) && inside.get(h) !== k
      && A.x0 > box[h].x0 - 1 && A.x1 < box[h].x1 + 1 && A.y0 > box[h].y0 - 1 && A.y1 < box[h].y1 + 1 && share(k, [h]) >= INSIDE);
    if (h >= 0) inside.set(k, h);
  });
  // The tiers another building draws: any mapped outline as tall in the same place, or the tiers of one inside the same block.
  const hide = [];
  B.forEach((b, t) => {
    if (b.of == null || b.hidden) return;
    const A = box[t], by = [];
    B.forEach((u, k) => {
      if (k === b.of || u.of === b.of || u.hidden || top(u) < top(b) - SAME || !(whole(u) || (u.of != null && inside.get(u.of) === b.of))) return;
      if (A.x0 < box[k].x1 && A.x1 > box[k].x0 && A.y0 < box[k].y1 && A.y1 > box[k].y0 && share(t, [k]) > 0.02) by.push(k);
    });
    if (by.length && share(t, by) >= COVER) hide.push([t, by]);
  });
  for (const [t, by] of hide) { B[t].hidden = 1; B[t].by = by; }
  // What is left at one height: a tier of the building next door over most of the same ground, a part with no thickness, and a building
  // that lies across several others, inside none of them, but under all: a platform of an underground station, mapped as a building.
  B.forEach((b, t) => {
    if (b.hidden || b.open) return; const A = box[t], meets = B.flatMap((u, k) => k !== t && !u.hidden && !u.open && A.x0 < box[k].x1 && A.x1 > box[k].x0 && A.y0 < box[k].y1 && A.y1 > box[k].y0 ? [k] : []);
    let by = null;
    if (b.of != null) { const k = meets.find(k => B[k].of != null && B[k].of !== b.of && B[k].mh <= b.mh + 0.5 && Math.abs(top(B[k]) - top(b)) < SAME && share(t, [k]) >= COVER); if (k != null) by = [k]; }
    else if (b.mh >= b.h) by = meets.filter(k => share(t, [k]) > 0.5);
    else if (whole(b) && !inside.has(t)) { const l = meets.filter(k => whole(B[k]) && share(t, [k]) > 0.02); if (l.length >= 3 && share(t, l) > 0.8 && l.every(k => share(t, [k]) < 0.5)) by = l; }
    if (by?.length) { b.hidden = 1; b.by = by; hide.push([t, by]); }
  });
  for (const [k, h] of inside) B[k].within = h;
  return { hide, inside };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("tools/cbd/doubles.mjs")) {
  const PATH = new URL("../../public/data/cbd/buildings.json", import.meta.url), B = JSON.parse(fs.readFileSync(PATH)), said = await trueHeights(B), { hide, inside } = foldDoubles(B);
  const nm = k => `${k}${B[k].name ? " " + B[k].name : ""}`;
  for (const [k, a, b, why] of said) console.log(`${nm(k)}: ${a} → ${b} m, ${why}`);
  for (const [t, by] of hide) console.log(`${B[t].of != null ? `tier ${t} of ${nm(B[t].of)}` : nm(t)}, top ${top1(B[t])} m: drawn by ${by.map(nm).join(", ")}`);
  console.log(`${hide.length} left out; ${inside.size} buildings inside another's outline: ${[...inside].map(([k, h]) => `${nm(k)} in ${nm(h)}`).join("; ")}`);
  if (!process.argv.includes("--dry")) fs.writeFileSync(PATH, JSON.stringify(B));
}
function top1(b) { return (b.base + b.h).toFixed(1); }
