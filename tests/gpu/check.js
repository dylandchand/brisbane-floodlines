// The GPU solver (src/sim/gpu.js) against the CPU solver (src/sim/solver.js): each scene runs on both from the
// same start, and the page prints the panel's figures, the water budget, the largest depth difference and the
// speed. WebGPU isn't in Node, so this runs in the browser: npm run dev, then /tests/gpu/ (?cbd for the CBD).
// float32 arithmetic on the GPU against double on the CPU means the two drift apart cell by cell over hours of
// flood; the figures should agree as closely as the frame-paced run does in tests/solver-test.mjs.
import { S, step, stepDt, summary, resetWater, budget, startBudget } from "../../src/sim/solver.js";
import { loadSample, PRESETS, loadCbd, CBD_PRESETS, gaugeReplay } from "../../src/sim/terrain.js";
import { createGpuSolver } from "../../src/sim/gpu.js";

const out = document.getElementById("out"), q = new URLSearchParams(location.search);
const log = s => { out.textContent = (out.textContent === "Running…" ? "" : out.textContent) + s + "\n"; console.log(s); };
const fmt = r => `${r.wetHa.toFixed(2).padStart(6)} ha wet, deepest ${r.deepest.toFixed(2)} m, ${String(r.housesWet).padStart(3)}/${r.housesTotal} buildings`;
const bud = b => `river ${(b.river / 1000).toFixed(1)}k m³, rain ${(b.rain / 1000).toFixed(1)}k, clamp ${b.created.toFixed(2)} m³, unexplained ${b.error.toFixed(2)} m³`;
let failed = false;
const fail = m => { failed = true; log("  FAIL " + m); };

async function both(name, setup, end, tol) {
  setup(); S.hmax = 1;
  let t0 = performance.now(), steps = 0;
  while (S.time < end) { step(stepDt()); steps++; }
  const cpu = summary(), cb = budget(), ch = S.h.slice(), cms = (performance.now() - t0) / steps, cpuSteps = steps, cpuTime = S.time;

  setup(); S.hmax = 1;
  gpu.upload();
  t0 = performance.now(); steps = 0;
  let dt = stepDt();
  while (S.time < end) {
    // Batches stop short of the end (dt changes inside a batch), then single steps land where the CPU did.
    const n = Math.max(1, Math.min(2000, Math.floor((end - S.time) / dt) - 3));
    gpu.run(n); steps += n;
    dt = await gpu.read();
  }
  const g = summary(), gb = budget(), gms = (performance.now() - t0) / steps;
  let dmax = 0, at = 0, sum = 0, wetBoth = 0;
  for (let c = 0; c < ch.length; c++) {
    const d = Math.abs(ch[c] - S.h[c]); sum += d; if (d > dmax) { dmax = d; at = c; }
    if (ch[c] > 0.05 || S.h[c] > 0.05) wetBoth++;
  }
  log(`${name}`);
  log(`  CPU: ${fmt(cpu)}; ${cpuSteps} steps to ${(cpuTime / 3600).toFixed(2)} h, ${cms.toFixed(2)} ms a step`);
  log(`  GPU: ${fmt(g)}; ${steps} steps to ${(S.time / 3600).toFixed(2)} h, ${gms.toFixed(3)} ms a step (${(cms / gms).toFixed(0)}× the CPU)`);
  log(`  CPU budget: ${bud(cb)}`);
  log(`  GPU budget: ${bud(gb)}`);
  log(`  depth difference: largest ${dmax.toFixed(3)} m at (${at % S.NX}, ${(at / S.NX) | 0}), mean over wet cells ${(sum / Math.max(1, wetBoth) * 100).toFixed(2)} cm`);
  if (g.nan) fail(`${g.nan} NaN cells`);
  if (Math.abs(g.wetHa - cpu.wetHa) > tol.ha) fail(`land wet differs by ${(g.wetHa - cpu.wetHa).toFixed(2)} ha`);
  if (Math.abs(g.housesWet - cpu.housesWet) > tol.houses) fail(`buildings wet differ by ${g.housesWet - cpu.housesWet}`);
  if (gb.created > 1) fail(`the depth clamp made ${gb.created.toFixed(1)} m³`);
  if (Math.abs(gb.error) > 1e-3 * Math.max(1e4, Math.abs(gb.river) + gb.rain)) fail(`water budget off by ${gb.error.toFixed(1)} m³`);
}

const gpu = await createGpuSolver();
const H = +(q.get("hours") || 0);

if (!q.has("cbd")) {
  const HOURS = { "Normal day": 2, "Like 2022": 3, "Like 2011": 3, "Like 1974": 4, "Storm only": 1.5 };
  for (const p of PRESETS)
    await both(`Sample, ${p.n} (river ${p.lvl} m, rain ${p.rain} mm/h)`, () => { loadSample(); S.target = p.lvl; S.rain = p.rain / 3.6e6; startBudget(); },
      (H || HOURS[p.n]) * 3600, { ha: 1, houses: 2 });
} else {
  const get = f => fetch(`/data/cbd/${f}`);
  const [meta, buildings, gauge, grid] = await Promise.all([get("meta.json").then(r => r.json()), get("buildings.json").then(r => r.json()),
    get("gauge.json").then(r => r.json()), get("grid.bin").then(r => r.arrayBuffer())]);
  for (const year of [2022, 2011]) {
    const p = CBD_PRESETS.find(x => x.n.endsWith(year)), r = gaugeReplay(gauge.events[year]);
    await both(`CBD ${year}, gauge record, no drains`, () => {
      loadCbd(meta, grid.slice(0), buildings, null); S.target = p.lvl; S.rain = 0; S.record = r; S.rise = 0; resetWater();
    }, (H || 8) * 3600, { ha: 1, houses: 3 });
  }
}
log(failed ? "\nFAILED" : "\nAll scenes agree.");
document.title = failed ? "GPU check FAILED" : "GPU check passed";
