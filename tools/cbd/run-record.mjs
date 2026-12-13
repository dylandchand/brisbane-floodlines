// Runs one historic CBD event with the river following its gauge record (public/data/cbd/gauge.json), the
// way tests/record-test.mjs checks it and tools/cbd/record.mjs records it: from the last reading at or below
// 2.0 m before the peak to 12 hours after it, drains and valves as the preset sets them. Logs every 3
// simulated hours; checks the run stays finite and that no land stands more than 10 cm above the highest river
// level reached so far (on a falling river, water left in hollows rightly stands above the river beside it; it
// can't stand above where it came from); then scores the peak extent against Council's map and goes pocket by
// pocket through the mapped ground the bathtub can't reach. onFrame(t), if given, is called at t = 0, every
// `every` simulated seconds, and at the end, with S holding that moment's state.
import fs from "fs";
import { S, KIND, step, stepDt, summary, riverLevel, resetWater, budget } from "../../src/sim/solver.js";
import { loadCbd, CBD_PRESETS, gaugeReplay } from "../../src/sim/terrain.js";
import { bathtub, peakTracker, score, peakSurface, patches } from "../../src/sim/validate.js";

const D = new URL("../../public/data/cbd/", import.meta.url);
const read = f => JSON.parse(fs.readFileSync(new URL(f, D)));
export const inputs = { meta: read("meta.json"), buildings: read("buildings.json"), pipes: read("drains.json"), gauge: read("gauge.json") };
const { meta, buildings, pipes, gauge } = inputs;
const bin = fs.readFileSync(new URL("grid.bin", D));
const grid = () => bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length);

const hrs = t => `${t < 0 ? "−" : "+"}${Math.abs(t / 3600).toFixed(1)} h`;
const clock = ms => new Date(ms + 10 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
const f1 = v => v.toFixed(1).padStart(5);
const ha = k => (k * S.DX * S.DX / 1e4).toFixed(2).padStart(5);
const at = c => `(${(c % S.NX) * S.DX}, ${((c / S.NX) | 0) * S.DX})`.padEnd(13);

// Land standing above the highest river level reached so far (m).
function overshoot(top) {
  let mx = 0, at = -1;
  for (let c = 0; c < S.z.length; c++) {
    const k = S.kind[c];
    if (k === KIND.CHANNEL || k === KIND.BUILDING || S.h[c] < 0.01) continue;
    const v = S.z[c] + S.h[c] - top;
    if (v > mx) { mx = v; at = c; }
  }
  return { v: mx, c: at };
}
// What stands at the worst cell: ground, depth, and the nearest drain within 15 m (type, level).
function describe(c) {
  const D = S.drains, x = (c % S.NX + 0.5) * S.DX, y = (((c / S.NX) | 0) + 0.5) * S.DX;
  let best = -1, bd = 15;
  for (let n = 0; n < D.nn; n++) { const d = Math.hypot(D.x[n] - x, D.y[n] - y); if (d < bd) { bd = d; best = n; } }
  const near = best < 0 ? "no drain within 15 m" : `drain ${best} (type ${D.type[best]}) ${bd.toFixed(0)} m away at ${D.H[best].toFixed(2)} m`;
  return `ground ${S.z[c].toFixed(2)} m, depth ${S.h[c].toFixed(2)} m, ${near}`;
}

// rise: a what-if sea-level rise (m) on the whole river (SCENARIOS in terrain.js). setup(preset, replay), if given, runs
// after the preset's settings and before the water is reset (tools/cbd/ensemble.mjs changes inputs there).
// Returns { failed, replay, peak (deepest water per cell), worst }.
export function runEvent(ev, { every = 600, onFrame = null, rise = 0, setup = null } = {}) {
  const p = CBD_PRESETS.find(q => q.n === ev.preset), r = gaugeReplay(gauge.events[ev.year], { rise });
  loadCbd(meta, grid(), buildings, pipes);
  let frameAt = 0;
  S.drains.valves = p.valves; S.target = p.lvl; S.rain = 0; S.record = r; S.rise = rise;
  if (setup) setup(p, r);
  resetWater();
  console.log(`\n${ev.year}${rise ? ` + ${rise} m sea` : ""}: gauge ${gauge.events[ev.year].gauge}, from ${clock(r.clock0)} (${S.stage.toFixed(2)} m, ${hrs(-r.peak)} from the peak) to ${clock(r.clock0 + r.end * 1000)}; valves ${S.drains.valves ? "shut" : "open"}`);
  const t0 = performance.now(), track = peakTracker();
  let steps = 0, top = -Infinity, worst = 0, worstAt = "", nextLog = 0, sMax = -Infinity;
  while (S.time < r.end) {
    if (onFrame && S.time >= frameAt) { onFrame(S.time); frameAt += every; }
    step(stepDt()); steps++;
    // The highest river so far; with the reach gauges' slope it can peak upstream when the City doesn't.
    if (S.slope || S.stage > sMax) { sMax = S.stage; for (const c of S.held) top = Math.max(top, riverLevel(S.stage, c)); }
    if (steps % 20 === 0) track.update();
    if (steps % 50 === 0) {
      const o = overshoot(top);
      if (o.v > worst) { worst = o.v; worstAt = `${at(o.c).trim()} at ${hrs(S.time - r.peak)}, river ${S.stage.toFixed(2)} m, top ${top.toFixed(2)} m: ${describe(o.c)}`; }
    }
    if (S.time >= nextLog) {
      const s = summary(), d = S.drains;
      console.log(`  ${hrs(S.time - r.peak).padStart(7)}  river ${S.stage.toFixed(2)} m  land wet ${f1(s.wetHa)} ha  buildings ${String(s.housesWet).padStart(3)}  river into pipes ${(-d.toRiver / 1000).toFixed(1).padStart(5)}k m³  spilled ${(d.toSurface / 1000).toFixed(1).padStart(5)}k m³  peak-extent CSI ${score(track.wet(), ev).csi.toFixed(2)}`);
      nextLog += 3 * 3600;
    }
  }
  if (onFrame && S.time >= frameAt) onFrame(S.time);
  track.update();
  const s = summary(), ms = (performance.now() - t0) / steps;
  console.log(`  end: ${(S.time / 3600).toFixed(1)} h simulated, ${steps} steps, ${ms.toFixed(2)} ms/step, ${((performance.now() - t0) / 60000).toFixed(1)} min; highest land above the river ${worst.toFixed(2)} m${worstAt && ", " + worstAt}`);
  let failed = false;
  const fail = msg => { failed = true; console.log("  FAIL " + msg); };
  if (s.nan) fail(`${s.nan} NaN cells`);
  if (worst > 0.1) fail(`land water stood ${worst.toFixed(2)} m above the highest river level`);
  // The land's water budget: everything on it came from the river, the drains or the rain (solver.js budget()).
  const b = budget(), k = v => `${(v / 1000).toFixed(1)}k m³`;
  console.log(`  Water budget: from the river ${k(b.river)}, into the drains ${k(b.drains)}, made by the depth clamp ${b.created.toFixed(2)} m³, on the land now ${k(b.stored)}; unexplained ${b.error.toFixed(2)} m³`);
  if (Math.abs(b.error) > 1e-4 * Math.max(1e4, Math.abs(b.river) + Math.abs(b.drains))) fail(`water budget off by ${b.error.toFixed(1)} m³`);
  if (b.created > 1) fail(`the depth clamp made ${b.created.toFixed(1)} m³ of water`);

  const wet = track.wet(), m = score(wet, ev), t = score(bathtub(ev.peak), ev);
  console.log(`  Against Council's map (open land, ha): mapped ${f1(m.mapped)}; model CSI ${m.csi.toFixed(2)}, bias ${m.bias.toFixed(2)}, hits ${f1(m.hits)}, misses ${f1(m.misses)}, false ${f1(m.falseAlarms)}; bathtub CSI ${t.csi.toFixed(2)}`);
  console.log(`  Misses: above the peak ${f1(m.missAbove)}, cut off ${f1(m.missCutOff)}, reachable ${f1(m.missReachable)}`);
  const reach = bathtub(ev.peak), topS = peakSurface(ev.peak), n = S.kind.length, cut = new Uint8Array(n);
  for (let c = 0; c < n; c++) {
    const k = S.kind[c]; if (k === KIND.CHANNEL || k === KIND.BUILDING) continue;
    if ((S.floods[c] & ev.bit) && !reach[c] && S.z0[c] < topS[c]) cut[c] = 1;
  }
  console.log("  Mapped ground the bathtub can't reach, patches of 0.2 ha and more (local m from the NW corner):");
  for (const q of patches(cut, 0.2)) {
    const w = q.filter(c => wet[c]).length;
    console.log(`    ${at(q[0])} ${ha(q.length)} ha, wet in the model ${ha(w)} ha (${String(Math.round(100 * w / q.length)).padStart(3)}%)`);
  }
  return { failed, replay: r, peak: track.peak, worst };
}
