// Timing the first load. Always on and cheap: each step of the boot is marked (performance.mark "boot:<name>"),
// synchronous pieces of work are timed (bootTime), and frame gaps over 50 ms are kept with the step they fell in,
// since a long gap is the page frozen (no frame drawn, no input handled). Works in every browser: Firefox has no
// "longtask" observer, so the gaps come from requestAnimationFrame.
//   ?boot              prints the timeline to the console once the first flood is ready
//   ?bootreport=PORT   also POSTs it as JSON to http://127.0.0.1:PORT/ (a throwaway local receiver, for runs in a
//                      browser whose console can't be read)
// window.__boot holds it in any case.
const T0 = performance.timeOrigin;
const params = new URLSearchParams(location.search);
// ?bootreport only from a page served locally (the dev server or vite preview), and only to a numbered port: on the
// live site a link carrying it would have visitors' browsers post to their own machines.
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
const reportPort = LOCAL && /^\d{2,5}$/.test(params.get("bootreport") || "") ? params.get("bootreport") : null;
export const boot = { steps: [], work: [], gaps: [], files: [], errors: [], done: null, ua: navigator.userAgent, cpuMs: 0, renderMs: 0 };
// Console errors and warnings go into the report too (three's shader and pipeline errors among them), so a
// browser that can't be inspected (?bootreport) still says what went wrong.
for (const k of ["error", "warn"]) {
  const orig = console[k].bind(console);
  console[k] = (...a) => { if (boot.errors.length < 40 && !String(a[0]).includes("already non-indexed")) boot.errors.push([k, Math.round(performance.now()), a.map(x => String(x?.message ?? x)).join(" ").slice(0, 4000)]); orig(...a); };
}
addEventListener("error", e => boot.errors.length < 40 && boot.errors.push(["uncaught", Math.round(performance.now()), String(e.message).slice(0, 600)]));
addEventListener("unhandledrejection", e => boot.errors.length < 40 && boot.errors.push(["rejection", Math.round(performance.now()), String(e.reason?.message ?? e.reason).slice(0, 600)]));
if (typeof window !== "undefined") window.__boot = boot;

let step = "script", last = performance.now(), watching = true;
export function bootStep(name) {
  step = name;
  performance.mark("boot:" + name);
  boot.steps.push([name, Math.round(performance.now())]);
}
// Time a synchronous piece of the boot (returns what fn returns).
export function bootTime(name, fn) {
  const t0 = performance.now();
  try { return fn(); } finally { boot.work.push([name, Math.round(t0), Math.round(performance.now() - t0)]); }
}
// The same for work done in pieces (world/pace.js): when it began, and the time its pieces took.
export const bootWork = (name, t0, ms) => { boot.work.push([name, Math.round(t0), Math.round(ms)]); };
export function bootFile(name, bytes) { boot.files.push([name, Math.round(performance.now()), bytes]); }

let stepAt = step;   // the step the last frame was drawn in: a gap belongs to it, not to the step it ended in
function watch(now) {
  const gap = now - last;
  if (gap > 50 && !document.hidden) boot.gaps.push([Math.round(last), Math.round(gap), stepAt + (stepAt !== step ? " → " + step : "")]);
  last = now; stepAt = step;
  if (watching) requestAnimationFrame(watch);
}
requestAnimationFrame(watch);
// The main thread itself: a timer every 50 ms. A frame gap with timers still ticking is the GPU (shader compiles in
// the browser's GPU process) holding frames back, not this page's script.
boot.js = [];
let lastT = performance.now();
const tick = setInterval(() => {
  const now = performance.now();
  if (now - lastT > 250 && !document.hidden) boot.js.push([Math.round(lastT), Math.round(now - lastT), step]);
  lastT = now;
  if (!watching) clearInterval(tick);
}, 50);

// ?boot on a phone: a line at the top, updated twice a second by a timer, so a screenshot of a page that seems frozen
// says which part stopped. Seconds since load, frames drawn in the last second (0 with the seconds still moving: the
// page's script runs but nothing is drawn, the GPU held up), the step, the engine, the last error. If the seconds
// stop too, the page's script itself is stuck. A lost WebGL context is caught here too.
if (params.has("boot") && typeof document !== "undefined") {
  let frames = 0, lost = "";
  const count = () => { frames++; requestAnimationFrame(count); };
  requestAnimationFrame(count);
  addEventListener("webglcontextlost", () => { lost = "WebGL context lost"; boot.errors.push(["lost", Math.round(performance.now()), lost]); }, true);
  const line = document.createElement("div");
  line.style.cssText = "position:fixed;left:6px;right:6px;top:calc(6px + env(safe-area-inset-top));z-index:100;pointer-events:none;background:#000c;color:#ff0;font:11px/1.35 ui-monospace,monospace;padding:3px 6px;border-radius:6px;white-space:pre-wrap";
  let prev = 0;
  setInterval(() => {
    if (!line.isConnected) document.body?.append(line);
    const fps = (frames - prev) * 2; prev = frames;
    const eng = boot.steps.find(s => s[0].startsWith("engine started"))?.[0].slice(16) ?? "";
    const err = boot.errors.filter(e => e[0] !== "warn").at(-1);
    line.textContent = `${(performance.now() / 1000).toFixed(1)} s · ${fps} fps · ${step}${boot.done ? " (ready)" : ""} · ${eng}${boot.level ? " " + boot.level : ""}${lost ? " · " + lost : ""}`
      + (boot.cpuMs ? `\ncpu ${boot.cpuMs.toFixed(1)} ms (render ${boot.renderMs.toFixed(1)}) · ${boot.draws ?? "?"} draws · ${boot.tris ?? "?"} M tris · px ${boot.pr ?? "?"}${boot.resting ? " · resting" : ""}` : "")
      + (boot.costs ? `\n${boot.costs}` : "")
      + (err ? `\n${err[0]} at ${(err[1] / 1000).toFixed(0)} s: ${err[2].slice(0, 160)}` : "");
  }, 500);
}

// The first flood is ready (the card has gone): stop watching a little later, so the first frames after count too.
// ?bootreport: still not ready after two minutes, send what there is (where it got stuck).
if (reportPort) setTimeout(() => { if (!boot.done) { boot.stuck = step; fetch(`http://127.0.0.1:${reportPort}/`, { method: "POST", body: JSON.stringify(boot) }).catch(() => {}); } }, 120000);
export function bootDone() {
  if (boot.done) return;
  boot.done = Math.round(performance.now());
  bootStep("ready");
  // The summary waits for street level's shaders (world/warmup.js, after the first view) or a minute and a half.
  const t1 = performance.now();
  const wait = setInterval(() => {
    if (boot.warmRest == null && !boot.restSkipped && performance.now() - t1 < 90000) return;
    clearInterval(wait);
    // ?bootfacade: then the full facade's compile too (world/warmup.js), as coming near the ground would start it.
    if (params.has("bootfacade") && window.__warmFacade) setTimeout(() => window.__warmFacade().then(() => setTimeout(report, 2000)), 2000);
    else setTimeout(report, 2000);
  }, 500);
}
function report() {
  watching = false;
  const pre = boot.gaps.filter(g => g[0] <= boot.done), post = boot.gaps.filter(g => g[0] > boot.done);
  const longest = a => a.reduce((m, g) => Math.max(m, g[1]), 0);
  boot.summary = { ready: boot.done, longestFreeze: longest(pre), over500: pre.filter(g => g[1] > 500).length, over100: pre.filter(g => g[1] > 100).length,
    streetLevel: boot.warmRest == null ? null : boot.steps.find(s => s[0] === "street level ready")?.[1], facade: boot.warmFacade ?? null, afterReadyLongest: longest(post), afterReadyOver500: post.filter(g => g[1] > 500).length };
  if (params.has("boot")) {
    console.info(`Boot: ready at ${boot.done} ms; longest freeze ${longest(pre)} ms, after ready ${longest(post)} ms`);
    console.table(boot.work.map(([n, t, ms]) => ({ work: n, at: t, ms })));
    console.table(boot.gaps.map(([t, ms, s]) => ({ at: t, ms, step: s })));
  }
  if (window.__prof) boot.builds = window.__prof.builds().map(b => [Math.round(b.t), Math.round(b.ms), b.kind, b.what]);
  if (params.has("boot")) showCard();
  if (reportPort) fetch(`http://127.0.0.1:${reportPort}/`, { method: "POST", body: JSON.stringify(boot) }).catch(() => {});
}
export const bootOrigin = T0;

// The loading video (ui/loader.js): every frame it presents, by requestVideoFrameCallback (its metadata says when the
// frame reached the screen and how many have, so a frame presented while this page's script was busy still counts).
// A stall is a stretch with no new video frame on screen over 100 ms, kept with the step it fell in; `slip` is how far
// the clip's own clock fell behind the wall clock (frames the decoder or compositor never delivered on time).
boot.video = null;
export function bootVideo(v) {
  if (!v.requestVideoFrameCallback || boot.video) return;
  const V = boot.video = { start: Math.round(performance.now()), stalls: [], frames: 0, slip: 0, dropped: 0, end: null };
  let lastT = null, lastN = 0, t0 = null, m0 = null, mStart = 0;
  V.played = 0;   // seconds of clip played in earlier loops
  const each = (now, md) => {
    if (V.end != null) return;
    if (lastT != null && md.presentedFrames - lastN <= 1 && md.presentationTime - lastT > 100 && !document.hidden && !v.paused)
      V.stalls.push([Math.round(lastT), Math.round(md.presentationTime - lastT), step]);
    if (t0 == null || md.mediaTime < m0) { if (t0 != null) V.played += m0 - mStart; t0 = t0 ?? md.presentationTime; mStart = md.mediaTime; }
    m0 = md.mediaTime;
    lastT = md.presentationTime; lastN = md.presentedFrames; V.frames = md.presentedFrames;
    V.wall = Math.round(md.presentationTime - t0); V.media = Math.round((V.played + m0 - mStart) * 1000);
    v.requestVideoFrameCallback(each);
  };
  v.requestVideoFrameCallback(each);
}
// The stage has gone: sum up (the longest stall and the total time without new frames, before the city was ready).
export function bootVideoEnd(v) {
  const V = boot.video;
  if (!V || V.end != null) return;
  V.end = Math.round(performance.now());
  V.dropped = v.getVideoPlaybackQuality?.().droppedVideoFrames ?? null;
  V.longest = V.stalls.reduce((m, s) => Math.max(m, s[1]), 0);
  V.stalled = V.stalls.reduce((m, s) => m + s[1], 0);
  V.slip = (V.wall ?? 0) - (V.media ?? 0);
  if (params.has("boot")) console.info(`Loading video: ${V.frames} frames over ${V.wall} ms, longest stall ${V.longest} ms, ${V.stalls.length} stalls (${V.stalled} ms), dropped ${V.dropped}`);
}

// ?boot on a phone: the console can't be read there, so the figures that matter go on a card over the map (tap to close).
function showCard() {
  const S = boot.summary, V = boot.video, sec = ms => (ms / 1000).toFixed(1) + " s";
  const pre = boot.gaps.filter(g => g[0] <= boot.done).sort((a, b) => b[1] - a[1])[0];
  const file = boot.files.find(f => f[0] === "flight"), first = boot.files.find(f => f[0] === "flight: first frame");
  const vs = V ? [...V.stalls].sort((a, b) => b[1] - a[1]) : [];
  const lines = [
    `Ready ${sec(S.ready)} · ${boot.steps.find(s => s[0].startsWith("engine started"))?.[0].slice(16) ?? ""}`,
    `Longest page freeze ${sec(S.longestFreeze)}${pre ? " (" + pre[2] + ")" : ""}; over 0.5 s: ${S.over500}`,
    !V ? "Video: none" + (file ? "" : " (not fetched)")
      : `Video: file in ${file ? sec(file[1]) : "?"}, on screen ${first ? sec(first[1]) : "?"}, ${V.frames} frames`,
    V && `Video stalls over 0.1 s: ${vs.length}, ${sec(vs.reduce((m, s) => m + s[1], 0))} in all` + (vs[0] ? `; longest ${sec(vs[0][1])} (${vs[0][2]})` : ""),
    V && vs.length > 1 && `then ${vs.slice(1, 4).map(s => sec(s[1]) + " (" + s[2] + ")").join(", ")}`,
    V && `Clip behind the clock ${sec(V.slip ?? 0)}, dropped frames ${V.dropped ?? "?"}`,
    boot.errors.some(e => e[0] !== "warn") && `Errors: ${boot.errors.filter(e => e[0] !== "warn").length}`,
  ].filter(Boolean);
  const d = document.createElement("div");
  d.style.cssText = "position:fixed;left:8px;right:8px;top:calc(48px + env(safe-area-inset-top));z-index:99;background:#13242ef0;color:#fff;font:12px/1.45 system-ui,sans-serif;padding:10px 12px;border-radius:10px;white-space:pre-wrap";
  d.textContent = lines.join("\n") + "\n(tap to close)";
  d.onclick = () => d.remove();
  document.body.append(d);
}
