// Records the three historic CBD events for the page to play back (src/sim/replay.js): each runs as
// npm run test:record runs it (tools/cbd/run-record.mjs, with the same checks and scores), saving the water,
// cell velocities and drain levels every 10 simulated minutes into public/data/cbd/replay-<year>.bin.
// Run: npm run cbd:record (2022 and 2011 about 30–40 minutes each, 1974 about an hour); name events to record
// only those (npm run cbd:record -- 2011).
import fs from "fs";
import zlib from "zlib";
import { S, cellVelocities } from "../../src/sim/solver.js";
import { EVENTS } from "../../src/sim/validate.js";
import { replayWriter } from "../../src/sim/replay.js";
import { runEvent, inputs } from "./run-record.mjs";

const EVERY = 600, only = process.argv.slice(2).map(Number).filter(Boolean);
const gzip = b => new Uint8Array(zlib.gzipSync(b, { level: 9 }));
let failed = false;
for (const ev of EVENTS) {
  if (only.length && !only.includes(ev.year)) continue;
  let w = null;
  const { failed: bad, replay: r } = runEvent(ev, {
    every: EVERY,
    onFrame() {
      if (!w) {
        const held = new Uint8Array(S.NX * S.NY);
        for (const c of S.held) held[c] = 1;
        w = replayWriter({ n: S.NX * S.NY, nn: S.drains.nn, held });
      }
      const D = S.drains;
      w.add(S.h, cellVelocities(), D.H, { stage: +S.stage.toFixed(3), toRiver: Math.round(D.toRiver), toSurface: Math.round(D.toSurface), fromSurface: Math.round(D.fromSurface) });
    },
  });
  if (bad) failed = true;
  const g = inputs.gauge.events[ev.year], m = inputs.meta;
  const file = w.encode({
    tile: "cbd", NX: S.NX, NY: S.NY, DX: S.DX, crs: m.crs, origin: m.origin,
    event: ev.year, gauge: g.gauge, via: g.via, clock0: r.clock0, step: EVERY, peak: r.peak, peakLevel: r.peakLevel,
    valves: S.drains.valves, made: new Date().toISOString().slice(0, 10),
  }, gzip);
  const out = new URL(`../../public/data/cbd/replay-${ev.year}.bin`, import.meta.url);
  fs.writeFileSync(out, file);
  console.log(`  recorded ${w.count} frames, ${(file.length / 1e6).toFixed(2)} MB → public/data/cbd/replay-${ev.year}.bin`);
}
console.log(failed ? "\nFAILED (recordings written anyway)" : "\nAll recordings made.");
process.exit(failed ? 1 : 0);
