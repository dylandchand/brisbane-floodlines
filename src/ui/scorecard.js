// The CBD scorecard: how the model's flood so far compares with Brisbane City Council's mapped extent for
// one event, scored the way tests/cbd-test.mjs scores it (src/sim/validate.js), next to a bathtub fill at
// the event's peak, sloped along the river as the model holds it. The same picker draws Council's outline on
// the map (world/extent.js).
// The model's extent is the deepest water each cell has seen since the last reset, as Council's maps are.
// While a recording plays, that comes from the recorded frames up to the playback time, so it stays right
// after jumping around the timeline.
import { S } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { EVENTS, bathtub, peakTracker, score } from "../sim/validate.js";
import { showExtent } from "../world/extent.js";

const $ = id => document.getElementById(id);
const ha = v => (v < 10 ? v.toFixed(1) : Math.round(v)) + " ha";

// What explains each event's misses, from the runs in tests/cbd-test.mjs and tests/record-test.mjs (CLAUDE.md, "Scores").
const WHY = {
  2022: "The river backs up the stormwater pipes and spills from street drains into low ground it can't reach over the surface, filling most of South Brisbane's pocket. With the Margaret Street valves shut, three small CBD pockets stay dry, even over the full gauge record; Council mapped them wet.",
  2011: "With no backflow valves yet, the river comes up the drains into the low CBD around Albert, Charlotte and Margaret Streets, but slowly: in the live model's quick rise the pocket is still filling when the run stops. In the recording, with 22 hours near the peak, it ends about 80% wet.",
  1974: "The 1974 river stayed high for about a day, so the live model's quick rise leaves low ground still filling; the recording gives it that day. Some of Council's 1974 extent sits above the river's peak, spread across the tile; the map was drawn from records of the time, on ground that has changed since.",
};

let year = 0, tracker = null, lastTime = 0, reach = new Map(), tubs = new Map(), forFloods = null;

export function initScorecard() {
  $("cmpSeg").addEventListener("click", e => { const b = e.target.closest("button"); if (b) compareWith(+b.dataset.y); });
}

// Pick the event to compare with (0 = off). Presets call this; so does the picker.
export function compareWith(y) {
  year = y;
  for (const b of $("cmpSeg").querySelectorAll("button")) b.setAttribute("aria-pressed", String(+b.dataset.y === y));
  showExtent(y);
  drawScorecard();
}

// The event being compared with (0 = off).
export const comparingYear = () => year;

// Every model frame: keep the deepest water per cell since the last reset.
// Deepest water cell c has held so far in this run or recording (m), or null before the first frame.
export const peakAt = c => (tracker && tracker.peak.length === S.h.length ? tracker.peak[c] : null);

export function trackFrame() {
  if (S.scene !== "cbd") return;
  if (!tracker || tracker.peak.length !== S.h.length || S.time < lastTime) tracker = peakTracker();
  const rp = sim.recordedPeak();
  if (rp) tracker.peak.set(rp);
  tracker.update();
  lastTime = S.time;
}

function cached(ev) {
  if (forFloods !== S.floods) { reach = new Map(); tubs = new Map(); forFloods = S.floods; }
  if (!reach.has(ev.year)) {
    const r = bathtub(ev.peak);
    reach.set(ev.year, r);
    tubs.set(ev.year, score(r, ev, r));
  }
  return { r: reach.get(ev.year), tub: tubs.get(ev.year) };
}

// The live score against the event being compared with, or null (off, or not the CBD).
export function liveScore() {
  const ev = S.scene === "cbd" && S.floods ? EVENTS.find(e => e.year === year) : null;
  if (!ev || !tracker || tracker.peak.length !== S.h.length) return null;
  return score(tracker.wet(), ev, cached(ev).r);
}

export function drawScorecard() {
  const box = $("score"), cbd = S.scene === "cbd" && !!S.floods;
  box.hidden = !cbd;
  $("keyExtent").hidden = !cbd || !year;
  if (!cbd) return;
  const ev = EVENTS.find(e => e.year === year);
  $("scoreBody").hidden = !ev;
  if (!ev) { $("scoreO").textContent = "off"; return; }
  $("keyExtentT").textContent = `Council's ${ev.year} flood extent`;
  $("scoreO").textContent = `peak ${ev.peak.toFixed(2)} m AHD`;
  const { r, tub } = cached(ev);
  const wet = tracker && tracker.peak.length === S.h.length ? tracker.wet() : new Uint8Array(S.h.length);
  const s = score(wet, ev, r);
  $("sCsi").textContent = s.csi.toFixed(2);
  $("sTub").textContent = tub.csi.toFixed(2);
  const parts = [["hit", s.hits], ["above", s.missAbove], ["cut", s.missCutOff], ["reach", s.missReachable]];
  for (const [k, v] of parts) {
    $("sBar").querySelector("." + k).style.flexGrow = String(v);
    $("s_" + k).textContent = ha(v);
  }
  $("sBar").setAttribute("aria-label", `Of ${ha(s.mapped)} Council mapped: ${ha(s.hits)} wet in the model, ${ha(s.missAbove)} above the river's peak beside it, ${ha(s.missCutOff)} cut off from the river, ${ha(s.missReachable)} not reached yet`);
  $("sMapped").textContent = ha(s.mapped);
  $("sFalse").textContent = ha(s.falseAlarms);
  const off = Math.abs(S.target - ev.peak) > 0.05 ? ` Your river is set to ${S.target.toFixed(2)} m, not this event's ${ev.peak.toFixed(2)} m.` : "";
  const whatIf = sim.recording?.header.key ? ` This is a what-if (${sim.recording.header.scenario}): Council's map is of the real flood, so the score says how far the what-if strays from it, not how well the model matches.` : "";
  $("scoreNote").textContent = WHY[ev.year] + off + whatIf;
}
