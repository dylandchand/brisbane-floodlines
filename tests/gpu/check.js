// The GPU solver (src/sim/gpu.js) against the CPU solver (src/sim/solver.js): each scene runs on both from the
// same start, and the page prints the panel's figures, the water budget, the largest depth difference and the
// speed. WebGPU isn't in Node, so this runs in the browser: npm run dev, then /tests/gpu/ (?cbd for the CBD).
// float32 arithmetic on the GPU against double on the CPU means the two drift apart cell by cell over hours of
// flood; the figures should agree as closely as the frame-paced run does in tests/solver-test.mjs.
import { S, KIND, step, stepDt, summary, resetWater, budget, startBudget } from "../../src/sim/solver.js";
import { loadSample, PRESETS, loadCbd, CBD_PRESETS, gaugeReplay } from "../../src/sim/terrain.js";
import { createGpuSolver } from "../../src/sim/gpu.js";
import { drainVolume } from "../../src/sim/drains.js";
import { EVENTS, peakTracker, score } from "../../src/sim/validate.js";

const out = document.getElementById("out"), q = new URLSearchParams(location.search);
// &report=PORT also posts each line to a local receiver, since a page busy with a long run can't be read.
const report = q.get("report");
const log = s => {
  out.textContent = (out.textContent === "Running…" ? "" : out.textContent) + s + "\n"; console.log(s);
  if (report) fetch(`http://localhost:${report}/`, { method: "POST", body: s, mode: "no-cors" }).catch(() => {});
};
const fmt = r => `${r.wetHa.toFixed(2).padStart(6)} ha wet, deepest ${r.deepest.toFixed(2)} m, ${String(r.housesWet).padStart(3)}/${r.housesTotal} buildings`;
const bud = b => `river ${(b.river / 1000).toFixed(1)}k m³, rain ${(b.rain / 1000).toFixed(1)}k, clamp ${b.created.toFixed(2)} m³, unexplained ${b.error.toFixed(2)} m³`;
let failed = false;
const fail = m => { failed = true; log("  FAIL " + m); };

async function both(name, setup, end, tol) {
  setup(); S.hmax = 1;
  let t0 = performance.now(), steps = 0;
  while (S.time < end) { step(stepDt()); steps++; }
  const cpu = summary(), cb = budget(), ch = S.h.slice(), cms = (performance.now() - t0) / steps, cpuSteps = steps, cpuTime = S.time;
  const pipes = () => S.drains?.on ? { river: -S.drains.toRiver, spilled: S.drains.toSurface, taken: S.drains.fromSurface, held: drainVolume(S.drains), lost: S.drains.lost } : null;
  const cp = pipes();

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
  const g = summary(), gb = budget(), gms = (performance.now() - t0) / steps, gp = pipes();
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
  const pf = p => `river into pipes ${(p.river / 1000).toFixed(2)}k m³, spilled ${(p.spilled / 1000).toFixed(2)}k, taken in ${(p.taken / 1000).toFixed(2)}k, in the pipes ${(p.held / 1000).toFixed(2)}k, lost ${p.lost.toFixed(1)} m³`;
  if (cp) { log(`  CPU pipes: ${pf(cp)}`); log(`  GPU pipes: ${pf(gp)}`);
    const rel = (a, b) => Math.abs(a - b) / Math.max(1000, Math.abs(a));
    if (rel(cp.river, gp.river) > 0.02 || rel(cp.spilled, gp.spilled) > 0.02) fail("the pipes' totals differ by more than 2%"); }
  log(`  depth difference: largest ${dmax.toFixed(3)} m at (${at % S.NX}, ${(at / S.NX) | 0}), mean over wet cells ${(sum / Math.max(1, wetBoth) * 100).toFixed(2)} cm`);
  if (g.nan) fail(`${g.nan} NaN cells`);
  if (Math.abs(g.wetHa - cpu.wetHa) > tol.ha) fail(`land wet differs by ${(g.wetHa - cpu.wetHa).toFixed(2)} ha`);
  if (Math.abs(g.housesWet - cpu.housesWet) > tol.houses) fail(`buildings wet differ by ${g.housesWet - cpu.housesWet}`);
  if (gb.created > 1) fail(`the depth clamp made ${gb.created.toFixed(1)} m³`);
  if (Math.abs(gb.error) > 1e-3 * Math.max(1e4, Math.abs(gb.river) + gb.rain)) fail(`water budget off by ${gb.error.toFixed(1)} m³`);
}

const gpu = await createGpuSolver();
const H = +(q.get("hours") || 0);

// ?full&tile=2m: the same on a trial tile built at another cell size (CBD_DX=2 CBD_OUT=data-raw/cbd/2m node
// tools/cbd/build.mjs), served by the dev server from data-raw; &years=2022,2011 picks floods.
// &gaugeslope: the river's slope from the gauges up and down the reach (terrain.js gaugeReplay), a trial.
// With &report, each run's deepest water per cell (Uint16 cm) is posted too, as /peak-<year>-<slope>.
// ?full: whole recorded floods on the GPU alone (a CPU run takes 30–70 minutes each), scored against Council's
// map with the peak extent as npm run cbd:record scores it, to set beside the CPU's figures in CLAUDE.md.
async function full(meta, buildings, gauge, grid, pipesJson) {
  const CPU = { 2022: "CSI 0.79, bias 0.83, hits 24.9, misses 5.9, false 0.7 ha; 73 buildings 20 min before the peak",
    2011: "CSI 0.85, bias 1.00, hits 40.3, misses 3.6, false 3.5 ha; 147 buildings 20 min after the peak",
    1974: "CSI 0.73, bias 0.90, hits 57.9, misses 14.4, false 7.3 ha; 261 buildings at the peak" };
  const years = q.get("years")?.split(",").map(Number);
  for (const ev of EVENTS) {
    if (years && !years.includes(ev.year)) continue;
    const p = CBD_PRESETS.find(x => x.n.endsWith(ev.year)), r = gaugeReplay(gauge.events[ev.year], { slope: q.has("gaugeslope") });
    loadCbd(meta, grid.slice(0), buildings, pipesJson); S.target = p.lvl; S.rain = 0; S.record = r; S.rise = 0;
    S.drains.valves = p.valves; resetWater(); S.hmax = 1;
    gpu.upload();
    const t0 = performance.now(), track = peakTracker(), N = S.NX * S.NY, batch = N > 500000 ? 200 : 50;
    const land = []; for (let c = 0; c < N; c++) if (S.kind[c] !== KIND.CHANNEL && S.kind[c] !== KIND.BUILDING) land.push(c);
    let steps = 0, atPeak = null, most = 0, mostAt = 0, river = -Infinity, over = 0, overAt = -1, wetMax = 0;
    let hour = 0;
    while (S.time < r.end) {
      gpu.run(batch); steps += batch; await gpu.read(); track.update();
      if (report && S.time >= (hour + 6) * 3600) { hour += 6; log(`  ${hour} h, ${((performance.now() - t0) / 1000).toFixed(0)} s, ${summary().housesWet} buildings wet`); }
      for (const c of S.held) if (S.z[c] + S.h[c] > river) river = S.z[c] + S.h[c];
      for (const c of land) if (S.h[c] > 0.01 && S.z[c] + S.h[c] - river > over) { over = S.z[c] + S.h[c] - river; overAt = c; }
      const s = summary(); if (s.housesWet > most) { most = s.housesWet; mostAt = S.time; } if (s.wetHa > wetMax) wetMax = s.wetHa;
      if (!atPeak && S.time >= r.peak) atPeak = s;
    }
    const m = score(track.wet(), ev), b = budget(), D = S.drains, secs = (performance.now() - t0) / 1000;
    const clock = t => new Date(r.clock0 + t * 1000 + 36e6).toISOString().slice(5, 16).replace("T", " ");
    log(`GPU, whole ${ev.year} flood, ${S.DX} m cells (${(S.time / 3600).toFixed(1)} h, ${steps} steps, ${secs.toFixed(0)} s, ${(secs * 1000 / steps).toFixed(3)} ms a step with read-backs every ${batch})`);
    log(`  CSI ${m.csi.toFixed(2)}, bias ${m.bias.toFixed(2)}, hits ${m.hits.toFixed(1)}, misses ${m.misses.toFixed(1)} (above the peak ${m.missAbove.toFixed(1)}, cut off ${m.missCutOff.toFixed(1)}, reachable ${m.missReachable.toFixed(1)}), false ${m.falseAlarms.toFixed(1)} ha`);
    log(`  ${atPeak.housesWet} of ${S.houses.length} buildings at the peak, most ${most} at ${clock(mostAt)}; most land wet ${wetMax.toFixed(1)} ha`);
    log(`  highest land above the highest river so far: ${over.toFixed(2)} m at (${(overAt % S.NX) * S.DX}, ${((overAt / S.NX) | 0) * S.DX})`);
    if (over > 0.1) fail(`land stood ${over.toFixed(2)} m above the river`);
    log(`  CPU at 5 m: ${CPU[ev.year]}`);
    log(`  river's slope: ${r.up ? "from the reach gauges" : "from the City level"}`);
    if (report) {
      const cm = Uint16Array.from(track.peak, v => Math.min(65535, Math.round(v * 100)));
      await fetch(`http://localhost:${report}/peak-${ev.year}-${r.up ? "gauges" : "stage"}`, { method: "POST", body: cm.buffer, mode: "no-cors" }).catch(() => {});
    }
    log(`  budget: ${bud(b)}; river into pipes ${(-D.toRiver / 1000).toFixed(1)}k m³, spilled ${(D.toSurface / 1000).toFixed(1)}k m³`);
    if (b.created > 1 || Math.abs(b.error) > 1e-3 * Math.abs(b.river)) fail("water budget");
  }
}

if (q.has("full")) {
  const get = f => fetch(q.get("tile") ? `/data-raw/cbd/${q.get("tile")}/${f}` : `/data/cbd/${f}`);
  const [meta, buildings, gauge, grid, pipesJson] = await Promise.all([get("meta.json").then(r => r.json()), get("buildings.json").then(r => r.json()),
    get("gauge.json").then(r => r.json()), get("grid.bin").then(r => r.arrayBuffer()), get("drains.json").then(r => r.json())]);
  if (q.has("gaugeslope")) {
    const sl = await fetch("/data-raw/cbd/gauge-slope.json").then(r => r.json());
    for (const [y, s] of Object.entries(sl)) gauge.events[y].slope = s;
  }
  await full(meta, buildings, gauge, grid, pipesJson);
} else if (!q.has("cbd")) {
  const HOURS = { "Normal day": 2, "Like 2022": 3, "Like 2011": 3, "Like 1974": 4, "Storm only": 1.5 };
  for (const p of PRESETS)
    await both(`Sample, ${p.n} (river ${p.lvl} m, rain ${p.rain} mm/h)`, () => { loadSample(); S.target = p.lvl; S.rain = p.rain / 3.6e6; startBudget(); },
      (H || HOURS[p.n]) * 3600, { ha: 1, houses: 2 });
} else {
  const get = f => fetch(`/data/cbd/${f}`);
  const [meta, buildings, gauge, grid] = await Promise.all([get("meta.json").then(r => r.json()), get("buildings.json").then(r => r.json()),
    get("gauge.json").then(r => r.json()), get("grid.bin").then(r => r.arrayBuffer())]);
  const pipesJson = q.get("drains") === "0" ? null : await get("drains.json").then(r => r.json());
  for (const year of [2022, 2011]) {
    const p = CBD_PRESETS.find(x => x.n.endsWith(year)), r = gaugeReplay(gauge.events[year]);
    await both(`CBD ${year}, gauge record, ${pipesJson ? `drains on, valves ${p.valves ? "shut" : "open"}` : "no drains"}`, () => {
      loadCbd(meta, grid.slice(0), buildings, pipesJson); S.target = p.lvl; S.rain = 0; S.record = r; S.rise = 0;
      if (S.drains) S.drains.valves = p.valves;
      resetWater();
    }, (H || 8) * 3600, { ha: 1, houses: 3 });
  }
}
log(failed ? "\nFAILED" : "\nAll scenes agree.");
document.title = failed ? "GPU check FAILED" : "GPU check passed";
