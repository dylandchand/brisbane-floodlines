// Frame profiling, off unless the page has ?prof (or ?bench, which turns it on). It keeps:
//   frame gaps      the time between frames (rAF to rAF), as recorded by main.js
//   sections        time spent in each part of main.js's frame loop (lap() between them), in a ring buffer
//   builds          TSL node graphs built (renderer._nodes) and render pipelines created (the backend), with what
//                   asked for them and how long the JS side took; the GPU's own compile shows up as a frame gap
//   draws           draw calls and triangles per frame (renderer.info, reset by hand once a frame)
// `profReport()` (also window.__prof) prints a summary; `profMark()` starts a new segment for the benchmark.
import { renderer, params } from "./engine.js";

export const PROF = params.has("prof") || params.has("bench");

const N = 4096;
const gaps = new Float32Array(N); let gi = 0, gn = 0;
const sect = new Map();          // name → { ring: Float32Array, i, n, sum, max }
let t = 0, frameN = 0, drawCalls = 0, tris = 0, hooked = false;
const builds = [];               // { f: frame, kind: "nodes" | "pipeline" | "program", ms, what }
// Frames over 33 ms: the time each part of the loop took in them, and what was built.
export const slow = [];
let cur = {};
// Segments: the benchmark marks the start of each part; each collects its own gaps and builds.
let seg = null;
export const segments = [];

const what = ro => {
  const o = ro.object, m = ro.material;
  let name = o?.name || "", p = o?.parent;
  while (!name && p) { name = p.name || ""; p = p.parent; }
  const ctx = ro.context, target = ctx?.textures ? `rt${ctx.textures.length}${ctx.isCubeRenderTarget ? "cube" : ""}` : "canvas";
  return `${name || o?.type || "?"}|${m?.name || m?.type || "?"}${m?.isShadowPassMaterial || ro.material?.name === "shadow" ? "|shadow" : ""}|${target}`;
};

// Wrap the node manager's and the backend's builders once the renderer exists.
function hook() {
  if (hooked || !renderer) return;
  hooked = true;
  const nodes = renderer._nodes, getForRender = nodes.getForRender.bind(nodes);
  nodes.getForRender = (ro, y) => {
    const before = nodes.get(ro).nodeBuilderState, size = nodes.nodeBuilderCache.size, t0 = performance.now();
    const r = getForRender(ro, y);
    if (before === undefined && (nodes.nodeBuilderCache.size !== size || (r && !r.then && performance.now() - t0 > 1))) note("nodes", performance.now() - t0, ro);
    return r;
  };
  const be = renderer.backend, crp = be.createRenderPipeline.bind(be);
  be.createRenderPipeline = (ro, promises) => { const t0 = performance.now(); const r = crp(ro, promises); note(promises ? "pipeline-async" : "pipeline", performance.now() - t0, ro); return r; };
  const cp = be.createProgram.bind(be);
  be.createProgram = st => { const t0 = performance.now(); const r = cp(st); note("program", performance.now() - t0, null, st.stage + " " + (st.name || "")); return r; };
  // Uploads: buffers created or written and textures sent, in bytes and JS time, per frame (a big upload stalls
  // the frame that draws it).
  const up = (name, tex) => {
    const f = be[name]?.bind(be); if (!f) return;
    be[name] = (a, o) => {
      const src = a?.data?.isInterleavedBuffer ? a.data : a;      // an interleaved buffer carries its own ranges
      const arr = tex ? a?.image?.data : src?.array, rs = src?.updateRanges;
      let b = tex ? (arr?.byteLength || (a?.image?.width || 0) * (a?.image?.height || 0) * 4) : arr?.byteLength || 0;
      if (!tex && name === "updateAttribute" && rs?.length) b = rs.reduce((s, r) => s + r.count, 0) * (arr?.BYTES_PER_ELEMENT || 4);
      const t0 = performance.now(), r = f(a, o);
      upMs += performance.now() - t0; upB += b;
      return r;
    };
  };
  for (const n of ["createAttribute", "createIndexAttribute", "updateAttribute"]) up(n, false);
  up("updateTexture", true);
  renderer.info.autoReset = false;
}
let upB = 0, upMs = 0;
function note(kind, ms, ro, label) {
  const b = { f: frameN, t: performance.now(), kind, ms, what: label || (ro ? what(ro) : "") };
  // Why a material was built again: its render object's keys (material and geometry; lights, environment, fog).
  if (ro && kind === "nodes") try { b.key = [ro.getMaterialCacheKey().length, ro.getDynamicCacheKey(), ro.lightsNode?.getCacheKey(true), ro.context?.id, ro.camera?.id]; } catch {}
  if (builds.length < 20000) builds.push(b);
  if (seg) seg.builds.push(b);
}

// Waiting for frames (the benchmark): resolves after the next frame is drawn, whoever drew it.
let waiters = [];
export const nextFrame = () => { wakeDriver(); return new Promise(r => waiters.push(r)); };

// A background page gets few or no animation frames, so with ?prof a driver takes over once none has come for
// half a second: frames back to back, yielding between them. Each gap is then that frame's own CPU time (TSL
// builds and pipeline creation included); a background page's GPU queue reports done only about once a second,
// so the GPU's share (and a pipeline's compile on the GPU) can't be timed there: the driver waits for the GPU
// every 20 frames and leaves that wait out. The real loop resumes when frames come steadily again. Gaps measured
// this way are flagged in the report; count the pipelines and builds there instead.
let tickFn = null, lastRaf = performance.now(), driving = false, excluded = 0;
export let driven = 0;
// A page coming back to the front gets frames again; a background page gets one now and then (a screenshot), which
// mustn't stop the driver, so it hands back only after a steady run of them.
const hits = [];
export function rafSeen() {
  const now = performance.now();
  hits.push(now); if (hits.length > 6) hits.shift();
  if (hits.length === 6 && now - hits[0] < 400) lastRaf = now;
  return !driving;
}
// ?drive: the driver draws every frame from the start, page shown or not, so runs on different code in one sitting
// are measured the same way (a hidden page's own frames come and go, and the run mixes the two otherwise).
const FORCE = PROF && params.has("drive");
// The driver runs only while someone is measuring: for the first three minutes after load, and for three minutes
// after anything asks for figures or frames (__prof's calls, nextFrame, the benchmark). A hidden ?prof page left
// open otherwise drew the whole city back to back for as long as it stayed open, and every such page (the side
// sessions' panes) took the GPU from the tab being looked at, which stuttered more the more of them there were
// (21 Dec 2026). A screenshot of a hidden page still draws its one frame.
const LEASE = 180e3;
let leaseTo = performance.now() + LEASE;
export const wakeDriver = () => { leaseTo = Math.max(leaseTo, performance.now() + LEASE); };
const leased = () => performance.now() < leaseTo;
export function profLoop(fn) {
  tickFn = fn;
  if (PROF) setInterval(() => { if (!driving && leased() && (FORCE || performance.now() - lastRaf > 500)) drive(); }, 250);
}
const ch = new MessageChannel(), yielders = [];
ch.port1.onmessage = () => yielders.shift()?.();
const yieldNow = () => new Promise(r => { yielders.push(r); ch.port2.postMessage(0); });
// three advances its node frame (what passes such as the scene pass and AO run once per) on its own animation-frame
// tick; frames drawn without one (the driver; the shader warm-up's extra frame) move it on themselves, or the scene
// pass isn't drawn again.
export function newFrame() {
  const nf = renderer?._nodes?.nodeFrame;
  if (nf) { nf.update(); renderer.info.frame = nf.frameId; }
}
// The gap across a hand-over (the driver starting after half a second without frames, or the page's own frames
// taking over) is waiting, not work: it isn't counted (handovers).
let handover = false;
export let handovers = 0;
async function drive() {
  driving = true; handover = true;
  while ((FORCE || performance.now() - lastRaf > 300) && leased()) {
    newFrame();                  // three's own frame clock moves on animation frames only
    tickFn(performance.now());
    if (++driven % 20 === 0) {
      const t0 = performance.now(), dev = renderer.backend.device;
      if (dev) await dev.queue.onSubmittedWorkDone(); else renderer.backend.gl?.finish();
      excluded += performance.now() - t0;
    }
    const t0 = performance.now(); await yieldNow(); excluded += performance.now() - t0;
  }
  driving = false; handover = true;
}

const slowMin = () => { let k = 0; for (let i = 1; i < slow.length; i++) if (slow[i].ms < slow[k].ms) k = i; return k; };
const slowPut = e => { if (slow.length < 200) slow.push(e); else slow[slowMin()] = e; };
// Called by main.js at the top of each frame with the gap since the last one (ms).
export function profFrame(gapMs) {
  if (!PROF) return;
  hook();
  gapMs -= excluded; excluded = 0;
  if (handover) { handover = false; handovers++; cur = {}; upB = 0; upMs = 0; frameN++; t = performance.now(); return; }
  // The gap ends the frame before: if it was slow, keep what that frame spent its time on.
  // The 200 slowest (a page held to 30 fps makes every frame 33 ms).
  if (gapMs > 33.4 && (slow.length < 200 || gapMs > slow[slowMin()].ms)) slowPut({ f: frameN, ms: gapMs, laps: cur, upMB: +(upB / 1e6).toFixed(2), upMs: +upMs.toFixed(1), builds: builds.filter(b => b.f === frameN).map(b => `${b.kind} ${b.what} ${b.ms.toFixed(1)}`) });
  if (seg) { seg.upMB += upB / 1e6; seg.upMax = Math.max(seg.upMax, upB / 1e6); }
  cur = {}; upB = 0; upMs = 0;
  frameN++;
  gaps[gi] = gapMs; gi = (gi + 1) % N; gn = Math.min(N, gn + 1);
  if (seg) seg.gaps.push(gapMs);
  t = performance.now();
}
// Between two parts of the frame loop: the time since the last lap goes to `name`.
export function lap(name) {
  if (!PROF) return;
  const now = performance.now(), ms = now - t; t = now;
  cur[name] = +ms.toFixed(2);
  let s = sect.get(name);
  if (!s) sect.set(name, s = { ring: new Float32Array(600), i: 0, n: 0, max: 0 });
  s.ring[s.i] = ms; s.i = (s.i + 1) % 600; s.n = Math.min(600, s.n + 1); if (ms > s.max) s.max = ms;
}
// After the frame is drawn: draw calls and triangles over every pass of this frame.
export function profDrawn() {
  if (!PROF || !renderer) return;
  const w = waiters; waiters = []; for (const r of w) r();
  const r = renderer.info.render;
  drawCalls = r.drawCalls; tris = r.triangles;
  if (seg) { seg.draws = Math.max(seg.draws, drawCalls); seg.tris = Math.max(seg.tris, tris); }
  renderer.info.reset();
}

export const frameNo = () => frameN;

// For console checks (__prof.passes(frames)): triangles and draw calls a frame, averaged over the next few frames
// (the far shadow map is redrawn every third), by pass (the target each draw went to, and its camera) and by object
// within each pass, largest first. Objects are named by their own name, else their parent's, else material/geometry.
const objName = o => o.name || (o.parent?.name ? o.parent.name + (o.isInstancedMesh ? "*" : "") : "") ||
  `${o.isInstancedMesh ? "inst " : ""}${o.material?.name || o.material?.type || "?"}/${o.geometry?.type || "?"}`;
export function passes(frames = 3) {
  return new Promise(done => {
    const info = renderer.info, upd = info.update, P = new Map();
    info.update = function (o, count, inst) {
      const rt = renderer.getRenderTarget(), cam = renderer._currentRenderContext?.camera;
      const pass = `${cam?.name || cam?.type || "?"} ${rt ? `${rt.width}×${rt.height}${rt.isCubeRenderTarget ? " cube" : ""}${rt.texture?.name ? " " + rt.texture.name : ""}` : "screen"}`;
      let p = P.get(pass); if (!p) P.set(pass, p = { tris: 0, calls: 0, objs: new Map() });
      const t = (inst || 1) * count / 3, n = objName(o);
      p.tris += t; p.calls++;
      const e = p.objs.get(n) || { tris: 0, calls: 0 }; e.tris += t; e.calls++; p.objs.set(n, e);
      return upd.call(this, o, count, inst);
    };
    let left = frames;
    const tick = () => {
      if (--left > 0) return waiters.push(tick);
      info.update = upd;
      const M = x => +(x / frames / 1e6).toFixed(3), C = x => +(x / frames).toFixed(1);
      const out = [...P].filter(([, p]) => p.tris > 0).sort((a, b) => b[1].tris - a[1].tris).map(([k, p]) => ({ pass: k, M: M(p.tris), calls: C(p.calls),
        top: [...p.objs].sort((a, b) => b[1].tris - a[1].tris).slice(0, 16).map(([n, e]) => `${n} ${M(e.tris)}/${C(e.calls)}`) }));
      const all = [...P.values()];
      out.total = { M: M(all.reduce((s, p) => s + p.tris, 0)), calls: C(all.reduce((s, p) => s + p.calls, 0)) };
      done(out);
    };
    waiters.push(tick);
  });
}
export const pipelineCount = () => renderer?._pipelines?.caches?.size ?? 0;

const q = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : 0;
export function gapStats(list) {
  const a = Float32Array.from(list).sort();
  return { n: a.length, median: q(a, 0.5), p90: q(a, 0.9), p99: q(a, 0.99), max: a.length ? a[a.length - 1] : 0, over33: a.filter(x => x > 33.4).length, over50: a.filter(x => x > 50).length };
}
const f1 = x => x.toFixed(1);
const gapLine = s => `${s.n} frames, median ${f1(s.median)} ms, p90 ${f1(s.p90)}, p99 ${f1(s.p99)}, max ${f1(s.max)}, ${s.over33} over 33 ms, ${s.over50} over 50 ms`;

// Start a benchmark segment (null ends the current one).
export function profMark(name) {
  if (seg) { seg.pipelinesAfter = pipelineCount(); segments.push(seg); }
  seg = name ? { name, gaps: [], builds: [], draws: 0, tris: 0, upMB: 0, upMax: 0, pipelinesBefore: pipelineCount() } : null;
}

const buildSum = list => {
  const k = {}; for (const b of list) { const e = k[b.kind] || (k[b.kind] = { n: 0, ms: 0 }); e.n++; e.ms += b.ms; }
  return Object.entries(k).map(([n, e]) => `${e.n} ${n} (${f1(e.ms)} ms JS)`).join(", ") || "none";
};

// One block of text: overall gaps, sections, draws, builds; then each benchmark segment.
export function profReport(log = true) {
  const all = [];
  for (let k = 0; k < gn; k++) all.push(gaps[(gi - gn + k + N) % N]);
  const lines = [`Frames (last ${gn}): ${gapLine(gapStats(all))}${driven ? ` (${driven} frames driven back to back in a background page: each gap is that frame's CPU time only; ${handovers} gaps across a hand-over between the driver and the page's own frames left out)` : ""}`, `Pipelines: ${pipelineCount()}; draw calls ${drawCalls}, triangles ${(tris / 1e6).toFixed(2)} M (last frame, all passes)`];
  const ss = [...sect.entries()].map(([n, s]) => { const a = Array.from(s.ring.subarray(0, s.n)); return { n, mean: a.reduce((x, y) => x + y, 0) / Math.max(1, a.length), max: Math.max(...a) }; });
  ss.sort((a, b) => b.mean - a.mean);
  lines.push("Sections (mean / max ms over the last 600 frames): " + ss.map(s => `${s.n} ${s.mean.toFixed(2)}/${s.max.toFixed(1)}`).join(", "));
  lines.push("Builds since load: " + buildSum(builds));
  for (const s of segments) {
    lines.push(`- ${s.name}: ${gapLine(gapStats(s.gaps))}; pipelines +${s.pipelinesAfter - s.pipelinesBefore}; builds ${buildSum(s.builds)}; up to ${s.draws} draws, ${(s.tris / 1e6).toFixed(2)} M triangles; uploads ${f1(s.upMB)} MB (most in a frame ${f1(s.upMax)})`);
  }
  const text = lines.join("\n");
  if (log) console.log(text);
  return text;
}
// The builds behind the slowest frames: which objects asked for new shaders (for finding what to warm up).
export function profBuilds(filter) { return builds.filter(b => !filter || b.what.includes(filter) || b.kind === filter); }
// Any of these from the console renews the driver's lease (see LEASE).
const woken = f => (...a) => { wakeDriver(); return f(...a); };
if (PROF) Object.assign(window, { __prof: { report: woken(profReport), passes: woken(passes), nextFrame, frameNo: woken(frameNo), builds: woken(profBuilds), segments, gapStats, slow, wake: wakeDriver } });
