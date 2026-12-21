// Reads the uncertainty runs (tools/cbd/ensemble.mjs, data-raw/cbd/ensemble/) and reports, per event:
//  - each run's score against Council's map, land and buildings wet, and its checks;
//  - how far each input moves the peak water: the change in deepest water against the base run over open land
//    wet in either (median and 90th percentile), and buildings that change between wet and dry;
//  - each run's water levels at Council's map edges (tools/cbd/levels.mjs), model − Council, median;
//  - the spread across all runs: per cell, deepest water from the lowest to the highest run, summarised over land
//    wet in the base run, and per building at the door (the deepest ring cell), with buildings wet in some runs and
//    dry in others.
// With --write it also writes public/data/cbd/ranges.bin for the inspect card (src/ui/spots.js): "FLRG", Uint32
// header length, header JSON { NX, NY, made, keys: [{ key, runs, at, len }] }, then per event one gzip blob of
// Uint8[N] lowest and Uint8[N] highest deepest-water codes (replay.js DEPTH) over the runs that stand for doubt,
// then (since 21 Dec 2026, `differ` in the key) each run's own code at the cells where the runs differ (lo ≠ hi), in
// cell order: per run in `runs` order, Uint8[differ] of code − lo. Elsewhere every run is lo. So the building card can
// count runs ("water reached this door in 6 of 8 runs") rather than give a range; about 70 KB more than lo and hi.
// Run: npm run cbd:spread [-- --write] (seconds), after the runs finish.
import fs from "fs";
import zlib from "zlib";
import { depthCode } from "../../src/sim/replay.js";
import { S, KIND } from "../../src/sim/solver.js";
import { EVENTS } from "../../src/sim/validate.js";
import { edgeLevels } from "./levels.mjs";
// Not imported from ensemble.mjs: importing it would start a pool of runs.
const OUT = new URL("../../data-raw/cbd/ensemble/", import.meta.url);
// Runs that aren't doubt about what happened, left out of the spread (still listed): the Margaret Street valves
// were fitted after 2011, so shutting them in 2011 is a what-if.
const NOT_DOUBT = { 2011: ["valves"] };
const ORDER = ["base", "slope-lo", "slope-hi", "grate-lo", "grate-hi", "rough-lo", "rough-hi", "valves"];

const q = (a, p) => { if (!a.length) return NaN; const s = Float64Array.from(a).sort(); return s[Math.floor(p * (s.length - 1))]; };
const sg = v => (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(2);
const open = c => S.kind[c] !== KIND.CHANNEL && S.kind[c] !== KIND.BUILDING;
const door = (pk, hs) => { let m = 0; for (const c of hs.ring) m = Math.max(m, pk[c]); return m; };
// Wet at the door: over 0.15 m (houseWet). Depths are stored to the centimetre, so 0.15 m itself could be up to
// 0.155 m; count from 0.16 m so no run counts a building wet that wasn't.
const WET_DOOR = 0.155;

const files = fs.existsSync(OUT) ? fs.readdirSync(OUT) : [], write = process.argv.includes("--write"), blobs = [];
for (const year of [2022, 2011]) {
  const ev = EVENTS.find(e => e.year === year), runs = [];
  for (const v of ORDER) {
    if (!files.includes(`${year}-${v}.json`)) continue;
    const info = JSON.parse(fs.readFileSync(new URL(`${year}-${v}.json`, OUT)));
    const b = fs.readFileSync(new URL(`${year}-${v}.bin`, OUT)), cm = new Uint16Array(b.buffer, b.byteOffset, b.length / 2);
    const pk = new Float32Array(cm.length); for (let c = 0; c < cm.length; c++) pk[c] = cm[c] / 100;
    runs.push({ v, info, pk });
  }
  const B = runs.find(r => r.v === "base");
  console.log(`\n${year}: ${runs.length} of ${ORDER.length} runs found`);
  if (!B) { console.log("  no base run yet"); continue; }

  console.log("  run          input                     CSI    ΔCSI  land ha  bldgs  Δpeak median / p90 (m)  bldgs changed  edge level  check");
  for (const r of runs) {
    const d = [];
    let flipped = 0;
    for (let c = 0; c < r.pk.length; c++) if (open(c) && (r.pk[c] > 0.05 || B.pk[c] > 0.05)) d.push(Math.abs(r.pk[c] - B.pk[c]));
    for (const hs of S.houses) if ((door(r.pk, hs) > WET_DOOR) !== (door(B.pk, hs) > WET_DOOR)) flipped++;
    const e = edgeLevels(ev, c => r.pk[c]).all.map(x => x[0]), i = r.info;
    console.log(`  ${r.v.padEnd(12)} ${i.what.padEnd(24)} ${i.csi.toFixed(2)}  ${sg(i.csi - B.info.csi).padStart(6)}  ${i.landHa.toFixed(1).padStart(6)}  ${String(i.buildings).padStart(5)}  ${q(d, 0.5).toFixed(2).padStart(10)} / ${q(d, 0.9).toFixed(2).padEnd(10)}  ${String(flipped).padStart(12)}  ${sg(q(e, 0.5)).padStart(10)}  ${i.failed ? "FAIL" : "ok"} ${i.worst.toFixed(2)} m, ${i.minutes} min`);
  }

  // Spread across the runs that stand for doubt about this flood.
  const doubt = runs.filter(r => !(NOT_DOUBT[year] || []).includes(r.v));
  const width = [], N = B.pk.length, lo8 = new Uint8Array(N), hi8 = new Uint8Array(N);
  for (let c = 0; c < N; c++) {
    let lo = Infinity, hi = -Infinity;
    for (const r of doubt) { lo = Math.min(lo, r.pk[c]); hi = Math.max(hi, r.pk[c]); }
    lo8[c] = depthCode(lo); hi8[c] = depthCode(hi);
  }
  const codes = doubt.map(r => Uint8Array.from(r.pk, depthCode)), differ = [];
  for (let c = 0; c < N; c++) if (lo8[c] !== hi8[c]) differ.push(c);
  const planes = codes.map(p => Uint8Array.from(differ, c => p[c] - lo8[c]));
  blobs.push({ key: String(year), runs: doubt.map(r => r.v), differ: differ.length, gz: zlib.gzipSync(Buffer.concat([lo8, hi8, ...planes]), { level: 9 }) });
  for (let c = 0; c < N; c++) {
    if (!open(c) || B.pk[c] <= 0.05) continue;
    let lo = Infinity, hi = -Infinity;
    for (const r of doubt) { lo = Math.min(lo, r.pk[c]); hi = Math.max(hi, r.pk[c]); }
    width.push(hi - lo);
  }
  const dw = [];
  let some = 0, all = 0;
  for (const hs of S.houses) {
    const ds = doubt.map(r => door(r.pk, hs)), wet = ds.filter(x => x > WET_DOOR).length;
    if (wet === doubt.length) all++; else if (wet) some++;
    if (door(B.pk, hs) > WET_DOOR) dw.push(Math.max(...ds) - Math.min(...ds));
  }
  console.log(`  Spread over ${doubt.length} runs${doubt.length < runs.length ? ` (not ${runs.filter(r => !doubt.includes(r)).map(r => r.v).join(", ")}: a what-if for this flood)` : ""}, deepest water, highest run − lowest run:`);
  console.log(`    land wet in the base run (${(width.length * S.DX * S.DX / 1e4).toFixed(1)} ha): median ${q(width, 0.5).toFixed(2)} m, 90th percentile ${q(width, 0.9).toFixed(2)} m, over 0.3 m on ${Math.round(100 * width.filter(w => w > 0.3).length / width.length)}%`);
  console.log(`    at the door of buildings wet in the base run (${dw.length}): median ${q(dw, 0.5).toFixed(2)} m, 90th percentile ${q(dw, 0.9).toFixed(2)} m`);
  console.log(`    buildings wet in every run ${all}, in some runs only ${some}`);
}

if (write && blobs.length) {
  let at = 0;
  const keys = blobs.map(b => { const k = { key: b.key, runs: b.runs, differ: b.differ, at, len: b.gz.length }; at += b.gz.length; return k; });
  const head = Buffer.from(JSON.stringify({ NX: S.NX, NY: S.NY, made: new Date().toISOString().slice(0, 10), keys }));
  const len = Buffer.alloc(4); len.writeUInt32LE(head.length);
  const file = Buffer.concat([Buffer.from("FLRG"), len, head, ...blobs.map(b => b.gz)]);
  fs.writeFileSync(new URL("../../public/data/cbd/ranges.bin", import.meta.url), file);
  console.log(`\nwrote public/data/cbd/ranges.bin, ${(file.length / 1024).toFixed(0)} KB (${keys.map(k => `${k.key}: ${k.runs.length} runs`).join(", ")})`);
}
