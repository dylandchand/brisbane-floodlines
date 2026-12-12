// Real tree heights from the State's 2019 Brisbane LiDAR point cloud (see lidar.mjs). Run after cbd:survey, which
// finds the crowns in the 2022 aerial photo: npm run cbd:trees.
//
// 1. Points classed as medium or high vegetation are kept as the highest per 1 m square, cached in
//    data-raw/cbd/canopy-1m.bin; less the 2019 ground, that is the canopy height above the ground.
// 2. Each crown in survey.json ([x, y, crown radius, r, g, b] in local metres) gets the 95th percentile of the
//    canopy heights within three quarters of its radius, as a seventh entry, where at least a quarter of those
//    squares hold vegetation and the result is over 2 m. On steep ground (the ground under the crown spans 4 m or
//    more between its 10th and 90th percentiles: the Kangaroo Point cliffs) a crown hangs over ground at other
//    heights and the top reads 30–40 m, so the median is taken there instead. Crowns the 2019 flight doesn't see (planted since, or
//    misread in the photo) are left at six entries, and props.js keeps its rule of thumb for them.
// The trees are scenery; nothing in the model reads them.
import fs from "fs";
import { surface, ground2019, OUT, W1, H1, CLASS } from "./lidar.mjs";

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
if (!process.argv.includes("--dry")) { fs.writeFileSync(PATH, JSON.stringify(survey)); console.log(`wrote survey.json (${(fs.statSync(PATH).size / 1024).toFixed(0)} KB)`); }
