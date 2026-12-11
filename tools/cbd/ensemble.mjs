// Uncertainty runs: each historic CBD event re-run with one uncertain input moved at a time, low then high, to
// see how far the peak water moves and which input matters most. Each run is the gauge-record run that
// tools/cbd/record.mjs records (tools/cbd/run-record.mjs, same checks and scores), with the input changed in its
// setup hook, and writes to data-raw/cbd/ensemble/ (gitignored):
//   <year>-<variant>.bin   deepest water per cell over the run, Uint16 cm
//   <year>-<variant>.json  inputs, score against Council's map, land and buildings wet at the most, checks
// Variants (VARIANTS): base; the river's slope ×0.7 and ×1.3 (the profile from the flood study's gauge peaks,
// a straight line where the real river steps at bends); gully grates 25% and 75% blocked (50% by default, a
// design allowance); Manning n 0.025 and 0.05 (0.035, one value for streets, parks and yards alike); and the
// Margaret Street valves the other way from the preset (whether they held in a flood isn't recorded).
// Run: node tools/cbd/ensemble.mjs [years] [variants] [--jobs N]. With one year and one variant it runs that
// run here; otherwise it runs each as its own process, N at a time (default 8), logging to <year>-<variant>.log.
// About 35–60 minutes a run depending on how many share the machine. Then npm run cbd:spread.
import fs from "fs";
import { spawn } from "child_process";
import { fileURLToPath } from "url";
import { S, KIND, houseWet } from "../../src/sim/solver.js";
import { setBlockage, BLOCK_KERB } from "../../src/sim/drains.js";
import { EVENTS, score } from "../../src/sim/validate.js";

export const VARIANTS = {
  base:         { what: "as recorded" },
  "slope-lo":   { what: "river slope ×0.7", slope: 0.7 },
  "slope-hi":   { what: "river slope ×1.3", slope: 1.3 },
  "grate-lo":   { what: "grates 25% blocked", grate: 0.25 },
  "grate-hi":   { what: "grates 75% blocked", grate: 0.75 },
  "rough-lo":   { what: "Manning n 0.025", n: 0.025 },
  "rough-hi":   { what: "Manning n 0.05", n: 0.05 },
  valves:       { what: "valves the other way", flip: true },
};
export const YEARS = [2022, 2011];
export const OUT = new URL("../../data-raw/cbd/ensemble/", import.meta.url);

const args = process.argv.slice(2), jobsAt = args.indexOf("--jobs");
const jobsN = jobsAt >= 0 ? +args[jobsAt + 1] : 8;
const rest = jobsAt < 0 ? args : args.filter((a, i) => i !== jobsAt && i !== jobsAt + 1);
const years = rest.map(Number).filter(Boolean), names = rest.filter(a => VARIANTS[a]);
const bad = rest.filter(a => !Number(a) && !VARIANTS[a]);
if (bad.length) { console.error(`Unknown: ${bad.join(", ")}. Variants: ${Object.keys(VARIANTS).join(", ")}`); process.exit(2); }
const runs = [];
for (const y of years.length ? years : YEARS) for (const v of names.length ? names : Object.keys(VARIANTS)) runs.push([y, v]);
// A run started by the pool must be exactly one run: never let a child start a pool of its own.
if (process.env.ENSEMBLE_CHILD && runs.length !== 1) { console.error(`ensemble child given ${runs.length} runs: ${args.join(" ")}`); process.exit(3); }
fs.mkdirSync(OUT, { recursive: true });

if (runs.length === 1) {
  const [year, name] = runs[0], v = VARIANTS[name], ev = EVENTS.find(e => e.year === year);
  const { runEvent } = await import("./run-record.mjs");
  const t0 = Date.now();
  console.log(`${year} ${name}: ${v.what}`);
  const { failed, peak, worst } = runEvent(ev, {
    setup(p, r) {
      if (process.env.ENSEMBLE_SMOKE) r.end = 600;   // ten simulated minutes, to check the run and its output
      if (v.slope) { const p0 = S.profile; S.profile = s => { const [u, d] = p0(s); return [u * v.slope, d * v.slope]; }; }
      if (v.grate != null) setBlockage(S.drains, v.grate, BLOCK_KERB);
      if (v.n) S.manning = v.n;
      if (v.flip) S.drains.valves = !p.valves;
    },
  });
  const cm = new Uint16Array(peak.length);
  for (let c = 0; c < peak.length; c++) cm[c] = Math.min(65535, Math.round(peak[c] * 100));
  const wet = new Uint8Array(peak.length);
  let land = 0;
  for (let c = 0; c < peak.length; c++) {
    wet[c] = peak[c] > 0.05 ? 1 : 0;
    if (wet[c] && S.kind[c] !== KIND.CHANNEL && S.kind[c] !== KIND.BUILDING) land++;
  }
  const h = S.h; S.h = peak;                      // houseWet reads S.h: count against the deepest water
  const buildings = S.houses.filter(houseWet).length;
  S.h = h;
  const m = score(wet, ev);
  const base = `${year}-${name}`;
  fs.writeFileSync(new URL(base + ".bin", OUT), new Uint8Array(cm.buffer));
  fs.writeFileSync(new URL(base + ".json", OUT), JSON.stringify({
    year, variant: name, what: v.what, valves: S.drains.valves, manning: S.manning,
    csi: +m.csi.toFixed(3), bias: +m.bias.toFixed(3), hits: +m.hits.toFixed(2), misses: +m.misses.toFixed(2), falseAlarms: +m.falseAlarms.toFixed(2),
    landHa: +(land * S.DX * S.DX / 1e4).toFixed(2), buildings, worst: +worst.toFixed(3), failed, minutes: +((Date.now() - t0) / 60000).toFixed(1),
  }, null, 1));
  console.log(`  wrote data-raw/cbd/ensemble/${base}.bin and .json: CSI ${m.csi.toFixed(2)}, ${buildings} buildings wet at the most`);
  process.exit(failed ? 1 : 0);
} else {
  const me = fileURLToPath(import.meta.url), queue = [...runs];
  let live = 0, done = 0;
  const next = () => {
    while (live < jobsN && queue.length) {
      const [y, v] = queue.shift(), log = fs.openSync(new URL(`${y}-${v}.log`, OUT), "w");
      live++;
      const t0 = Date.now();
      spawn(process.execPath, [me, String(y), v], { stdio: ["ignore", log, log], env: { ...process.env, ENSEMBLE_CHILD: "1" } }).on("exit", code => {
        live--; done++;
        console.log(`${new Date().toTimeString().slice(0, 5)}  ${y} ${v}: ${code ? "FAILED" : "done"} in ${((Date.now() - t0) / 60000).toFixed(0)} min (${done}/${runs.length})`);
        if (done === runs.length) console.log("All runs finished.");
        next();
      });
    }
  };
  console.log(`${runs.length} runs, ${jobsN} at a time → data-raw/cbd/ensemble/`);
  next();
}
