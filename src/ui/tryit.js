// Try it yourself (?tryit, not offered to visitors yet): pick a real flood, change one thing (a wall drawn on the map,
// the river's backflow valves, the height of the river's peak), press Run, and the model runs the whole flood again
// while you watch (sim/tryrun.js). Then one plain answer: the buildings the change kept dry and the ones it wet,
// marked on the map (world/trymarks.js), set beside the model's replay of the real flood.
//
// What is compared: each building's deepest water at the door over the whole flood, this run's against the recording
// of the real one (spots.bin), both in the recordings' depth codes; a difference under 3 cm isn't called
// (compareDoors in sim/wholeflood.js). An unchanged run gives the recording's own answer (tests/gpu/tryit.html).
//
// While the panel is open the flood is lit as day (app.trying, main.js): the peaks came at night.
import "./tryit.css";
import * as THREE from "three/webgpu";
import { S, KIND, clearLevees } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { CBD_PRESETS } from "../sim/terrain.js";
import { EVENTS } from "../sim/validate.js";
import { DEPTH } from "../sim/replay.js";
import { buildWall, doorDepths, compareDoors, DOOR } from "../sim/wholeflood.js";
import { startRun, without } from "../sim/tryrun.js";
import * as world from "../world/index.js";
import { city } from "../world/city.js";
import { groundAt } from "../world/layout.js";
import { showMarks, showWall, clearMarks, updateMarks, marksShown } from "../world/trymarks.js";
import { controls, camera, renderer, params } from "../render/engine.js";
import { orbitPose } from "../camera/tour.js";
import { arriving, flyToView } from "./arrival.js";
import { app, playEvent, setPlaying, setWhatIf, recordingFor, readouts } from "./panels.js";
import { isSimple, setMode } from "./mode.js";
import { compareWith } from "./scorecard.js";
import { spotPeaks } from "./spots.js";

const $ = id => document.getElementById(id);
const START = 2011;                                 // the flood it opens on: the one the valves would have changed

// Opened by its link, without another: straight to that flood near its peak, so no first-visit question comes first
// (this module loads before ui/share.js reads the address).
if (!location.hash) history.replaceState(null, "", `${location.pathname}${location.search}#flood=${START}&at=2011-01-13T04:30&council=0`);

const st = {
  open: false, full: false, year: START,             // full: the full view was on, and comes back when the panel closes kind: "", height: 2, strokes: [], valves: null, peak: 0,
  phase: "edit",                                     // "edit", "run" or "done"
  run: null, answer: null, showReal: false, solver: "", t0: 0, wet: [], land: [],
};
const preset = y => CBD_PRESETS.find(p => p.n === EVENTS.find(e => e.year === y).preset);
const wallCells = () => [...new Set(st.strokes.flatMap(s => s.cells))];
const plural = (n, one, many = one + "s") => `${n.toLocaleString("en-AU")} ${n === 1 ? one : many}`;

// ---------- the change ----------
function change() {
  if (st.kind === "wall") { const cells = wallCells(); return cells.length ? { wall: { cells, height: st.height } } : null; }
  if (st.kind === "valves") return { valves: !preset(st.year).valves };
  if (st.kind === "river") return st.peak ? { peak: st.peak } : null;
  return null;
}
// The wall as it stands on the drawn ground (this thread's copy of the terrain only: the run builds its own).
function drawWall(on = true) {
  const had = clearLevees(); S.levKind = null;         // null: none stand, so the page has no levees to report clearing
  const cells = on && st.kind === "wall" ? wallCells() : [];
  if (cells.length) buildWall({ cells, height: st.height });
  showWall(cells, st.height);
  if (had || cells.length) world.refreshTerrain();
}

// ---------- what is on the map ----------
// The real flood at the moment most buildings had water at the door, with any wall drawn standing in it.
const worst = y => { const e = app.milestones?.events?.[y], k = e ? e.wet.indexOf(Math.max(...e.wet)) : 0; return e ? k * e.step : null; };
let turn = 0;
async function showReal(at = null) {
  const mine = ++turn, rec = await recordingFor(String(st.year));
  if (mine !== turn || !st.open) return;
  await sim.play(without(rec, st.phase === "edit" && st.kind === "wall" ? wallCells() : []), at ?? worst(st.year) ?? rec.header.peak);
  if (mine !== turn) return;
  setPlaying(false); readouts();
}
async function pickYear(y) {
  st.year = y; clearResult(); st.peak = 0; st.strokes = [];
  drawWall(); draw();
  await setWhatIf("");
  await playEvent(y);
  compareWith(0);
  await showReal();
  draw();
}

// Where the camera goes for each change: steep over the flooded streets to draw a wall; the valves' corner of the CBD.
// The place looked at sits in the middle of the map the card leaves clear: right of it, or under it on a phone.
function look(x, z, dist, el, az) {
  const phone = innerWidth <= 720, d = dist * (phone ? 1.5 : 1), a = az * Math.PI / 180;
  const tall = 2 * d * Math.tan(camera.fov * Math.PI / 360), right = phone ? 0 : 0.5 * $("tryCard").offsetWidth / innerHeight * tall, down = (phone ? 0.17 : -0.03) * tall / Math.sin(el * Math.PI / 180);
  const X = x - right * Math.cos(a) - down * Math.sin(a), Z = z + right * Math.sin(a) - down * Math.cos(a);
  flyToView(orbitPose(new THREE.Vector3(X, groundAt(x, z), Z), az, el, d), () => { controls.autoRotate = false; });
}
// A wall worth trying, for whoever would rather not draw: checked in the model first (tests/gpu/tryit.html?wall=).
// cells: [i0, j0, i1, j1], a straight line of 5 m cells. view: as VIEWS.
const EXAMPLE = {
  2011: { cells: [24, 247, 24, 254], height: 2, view: [-880, 190, 560, 58, -30], where: "across Hope Street at Fish Lane, South Brisbane" },
  2022: { cells: [98, 255, 98, 281], height: 3, view: [-540, 310, 700, 58, -30], where: "along the low ground beside Russell Street, South Bank" },
  1974: { cells: [269, 187, 276, 187], height: 2, view: [355, -125, 560, 52, 42], where: "across Edward Street near Margaret Street" },
};
function example() {
  const x = EXAMPLE[st.year]; if (!x) return;
  const [i0, j0, i1, j1] = x.cells;
  st.height = x.height; st.strokes = [{ cells: line({ i: i0, j: j0 }, { i: i1, j: j1 }), where: x.where }];
  tidy(st.strokes[0]); drawWall(); showReal(sim.playTime); draw(); look(...x.view);
}
const VIEWS = { wall: [-60, 20, 1500, 62, -42], valves: [150, -190, 1300, 50, -42], river: [-60, -40, 1850, 42, -42] };

// ---------- drawing a wall ----------
let pen = true, stroke = null;                      // pen: a drag draws; otherwise it moves the map
const drawing = () => st.open && st.phase === "edit" && st.kind === "wall" && pen && !/\b(walking|placing)\b/.test(document.body.className);
const line = (a, b) => {                             // the cells from a to b, edge to edge, so no water slips between corners
  const out = []; let { i, j } = a; const dx = Math.abs(b.i - i), dy = Math.abs(b.j - j), sx = Math.sign(b.i - i), sy = Math.sign(b.j - j);
  for (let n = dx + dy, e = dx - dy; ; n--) { out.push(j * S.NX + i); if (n <= 0) break; if (e > 0) { i += sx; e -= 2 * dy; } else { j += sy; e += 2 * dx; } }
  return out;
};
function wirePen() {
  const cv = renderer.domElement, take = e => { e.stopImmediatePropagation(); e.preventDefault(); };
  addEventListener("pointerdown", e => {
    if (e.target !== cv || !drawing() || e.button > 0) return;
    if (!e.isPrimary) { if (stroke) { st.strokes = st.strokes.filter(x => x !== stroke); stroke = null; drawWall(); draw(); } return; }   // a second finger: not a wall
    take(e);
    const at = world.aimAt(e); stroke = { id: e.pointerId, last: at, cells: at ? [at.j * S.NX + at.i] : [], moved: false };
    try { cv.setPointerCapture(e.pointerId); } catch { /* a pointer that has gone */ }
  }, true);
  addEventListener("pointermove", e => {
    if (!stroke || e.pointerId !== stroke.id) return;
    take(e);
    const at = world.aimAt(e); if (!at) return;
    if (stroke.last && (at.i !== stroke.last.i || at.j !== stroke.last.j)) {
      stroke.cells.push(...line(stroke.last, at));
      if (!stroke.moved) { stroke.moved = true; st.strokes.push(stroke); }
      stroke.dirty = true;
    }
    stroke.last = at;
  }, true);
  const end = e => {
    if (!stroke || e.pointerId !== stroke.id) return;
    take(e);
    const s = stroke; stroke = null;
    if (s.moved) { tidy(s); drawWall(); showReal(sim.playTime); }
    draw();
  };
  addEventListener("pointerup", end, true); addEventListener("pointercancel", end, true);
}
// A finished stroke: each cell once, and only where a wall can stand (not in the river or a building).
function tidy(s) {
  const all = [...new Set(s.cells)];
  s.river = all.filter(c => S.kind[c] === KIND.CHANNEL).length;
  s.cells = all.filter(c => S.kind[c] !== KIND.CHANNEL && S.kind[c] !== KIND.BUILDING);
  if (!s.cells.length) st.strokes = st.strokes.filter(x => x !== s);
}

// ---------- running ----------
function run() {
  const c = change(); if (!c || st.phase !== "edit") return;
  st.phase = "run"; st.wet = []; st.land = []; st.solver = ""; st.t0 = performance.now(); st.answer = null;
  const d = city.data, p = preset(st.year);
  const open = new Set(); S.kind.forEach((k, i) => { if (k !== KIND.CHANNEL && k !== KIND.BUILDING) open.add(i); });
  const at = new Map();                              // cell → its place in the run's list, for the doors
  st.run = startRun({
    files: { meta: d.meta, grid: d.grid, drains: d.drains, event: d.gauge.events[st.year], valves: p.valves }, year: st.year, change: c, cpu: params.has("cpu"),
    onStart: s => { st.solver = s; st.t0 = performance.now(); st.wet = []; st.land = []; at.clear(); },
    onFrame(k, codes) {
      const rec = st.run.recording;
      for (let i = at.size; i < rec.cells.length; i++) at.set(rec.cells[i], i);
      st.wet.push(S.houses.filter(h => h.ring.some(q => DEPTH[codes[at.get(q)] || 0] > DOOR)).length);
      let n = 0; for (let i = 0; i < codes.length; i++) if (DEPTH[codes[i]] > 0.05 && open.has(rec.cells[i])) n++;
      st.land.push(Math.round(n * S.DX * S.DX / 1e3));
      if (k === 1) sim.play(rec, 0).then(() => setPlaying(false));
    },
    onDone(r) { st.time = r; finish(); },
    onError(m) { st.phase = "edit"; st.run = null; st.trouble = `The run stopped: ${m}. Nothing was changed; you can press Run again.`; showReal(); draw(); },
  });
  draw();
}
function stopRun() { st.run?.stop(); st.run = null; st.phase = "edit"; showReal(); draw(); }

function finish() {
  const { recording: rec, codes } = st.run, peaks = spotPeaks(String(st.year));
  st.phase = "done"; st.showReal = false;
  const real = doorDepths(S.houses, peaks, DEPTH), now = doorDepths(S.houses, codes, DEPTH);
  const most = Math.max(...st.wet), k = st.wet.indexOf(most);
  st.answer = { ...compareDoors(real, now), most, t: k * rec.header.step, land: Math.max(...st.land) / 10, realLand: Math.max(...app.milestones.events[st.year].land) / 10 };
  if (st.kind === "wall") st.answer.wall = wallTale(peaks, codes);
  // The timeline and the line under it read a run as they read a recording's milestones.
  app.milestones.events[rec.header.key] = { frames: rec.header.frames, step: rec.header.step, wet: st.wet, land: st.land, start: st.wet[0], missed: null,
    marks: [{ kind: "most", t: k * rec.header.step, label: "Most buildings wet", detail: `${most} at once` }] };
  sim.seek(st.answer.t).then(() => { setPlaying(false); readouts(); });
  showMarks(st.answer.dry, st.answer.wet);
  draw(); $("tryHead").focus({ preventScroll: true });
}
// What became of the wall, read off the two floods: did the real one reach it, and did this one stand on top of it?
function wallTale(real, now) {
  const cells = wallCells(), topped = cells.filter(c => DEPTH[now[c]] > 0.05).length;
  if (topped) return topped > cells.length / 2 ? "over" : "part";
  return cells.some(c => [c, c - 1, c + 1, c - S.NX, c + S.NX].some(e => S.kind[e] !== KIND.CHANNEL && DEPTH[real[e] || 0] > 0.05)) ? "held" : "dry";
}
// The same moment in the run and in the real flood, one press apart.
async function flip(real) {
  if (st.phase !== "done" || real === st.showReal) return;
  st.showReal = real; const at = sim.playTime, playing = app.playing;
  marksShown(!real); drawWall(!real);
  if (real) await showReal(at); else { turn++; await sim.play(st.run.recording, at); }
  setPlaying(playing); draw(); readouts();
}
function clearResult() {
  if (st.phase === "run") st.run?.stop();
  clearMarks();
  if (st.run) delete app.milestones?.events?.[st.run.recording.header.key];
  st.run = null; st.answer = null; st.showReal = false; st.phase = "edit"; st.trouble = "";
}
const adjust = () => { clearResult(); drawWall(); showReal(); draw(); };
// Undo: the last stretch of wall; or, once run, the change itself. Start again: nothing changed, nothing chosen.
function undo() {
  if (st.phase === "done") { st.strokes = []; st.peak = 0; if (st.kind === "valves") st.kind = ""; adjust(); return; }
  if (st.kind === "wall") st.strokes.pop(); else if (st.kind === "river") st.peak = 0; else st.kind = "";
  adjust();
}
function again() { st.kind = ""; st.strokes = []; st.peak = 0; st.height = 2; adjust(); look(...VIEWS.river); }

// ---------- the panel ----------
const KINDS = [
  ["wall", "Build a wall", "Draw it on the map"],
  ["valves", "Drain valves", "They stop the river coming up the pipes"],
  ["river", "River height", "Make the peak higher or lower"],
];
const ICON = {
  wall: '<path d="M3 19h18M4 19v-9h16v9M4 14.500h16M9 10v4.500M15 10v4.500M12 14.500V19"/>',
  valves: '<circle cx="12" cy="12" r="8"/><path d="M12 4v16M4 12h16"/>',
  river: '<path d="M3 17c2.500 0 2.500-1.500 4.500-1.500S10 17 12 17s2.500-1.500 4.500-1.500S19 17 21 17M12 12V4M8.500 7.500L12 4l3.500 3.500"/>',
};
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const m2 = v => v.toFixed(2);

function options() {
  const p = preset(st.year);
  if (st.kind === "wall") {
    const cells = wallCells().length, river = st.strokes.some(s => s.river > 1), where = st.strokes.length === 1 && st.strokes[0].where;
    return `<p>${cells ? `<b>About ${Math.max(5, Math.round(cells * S.DX / 10) * 10)} m of wall</b>${where ? ` ${where}` : ""}, ${st.height} m high. Draw more, or run it.` : `<b>Drag on the map</b> to draw a wall across a flooded street, from building to building.`}${river ? " It stops at the river: this model can't hold the river itself back." : ""}${EXAMPLE[st.year] && !cells ? ` <button class="linkbtn" data-do="example">Show me one</button>` : ""}</p>
      <div class="try-row"><span class="lab" id="tryHl">Height</span><div class="seg mini" role="group" aria-labelledby="tryHl">${[1, 2, 3].map(h => `<button data-h="${h}" aria-pressed="${h === st.height}">${h} m</button>`).join("")}</div>
      <div class="seg mini" role="group" aria-label="What dragging does"><button data-pen="1" aria-pressed="${pen}">Draw</button><button data-pen="0" aria-pressed="${!pen}">Move map</button></div></div>`;
  }
  if (st.kind === "valves") return p.valves
    ? `<p>Since 2011, valves on five river outlets near Margaret Street close when the river rises. This run leaves them <b>open</b>, as if they had failed.</p>`
    : `<p>In ${st.year} the river came up the stormwater pipes into the city's low streets. This run has the five valves fitted near Margaret Street since then, <b>shut</b>.</p>`;
  if (st.kind === "river") {
    return `<label for="tryPeak">River's peak <output>${peakWords()}</output></label>
      <input type="range" id="tryPeak" min="-0.5" max="0.5" step="0.1" value="${st.peak}">`;
  }
  return "";
}
function peakWords() {
  const top = Math.max(...(city.data?.gauge.events[st.year].levels || [0]));
  return st.peak ? `${m2(top + st.peak)} m, ${Math.abs(st.peak).toFixed(1)} m ${st.peak > 0 ? "higher" : "lower"}` : `${m2(top)} m, as it was`;
}
// What this run can't say, where its result is read.
const LIMIT = {
  wall: "The river here is held at its recorded level, so this can't show the water a wall would push onto someone else, and real flood walls are engineering decisions.",
  valves: "Only the river's water is in this run, not the rain that shut valves hold in the pipes, and real valves are engineering decisions.",
  river: "The whole recorded rise is stretched or squeezed to the new peak: it shows how much a little height matters, not a flood anyone forecast.",
};
const DID = { wall: "your wall", valves: "", river: "" };
const did = () => (st.kind === "valves" ? `the valves ${preset(st.year).valves ? "open" : "shut"}` : st.kind === "river" ? `the river ${Math.abs(st.peak).toFixed(1)} m ${st.peak > 0 ? "higher" : "lower"}` : DID.wall);

function answer() {
  const a = st.answer, dry = a.dry.length, wet = a.wet.length;
  const head = dry || wet
    ? [dry && `<b class="dry">${plural(dry, "building")} kept dry</b>`, wet && `<b class="wet">${dry ? wet : plural(wet, "building")} newly wet</b>`].filter(Boolean).join(", ") + "."
    : "No building changed.";
  const less = a.less.length, more = a.more.length, helped = dry || less;
  const tale = { over: "Water went over the top of your wall.", part: "Water went over part of your wall.", dry: "The water never came as far as your wall: try one across a street that floods.",
    held: helped ? "" : "Water didn't go over your wall, but it got behind it another way: round an end, or up through the street drains." }[a.wall] || "";
  return `<p class="try-head" id="tryHead" tabindex="-1">${head}</p>
    <p>${tale ? tale + " " : ""}In the model's replay of ${st.year}, <b>${a.real}</b> buildings had water at the door at some time. With ${did()}: <b>${a.now}</b>.${less ? ` ${less === a.real - dry ? "All of those" : plural(less, "other building")} still got wet, but at least 10 cm less.` : ""}${more ? ` ${more === a.real ? `All ${more}` : plural(more, "building")} got at least 10 cm more.` : ""}${a.close.length ? ` ${plural(a.close.length, "building")} ${a.close.length === 1 ? "is" : "are"} too close to call.` : ""}</p>
    <p class="try-key">${st.kind === "wall" && !st.showReal ? `<span><i class="wall"></i>Your wall</span>` : ""}${dry && !st.showReal ? `<span><i class="dry"></i>Kept dry</span>` : ""}${wet && !st.showReal ? `<span><i class="wet"></i>Newly wet</span>` : ""}<span><i class="pink"></i>Water at the door now</span></p>
    <div class="seg mini" role="group" aria-label="Which flood is on the map"><button data-real="0" aria-pressed="${!st.showReal}">Your flood</button><button data-real="1" aria-pressed="${st.showReal}">The real one</button></div>
    <p class="limits">${LIMIT[st.kind]} <button class="linkbtn" data-lim>Limits</button></p>`;
}

function draw() {
  const card = $("tryCard"); if (!card) return;
  card.hidden = !st.open;
  document.body.classList.toggle("trying", st.open);
  document.body.classList.toggle("trypen", drawing());
  card.dataset.phase = st.phase;
  if (!st.open) return;
  const body = $("tryBody");
  if (st.phase === "edit") {
    body.innerHTML = `
      <p class="try-ask">Change one thing in a real flood, run it again, and see which buildings stay dry.</p>
      <div class="s-years" role="group" aria-label="Pick a flood">${[2022, 2011, 1974].map(y => `<button data-y="${y}" aria-pressed="${y === st.year}"><b>${y}</b></button>`).join("")}</div>
      <div class="try-kinds" role="group" aria-label="What to change">${KINDS.map(([k, t, s]) => `<button data-k="${k}" aria-pressed="${k === st.kind}">${svg(ICON[k])}<span><b>${t}</b><small>${s}</small></span></button>`).join("")}</div>
      ${st.kind ? `<div class="try-opt">${options()}</div>` : ""}
      ${st.trouble ? `<p class="try-trouble">${st.trouble.replace(/[<>&]/g, "")}</p>` : ""}`;
  } else if (st.phase === "run") {
    body.innerHTML = `<p class="try-head">Running the ${st.year} flood with ${did()}.</p>
      <div class="try-bar" role="progressbar" aria-label="How much of the flood has run" aria-valuemin="0" aria-valuemax="100"><i id="tryBar"></i></div>
      <p id="tryNow">Starting the model…</p>`;
  } else {
    body.innerHTML = answer();
  }
  drawNav();
}
function drawNav() {
  const c = change(), b = (act, words, cls = "", off = false) => `<button class="btn ${cls}" data-do="${act}" ${off ? "disabled" : ""}>${words}</button>`;
  $("tryNav").innerHTML = st.phase === "edit" ? b("run", `Run the ${st.year} flood`, "main", !c) + (c ? b("undo", "Undo") : "")
    : st.phase === "run" ? b("stop", "Stop") : b("adjust", "Change it", "main") + b("undo", "Undo") + b("again", "Start again");
}

function open(on) {
  st.open = on; app.trying = on;
  if (on) {
    $("moreCard").hidden = true; $("navHelp").hidden = true; $("inspect")?.querySelector("#inClose")?.click();
    draw(); pickYear(st.year);
  } else {
    clearResult(); st.kind = ""; st.strokes = []; drawWall(); turn++;
    const at = sim.playTime; recordingFor(String(st.year)).then(r => sim.play(r, at)).then(readouts);
    draw();
    if (st.full) { st.full = false; setMode("full"); }
  }
}

export function initTryIt() {
  const card = document.createElement("section");
  card.className = "card trycard"; card.id = "tryCard"; card.hidden = true; card.setAttribute("aria-label", "Try it yourself");
  card.innerHTML = `<div class="nh-hd"><h2>Try it yourself</h2><button class="icon" data-do="close" aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <div class="try-body" id="tryBody"></div><div class="try-nav" id="tryNav"></div>`;
  $("deskTop").after(card);
  // The way back in once closed: beside the story, under the year buttons.
  const b = document.createElement("button");
  b.className = "btn s-story try-open"; b.innerHTML = `${svg(ICON.wall)}<span><b>Try it yourself</b><small>Change one thing and run this flood again</small></span>`;
  b.addEventListener("click", () => { const y = app.replayYear; if (y) st.year = y; open(true); });
  $("sStory").after(b);

  const DO = { run, stop: stopRun, undo, again, adjust, example, close: () => open(false) };
  card.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    const q = b.dataset;
    if (q.do) DO[q.do]();
    else if (q.y) { if (+q.y !== st.year) pickYear(+q.y); }
    else if (q.k) { st.trouble = ""; if (st.kind !== q.k) { st.kind = q.k; pen = true; adjust(); look(...VIEWS[q.k]); } }
    else if (q.h) { st.height = +q.h; drawWall(); showReal(sim.playTime); draw(); }
    else if (q.pen) { pen = !!+q.pen; draw(); }
    else if (q.real) flip(!!+q.real);
  });
  card.addEventListener("input", e => {
    if (e.target.id !== "tryPeak") return;
    st.peak = Math.round(+e.target.value * 10) / 10;
    e.target.previousElementSibling.lastElementChild.textContent = peakWords(); drawNav();   // the slider itself stays put while it is dragged
  });
  wirePen();
  requestAnimationFrame(function wait() {
    if (document.body.classList.contains("loading") || !sim.recording || arriving() || !spotPeaks(String(START))) { requestAnimationFrame(wait); return; }
    st.full = !isSimple();
    (st.full ? setMode("simple") : Promise.resolve()).then(() => { open(true); requestAnimationFrame(frame); });
  });
  if (import.meta.env.DEV) window.__tryit = { st, run, open, draw, finish };
}

// The share of a run's work done by frame k. On the CPU a flooded hour costs about three times a dry one (only wet
// ground is worked), so hours are weighed by the land the real flood had under water; the card takes them all alike.
function spent(k) {
  const land = app.milestones.events[st.year].land, w = v => (st.solver === "cpu" ? 1 + v / 150 : 1);
  let a = 0, b = 0; land.forEach((v, n) => { b += w(v); if (n < k) a += w(v); });
  return Math.min(1, a / b);
}

// Once a frame: the wall under the finger, the badges, and a run's progress, the water following the latest frame.
let last = 0, drawnAt = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (!st.open) return;
  if (!isSimple()) { st.full = false; open(false); return; }   // the full view picked meanwhile: its panels need the room
  if (stroke?.dirty) { stroke.dirty = false; drawWall(); }
  updateMarks();
  if (st.phase !== "run" || !st.run) return;
  const rec = st.run.recording;
  if (sim.recording === rec) { const gap = rec.until - sim.playTime; if (gap > 0) sim.tick(Math.min(gap, gap * dt * 4 + 60 * dt)); }
  if (now - drawnAt < 250) return;
  drawnAt = now;
  const f = Math.max(0, rec.got - 1) / (rec.header.frames - 1), s = (now - st.t0) / 1000, g = spent(rec.got), left = f > 0.02 ? s / g * (1 - g) : 0;
  const bar = $("tryBar"); if (!bar) return;
  bar.style.transform = `scaleX(${f.toFixed(3)})`; bar.parentNode.setAttribute("aria-valuenow", String(Math.round(f * 100)));
  if (rec.got > 1) $("tryNow").textContent = `${plural(st.wet.at(-1), "building")} with water at the door. ${left > 90 ? `About ${Math.round(left / 60)} minutes to go` : left > 5 ? `About ${Math.ceil(left / 5) * 5} seconds to go` : left ? "Nearly there" : ""}${left ? "." : ""}${st.solver === "cpu" && left > 90 ? " This browser runs the model without the graphics card, which is slower. You can look round the map meanwhile." : ""}`;
}
