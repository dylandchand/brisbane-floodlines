// Who is looking. The simple view is for visitors who came to see where Brisbane floods, laid out like a
// newspaper's flood graphic: one sentence about the moment on screen with the three flood years, the story and a
// key, top left; Play, the clock and the timeline along the bottom with Walk the streets; and everything else
// (Council's outline, depth colours, the what-if, another flood beside it, help) one level down under More. The full view is the whole model panel. A first visit asks which; the answer is
// remembered, and Settings switches between them at any time. Switching only toggles body.simple (styles.css
// hides what each view leaves out) and, entering the simple view, puts the page in a state it can show.
import { S, summary } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { CBD_PRESETS } from "../sim/terrain.js";
import { EVENTS } from "../sim/validate.js";
import { app, playEvent, togglePlay, setPlaying, readouts, leadIn } from "./panels.js";
import { placeLoader, pickedEarly } from "./loader.js";
import { arriving } from "./arrival.js";
import { compareWith, comparingYear } from "./scorecard.js";
import { sharedLink } from "./share.js";
import { FIRST } from "./firstflood.js";
import { depthWords, meaning, speedAt } from "./depth.js";

const $ = id => document.getElementById(id);
const KEY = "flood-a-street:view";            // the project's old name; kept so saved choices survive the rename
const phone = matchMedia("(max-width: 720px)");
const stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

let simple = true, council = true, ready = false, chosen = null;
// The simple view opens a recording this many seconds of playback before its peak: about 4.7 hours of the 2022
// flood at the usual 3 minutes, with 14 ha already wet and most of the rise (20 to 74 buildings) still to come.
const LEAD = 20;
let helpLater = false;   // show the getting-around card once the camera has landed
let storyLater = false;  // start the flood story once the city is ready and the camera has landed
export const isSimple = () => simple;

// The clock, timeline and round Play belong to the panel; the simple view borrows them for its time bar. Each
// goes back where it came from (lent in order, returned in reverse, so a neighbour that was lent too is home).
const LENT = [["sPlay", "dbPlay"], ["clock", "dbClock"], ["timeline", "dbLine"], ["tlNext", "dbLine"], ["wiCmp", "deskTop", "sHead"]];
const homes = new Map();
function placeShared() {
  for (const [id, slot, after] of simple ? LENT : []) {
    const el = $(id);
    if (!homes.has(el)) homes.set(el, [el.parentNode, el.nextSibling]);
    if (after) $(after).after(el); else $(slot).append(el);
  }
  if (!simple) for (const [id] of [...LENT].reverse()) { const el = $(id), h = homes.get(el); if (h && el.parentNode !== h[0]) h[0].insertBefore(el, h[1]); }
}

// Before the panel loads, so it never shows the other view first. A first visit asks straight away, while the
// city loads behind the question, and holds the clock until the visitor has chosen, so the flood starts when
// they can see it.
export function applyStoredMode() {
  const m = stored();
  simple = m !== "full";
  app.lead = simple ? LEAD : 0;
  document.body.classList.toggle("simple", simple);
  placeShared();
  if (sharedLink()) council = sharedLink().council;
  if (m) return;
  if (sharedLink()) return;   // someone sent a link to a moment: show it in the simple view, without asking first
  app.hold = true;
  $("welcome").hidden = false;
  $("welcome").addEventListener("click", e => { const b = e.target.closest("[data-view]"); if (b) pickChoice(b); });
  $("welcome").querySelector(".choice.main").focus();
}

// The CBD event whose preset is selected (0 for High tide, a custom level or another scene).
function currentYear() {
  const p = S.scene === "cbd" && app.preset >= 0 ? CBD_PRESETS[app.preset] : null;
  return p ? EVENTS.find(e => e.preset === p.n)?.year || 0 : 0;
}

export async function setMode(m) {
  simple = m === "simple";
  app.lead = simple ? LEAD : 0;
  try { localStorage.setItem(KEY, simple ? "simple" : "full"); } catch { /* private mode */ }
  document.body.classList.toggle("simple", simple);
  placeShared();
  if (!simple) more(false);
  for (const b of $("modeSeg").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.view === (simple ? "simple" : "full")));
  if (simple) await simpleState(); else showNavHelp(false);
  drawSimple(); readouts();
}

// The simple view has no tools, no live model and no other scenes: put the levee and probe tools down and,
// unless a recorded flood is already playing, play one (the event picked last, else the one the site opens on).
async function simpleState() {
  document.querySelector('#tools [data-t="look"]').click();
  const year = currentYear();
  if (year && sim.recording && !app.handoff) council = comparingYear() !== 0;
  else await pick(year || FIRST);
  $("sCouncil").checked = council;
}

async function pick(year) {
  await playEvent(year);
  if (!council) compareWith(0);
  drawSimple();
}

// ---------- the first-visit choice ----------
// The card picked lifts and the rest fade for a quarter of a second (transform and opacity, which keep playing while
// the page is busy), then the question goes.
let picking = false;
function pickChoice(b) {
  if (picking) return;
  picking = true;
  const w = $("welcome");
  b.classList.add("chosen"); w.classList.add("picked");
  const go = () => { picking = false; b.classList.remove("chosen"); w.classList.remove("picked"); choose(b.dataset.view); };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) go(); else setTimeout(go, 260);
}
// "Follow the 2011 flood" is the simple view with the story started: the story's cards say how to get around
// and what the pink roofs are, so neither card pops up on top of it.
// Chosen before the city has loaded: remember it, and initMode finishes the job.
async function choose(m) {
  $("welcome").hidden = true;
  pickedEarly(m);                                // still loading: a line on the card says what happens next
  placeLoader();                                 // still loading: the bar moves out onto the map
  if (m === "story") { m = "simple"; storyLater = true; app.storyFirst = true; }   // the recording opens where the story starts
  if (!ready) { chosen = m; simple = m === "simple"; app.lead = simple ? LEAD : 0; document.body.classList.toggle("simple", simple); placeShared(); return; }
  app.hold = false;
  await setMode(m);
  if (storyLater) return;                        // the story picks its own moments
  if (sim.recording) { await sim.seek(leadIn(sim.recording)); setPlaying(false); document.body.classList.add("cue"); }   // paused at the opening moment: they press Play
  if (simple && !phone.matches) helpLater = true;   // on a phone, drag and pinch need no card; it's in the sheet
}

// ---------- getting around ----------
function showNavHelp(on) {
  $("navHelp").hidden = !on;
  $("hint").hidden = on;                         // the same spot on the map, and the same advice
  if (on) $("navOk").focus({ preventScroll: true });
}

// ---------- plain-language readout ----------
// One sentence that rewrites itself as the flood plays, then a key: one line per colour on the map, each led by
// that colour, with Council's hatching and another flood's line added while they show.
let lastPlay = "", frames = 0;
const n = v => v.toLocaleString("en-AU");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function moment() {
  const rp = app.replay;
  if (!rp) return "";
  const d = new Date(rp.clock0 + S.time * 1000 + 10 * 3600e3), h = d.getUTCHours(), m = d.getUTCMinutes();
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}, ${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}. `;
}
function drawSimple() {
  if (!simple) return;
  const year = currentYear();
  for (const b of $("sYears").querySelectorAll("button")) b.setAttribute("aria-pressed", String(+b.dataset.y === year));
  $("sCouncilT").textContent = `Hatching shows where Brisbane City Council mapped the ${year || "real"} flood, to set beside the model's water.`;
  $("sPeak").disabled = !sim.recording;
  $("sDepth").checked = $("legend").dataset.mode === "depth";
  const walk = $("walkBtn").getAttribute("aria-pressed") === "true";
  $("sWalk").setAttribute("aria-pressed", String(walk));
  $("sWalk").lastElementChild.textContent = walk ? "Pick a spot to stand" : "Walk the streets";
  if (S.scene !== "cbd") { $("sHead").textContent = ""; $("sKey").textContent = ""; return; }
  const r = summary(), rp = app.replay;
  if (sim.dry) { $("sHead").innerHTML = `${moment()}On a normal day the river stands about <b>1.0 m</b> above sea level at high tide, and these streets are dry.`; }
  else {
  let trend = "";
  if (rp) { const to = rp.peak - S.time; trend = Math.abs(to) < 1800 ? " and at its peak" : to > 0 ? " and rising" : " and falling"; }
  const wet = r.housesWet;
  $("sHead").innerHTML = `${moment()}The river is <b>${S.stage.toFixed(2)} m</b> above sea level${trend}. ` +
    (wet ? `<b class="wet">${n(wet)} ${wet === 1 ? "building has" : "buildings have"}</b> water at the door.` : "No building has water at the door yet.");
  }
  const c = app.probe.j * S.NX + app.probe.i, d = S.h[c];
  const line = (sw, html, cls = "") => `<p${cls && ` class="${cls}"`}><span class="sw ${sw}"></span><span>${html}</span></p>`;
  const depth = $("legend").dataset.mode === "depth";
  $("sKey").innerHTML =
    line("river", "The river") +
    line("roof", "Pink roof: water at the door", "k-roof") +
    line(depth ? "ramp" : "water", depth ? `Depth on land: pale shallow, dark deep (${r.wetHa.toFixed(r.wetHa < 10 ? 1 : 0)} ha)` : `Water on streets and parks: <b>${r.wetHa.toFixed(r.wetHa < 10 ? 1 : 0)} ha</b>`) +
    line("pin", S.kind[c] === 1 ? "Marker: on the river. Tap anywhere to move it." : d < 0.02 ? "Marker: dry here. Tap anywhere to move it." : `Marker: <b>${d.toFixed(2)} m</b> of water, ${depthWords(d)}. ${meaning(d, speedAt(c))}`, "k-pin");
}

// ---------- More: everything one level down ----------
export function more(open) {
  const card = $("moreCard");
  if (open === undefined) open = card.hidden;
  card.hidden = !open;
  $("moreBtn").setAttribute("aria-expanded", String(open));
  if (open) {
    const on = $("soundBtn").getAttribute("aria-pressed") === "true";
    $("mcSound").setAttribute("aria-pressed", String(on));
    $("mcSoundT").textContent = on ? "Sound: on" : "Sound: off";
    drawSimple();
  }
}

export function initMode() {
  for (const b of $("modeSeg").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.view === (simple ? "simple" : "full")));
  $("modeSeg").addEventListener("click", e => { const b = e.target.closest("button"); if (b) setMode(b.dataset.view); });
  addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    if (!$("welcome").hidden) choose("simple");
    else if (!$("moreCard").hidden) { more(false); $("moreBtn").focus(); }
    else if (!$("navHelp").hidden) showNavHelp(false);
  });

  $("sYears").addEventListener("click", e => { const b = e.target.closest("button"); if (b) pick(+b.dataset.y); });
  $("sPlay").addEventListener("click", () => { togglePlay(); drawPlay(); });
  $("sPeak").addEventListener("click", async () => {
    const r = sim.recording; if (!r) return;
    await sim.seek(r.header.peak); setPlaying(false); readouts(); drawSimple();
  });
  $("sCouncil").addEventListener("change", e => { council = e.target.checked; compareWith(council ? currentYear() : 0); });
  $("sWalk").addEventListener("click", () => { showNavHelp(false); more(false); $("walkBtn").click(); drawSimple(); });
  $("sHelp").addEventListener("click", () => { more(false); showNavHelp(true); });
  $("sDepth").addEventListener("change", e => { document.querySelector(`#waterMode [data-m="${e.target.checked ? "depth" : "real"}"]`).click(); drawSimple(); });
  $("moreClose").addEventListener("click", () => { more(false); $("moreBtn").focus(); });
  // The map buttons these stand for stay hidden in the simple view; More presses them.
  const via = (id, real) => $(id).addEventListener("click", () => { more(false); $(real).click(); });
  via("mcShare", "shareBtn"); via("mcSet", "setBtn"); via("mcAbout", "menuBtn");
  $("sPlaces").addEventListener("click", () => more(false));   // places.js opens the list
  $("mcSound").addEventListener("click", () => { $("soundBtn").click(); more(true); });
  $("navOk").addEventListener("click", () => showNavHelp(false));
  $("navClose").addEventListener("click", () => showNavHelp(false));
  $("sFull").addEventListener("click", () => { more(false); setMode("full"); });
  // "Limits" under the headline and on the story's first and last cards: the drawer's section on what the model isn't.
  document.addEventListener("click", e => { if (e.target.closest("[data-lim]")) $("aboutLink").click(); });

  ready = true;
  if (chosen) choose(chosen);
  else if (!$("welcome").hidden) $("welcome").querySelector(".choice.main").focus();
  else if (simple) simpleState().then(drawSimple);
}

// The Play button's label, as it changes (the end of a recording, the timeline); every frame, cheaply.
function drawPlay() {
  const on = app.playing && !document.body.classList.contains("loading");   // the first view opens paused
  const key = `${on}|${sim.atEnd}`;
  if (key === lastPlay) return;
  lastPlay = key;
  $("sPlayT").textContent = on ? "Pause" : sim.atEnd ? "Play again" : "Play";
  $("sPlay").classList.toggle("paused", !on);
}

// Once a frame.
export function updateMode() {
  if (storyLater && ready && sim.recording && !arriving() && !document.body.classList.contains("loading") && $("welcome").hidden) {
    storyLater = false; app.storyFirst = false;
    $("sStory").click();
  }
  if (helpLater && !arriving()) { helpLater = false; if (simple) showNavHelp(true); }
  drawPlay();   // the full view's phone sheet shows the round Play too (styles.css)
  if (!simple) return;
  if (++frames % 10 === 0) drawSimple();
}
