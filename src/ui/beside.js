// Set beside another flood: while one flood plays, a purple line on the map shows the furthest another flood
// reached at its worst (world/reach.js, from spots.bin: land that recording ever stood over 5 cm on). It doesn't
// move with the clock: a line growing in step with the flood playing, lined up on the two peaks, was tried on
// 19 Dec 2026, and Dylan found the furthest reach easier to read. A line under the buttons gives that flood's most
// buildings wet and land wet (milestones.json). Only one comparison shows at a time (two outlines on the map
// read as a tangle): setting a flood beside turns Council's map off, and turning Council's map on clears it.
// In the simple view one row of chips in the top card picks the outline on the map: none, Council's map, or
// another flood (`drawChips`); it says what the outline is under it. The buttons also sit under Council's switch (simple view) and Council's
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
let playing = "", drawn = null, chipsDrawn = null;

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
  // (after the other listeners, so the chips read the new state)
  $("sCouncil")?.addEventListener("change", e => { if (e.target.checked) clear(); queueMicrotask(drawBeside); });
  $("cmpSeg")?.addEventListener("click", e => { if (+e.target.closest("button")?.dataset.y) clear(); queueMicrotask(drawBeside); });
  // The chips: none, Council's map (through its switch, which clears the flood beside), or another flood.
  $("sCmpChips")?.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    const k = b.dataset.c;
    if (k === "council") {
      const c = $("sCouncil");
      if (c && !c.checked) { c.checked = true; c.dispatchEvent(new Event("change")); }
    } else { app.beside = k; councilOff(); }
    drawBeside();
  });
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
  drawChips(ok, key, show);
  const state = `${ok}|${key}|${show}`;
  if (state === drawn) return;
  drawn = state;

  setReach(show ? c => sp.first[c] !== 0xffff : null, show);        // ever over 5 cm
  const real = key.split("-")[0], wi = key.includes("-");
  const html = YEARS.filter(y => y !== key).map(y =>
    `<button data-k="${y}" aria-pressed="${y === show}">${wi && y === real ? `Real ${y}` : `${MONTH[y]} ${y}`}</button>`).join("");
  for (const id of ["sBesideSeg", "fBesideSeg"]) { const el = $(id); if (el) el.innerHTML = html; }
  // The simple view picks the outline with its chips (drawChips); the More card's own buttons stay hidden.
  const f = $("fBeside"); if (f) f.hidden = !ok;
  const s = $("sBeside"); if (s) s.hidden = true;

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
}

// The simple view's chips: which outline is on the map, and a line under them saying what it is.
function drawChips(ok, key, show) {
  const box = $("sCmp"); if (!box) return;
  const cy = comparingYear(), state = `${ok}|${key}|${show}|${cy}`;
  if (state === chipsDrawn) return;
  chipsDrawn = state;
  box.hidden = !ok;
  if (!ok) return;
  const real = key.split("-")[0], wi = key.includes("-"), cur = show || (cy ? "council" : "");
  const chip = (k, sw, label) => `<button data-c="${k}" aria-pressed="${k === cur}" title="${k === "council" ? "Where Brisbane City Council mapped this flood" : k ? `The furthest the ${MONTH[k]} ${k} flood reached` : "No outline"}">${sw ? `<span class="sw ${sw}" aria-hidden="true"></span>` : ""}${label}</button>`;
  $("sCmpChips").innerHTML = chip("", "", "None") + chip("council", "hatch", "Council") +
    YEARS.filter(y => y !== key).map(y => chip(y, "bside", wi && y === real ? `Real ${y}` : y)).join("");
  $("sCmpT").textContent = show ? `The furthest the ${wi && show === real ? "real " : ""}${MONTH[show]} ${show} flood reached`
    : cy ? `Where Brisbane City Council mapped the ${cy} flood` : "";
}
