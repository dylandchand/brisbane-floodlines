// Set beside another flood: while one flood plays, a purple line on the map shows how far another flood reached
// at its worst (world/reach.js, from spots.bin), and a line under the buttons says how many buildings and
// hectares it wet at most (milestones.json). The buttons sit under Council's switch (simple view) and Council's
// map row (full view); they offer the real 2022, 2011 and 1974 floods, less the one playing (a what-if can be set
// beside its own real flood). Picking the flood shown beside makes the two swap. A shared link carries it.
import { S } from "../sim/solver.js";
import { DEPTH } from "../sim/replay.js";
import { EVENTS } from "../sim/validate.js";
import { setReach } from "../world/reach.js";
import { spotPeaks, hasSpots } from "./spots.js";
import { sharedLink } from "./share.js";
import { app } from "./panels.js";

const $ = id => document.getElementById(id);
const YEARS = EVENTS.map(e => String(e.year));
const MONTH = { 2022: "Feb", 2011: "Jan", 1974: "Jan" };
let playing = "", drawn = null;

export function initBeside() {
  const s = sharedLink();
  if (s?.beside && YEARS.includes(s.beside)) app.beside = s.beside;
  for (const id of ["sBesideSeg", "fBesideSeg"]) $(id)?.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    app.beside = app.beside === b.dataset.k ? "" : b.dataset.k;
    drawBeside();
  });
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
  const show = ok && app.beside && spotPeaks(app.beside) ? app.beside : "";
  const state = `${ok}|${key}|${show}`;
  if (state === drawn) return;
  drawn = state;

  setReach(show ? spotPeaks(show) : null, code => DEPTH[code], show);
  const real = key.split("-")[0], wi = key.includes("-");
  const html = YEARS.filter(y => y !== key).map(y =>
    `<button data-k="${y}" aria-pressed="${y === show}">${wi && y === real ? `Real ${y}` : `${MONTH[y]} ${y}`}</button>`).join("");
  for (const id of ["sBesideSeg", "fBesideSeg"]) { const el = $(id); if (el) el.innerHTML = html; }
  for (const id of ["sBeside", "fBeside"]) { const el = $(id); if (el) el.hidden = !ok; }

  const m = show && app.milestones?.events?.[show];
  const most = a => (a?.length ? Math.max(...a) : null);
  const words = !show ? "" : `<span class="sw bside"></span><span>Purple line: the furthest the ${wi && show === real ? "real " : ""}${MONTH[show]} ${show} flood reached${
    m ? `. At its worst, <b>${most(m.wet)}</b> buildings with water at the door and <b>${Math.round(most(m.land) / 10)} ha</b> under water` : ""}.</span>`;
  for (const id of ["sBesideT", "fBesideT"]) { const el = $(id); if (el) { el.innerHTML = words; el.hidden = !show; } }
  $("keyBeside").hidden = !show;
  $("keyBesideT").textContent = show ? `How far ${MONTH[show]} ${show} reached` : "";
}
