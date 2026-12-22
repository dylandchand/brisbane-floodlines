// "See it dry": hold a button (or H) to see the same view on a normal day, and let go to see the flood again.
// While it shows, the river stands at an ordinary high tide (1 m at the City gauge, sim/client.js letDry), the land
// is empty, roofs aren't pink, the ground is dry with no mud or tide line (water/field.js) and no rain falls
// (world/weather.js drawnRain). Floating cars settle, closed roads open and the river's debris goes, as they would
// for any dry moment: they all read the water the mirror holds. The past flood lines on the walls stay: they're history.
// The flood's clock waits while it shows (main.js), so letting go returns to the very moment you left.
// A mouse or pen holds; a touch (phones) or the keyboard on the focused button toggles, and the button then reads
// "Back to the flood".
import { sim, NORMAL } from "../sim/client.js";
import { S } from "../sim/solver.js";
import * as world from "../world/index.js";
import { readouts } from "./panels.js";

const $ = id => document.getElementById(id);
const IDS = ["sDry", "fDry", "wDry"];
let latched = false, holding = null;   // holding: "pointer" or "key" while held down
let lastKey = "";

function set(on) {
  if (!on) { latched = false; holding = null; }
  if (!sim.setDry(on)) { draw(); return; }
  if (!world.building) { world.updateWater(); world.updateHouses(); }
  if (!on) readouts();
  draw();
}

export const seeingDry = () => sim.dry;
// Whether the button can be used now: on the CBD, not while loading or watching the water come at a door.
function usable() {
  const b = document.body.classList;
  return S.scene === "cbd" && !b.contains("loading") && !b.contains("watching");
}

function draw() {
  const on = sim.dry, key = `${on}|${latched}|${usable()}`;
  if (key === lastKey) return;
  lastKey = key;
  for (const id of IDS) {
    const b = $(id); if (!b) continue;
    b.hidden = S.scene !== "cbd";
    b.disabled = !usable();
    b.setAttribute("aria-pressed", String(on));
    b.querySelector("span").textContent = on && latched ? "Back to the flood" : "See it dry";
  }
  document.body.classList.toggle("dry", on); document.body.classList.toggle("stays", on && latched);   // stays: until pressed again, not while held
  const note = $("dryNote");
  note.hidden = !on;
  if (on) note.textContent = `A normal day: the river at an ordinary high tide, ${NORMAL.toFixed(1)} m at the City gauge, and every street dry. ${latched ? "Tap Back to the flood" : "Let go"} to see the flood again.`;
}

export function initDry() {
  for (const id of IDS) {
    const b = $(id); if (!b) continue;
    let fromPointer = false;
    b.addEventListener("pointerdown", e => {
      if (e.button !== 0 || !usable()) return;
      fromPointer = true;
      if (e.pointerType === "touch") return;          // a tap toggles (click below)
      e.preventDefault();                              // no focus ring or text selection while held
      try { b.setPointerCapture(e.pointerId); } catch { /* not an active pointer */ }
      holding = "pointer"; latched = false;
      set(true);
    });
    const up = () => { if (holding === "pointer") set(false); };
    b.addEventListener("pointerup", up);
    b.addEventListener("pointercancel", up);
    b.addEventListener("lostpointercapture", up);
    b.addEventListener("contextmenu", e => e.preventDefault());   // a long press on a phone
    b.addEventListener("click", e => {
      const p = fromPointer; fromPointer = false;
      if (p && e.pointerType !== "touch" && e.detail) return;     // the end of a mouse hold
      if (!usable() && !sim.dry) return;
      if (sim.dry) set(false); else { latched = true; set(true); }
    });
  }
  // H: held down, a normal day; let go, the flood. Not while typing in a field.
  addEventListener("keydown", e => {
    if (e.code !== "KeyH" || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (e.target.closest?.("input, select, textarea, [contenteditable]")) return;
    if (!usable()) return;
    e.preventDefault();
    if (sim.dry && latched) { set(false); return; }
    holding = "key"; latched = false;
    set(true);
  });
  addEventListener("keyup", e => { if (e.code === "KeyH" && holding === "key") set(false); });
  // A held button or key can't be let go of in a hidden page: show the flood again.
  addEventListener("blur", () => { if (holding) set(false); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && holding) set(false); });
  // A new world (the sample suburb, a DEM) starts with its own water.
  world.rebuilds.addEventListener("before", () => { latched = false; holding = null; sim.setDry(false); draw(); });
  draw();
}

// Once a frame: keep the buttons in step (a hand-over to the live model ends the normal day, sim/client.js goLive).
export function updateDry() {
  if (sim.dry && !usable()) set(false);
  draw();
}
