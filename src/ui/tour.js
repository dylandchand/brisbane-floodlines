// Guided tour. On the CBD it is the story of the recorded flood playing (ui/story.js): the recording jumps or
// plays quickly to each stop's moment and holds there. On the sample suburb: six stations, each a camera viewpoint and a short card, while the model
// replays a flood like February 2022 (river to 3.9 m at the tile edge, 30 mm/h rain) from a clean start.
// The replay is scripted only in when it pauses: arriving at a station, the model runs at full speed to that
// station's moment and then holds, so every visitor sees the same state at each card. Nothing is canned; every
// depth is computed live. Station moments come from running the preset headless (see CLAUDE.md): houses start
// getting wet about 0:31, the backswamp fills from 0:20 to 1:30, the peak (43 houses) settles about 1:40.
import * as THREE from "three/webgpu";
import { S, KIND, summary, houseWet } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { cellX, cellZ, groundAt, tileSpan } from "../world/layout.js";
import * as world from "../world/index.js";
import { playShot, updateShot, endShot, release, takeCamera, directed, streetSoon } from "../camera/direct.js";
import { swooping } from "../camera/walk.js";
import "./storyshots.css";
import { orbitPose, flyTo, updateFlight, endFlights, liftView, clearLift, cardLift, placeOnScreen, cardBox, poseCamera } from "../camera/tour.js";
import { view, controls, scene } from "../render/engine.js";
import { app, setPreset, setPlaying, setSpeed, setProbe, clearLevees, resetWater, playEvent, readouts, setWhatIf } from "./panels.js";
import { drawWhatIf } from "./whatif.js";
import { setFold } from "./hud.js";
import { flyToView } from "./arrival.js";
import { walkAt, walkNear, walkExact, isWalking } from "./walkhud.js";
import { sceneNote } from "./note.js";
import { inspect, closeInspect } from "./inspect.js";
import { FIRST } from "./firstflood.js";
import { compareWith, comparingYear } from "./scorecard.js";
import { storyStations, wetPoints, wetAt as depthsAt } from "./story.js";

const $ = id => document.getElementById(id);
const MIN = 60, FAST = 1200, WATCH = 60;
const HOP = 4;     // story: seconds of playback to carry the recording forward to the next stop
const SEP = "|";   // live lines join parts with this; rendered as the page's spaced middle dot (.sep)
const fmtT = t => { const m = Math.floor(t / 60); return Math.floor(m / 60) + ":" + String(m % 60).padStart(2, "0"); };

// A viewpoint around grid cell (i, j), lifted `up` metres above the drawn ground there.
const around = (i, j, az, el, dist, up = 0) => {
  const x = cellX(i), z = cellZ(j);
  return orbitPose(new THREE.Vector3(x, groundAt(x, z) + up, z), az, el, dist);
};

// ---------- the house we follow ----------
let house = null, wetAt = null;
const ringGround = hs => Math.min(...hs.ring.map(c => S.z[c]));
const ringDepth = hs => Math.max(...hs.ring.map(c => S.h[c]));
// Highest water surface within 6 cells of the house, or -Infinity if there is none.
const surfaceNear = hs => {
  let top = -Infinity;
  for (let dj = -6; dj <= 6; dj++) for (let di = -6; di <= 6; di++) {
    const i = hs.i + di, j = hs.j + dj, c = j * S.NX + i;
    if (i >= 0 && j >= 0 && i < S.NX && j < S.NY && S.h[c] > 0.05 && S.kind[c] !== KIND.ROOF) top = Math.max(top, S.z[c] + S.h[c]);
  }
  return top;
};
// A dry house, away from the tile's top and bottom edges, whose door sits just above the water nearby: it
// needs the water to rise a little further (the river climbs 1.5 m an hour), so it floods a few minutes
// after the camera arrives rather than before. Falls back to the lowest dry house, then the deepest wet one.
function pickHouse() {
  const inner = S.houses.filter(hs => hs.j > 20 && hs.j < S.NY - 20);
  const dry = inner.filter(hs => !houseWet(hs) && ringGround(hs) < 3.6);
  const margin = hs => ringGround(hs) + 0.15 - surfaceNear(hs);
  const soon = dry.filter(hs => margin(hs) > 0.08 && margin(hs) < 0.5).sort((a, b) => margin(a) - margin(b));
  return soon[0] || dry.sort((a, b) => ringGround(a) - ringGround(b))[0] || inner.filter(houseWet).sort((a, b) => ringDepth(b) - ringDepth(a))[0] || inner[0];
}
// Sample lots alternate: the left lot of each block faces the road to its west, the right lot the road east.
const facesWest = hs => (hs.i - 1) % 20 === 4;

// ---------- the stations ----------
const SAMPLE = [
  {
    title: "A flood, replayed live",
    body: () => "This suburb is made up, shaped like a Brisbane river bend. The tour runs the model through a flood like February 2022: the river rises to 3.9 m at the tile edge, near that flood's City gauge peak, with 30 mm of rain an hour. Every drop is computed as you watch.",
    pose: () => world.framePose(),
    until: 0,
    live: () => "Model reset to 0:00, river at 1.5 m AHD",
  },
  {
    title: "The river built its own bank",
    body: () => "When the river floods it drops silt first, just as water leaves the channel, so the highest ground is right along the bank: about 4.3 m here. The flood peak, 3.9 m, stays below it the whole way.",
    pose: () => around(61, 72, 14, 27, 150),
    until: 15 * MIN,
    live: () => `River ${S.stage.toFixed(2)} m AHD, rising to 3.9 m${SEP}bank about 4.3 m`,
  },
  {
    title: "Behind the bank, the ground falls away",
    body: () => "Away from the river the land drops to about 2.9 m, lower than the flood peak. Rain running off roofs and roads pools in this backswamp first. A few centimetres of water barely shows from above, so the map is switched to the model's own 6 m cells, coloured by depth.",
    pose: () => around(96, 40, 105, 55, 330),
    mode: "depth",
    until: 35 * MIN,
    live: () => `${summary().wetHa.toFixed(1)} ha of land under water${SEP}river ${S.stage.toFixed(2)} m AHD`,
  },
  {
    title: "Water comes in the back way",
    body: () => "With the river high, the creek can't drain. River water pushes up it and spills into the low streets. More arrives along the low ground from up and downstream: the model holds the tile's edges at river level, as if that ground joins the river further along.",
    pose: () => around(72, 116, -75, 24, 170),
    until: 65 * MIN,
    live: () => `River ${S.stage.toFixed(2)} m AHD${SEP}${summary().housesWet} houses with water at the door`,
  },
  {
    title: "Water at the door",
    body: () => "One house on low ground, still dry. The model counts a house as flooded once the water beside it is deeper than 15 cm; its roof then turns magenta, the map's mark for water at the door. The pin is the depth probe, and its line in the panel tracks the water here.",
    enter: () => {
      house = pickHouse(); wetAt = houseWet(house) ? S.time : null;
      const low = house.ring.reduce((a, c) => (S.z[c] < S.z[a] ? c : a));
      setProbe({ i: low % S.NX, j: (low / S.NX) | 0 });
    },
    pose: () => around(house.i, house.j, facesWest(house) ? -72 : 72, 17, 38, 1.5),
    watch: true,
    until: 105 * MIN,
    live: () => {
      const d = ringDepth(house);
      return wetAt !== null ? `Water reached the door at ${fmtT(wetAt)}${SEP}${d.toFixed(2)} m beside the house` : `Deepest water beside the house: ${d.toFixed(2)} m`;
    },
  },
  {
    title: "The peak",
    body: () => {
      const r = summary();
      return `The river levels off at 3.9 m and never tops its bank, yet ${r.housesWet} of ${r.housesTotal} houses have water at the door and ${r.wetHa.toFixed(1)} ha is under water: it came up the creek, in from the tile's edges, and down with the rain. This is a teaching model on made-up ground, not a flood map.`;
    },
    pose: () => { const t = world.framePose().target; return orbitPose(t, 160, 36, tileSpan() * 0.66); },
    until: 105 * MIN,
    live: () => `${fmtT(S.time)} into the event${SEP}river ${S.stage.toFixed(2)} m AHD`,
    last: true,
  },
];

// ---------- running the tour ----------
let STATIONS = SAMPLE, story = null;
// The moment a story stop goes to: its own, or for the guess (gate) before it's answered, the moment it asks at.
const target = st => (st.gate && !st.open ? st.ask : st.at);
// "3 of 7" on a main stop; "More on this" on a side trip, which isn't counted. The live line has the time.
const stepLabel = st => (st.isSide ? "More on this" : `${idx + 1} of ${STATIONS.length}`);
let active = false, idx = 0, phase = "hold", runFrom = 0, saved = null, liveClock = 0;
// The story's side trip showing (story.js `more`), or null on a main stop. idx stays on the main stop it came from.
let trip = null;
const cur = () => trip || STATIONS[idx];
let seeking = null;   // the story stop whose moment the recording is jumping to (its frames may still be decoding)
let walkLater = null; // a walk asked for before the stop's moment had loaded: { st, go }

// Water look, through the legend's own switch so the legend and its note follow.
const waterMode = () => $("legend").dataset.mode;
const setWaterMode = m => { if (waterMode() !== m) document.querySelector(`#waterMode [data-m="${m}"]`).click(); };

function nav(st) {
  const n = $("tourNav");
  n.innerHTML = "";
  const btn = (text, cls, fn) => { const b = document.createElement("button"); b.className = "btn" + (cls ? " " + cls : ""); b.textContent = text; b.addEventListener("click", fn); n.append(b); return b; };
  if (st.isSide) { btn("Back to the story", "main", () => go(idx)).focus({ preventScroll: true }); return; }
  if (idx === 0) { btn(story ? "Start the story" : "Start the tour", "main", () => go(1)).focus({ preventScroll: true }); return; }
  if (st.last) {
    if (story) { btn("Back", "", () => go(idx - 1)); btn("Start again", "", () => go(0)); return; }   // the card's own buttons lead on
    btn("Walk this street", "main", walkHouse);
    btn("Explore on your own", "", () => end(true));
    btn("Replay", "", start);
    return;
  }
  btn("Back", "", () => go(idx - 1));
  btn("Next", "main", () => go(idx + 1));
}

// Where the tour is: dots on the sample; on the story, one segment per chapter, each a button that jumps there
// (the story can be read in any order: every stop is a moment of the recording, so going there is a seek).
const esc = t => t.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
function drawChapters() {
  const d = $("tourDots");
  if (!story) { d.innerHTML = STATIONS.map((_, k) => `<i class="${k === idx ? "on" : ""}"></i>`).join(""); d.setAttribute("aria-hidden", "true"); return; }
  d.removeAttribute("aria-hidden");
  d.innerHTML = STATIONS.map((st, k) => {
    const t = `${k + 1}. ${esc(st.title)}`;
    return `<button class="ch${k === idx ? " on" : k < idx ? " done" : ""}" data-k="${k}" title="${t}" aria-label="Chapter ${t}"${k === idx ? ' aria-current="step"' : ""}></button>`;
  }).join("");
}

// A story stop's hint and its side trips: "More on this: a river that slopes →", each opening that card. The guess
// keeps its side trip back until it has been answered (it stands at the peak).
function drawMore(st) {
  const el = $("tourMore"), more = story && !st.isSide && (!st.gate || st.open) ? st.more || [] : [];
  el.replaceChildren();
  if (story && st.hint) { const p = document.createElement("p"); p.className = "tour-hint"; p.textContent = st.hint; el.append(p); }
  if (more.length) {
    const p = document.createElement("p"); p.className = "more-row";
    p.innerHTML = `<span class="more-l">More on this:</span>`;
    for (const s of more) {
      const b = document.createElement("button");
      b.className = "linkbtn more";
      b.innerHTML = `${esc(s.title.charAt(0).toLowerCase() + s.title.slice(1))} <i aria-hidden="true">→</i>`;
      b.setAttribute("aria-label", `More on this: ${s.title}`);
      b.addEventListener("click", () => openTrip(s));
      p.append(b);
    }
    el.append(p);
  }
  el.hidden = !el.childElementCount;
}

// A story stop can give the visitor something to do (story.js `act`): it draws into #tourAct with these.
let actOff = null;
const actCtx = {
  setWaterMode,
  compare: y => compareWith(y),
  // move the recording, then refresh the readouts and the card
  seek: t => sim.seek(t).then(() => { readouts(); const st = cur(); if (story && st) $("tourBody").textContent = st.body(); }),
  art: state => art?.update(state),                  // the stop's drawing, with a control's own value
  look: name => { const st = cur(), s = st.shots?.[name]; if (s) Promise.resolve(s()).then(p => { if (active && cur() === st) playShot(p); }); },   // another picture of this stop
  explore: () => end(true),                         // leave the story for the map, as Explore freely does
  walkStreets: () => walkStory(),                   // the ending: step into the street where the flood rose fastest
  story: y => { end(false); startStory(y); },       // the ending: another flood's story, from its start
  share: () => $("shareBtn")?.click(),              // the ending: copy a link to this moment and view (share.js)
  // a stop that waits for the visitor (the guess before the peak) goes on to its moment
  release: () => { const st = cur(); st.open = true; $("tourStep").textContent = stepLabel(st); $("tourTitle").textContent = st.title; $("tourBody").textContent = st.body(); drawAct(st); drawMore(st); goStory(st); },
  // step into the street on a cell (the stop's marker), so the walk's depth reads what the card said; the card
  // comes back when you climb out (walking hides it)
  // A cell can be a function of the moment (the deepest spot at the peak): asked before the stop's moment has loaded,
  // the walk waits for it.
  walk: cell => {
    const go = () => { const c = typeof cell === "function" ? cell() : cell; if (directed()) release(); else { endFlights(); clearLift(); } walkExact(c.i, c.j); };   // on foot already: endFlights would hand the camera to the map's orbit
    if (story && (seeking || phase === "run")) walkLater = { st: cur(), go }; else go();
  },
  // open the building card on the building at a spot (the stop's own), as a tap on its roof would
  inspectNear: at => {
    const p = story.spot(at);
    let best = null, bd = Infinity;
    for (const hs of S.houses) {
      const d = Math.min(...hs.ring.map(c => (cellX(c % S.NX) - p.x) ** 2 + (cellZ((c / S.NX) | 0) - p.z) ** 2));
      if (d < bd) { bd = d; best = hs; }
    }
    if (best) inspect({ i: best.i, j: best.j, x: cellX(best.i), z: cellZ(best.j), house: best });
  },
};
// A story stop's drawing (story.js `art`, ui/storyart.js): above the thing to do ("card"), inside it ("act") or
// beside it ("side"). It redraws with the moment showing (updateTour) and with the stop's own controls (actCtx.art).
let art = null;
function drawAct(st) {
  actOff?.(); actOff = null;
  art?.el.remove(); art = null;
  const el = $("tourAct");
  el.replaceChildren();
  el.className = "tour-act";
  if (story && st.art) art = st.art() || null;
  el.hidden = !(story && st.act);
  if (!el.hidden) actOff = st.act(el, actCtx) || null;
  if (!art) return;
  if (art.place === "card" || el.hidden) el.before(art.el);
  else { el.classList.add(art.place === "side" ? "side" : "with-art"); el.prepend(art.el); }
  art.update({});
}

function go(k) {
  idx = Math.max(0, Math.min(STATIONS.length - 1, k));
  trip = null;
  show(STATIONS[idx]);
}
// Open a side trip from the main stop showing: its own card, moment and view; "Back to the story" returns.
function openTrip(s) { trip = s; show(s); }

function show(st) {
  if (story) closeInspect();
  st.enter?.();
  $("tourStep").textContent = stepLabel(st);
  if (story) sceneNote(st.pin ? st.note?.() || "" : null);   // the marker gets a label while the stop shows it
  drawChapters();
  $("tourTitle").textContent = st.title;
  $("tour").scrollTop = $("tour").querySelector(".tour-mid").scrollTop = 0;   // a phone held sideways scrolls the card (styles.css): each stop starts at its top
  $("tourBody").textContent = st.body();
  $("tourLim").hidden = !(story && (st.first || st.last));   // the model's limits, on the story's first and last cards
  $("tourLim").classList.toggle("last", !!st.last);
  $("tour").classList.toggle("start", !!(story && st.first));
  $("tour").classList.toggle("end", !!(story && st.last));   // the story's ending: phones leave out its run and live lines
  nav(st);
  drawAct(st);
  drawMore(st);
  setWaterMode(st.mode || "real");
  document.body.classList.toggle("wide", !!(story && st.wide));   // a wide view keeps the map's place names; a close one has only its own label
  if (story) { goStory(st); return; }
  const watching = st.watch && wetAt === null;
  flyTo(st.pose(), () => { if (watching && phase === "watch" && STATIONS[idx] === st) setPlaying(true); });
  if (watching) { phase = "watch"; setSpeed(WATCH); setPlaying(false); }   // the water starts once the camera lands
  else if (S.time < st.until - 30) { phase = "run"; runFrom = S.time; setSpeed(FAST); setPlaying(true); }
  else { phase = "hold"; setPlaying(false); }
  liveClock = 1;
}

// The story: carry the recording forward to the stop's moment over a few seconds (or jump, going back or far),
// then hold there while the card is read.
function goStory(st) {
  compareWith(st.compare || 0);
  if (st.pin) setProbe(st.pin);
  world.hidePin(!st.pin);                            // a stop that doesn't use the marker doesn't show it
  const at = target(st), now = sim.playTime, gap = at - now, roll = st.roll && !still.matches ? st.roll : null;
  arrived = null;
  Promise.resolve(st.pose()).then(p => {             // a view that frames the water waits for the recording's frame
    if (active && cur() === st) playShot(p, () => { if (cur() === st) arrived = st; streetSoon(); });
  });
  if (roll) { cueRoll(st, roll); return; }
  if (gap > 60 && idx > 0) { phase = "run"; runFrom = now; app.speed = gap / HOP; setPlaying(true); }
  else jumpTo(st);
  liveClock = 1;
}
// A stop that shows the water moving (`roll`: { from, secs }): the recording waits at `from` until the camera is there,
// then plays on to the stop's moment over that many seconds, and holds.
let arrived = null;
const still = matchMedia("(prefers-reduced-motion: reduce)");
function cueRoll(st, roll) {
  phase = "cue"; setPlaying(false); seeking = st; liveClock = 1;
  sim.seek(roll.from).then(() => { if (seeking === st) seeking = null; if (cur() === st) { readouts(); st.cued = true; } });
  st.cued = false;
}
function startRoll(st) {
  phase = "run"; runFrom = sim.playTime; app.speed = Math.max(1, (target(st) - runFrom) / st.roll.secs); setPlaying(true);
}

// Jump the recording to a story stop's moment and hold there. Until its frames are in, the live line says where
// it's going rather than the moment still showing.
function jumpTo(st) {
  phase = "hold"; setPlaying(false); seeking = st;
  sim.seek(target(st)).then(() => { if (seeking === st) seeking = null; landed(st); });
}

// The recording has reached a story stop's moment: let the stop look at the water now (`arrive`, e.g. to put the
// pin where it is deepest), then write its card and its thing to do with the figures of that moment.
function landed(st) {
  if (cur() !== st) return;
  const p = st.arrive?.();
  if (p) setProbe(p);
  readouts();
  $("tourBody").textContent = st.body();
  drawAct(st);
  if (walkLater?.st === st) { const w = walkLater; walkLater = null; w.go(); } else walkLater = null;
}

function hold() {
  phase = "hold"; setPlaying(false);
  const st = cur();
  if (story) { jumpTo(st); return; }
  if (st.last) $("tourBody").textContent = st.body();   // the peak figures are final now
}

async function start() {
  if (S.scene === "cbd") return startStory();
  if (!S.proc) return;
  story = null; STATIONS = SAMPLE;
  if (!active) saved = { folded: $("panel").classList.contains("folded"), speed: app.speed, mode: waterMode() };
  active = true;
  document.body.classList.add("touring");
  $("tour").hidden = false;
  setFold(true);
  clearLevees();
  setPreset(1);            // Like 2022
  resetWater();
  setPlaying(false);
  house = null; wetAt = null;
  go(0);
}

// The story of the recorded flood that is showing (the one the site opens on if none is): load it if need be, then from its start.
const until = (ok, ms = 20000) => new Promise(res => {
  const t0 = performance.now(), tick = () => (ok() ? res(true) : performance.now() - t0 > ms ? res(false) : requestAnimationFrame(tick));
  tick();
});
export const followStory = year => startStory(year);   // the menu's way in: that flood's story, whichever one is on screen
async function startStory(pick) {
  const year = pick || app.replayYear || comparingYear() || FIRST;
  if (!active) saved = { folded: $("panel").classList.contains("folded"), speed: app.speed, mode: waterMode(), compare: comparingYear(), probe: app.probe };
  // The story is of the real flood (its cards speak of Council's map), so a what-if gives way to it.
  if (app.whatif) { $("tourBtn").disabled = true; await setWhatIf(""); drawWhatIf(); $("tourBtn").disabled = false; }
  // the recording itself, not only the choice: while a new year loads, the old recording still plays
  const real = () => sim.recording && !sim.recording.header.key && String(sim.recording.header.event) === String(year) && app.replayKey === String(year) && !app.handoff;
  if (!real()) {
    $("tourBtn").disabled = true;
    const ok = (await playEvent(year)) && (await until(real));
    $("tourBtn").disabled = false;
    if (!ok) { saved = null; return; }
  }
  const sc = storyStations();
  if (!sc) { saved = null; return; }
  await sc.settle();                                 // the moments it reads from the recording
  story = sc; STATIONS = sc.stations; trip = null;
  active = true;
  watchSeen(true);
  document.body.classList.add("touring", "story");
  view.story = true;                                 // no tilt-shift: at story distances it blurs half the frame
  $("tour").hidden = false;
  setFold(true);
  setPlaying(false);
  go(0);
}

function end(resume = true) {
  if (!active) return;
  active = false;
  const onFoot = directed(), st = cur();
  endFlights();
  endShot();
  clearLift();
  if (onFoot && st?.pin) { const x = cellX(st.pin.i), z = cellZ(st.pin.j); flyToView(orbitPose(new THREE.Vector3(x, groundAt(x, z), z), -40, 46, 420)); }   // up out of the street, over the same spot
  document.body.classList.remove("touring", "story", "wide");
  $("tour").hidden = true;
  if (story) { drawAct({}); art?.el.remove(); art = null; closeInspect(); sceneNote(null); world.hidePin(false); view.story = false; watchSeen(false); trip = null; }
  setFold(saved.folded);
  if (story) { app.speed = saved.speed; compareWith(saved.compare); if (resume) setProbe(saved.probe); readouts(); }
  else setSpeed(saved.speed);
  setWaterMode(saved.mode);
  setPlaying(resume);
  ($("tourBtn").offsetParent ? $("tourBtn") : $("sStory")).focus({ preventScroll: true });
}

// The story's last stop: step into the street where the flood rose fastest.
function walkStory() {
  const p = story.spot(STATIONS[STATIONS.length - 1].walk || STATIONS[idx].walk);
  end(false);
  walkNear(p.x, p.z);
}

// Step into the street in front of the house we followed, on its road side.
function walkHouse() {
  const hs = house || pickHouse();
  end(true);
  const side = facesWest(hs) ? -1 : 1;              // stand on the road side, facing the front door
  walkAt(cellX(hs.i + side * 3), cellZ(hs.j), side < 0 ? -Math.PI / 2 : Math.PI / 2);
}

// The building the visitor opens a card on during the story (a tap on a roof, or "Show me this one"), for the
// ending's line about it: the card's pin is at the building's door, so its cell is the probe's.
let seenObs = null;
function watchSeen(on) {
  seenObs?.disconnect(); seenObs = null;
  if (!on) return;
  let was = document.body.classList.contains("inspecting");
  seenObs = new MutationObserver(() => {
    const now = document.body.classList.contains("inspecting");
    if (now && !was && story) story.seen = { ...app.probe };
    was = now;
  });
  seenObs.observe(document.body, { attributes: true, attributeFilter: ["class"] });
}

export function initTour() {
  $("tourDots").addEventListener("click", e => { const b = e.target.closest(".ch"); if (b && story) go(+b.dataset.k); });
  $("tourBtn").addEventListener("click", () => start());
  $("sStory")?.addEventListener("click", () => start());
  $("tourClose").addEventListener("click", () => end(true));
  addEventListener("keydown", e => {
    if (!active || (isWalking() && !directed()) || e.target.closest?.("input, textarea, select")) return;   // walking, the keys move you
    if (directed() && e.key.startsWith("Arrow")) e.stopPropagation();   // the story's keys here, not the walker's
    if (e.key === "Escape" && $("drawer").hidden) end(true);
    else if (e.key === "ArrowRight" && !STATIONS[idx].last) go(idx + 1);      // main stop to main stop
    else if (e.key === "ArrowLeft" && trip) go(idx);                          // out of a side trip, back to its stop
    else if (e.key === "ArrowLeft" && idx > 0) go(idx - 1);
  }, true);                                          // capture: decide before hud.js closes the drawer on Esc
  // The tour knows the sample suburb and the CBD's recordings; a dropped DEM hides it (and ends a tour in progress).
  controls.addEventListener("start", takeCamera);    // a drag, pinch or scroll ends a shot's slow move where it is
  world.rebuilds.addEventListener("before", () => end(false));
  world.rebuilds.addEventListener("after", () => { $("tourBtn").hidden = !S.proc && S.scene !== "cbd"; });
}

// ---------- checking the story's views (dev console) ----------
// __storyCheck(): for every stop of the 2022, 2011 and 1974 stories, project the land over 30 cm deep at the stop's
// moment through the stop's camera (no rendering) and say how much of it lies on screen, under the card and in
// the part of the screen left free, and whether the marker is in that free part. From the air a stop passes with the
// marker in the free part and 40% of the water (over 5 cm) within 150 m of it there; a stop with no marker, with 40% of
// all the water over 30 cm. On foot that measure means little (most of the water is behind you), so there, and at the
// guess, which looks at the river, `seen` counts instead: the share of the free picture that is water, following a line of
// sight from the camera through each part of it, walls in the way. It passes at 12% with nothing between the camera and
// the marker, and nothing within 1.5 m of the lens along the move (`room`). `seen` is given for every stop. Run it at the
// window size to judge: the card takes more of a small window.
const cellAt = (x, z) => { const i = Math.round((x + S.NX * S.DX / 2) / S.DX - 0.5), j = Math.round((z + S.NY * S.DX / 2) / S.DX - 0.5); return i < 0 || j < 0 || i >= S.NX || j >= S.NY ? -1 : j * S.NX + i; };
const STOREYS = 9;   // m: a wall's height for these lines of sight (the check has no roofs; from a street any wall is taller than the view)
function inSight({ pos }, x, z) {
  const n = Math.ceil(Math.hypot(x - pos.x, z - pos.z));
  for (let k = 1; k < n - 3; k++) { const c = cellAt(pos.x + (x - pos.x) * k / n, pos.z + (z - pos.z) * k / n); if (c < 0 || S.kind[c] === KIND.BUILDING) return false; }
  return true;
}
function waterSeen(pose, deep) {
  const { cam, w, h } = poseCamera(pose), card = cardBox(), q = new THREE.Vector3(), d = new THREE.Vector3();
  let all = 0, wet = 0;
  for (let y = 12; y < h; y += 24) for (let x = 12; x < w; x += 24) {
    if (card && x > card.l && x < card.r && y > card.t && y < card.b) continue;
    all++;
    d.set(x / w * 2 - 1, 1 - y / h * 2, 0.5).unproject(cam).sub(cam.position).normalize();
    if (d.y > 0) continue;
    const step = pose.street ? 1 : 5;
    for (let s = step; s < 4000; s += step) {
      q.copy(cam.position).addScaledVector(d, s);
      const c = cellAt(q.x, q.z);
      if (c < 0) { if (pose.street) break; if (q.y < 0) break; continue; }
      const g = groundAt(q.x, q.z);
      if (S.kind[c] === KIND.BUILDING) { if (q.y < g + STOREYS) break; continue; }
      if (S.kind[c] === KIND.CHANNEL) { if (q.y < S.stage) { wet++; break; } continue; }
      if (q.y <= g + deep[c]) { if (deep[c] > 0.03) wet++; break; }
    }
  }
  return all ? wet / all : 0;
}
// The nearest thing in front of the lens along a street shot's move, m (anything drawn, by casting rays: a pier, say, which the
// walls above don't know about). Under 1.5 m it fills the picture. A thin post can slip between the rays: look at the pictures too.
function lensRoom(pose) {
  const ray = new THREE.Raycaster(), hits = [], P = new THREE.Vector3(), Q = new THREE.Vector3(), end = pose.to || pose;
  ray.far = 6;
  for (const u of [0, 0.5, 1]) {
    const { cam } = poseCamera({ ...pose, pos: P.lerpVectors(pose.pos, end.pos, u), target: Q.lerpVectors(pose.target, end.target, u) });
    ray.camera = cam; cam.updateMatrixWorld();
    for (const x of [-0.6, -0.3, 0, 0.3, 0.6]) {
      ray.setFromCamera({ x, y: 0.2 }, cam);
      scene.traverseVisible(o => { if (o.isMesh && !o.isSkyMesh && o.geometry?.attributes.position?.array) o.raycast(ray, hits); });
    }
  }
  return hits.reduce((m, h) => Math.min(m, h.distance), 6);
}
async function storyCheck(years = [2022, 2011, 1974]) {
  const rows = [], pc = v => (v == null ? "–" : `${Math.round(v * 100)}%`);
  for (const y of years) {
    if (active) end(false);
    await playEvent(y);
    await until(() => sim.recording && !sim.recording.header.key && String(sim.recording.header.event) === String(y) && app.replayKey === String(y), 60000);
    await startStory();
    if (!story) continue;
    // every main stop and each of its side trips (a side trip is judged with its own card)
    const all = STATIONS.flatMap((st, k) => [[st, k], ...(st.more || []).map(s => [s, k])]);
    for (const [st, k] of all) {
      idx = k; trip = st.isSide ? st : null;         // the card as it would be at this stop, for its height
      $("tourTitle").textContent = st.title; $("tourBody").textContent = st.body();
      $("tourLim").hidden = !(st.first || st.last); $("tourLim").classList.toggle("last", !!st.last);
      $("tour").classList.toggle("end", !!st.last);
      nav(st); drawAct(st); drawMore(st); drawChapters();
      const pose = await st.pose();
      const pts = await wetPoints(sim.recording, target(st), 0.3), all = placeOnScreen(pts, pose);
      const deep = await depthsAt(sim.recording, target(st)), seen = waterSeen(pose, deep);
      let marker = "none", near = null;
      if (st.pin) {
        const x = cellX(st.pin.i), z = cellZ(st.pin.j), m = placeOnScreen([[x, groundAt(x, z) + (pose.street ? 0.5 : 5), z, 1]], pose);
        marker = m.free ? (pose.street && !inSight(pose, x, z) ? "behind a wall" : "free") : m.under ? "under card" : "off screen";
        const close = (await wetPoints(sim.recording, target(st), 0.05)).filter(p => Math.hypot(p[0] - x, p[2] - z) < 150);
        near = close.length ? placeOnScreen(close, pose).free : null;
      }
      const room = pose.street ? lensRoom(pose) : null;
      const pass = pose.street || (st.gate && !st.open) ? seen >= 0.12 && (!st.pin || marker === "free") && (room === null || room >= 1.5) : st.pin ? marker === "free" && (near === null || near >= 0.4) : !pts.length || all.free >= 0.4;
      rows.push({ flood: y, stop: st.isSide ? `${k + 1}+` : k + 1, title: st.title, words: st.body().split(/\s+/).length, wetCells: pts.length, onScreen: pc(all.on), underCard: pc(all.under), free: pc(all.free), nearMarker: pc(near), seen: pc(seen), room: room === null ? "–" : +room.toFixed(1), marker, pass });
    }
    end(false);
  }
  console.table(rows);
  return rows;
}
if (import.meta.env.DEV) {
  window.__storyCheck = storyCheck;
  // __shot({ eye: [x, z, h], look: [x, z, h] }), on foot, or __shot({ at: [x, z], az, el, dist }), from the air: try a shot from the
  // console (h: metres over the ground), at the stop showing (with no story open nothing drives a street shot past its landing: use walkAt).
  window.__shot = ({ street = true, eye, look, at, az, el, dist }) => { if (at) { playShot(orbitPose(new THREE.Vector3(at[0], groundAt(...at), at[1]), az, el, dist)); return true; } const v = ([x, z, h]) => new THREE.Vector3(x, groundAt(x, z) + h, z); playShot({ street, pos: v(eye), target: v(look) }); return true; };
  // __storyGo(k) shows main stop k (0-based), __storyGo(k, n) its side trip n; returns the card's title.
  window.__storyGo = (k, n) => { go(k); if (n != null) openTrip(STATIONS[idx].more[n]); return cur().title; };
  // __storyOpen(year, k, n): that flood's story, at main stop k (0-based) or its side trip n.
  window.__storyOpen = async (y, k = 0, n) => {
    if (active) end(false);
    await playEvent(y);
    await until(() => sim.recording && !sim.recording.header.key && String(sim.recording.header.event) === String(y) && app.replayKey === String(y), 60000);
    await startStory();
    return window.__storyGo(k, n);
  };
}

let strolled = false;   // the visitor is walking on their own from a stop
// Once a frame.
export function updateTour(dt) {
  if (!active) return;
  if ((isWalking() && !directed()) || (strolled && swooping())) { strolled = true; return; }   // stepped into the street from a stop: the walk has the camera
  if (strolled) {                                    // back out of it: over the spot, whatever the stop's own shot
    strolled = false;
    const p = cur().pin, x = p && cellX(p.i), z = p && cellZ(p.j);
    if (story && p) playShot(orbitPose(new THREE.Vector3(x, groundAt(x, z), z), -40, 46, 300));
  }
  // Phones: the card spans the bottom of the screen, so centre the view in what is left above it. Desktop:
  // the card covers only the middle of the bottom edge, so a smaller nudge is enough.
  if (!directed()) liftView(cardLift());
  updateFlight(dt);
  updateShot(dt);
  const st = cur();
  if (phase === "cue" && arrived === st && st.cued) startRoll(st);
  if (story) { if (phase === "run" && (sim.playTime >= target(st) - 1 || !app.playing)) hold(); }
  else if (phase === "run" && S.time >= st.until) hold();
  if (phase === "watch") {
    if (wetAt === null && houseWet(house)) wetAt = S.time;
    if ((wetAt !== null && S.time >= wetAt + 3 * MIN) || S.time >= st.until) hold();
  }
  liveClock += dt;
  if (liveClock < 0.25) return;
  liveClock = 0;
  art?.update({});
  const live = $("tourLive");
  live.replaceChildren(...(story && seeking === st ? `Going to ${story.when(target(st))}` : st.live()).split(SEP).flatMap((t, k) => {
    if (!k) return [t];
    const dot = document.createElement("span"); dot.className = "sep"; dot.textContent = "·";
    return [dot, t];
  }));
  let run, frac;
  if (story) {
    run = phase === "run" || phase === "cue" ? `Playing to ${story.when(target(st))}` : idx === 0 && !trip ? "Paused at the start of the recording" : `Paused at ${story.when(sim.playTime)} while you read`;
    $("tour").classList.toggle("playing", phase !== "hold");
    frac = phase === "cue" ? 0 : phase === "run" ? (sim.playTime - runFrom) / Math.max(1, target(st) - runFrom) : 1;
  } else if (phase === "run") { run = `Running the model to ${fmtT(st.until)}`; frac = (S.time - runFrom) / Math.max(1, st.until - runFrom); }
  else if (phase === "watch") { run = app.playing ? "Running at 1 minute a second" : "Starting when the camera lands"; frac = Math.min(1, S.time / st.until); }
  else { run = idx === 0 ? "Paused at the start" : `Paused at ${fmtT(S.time)} while you read`; frac = 1; }
  $("tourRun").textContent = run;
  $("tourBar").style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
}
