// Headless check of the flood solver (src/sim/solver.js) on the sample suburb (src/sim/terrain.js).
// Each preset runs twice: free-running with full CFL steps, and frame-paced through advance() the way
// the page drives it (mixed speeds and frame lengths). Both must agree and stay finite and plausible.
// Run: node tests/solver-test.mjs
import { S, step, stepDt, advance, summary, budget, startBudget } from "../src/sim/solver.js";
import { loadSample, PRESETS } from "../src/sim/terrain.js";

const HOURS = { "Normal day": 2, "Like 2022": 3, "Like 2011": 3, "Like 1974": 4, "Storm only": 1.5 };
const MAX_PLAUSIBLE_DEPTH = 10;   // m on land; the old frame-truncation bug reached 145 m

function setup(p) { loadSample(); S.target = p.lvl; S.rain = p.rain / 3.6e6; startBudget(); }

// Frame lengths and speeds the page can produce: 1, 5 and 20 sim-min per second at 30–144 fps.
let seed = 1;
const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const frameWant = () => [60, 300, 1200][Math.floor(rnd() * 3)] * (1 / 144 + rnd() * (1 / 30 - 1 / 144));

const fmt = r => `${r.wetHa.toFixed(1).padStart(4)} ha wet, deepest ${r.deepest.toFixed(2)} m, houses ${String(r.housesWet).padStart(2)}/${r.housesTotal}`;

let failed = false;
const fail = msg => { failed = true; console.log("  FAIL " + msg); };

for (const p of PRESETS) {
  const end = HOURS[p.n] * 3600;

  setup(p);
  const t0 = performance.now(); let steps = 0;
  while (S.time < end) { step(stepDt()); steps++; }
  const free = summary(), ms = (performance.now() - t0) / steps, b = budget();

  setup(p);
  while (S.time < end) advance(frameWant());
  const paced = summary();

  console.log(`${p.n.padEnd(11)} river ${p.lvl} m, rain ${String(p.rain).padStart(2)} mm/h: ${fmt(free)}, ${ms.toFixed(2)} ms/step`);
  console.log(`${"".padEnd(11)} frame-paced:              ${fmt(paced)}`);
  console.log(`${"".padEnd(11)} water: river ${(b.river / 1000).toFixed(1)}k m³, rain ${(b.rain / 1000).toFixed(1)}k m³, on the land ${(b.stored / 1000).toFixed(1)}k m³; made by the clamp ${b.created.toFixed(2)} m³, unexplained ${b.error.toFixed(2)} m³`);
  if (b.created > 0.5) fail(`the depth clamp made ${b.created.toFixed(2)} m³ of water`);
  if (Math.abs(b.error) > 1e-4 * Math.max(1e4, Math.abs(b.river) + b.rain)) fail(`water budget off by ${b.error.toFixed(2)} m³`);

  for (const [name, r] of [["free", free], ["paced", paced]]) {
    if (r.nan) fail(`${name}: ${r.nan} NaN cells`);
    if (r.deepest > MAX_PLAUSIBLE_DEPTH) fail(`${name}: ${r.deepest.toFixed(1)} m deep on land`);
  }
  if (Math.abs(free.housesWet - paced.housesWet) > 2 || Math.abs(free.wetHa - paced.wetHa) > 1)
    fail("frame-paced run disagrees with the free run");
}
console.log(failed ? "\nFAILED" : "\nAll presets passed.");
process.exit(failed ? 1 : 0);
