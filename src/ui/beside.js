// Set beside another flood: while one flood plays, a purple line on the map shows how far another flood had
// reached at the same point in its own rise, lined up on the two gauge peaks: three hours before this flood's
// peak, the line is where the other flood stood three hours before its peak, so both rise together (world/
// reach.js, from spots.bin's first wet frame per cell). Before the other recording begins the line is the river;
// after it ends, the furthest it reached. A line under the buttons says how many buildings had water at the
// door then, and at its worst (milestones.json). Only one comparison shows at a time (two outlines on the map
// read as a tangle): setting a flood beside turns Council's map off, and turning Council's map on clears it. The buttons sit under Council's switch (simple view) and Council's
// map row (full view); they offer the real 2022, 2011 and 1974 floods, less the one playing (a what-if can be set
// beside its own real flood). Picking the flood shown beside makes the two swap. A shared link carries it.
import { S } from "../sim/solver.js";
import { EVENTS } from "../sim/validate.js";
import { gaugeReplay } from "../sim/terrain.js";
import { compareWith, comparingYear } from "./scorecard.js";
import { setReach } from "../world/reach.js";
import { spotEntry, hasSpots } from "./spots.js";
import { sharedLink } from "./share.js";
import { app, gaugeEvents } from "./panels.js";

const $ = id => document.getElementById(id);
const YEARS = EVENTS.map(e => String(e.year));
const MONTH = { 2022: "Feb", 2011: "Jan", 1974: "Jan" };
let playing = "", drawn = null, keyLine = "";

// The simple view's key line for the flood beside ("" when none), as drawBeside last wrote it.
export const besideKey = () => keyLine;

const hm = s => { const m = Math.round(Math.abs(s) / 600) * 10, h = Math.floor(m / 60); return h ? (m % 60 ? `${h} h ${m % 60} min` : `${h} h`) : `${m} min`; };
const relPeak = s => Math.abs(s) < 300 ? "at its peak" : `${hm(s)} ${s < 0 ? "before" : "after"} its peak`;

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
  const sp = ok && app.beside ? spotEntry(app.beside) : null, ev = sp && gaugeEvents()?.[app.beside];
  const show = sp && ev ? app.beside : "";
  // Line the two floods up on their peaks: the other flood's moment is as far from its peak as this one's is.
  const off = show ? S.time - app.replay.peak : 0, other = show ? gaugeReplay(ev) : null;
  const k = show ? Math.floor((other.clock0 + (other.peak + off) * 1000 - sp.clock0) / 1000 / sp.step) : 0;
  const state = `${ok}|${key}|${show}|${k}`;
  if (state === drawn) return;
  const moved = drawn && drawn.split("|").slice(0, 3).join("|") === state.split("|").slice(0, 3).join("|");
  drawn = state;

  setReach(show ? c => sp.first[c] <= k : null, show);
  if (moved) { words(show, key, k, off); return; }        // only the moment moved: the buttons stand
  const real = key.split("-")[0], wi = key.includes("-");
  const html = YEARS.filter(y => y !== key).map(y =>
    `<button data-k="${y}" aria-pressed="${y === show}">${wi && y === real ? `Real ${y}` : `${MONTH[y]} ${y}`}</button>`).join("");
  for (const id of ["sBesideSeg", "fBesideSeg"]) { const el = $(id); if (el) el.innerHTML = html; }
  for (const id of ["sBeside", "fBeside"]) { const el = $(id); if (el) el.hidden = !ok; }

  words(show, key, k, off);
}

// What the line shows, under the buttons, in the legend and in the simple view's key.
function words(show, key, k, off) {
  const real = key.split("-")[0], wi = key.includes("-");
  const name = show ? `${wi && show === real ? "real " : ""}${MONTH[show]} ${show}` : "";
  const m = show && app.milestones?.events?.[show];
  const most = a => (a?.length ? Math.max(...a) : null);
  const then = m?.wet?.length ? (k < 0 ? 0 : m.wet[Math.min(m.wet.length - 1, k)]) : null;
  const html = !show ? "" : `<span class="sw bside"></span><span>Purple line: how far the ${name} flood had reached ${relPeak(off)}, lined up on the two peaks.${
    m ? ` Then, <b>${then}</b> buildings had water at the door; at its worst, <b>${most(m.wet)}</b> and <b>${Math.round(most(m.land) / 10)} ha</b> under water.` : ""}</span>`;
  for (const id of ["sBesideT", "fBesideT"]) { const el = $(id); if (el) { el.innerHTML = html; el.hidden = !show; } }
  $("keyBeside").hidden = !show;
  $("keyBesideT").textContent = show ? `How far ${MONTH[show]} ${show} had reached, ${relPeak(off)}` : "";
  keyLine = show ? `Purple line: ${MONTH[show]} ${show}, ${relPeak(off)}` : "";
}
