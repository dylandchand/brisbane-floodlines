// Records the three historic CBD events for the page to play back (src/sim/replay.js): each runs as
// npm run test:record runs it (tools/cbd/run-record.mjs, with the same checks and scores), saving the water,
// cell velocities and drain levels every 10 simulated minutes into public/data/cbd/replay-<year>.bin.
// Run: npm run cbd:record (2022 and 2011 about 30–40 minutes each, 1974 about an hour); name events to record
// only those (npm run cbd:record -- 2011). What-if scenarios (SCENARIOS in terrain.js) record by key
// (npm run cbd:record -- 2022-sea80) into replay-<key>.bin, or all of them with "whatif".
import fs from "fs";
import zlib from "zlib";
import { S, cellVelocities, budget, freeVolume } from "../../src/sim/solver.js";
import { EVENTS } from "../../src/sim/validate.js";
import { replayWriter } from "../../src/sim/replay.js";
import { SCENARIOS } from "../../src/sim/terrain.js";
import { runEvent, inputs } from "./run-record.mjs";

const EVERY = 600, args = process.argv.slice(2), only = args.map(Number).filter(Boolean);
const jobs = [
  ...EVENTS.filter(ev => args.length ? only.includes(ev.year) : true).map(ev => ({ ev, key: String(ev.year), rise: 0 })),
  ...SCENARIOS.filter(s => args.includes(s.key) || args.includes("whatif")).map(s => ({ ev: EVENTS.find(e => e.year === s.year), key: s.key, rise: s.rise, scenario: s })),
];
const gzip = b => new Uint8Array(zlib.gzipSync(b, { level: 9 }));
let failed = false;
for (const { ev, key, rise, scenario } of jobs) {
  let w = null;
  const { failed: bad, replay: r } = runEvent(ev, {
    every: EVERY, rise,
    onFrame() {
      if (!w) {
        const held = new Uint8Array(S.NX * S.NY);
        for (const c of S.held) held[c] = 1;
        w = replayWriter({ n: S.NX * S.NY, nn: S.drains.nn, held });
      }
      const D = S.drains, b = budget();
      w.add(S.h, cellVelocities(), D.H, { stage: +S.stage.toFixed(3), toRiver: Math.round(D.toRiver), toSurface: Math.round(D.toSurface), fromSurface: Math.round(D.fromSurface),
        land: Math.round(freeVolume()), river: Math.round(b.river), error: +b.error.toFixed(2),
        ...(S.slope ? { up: +S.slope[0].toFixed(4), down: +S.slope[1].toFixed(4) } : {}) });
    },
  });
  if (bad) failed = true;
  const g = inputs.gauge.events[ev.year], m = inputs.meta;
  const file = w.encode({
    tile: "cbd", NX: S.NX, NY: S.NY, DX: S.DX, crs: m.crs, origin: m.origin,
    event: ev.year, gauge: g.gauge, via: g.via, clock0: r.clock0, step: EVERY, peak: r.peak, peakLevel: r.peakLevel,
    valves: S.drains.valves, made: new Date().toISOString().slice(0, 10),
    ...(scenario ? { key, scenario: scenario.name, rise } : {}),
  }, gzip);
  const out = new URL(`../../public/data/cbd/replay-${key}.bin`, import.meta.url);
  fs.writeFileSync(out, file);
  console.log(`  recorded ${w.count} frames, ${(file.length / 1e6).toFixed(2)} MB → public/data/cbd/replay-${key}.bin`);
}
console.log(failed ? "\nFAILED (recordings written anyway)" : "\nAll recordings made.");
process.exit(failed ? 1 : 0);
