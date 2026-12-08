// Headless check of the solver on the Brisbane CBD tile (public/data/cbd, built by tools/cbd/build.mjs).
// Each preset runs from a 1 m tide until 1.5 hours after the river reaches its peak. Feb 2022 also runs
// frame-paced through advance(), the way the worker drives it, and must agree with the free run.
// Every run must stay finite, and no land cell may stand more than 10 cm above the highest held river level:
// the held river is the only source of water in the river-only presets, so a higher surface means an
// instability. (The river slopes, rising upstream of the City gauge, so water that runs overland from
// upstream can rightly stand above the river beside it; it can't stand above where it came from, except
// for run-up: flow at 1 m/s into the closed tile edge climbs v²/2g, about 5 cm, and can be left there as a
// puddle. The leak this check caught on the sloped river stood 27–65 cm high.)
// For the three historic events it then scores the model's peak extent against Brisbane City Council's map
// (src/sim/validate.js), next to a bathtub fill at the same level. Scores are measurements, not pass marks.
// Run: npm run test:cbd (about ten minutes)
import fs from "fs";
import { S, KIND, step, stepDt, advance, summary, riverLevel } from "../src/sim/solver.js";
import { loadCbd, CBD_PRESETS } from "../src/sim/terrain.js";
import { EVENTS, bathtub, peakTracker, score } from "../src/sim/validate.js";

const D = new URL("../public/data/cbd/", import.meta.url);
const meta = JSON.parse(fs.readFileSync(new URL("meta.json", D)));
const bin = fs.readFileSync(new URL("grid.bin", D));
const buildings = JSON.parse(fs.readFileSync(new URL("buildings.json", D)));
const grid = () => bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length);

function setup(p) { loadCbd(meta, grid(), buildings); S.target = p.lvl; S.rain = p.rain / 3.6e6; S.stage = S.start; S.time = 0; }
const hoursFor = p => (Math.max(0, p.lvl - 1) / 1.5) + 1.5;

let seed = 1;
const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const frameWant = () => [60, 300, 1200][Math.floor(rnd() * 3)] * (1 / 144 + rnd() * (1 / 30 - 1 / 144));

// Highest land surface above the highest held river level (m); only meaningful without rain.
function overshoot() {
  let mx = 0, top = -Infinity;
  for (const c of S.held) top = Math.max(top, riverLevel(S.stage, c));
  for (let c = 0; c < S.z.length; c++) {
    const k = S.kind[c];
    if (k === KIND.CHANNEL || k === KIND.BUILDING || S.h[c] < 0.01) continue;
    mx = Math.max(mx, S.z[c] + S.h[c] - top);
  }
  return mx;
}

const scores = [];
const fmt = r => `${r.wetHa.toFixed(1).padStart(5)} ha wet, deepest ${r.deepest.toFixed(2)} m, buildings ${String(r.housesWet).padStart(3)}/${r.housesTotal}`;
let failed = false;
const fail = msg => { failed = true; console.log("  FAIL " + msg); };

for (const p of CBD_PRESETS) {
  const end = hoursFor(p) * 3600;
  setup(p);
  const t0 = performance.now(), track = peakTracker(); let steps = 0;
  while (S.time < end) { step(stepDt()); if (++steps % 20 === 0) track.update(); }
  track.update();
  const free = summary(), over = overshoot(), ms = (performance.now() - t0) / steps;
  console.log(`${p.n.padEnd(10)} river ${p.lvl.toFixed(2)} m, rain ${String(p.rain).padStart(2)} mm/h, ${hoursFor(p).toFixed(1)} h: ${fmt(free)}, ${ms.toFixed(2)} ms/step`);
  if (free.nan) fail(`${free.nan} NaN cells`);
  if (!p.rain && over > 0.1) fail(`land water stands ${over.toFixed(2)} m above the river`);
  const ev = EVENTS.find(e => e.preset === p.n);
  if (ev) scores.push({ ev, model: score(track.wet(), ev), tub: score(bathtub(ev.peak), ev) });

  if (p.n === "Feb 2022") {
    setup(p);
    while (S.time < end) advance(frameWant());
    const paced = summary();
    console.log(`${"".padEnd(10)} frame-paced:                        ${fmt(paced)}`);
    if (paced.nan) fail(`paced: ${paced.nan} NaN cells`);
    if (Math.abs(free.housesWet - paced.housesWet) > 3 || Math.abs(free.wetHa - paced.wetHa) > 1) fail("frame-paced run disagrees with the free run");
  }
}
const f1 = v => v.toFixed(1).padStart(5);
console.log("\nAgainst Council's mapped extents (open land, hectares):");
console.log("Event  Mapped   Model: CSI  bias   hits  miss false   Bathtub: CSI  bias   Misses: above cut off reachable");
for (const { ev, model: m, tub: t } of scores)
  console.log(`${ev.year}   ${f1(m.mapped)}         ${m.csi.toFixed(2)}  ${m.bias.toFixed(2)}  ${f1(m.hits)} ${f1(m.misses)} ${f1(m.falseAlarms)}            ${t.csi.toFixed(2)}  ${t.bias.toFixed(2)}           ${f1(m.missAbove)}   ${f1(m.missCutOff)}     ${f1(m.missReachable)}`);
console.log(failed ? "\nFAILED" : "\nAll CBD presets passed.");
process.exit(failed ? 1 : 0);
