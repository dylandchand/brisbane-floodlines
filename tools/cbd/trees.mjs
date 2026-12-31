// Real tree heights from the State's 2019 Brisbane LiDAR point cloud (see lidar.mjs). Run after cbd:survey, which
// finds the crowns in the 2022 aerial photo, and cbd:shadetrees, which adds those the towers' shade hid: npm run cbd:trees.
//
// 1. Points classed as medium or high vegetation are kept as the highest per 1 m square, cached in
//    data-raw/cbd/canopy-1m.bin; less the 2019 ground, that is the canopy height above the ground.
// 2. Each crown in survey.json ([x, y, crown radius, r, g, b] in local metres) gets the 95th percentile of the
//    canopy heights within three quarters of its radius, as a seventh entry, where at least a quarter of those
//    squares hold vegetation and the result is over 2 m. On steep ground (the ground under the crown spans 4 m or
//    more between its 10th and 90th percentiles: the Kangaroo Point cliffs) a crown hangs over ground at other
//    heights and the top reads 30–40 m, so the median is taken there instead. Crowns the 2019 flight doesn't see (planted since, or
//    misread in the photo) are left at six entries, and props.js keeps its rule of thumb for them.
// 3. Trunks out of the road. A crown that overhangs a street puts its centre over the carriageway, though the
//    trunk stands on the footpath (580 of 8,347 crowns had their centre inside the kerb line). Where a crown's
//    centre lies inside the carriageway or within 0.6 m behind the kerb (streets.webp, run cbd:streets first), or
//    inside a building, its trunk moves to the nearest square at least 0.7 m behind the kerb that isn't a building
//    or the river, within 10 m; the entry gains the trunk's x and y as its eighth and ninth (the seventh is null
//    when unmeasured). props.js leans the trunk toward the crown. Council publishes no street-tree locations
//    (data.brisbane.qld.gov.au has a species list by precinct only), so these are placed, not surveyed.
// 4. A form for each measured crown, as a tenth entry (the eighth and ninth then hold the trunk, the crown's own
//    null where it didn't move): 1 palm, 2 conifer, 3 fig, 4 eucalypt, 5 umbrella, 6 column; round crowns have none. No
//    source names the species, so the form is read from the crown's measured shape and what stands round it:
//    a palm is a narrow crown high on a stem with little tall vegetation in a ring 1–6 m outside its crown (a
//    small "crown" inside a forest is a peak of the canopy, which the photo survey squeezed between neighbours);
//    a conifer a tall narrow column standing over its neighbours (hoop, bunya and kauri pines); a fig a big broad
//    crown on a big tree; a eucalypt a tall open crown in grey-green; an umbrella a wide crown on a short tree; a
//    column any other tall narrow crown (8 m or taller and over 3.2 times its radius; a dark one standing clear of
//    the canopy round it is taken for a pine). Narrow crowns are drawn deep down the trunk (trees.js).
//    props.js draws each form (trees.js).
// The trees are scenery; nothing in the model reads them.
import fs from "fs";
import sharp from "sharp";
import { surface, ground2019, OUT, W1, H1, CLASS } from "./lidar.mjs";
import { AREA, NX } from "./area.mjs";
import { fillRings } from "./raster.mjs";

const top = await surface([CLASS.MID_VEG, CLASS.HIGH_VEG], "canopy-1m.bin", "vegetation");
const ground = ground2019();
const chm = new Float32Array(W1 * H1).fill(NaN);
let n = 0;
for (let c = 0; c < chm.length; c++) if (top[c] === top[c] && ground[c] === ground[c]) { chm[c] = Math.max(0, top[c] - ground[c]); n++; }
console.log(`canopy: ${(n / 1e4).toFixed(1)} ha of 1 m squares with vegetation over the ground`);

const PATH = new URL("survey.json", OUT);
const survey = JSON.parse(fs.readFileSync(PATH));
const q = (s, p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
const rule = R => Math.min(24, Math.max(4.5, 2.2 * R + 2.5));        // props.js, for crowns without a measurement
let got = 0, nSteep = 0; const ratio = [], hs = [];
for (const t of survey.trees) {
  t.length = 6;                                                      // drop a measurement from an earlier run
  const [x, y, R] = t, r = Math.max(1.5, 0.75 * R), v = [], gv = []; let all = 0;
  for (let j = Math.floor(y - r); j <= Math.ceil(y + r); j++) for (let i = Math.floor(x - r); i <= Math.ceil(x + r); i++) {
    if (i < 0 || j < 0 || i >= W1 || j >= H1 || (i + 0.5 - x) ** 2 + (j + 0.5 - y) ** 2 > r * r) continue;
    all++; const h = chm[j * W1 + i]; if (h === h) v.push(h);
    const z = ground[j * W1 + i]; if (z === z) gv.push(z);
  }
  if (!all || v.length < 0.25 * all) continue;
  v.sort((a, b) => a - b); gv.sort((a, b) => a - b);
  const steep = gv.length && q(gv, 0.9) - q(gv, 0.1) >= 4;
  const h = q(v, steep ? 0.5 : 0.95); if (steep) nSteep++;
  if (h <= 2) continue;
  t.push(Math.round(h * 10) / 10); got++; hs.push(h); ratio.push(h / rule(R));
}
hs.sort((a, b) => a - b); ratio.sort((a, b) => a - b);
console.log(`measured ${got} of ${survey.trees.length} crowns; height median ${q(hs, 0.5).toFixed(1)} m (p10 ${q(hs, 0.1).toFixed(1)}, p90 ${q(hs, 0.9).toFixed(1)}, max ${hs[hs.length - 1].toFixed(1)});`);
console.log(`  ${nSteep} on steep ground took the median; ${hs.filter(h => h > 28).length} over 28 m`);
console.log(`  against the rule of thumb: median ×${q(ratio, 0.5).toFixed(2)}, middle half ×${q(ratio, 0.25).toFixed(2)}–${q(ratio, 0.75).toFixed(2)}`);

// ---- 4. Forms (decided here, written after the trunks move) ----
const FORM = { palm: 1, conifer: 2, fig: 3, eucalypt: 4, umbrella: 5, column: 6 };
// Share of the ring 1–6 m outside the crown holding vegetation over `frac` of its height.
const ringTall = (x, y, R, h, frac) => {
  let all = 0, tall = 0; const r0 = R + 1, r1 = R + 6;
  for (let j = Math.floor(y - r1); j <= Math.ceil(y + r1); j++) for (let i = Math.floor(x - r1); i <= Math.ceil(x + r1); i++) {
    if (i < 0 || j < 0 || i >= W1 || j >= H1) continue;
    const d2 = (i + 0.5 - x) ** 2 + (j + 0.5 - y) ** 2; if (d2 < r0 * r0 || d2 > r1 * r1) continue;
    all++; const v = chm[j * W1 + i]; if (v === v && v > frac * h) tall++;
  }
  return all ? tall / all : 1;
};
const forms = new Map(), fcount = {};
const hidden = new Set(survey.trees.slice(survey.shade ?? survey.trees.length));      // cbd:shadetrees: their colour is their neighbours', so it says nothing of their kind
for (const t of survey.trees) {
  const [x, y, R, cr, cg, cb, h] = t; if (h == null) continue;
  const k = h / R, mx = hidden.has(t) ? 255 : Math.max(cr, cg, cb), sat = hidden.has(t) ? 1 : mx ? (mx - Math.min(cr, cg, cb)) / mx : 0;
  let f = null;
  if (R <= 3.5 && h >= 9 && h >= 3.5 * R + 2 && ringTall(x, y, R, h, 0.5) < 0.12) f = "palm";
  else if (h >= 18 && k >= 3.5 && ringTall(x, y, R, h, 0.7) < 0.3) f = "conifer";
  else if (h >= 8 && k >= 3.2) {
    // Tall and narrow: drawn as a small round crown, these read as a ball on a pole. A dark one whose top stands
    // clear of the canopy round it is a pine; a grey-green one 12 m or taller a eucalypt; the rest a narrow broadleaf
    // ("column": brush box, lilly pilly and the like, or a tree squeezed between others). All carry a long crown.
    if (h >= 14 && k >= 4 && mx <= 72 && ringTall(x, y, R, h, 0.7) < 0.45) f = "conifer";
    else if (h >= 12 && sat < 0.35) f = "eucalypt";
    else f = "column";
  }
  else if (R >= 7.5 && k <= 2.3 && h >= 12) f = "fig";
  else if (h >= 12 && k >= 3 && sat < 0.35) f = "eucalypt";
  else if (k <= 1.6 && R >= 4) f = "umbrella";
  if (survey.palms?.some(i => survey.trees[i] === t)) f = "palm";
  if (f) { forms.set(t, FORM[f]); fcount[f] = (fcount[f] || 0) + 1; }
}
console.log(`forms: ${Object.entries(fcount).map(([f, n]) => `${n} ${f}`).join(", ")}; the rest round`);

// ---- 3. Trunks out of the road ----
const st = await sharp(new URL("streets.webp", OUT).pathname.slice(1)).raw().toBuffer({ resolveWithObject: true });
if (st.info.width !== W1 || st.info.height !== H1) throw new Error(`streets.webp is ${st.info.width} × ${st.info.height}, not ${W1} × ${H1}`);
const kerb = p => st.data[p * st.info.channels] / 255 * 16 - 4;      // signed distance to the kerb line, m (road < 0)
const built = new Uint8Array(W1 * H1);
for (const b of JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)))) if (!b.part && !b.open) fillRings(b.rings, W1, H1, 1, (i, j) => { built[j * W1 + i] = 1; });
const grid = fs.readFileSync(new URL("grid.bin", OUT)), NC = grid.length / 4, R5 = AREA.DX;
const river = (i, j) => grid[2 * NC + Math.floor(j / R5) * NX + Math.floor(i / R5)] === 1;
const BACK = 0.7, CLOSE = 0.6, REACH = 10;
const ring = [];
for (let dj = -REACH; dj <= REACH; dj++) for (let di = -REACH; di <= REACH; di++) if (di * di + dj * dj <= REACH * REACH) ring.push([di, dj, Math.hypot(di, dj)]);
ring.sort((a, b) => a[2] - b[2]);
const stand = (i, j) => i >= 0 && j >= 0 && i < W1 && j < H1 && kerb(j * W1 + i) >= BACK && !built[j * W1 + i] && !river(i, j);
const moved = { road: 0, kerb: 0, building: 0 }, far = [], dist = []; let left = 0;
for (const t of survey.trees) {
  const [x, y] = t, i = Math.floor(x), j = Math.floor(y);
  if (i < 0 || j < 0 || i >= W1 || j >= H1 || river(i, j)) continue;
  const p = j * W1 + i, d = kerb(p), why = built[p] ? "building" : d < 0 ? "road" : d < CLOSE ? "kerb" : null;
  if (!why) continue;
  const hit = ring.find(([di, dj]) => stand(i + di, j + dj));
  if (!hit) { left++; continue; }
  const tx = i + hit[0] + 0.5, ty = j + hit[1] + 0.5, m = Math.hypot(tx - x, ty - y);
  if (t.length < 7) t.push(null);
  t.push(Math.round(tx * 10) / 10, Math.round(ty * 10) / 10);
  moved[why]++; dist.push(m); if (m > t[2]) far.push([x, y, t[2], m]);
}
for (const [t, f] of forms) { while (t.length < 7) t.push(null); if (t.length < 9) t.push(null, null); t.push(f); }
dist.sort((a, b) => a - b);
console.log(`trunks moved: ${moved.road} from the road, ${moved.kerb} off the kerb, ${moved.building} out of buildings; ${left} left (nowhere within ${REACH} m)`);
if (dist.length) console.log(`  moved by median ${q(dist, 0.5).toFixed(1)} m (p90 ${q(dist, 0.9).toFixed(1)}, max ${dist[dist.length - 1].toFixed(1)}); ${far.length} farther than their crown radius`);
if (process.argv.includes("--far")) for (const f of far) console.log("  far", f.map(v => v.toFixed(1)).join(" "));
if (!process.argv.includes("--dry")) { fs.writeFileSync(PATH, JSON.stringify(survey)); console.log(`wrote survey.json (${(fs.statSync(PATH).size / 1024).toFixed(0)} KB)`); }
