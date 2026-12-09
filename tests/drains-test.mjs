// Headless checks of the stormwater pipe model (src/sim/drains.js) coupled to the surface solver.
// 1. Made-up tiles with a known answer: a pond drains through one gully and pipe to the river; a high river
//    backs up the same pipe and floods the land to the river's level, and no higher; a valve stops it.
// 2. The real CBD network through the Feb 2022 rise: finite, volume balanced to the millilitre, no land
//    surface more than 10 cm above the highest held river level, valved outlets never let the river in, and
//    halving the pipes' sub-step changes the result by little.
// Run: npm run test:drains (about five minutes)
import fs from "fs";
import { S, KIND, step, stepDt, summary, riverLevel } from "../src/sim/solver.js";
import { loadCbd } from "../src/sim/terrain.js";
import { drainVolume } from "../src/sim/drains.js";

let failed = false;
const check = (ok, msg) => { console.log(`  ${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) failed = true; };
const landVol = () => { let v = 0; for (let c = 0; c < S.h.length; c++) if (S.kind[c] !== KIND.CHANNEL) v += S.h[c]; return v * S.DX * S.DX; };
// Water the pipes should hold, from what crossed their boundaries; drainVolume() must match it.
const ledger = D => D.fromSurface - D.toSurface - D.toRiver + D.lost;

// ---------- 1. a made-up tile: 20 × 10 cells at 5 m, land from 2 m, a wall, then the river ----------
// Column 17 is a wall (building cells), 18–19 river. The land falls 0.5% toward one gully at (5, 5), invert
// 0.6 m, which drains by a 600 mm pipe 65 m long to an outlet at (18, 5), invert 0.2 m, discharging to river
// cell (19, 5). (On dead-flat ground the last centimetres of a pond barely move, and a 300 mm pipe passes
// only about 0.1 m³/s under a metre of head: both right, but slow to test.)
function toyTile({ stage, valve }) {
  const NX = 20, NY = 10, DX = 5, n = NX * NY, buf = new ArrayBuffer(n * 4);
  const zcm = new Int16Array(buf, 0, n), kind = new Uint8Array(buf, n * 2, n);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const c = j * NX + i;
    if (i >= 18) { zcm[c] = -200; kind[c] = KIND.CHANNEL; }
    else { zcm[c] = Math.round(200 + 0.5 * DX * Math.hypot(i - 5, j - 5)); kind[c] = i === 17 ? KIND.BUILDING : KIND.GROUND; }
  }
  const drains = {
    nodes: { x: [27.5, 92.5], y: [27.5, 27.5], cell: [5 * NX + 5, 5 * NX + 18], type: [1, 4], invert: [0.6, 0.2], ground: [2, 2],
      levelFrom: [0, 0], river: [-1, 5 * NX + 19], valve: [0, valve ? 1 : 0], grate: [0.54, 0], lintel: [1.2, 0] },
    pipes: { a: [0], b: [1], d: [0.6], w: [0], len: [65], ia: [0.6], ib: [0.2], gully: [0], sized: [1], line: [null] },
  };
  loadCbd({ NX, NY, DX }, buf, null, drains);
  S.start = S.target = S.stage = stage; S.rain = 0;
  for (const c of S.held) S.h[c] = Math.max(0, stage - S.z[c]);
  return S.drains;
}
const run = secs => { const end = S.time + secs; while (S.time < end) step(stepDt()); };

console.log("Made-up tile: a 10 cm pond drains through one gully to a low river (0.5 m)");
{
  const D = toyTile({ stage: 0.5, valve: false });
  for (let c = 0; c < S.h.length; c++) if (S.kind[c] === KIND.GROUND) S.h[c] = 0.1;
  const v0 = landVol();
  run(3 * 3600);
  const v1 = landVol(), dv = drainVolume(D);
  console.log(`  pond ${v0.toFixed(1)} m³ → land ${v1.toFixed(1)} m³, pipes ${dv.toFixed(2)} m³, to river ${D.toRiver.toFixed(1)} m³, lost ${D.lost.toFixed(3)} m³`);
  check(v1 < 0.1 * v0, "the pond drains (less than 10% left after 3 hours)");
  check(Math.abs(v0 - v1 - dv - D.toRiver + D.lost) < 1e-3 * v0, "every cubic metre accounted for: land + pipes + river");
  check(Math.abs(dv - ledger(D)) < 1e-6 * v0, "pipe volume matches the ledger");
}

console.log("Made-up tile: a 3 m river backs up the pipe and floods land at 2–2.3 m");
{
  const D = toyTile({ stage: 3, valve: false });
  let top = 0;
  for (let t = 0; t < 8 * 3600; t += 60) {
    run(60);
    for (let c = 0; c < S.h.length; c++) if (S.kind[c] === KIND.GROUND && S.h[c] > 0) top = Math.max(top, S.z[c] + S.h[c]);
  }
  let lo = Infinity, hi = -Infinity;
  for (let c = 0; c < S.h.length; c++) if (S.kind[c] === KIND.GROUND) { const e = S.z[c] + S.h[c]; lo = Math.min(lo, e); hi = Math.max(hi, e); }
  console.log(`  land surface after 8 h ${lo.toFixed(3)}–${hi.toFixed(3)} m, highest seen ${top.toFixed(3)} m, from river ${(-D.toRiver).toFixed(0)} m³`);
  check(lo > 2.9 && hi < 3.02, "the land fills to the river's level (within 10 cm below, 2 cm above)");
  check(top < 3.05, "it never stands more than 5 cm above the river");
  check(Math.abs(drainVolume(D) - ledger(D)) < 1e-6 * -D.toRiver, "pipe volume matches the ledger");
}

console.log("Made-up tile: the same, with a backflow valve on the outlet");
{
  const D = toyTile({ stage: 3, valve: true });
  run(4 * 3600);
  console.log(`  land ${landVol().toFixed(3)} m³, pipes ${drainVolume(D).toFixed(3)} m³, from river ${(-D.toRiver).toFixed(3)} m³`);
  check(landVol() === 0 && D.toRiver >= 0, "the valve keeps the river out");
}

// ---------- 2. the CBD network through the Feb 2022 rise ----------
const Dd = new URL("../public/data/cbd/", import.meta.url);
const meta = JSON.parse(fs.readFileSync(new URL("meta.json", Dd)));
const bin = fs.readFileSync(new URL("grid.bin", Dd));
const json = JSON.parse(fs.readFileSync(new URL("drains.json", Dd)));
const grid = () => bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length);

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

function cbdRun(label, tweak) {
  loadCbd(meta, grid(), null, json);
  const D = S.drains; tweak?.(D);
  S.target = 3.85; S.rain = 0; S.stage = S.start; S.time = 0;
  const valved = [];
  for (let k = 0; k < D.np; k++) { if (D.valve[D.b[k]]) valved.push([k, -1]); if (D.valve[D.a[k]]) valved.push([k, 1]); }
  const end = ((3.85 - 1) / 1.5 + 1.5) * 3600, t0 = performance.now();
  let steps = 0, over = 0, backflow = 0, worst = 0;
  while (S.time < end) {
    step(stepDt()); steps++;
    for (const [k, s] of valved) if (s * D.Q[k] > 0) backflow++;
    if (steps % 50 === 0) { over = Math.max(over, overshoot()); worst = Math.max(worst, Math.abs(drainVolume(D) - ledger(D))); }
  }
  const s = summary(), ms = (performance.now() - t0) / steps;
  let finite = true; for (let n = 0; n < D.nn; n++) if (!Number.isFinite(D.H[n])) finite = false;
  console.log(`${label}: ${s.wetHa.toFixed(1)} ha land wet, deepest ${s.deepest.toFixed(2)} m; pipes hold ${drainVolume(D).toFixed(0)} m³; ` +
    `gullies took ${D.fromSurface.toFixed(0)} m³ in and gave ${D.toSurface.toFixed(0)} m³ out; river gave ${(-D.toRiver).toFixed(0)} m³; ` +
    `lost ${D.lost.toFixed(2)} m³; sub-step ${D.dtMax.toFixed(3)} s; ${ms.toFixed(2)} ms/step`);
  check(!s.nan && finite, "no NaNs on the surface or in the pipes");
  check(worst < 0.01, `pipe volume matches the ledger (worst ${(worst * 1000).toFixed(2)} litres)`);
  check(D.lost < 10, `water made up where a node ran dry stays small (${D.lost.toFixed(2)} m³)`);
  check(over <= 0.1, `no land surface more than 10 cm above the highest held river level (${over.toFixed(3)} m)`);
  check(!backflow, `valved outlets never let the river in (${valved.length} pipe ends)`);
  return { wet: s.wetHa, fromRiver: -D.toRiver };
}

console.log("Brisbane CBD, Feb 2022 (river to 3.85 m), valves on");
const a = cbdRun("  sub-step as set");
const b = cbdRun("  sub-step halved", D => { D.dtMax /= 2; });
const rel = (x, y) => Math.abs(x - y) / Math.max(1e-9, Math.abs(y));
check(rel(b.wet, a.wet) < 0.03 && rel(b.fromRiver, a.fromRiver) < 0.05,
  `halving the sub-step changes land wet by ${(100 * rel(b.wet, a.wet)).toFixed(1)}% and river inflow by ${(100 * rel(b.fromRiver, a.fromRiver)).toFixed(1)}% (limits 3%, 5%)`);

console.log(failed ? "Some drains checks failed." : "All drains checks passed.");
process.exit(failed ? 1 : 0);
