// The three historic CBD events with the river following its gauge record (public/data/cbd/gauge.json), not
// the quick 1.5 m-an-hour rise of the presets: each from the last reading at or below 2.0 m before the peak to
// 12 hours after it (2022 about 42 h, 2011 about 42 h, 1974 about 66 h of simulated time). Drains and valves
// as each preset sets them. The run, the checks and the scores are in tools/cbd/run-record.mjs, shared with the
// recorder (npm run cbd:record), so the two can't drift apart.
// Run: npm run test:record (2022 and 2011 about 30–40 minutes each, 1974 about an hour); name events to run only those (npm run test:record -- 2011).
import { EVENTS } from "../src/sim/validate.js";
import { runEvent } from "../tools/cbd/run-record.mjs";

const only = process.argv.slice(2).map(Number).filter(Boolean);
let failed = false;
for (const ev of EVENTS) {
  if (only.length && !only.includes(ev.year)) continue;
  if (runEvent(ev).failed) failed = true;
}
console.log(failed ? "\nFAILED" : "\nAll gauge-record runs passed.");
process.exit(failed ? 1 : 0);
