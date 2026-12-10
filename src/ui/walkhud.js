// Walk-mode furniture: the Walk button (pick a spot on the map to stand), drag-to-look, the depth gauge with
// the flood hazard class at your feet, a north-up mini-map you can click to jump, and a touch stick.
import { renderer } from "../render/engine.js";
import { S, KIND, houseWet } from "../sim/solver.js";
import { W, cellX, cellZ, gridI, gridJ } from "../world/layout.js";
import * as world from "../world/index.js";
import { walker, stick, enterWalk, exitWalk, teleport, look, updateWalk } from "../camera/walk.js";
import { setFold } from "./hud.js";
import { uWalk } from "../water/surface.js";

const $ = id => document.getElementById(id);
let placing = false, wasFolded = false, wasVex = 1;

// ---------- how deep, how dangerous ----------
const DEPTH_WORDS = [[0.02, "Dry"], [0.15, "Ankle-deep"], [0.5, "Knee-deep"], [0.8, "Thigh-deep"], [1.1, "Waist-deep"], [1.4, "Chest-deep"], [Infinity, "Out of your depth"]];
const word = d => DEPTH_WORDS.find(([lim]) => d < lim)[1];

// Australian Rainfall and Runoff flood hazard classes (Smith et al. 2014): depth D (m), velocity V (m/s), D×V.
const HAZARD = [
  [0.3, 2, 0.3, "H1", "Generally safe for people and vehicles", "#5f7f5a"],
  [0.5, 2, 0.6, "H2", "Unsafe for small vehicles", "#a7832b"],
  [1.2, 2, 0.6, "H3", "Unsafe for vehicles, children and the elderly", "#c4612a"],
  [2, 2, 1, "H4", "Unsafe for vehicles and people", "#b3352b"],
  [4, 4, 4, "H5", "Unsafe for people; buildings need special design", "#80202a"],
  [Infinity, Infinity, Infinity, "H6", "Unsafe for all; buildings vulnerable to failure", "#4a1024"],
];
function hazard(d, v) {
  if (d < 0.02) return null;
  return HAZARD.find(([D, V, DV]) => d <= D && v <= V && d * v <= DV);
}

const DOT = '<span class="sep">·</span>';   // Overpass sets a bare middle dot tight against the next word
let lastText = "";
function updateGauge() {
  const d = walker.depth, v = Math.hypot(walker.u, walker.v), hz = hazard(d, v);
  const y = 100 - Math.min(2, d) * 50;              // the figure is drawn at 50 units a metre, feet at 100
  const text = `${d.toFixed(2)}|${v.toFixed(1)}|${walker.swimming}`;
  if (text === lastText) return;
  lastText = text;
  $("gWater").setAttribute("y", y); $("gWater").setAttribute("height", 100 - y);
  $("gLine").setAttribute("y1", y); $("gLine").setAttribute("y2", y);
  $("gDepth").innerHTML = d < 0.02 ? "Dry" : `${d.toFixed(2)} m${DOT}${word(d).toLowerCase()}`;
  $("gFlow").textContent = d < 0.02 ? "No water here" : walker.swimming ? `Swimming: the current carries you at ${v.toFixed(1)} m/s` : v < 0.05 ? "Still water" : `Flowing at ${v.toFixed(1)} m/s`;
  const h = $("gHaz");
  h.hidden = !hz;
  if (hz) { h.innerHTML = `${hz[3]}${DOT}${hz[4]}`; h.style.setProperty("--hz", hz[5]); }
}

// ---------- mini-map ----------
const BANDS = [[0.3, [207, 234, 243]], [1, [140, 198, 227]], [2, [74, 151, 207]], [3, [33, 97, 168]], [Infinity, [14, 55, 112]]];
const MAG = [214, 18, 126];
let off = null, offCtx = null, img = null, miniClock = 0;

function paintMini() {
  const { NX, NY } = S;
  if (!off || off.width !== NX || off.height !== NY) {
    off = new OffscreenCanvas(NX, NY); offCtx = off.getContext("2d"); img = offCtx.createImageData(NX, NY);
  }
  let lo = Infinity, hi = -Infinity;
  for (const z of S.z) { if (z < lo) lo = z; if (z > hi) hi = z; }
  const px = img.data, houseCol = new Map();
  for (const hs of S.houses) { const col = houseWet(hs) ? MAG : [216, 209, 194]; for (const c of hs.cells) houseCol.set(c, col); }
  for (let c = 0; c < NX * NY; c++) {
    let col;
    const h = S.h[c], k = S.kind[c];
    if ((k === KIND.ROOF || k === KIND.BUILDING) && houseCol.has(c)) col = houseCol.get(c);
    else if (k === KIND.BUILDING) col = [196, 190, 178];
    else if (h > 0.02) col = BANDS.find(([lim]) => h < lim)[1];
    else if (k === KIND.ROAD) col = [154, 160, 163];
    else if (k === KIND.LEVEE) col = [168, 85, 27];
    else if (k === KIND.CHANNEL) col = [185, 163, 126];
    else if (k === KIND.PARK) col = [128, 168, 96];
    else if (S.scene === "cbd") col = [226, 222, 212];
    else { const t = (S.z[c] - lo) / (hi - lo || 1); col = [150 + 40 * t, 178 + 25 * t, 120 + 30 * t]; }
    px[c * 4] = col[0]; px[c * 4 + 1] = col[1]; px[c * 4 + 2] = col[2]; px[c * 4 + 3] = 255;
  }
  offCtx.putImageData(img, 0, 0);
}

// The part of the grid the mini-map shows: all of it, or on the CBD a 600 m window that follows the walker.
function miniWindow() {
  if (S.scene !== "cbd") return { i0: 0, j0: 0, ni: S.NX, nj: S.NY };
  const n = Math.min(120, S.NX, S.NY), cl = (v, hi) => Math.max(0, Math.min(hi - n, v));
  return { i0: cl(gridI(walker.x) + 0.5 - n / 2, S.NX), j0: cl(gridJ(walker.z) + 0.5 - n / 2, S.NY), ni: n, nj: n };
}

function drawMini() {
  const cv = $("mini"), w = cv.clientWidth, h = cv.clientHeight, r = devicePixelRatio || 1;
  if (!w || !off) return;
  if (cv.width !== w * r) { cv.width = w * r; cv.height = h * r; }
  const x = cv.getContext("2d");
  x.setTransform(r, 0, 0, r, 0, 0);
  x.imageSmoothingEnabled = true;
  const m = miniWindow();
  x.drawImage(off, m.i0, m.j0, m.ni, m.nj, 0, 0, w, h);
  const px = (gridI(walker.x) + 0.5 - m.i0) / m.ni * w, py = (gridJ(walker.z) + 0.5 - m.j0) / m.nj * h;
  const fx = -Math.sin(walker.yaw), fz = -Math.cos(walker.yaw), a = Math.atan2(fz, fx);
  x.fillStyle = "rgba(214,18,126,.28)";
  x.beginPath(); x.moveTo(px, py); x.arc(px, py, 26, a - 0.55, a + 0.55); x.closePath(); x.fill();
  x.fillStyle = "#d6127e"; x.strokeStyle = "#fff"; x.lineWidth = 2;
  x.beginPath(); x.arc(px, py, 5, 0, Math.PI * 2); x.fill(); x.stroke();
}

// ---------- entering and leaving ----------
function setPlacing(on) {
  placing = on;
  document.body.classList.toggle("placing", on);
  $("walkBtn").setAttribute("aria-pressed", String(on));
  $("hint").textContent = on ? "Click the map where you want to stand" : "Drag to orbit, scroll to zoom, tap a spot to see the water there";
}

function setVexSlider(v) {
  if (W.vex === v) return;
  $("vex").value = v; $("vex").dispatchEvent(new Event("input"));
}

function start(x, z, yaw) {
  setPlacing(false);
  wasVex = W.vex;
  setVexSlider(1);                                   // walk at true scale
  document.querySelector('#tools [data-t="look"]').click();
  wasFolded = $("panel").classList.contains("folded");
  setFold(true);
  document.body.classList.add("walking");
  $("walkUi").hidden = false;
  enterWalk(x, z, yaw);
  uWalk.value = 1; world.setRoofFlags(false);
  paintMini(); lastText = "";
}

function stop(restoreVex = true) {
  exitWalk();
  uWalk.value = 0; world.setRoofFlags(true);
  document.body.classList.remove("walking");
  $("walkUi").hidden = true;
  setFold(wasFolded);
  if (restoreVex) setVexSlider(wasVex);
}

export function initWalkHud() {
  $("walkBtn").addEventListener("click", () => setPlacing(!placing));
  $("walkExit").addEventListener("click", () => stop());
  world.rebuilds.addEventListener("before", () => { setPlacing(false); if (walker.active) stop(false); });   // the new tile sets its own scale
  addEventListener("keydown", e => {                // capture phase: runs before hud.js closes the drawer
    if (e.key !== "Escape" || !$("drawer").hidden) return;   // Esc with the drawer open only closes the drawer
    if (placing) setPlacing(false); else if (walker.active) stop();
  }, true);

  const cv = renderer.domElement;
  let down = null, dragging = null;
  cv.addEventListener("pointerdown", e => {
    down = { x: e.clientX, y: e.clientY };
    if (walker.active) { dragging = { x: e.clientX, y: e.clientY }; try { cv.setPointerCapture(e.pointerId); } catch {} }
  });
  cv.addEventListener("pointermove", e => {
    if (!dragging) return;
    look(e.clientX - dragging.x, e.clientY - dragging.y);
    dragging = { x: e.clientX, y: e.clientY };
  });
  cv.addEventListener("pointerup", e => {
    dragging = null;
    if (placing && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) {
      const p = world.pointAtPointer(e);
      if (p) start(p.x, p.z);
    }
    down = null;
  });

  $("mini").addEventListener("click", e => {
    const b = e.currentTarget.getBoundingClientRect();
    const m = miniWindow();
    const gi = m.i0 + (e.clientX - b.left) / b.width * m.ni - 0.5, gj = m.j0 + (e.clientY - b.top) / b.height * m.nj - 0.5;
    teleport(cellX(gi), cellZ(gj));
  });

  // Touch stick: the knob's offset from centre steers; let go to stop.
  const st = $("stick"), knob = $("stickKnob"), R = 44;
  let id = null;
  const steer = e => {
    const b = st.getBoundingClientRect(), ox = e.clientX - (b.left + b.width / 2), oy = e.clientY - (b.top + b.height / 2);
    const k = Math.min(1, R / (Math.hypot(ox, oy) || 1)), dx = ox * k, dy = oy * k;
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    stick.x = dx / R; stick.y = -dy / R;
  };
  st.addEventListener("pointerdown", e => { id = e.pointerId; try { st.setPointerCapture(id); } catch {} steer(e); });
  st.addEventListener("pointermove", e => { if (e.pointerId === id) steer(e); });
  const release = () => { id = null; stick.x = stick.y = 0; knob.style.transform = ""; };
  st.addEventListener("pointerup", release);
  st.addEventListener("pointercancel", release);
}

// Once a frame.
export function updateWalkHud(dt) {
  if (!walker.active) return;
  updateWalk(dt);
  updateGauge();
  miniClock += dt;
  if (miniClock > 0.5) { miniClock = 0; paintMini(); }
  drawMini();
}

export const isWalking = () => walker.active;
export { start as walkAt };
