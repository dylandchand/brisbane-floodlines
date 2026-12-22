// "Try it" whole-flood runs (src/sim/wholeflood.js, wetstep.js) in Node: the step that skips dry ground must give the
// solver's own depths bit for bit, at four moments of the 2011 flood; a wall must hold water back; the river's peak
// must move by what was asked and nothing else. Run: node tests/tryit-test.mjs (about 25 s; the
// four moments can run side by side: node tests/tryit-test.mjs 0, … 1, … 2, … 3).
// node tests/tryit-test.mjs full 2011: a whole flood with nothing changed on the CPU, every frame against the recording
// (5 to 10 minutes a flood; run floods side by side).
import fs from "fs"; import zlib from "zlib";
import { S, step, stepDt, loadState, recordLevel } from "../src/sim/solver.js";
import { setupFlood, runFlood, reshapePeak, compareDoors } from "../src/sim/wholeflood.js";
import { wetStepper } from "../src/sim/wetstep.js";
import { gaugeReplay, CBD_PRESETS } from "../src/sim/terrain.js";
import { openReplay, DEPTH, depthCode } from "../src/sim/replay.js";

const D = new URL("../public/data/cbd/", import.meta.url), read = f => JSON.parse(fs.readFileSync(new URL(f, D)));
const bin = fs.readFileSync(new URL("grid.bin", D)), gauge = read("gauge.json");
const files = { meta: read("meta.json"), grid: bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length), drains: read("drains.json"), event: gauge.events[2011], valves: false };
let failed = false;
const check = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed = true; };

if (process.argv[2] === "full") { await full(process.argv[3] || "2011"); console.log(failed ? "\nFAILED" : "\nAll good."); process.exit(failed ? 1 : 0); }
async function full(year) {
  const p = CBD_PRESETS.find(x => x.n.endsWith(year)), r = await openReplay(fs.readFileSync(new URL(`replay-${year}.bin`, D)), b => new Uint8Array(zlib.gunzipSync(b)), 2);
  const run = setupFlood({ ...files, event: gauge.events[year], valves: p.valves }, {}), took = [];
  let k = 0, off = 0, most = 0, frames = [];
  const res = await runFlood({ end: run.end, onFrame() { const d = new Uint8Array(r.cells.length); r.cells.forEach((c, i) => { d[i] = depthCode(S.h[c]); }); frames.push(d); took.push(performance.now()); } });
  for (; k < frames.length; k++) { await r.ready(k); const d = r.frame(k).d; for (let i = 0; i < d.length; i++) { const e = Math.abs(d[i] - frames[k][i]); if (e) off++; if (e > most) most = e; } }
  check(frames.length === r.header.frames && !off, `${year} whole on the CPU, nothing changed: ${frames.length} of ${r.header.frames} frames, ${off} depth codes differ (by up to ${most}); ${res.steps} steps, ${(res.ms / 6e4).toFixed(1)} min, ${(res.ms / res.steps).toFixed(2)} ms a step`);
}

const rep = await openReplay(fs.readFileSync(new URL("replay-2011.bin", D)), b => new Uint8Array(zlib.gunzipSync(b)), 2);
const STEPS = 700, only = process.argv[2];
for (const [k, change, what] of [[24, {}, "early"], [100, {}, "rising"], [178, { valves: true }, "at the peak, valves shut"], [178, { wall: { cells: [], height: 2 }, peak: 0.3 }, "at the peak, river 0.3 m higher, a wall"]].filter((_, n) => only === undefined || n === +only)) {
  if (change.wall) { const i = 220; for (let j = 150; j < 200; j++) change.wall.cells.push(j * 400 + i); }
  setupFlood(files, change);
  await rep.ready(k);
  const fr = rep.frame(k), h = new Float32Array(S.NX * S.NY);
  rep.cells.forEach((c, i) => { h[c] = DEPTH[fr.d[i]]; });
  const drains = { H: Float32Array.from(fr.H, v => v / 100) }, start = () => { loadState({ h, time: k * 600, drains }); S.hmax = 5; };
  start();
  let t = performance.now(); for (let n = 0; n < STEPS; n++) step(stepDt());
  const a = S.h.slice(), qx = S.qx.slice(), ta = performance.now() - t, time = S.time, Ha = S.drains.H.slice();
  start();
  const w = wetStepper();
  t = performance.now(); for (let n = 0; n < STEPS; n++) w.step(stepDt());
  const tb = performance.now() - t; w.settle();
  let off = 0, qOff = 0, pOff = 0;
  for (let c = 0; c < a.length; c++) if (a[c] !== S.h[c]) off++;
  for (let f = 0; f < qx.length; f++) if (qx[f] !== S.qx[f]) qOff++;
  for (let n = 0; n < Ha.length; n++) if (Ha[n] !== S.drains.H[n]) pOff++;
  check(!off && !qOff && !pOff && time === S.time, `${what}: ${STEPS} steps the same to the bit (${off} depths, ${qOff} flows, ${pOff} pipe levels differ); ${(ta / STEPS).toFixed(2)} → ${(tb / STEPS).toFixed(2)} ms a step`);
}

for (const [year, e] of Object.entries(gauge.events)) for (const by of [-0.5, 0.5]) {
  const r = gaugeReplay(e), s = reshapePeak(r, by);
  check(Math.abs(Math.max(...s.levels) - r.peakLevel - by) < 1e-4 && recordLevel(s, 0) === recordLevel(r, 0) && s.peak === r.peak, `${year}: a peak ${by} m keeps its start and its hour`);
}
const c = compareDoors([0.5, 0.16, 0, 0.8, 0], [0, 0.14, 0.4, 0.5, 0]);
check(c.real === 3 && c.now === 2 && c.dry.join() === "0" && c.wet.join() === "2" && c.close.join() === "1" && c.less.join() === "3", "buildings sorted into kept dry, newly wet, too close to call and shallower");
console.log(failed ? "\nFAILED" : "\nAll good."); process.exit(failed ? 1 : 0);
