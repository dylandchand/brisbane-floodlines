// Round trip for recordings (src/sim/replay.js): run the first 1.5 hours of the 2022 gauge record on the CBD,
// saving a frame every 10 minutes, write it in chunks of 4 frames (so several chunks and a partial last one),
// read it back, and check every frame's depth, velocity and drain level codes match the quantised originals,
// that peakTo() is the running maximum, and that the per-frame figures survive. Then, if the 2022 recording
// exists (npm run cbd:record), hand its peak moment to the live model, as the page does when you edit during
// playback, and check a minute of live running moves no land cell's water by more than 10 cm (face and pipe
// flows start at rest, and depths come back quantised). About two minutes.
// Run: npm run test:replay
import fs from "fs";
import zlib from "zlib";
import { S, KIND, step, stepDt, resetWater, cellVelocities, loadState } from "../src/sim/solver.js";
import { loadCbd, CBD_PRESETS, gaugeReplay } from "../src/sim/terrain.js";
import { replayWriter, openReplay, depthCode, velCode, DEPTH, WET_MIN } from "../src/sim/replay.js";

const D = new URL("../public/data/cbd/", import.meta.url);
const read = f => JSON.parse(fs.readFileSync(new URL(f, D)));
const bin = fs.readFileSync(new URL("grid.bin", D));
loadCbd(read("meta.json"), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length), read("buildings.json"), read("drains.json"));
const p = CBD_PRESETS.find(q => q.n === "Feb 2022");
S.drains.valves = p.valves; S.rain = 0; S.record = gaugeReplay(read("gauge.json").events[2022]);
resetWater();

const n = S.NX * S.NY, nn = S.drains.nn, held = new Uint8Array(n);
for (const c of S.held) held[c] = 1;
const w = replayWriter({ n, nn, held }), orig = [];
let next = 0;
const t0 = performance.now();
while (S.time <= 5400) {
  if (S.time >= next) {
    const vel = cellVelocities();
    orig.push({ h: S.h.slice(), vel, H: S.drains.H.slice(), stage: +S.stage.toFixed(3) });
    w.add(S.h, vel, S.drains.H, { stage: +S.stage.toFixed(3), toRiver: 1, toSurface: 2, fromSurface: 3 });
    next += 600;
  }
  step(stepDt());
}
const file = w.encode({ tile: "cbd", event: 2022, step: 600 }, b => new Uint8Array(zlib.gzipSync(b)), 4);
console.log(`${orig.length} frames in ${((performance.now() - t0) / 1000).toFixed(0)} s, ${(file.length / 1e3).toFixed(0)} KB`);

const R = await openReplay(file, async b => new Uint8Array(zlib.gunzipSync(b)));
let bad = 0;
const fail = m => { if (bad++ < 10) console.log("  FAIL " + m); };
const { cells } = R, N = cells.length;
// Every non-held cell ever wetter than 5 mm is listed; none of the others ever is.
const listed = new Uint8Array(n); for (const c of cells) listed[c] = 1;
for (let c = 0; c < n; c++) {
  if (held[c] || listed[c]) continue;
  if (orig.some(o => o.h[c] > WET_MIN)) { fail(`cell ${c} wet but not listed`); break; }
}
const peak = new Uint8Array(N);
for (let k = 0; k < orig.length; k++) {
  await R.ready(k);
  const f = R.frame(k), o = orig[k];
  for (let i = 0; i < N; i++) {
    const c = cells[i], dc = depthCode(o.h[c]);
    if (f.d[i] !== dc) { fail(`frame ${k} cell ${c}: depth code ${f.d[i]}, want ${dc}`); break; }
    if (Math.abs(DEPTH[dc] - o.h[c]) > Math.max(0.006, 0.03 * o.h[c])) { fail(`frame ${k} cell ${c}: depth ${DEPTH[dc]} for ${o.h[c]}`); break; }
    const u = dc ? velCode(o.vel[2 * c]) : 0, v = dc ? velCode(o.vel[2 * c + 1]) : 0;
    if (f.u[i] !== u || f.v[i] !== v) { fail(`frame ${k} cell ${c}: velocity ${f.u[i]},${f.v[i]}, want ${u},${v}`); break; }
    if (dc > peak[i]) peak[i] = dc;
  }
  for (let j = 0; j < nn; j++) if (f.H[j] !== Math.round(o.H[j] * 100)) { fail(`frame ${k} node ${j}: ${f.H[j]} cm, want ${Math.round(o.H[j] * 100)}`); break; }
  const pk = R.peakTo(k);
  for (let i = 0; i < N; i++) if (pk[i] !== peak[i]) { fail(`frame ${k}: peakTo differs at ${cells[i]}`); break; }
  if (R.header.stage[k] !== o.stage) fail(`frame ${k}: stage ${R.header.stage[k]}, want ${o.stage}`);
}
// Hand-off from the 2022 recording's peak.
const recFile = new URL("replay-2022.bin", D);
if (fs.existsSync(recFile)) {
  const P = await openReplay(fs.readFileSync(recFile), async b => new Uint8Array(zlib.gunzipSync(b)));
  const H0 = P.header, k = Math.round(H0.peak / H0.step);
  await P.ready(k);
  const f = P.frame(k), h = new Float32Array(n);
  P.cells.forEach((c, i) => { h[c] = DEPTH[f.d[i]]; });
  loadState({ h, time: k * H0.step, drains: { H: Float32Array.from(f.H, v => v / 100), toRiver: H0.toRiver[k], toSurface: H0.toSurface[k], fromSurface: H0.fromSurface[k] } });
  const before = S.h.slice(), t1 = S.time + 60;
  while (S.time < t1) step(stepDt());
  let worst = 0, at = -1;
  for (let c = 0; c < n; c++) {
    if (S.kind[c] === KIND.CHANNEL || S.kind[c] === KIND.BUILDING) continue;
    const dh = Math.abs(S.h[c] - before[c]);
    if (dh > worst) { worst = dh; at = c; }
  }
  console.log(`hand-off at the 2022 peak (stage ${S.stage.toFixed(2)} m): largest change in a live minute ${worst.toFixed(3)} m at (${(at % S.NX) * S.DX}, ${((at / S.NX) | 0) * S.DX})`);
  if (worst > 0.1) fail(`hand-off moved land water ${worst.toFixed(2)} m in a minute`);
} else console.log("no public/data/cbd/replay-2022.bin yet: hand-off check skipped");
if (R.header.frames !== orig.length || R.header.toSurface[0] !== 2) fail("header figures");
if (R.duration !== (orig.length - 1) * 600) fail(`duration ${R.duration}`);
console.log(`${N} dynamic cells, ${R.header.blobs.length - 1} chunks`);
console.log(bad ? `\nFAILED (${bad})` : "\nRecording round trip passed.");
process.exit(bad ? 1 : 0);
