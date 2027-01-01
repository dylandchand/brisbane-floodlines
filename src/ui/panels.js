// Model controls and readouts: presets, sliders, playback, tools, probe and sparkline, loading terrain.
// The map furniture around them (drawer, sheet, zoom, compass, file drop) lives in hud.js.
// Model edits go through the worker client (sim); drawing goes through the world facade.
import { clearStops } from "../world/footpath.js";
import { addSeen } from "../world/seen.js";
import { FIRST, firstMoment } from "./firstflood.js";
import { openMoment } from "./storyshots.js";
import { canvas2d } from "../render/canvas2d.js";
import { sunPosition } from "../render/solar.js";
import { S, summary } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { PRESETS, CBD_PRESETS, SAMPLE_NOTE, gaugeReplay, SCENARIOS } from "../sim/terrain.js";
import { readDem, resample } from "../sim/dem-import.js";
import { bathtub } from "../sim/validate.js";
import { controls, renderer, backendName, drawHold, uploadNext, quality, splitOpening, params } from "../render/engine.js";
import { setWeather } from "../render/sky.js";
import { setWeatherRecord } from "../world/weather.js";
import * as world from "../world/index.js";
import { setEvenGround } from "../world/layout.js";
import { setRoadsides, clearRamps } from "../world/ledges.js";
import { carryOn, endAtFronts } from "../world/approaches.js";
import { compareWith, drawScorecard } from "./scorecard.js";
import { EVENTS } from "../sim/validate.js";
import { openReplay } from "../sim/replay.js";
import { fetchTracked, stage, finishLoading, loading, partProgress, showDetail, loadingFlood, streetInLoad, flightStarting } from "./loader.js";
import { bootStep, bootTime, bootDone, boot } from "../render/boot.js";
import { sharedLink, takeSharedTime } from "./share.js";
import { liftOff, arrivalReady } from "./arrival.js";
import { warmFirst, warmedFirst, warmRest, warmCovered, asyncAlways } from "../world/warmup.js";
import { beforeBuild, builtStep, openFirst, prepareStreet, planStreet } from "../world/prepare.js";
import { benchGpu } from "../render/gpubench.js";
import { setPlaces, setAddresses } from "./places.js";
import { setSpots, setRanges, allRanges, spotPeaks, spotsLoaded } from "./spots.js";
import { buildHighwater, FLOODS } from "../world/highwater.js";
import { setDoubt, showDoubt } from "../world/doubt.js";
import { parseRoofShapes, loadRoofPhoto } from "../world/city.js";
import { loadBackdrop } from "../world/backdrop.js";
import { drawBeside } from "./beside.js";
import { DEPTH } from "../sim/replay.js";
import { drawWhatIf, drawCompare } from "./whatif.js";
import { clock12 } from "./when.js";

const $ = id => document.getElementById(id);

// Page state that is not model state.
export const app = {
  playing: true, speed: 300, rate: 0,
  probe: { i: 110, j: 116 }, samples: [], lastSample: 0,
  tool: "look", preset: 1, paintQueue: null, lastPaint: null,
  record: true,               // CBD: event presets play their recording (the gauge-record run) instead of the live model
  replay: null, replayYear: 0, // the gauge record of the recording playing now (gaugeReplay, for the clock), and its event
  replayKey: "",               // the recording playing: "2022", or a what-if's key ("2022-sea80")
  beside: "",                  // the real flood ("2011") whose furthest reach is drawn beside the one playing (ui/beside.js)
  whatif: "",                  // the what-if chosen (a SCENARIOS kind, "sea80"), played in place of each year's real flood that has one
  len: 180,                    // a recording plays the whole flood in this many seconds
  handoff: false,              // an edit took a recording live: the live model carries on from that moment
  hold: false,                 // the first-visit choice (ui/mode.js) is up: the clock waits behind it
  storyFirst: false,           // the visitor chose the story first: the recording opens at its start, where the story begins
  lead: 0,                     // a recording opens this many seconds of playback before its peak (the simple view), or at its start
  milestones: null,            // public/data/cbd/milestones.json: per recording, buildings wet by frame and the moments marked on the timeline
  walkSpeed: 60,               // walking, a recording plays at most this many simulated seconds a second (the walk time bar sets it)
};

// Where a recording opens: its start, or (the simple view) a little before the peak, with water already in the
// streets and the peak soon to come.
// The opening moment: the simple view aims app.lead seconds of playback before the peak, the full view at the
// start. A flood seen first at night reads poorly, so if that moment is after dark (sun under 20°), it moves to
// the nearest moment in daylight, before the peak if there is one (2011 peaked before dawn: the evening before).
const DAYLIGHT = 20 * Math.PI / 180;
export function leadIn(r) {
  if (app.storyFirst) return openMoment(r.header);   // the story's first card (storyshots.js)
  const at = app.lead ? firstMoment(r.header) : null;   // the flood the site opens on (firstflood.js)
  if (at !== null) return at;
  const want = app.lead ? Math.max(0, r.header.peak - app.lead * r.duration / app.len) : 0;
  const day = t => sunPosition(r.header.clock0 + t * 1000).alt > DAYLIGHT;
  if (day(want)) return want;
  let best = want, cost = Infinity;
  for (let t = 0; t <= r.duration; t += 600) {
    const c = Math.abs(t - want) + (t > r.header.peak ? 1e7 : 0);
    if (c < cost && day(t)) { best = t; cost = c; }
  }
  return best;
}
// The first load is over (or has failed over to something else): drop the loading card, let the camera land.
// Files the first view doesn't need wait until it is ready, so they don't share the line with the first flood.
let afterFirst = null, opened = Promise.resolve();
function loaded() {
  // The split opening fetches those now: the flood is in, the line is free, and what reading them costs is still under the stage.
  if (splitOpening() && afterFirst) { const f = afterFirst; afterFirst = null; f(); }
  const gpu = backendName() === "WebGPU", street = streetInLoad() && gpu;
  (splitOpening() ? opened : warmedFirst()).then(() => { bootStep("GPU benchmark"); return benchGpu(); })   // auto quality's starting level, timed while the card still shows
  // Desktop with WebGPU: street level's shaders too, under the stage (ui/loader.js STREET).
  .then(() => { partProgress("shaders", 1); return street ? warmCovered(f => partProgress("street", f)) : partProgress("street", 1); })
  .then(() => splitOpening() ? planStreet() : null)   // ready to be prepared, and a few real frames drawn, before anyone looks
  // A step that fails (a lost GPU device, a shader that won't compile) mustn't keep the loading stage up for good:
  // the page goes on, and anything not warmed compiles when first drawn.
  .catch(e => console.warn("preparing the first view failed:", e))
  .then(() => {
    finishLoading(); arrivalReady(); bootDone();
    if (afterFirst) { const f = afterFirst; afterFirst = null; f(); }
    performance.mark("first-flood");
    // Phones: street level's shaders wait until the visitor walks in (ui/walkhud.js, with its card). Warmed after the
    // first view, about a hundred pipelines compiling on an iPhone left the map frozen after loading (Dylan, iPhone,
    // Firefox and Instagram's browser, 19 Dec 2026); meanwhile anything new is drawn once its pipeline is ready
    // (world/warmup.js asyncAlways). Not on WebGL 2 either: there each large shader stops the page while it links
    // (8 s at a time in Chrome), so it waits until the visitor comes near the ground or walks in (main.js).
    if (splitOpening()) prepareStreet();   // street level, while the map is in use (world/prepare.js)
    else if (quality === "low") { asyncAlways(); boot.restSkipped = true; }
    else if (gpu && !street) setTimeout(() => warmRest(f => showDetail(f)).catch(e => console.warn("street-level warm-up failed:", e)).then(() => showDetail(1)), 1500);
  }).catch(e => console.warn("after the first view:", e));
}

const SAMPLE_EVERY = 60, SAMPLE_COUNT = 180;   // sparkline: one sample a simulated minute, three hours wide
const probeDepth = () => S.h[app.probe.j * S.NX + app.probe.i];

// ---------- probe ----------
function resetSamples() { app.samples = []; app.lastSample = S.time; }

export function sampleProbe() {
  if (S.time < app.lastSample) resetSamples();
  if (S.time - app.lastSample > SAMPLE_EVERY * SAMPLE_COUNT) app.lastSample = S.time - SAMPLE_EVERY;
  while (S.time - app.lastSample >= SAMPLE_EVERY) {
    app.samples.push(probeDepth());
    if (app.samples.length > SAMPLE_COUNT) app.samples.shift();
    app.lastSample += SAMPLE_EVERY;
  }
}

// Sample: start at the house whose door sits lowest. CBD: the open ground nearest the middle that Council
// mapped as flooded in 2022, that the river can reach over the surface, half a metre below the peak.
// DEM: start at the centre.
function findProbe() {
  if (S.scene === "cbd") {
    let best = null, bd = Infinity;
    const reach = bathtub(3.85);
    for (let c = 0; c < S.NX * S.NY; c++) {
      if (!(S.floods[c] & 1) || !reach[c] || S.z0[c] > 3.35 || S.kind[c] === 1 || S.kind[c] === 5) continue;
      const i = c % S.NX, j = (c / S.NX) | 0, d = (i - S.NX / 2) ** 2 + (j - S.NY / 2) ** 2;
      if (d < bd) { bd = d; best = { i, j }; }
    }
    app.probe = best || { i: S.NX >> 1, j: S.NY >> 1 };
    return;
  }
  if (!S.proc) { app.probe = { i: S.NX >> 1, j: S.NY >> 1 }; return; }
  let best = null;
  for (const hs of S.houses) if (!best || S.z[hs.ring[0]] < S.z[best.ring[0]]) best = hs;
  if (best) { const c = best.ring[0]; app.probe = { i: c % S.NX, j: (c / S.NX) | 0 }; }
}

const spark = $("spark");
function drawSpark() {
  const w = spark.clientWidth, h = spark.clientHeight;
  if (!w) return;
  const r = devicePixelRatio || 1;
  spark.width = w * r; spark.height = h * r;
  const x = spark.getContext("2d");
  x.scale(r, r);
  const ink = getComputedStyle(spark).color;
  x.strokeStyle = ink; x.globalAlpha = 0.25;
  x.beginPath(); x.moveTo(0, h - 1); x.lineTo(w, h - 1); x.stroke();
  x.globalAlpha = 1;
  if (app.samples.length < 2) return;
  const mx = Math.max(0.5, ...app.samples);
  x.strokeStyle = "#d6127e"; x.lineWidth = 2;
  x.beginPath();
  app.samples.forEach((s, k) => { const px = k / (SAMPLE_COUNT - 1) * w, py = h - 2 - (s / mx) * (h - 6); k ? x.lineTo(px, py) : x.moveTo(px, py); });
  x.stroke();
  x.fillStyle = ink; x.font = "12px Inter,system-ui,sans-serif"; x.textAlign = "right";
  x.fillText(mx.toFixed(1) + " m", w, 11);
}

// ---------- readouts ----------
const fmtT = t => { const m = Math.floor(t / 60); return Math.floor(m / 60) + ":" + String(m % 60).padStart(2, "0"); };

export function readouts() {
  // A normal day showing (ui/dry.js): the figures stay the flood's, the roofs are painted as the view shows them.
  if (sim.dry) { clockText(); world.updateHouses(); return; }
  const r = summary();
  $("fArea").textContent = r.wetHa.toFixed(1) + " ha";
  $("fDeep").textContent = r.deepest.toFixed(2) + " m";
  if (r.housesTotal) { $("fHouse").textContent = r.housesWet; $("fHouseL").textContent = `of ${r.housesTotal} ${S.scene === "cbd" ? "buildings" : "houses"} with water at the door`; }
  else { $("fHouse").textContent = "–"; $("fHouseL").textContent = "no houses in a bare-earth DEM"; }
  clockText();
  $("rate").textContent = app.playing ? (app.rate > 0 ? Math.round(app.rate) + "× real time" : "starting") : "paused";
  $("lvlO").textContent = (app.replay ? S.stage : S.target).toFixed(app.replay ? 2 : 1) + " m AHD";
  if (app.replay) { $("lvl").value = S.stage; recordNote(); }
  $("stageO").textContent = S.stage.toFixed(2) + " m AHD";
  $("pDepth").textContent = probeDepth().toFixed(2) + " m";
  drainReadout();
  waterReadout();
  world.updateHouses();
  drawSpark();
  drawScorecard();
  drawCompare();
  drawUnsure();
  drawBeside();
}

// The unsure edge (world/doubt.js): offered in the legend while a recording with uncertainty runs plays.
function drawUnsure() {
  const key = S.scene === "cbd" && app.replay ? app.replayKey : "";
  const has = !!allRanges()?.some(r => r.key === key);
  $("keyUnsure").hidden = !has;
  showDoubt(has && $("unsure").checked ? key : "");
}

// ---------- recorded floods (CBD event presets) ----------
// The 2022, 2011 and 1974 presets play a recording of the model run with the river following its gauge record
// (tools/cbd/record.mjs), as a timelapse of the whole flood. The clock shows the real time and date, and how
// far it is from the gauge peak. "Live model" runs the quick rise live instead.
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const local = ms => new Date(ms + 10 * 3600e3);   // Brisbane, UTC+10 all year
const dayTime = clock12;
const dayDate = d => `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`;
const hm = t => { const m = Math.round(t / 60), h = Math.floor(m / 60); return h ? `${h} h ${String(m % 60).padStart(2, "0")} min` : `${m} min`; };
function clockText() {
  const r = app.replay;
  if (!r) { $("clk").textContent = fmtT(S.time); $("clkL").textContent = "into the event"; return; }
  const d = local(r.clock0 + S.time * 1000), to = r.peak - S.time;
  $("clk").textContent = dayTime(d);
  $("clkL").textContent = `${dayDate(d)} ${d.getUTCFullYear()}, ${Math.abs(to) < 300 ? "at the gauge peak" : `${hm(Math.abs(to))} ${to > 0 ? "before" : "after"} the peak`}`;
}
const GAUGE_NAME = { 2022: "Seqwater's Brisbane City gauge", 2011: "Seqwater's Brisbane City gauge", 1974: "the Port Office tide gauge (hourly)" };
function recordNote() {
  const r = app.replay, pk = local(r.clock0 + r.peak * 1000), to = r.peak - S.time;
  const eta = to > 0 && app.playing && app.rate > 0 ? ` At this speed the peak is about ${Math.max(1, Math.round(to / app.rate / 60))} min away.` : "";
  const how = app.handoff ? `Live from ${app.handoff}, following` : "Recorded with the river following";
  const lift = r.rise ? `, lifted ${r.rise} m for a higher sea (a what-if): its peak becomes` : ", which peaked at";
  $("lvlHow").textContent = `${how} ${GAUGE_NAME[app.replayYear]}${lift} ${r.peakLevel.toFixed(2)} m at ${dayTime(pk)} on ${dayDate(pk)}.${eta}`;
}
// The recording for a year: the what-if chosen, if it is of that year, else the real flood.
export const scenarioFor = year => (app.whatif && SCENARIOS.find(s => s.kind === app.whatif && s.year === year)) || null;
const recKey = year => scenarioFor(year)?.key || String(year);
// Choose a what-if (a SCENARIOS kind) or none; it stays chosen across years (1974 has none and plays as it was). A recording playing switches at the same moment, so the two can
// be compared; the what-ifs run over the same hours as their real floods.
export function setWhatIf(kind) {
  app.whatif = kind || "";
  if (S.scene === "cbd" && sim.recording && app.replayYear && !app.handoff) return applyRecord(sim.playTime || 1);
  if (S.scene === "cbd" && app.replayYear && app.handoff) { app.handoff = false; return applyRecord(Math.max(1, S.time)); }
  return Promise.resolve();
}
const recordings = new Map();   // key → openReplay promise
const inflate = async b => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
function loadRecording(year, onFrac) {
  if (!recordings.has(year)) {
    recordings.set(year, (async () => {
      const f = `replay-${year}.bin`;
      return openReplay(await fetchTracked(DATA + f, f, onFrac), inflate);
    })().catch(err => { recordings.delete(year); throw err; }));
  }
  return recordings.get(year);
}
// A recording by key ("2022", "2011-sea80"), fetched once and kept: the building card's chart reads other floods'.
export const recordingFor = key => loadRecording(key);
// Play the recording when it is on and the preset is a historic event; otherwise the live model. Switching
// to live starts the water again from the preset's start.
// from: where a recording starts playing (back from a live hand-off, the live run's moment).
async function applyRecord(from = 0) {
  const p = app.preset >= 0 ? presets()[app.preset] : null;
  const year = S.scene === "cbd" && p && cbdFiles?.gauge ? EVENTS.find(e => e.preset === p.n)?.year || 0 : 0;
  const want = app.record ? year : 0, key = want ? recKey(want) : "", now = sim.recording ? app.replayKey : S.record ? "-1" : "";
  if (!app.handoff && key !== now) {
    const sc = want ? scenarioFor(want) : null, name = sc ? sc.name : p?.n;
    app.replayYear = want; app.replayKey = key;
    app.replay = want ? gaugeReplay(cbdFiles.gauge.events[want], { rise: sc?.rise || 0 }) : null;
    if (S.record) sim.setRecord(null);              // leaving a live run that followed the gauge record
    if (want) {
      // The recording was made with the preset's drains and valves, no rain and no levees.
      sim.setDrains({ on: true, valves: p.valves }); drawDrains(); setRain(p.rain);
      const cleared = clearLevees();
      const say = t => { if (!loading()) status(t); };   // the first load has its own card
      say(`Loading the ${name} recording…`);
      if (loading()) setPlaying(false);                // the first view opens paused: don't show Pause meanwhile
      const playing = app.playing;
      try {
        const r = await loadRecording(key, f => { if ($("status").textContent.startsWith(`Loading the ${name}`)) say(`Loading the ${name} recording… ${Math.round(f * 100)}%`); });
        if (app.replayKey !== key) return;
        const at = from ? null : takeSharedTime(r);   // a shared link opens paused at its moment
        await sim.play(r, from || (at ?? leadIn(r)));
        if (app.replayKey !== key) return;            // another flood was picked meanwhile; its load carries on
        if ($("status").textContent.startsWith("Loading")) status(cleared ? "Levees cleared: the recording was made without them." : "");
        // The first load opens paused, so the visitor starts the flood (the Play button pulses once the camera
        // has landed); a shared link opens paused at its moment; later picks play.
        const first = loading();
        setPlaying(at === null && !first && (!from || playing));   // a what-if switched mid-flood keeps playing or paused
        if (first && at === null) document.body.classList.add("cue");
      } catch (err) {
        if (app.replayKey !== key) return;
        if (sc) {                                      // a what-if that won't load: back to the real flood
          app.whatif = ""; drawWhatIf();
          status(`Couldn't load the what-if (${err.message}); showing the real flood.`);
          return applyRecord(from);
        }
        status(`Couldn't load the recording (${err.message}); running the live model.`);
        app.replayYear = 0; app.replayKey = ""; app.replay = null; app.record = false;
        sim.stopPlay(); sim.reset();
      }
      loaded();
    } else {
      if (sim.recording) { sim.stopPlay(); sim.reset(); }
      setLvl(p ? p.lvl : S.target);
      loaded();
    }
    resetSamples(); world.updateWater(); world.placePin(app.probe);
  }
  drawRecord(year); drawSpeed(); drawWhatIf(); readouts();
}
function drawRecord(year) {
  const shown = S.scene === "cbd" && !!cbdFiles?.gauge;
  $("recSeg").hidden = !shown;
  for (const b of $("recSeg").querySelectorAll("button")) b.setAttribute("aria-pressed", String(!!+b.dataset.r === (app.record && !app.handoff && !!year)));
  const recBtn = $("recSeg").querySelector('[data-r="1"]');
  recBtn.disabled = shown && !year;
  recBtn.title = shown && !year ? "Recordings are of the 2022, 2011 and 1974 floods" : "";
  $("lvl").disabled = !!app.replay;
  if (!app.replay) $("lvlHow").textContent = "It moves toward your setting at 1.5 m an hour.";
}
// Speed: live, simulated minutes per second; a recording, how long the whole flood takes to play.
const LIVE_SPEEDS = [[60, "1 min/s"], [300, "5 min/s"], [1200, "20 min/s"]], LENGTHS = [[60, "1 min"], [180, "3 min"], [600, "10 min"]];
let liveSpeed = 300;
function drawSpeed() {
  const r = sim.recording;
  $("speedL").textContent = r ? "Whole flood in" : "Speed";
  if (r) app.speed = r.duration / app.len; else app.speed = liveSpeed;
  $("speed").innerHTML = (r ? LENGTHS : LIVE_SPEEDS).map(([v, t]) => `<button data-${r ? "len" : "s"}="${v}" aria-pressed="${r ? v === app.len : v === liveSpeed}">${t}</button>`).join("");
}

// ---------- the stormwater network (CBD) ----------
const m3 = v => (v >= 1000 ? Math.round(v / 100) * 100 : Math.round(v)).toLocaleString("en-AU") + " m³";
function drawDrains() {
  const D = S.drains;
  $("drainBox").hidden = !D;
  for (const k of ["keySpill", "keyValve"]) $(k).hidden = !D || !D.on;
  $("keyPipe").hidden = !D || !D.on || $("legend").dataset.mode !== "depth";
  if (!D) return;
  for (const b of $("drainSeg").querySelectorAll("button")) b.setAttribute("aria-pressed", String(!!+b.dataset.d === D.on));
  for (const b of $("valveSeg").querySelectorAll("button")) b.setAttribute("aria-pressed", String(!!+b.dataset.v === D.valves));
  $("valveSeg").hidden = !D.on;
  drainReadout();
}
function drainReadout() {
  const D = S.drains; if (!D) return;
  $("drainO").textContent = D.on ? `${Math.round(D.km)} km of pipe` : "off";
  if (!D.on) { $("drainNote").textContent = "The pipes are left out: water reaches land over the surface only."; return; }
  const inn = -D.toRiver, spilling = world.spillingCount();
  $("drainNote").textContent = inn > 1 || D.toSurface > 1
    ? `${inn >= 0 ? `The river has pushed ${m3(inn)} into the pipes` : `The pipes have carried ${m3(-inn)} to the river`}; ${m3(D.toSurface)} has spilled out of street drains${spilling ? `, ${spilling} spilling now` : ""}.`
    : `Council's network: pipes, street drains and river outlets. The ${D.valves ? "shut" : "open"} backflow valves are at Margaret Street.`;
}

// ---------- the water budget ----------
// What the land holds against where it came from (solver.js budget(), from the worker or the recording), since
// the recording began, the live run took over, or the water was reset. "Unaccounted" is what the sum doesn't
// explain: rounding, and water the depth clamp made (none with the flux limiter).
function waterReadout() {
  const W = S.water;
  $("waterBox").hidden = !W;
  if (!W) return;
  const sgn = v => (v < -0.5 ? "−" : "") + m3(Math.abs(v)), rows = [["From the river", sgn(W.river)]];
  if (S.rain > 0 || W.rain > 1) rows.push(["Rain", m3(W.rain)]);
  if (S.drains) rows.push([W.drains >= 0 ? "Into the drains" : "Out of the drains", m3(Math.abs(W.drains))]);
  rows.push(["Gained on the land", sgn(W.stored)]);
  const scale = Math.max(1, Math.abs(W.river) + W.rain + Math.abs(W.drains));
  rows.push(["Unaccounted", `${Math.abs(W.error) < 0.05 ? "0" : W.error.toFixed(1).replace("-", "−")} m³`]);
  $("waterRows").innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
  $("waterO").textContent = app.handoff ? `since ${app.handoff}` : sim.recording ? "since the recording began" : "since the water was reset";
  $("waterNote").textContent = W.created > 1
    ? `${m3(W.created)} was made where a cell's depth would have gone below zero.`
    : `Every drop on the land came from the river${W.rain > 1 ? ", the rain" : ""}${S.drains ? " or the drains" : ""}: the model keeps count, to ${pctOf(Math.abs(W.error), scale)}.`;
}
const pctOf = (v, of) => { const p = 100 * v / of; return p < 0.001 ? "under 0.001%" : p.toPrecision(1) + "%"; };

// ---------- controls ----------
const presets = () => (S.scene === "cbd" ? CBD_PRESETS : PRESETS);
function drawPresets() {
  $("presets").innerHTML = presets().map((p, k) => `<button class="chip" data-k="${k}" aria-pressed="${k === app.preset}">${p.n}</button>`).join("");
  $("presetNote").textContent = app.preset >= 0 ? presets()[app.preset].note : "Custom levels.";
}
function setLvl(v) { const lv = $("lvl"); lv.value = v; sim.setTarget(+lv.value); }   // the slider clamps to its range
function setRain(v) { sim.setRain(v / 3.6e6); $("rain").value = v; $("rainO").textContent = v + " mm/h"; setWeather(v); }

function reset() {
  if (sim.recording) { sim.seek(0); setPlaying(true); return; }   // a recording: back to its start
  if (app.handoff) app.handoff = "the start";      // live from a recording: start the live run over, edits kept
  sim.reset(); resetSamples(); world.updateWater(); world.placePin(app.probe); readouts();
}

// ---------- for the guided tour (ui/tour.js), which drives the same controls a person would ----------
export function setPreset(k) {
  app.preset = k; app.handoff = false;
  const p = presets()[k];
  if (S.proc || S.scene === "cbd") setLvl(p.lvl);
  if (S.scene === "cbd") { compareWith(app.beside ? 0 : EVENTS.find(e => e.preset === p.n)?.year || 0); sim.setDrains({ valves: p.valves }); drawDrains(); applyRecord(); }
  setRain(p.rain); drawPresets(); readouts();
}
export function togglePlay() {
  if (!app.playing && sim.atEnd) sim.seek(0);
  setPlaying(!app.playing); readouts();
}
// The simple view's year buttons (ui/mode.js): the CBD, that event's recording, from its start.
export async function playEvent(year) {
  app.record = true;
  if (S.scene !== "cbd" && !(await showCbd())) return false;
  const k = CBD_PRESETS.findIndex(p => p.n === EVENTS.find(e => e.year === year)?.preset);
  if (k < 0) return false;
  if (k !== app.preset || app.handoff || (!sim.recording && app.replayYear !== year)) setPreset(k);
  return true;
}
export function setPlaying(on) { app.playing = on; if (on) document.body.classList.remove("cue"); $("play").textContent = on ? "Pause" : sim.atEnd ? "Play again" : "Play"; }
export function setSpeed(s) {
  liveSpeed = s;
  if (!sim.recording) app.speed = s;
  for (const b of $("speed").querySelectorAll("button[data-s]")) b.setAttribute("aria-pressed", String(+b.dataset.s === s));
}
function setLen(len) { app.len = len; drawSpeed(); }
// An edit while a recording plays (levee, rain, drains or valves): the live model takes over from this moment,
// still following the gauge record, so the edit acts on the flood as it stands.
function goLive() {
  if (!sim.recording) return;
  const d = local(app.replay.clock0 + sim.playTime * 1000);
  sim.goLive(app.replay);
  app.handoff = `${dayTime(d)} on ${dayDate(d)}`;
  drawRecord(app.replayYear); drawSpeed(); readouts();
}
let tapped = null;
export const onTap = fn => { tapped = fn; };
export function setProbe(at) { app.probe = at; resetSamples(); world.placePin(at); readouts(); }
export function clearLevees() { if (sim.clearLevees()) { world.refreshTerrain(); return true; } return false; }
export { reset as resetWater };

function legendText() {
  const real = $("legend").dataset.mode !== "depth";
  $("legTitle").textContent = real ? "Floodwater depth" : "Water depth in each model cell";
  $("keyHouse").textContent = S.scene === "cbd" ? "Building with water at the door" : "House with water at the door";
  $("lvlT").textContent = S.scene === "cbd" ? "River level at the City gauge" : "River level at the tile edge";
  $("legNote").textContent = real ? `Smoothed for looks. Depth map shows the model's own ${S.DX} m cells.` : `Each square is one ${S.DX} m cell, exactly as the model computed it.`;
}

// The map hint, in the words of the device: touch or mouse. Once the visitor has moved the map themselves it
// has done its job and hides (setHint brings it back for any other advice, e.g. placing a walker).
const coarsePointer = matchMedia("(pointer: coarse)"), phoneWidth = matchMedia("(max-width: 720px)");
export const mapHint = () => phoneWidth.matches ? "Tap a building to see its water" : coarsePointer.matches ? "Drag to look around. Tap a building to see its water." : "Drag to look around, scroll to zoom. Click a building to see its water.";
let mapMoved = false;
export function setHint(text) {
  const h = $("hint");
  h.textContent = text;
  h.classList.toggle("done", mapMoved && text === mapHint());
}
const HINT = { look: null, levee: "Drag across the ground to build a levee", probe: "Tap anywhere to move the depth probe and see that spot" };
function pressOnly(group, btn) { for (const x of group.querySelectorAll("button")) x.setAttribute("aria-pressed", x === btn); }

function wireControls() {
  setHint(mapHint());
  controls.addEventListener("start", () => { if (!mapMoved) { mapMoved = true; setHint($("hint").textContent); } });
  // Keys for time, like a video player: Space plays and pauses, ← and → step ten minutes (Shift: an hour).
  // Not while a button, field or slider has the focus (they have their own keys), walking (the arrows move
  // you), on the tour (they change stop) or loading.
  addEventListener("keydown", e => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest?.("button, input, select, textarea, [role=slider], [contenteditable]")) return;
    const b = document.body.classList;
    if (b.contains("walking") || b.contains("loading") || b.contains("touring")) return;
    if (e.code === "Space") {
      e.preventDefault();
      if (!e.repeat) $(b.contains("simple") ? "sPlay" : "play").click();
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && sim.recording) {
      e.preventDefault();
      const step = (e.shiftKey ? 3600 : 600) * (e.key === "ArrowLeft" ? -1 : 1);
      sim.seek(sim.playTime + step).then(() => { setPlaying(app.playing); readouts(); });
    }
  });
  $("presets").addEventListener("click", e => {
    const b = e.target.closest(".chip"); if (b) setPreset(+b.dataset.k);
  });
  $("lvl").addEventListener("input", e => { sim.setTarget(+e.target.value); app.preset = -1; drawPresets(); readouts(); });
  $("rain").addEventListener("input", e => { goLive(); setRain(+e.target.value); app.preset = -1; drawPresets(); });
  $("recSeg").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    const from = app.handoff && S.record ? S.time : 0;
    app.record = !!+b.dataset.r; app.handoff = false; applyRecord(from);
  });
  $("drainSeg").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { goLive(); sim.setDrains({ on: !!+b.dataset.d }); drawDrains(); } });
  $("valveSeg").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { goLive(); sim.setDrains({ valves: !!+b.dataset.v }); drawDrains(); } });
  $("play").addEventListener("click", togglePlay);
  $("speed").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.len) setLen(+b.dataset.len); else setSpeed(+b.dataset.s); });
  $("reset").addEventListener("click", reset);
  $("clrLev").addEventListener("click", () => { if (sim.clearLevees()) world.refreshTerrain(); });
  $("crest").addEventListener("input", e => { $("crestO").textContent = (+e.target.value).toFixed(1) + " m AHD"; });
  $("vex").addEventListener("input", e => { const v = +e.target.value; $("vexO").textContent = v === 1 ? "true scale" : v + "×"; world.setVex(v, app.probe); });
  $("waterMode").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    const m = b.dataset.m;
    pressOnly($("waterMode"), b);
    $("legend").dataset.mode = m;
    legendText();
    world.setWaterMode(m);
    drawDrains();
  });
  $("tools").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    app.tool = b.dataset.t; pressOnly($("tools"), b);
    controls.enabled = app.tool !== "levee";
    $("crestBox").hidden = app.tool !== "levee";
    setHint(HINT[app.tool] ?? mapHint());
  });

  // Levee painting and probe placement on the 3D view.
  const cv = renderer.domElement;
  let down = null, painting = false;
  cv.addEventListener("pointerdown", e => {
    const b = document.body.classList;
    down = { x: e.clientX, y: e.clientY, busy: b.contains("placing") || b.contains("walking") || !e.isPrimary };
    if (app.tool === "levee") { painting = true; app.lastPaint = null; cv.setPointerCapture(e.pointerId); app.paintQueue = e; }
  });
  cv.addEventListener("pointermove", e => { if (painting) app.paintQueue = e; });
  cv.addEventListener("pointerup", e => {
    painting = false;
    // A tap (not a drag) looking around or with the probe: inspect that spot (ui/inspect.js, wired in main.js).
    if (app.tool !== "levee" && down && !down.busy && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) {
      const hit = world.inspectAt(e);
      if (hit) { if (tapped) tapped(hit); else setProbe(hit); }
    }
    down = null;
  });
}

// Called once per frame: extend the levee stroke to the latest pointer position. Cells between this
// frame's point and the last one are filled in, so a fast drag still leaves an unbroken wall.
export function applyPaint() {
  if (!app.paintQueue) return;
  const at = world.cellAtPointer(app.paintQueue);
  app.paintQueue = null;
  if (!at) return;
  const from = app.lastPaint || at, n = Math.max(Math.abs(at.i - from.i), Math.abs(at.j - from.j), 1), cells = [];
  for (let k = 0; k <= n; k++) cells.push([Math.round(from.i + (at.i - from.i) * k / n), Math.round(from.j + (at.j - from.j) * k / n)]);
  app.lastPaint = at;
  goLive();
  if (sim.levee(cells, +$("crest").value)) world.refreshTerrain();
}

// ---------- DEM import ----------
const status = t => { $("status").textContent = t; };

export async function loadFile(f) {
  try {
    status("Reading " + f.name + "…");
    const g = resample(await readDem(f, status));
    let edgeMin = Infinity;
    for (let i = 0; i < g.NX; i++) edgeMin = Math.min(edgeMin, g.z[i], g.z[(g.NY - 1) * g.NX + i]);
    for (let j = 0; j < g.NY; j++) edgeMin = Math.min(edgeMin, g.z[j * g.NX], g.z[j * g.NX + g.NX - 1]);
    const lv = $("lvl");
    lv.min = Math.floor(g.min); lv.max = Math.ceil(g.min + (g.max - g.min) * 0.7); lv.step = 0.1;
    lv.value = Math.round((edgeMin + 0.5) * 10) / 10;
    sim.stopPlay(); sim.loadDem(g, +lv.value);
    app.replay = null; app.replayYear = 0; app.replayKey = ""; app.handoff = false; drawRecord(0); drawSpeed();
    setRain(0); app.preset = -1; drawPresets();
    findProbe(); resetSamples(); world.buildWorld(app.probe); readouts(); legendText(); drawDrains();
    $("terrainNote").textContent = `Your terrain: ${f.name}, ${(g.NX * g.DX / 1000).toFixed(2)} × ${(g.NY * g.DX / 1000).toFixed(2)} km at ${g.DX.toFixed(1)} m cells, ${g.min.toFixed(1)}–${g.max.toFixed(1)} m.`;
    status("Loaded. Raise the water level or add rain.");
    setTimeout(() => status(""), 5000);
    return true;
  } catch (err) {
    status("Couldn't load that file: " + err.message + ".");
    return false;
  }
}

export function showSample() {
  showScene("sample");
  sim.stopPlay(); sim.loadSample();
  app.replay = null; app.replayYear = 0; app.replayKey = ""; app.handoff = false; drawRecord(0); drawSpeed();
  const lv = $("lvl"); lv.min = 0; lv.max = 7;
  app.preset = 1; setLvl(3.9); setRain(30); drawPresets();
  findProbe(); resetSamples(); world.buildWorld(app.probe); readouts(); legendText(); drawDrains();
  $("terrainNote").textContent = SAMPLE_NOTE;
  loaded();
}

// ---------- the Brisbane CBD tile (built offline by tools/cbd/build.mjs) ----------
const DATA = import.meta.env.BASE_URL + "data/cbd/";
// Files whose format this code depends on carry a version in their address, so a browser holding an older copy
// (data used to be cached for a day) fetches the new one at once. Bump it when such a file gains what the code needs.
const SMALL = { area: 45, h: 3.2 };
const DATA_V = { "milestones.json": 3, "features.json": 3, "footpath.json": 5, "roofshapes.bin": 2, "buildings.json": 5, "evenground.bin": 4, "roadsides.json": 3, "doors.json": 2, "decks.json": 2 };   // roofshapes 2: the format of tools/cbd/roofshapes.mjs. milestones 2: spots, the drains mark and the missed patch, for the flood story; 3: what-ifs. features 2: crossings as typed points, junctions and stop lines; 3: lanes on road bridges, for traffic over the decks. footpath 2: road signs and turn arrows; 3: plates on shared posts (`mounts`) and mall and square furniture (`plaza`, `beds`); 4: tree pits (`grates`); 5: café tables off the mall, umbrella colour + 10 for none. buildings 2: facade facts (wall colour, glass share, window rhythm, storey, balconies); 3: shop names (`sn`); 4: their kinds (`sn` [x, y, name, kind]); 5: only shops sure of their front, with it (`sn` [x, y, name, kind, run, s0, s1])
let cbdFiles = null;
// streets.webp decoded on the CPU: the kerb distance (R) and railway corridors (B = 0) per 1 m, for the kerb step
// (world/kerb.js). The ground's GPU copy is loaded separately as a texture.
async function kerbField(buf) {
  const bmp = await createImageBitmap(new Blob([buf], { type: "image/webp" }), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const cv = canvas2d(bmp.width, bmp.height), cx = cv.getContext("2d", { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0);
  const px = cx.getImageData(0, 0, bmp.width, bmp.height).data, n = bmp.width * bmp.height, r = new Uint8Array(n), g = new Uint8Array(n), b = new Uint8Array(n);
  for (let k = 0; k < n; k++) { r[k] = px[4 * k]; g[k] = px[4 * k + 1]; b[k] = px[4 * k + 2]; }
  bmp.close();
  return { r, g, b };   // g, the footpath edge, for people.js
}

// One download, however many ask: main.js starts it before the 3D view (WebGPU can take seconds to start on a
// phone), and showCbd waits on the same promise.
let cbdLoad = null;
const fetchCbd = () => (cbdLoad ||= fetchCbdFiles().catch(e => { cbdLoad = null; throw e; }));
export function prefetchCbd() { fetchCbd().catch(() => {}); }
async function fetchCbdFiles() {
  const get = async (f, as) => { const b = await fetchTracked(DATA + f + (DATA_V[f] ? `?v=${DATA_V[f]}` : ""), f); return as === "json" ? bootTime("parse " + f, () => JSON.parse(new TextDecoder().decode(b))) : b; };
  const optional = (f, what) => get(f, "json").catch(e => { console.warn(what + " not loaded:", e); return null; });   // drawing only
  // grid.bin is binary, which Cloudflare doesn't compress, so it is sent gzipped (grid.bin.gz, written by the gzip-data
  // plugin in vite.config.js; 672 → 221 KB). A host that inflates it on the way (Content-Encoding) hands back the plain
  // bytes, so look for gzip's magic number rather than trusting the name.
  const grid = () => fetchTracked(DATA + "grid.bin.gz", "grid.bin").then(b => { const u = new Uint8Array(b); return u[0] === 0x1f && u[1] === 0x8b ? inflate(u).then(x => x.buffer) : b; });
  // Roof shapes from the LiDAR (drawing only), gzipped like grid.bin.
  const roofShapes = () => get("roofshapes.bin", "arrayBuffer").then(b => { const u = new Uint8Array(b); return u[0] === 0x1f && u[1] === 0x8b ? inflate(u) : u; }).then(parseRoofShapes).catch(e => { console.warn("roof shapes not loaded:", e); return null; });
  const [meta, grid_, buildings, features, drains, gauge, survey, places, milestones, kerbmarks, footpath, kerb, roofs, decks, plant, weather, southbank, edges, pits, kit, rails, doors, kerbside, walls, lagoon, even, roadsides] = await Promise.all([get("meta.json", "json"), grid(), get("buildings.json", "json"), get("features.json", "json"), get("drains.json", "json"), get("gauge.json", "json"),
    optional("survey.json", "aerial survey"), optional("places.json", "place names"), optional("milestones.json", "timeline milestones"), optional("kerbmarks.json", "kerbside markings"), optional("footpath.json", "footpath detail"),
    get("streets.webp", "arrayBuffer").then(kerbField).catch(e => { console.warn("kerb field not loaded:", e); return null; }), roofShapes(), optional("decks.json", "bridge deck heights"), optional("roofplant.json", "roof plant"), optional("weather.json", "weather record"), optional("southbank.json", "South Bank's parklands"), optional("edges.json", "fences and walls"), optional("pits.json", "drain inlets and covers"), optional("kit.json", "footpath kit"), optional("rails.json", "railway tracks"), optional("doors.json", "doors and car park entrances"), optional("kerbside.json", "crossovers and cycle lanes"), optional("wallcolours.json", "wall colours"), optional("lagoon.json", "Streets Beach"), get("evenground.bin", "arrayBuffer").catch(e => { console.warn("even footpaths not loaded:", e); return null; }), optional("roadsides.json", "walls beside roads")]);
  carryOn(features, decks, footpath, rails);      // bridges that go on past their mapped end, before anything reads the roads
  await setEvenGround(params.has("noeven") ? null : even).catch(e => console.warn("even footpaths not loaded:", e));   // before anything is built on the ground
  if (!params.has("noeven")) endAtFronts(features, roadsides?.mouths, footpath, rails, kerbmarks, roadsides?.ramps);      // (before anything reads the roads)
  if (!params.has("noeven")) clearRamps(roadsides, footpath, pits, doors, kit);
  setRoadsides(params.has("noeven") ? null : roadsides, edges, meta, doors);
  // Wall colours read off the aerial photo live in their own file (CC BY-NC, like the photo; buildings.json is ODbL):
  // put them back on their buildings (city.js styleFor reads `wc`).
  for (const [k, wc] of Object.entries(walls?.wc || {})) if (buildings[k] && buildings[k].wc == null) buildings[k].wc = wc;
  // A kiosk, a ticket office or a toilet block nobody measured is one storey: guessed at 7 m as larger buildings are, a booth 4 m square was a brick
  // tower. (Not slices of larger buildings the tile's edge cuts, nor parts of one.)
  for (const b of buildings) if (b.src === "guess" && b.part == null && b.h > SMALL.h) {
    const o = b.rings[0], n = o.length, cut = o.some((v, i) => v < 1 || v > (i % 2 ? meta.height : meta.width) - 1); let a = 0;
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) a += o[j] * o[i + 1] - o[i] * o[j + 1];
    if (!cut && Math.abs(a / 2) < SMALL.area) b.h = SMALL.h;
  }
  // Streets Beach's water and sand, traced off the photo, are in lagoon.json for the same reason (world/southbank.js).
  if (southbank) Object.assign(southbank, { lagoon: lagoon?.lagoon || [], lagoonLevel: lagoon?.lagoonLevel ?? null }, lagoon?.sand ? { sand: lagoon.sand } : {});
  clearStops(footpath, survey?.trees);
  addSeen(footpath, kit, meta);
  features.rails = rails?.lines || null;   // drawn with the bridges (world/tracks.js)
  app.milestones = milestones;
  setWeatherRecord(weather);
  return (cbdFiles = { meta, grid: grid_, buildings, features, drains, gauge, survey, places, milestones, kerbmarks, footpath, kerb, roofShapes: roofs, decks, roofPlant: plant?.roofs || null, southbank, edges, pits, kit, doors, kerbside });
}

// Addresses for the search and every flood at every spot for the inspect card: wanted soon, not for the first view.
let extras = null;
function loadExtras(meta) {
  world.startLook();                       // the street look's light and materials (look/), in the background
  extras ||= (async () => {
    const bin = f => fetch(DATA + f).then(r => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
    const [addr, spots, ranges] = await Promise.all([
      fetch(DATA + "addresses.json").then(r => (r.ok ? r.json() : null)).catch(() => null),
      bin("spots.bin"), bin("ranges.bin"),
    ]);
    setAddresses(addr);
    loadRoofPhoto(DATA);   // the aerial photo on the roofs (city.js), drawing only
    loadBackdrop(DATA);    // the land beyond the tile, seen at eye level (world/backdrop.js)
    await setSpots(spots, meta.NX, meta.NY).catch(e => console.warn("spots not loaded:", e));
    buildHighwater(Object.fromEntries(FLOODS.map(f => [f.key, spotPeaks(f.key)])));   // past flood lines on the walls
    await setRanges(ranges, meta.NX, meta.NY).catch(e => console.warn("ranges not loaded:", e));
    setDoubt(allRanges(), code => DEPTH[code]);
    spotsLoaded();
  })();
}

export async function showCbd() {
  try {
    if (loading()) stage("Fetching the ground, buildings and drains"); else status("Loading the Brisbane CBD…");
    const first = loading();
    if (first) {
      const y = sharedLink()?.year || FIRST;
      loadingFlood(EVENTS.find(e => e.year === y)?.preset || String(y), y);
      if (sharedLink()?.view) $("still")?.remove();   // the still is of the opening view; a link opens on its own
    }
    const d = await fetchCbd();
    bootStep("city files in");
    if (first) {
      // Start the first flood's recording now, so it downloads while the city is being built instead of after
      // (applyRecord picks up the same promise). Not beside the city's files: on a slow line they would only share it.
      const l = sharedLink(), y = l?.year || FIRST;
      if (l?.whatif) app.whatif = SCENARIOS.find(s => s.key === l.whatif)?.kind || "";
      loadRecording(recKey(y)).catch(() => {});
    }
    if (loading()) { stage("Building the streets", "files"); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); }   // let the label paint first
    bootStep("building the city");
    showScene("cbd");
    bootTime("setCityData", () => world.setCityData(d));
    setPlaces(d.places, d.meta);
    if (loading()) afterFirst = () => loadExtras(d.meta); else loadExtras(d.meta);
    const lv = $("lvl"); lv.min = 0; lv.max = 7; lv.step = 0.05;
    // the flood the site opens on (firstflood.js), or the one a shared link names
    const link = sharedLink(), ev = EVENTS.find(e => e.year === (link?.year || FIRST));
    if (link?.whatif) app.whatif = SCENARIOS.find(s => s.key === link.whatif)?.kind || "";
    const k0 = Math.max(0, CBD_PRESETS.findIndex(p => p.n === ev.preset));
    app.preset = k0;
    sim.stopPlay(); bootTime("sim.loadCbd", () => sim.loadCbd(d.meta, d.grid, d.buildings, CBD_PRESETS[k0].lvl, d.drains));
    app.replay = null; app.replayYear = 0; app.replayKey = ""; app.handoff = false;
    setLvl(CBD_PRESETS[k0].lvl); setRain(0); drawPresets(); compareWith(link && (!link.council || link.beside) ? 0 : ev.year);
    findProbe(); resetSamples();
    if (first) {
      // The first load builds the city a step at a time, with a frame between, so the card keeps moving; then the
      // map view's shaders, one at a time, while nothing of the city is drawn (world/warmup.js). The flood's recording
      // is meanwhile downloading.
      let k = 0;
      beforeBuild();
      drawHold.on = true;                        // nothing drawn until its shaders are in (warmFirst lets go)
      // Between steps: one big map image up to the GPU (uploadEarly in render/engine.js), then one short turn, or, while the
      // loading video is being set up, until its first frame is on screen (at most 1.5 s; flightStarting in ui/loader.js).
      try { await world.buildWorldPaced(app.probe, async () => { partProgress("build", ++k / 12); await builtStep(); uploadNext(); const v = flightStarting(); await new Promise(r => { setTimeout(r, v ? 1500 : 0); v?.then(r); }); }); }
      catch (e) { drawHold.on = false; throw e; }
      bootStep("warm-up"); liftOff();
      stage("Preparing the 3D view", "build");
      applyRecord(); readouts(); legendText(); drawDrains();
      if (splitOpening()) opened = openFirst(f => partProgress("shaders", f * 0.85)).catch(e => { drawHold.on = false; console.warn("Shader warm-up:", e); });
      else warmFirst(f => partProgress("shaders", f * 0.85));   // the GPU benchmark (loaded) is the rest
    } else {
      world.buildWorld(app.probe);
      applyRecord(); readouts(); legendText(); drawDrains();
    }
    $("terrainNote").textContent = `Brisbane CBD, ${d.meta.width / 1000} × ${d.meta.height / 1000} km at ${d.meta.DX} m cells. Ground and aerial photo © State of Queensland (LiDAR 2019, photo 2022), buildings © OpenStreetMap contributors, flood maps © Brisbane City Council.`;
    status("");
    return true;
  } catch (err) {
    status("Couldn't load the CBD tile (" + err.message + "); showing the sample suburb.");
    return false;
  }
}

function showScene(name) {
  for (const b of $("sceneSeg").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.scene === name));
}

export async function initUI() {
  $("crestO").textContent = "6.0 m AHD";
  $("vexO").textContent = "true scale";
  sim.onError((msg, kind) => {
    if (kind === "recording") { setPlaying(false); status("Part of this recording couldn't be read, so it has stopped here. Pick the flood again or reload the page."); }
    else status("The live flood model stopped after an error. Recorded floods still play; reload the page to restart it.");
  });
  wireControls();
  $("sceneSeg").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b || b.getAttribute("aria-pressed") === "true") return;
    if (b.dataset.scene === "cbd") showCbd(); else showSample();
  });
  if (!(await showCbd())) showSample();
}
