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
export const boot = { steps: [], work: [], gaps: [], files: [], errors: [], done: null, ua: navigator.userAgent };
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

// The first flood is ready (the card has gone): stop watching a little later, so the first frames after count too.
// ?bootreport: still not ready after two minutes, send what there is (where it got stuck).
if (params.get("bootreport")) setTimeout(() => { if (!boot.done) { boot.stuck = step; fetch(`http://127.0.0.1:${params.get("bootreport")}/`, { method: "POST", body: JSON.stringify(boot) }).catch(() => {}); } }, 120000);
export function bootDone() {
  if (boot.done) return;
  boot.done = Math.round(performance.now());
  bootStep("ready");
  // The summary waits for street level's shaders (world/warmup.js, after the first view) or a minute and a half.
  const t1 = performance.now();
  const wait = setInterval(() => {
    if (boot.warmRest == null && performance.now() - t1 < 90000) return;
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
  const port = params.get("bootreport");
  if (port) fetch(`http://127.0.0.1:${port}/`, { method: "POST", body: JSON.stringify(boot) }).catch(() => {});
}
export const bootOrigin = T0;
