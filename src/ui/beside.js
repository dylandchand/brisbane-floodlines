// Set beside another flood: while one flood plays, a purple line on the map shows the furthest another flood
// reached at its worst (world/reach.js, from spots.bin: land that recording ever stood over 5 cm on). It doesn't
// move with the clock: a line growing in step with the flood playing, lined up on the two peaks, was tried on
// 19 Dec 2026, and Dylan found the furthest reach easier to read. A line under the buttons gives that flood's most
// buildings wet and land wet (milestones.json). Only one comparison shows at a time (two outlines on the map
// read as a tangle): setting a flood beside turns Council's map off, and turning Council's map on clears it.
// The buttons sit under Council's switch (simple view) and Council's
// map row (full view); they offer the real 2022, 2011 and 1974 floods, less the one playing (a what-if can be set
// beside its own real flood). Picking the flood shown beside makes the two swap. A shared link carries it.
import { S } from "../sim/solver.js";
import { EVENTS } from "../sim/validate.js";
import { compareWith, comparingYear } from "./scorecard.js";
import { setReach } from "../world/reach.js";
import { spotEntry, hasSpots } from "./spots.js";
import { sharedLink } from "./share.js";
import { app } from "./panels.js";

const $ = id => document.getElementById(id);
const YEARS = EVENTS.map(e => String(e.year));
const MONTH = { 2022: "Feb", 2011: "Jan", 1974: "Jan" };
let playing = "", drawn = null, keyLine = "";

// The simple view's key line for the flood beside ("" when none), as drawBeside last wrote it.
export const besideKey = () => keyLine;

export function initBeside() {
  const s = sharedLink();
  if (s?.beside && YEARS.includes(s.beside)) app.beside = s.beside;
  for (const id of ["sBesideSeg", "fBesideSeg"]) $(id)?.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    app.beside = app.beside === b.dataset.k ? "" : b.dataset.k;
    if (app.beside) councilOff();
    drawBeside();
  });
  // Council's map turned on (the simple view's switch, the full panel's row): the flood beside goes.
  const clear = () => { if (app.beside) { app.beside = ""; drawBeside(); } };
  $("sCouncil")?.addEventListener("change", e => { if (e.target.checked) clear(); });
  $("cmpSeg")?.addEventListener("click", e => { if (+e.target.closest("button")?.dataset.y) clear(); });
}

// Turn Council's map off, through the simple view's switch so its own state follows.
function councilOff() {
  const c = $("sCouncil");
  if (c?.checked) { c.checked = false; c.dispatchEvent(new Event("change")); }
  if (comparingYear()) compareWith(0);
}

// What can be set beside the recording playing, and what is: called with the readouts.
export function drawBeside() {
  const key = S.scene === "cbd" && app.replay && !app.handoff ? app.replayKey : "";
  const ok = !!key && hasSpots();
  if (key && key !== playing) {
    // The flood shown beside was picked to play: show the one that was playing instead.
    const was = playing.split("-")[0];
    if (app.beside === key) app.beside = was && was !== key ? was : "";
    playing = key;
  }
  const sp = ok && app.beside ? spotEntry(app.beside) : null;
  const show = sp ? app.beside : "";
  const state = `${ok}|${key}|${show}`;
  if (state === drawn) return;
  drawn = state;

  setReach(show ? c => sp.first[c] !== 0xffff : null, show);        // ever over 5 cm
  const real = key.split("-")[0], wi = key.includes("-");
  const html = YEARS.filter(y => y !== key).map(y =>
    `<button data-k="${y}" aria-pressed="${y === show}">${wi && y === real ? `Real ${y}` : `${MONTH[y]} ${y}`}</button>`).join("");
  for (const id of ["sBesideSeg", "fBesideSeg"]) { const el = $(id); if (el) el.innerHTML = html; }
  for (const id of ["sBeside", "fBeside"]) { const el = $(id); if (el) el.hidden = !ok; }

  words(show, key);
}

// What the line shows, under the buttons, in the legend and in the simple view's key.
function words(show, key) {
  const real = key.split("-")[0], wi = key.includes("-");
  const name = show ? `${wi && show === real ? "real " : ""}${MONTH[show]} ${show}` : "";
  const m = show && app.milestones?.events?.[show];
  const most = a => (a?.length ? Math.max(...a) : null);
  const html = !show ? "" : `<span class="sw bside"></span><span>Purple line: the furthest the ${name} flood reached${
    m ? `. At its worst, <b>${most(m.wet)}</b> buildings with water at the door and <b>${Math.round(most(m.land) / 10)} ha</b> under water` : ""}.</span>`;
  for (const id of ["sBesideT", "fBesideT"]) { const el = $(id); if (el) { el.innerHTML = html; el.hidden = !show; } }
  $("keyBeside").hidden = !show;
  $("keyBesideT").textContent = show ? `How far ${MONTH[show]} ${show} reached` : "";
  keyLine = show ? `Purple line: the furthest ${MONTH[show]} ${show} reached` : "";
}
