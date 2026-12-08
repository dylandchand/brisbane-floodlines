// Guided tour of the sample suburb: six stations, each a camera viewpoint and a short card, while the model
// replays a flood like February 2022 (river to 3.9 m at the tile edge, 30 mm/h rain) from a clean start.
// The replay is scripted only in when it pauses: arriving at a station, the model runs at full speed to that
// station's moment and then holds, so every visitor sees the same state at each card. Nothing is canned; every
// depth is computed live. Station moments come from running the preset headless (see CLAUDE.md): houses start
// getting wet about 0:31, the backswamp fills from 0:20 to 1:30, the peak (43 houses) settles about 1:40.
import * as THREE from "three/webgpu";
import { S, KIND, summary, houseWet } from "../sim/solver.js";
import { cellX, cellZ, groundAt, tileSpan } from "../world/layout.js";
import * as world from "../world/index.js";
import { orbitPose, flyTo, updateFlight, endFlights, liftView, clearLift } from "../camera/tour.js";
import { app, setPreset, setPlaying, setSpeed, setProbe, clearLevees, resetWater } from "./panels.js";
import { setFold } from "./hud.js";
import { walkAt } from "./walkhud.js";

const $ = id => document.getElementById(id);
const MIN = 60, FAST = 1200, WATCH = 60;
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
const STATIONS = [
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
let active = false, idx = 0, phase = "hold", runFrom = 0, saved = null, liveClock = 0;

// Water look, through the legend's own switch so the legend and its note follow.
const waterMode = () => $("legend").dataset.mode;
const setWaterMode = m => { if (waterMode() !== m) document.querySelector(`#waterMode [data-m="${m}"]`).click(); };

function nav(st) {
  const n = $("tourNav");
  n.innerHTML = "";
  const btn = (text, cls, fn) => { const b = document.createElement("button"); b.className = "btn" + (cls ? " " + cls : ""); b.textContent = text; b.addEventListener("click", fn); n.append(b); return b; };
  if (idx === 0) { btn("Start the tour", "main", () => go(1)).focus({ preventScroll: true }); return; }
  if (st.last) {
    btn("Walk this street", "main", walkHouse);
    btn("Explore on your own", "", () => end(true));
    btn("Replay", "", start);
    return;
  }
  btn("Back", "", () => go(idx - 1));
  btn("Next", "main", () => go(idx + 1));
}

function go(k) {
  idx = Math.max(0, Math.min(STATIONS.length - 1, k));
  const st = STATIONS[idx];
  st.enter?.();
  $("tourStep").textContent = `${idx + 1} of ${STATIONS.length}`;
  $("tourDots").innerHTML = STATIONS.map((_, k2) => `<i class="${k2 === idx ? "on" : ""}"></i>`).join("");
  $("tourTitle").textContent = st.title;
  $("tourBody").textContent = st.body();
  nav(st);
  setWaterMode(st.mode || "real");
  const watching = st.watch && wetAt === null;
  flyTo(st.pose(), () => { if (watching && phase === "watch" && STATIONS[idx] === st) setPlaying(true); });
  if (watching) { phase = "watch"; setSpeed(WATCH); setPlaying(false); }   // the water starts once the camera lands
  else if (S.time < st.until - 30) { phase = "run"; runFrom = S.time; setSpeed(FAST); setPlaying(true); }
  else { phase = "hold"; setPlaying(false); }
  liveClock = 1;
}

function hold() {
  phase = "hold"; setPlaying(false);
  const st = STATIONS[idx];
  if (st.last) $("tourBody").textContent = st.body();   // the peak figures are final now
}

function start() {
  if (!S.proc) return;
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

function end(resume = true) {
  if (!active) return;
  active = false;
  endFlights();
  clearLift();
  document.body.classList.remove("touring");
  $("tour").hidden = true;
  setFold(saved.folded);
  setSpeed(saved.speed);
  setWaterMode(saved.mode);
  setPlaying(resume);
  $("tourBtn").focus({ preventScroll: true });
}

// Step into the street in front of the house we followed, on its road side.
function walkHouse() {
  const hs = house || pickHouse();
  end(true);
  const side = facesWest(hs) ? -1 : 1;              // stand on the road side, facing the front door
  walkAt(cellX(hs.i + side * 3), cellZ(hs.j), side < 0 ? -Math.PI / 2 : Math.PI / 2);
}

export function initTour() {
  $("tourBtn").addEventListener("click", start);
  $("tourClose").addEventListener("click", () => end(true));
  addEventListener("keydown", e => {
    if (!active || e.target.closest?.("input, textarea, select")) return;
    if (e.key === "Escape" && $("drawer").hidden) end(true);
    else if (e.key === "ArrowRight" && !STATIONS[idx].last) go(idx + 1);
    else if (e.key === "ArrowLeft" && idx > 0) go(idx - 1);
  }, true);                                          // capture: decide before hud.js closes the drawer on Esc
  // The tour only knows the sample suburb; a dropped DEM hides it (and ends a tour in progress).
  world.rebuilds.addEventListener("before", () => { end(false); $("tourBtn").hidden = !S.proc; });
}

// Once a frame.
export function updateTour(dt) {
  if (!active) return;
  // Phones: the card spans the bottom of the screen, so centre the view in what is left above it. Desktop:
  // the card covers only the middle of the bottom edge, so a smaller nudge is enough.
  const card = $("tour").offsetHeight, phone = innerWidth <= 720;
  liftView(phone ? card / 2 : card * 0.3);
  updateFlight(dt);
  const st = STATIONS[idx];
  if (phase === "run" && S.time >= st.until) hold();
  if (phase === "watch") {
    if (wetAt === null && houseWet(house)) wetAt = S.time;
    if ((wetAt !== null && S.time >= wetAt + 3 * MIN) || S.time >= st.until) hold();
  }
  liveClock += dt;
  if (liveClock < 0.25) return;
  liveClock = 0;
  const live = $("tourLive");
  live.replaceChildren(...st.live().split(SEP).flatMap((t, k) => {
    if (!k) return [t];
    const dot = document.createElement("span"); dot.className = "sep"; dot.textContent = "·";
    return [dot, t];
  }));
  let run, frac;
  if (phase === "run") { run = `Running the model to ${fmtT(st.until)}`; frac = (S.time - runFrom) / Math.max(1, st.until - runFrom); }
  else if (phase === "watch") { run = app.playing ? "Running at 1 minute a second" : "Starting when the camera lands"; frac = Math.min(1, S.time / st.until); }
  else { run = idx === 0 ? "Paused at the start" : `Paused at ${fmtT(S.time)} while you read`; frac = 1; }
  $("tourRun").textContent = run;
  $("tourBar").style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
}
