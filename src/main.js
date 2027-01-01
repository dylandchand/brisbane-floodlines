// The 3D city (start.js asks for it): start the renderer, sky and controls, then run the frame loop. The solver runs in a worker;
// each frame asks it for more simulated time and draws the latest depths it has sent back.
import { bootStep, bootTime, boot } from "./render/boot.js";
import { initEngine, render, backendName, currentFps, renderLevel, settings, camera, controls, scene, isLite, quality, pauseAuto, frameWork, splitOpening, drawHold, judgeFrom } from "./render/engine.js";
import { walker, swooping, stride } from "./camera/walk.js";
import { initSky, setClock, setShadowFocus, mapShadowHalf, setMapView, setWeather, driftClouds } from "./render/sky.js";
import { updateWeather, drawnRain, drawn } from "./world/weather.js";
import { placeMirror, setSiltView } from "./water/surface.js";
import { apart, wetDue } from "./water/field.js";
import { updateRiver } from "./water/river.js";
import { updateDrift } from "./water/drift.js";
import { begin as beginFlotsam, end as endFlotsam } from "./water/flotsam.js";
import { updateBackdrop } from "./world/backdrop.js";
import { updateProbe } from "./render/probe.js";
import { updateWake } from "./water/wake.js";
import { S } from "./sim/solver.js";
import { sim } from "./sim/client.js";
import { updateHands } from "./world/clockhands.js";
import * as world from "./world/index.js";
import { decideLook } from "./look/block.js";
import { setTrafficClock } from "./world/traffic.js";
import { setPeopleClock, setFlood } from "./world/people.js";
import { app, initUI, readouts, sampleProbe, applyPaint, setPlaying, onTap, prefetchCbd } from "./ui/panels.js";
import { initInspect, inspect, updateInspect } from "./ui/inspect.js";
import { updateNote } from "./ui/note.js";
import { initPlaces } from "./ui/places.js";
import { initWhatIf } from "./ui/whatif.js";
import { initBeside } from "./ui/beside.js";
import { initTimeline, updateTimeline } from "./ui/timeline.js";
import { initHud, updateHud } from "./ui/hud.js";
import { initWalkHud, updateWalkHud } from "./ui/walkhud.js";
import { initWatch, updateWatch } from "./ui/watch.js";
import { initDry, updateDry } from "./ui/dry.js";
import { initTour, updateTour } from "./ui/tour.js";
import { initSettings, updateSettings } from "./ui/settings.js";
import { initLabels, updateLabels } from "./ui/labels.js";
import { initFloodLines, updateFloodLines } from "./ui/floodlines.js";
import { initBubble, updateBubble } from "./ui/bubble.js";
import { initExplain, updateExplain } from "./ui/explain.js";
import { initScorecard, trackFrame } from "./ui/scorecard.js";
import { applyStoredMode, initMode, updateMode } from "./ui/mode.js";
import { readShare, initShare, updateShare } from "./ui/share.js";
import { startLoading, stage, finishLoading, loading, showDetail, stageShowing } from "./ui/loader.js";
import { warmStreet, facadeReady, restRunning, streetReady } from "./world/warmup.js";
import { front } from "./front/state.js";
import { updatePrepare, streetPart, wantStreet } from "./world/prepare.js";
import { setFacadeDetail, facadeDetail } from "./world/city.js";
import { initArrival, updateArrival, arriving } from "./ui/arrival.js";
import { profFrame, lap, profDrawn, profLoop, rafSeen } from "./render/prof.js";
import "./render/costs.js";             // ?costs: what each part of the scene costs a frame, on this device
import "./ui/bench.js";              // ?prof or ?bench: __bench() runs the stutter benchmark (?bench runs it at once)

const view = document.getElementById("view"), perf = document.getElementById("perf");
// ?film=<name> on the dev server: a scripted film rendered frame by frame (film/film.js); left out of builds.
const film = import.meta.env.DEV && new URLSearchParams(location.search).has("film") ? await import("./film/film.js") : null;
film?.prepare();

const tryit = new URLSearchParams(location.search).has("tryit") ? await import("./ui/tryit.js") : null;   // ?tryit: change a flood and run it again
bootStep("modules loaded");
readShare();         // a shared link: which flood, when and from where
applyStoredMode();   // simple or full view, before the panel fills in
startLoading();
prefetchCbd();       // the CBD's files download while the 3D view starts

try {
  await initEngine(view);
  decideLook();                            // the street look (look/block.js): before any material is built
  bootStep("engine started: " + backendName());
  world.preloadGround();
  initArrival();
  initShare();
  stage("Fetching the ground, buildings and drains", "engine");
  initSky();
  await initUI();
  bootStep("UI ready");
  initHud();
  initWalkHud();
  initWatch();
  initDry();
  initTour();
  initSettings();
  initLabels();
  initFloodLines();
  initBubble();
  initScorecard();
  initTimeline();
  initMode();
  initInspect();
  initExplain();
  initPlaces(inspect);
  initWhatIf();
  initBeside();
  onTap(inspect);
  tryit?.initTryIt();
  front.began?.();
} catch (err) {
  finishLoading();
  document.getElementById("status").textContent = "This browser couldn't start the 3D view: " + err.message;
  throw err;
}

// Dev-only handle for poking at the scene from the console (stripped from production builds).
if (import.meta.env.DEV) {
  const engine = await import("./render/engine.js");
  const field = await import("./water/field.js"), { flow } = await import("./sim/client.js");
  const { city } = await import("./world/city.js");
  window.__flood = { ...engine, S, app, world, field, flow, city, river: await import("./water/river.js"),
    sim, walk: await import("./camera/walk.js"), hud: await import("./ui/walkhud.js"), tour: await import("./camera/tour.js") };   // also what tools/views/run.mjs drives
}


let simDone = 0, ticking = false, waterDue = false, owed = 0, toldAt = 0;   // (before the next line: it may hand over a frame at once)
sim.onFrame(done => {
  simDone += done;
  trackFrame();
  sampleProbe();
  if (world.building) return;
  if (ticking) { waterDue = true; return; }
  showWater();
});
function showWater() { waterDue = false; world.updateWater(); world.placePin(app.probe); }
// A flood playing moves its water on 30 times a second at most, and in turns: the recording read in one frame, the water's picture
// made in the next, the wet ground in the one after. All of it in every frame took 9 ms, so on a big screen the page
// managed 50 frames a second while a flood played, and fewer with the map being dragged (30 Dec 2026). The view, the traffic and
// the people still move in every frame. A film steps each frame itself, whole.
const WATER_EVERY = 30;
function playOn(want, now) {
  const turns = !!sim.recording && !film?.film.driving;
  wetDue();
  apart.on = turns;
  if (!turns) { owed = 0; sim.tick(want); return; }
  if (waterDue) showWater();
  owed += want;
  if (now - toldAt < WATER_EVERY) return;
  toldAt = now; ticking = true; sim.tick(owed); ticking = false; owed = 0;
}
// Paused, or jumped to a moment: nothing is left owing, and a jump draws whole.
function restWater() { owed = 0; apart.on = false; if (waterDue) showWater(); wetDue(); }

let last = performance.now(), frames = 0, rateClock = 0;
// Phones (the low tier) draw at most one frame per 12.5 ms: a 120 Hz screen gets 60 frames a second (90 Hz: 45), not
// twice as many, which cost battery and heat for frames a phone's GPU rarely finishes in time anyway.
const MIN_GAP = quality === "low" ? 12.5 : 0;
// Phones rest when nothing moves: with the flood paused, nobody touching the screen, the camera still and not
// walking, a frame every 100 ms instead of every one the screen offers. Redrawing a still picture flat out kept an
// iPhone's GPU busy, so it warmed and iOS dimmed the screen (Dylan, iPhone 15 Pro Max, 19 Dec 2026). The water's
// shimmer, the traffic and the people carry on, more slowly drawn. Any touch, key, wheel or camera move (a flight,
// the tour, the orbit's glide after a swipe) brings full speed back at the next frame; auto quality doesn't judge
// the resting frames.
const IDLE_GAP = 100, AWAKE = 2000;
let lastInput = -1e9, resting = false;
const camWas = new Float64Array(6);
for (const ev of ["pointerdown", "pointermove", "touchstart", "touchmove", "wheel", "keydown"]) addEventListener(ev, e => { if (ev !== "pointermove" || e.buttons) lastInput = performance.now(); }, { capture: true, passive: true });
function cameraMoved() {
  const p = camera.position, t = controls.target, n = [p.x, p.y, p.z, t.x, t.y, t.z];
  let moved = false;
  for (let i = 0; i < 6; i++) { if (Math.abs(n[i] - camWas[i]) > 0.01) moved = true; camWas[i] = n[i]; }
  return moved;
}
// Behind the way in's menu, which covers the whole window, every device rests once street level is in (front/front.js).
const covered = () => front.up && !loading() && !stageShowing() && (quality === "low" || streetReady());
function rest(now) {
  const want = !boot.costing && (covered() || quality === "low" && !loading() && !app.playing && !walker.active && now - lastInput > AWAKE && !moved);
  if (want !== resting) { resting = want; pauseAuto(want); boot.resting = want; }
  return resting;
}
let moved = false, judged = false;
function frame(now) {
  requestAnimationFrame(frame);
  if ((MIN_GAP || front.up || resting) && now - last < (rest(now) ? IDLE_GAP : MIN_GAP)) return;
  if (rafSeen() && !film?.film.driving) tick(now);   // ?prof in a background page, or a film, drives tick() itself
}
function tick(now) {
  const t0 = performance.now();
  const fdt = Math.min(resting ? 0.1 : 0.05, Math.max(0, now - last) / 1000);   // resting frames keep things at their pace
  profFrame(now - last);           // ?prof: frame gaps and time per part of the loop (lap), for render/prof.js
  last = now;
  if (!judged && !stageShowing()) { judged = true; judgeFrom(); }   // auto quality settles in the first seconds
  updatePrepare();                 // the split opening: how busy the page is (world/prepare.js)
  applyPaint();
  // Walking, a recording plays at 1 (or 10) simulated minutes a second, so the water doesn't race past you.
  const speed = sim.recording && document.body.classList.contains("walking") && !walker.directed ? Math.min(app.speed, app.walkSpeed) : app.speed;
  if (app.playing && !app.hold && !sim.dry && !arriving() && fdt > 0) playOn(speed * fdt, now); else restWater();   // held behind the welcome card, while the camera lands and while a normal day shows (ui/dry.js)
  if (app.playing && sim.atEnd) { setPlaying(false); readouts(); }
  lap("sim");
  // The sun of that hour; the fixed daytime sun while the first flood loads (its start is often at night).
  setClock(settings.clock && !app.trying && S.scene === "cbd" && app.replay && !loading() ? app.replay.clock0 + S.time * 1000 : null);
  // The weather of that hour from the record (cloud, rain, haze; drawn only), clear while the first flood loads, as
  // the sun is; otherwise the live model's own rain (the sample suburb), as before.
  // It waits for the loading stage to go (its flight and the opening view behind it are clear), then rolls in: the
  // clock is passed on meanwhile so the change eases instead of jumping.
  { const on = settings.weather && !app.trying && S.scene === "cbd" && app.replay && app.replayYear && !loading(), sky = on && !stageShowing();
    updateWeather(sky ? app.replayYear : null, on ? app.replay.clock0 + S.time * 1000 : null, fdt, sky ? app.replay.clock0 : null);
    setWeather(drawnRain(), drawn.on ? drawn.cloud : null, drawn.haze);
    driftClouds(-drawn.wx, drawn.wz, drawn.wind, fdt); }
  // The map's own light (render/sky.js), by the camera's height: whole from 160 m up, none on foot or low over the streets.
  { const t = walker.active && !walker.flying ? 0 : Math.min(1, Math.max(0, (camera.position.y - 50) / 110)); setMapView(t * t * (3 - 2 * t)); }
  world.updateBounce();                    // the street look's bounced light
  lap("sky");
  setTrafficClock(S.scene === "cbd" && app.replay ? app.replay.clock0 + S.time * 1000 : null);   // how busy the streets are
  setPeopleClock(S.scene === "cbd" && app.replay ? app.replay.clock0 + S.time * 1000 : null);
  setFlood(sim.recording, app.replayKey, app.playing ? speed : 0, sim.dry);                       // what the water does next, for the people in its way
  updateHands(S.scene === "cbd" && app.replay ? app.replay.clock0 + S.time * 1000 : null);       // the city's clocks tell the flood's time
  updateTimeline();
  updateMode();
  updateShare();
  updateArrival(fdt);
  updateWalkHud(fdt);
  updateWatch(fdt);                  // watching the water come at a building's door
  updateDry();                       // See it dry
  lap("ui");
  // The world's own updates wait while the first load builds it a step at a time (world/index.js buildWorldPaced).
  if (!world.building) {
    // Crisp shadows round the walker once landed (the swoop in and out keeps the tile's), centred 60 m ahead; in the
    // map view round what the camera looks at, sized by its distance (none from far out). The lite level keeps the tile's.
    if (isLite()) setShadowFocus(null);
    else if (walker.active && !walker.flying) setShadowFocus(camera.position.x - Math.sin(walker.yaw) * 60, camera.position.z - Math.cos(walker.yaw) * 60);
    else { const half = walker.active ? 0 : mapShadowHalf(camera.position.distanceTo(controls.target)); half ? setShadowFocus(controls.target.x, controls.target.z, half) : setShadowFocus(null); }
    if (walker.active) placeMirror(camera.position.x, camera.position.z, walker.yaw);
    updateProbe(walker.active && !walker.flying && streetPart("probe") ? camera.position : null, fdt);
    updateWake(fdt, walker, walker.active && !walker.flying, scene, stride.steps);   // rings and spray where you wade
    lap("shadow, mirror, probe");
    // Water colour by view: brown at street level (walking, or the camera within 130 m of what it looks at), blue
    // from 190 m: brown seen from higher up read as dirt again, and halfway the two mix to a grey that hides the
    // water, so the band is narrow and the view rarely rests in it.
    // Walking, and through the swoop down and the climb back out, the camera's height stands in for the distance.
    // Settings "Silty river in flood": brown everywhere once the river passes minor flood level (1.7 m at the City gauge).
    { const d = walker.active || swooping() ? camera.position.y : camera.position.distanceTo(controls.target), t = Math.min(1, Math.max(0, (d - 130) / 60));
      setSiltView(settings.silt && S.scene === "cbd" && S.stage > 1.7 ? 1 : 1 - t * t * (3 - 2 * t), fdt); }
    beginFlotsam();
    updateRiver(fdt);                      // the river's drawn current and what floats on it
    updateDrift(fdt, walker.active ? walker : null);   // what floats down the streets round you
    endFlotsam();
    updateBackdrop(camera, fdt, streetPart("near"));   // the land beyond the tile, as the camera comes down to the ground
    lap("water");
    world.updateKerbView(walker.active && !walker.flying);
    lap("traffic view");
    world.updateVehicles();
    lap("traffic");
    world.updatePeople(fdt, walker.active && !walker.flying, walker.active && walker.flying ? walker : null);   // people on the footpaths
    world.updateOwnShadow(fdt);
    world.updateBirds(fdt, walker.active && !walker.flying);
    lap("people");
    // Near the ground the full facade (rooms behind the glass, window reveals, wall grain), once its shader has been
    // compiled after the first view (world/warmup.js); from the map the lite one (world/city.js). Coming near before
    // that starts it now.
    const near = walker.active || swooping() || camera.position.distanceTo(controls.target) < (facadeDetail() ? 650 : 480);
    // Not on phones: there it waits for walking in (ui/panels.js says why).
    if (near && splitOpening()) { if (!facadeReady()) wantStreet(); }
    else if (near && quality !== "low" && !facadeReady() && !restRunning() && !loading()) warmStreet(showDetail).then(() => showDetail(1));
    setFacadeDetail(near && facadeReady());
  }
  updateTour(fdt);
  updateSettings(fdt);
  if (!world.building) { world.updateRain(fdt); world.updatePipes(); }
  lap("tour, rain, pipes");
  const tr = performance.now();
  render(fdt);
  const tAfter = performance.now();
  boot.drawn = (boot.drawn || 0) + 1;
  if (MIN_GAP) moved = cameraMoved();
  boot.renderMs = boot.renderMs * 0.9 + (tAfter - tr) * 0.1;
  lap("render");
  profDrawn();
  // Under the loading stage, while nothing is drawn yet, nobody sees the labels and cards either (0.2 s of the opening, four
  // times that on a slow processor); the frames drawn just before the stage lifts put them in place.
  if (!drawHold.on) {
    updateLabels();
    updateFloodLines(fdt);
    updateBubble();
    updateInspect(fdt);
    updateNote(fdt);
    updateExplain(fdt);
    updateHud();
  }
  lap("labels, cards");
  rateClock += fdt;
  // ?boot's line: the page's own time a frame (the loop, and of it render(): three's work and the GL calls), draw
  // calls and triangles, to tell a phone held up by its CPU from one held up by its GPU.
  const tEnd = performance.now();
  boot.cpuMs = boot.cpuMs * 0.9 + (tEnd - t0) * 0.1;
  frameWork(tEnd - t0);                  // auto quality: how much of the frame was the page's own script
  if (rateClock >= 0.5) { app.rate = app.rate * 0.5 + (simDone / rateClock) * 0.5; simDone = 0; rateClock = 0; }
  if (++frames % 10 === 0 && !drawHold.on) {
    readouts();
    perf.textContent = `${backendName()} · ${renderLevel()} quality${settings.quality === "auto" ? " (auto)" : ""} · ${Math.round(currentFps())} fps${sim.solver === "gpu" ? " · model on the GPU" : ""}`;
  }
}
requestAnimationFrame(frame);
profLoop(tick);
film?.startFilm(tick);
