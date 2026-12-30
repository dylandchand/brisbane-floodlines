// Who is looking. The simple view is for visitors who came to see where Brisbane floods, and shows only what the
// moment needs: one sentence about what is happening with the three floods and two ways in (the story, a walk),
// top left, and time along the bottom. Everything else (compare floods, depth as colours, flood lines, a normal day,
// a warmer sea, help, sound, settings, the full view) waits under one button, More to see, on the map and on
// foot. The full view is the whole model panel; its way back is by its title. A first visit asks where to start and
// the answer is remembered. Switching only toggles body.simple (styles.css and desk.css hide what each view leaves
// out) and, entering the simple view, puts the page in a state it can show.
import "./desk.css";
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
import { spillingCount } from "../world/pipes.js";
import { hidePin } from "../world/index.js";
import { camera, controls } from "../render/engine.js";
import { AT_PEAK, clock12, dayLong, local, toPeak } from "./when.js";
import { front } from "../front/state.js";
import { openDrawer } from "./drawer.js";

const $ = id => document.getElementById(id), body = document.body.classList;
const KEY = "flood-a-street:view";            // the project's old name; kept so saved choices survive the rename
const phone = matchMedia("(max-width: 720px)");
const stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

// council: whether Council's outline follows the flood picked. The simple view opens without it (More turns it on),
// unless a shared link asks for it or the visitor comes over from the full view with it showing.
let simple = true, council = false, fresh = true, ready = false, chosen = null;
// The simple view opens a recording this many seconds of playback before its peak: about 4.7 hours of the 2022
// flood at the usual 3 minutes, with 14 ha already wet and most of the rise (20 to 74 buildings) still to come.
const LEAD = 20;
let storyLater = false;  // start the flood story once the city is ready and the camera has landed
export const isSimple = () => simple;

// ---------- one set of controls, wherever they are needed ----------
// The timeline, the next moment's line, the round Play and the what-if's line belong to the panel. The simple view
// borrows them for its cards, and a walk (in either view) borrows the timeline for its own bar. Each goes back where
// it came from. On a phone the two ways in stand in the bottom card's row, under the thumb.
const LENT = [["sPlay", "dbPlay"], ["timeline", "dbLine"], ["tlNext", "dbLine"], ["wiCmp", "deskTop", "sHead"]];
const homes = new Map();
export function placeShared() {
  const lend = simple ? LENT : [], walking = body.contains("walking");
  for (const [id] of LENT) { const el = $(id); if (!homes.has(el)) homes.set(el, [el.parentNode, el.nextSibling]); }
  for (const [id, slot, after] of lend) { const el = $(id); if (after) $(after).after(el); else $(slot).append(el); }
  if (!simple) for (const [id] of LENT) { const el = $(id), h = homes.get(el); if (el.parentNode !== h[0]) h[0].insertBefore(el, h[1]); }
  if (walking) $("wLine").append($("timeline"));
}
function placeWays() { const w = $("sWays"); if (phone.matches) $("dbTabs").prepend(w); else $("sLimits").before(w); }

// Before the panel loads, so it never shows the other view first. A first visit asks straight away, while the
// city loads behind the question, and holds the clock until the visitor has chosen, so the flood starts when
// they can see it.
export function applyStoredMode() {
  const m = stored();
  simple = m !== "full";
  app.lead = simple ? LEAD : 0;
  document.body.classList.toggle("simple", simple);
  if (/[?&]layout=bar\b/.test(location.search)) body.add("lay-bar");   // the other first view, to compare (desk.css)
  placeShared(); placeWays();
  phone.addEventListener("change", placeWays);
  if (sharedLink()) council = sharedLink().council;
  if (front.menu) { app.hold = true; return; }   // the way in asks instead (front/front.js)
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
  more(false); showNavHelp(false);
  if (simple) await simpleState(); else { fresh = false; hidePin(false); }
  drawSimple(); readouts();
}

// The simple view has no tools, no live model and no other scenes: put the levee and probe tools down and,
// unless a recorded flood is already playing, play one (the event picked last, else the one the site opens on).
async function simpleState() {
  document.querySelector('#tools [data-t="look"]').click();
  const year = currentYear();
  if (fresh && !sharedLink()) compareWith(0);        // the flood opened with Council's outline on, as the full view has it
  fresh = false;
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
let picking = false, byKey = false;
function pickChoice(b) {
  if (picking) return;
  picking = true;
  byKey = b.matches(":focus-visible");
  const w = $("welcome");
  b.classList.add("chosen"); w.classList.add("picked");
  const go = () => { picking = false; b.classList.remove("chosen"); w.classList.remove("picked"); choose(b.dataset.view); };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) go(); else setTimeout(go, 260);
}
// "Follow the 2011 flood" is the simple view with the story started: the story's cards say how to get around
// and what the pink roofs are, so neither card pops up on top of it.
// Chosen before the city has loaded: remember it, and initMode finishes the job.
export const startWith = m => choose(m);     // the way in's answer (front/doors.js)
async function choose(m) {
  $("welcome").hidden = true;
  pickedEarly(m);                                // still loading: a line on the card says what happens next
  placeLoader();                                 // still loading: the bar moves out onto the map
  if (m === "story") { m = "simple"; storyLater = true; app.storyFirst = true; }   // the recording opens where the story starts
  if (!ready) { chosen = m; simple = m === "simple"; app.lead = simple ? LEAD : 0; document.body.classList.toggle("simple", simple); placeShared(); return; }
  app.hold = false;
  await setMode(m);
  if (storyLater) return;                        // the story picks its own moments
  if (sim.recording) { await sim.seek(leadIn(sim.recording)); setPlaying(false); body.add("cue"); }   // paused at the opening moment: they press Play
  if (byKey) $(simple ? "sPlay" : "play").focus({ preventScroll: true });   // whoever chose with the keyboard is put on the next thing to press
}

// ---------- help ----------
// Only when asked for: what to press and what the colours mean, on the map or on foot.
let helpFrom = null;
function showNavHelp(on) {
  if ($("navHelp").hidden === !on) return;
  $("navHelp").hidden = !on;
  if (on) { helpFrom = opener(); $("navHelpT").focus({ preventScroll: true }); $("navHelp").scrollTop = 0; }
  else if ($("navHelp").contains(document.activeElement) || document.activeElement === document.body) helpFrom?.focus({ preventScroll: true });
}

// ---------- the sentence ----------
// One sentence that rewrites itself as the flood plays, with the key to the pink roofs in it; the clock is in the bar.
let lastPlay = "", frames = 0;
const n = v => v.toLocaleString("en-AU");
const put = (id, html) => { const el = $(id); if (el.dataset.was !== html) { el.dataset.was = html; el.innerHTML = html; } };   // touch the page only when the words change

// Which way the river is going at the City gauge now: from the hour round this moment, so a tide that falls back on the
// way to the peak isn't called rising. "top" as long as the clock says "the river's peak".
const TURN = 1800, LEVEL = 0.04;
function trend() {
  const r = sim.recording, rp = app.replay;
  if (!r || !rp) return "";
  const t = sim.playTime, st = r.header.stage, step = r.header.step, at = s => st[Math.max(0, Math.min(st.length - 1, Math.round(s / step)))];
  if (Math.abs(t - r.header.peak) < AT_PEAK) return "top";
  const b = Math.min(r.duration, t + TURN), a = Math.max(0, b - TURN * 2), d = at(a + TURN * 2) - at(a);   // a whole hour, at the ends too
  return d > LEVEL ? "up" : d < -LEVEL ? "down" : "level";
}
const GOING = { up: "The river is rising", down: "The river is falling", level: "The river is steady", top: "The river is at its highest" };
const going = () => GOING[trend()] || `The river is ${S.stage.toFixed(1)} m above sea level`;
function sentence() {
  if (sim.dry) return "This is a normal day: the river at an ordinary high tide, and every street dry.";
  const wet = summary().housesWet, r = sim.recording;
  if (wet) return `${going()}, and <b class="wet">${n(wet)} ${wet === 1 ? "building has" : "buildings have"}</b> water at the door: <span class="nb">the <span class="sw roof" aria-hidden="true"></span> pink ${wet === 1 ? "roof" : "roofs"}</span>.`;
  return `${going()}. No building has water at the door ${r && sim.playTime > r.header.peak ? "now" : "yet"}.`;
}
// Then a line for each other colour, once it is on the map: the ones chosen under More, and the drains' rings once the
// flood has been set going and the view is close enough to see them.
const RINGS = 1400;
function keyLines() {
  const line = (sw, words) => `<p><span class="sw ${sw}" aria-hidden="true"></span><span>${words}</span></p>`, out = [];
  if ($("legend").dataset.mode === "depth") out.push(line("ramp", "Depth on land: pale is shallow, dark is deep"));
  if (comparingYear()) out.push(line("hatch", `Where Council mapped the ${comparingYear()} flood`));
  if (!$("keyBeside").hidden) out.push(line("bside", $("keyBesideT").textContent));
  if (!sim.dry && !body.contains("cue") && spillingCount() && camera.position.distanceTo(controls.target) < RINGS) out.push(line("drain", "Rings: the river coming up street drains"));
  return out.join("");
}
function drawSimple() {
  if (!simple) return;
  const year = currentYear();
  for (const b of $("sYears").querySelectorAll("button")) b.setAttribute("aria-pressed", String(+b.dataset.y === year));
  const placing = body.contains("placing");
  $("sWalk").setAttribute("aria-pressed", String(placing));
  const cbd = S.scene === "cbd", rp = app.replay;
  put("sHead", cbd ? sentence() : "");
  put("sKey", cbd ? keyLines() : "");
  if (rp) {
    const d = local(rp.clock0 + S.time * 1000);
    put("sClk", clock12(d)); put("sDay", `${dayLong(d)}, <span class="nb">${toPeak(rp.peak - S.time)}</span>`);
  } else { put("sClk", ""); put("sDay", ""); }
}

// ---------- More to see: everything one level down ----------
const openers = ["sMore", "wMore"];
const opener = () => openers.map($).find(b => b?.offsetParent) || $("sPlay");
export function more(open) {
  const card = $("moreCard"), was = !card.hidden;
  if (open === undefined) open = card.hidden;
  if (open === was) return;
  if (open) { showNavHelp(false); for (const id of ["settings", "places"]) $(id).hidden = true; drawMore(); }
  card.hidden = !open;
  if (open) { card.scrollTop = 0; $("moreT").focus({ preventScroll: true }); }
  else if (card.contains(document.activeElement) || document.activeElement === document.body) opener().focus({ preventScroll: true });
}
function drawMore() {
  const on = $("soundBtn").getAttribute("aria-pressed") === "true";
  $("mcSound").setAttribute("aria-pressed", String(on));
  $("mcSoundT").textContent = on ? "Sound: on" : "Sound: off";
  $("sPeak").disabled = !sim.recording;
  $("sDepth").checked = $("legend").dataset.mode === "depth";
  const dry = body.contains("stays");
  $("mcDry").querySelector("b").textContent = dry ? "Back to the flood" : "See it dry";
  $("mcDry").querySelector("small").textContent = dry ? "The water as it was" : "This view on a normal day";
}

export function initMode() {
  $("toSimple").addEventListener("click", async () => { await setMode("simple"); $("sMore").focus({ preventScroll: true }); });
  // Before the drawer's and the walk's own Escape: one press closes one thing, the topmost.
  addEventListener("keydown", e => {
    if (e.key !== "Escape" || !$("drawer").hidden) return;
    const open = ["moreCard", "navHelp"].find(id => !$(id).hidden);
    if ($("welcome")?.hidden === false) choose("simple");   // the loading card takes it away once done
    else if (open) { if (open === "moreCard") more(false); else showNavHelp(false); e.stopImmediatePropagation(); }
  }, true);

  $("sYears").addEventListener("click", e => { const b = e.target.closest("button"); if (b) pick(+b.dataset.y); });
  $("sPlay").addEventListener("click", () => { togglePlay(); drawPlay(); });
  $("sPeak").addEventListener("click", async () => {
    const r = sim.recording; if (!r) return;
    if (sim.dry) $("sDry").click();
    if (phone.matches) more(false);                    // on a phone the card covers half the map: let it be seen
    await sim.seek(r.header.peak); setPlaying(false); readouts(); drawSimple();
  });
  $("mcDry").addEventListener("click", () => { $("sDry").click(); if (phone.matches) more(false); else setTimeout(drawMore, 60); });
  $("sCouncil").addEventListener("change", e => { council = e.target.checked; compareWith(council ? currentYear() : 0); });
  $("sWalk").addEventListener("click", () => { showNavHelp(false); more(false); $("walkBtn").click(); drawSimple(); });
  $("sDepth").addEventListener("change", e => { document.querySelector(`#waterMode [data-m="${e.target.checked ? "depth" : "real"}"]`).click(); drawSimple(); });
  for (const id of openers) $(id).addEventListener("click", () => more());
  $("moreClose").addEventListener("click", () => more(false));
  // The map buttons these stand for stay hidden in the simple view; More presses them.
  const via = (id, real) => $(id).addEventListener("click", () => { more(false); $(real).click(); });
  via("mcShare", "shareBtn"); via("mcSet", "setBtn"); $("mcAbout").addEventListener("click", () => openDrawer());
  $("sPlaces").addEventListener("click", () => more(false));   // places.js opens the list
  $("sHelp").addEventListener("click", () => { more(false); showNavHelp(true); });
  $("mcSound").addEventListener("click", () => { $("soundBtn").click(); drawMore(); });
  $("navClose").addEventListener("click", () => showNavHelp(false));
  $("sFull").addEventListener("click", async () => { more(false); await setMode("full"); $("toSimple").focus({ preventScroll: true }); });
  // Whoever hides the card (Try it yourself does), its buttons say so.
  new MutationObserver(() => { const on = !$("moreCard").hidden; for (const id of openers) $(id).setAttribute("aria-expanded", String(on)); })
    .observe($("moreCard"), { attributes: true, attributeFilter: ["hidden"] });
  // "Limits" under the headline and on the story's first and last cards: the drawer's section on what the model isn't.
  document.addEventListener("click", e => { if (e.target.closest("[data-lim]")) openDrawer("#lim"); });

  ready = true;
  if (chosen) choose(chosen);
  else if ($("welcome")?.hidden === false) $("welcome").querySelector(".choice.main").focus();
  else if (simple) simpleState().then(drawSimple);
  else fresh = false;
}

// The Play button's label, as it changes (the end of a recording, the timeline); every frame, cheaply. Until the
// first press, and at the end, the label shows beside the arrow: the next thing to press.
function drawPlay() {
  const on = app.playing && !body.contains("loading"), cue = body.contains("cue");   // the first view opens paused
  const key = `${on}|${sim.atEnd}|${cue}`;
  if (key === lastPlay) return;
  lastPlay = key;
  $("sPlayT").textContent = on ? "Pause" : sim.atEnd ? "Play again" : cue ? "Play the flood" : "Play";
  $("sPlay").classList.toggle("paused", !on);
  $("sPlay").classList.toggle("says", !on && (cue || !!sim.atEnd));
}

// Once a frame.
export function updateMode() {
  if (storyLater && ready && sim.recording && !arriving() && !body.contains("loading") && $("welcome")?.hidden !== false) {
    storyLater = false; app.storyFirst = false;
    $("sStory").click();
  }
  drawPlay();   // the full view's phone sheet shows the round Play too (styles.css)
  if (!simple) return;
  if (!body.contains("touring") && !body.contains("walking")) hidePin(!body.contains("inspecting"));   // the map's marker belongs to an open building card
  if (++frames % 10 === 0) drawSimple();
}
