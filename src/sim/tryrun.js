// A "Try it" run from the page's side: starts the worker (flood-worker.js) and gathers its frames into a recording the
// player takes as it takes the downloaded ones (client.js sim.play), except that it grows while it plays.
import { recordLevel } from "./solver.js";
import { gaugeReplay } from "./terrain.js";
import { DEPTH } from "./replay.js";
import { EVERY, reshapePeak } from "./wholeflood.js";

// files: { meta, grid, drains, event, valves }; year; change (wholeflood.js). onFrame(k, codes) after each frame
// arrives, codes being the depth codes over recording.cells; onDone({ ms, steps, solver }); onError(message).
// → { recording, codes (each cell's deepest water so far, full grid), stop() }
export function startRun({ files, year, change, cpu = false, onStart, onFrame, onDone, onError }) {
  const { meta } = files, N = meta.NX * meta.NY, r = reshapePeak(gaugeReplay(files.event), change.peak || 0);
  const F = Math.ceil(r.end / EVERY) + 1, frames = [], codes = new Uint8Array(N), waiting = [];
  let cells = new Uint32Array(0), over = false;
  const at = k => k * EVERY, blank = () => new Array(F).fill(0);
  const header = {
    tile: "cbd", NX: meta.NX, NY: meta.NY, DX: meta.DX, event: year, key: `${year}-tryit`, clock0: r.clock0, step: EVERY, frames: F, chunk: 1,
    peak: r.peak, peakLevel: r.peakLevel, valves: change.valves ?? files.valves, nn: files.drains.nodes.x.length,
    stage: Array.from({ length: F }, (_, k) => recordLevel(r, at(k))), toRiver: blank(), toSurface: blank(), fromSurface: blank(),
  };
  // A frame knows only the cells wet by then; the player reads every frame over all the cells wet so far.
  const padded = new Map();
  const pad = (a, T) => { if (a.length === cells.length) return a; const b = new T(cells.length); b.set(a); return b; };
  function frame(k) {
    const f = frames[k]; if (!f) return null;
    let p = padded.get(k);
    if (p?.d.length !== cells.length) {
      p = { d: pad(f.d, Uint8Array), u: pad(f.u, Int8Array), v: pad(f.v, Int8Array), H: f.H };
      padded.set(k, p); if (padded.size > 4) padded.delete(padded.keys().next().value);
    }
    return p;
  }
  let pk = -1, peak = new Uint8Array(0);            // the deepest codes up to frame pk
  const recording = {
    header, get cells() { return cells; }, duration: at(F - 1),
    // The last moment that can be shown (the player needs the frame after it too, until the run is whole).
    get until() { return frames.length >= F ? at(F - 1) : Math.max(0, at(frames.length - 1) - 1); },
    get got() { return frames.length; },
    frame, prefetch() {}, failure: () => null, chunkFor: frame,
    ready: k => (frames[k] || over ? Promise.resolve(frame(k)) : new Promise(res => waiting.push([k, res]))),
    async series(idx) { const out = new Uint8Array(F * idx.length); frames.forEach((f, k) => idx.forEach((c, a) => { out[k * idx.length + a] = f.d[c] || 0; })); return out; },
    peakTo(k) {
      if (!frames[k]) return null;
      if (k < pk || peak.length !== cells.length) { pk = -1; peak = new Uint8Array(cells.length); }
      while (pk < k) { const d = frames[++pk].d; for (let i = 0; i < d.length; i++) if (d[i] > peak[i]) peak[i] = d[i]; }
      return peak;
    },
  };
  const worker = new Worker(new URL("./flood-worker.js", import.meta.url), { type: "module" });
  const stop = () => { over = true; worker.terminate(); for (const [, res] of waiting.splice(0)) res(null); };
  const fail = m => { if (!over) { stop(); onError(m); } };
  worker.onerror = e => { e.preventDefault?.(); fail(e.message || "the model could not start"); };
  worker.onmessage = ({ data: m }) => {
    if (over) return;
    if (m.type === "start") { frames.length = 0; cells = new Uint32Array(0); codes.fill(0); pk = -1; padded.clear(); onStart?.(m.solver); return; }   // again, when the card failed
    if (m.type === "error") { fail(m.message); return; }
    if (m.type === "done") { over = true; worker.terminate(); onDone({ ms: m.ms, steps: m.steps, solver: m.solver }); return; }
    const k = frames.length;
    if (m.fresh.length) { const all = new Uint32Array(cells.length + m.fresh.length); all.set(cells); all.set(m.fresh, cells.length); cells = all; }
    if (k < F) {
      frames.push({ d: m.d, u: m.u, v: m.v, H: m.H });
      header.toRiver[k] = m.toRiver; header.toSurface[k] = m.toSurface; header.fromSurface[k] = m.fromSurface;
      for (let i = 0; i < m.d.length; i++) if (m.d[i] > codes[cells[i]]) codes[cells[i]] = m.d[i];
      onFrame(k, m.d);
      for (let i = waiting.length - 1; i >= 0; i--) if (waiting[i][0] <= k) waiting.splice(i, 1)[0][1](frame(k));
    }
  };
  worker.postMessage({ files, change, cpu });
  return { recording, codes, stop };
}

// A recording with some cells kept dry: the real flood behind a wall being drawn, whose cells now stand above it.
export function without(rec, cells) {
  if (!cells.length) return rec;
  const hide = new Set(cells), idx = [];
  rec.cells.forEach((c, i) => { if (hide.has(c)) idx.push(i); });
  if (!idx.length) return rec;
  return { ...rec, frame(k) { const f = rec.frame(k); if (!f) return null; const d = f.d.slice(); for (const i of idx) d[i] = 0; return { ...f, d }; } };
}
export { DEPTH };
