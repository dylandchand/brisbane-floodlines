// What if: a historic flood with one thing changed (SCENARIOS in sim/terrain.js), recorded offline like the real
// floods and played in their place. The switch sits under the year buttons (simple view) and by the river
// controls (full view); turning it on or off mid-flood keeps the moment, so the two can be compared. While a
// what-if plays, a line under the timeline compares it with the real flood at the same hour (buildings with
// water at the door, land under water), from milestones.json, and the timeline draws the real flood's line too.
import { S } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { SCENARIOS } from "../sim/terrain.js";
import { app, setWhatIf } from "./panels.js";

const $ = id => document.getElementById(id);
const SEA = "sea80";                                   // the one kind of what-if so far: 0.8 m more sea
const boxes = () => [$("sSea"), $("fSea")].filter(Boolean);

export function initWhatIf() {
  for (const b of boxes()) b.addEventListener("change", () => { setWhatIf(b.checked ? SEA : ""); drawWhatIf(); });
}

// The switches: on while a what-if is chosen (it carries over to the next year picked); greyed for a flood that
// has none (1974) or no recording.
export function drawWhatIf() {
  const cbd = S.scene === "cbd", year = app.replayYear, has = !!SCENARIOS.find(s => s.year === year);
  for (const b of boxes()) {
    b.checked = app.whatif === SEA;
    b.disabled = !cbd || !year || !has;
  }
  for (const id of ["sSeaT", "fSeaT"]) {
    const t = $(id); if (!t) continue;
    t.textContent = !year ? "For the recorded 2022 and 2011 floods."
      : !has ? `Recorded for 2022 and 2011, not ${year}.`
      : `The ${year} flood on the sea Queensland plans for by 2100, an upper bound.`;
  }
  const row = $("fSeaRow"); if (row) row.hidden = !cbd;
  drawCompare();
}

// The line comparing a what-if with the real flood at the same hour.
let shown = "";
export function drawCompare() {
  const el = $("wiCmp"); if (!el) return;
  const r = sim.recording, key = r?.header.key, ms = app.milestones?.events;
  const a = key && ms?.[key], b = key && ms?.[String(r.header.event)];
  if (!a || !b || a.frames !== r.header.frames || app.handoff) { if (!el.hidden) { el.hidden = true; shown = ""; } return; }
  const k = Math.min(a.wet.length - 1, b.wet.length - 1, Math.round(sim.playTime / r.header.step));
  const dw = a.wet[k] - b.wet[k], dl = (a.land[k] - b.land[k]) / 10;
  const sign = v => (v > 0 ? "+" : v < 0 ? "−" : "±") + Math.abs(v);
  const html = `<b>What if:</b> ${a.wet[k]} buildings with water at the door, <b>${sign(dw)}</b> on the real ${r.header.event} flood at this hour (${b.wet[k]}); ${(a.land[k] / 10).toFixed(0)} ha under water, <b>${sign(Math.round(dl))} ha</b>.`;
  if (html !== shown) { el.innerHTML = html; shown = html; }
  el.hidden = false;
}
