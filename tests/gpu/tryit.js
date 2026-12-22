// The whole-flood runner (src/sim/wholeflood.js) on the graphics card, set against the recording of the same flood:
// buildings wet and land under water frame by frame, and the buildings whose answer differs. With no change asked for,
// the two should agree (the recording was made on the CPU in double precision). Results are left in window.__result.
import { S, KIND, houseWet } from "../../src/sim/solver.js";
import { loadCbd, CBD_PRESETS } from "../../src/sim/terrain.js";
import { EVENTS } from "../../src/sim/validate.js";
import { createGpuSolver } from "../../src/sim/gpu.js";
import { DEPTH, depthCode } from "../../src/sim/replay.js";
import { setupFlood, runFlood, doorDepths, compareDoors } from "../../src/sim/wholeflood.js";

const out = document.getElementById("out"), q = new URLSearchParams(location.search);
const log = s => { out.textContent = (out.textContent === "Running…" ? "" : out.textContent) + s + "\n"; };
const get = (f, as) => fetch("/data/cbd/" + f).then(r => r[as]());
const [meta, buildings, gauge, grid, drains, miles, spots] = await Promise.all([get("meta.json", "json"), get("buildings.json", "json"), get("gauge.json", "json"),
  get("grid.bin", "arrayBuffer"), get("drains.json", "json"), get("milestones.json", "json"), get("spots.bin", "arrayBuffer")]);
const head = new DataView(spots).getUint32(4, true), sj = JSON.parse(new TextDecoder().decode(new Uint8Array(spots, 8, head)));
async function realPeak(key) {
  const k = sj.keys.find(x => x.key === key), b = new Uint8Array(spots, 8 + head + k.at, k.len);
  return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()).slice(0, meta.NX * meta.NY);
}
loadCbd(meta, grid.slice(0), buildings, null);
const houses = S.houses, gpu = await createGpuSolver();
window.__result = [];
for (const year of (q.get("year") || "2022").split(",")) {
  const p = CBD_PRESETS.find(x => x.n === EVENTS.find(e => e.year === +year).preset);
  const change = { valves: q.has("valves") ? q.get("valves") === "1" : null, peak: +(q.get("peak") || 0) };
  if (q.has("wall")) {                               // &wall=i0,j0,i1,j1&height=2: a straight wall between two cells (more, with ; between)
    const cells = [];
    for (const w of q.get("wall").split(";")) {
      const [i0, j0, i1, j1] = w.split(",").map(Number), n = Math.max(Math.abs(i1 - i0), Math.abs(j1 - j0)) || 1;
      for (let k = 0; k <= n; k++) cells.push(Math.round(j0 + (j1 - j0) * k / n) * meta.NX + Math.round(i0 + (i1 - i0) * k / n));
    }
    change.wall = { cells, height: +(q.get("height") || 2) };
  }
  const r = setupFlood({ meta, grid, drains, event: gauge.events[year], valves: p.valves }, change);
  S.houses = houses;
  const N = S.NX * S.NY, codes = new Uint8Array(N), wet = [], land = [];
  const res = await runFlood({ end: r.end, gpu, slice: +(q.get("slice") || 14), onFrame() {
    let nl = 0;
    for (let c = 0; c < N; c++) { const d = depthCode(S.h[c]); if (d > codes[c]) codes[c] = d; if (S.kind[c] !== KIND.CHANNEL && S.kind[c] !== KIND.BUILDING && S.h[c] > 0.05) nl++; }
    wet.push(houses.filter(houseWet).length); land.push(nl * 25 / 1e4);
  } });
  const ms = miles.events[year], real = doorDepths(houses, await realPeak(year), DEPTH), now = doorDepths(houses, codes, DEPTH), c = compareDoors(real, now);
  const worst = (a, b) => a.reduce((m, v, k) => Math.max(m, Math.abs(v - (b[k] ?? v))), 0);
  let big = 0; for (let k = 0; k < real.length; k++) big = Math.max(big, Math.abs(real[k] - now[k]));
  const o = { year, change: { ...change, wall: q.get("wall") }, frames: wet.length, recorded: ms.frames, steps: res.steps, seconds: +(res.ms / 1000).toFixed(1), msAStep: +(res.ms / res.steps).toFixed(3),
    mostWet: [Math.max(...ms.wet), Math.max(...wet)], mostLandHa: [Math.max(...ms.land) / 10, +Math.max(...land).toFixed(1)], frameWetOff: worst(wet, ms.wet), frameLandOff: +worst(land, ms.land.map(v => v / 10)).toFixed(2),
    everWet: [c.real, c.now], keptDry: c.dry.length, newlyWet: c.wet.length, close: c.close.length, less: c.less.length, more: c.more.length, biggestDoorChange: +big.toFixed(3) };
  const at = k => { const c = houses[k].ring[0]; return [c % S.NX, (c / S.NX) | 0, +real[k].toFixed(2), +now[k].toFixed(2)].join(" "); };
  o.dryAt = c.dry.map(at); o.lessAt = c.less.map(at); o.wetAt = c.wet.map(at);   // a cell by each building, its deepest water then and now
  window.__result.push(o); log(JSON.stringify(o, null, 1));
}
document.title = "done";
