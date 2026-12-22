// A short GPU benchmark at load, so "auto" quality starts at a level this machine can draw rather than always at
// the best (render/engine.js steps down from there only after seconds of slow frames, and the first flight
// would stutter meanwhile).
//
// Run once, right after the shader warm-up (world/warmup.js), while the loading card still shows: the camera is
// then high over the tile (ui/arrival.js liftOff), about what the opening view draws. Each level from the best
// down is tried: a level is drawn for two frames, then timed over six, and the first whose median is within
// BUDGET is picked (the cheapest if none is; see CAP for a page that answers slowly). Timing:
//   timestamps   the GPU's own time for each frame's render passes, where the device has timestamp queries
//                (WebGPU with the feature; engine.js asks for it and turns it on only while this runs);
//   wall         else the time from drawing a frame until the GPU has done it (onSubmittedWorkDone; WebGL 2:
//                gl.finish), which counts the CPU's encoding too, and any of the page's own frames drawn
//                meanwhile, so it reads high: a safe side to err on, since auto can step back up.
// Skipped on the low tier (phones keep their own start), when a level is set by hand, and in a hidden page (its
// frames are throttled and would read slow; ?gpubench runs it anyway, for checks).
import { renderer, quality, settings, LEVELS, canTime, benchLevel, benchFrame, startLevel, startedForScript, setQuality, pauseAuto, params } from "./engine.js";
import { newFrame } from "./prof.js";

// GPU ms a frame a level may take at the opening view. A 60 Hz frame is 16.7 ms; the flood model's compute,
// the CPU's own work and denser views (walking, close over the CBD: about 1.3× the opening view's cost here)
// share it.
const BUDGET = 9, WARM = 2, FRAMES = 6, MIN = 2;
// CAP: the most it may hold the loading card (ms). In a page the browser throttles (a background tab) waiting for
// the GPU's answers can take seconds; past CAP it stops with what it has: a level timed over MIN frames or more
// counts, and if none was within budget the next level down is taken; if nothing was timed, auto starts at the best
// and steps down by itself if it must.
const CAP = 1500;
// The page's own script a frame (ms) at the best level above which auto starts at lite: past this the frame rate can't reach 40
// whatever the graphics card does, and only lite sheds script (engine.js judgeFrame, BUSY).
const SCRIPT = 22;
let script = [];
const drawn = () => { newFrame(); const t = performance.now(); benchFrame(); script.push(performance.now() - t); };
export const gpuBench = { ran: false, method: null, ms: {}, picked: null, skipped: "" };
if (import.meta.env?.DEV) window.__gpuBench = gpuBench;

const median = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[b.length >> 1] : Infinity; };
const done = () => renderer.backend.device ? renderer.backend.device.queue.onSubmittedWorkDone() : (renderer.backend.gl?.finish(), Promise.resolve());
let deadline = 0;
const LATE = Symbol("late");
// p, or LATE once the deadline has passed.
const inTime = p => Promise.race([p, new Promise(r => setTimeout(() => r(LATE), Math.max(0, deadline - performance.now())))]);

// The level's median ms a frame, or null if the deadline came before MIN frames were timed.
async function timeLevel() {
  for (let i = 0; i < WARM; i++) { newFrame(); benchFrame(); }
  if (await inTime(done()) === LATE) return null;
  const out = [];
  if (canTime && gpuBench.method === "timestamps") {
    const b = renderer.backend;
    b.trackTimestamp = true;
    try {
      drawn();
      if (await inTime(renderer.resolveTimestampsAsync("render")) === LATE) return null;   // starts the pool clean
      for (let i = 0; i < FRAMES; i++) {
        drawn();
        const ms = await inTime(renderer.resolveTimestampsAsync("render"));             // the last frame's passes
        if (ms === LATE) break;
        if (ms > 0) out.push(ms);
      }
    } finally { b.trackTimestamp = params.has("gputime"); }
    if (out.length >= MIN) return median(out);
    if (performance.now() >= deadline) return null;
    gpuBench.method = "wall";                     // no readings: fall back for this and the next levels
  }
  for (let i = 0; i < FRAMES; i++) {
    const t0 = performance.now();
    drawn();
    if (await inTime(done()) === LATE) break;
    out.push(performance.now() - t0);
  }
  return out.length >= MIN ? median(out) : null;
}

export async function benchGpu() {
  if (gpuBench.ran) return gpuBench;
  gpuBench.ran = true;
  const why = quality === "low" ? "low tier" : settings.quality !== "auto" ? `level set to ${settings.quality}` : document.hidden && !params.has("gpubench") ? "page hidden" : "";
  if (why) { gpuBench.skipped = why; return gpuBench; }
  gpuBench.method = canTime ? "timestamps" : "wall";
  const t0 = performance.now();
  deadline = t0 + CAP;
  pauseAuto(true);
  let pick = null, last = -1;
  try {
    for (let k = 0; k < LEVELS.length; k++) {
      benchLevel(LEVELS[k]);
      script = [];
      const ms = await timeLevel(), own = median(script);
      if (k === 0 && script.length >= MIN) { gpuBench.script = +own.toFixed(1); if (own > SCRIPT) { startedForScript(); pick = LEVELS[LEVELS.length - 1]; break; } }
      if (ms === null) { gpuBench.capped = true; break; }
      gpuBench.ms[LEVELS[k]] = +ms.toFixed(2); last = k;
      if (ms <= BUDGET) { pick = LEVELS[k]; break; }
    }
    // None within budget: the next level down from the last one timed (the cheapest if all were); nothing timed: the best.
    if (!pick) pick = last < 0 ? LEVELS[0] : LEVELS[Math.min(LEVELS.length - 1, last + 1)];
  } catch (e) {
    console.warn("GPU benchmark failed; auto quality starts at the best level", e);
    pick = LEVELS[0];
  } finally {
    pauseAuto(false);
    gpuBench.picked = pick;
    startLevel(pick);
    setQuality(settings.quality);                 // auto: the pick; a level chosen meanwhile: that one
  }
  gpuBench.took = Math.round(performance.now() - t0);
  console.info(`GPU benchmark (${gpuBench.method}): ${Object.entries(gpuBench.ms).map(([l, ms]) => `${l} ${ms} ms`).join(", ")}; auto starts at ${pick} (${gpuBench.took} ms)`);
  return gpuBench;
}
