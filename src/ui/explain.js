// Explaining the map where it is looked at, in a few words, rather than in the panel or the legend:
//  - a tag that follows the mouse and says what is under it ("Water at the door · 0.42 m", "Knee deep · 0.31 m",
//    "Brisbane River"), so a pink roof or a patch of blue answers for itself; a click still opens the full card. Over the grey land past
//    the tile it says that no flood is worked out there: dry land at a flood's peak would otherwise read as land that stayed dry;
//  - once per browser, a note pinned to the first pink roof in view: what the colour means.
// Mouse only for the tag (touch has the tap and its card). Off while walking, placing a walker or with the
// levee tool.
import * as THREE from "three/webgpu";
import { S, KIND, houseWet, riverLevel } from "../sim/solver.js";
import { camera, renderer } from "../render/engine.js";
import { W, cellX, cellZ, groundCell } from "../world/layout.js";
import { city, towerIn, topAt } from "../world/city.js";
import * as world from "../world/index.js";
import { app } from "./panels.js";
import { depthWords, meaning, speedAt } from "./depth.js";
import { streetNear } from "./places.js";
import { unsureAt } from "../world/doubt.js";
import { inReach, reachKey } from "../world/reach.js";
import { esc } from "./esc.js";
import { underCard } from "./clear.js";
import { landShown } from "../world/backdrop.js";

const NOTE_KEY = "flood-a-street:roofNote", NOTE_SECS = 10;
const v = new THREE.Vector3();
const cap = s => s[0].toUpperCase() + s.slice(1);
const m2 = d => d.toFixed(2) + " m";
let tip, note, ev = null, dirty = false, since = 0, hush = null;
let noteFor = null, noteLeft = 0, noteCheck = 0;
// Phones skip the note: the sheet's line of pink-roofed buildings says the same, and the map has no room for it.
const phone = matchMedia("(max-width: 720px)");
const seen = () => { try { return localStorage.getItem(NOTE_KEY) === "1"; } catch { return false; } };
const markSeen = () => { try { localStorage.setItem(NOTE_KEY, "1"); } catch {} };
// The flood story says what the pink roofs are on its own card, so the note needn't pop up afterwards.
export const roofNoteSaid = markSeen;

export function initExplain() {
  tip = document.createElement("div");
  tip.className = "maptip"; tip.hidden = true; tip.setAttribute("aria-hidden", "true");
  // Only something to read: the mouse goes through it to the map (it was a button, and a drag or the wheel begun on it did nothing). Pressing
  // the map where it stands puts it away.
  note = document.createElement("div"); note.setAttribute("role", "note");
  note.className = "roofnote"; note.hidden = true;
  note.innerHTML = `<b><span class="sw roof"></span>Pink roof</b><span>Water has reached this building's door</span>`;
  addEventListener("pointerdown", e => {
    if (note.hidden || !noteFor) return;
    const r = note.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) endNote();
  }, true);
  document.body.append(tip, note);

  const cv = renderer.domElement;
  cv.addEventListener("pointermove", e => {
    if (e.pointerType !== "mouse" || e.buttons) { ev = null; tip.hidden = true; return; }
    // Once clicked, the card says it: quiet until the mouse has moved on, or the tag came back over the card it had opened.
    if (hush && Math.hypot(e.clientX - hush.clientX, e.clientY - hush.clientY) < 24) return;
    hush = null; ev = { clientX: e.clientX, clientY: e.clientY }; dirty = true;
  });
  cv.addEventListener("pointerleave", () => { ev = null; tip.hidden = true; });
  cv.addEventListener("pointerdown", e => { tip.hidden = true; ev = null; hush = { clientX: e.clientX, clientY: e.clientY }; });
  cv.addEventListener("wheel", () => { dirty = true; }, { passive: true });
}

// What the tag says about the spot under the pointer, or null.
function describe(hit) {
  const c = hit.j * S.NX + hit.i, hs = hit.house;
  if (hs) {
    const D = city.data, b = (D && towerIn(hs.b, hit.x + D.meta.width / 2, hit.z + D.meta.height / 2)) || D?.buildings?.[hs.b], st = b?.name ? null : streetNear(hit.x, hit.z, 45);
    const name = b?.name || (st ? `Building on ${st}` : "Building");
    let d = 0;
    for (const k of hs.ring) d = Math.max(d, S.h[k]);
    let v = 0;
    for (const k of hs.ring) if (S.h[k] > 0.02) v = Math.max(v, speedAt(k));
    return houseWet(hs)
      ? { title: name, line: `<span class="sw roof"></span>Water at the door · ${m2(d)}`, mean: meaning(d, v) }
      : { title: name, line: "Dry at the door" };
  }
  if (S.kind[c] === KIND.CHANNEL) return S.scene === "cbd" ? { title: "Brisbane River", line: `${m2(riverLevel(S.stage, c))} above sea level here` } : { title: "River", line: "" };
  const d = S.h[c], st = S.scene === "cbd" ? streetNear(hit.x, hit.z) : null;
  const t = d < 0.05
    ? { title: st || "Dry ground", line: st ? "Dry" : "" }
    : { title: st || "Floodwater", line: `<span class="sw water"></span>${cap(depthWords(d))} · ${m2(d)}`, mean: meaning(d, speedAt(c)) };
  // On the unsure edge (shown): say so, since the dots answer "might it have flooded here?"
  if (document.getElementById("unsure")?.checked && unsureAt(app.replayKey, c))
    t.extra = `<span class="sw unsure"></span>Floods in some runs, not others`;
  // Inside the other flood's reach (shown): say so, the question the purple line asks.
  else if (reachKey() && inReach(c)) t.extra = `<span class="sw bside"></span>${reachKey()} flooded here`;
  return t;
}

// Under the pointer, the land past the tile's edge (world/backdrop.js), or null: nothing there, or the sky.
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), flat = new THREE.Plane(new THREE.Vector3(0, 1, 0), -5);
function beyond(e) {
  if (!landShown()) return null;
  const r = renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(ndc.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), camera);
  const p = ray.ray.intersectPlane(flat, v);
  return p && p.distanceTo(camera.position) < 9000 ? { title: "Outside the model", line: "Drawn for the view: no flood is worked out here", out: true } : null;
}

function drawTip() {
  const b = document.body.classList;
  if (!ev || b.contains("walking") || b.contains("placing") || app.tool === "levee") { tip.hidden = true; return; }
  const hit = world.aimAt(ev), t = hit ? describe(hit) : beyond(ev);
  if (!t) { tip.hidden = true; return; }
  tip.innerHTML = `<b>${esc(t.title)}</b>${t.line ? `<span>${t.line}</span>` : ""}${t.mean ? `<span class="mean">${t.mean}</span>` : ""}${t.extra ? `<span>${t.extra}</span>` : ""}${t.out ? "" : "<small>Click to see more</small>"}`;
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let x = ev.clientX + 16, y = ev.clientY + 18;
  if (x + w > innerWidth - 8) x = ev.clientX - w - 12;
  if (y + h > innerHeight - 8) y = ev.clientY - h - 12;
  if (underCard(x, y, x + w, y + h, 0)) x = ev.clientX - w - 12;      // (beside a card: on the pointer's other side, or not at all)
  if (x < 8 || underCard(x, y, x + w, y + h, 0)) { tip.hidden = true; return; }
  tip.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
}

// The roof note: the wet building nearest the middle of the screen, while nothing else holds the view.
function roofAnchor(hs) {
  let x = 0, z = 0, top = -Infinity;
  const b = city.data?.buildings?.[hs.b];
  for (const c of hs.cells) {
    x += cellX(c % S.NX); z += cellZ((c / S.NX) | 0);
    top = Math.max(top, b ? b.base * W.vex + topAt(hs.b, (c % S.NX + 0.5) * S.DX, (((c / S.NX) | 0) + 0.5) * S.DX) : groundCell(c) * W.vex + 5);
  }
  return v.set(x / hs.cells.length, top, z / hs.cells.length);
}
function pickRoof() {
  let best = null, bd = 0.6;                         // within 0.6 of the middle in screen units
  for (const hs of S.houses) {
    if (!houseWet(hs)) continue;
    roofAnchor(hs).project(camera);
    if (v.z > 1 || Math.abs(v.x) > 0.8 || v.y > 0.75 || v.y < -0.8) continue;
    const d = Math.hypot(v.x, v.y);
    if (d < bd) { bd = d; best = hs; }
  }
  return best;
}
function endNote() { if (noteFor) markSeen(); noteFor = null; note.hidden = true; }
function drawNote(dt) {
  const b = document.body.classList;
  // One thing at a time: not before the flood has first been played, nor while any card is open.
  const quiet = S.scene === "cbd" && b.contains("simple") && !["walking", "placing", "touring", "loading", "arriving", "cue", "inspecting", "trying", "dry"].some(k => b.contains(k))
    && ["welcome", "navHelp", "moreCard", "settings", "places"].every(id => document.getElementById(id)?.hidden !== false);
  if (!noteFor) {
    if (!quiet || phone.matches || seen() || (noteCheck += dt) < 0.5) return;
    noteCheck = 0;
    noteFor = pickRoof();
    if (!noteFor) return;
    noteLeft = NOTE_SECS;
  }
  if (!quiet) { note.hidden = true; return; }       // hold it while something else has the view
  noteLeft -= dt;
  if (noteLeft <= 0 || !S.houses.includes(noteFor)) { endNote(); return; }
  roofAnchor(noteFor).project(camera);
  if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) { note.hidden = true; return; }
  note.hidden = false;
  const w = note.offsetWidth, x = Math.round((v.x + 1) / 2 * innerWidth - w / 2), y = Math.round((1 - v.y) / 2 * innerHeight - note.offsetHeight - 22);
  if (x < 8 || x + w > innerWidth - 8 || y < 8 || underCard(x, y, x + w, y + note.offsetHeight + 22)) { note.hidden = true; return; }
  note.style.transform = `translate(${x}px,${y}px)`;
  note.classList.toggle("fading", noteLeft < 1);
}

// Called once per frame (main.js).
export function updateExplain(dt) {
  if (!tip) return;
  since += dt;
  if (dirty || (ev && since > 0.25)) { dirty = false; since = 0; drawTip(); }   // water moves under a still mouse too
  drawNote(dt);
}
