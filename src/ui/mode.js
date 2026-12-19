// Who is looking. The simple view is for visitors who came to see where Brisbane floods: three flood years,
// Play, the timeline, Council's outline on or off, a couple of plain sentences about the moment on screen,
// and help getting around. The full view is the whole model panel. A first visit asks which; the answer is
// remembered, and Settings switches between them at any time. Switching only toggles body.simple (styles.css
// hides what each view leaves out) and, entering the simple view, puts the page in a state it can show.
import { S, summary } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { CBD_PRESETS } from "../sim/terrain.js";
import { EVENTS } from "../sim/validate.js";
import { app, playEvent, togglePlay, setPlaying, readouts, leadIn } from "./panels.js";
import { placeLoader } from "./loader.js";
import { arriving } from "./arrival.js";
import { compareWith, comparingYear } from "./scorecard.js";
import { setFold } from "./hud.js";
import { sharedLink } from "./share.js";
import { depthWords } from "./inspect.js";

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

// Before the panel loads, so it never shows the other view first. A first visit asks straight away, while the
// city loads behind the question, and holds the clock until the visitor has chosen, so the flood starts when
// they can see it.
export function applyStoredMode() {
  const m = stored();
  simple = m !== "full";
  app.lead = simple ? LEAD : 0;
  document.body.classList.toggle("simple", simple);
  if (sharedLink()) council = sharedLink().council;
  if (m) return;
  if (sharedLink()) return;   // someone sent a link to a moment: show it in the simple view, without asking first
  app.hold = true;
  $("welcome").hidden = false;
  $("welcome").addEventListener("click", e => { const b = e.target.closest(".choice"); if (b) choose(b.dataset.view); });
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
  for (const b of $("modeSeg").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.view === (simple ? "simple" : "full")));
  if (simple) await simpleState(); else showNavHelp(false);
  drawSimple(); readouts();
}

// The simple view has no tools, no live model and no other scenes: put the levee and probe tools down and,
// unless a recorded flood is already playing, play one (the event picked last, else 2022).
async function simpleState() {
  document.querySelector('#tools [data-t="look"]').click();
  const year = currentYear();
  if (year && sim.recording && !app.handoff) council = comparingYear() !== 0;
  else await pick(year || 2022);
  $("sCouncil").checked = council;
}

async function pick(year) {
  await playEvent(year);
  if (!council) compareWith(0);
  drawSimple();
}

// ---------- the first-visit choice ----------
// "Follow the 2022 flood" is the simple view with the story started: the story's cards say how to get around
// and what the pink roofs are, so neither card pops up on top of it.
// Chosen before the city has loaded: remember it, and initMode finishes the job.
async function choose(m) {
  $("welcome").hidden = true;
  placeLoader();                                 // still loading: the bar moves out onto the map
  if (m === "story") { m = "simple"; storyLater = true; }
  if (!ready) { chosen = m; simple = m === "simple"; app.lead = simple ? LEAD : 0; document.body.classList.toggle("simple", simple); return; }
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
let lastPlay = "", frames = 0;
const n = v => v.toLocaleString("en-AU");
function drawSimple() {
  if (!simple) return;
  const year = currentYear();
  for (const b of $("sYears").querySelectorAll("button")) b.setAttribute("aria-pressed", String(+b.dataset.y === year));
  $("sCouncilT").textContent = `Hatched: Council's map of the ${year || "real"} flood.`;
  $("sPeak").disabled = !sim.recording;
  if (S.scene !== "cbd") { $("sNow").textContent = ""; return; }
  const r = summary(), rp = app.replay;
  let trend = "";
  if (rp) { const to = rp.peak - S.time; trend = Math.abs(to) < 1800 ? ", at its peak" : to > 0 ? ", rising" : ", falling"; }
  const c = app.probe.j * S.NX + app.probe.i, d = S.h[c];
  // One short line per thing on the map, each led by the colour it has there. Keep the buildings line second:
  // a folded sheet on a phone keeps only that one (styles.css).
  const line = (sw, html, cls = "") => `<p${cls && ` class="${cls}"`}><span class="sw ${sw}"></span><span>${html}</span></p>`;
  $("sNow").innerHTML =
    line("river", `River <b>${S.stage.toFixed(2)} m</b> above sea level${trend}`) +
    line("roof", `<b class="wet">${n(r.housesWet)}</b> buildings with water at the door <span class="of">(pink roofs)</span>`) +
    line("water", `<b>${r.wetHa.toFixed(r.wetHa < 10 ? 1 : 0)} ha</b> of streets and parks under water`) +
    line("pin", S.kind[c] === 1 ? "The pin is on the river. Tap anywhere to move it." : d < 0.02 ? "Dry at the pin. Tap anywhere to move it." : `At the pin: <b>${d.toFixed(2)} m</b>, ${depthWords(d)}`, "small");
}

export function initMode() {
  for (const b of $("modeSeg").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.view === (simple ? "simple" : "full")));
  $("modeSeg").addEventListener("click", e => { const b = e.target.closest("button"); if (b) setMode(b.dataset.view); });
  addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    if (!$("welcome").hidden) choose("simple");
    else if (!$("navHelp").hidden) showNavHelp(false);
  });

  $("sYears").addEventListener("click", e => { const b = e.target.closest("button"); if (b) pick(+b.dataset.y); });
  $("sPlay").addEventListener("click", () => { togglePlay(); drawPlay(); });
  $("sPeak").addEventListener("click", async () => {
    const r = sim.recording; if (!r) return;
    await sim.seek(r.header.peak); setPlaying(false); readouts(); drawSimple();
  });
  $("sCouncil").addEventListener("change", e => { council = e.target.checked; compareWith(council ? currentYear() : 0); });
  $("sWalk").addEventListener("click", () => {
    showNavHelp(false);
    if (phone.matches) setFold(true);            // the sheet would cover the street you want to tap
    if ($("walkBtn").getAttribute("aria-pressed") !== "true") $("walkBtn").click();
  });
  $("sHelp").addEventListener("click", () => { if (phone.matches) setFold(true); showNavHelp(true); });
  $("navOk").addEventListener("click", () => showNavHelp(false));
  $("navClose").addEventListener("click", () => showNavHelp(false));
  $("sFull").addEventListener("click", () => setMode("full"));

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
    storyLater = false;
    $("sStory").click();
  }
  if (helpLater && !arriving()) { helpLater = false; if (simple) showNavHelp(true); }
  drawPlay();   // the full view's phone sheet shows the round Play too (styles.css)
  if (!simple) return;
  if (++frames % 10 === 0) drawSimple();
}
