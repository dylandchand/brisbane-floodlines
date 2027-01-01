// Walk-mode furniture: the Walk button (pick a spot on the map to stand, with a figure showing where you'll
// land, a line saying what to do and a way out), drag-to-look, the card saying how deep the water is at your feet and
// what that means, a north-up mini-map you can click to jump, a touch stick, and the time bar (play, the clock, the
// timeline, back to the map, and More to see for the rest: mode.js).
import { shopSigns } from "../world/city.js";
import { canvas2d } from "../render/canvas2d.js";
import * as THREE from "three/webgpu";
import { renderer, camera, view, quality, splitOpening } from "../render/engine.js";
import { S, KIND, houseWet } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { W, cellX, cellZ, gridI, gridJ, groundAt } from "../world/layout.js";
import * as world from "../world/index.js";
import { walker, stick, enterWalk, exitWalk, teleport, look, updateWalk, updateSwoop } from "../camera/walk.js";
import { uWalk, setWaterWalk } from "../water/surface.js";
import { uMarks } from "../world/extent.js";
import { app, togglePlay } from "./panels.js";
import { stopFlights } from "./arrival.js";
import { warmStreet, streetReady } from "../world/warmup.js";
import { wantStreet, streetPart, prepShare } from "../world/prepare.js";
import { doAhead } from "../world/pace.js";
import { showDetail } from "./loader.js";
import { openWay, roomy } from "../camera/room.js";
import { esc } from "./esc.js";
import { streetNear } from "./places.js";
import { depthWords, hazard, cap } from "./depth.js";
import { placeShared } from "./mode.js";
import { clock12, dayLong, local, toPeak } from "./when.js";

const $ = id => document.getElementById(id);
const coarse = matchMedia("(pointer: coarse)");
let placing = false, wasVex = 1, unlocked = -Infinity;

// How to walk, in one short line, until you have (help under More has every key). With the mouse looking (pointer lock)
// it says how to let the mouse go, for as long as that lasts.
const HOW = 4, PUSHED = 2000;                      // m walked, or ms of pushing the stick (into a wall, say), before the line goes
let how = null;                                    // where you stood when it came up, how far you have gone since, and how long you have pushed
function walkHint() {
  const el = $("walkHint"), lock = document.body.classList.contains("mouselook");
  el.textContent = lock ? "Move the mouse to look around. Press Esc to let go of the mouse."
    : coarse.matches ? "Push the circle to walk. Drag to look around." : "Arrow keys to walk and turn. Drag to look around.";
  el.classList.toggle("done", !lock && !how);
}
function walkedOn() {
  if (!how) return;
  const now = performance.now();
  how.gone += Math.min(1, Math.hypot(walker.x - how.x, walker.z - how.z)); how.x = walker.x; how.z = walker.z;
  if (Math.hypot(stick.x, stick.y) > 0.3) how.pushed += Math.min(100, now - how.at);
  how.at = now;
  if (how.gone > HOW || how.pushed > PUSHED) { how = null; walkHint(); }
}

// ---------- how deep, how dangerous ----------
// The depth words and the hazard class with its line come from depth.js, as on the building card and the story.
let lastText = "";
const inRiver = () => S.kind[Math.round(gridJ(walker.z)) * S.NX + Math.round(gridI(walker.x))] === KIND.CHANNEL;
const water = (d, v) => v < 0.05 && inRiver() ? `${d.toFixed(2)} m of water, in the river` : v < 0.05 ? `${d.toFixed(2)} m of still water` : `${d.toFixed(2)} m of water, ${v < 0.3 ? "drifting" : v < 1 ? "flowing" : "flowing fast"} at ${v.toFixed(1)} m a second`;
function updateGauge() {
  const d = walker.depth, v = Math.hypot(walker.u, walker.v), hz = hazard(d, v);
  const y = 100 - Math.min(2, d) * 50;              // the figure is drawn at 50 units a metre, feet at 100
  const text = `${d.toFixed(2)}|${v.toFixed(1)}|${walker.swimming}|${sim.dry}`;
  if (text === lastText) return;
  lastText = text;
  $("gWater").setAttribute("y", y); $("gWater").setAttribute("height", 100 - y);
  $("gLine").setAttribute("y1", y); $("gLine").setAttribute("y2", y);
  $("gWhere").textContent = walker.swimming ? "Out of your depth" : "At your feet";
  $("gDepth").textContent = d < 0.02 ? "Dry ground" : walker.swimming ? "Swimming" : cap(depthWords(d));
  $("gFlow").textContent = sim.dry ? "A normal day, before any flood" : d < 0.02 ? "No water here at this moment" : water(d, v);
  const h = $("gHaz");
  h.hidden = !hz;
  if (hz) { h.innerHTML = `<span><span class="full-only">${hz.cls}: </span>${hz.line}</span>`; h.style.setProperty("--hz", hz.colour); }   // the class only for who reads the full model
}

// ---------- mini-map ----------
const BANDS = [[0.3, [207, 234, 243]], [1, [140, 198, 227]], [2, [74, 151, 207]], [3, [33, 97, 168]], [Infinity, [14, 55, 112]]];
const MAG = [214, 18, 126];
let off = null, offCtx = null, img = null, miniClock = 0;

// Colours as constants, and the houses marked in a reused byte per cell: this runs twice a second while walking
// over every cell of the grid (168k on the CBD), and a colour array per cell and a Map of house cells per call were
// several MB of garbage each time.
const C_HOUSE = [216, 209, 194], C_BUILDING = [196, 190, 178], C_ROAD = [154, 160, 163], C_LEVEE = [168, 85, 27],
  C_CHANNEL = [185, 163, 126], C_PARK = [128, 168, 96], C_CITY = [226, 222, 212];
let houseMark = null;     // per cell: 0 not a house, 1 a dry house, 2 a wet one
function paintMini() {
  const { NX, NY } = S;
  if (!off || off.width !== NX || off.height !== NY) {
    off = canvas2d(NX, NY); offCtx = off.getContext("2d"); img = offCtx.createImageData(NX, NY);
  }
  let lo = Infinity, hi = -Infinity;
  for (const z of S.z) { if (z < lo) lo = z; if (z > hi) hi = z; }
  const px = img.data, N = NX * NY;
  if (!houseMark || houseMark.length !== N) houseMark = new Uint8Array(N); else houseMark.fill(0);
  for (const hs of S.houses) { const m = houseWet(hs) ? 2 : 1; for (const c of hs.cells) houseMark[c] = m; }
  for (let c = 0; c < N; c++) {
    let col;
    const h = S.h[c], k = S.kind[c];
    if ((k === KIND.ROOF || k === KIND.BUILDING) && houseMark[c]) col = houseMark[c] === 2 ? MAG : C_HOUSE;
    else if (k === KIND.BUILDING) col = C_BUILDING;
    else if (h > 0.02) { let b = 0; while (h >= BANDS[b][0]) b++; col = BANDS[b][1]; }
    else if (k === KIND.ROAD) col = C_ROAD;
    else if (k === KIND.LEVEE) col = C_LEVEE;
    else if (k === KIND.CHANNEL) col = C_CHANNEL;
    else if (k === KIND.PARK) col = C_PARK;
    else if (S.scene === "cbd") col = C_CITY;
    else { const t = (S.z[c] - lo) / (hi - lo || 1); px[c * 4] = 150 + 40 * t; px[c * 4 + 1] = 178 + 25 * t; px[c * 4 + 2] = 120 + 30 * t; px[c * 4 + 3] = 255; continue; }
    px[c * 4] = col[0]; px[c * 4 + 1] = col[1]; px[c * 4 + 2] = col[2]; px[c * 4 + 3] = 255;
  }
  offCtx.putImageData(img, 0, 0);
}

doAhead(paintMini);                          // (a walk begins on this one, and paints it afresh a moment later: 7 ms not spent on the click)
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
  const z = w / 180;                                 // (180 px on most computers)
  x.fillStyle = "rgba(255,255,255,.3)";
  x.beginPath(); x.moveTo(px, py); x.arc(px, py, 30 * z, a - 0.55, a + 0.55); x.closePath(); x.fill();
  // You: a white arrow, dark-edged. Pink on this map is a building with water at its door, and nothing else.
  x.save(); x.translate(px, py); x.rotate(a);
  x.fillStyle = "#fff"; x.strokeStyle = "#0d1c24"; x.lineWidth = 2; x.lineJoin = "round";
  x.beginPath(); for (const [u, v] of [[9, 0], [-6, 6.5], [-3, 0], [-6, -6.5]]) x.lineTo(u * z, v * z); x.closePath(); x.stroke(); x.fill();
  x.restore();
  x.font = `700 ${Math.max(10, 11 * z)}px Inter,system-ui,sans-serif`; x.textAlign = "center"; x.fillStyle = "#0d1c24"; x.strokeStyle = "rgba(255,255,255,.85)"; x.lineWidth = 3;
  x.strokeText("N", w - 11 * z, 14 * z); x.fillText("N", w - 11 * z, 14 * z);
}

// ---------- choosing where to stand ----------
// Anywhere open with water under 1 m. A building, the river or deeper water moves you to the nearest open
// cell within 200 m with water under the knee (else under 1 m); with none, you stand where you pointed.
const WADE = 0.5, DEEP = 1.0, REACH = 40;
let rings = null;
function offsets() {
  if (rings) return rings;
  rings = [];
  for (let dj = -REACH; dj <= REACH; dj++) for (let di = -REACH; di <= REACH; di++) if (di * di + dj * dj <= REACH * REACH) rings.push([di, dj, di * di + dj * dj]);
  rings.sort((a, b) => a[2] - b[2]);
  return rings;
}
const open = c => { const k = S.kind[c]; return k !== KIND.CHANNEL && k !== KIND.BUILDING && k !== KIND.ROOF; };
function nearestStand(i, j) {
  for (const lim of [WADE, DEEP])
    for (const [di, dj] of offsets()) {
      const ii = i + di, jj = j + dj;
      if (ii < 1 || jj < 1 || ii >= S.NX - 1 || jj >= S.NY - 1) continue;
      const c = jj * S.NX + ii;
      if (open(c) && S.h[c] < lim) return { i: ii, j: jj, c };
    }
  return null;
}

// A pointed-at spot (world.aimAt) to the place you'd stand: { x, z, depth, state, from, why, aimDepth, dist, name }.
function resolve(hit) {
  if (!hit) return null;
  // On a bridge's deck: stand there, dry unless the river has come over it.
  if (hit.level != null) {
    const c = hit.j * S.NX + hit.i, surf = groundAt(hit.x, hit.z) / W.vex + Math.max(0, S.h[c]), d = Math.max(0, surf - hit.level / W.vex);
    return { x: hit.x, z: hit.z, y: hit.level, level: hit.level, depth: d, state: d >= WADE ? "wade" : "ok", from: null, why: "deck", deck: hit.deck };
  }
  const c = hit.j * S.NX + hit.i, d = Math.max(0, S.h[c]);
  const why = S.kind[c] === KIND.CHANNEL ? "river" : !open(c) ? "building" : d >= DEEP ? "deep" : null;
  if (!why) return { x: hit.x, z: hit.z, depth: d, state: d >= WADE ? "wade" : "ok", from: null, why: null };
  const n = nearestStand(hit.i, hit.j);
  if (!n) return { x: hit.x, z: hit.z, depth: d, state: "wade", from: null, why: "swim" };
  const { x, z } = why === "building" ? roomy(cellX(n.i), cellZ(n.j), c => open(c) && S.h[c] < WADE) : { x: cellX(n.i), z: cellZ(n.j) }, dn = Math.max(0, S.h[Math.round(gridJ(z)) * S.NX + Math.round(gridI(x))]);
  return { x, z, depth: dn, state: dn >= WADE ? "wade" : "ok", from: { x: hit.x, z: hit.z, y: hit.y }, why,
    aimDepth: d, dist: Math.hypot(x - hit.x, z - hit.z), name: hit.house?.name || null };
}

function spotWords(s) {
  const here = s.depth < 0.02 ? "dry" : `${depthWords(s.depth)} (${s.depth.toFixed(2)} m)`;
  const street = S.scene === "cbd" ? streetNear(s.x, s.z, 30) : null;
  const m = `${Math.max(5, Math.round(s.dist / 5) * 5)} m away`;
  switch (s.why) {
    case "building": return `<b>Inside ${s.name ? esc(s.name) : "a building"}</b><span>You'll stand at its door, ${here}.</span>`;
    case "river": return `<b>That's the river</b><span>You'll stand on the bank ${m}, ${here}.</span>`;
    case "deep": return `<b>${s.aimDepth.toFixed(2)} m deep there: ${depthWords(s.aimDepth)}</b><span>You'll stand ${m}, ${here}.</span>`;
    case "swim": return `<b>Deep water all around</b><span>You'll be swimming.</span>`;
    case "deck": return `<b>On ${s.deck ? (/^the /i.test(s.deck) ? esc(s.deck) : `the ${esc(s.deck)}`) : "a bridge"}</b><span>${Math.max(1, Math.round(s.y - groundAt(s.x, s.z)))} m above the ${S.kind[Math.round(gridJ(s.z)) * S.NX + Math.round(gridI(s.x))] === KIND.CHANNEL ? "river" : "ground"}, ${here}.</span>`;
    default: return `<b>${here[0].toUpperCase() + here.slice(1)}</b>${street ? `<span>${esc(street)}</span>` : ""}`;
  }
}

let aimEv = null, touchHit = null, spot = null, spotKey = "", tipClock = 0;
const proj = new THREE.Vector3();
function showSpot(s, touch) {
  spot = s;
  world.showStand(s && { x: s.x, z: s.z, y: s.y, state: s.state, from: s.from });
  const tip = $("standTip");
  tip.hidden = !s;
  if (!s) return;
  const key = `${s.x.toFixed(1)}|${s.z.toFixed(1)}|${s.depth.toFixed(2)}|${touch}`;
  if (key !== spotKey) {
    spotKey = key;
    $("standWhat").innerHTML = spotWords(s);
    $("standGo").hidden = !touch;
    $("standHow").hidden = touch;
  }
  placeTip();
}
// Beside the figure on screen, kept inside the window.
function placeTip() {
  const tip = $("standTip");
  if (!spot || tip.hidden) return;
  const r = renderer.domElement.getBoundingClientRect();
  proj.set(spot.x, spot.y ?? groundAt(spot.x, spot.z), spot.z).project(camera);
  const x = r.left + (proj.x + 1) / 2 * r.width, y = r.top + (1 - proj.y) / 2 * r.height, w = tip.offsetWidth, h = tip.offsetHeight;
  let left = x + 22, top = y - h - 10;
  if (left + w > innerWidth - 8) left = x - w - 22;
  tip.style.left = `${Math.max(8, left)}px`;
  tip.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, top))}px`;
}

function setPlacing(on) {
  placing = on;
  document.body.classList.toggle("placing", on);
  $("walkBtn").setAttribute("aria-pressed", String(on));
  $("placeBar").hidden = !on;
  if (!walker.active) view.tilt = !on;               // the miniature blur would smear the figure at the screen's edges
  if (!on) { aimEv = touchHit = null; showSpot(null); }
}

// Which way to face on arrival: the map view's heading, unless a wall stands close in front (camera/room.js).
function openYaw(x, z, raised = false) {
  const d = camera.getWorldDirection(new THREE.Vector3());
  return openWay(x, z, Math.atan2(-d.x, -d.z), raised);
}
// Standing at a building's door (the building card's "Stand here"): a step or two out from its wall, facing along the street.
export function walkDoor(x, z) { const at = roomy(x, z, c => open(c) && S.h[c] < DEEP); start(at.x, at.z); }

// ---------- the time bar ----------
// The timeline itself is the page's one (ui/timeline.js), lent to this bar while you walk (mode.js placeShared).
let timeClock = 0;
function drawTime() {
  const r = sim.recording, rp = app.replay, play = $("wPlay"), words = app.playing ? "Pause" : sim.atEnd ? "Play again" : "Play";
  if (rp) { const d = local(rp.clock0 + S.time * 1000); $("wClk").textContent = clock12(d); $("wClkL").innerHTML = `${dayLong(d)}, <span class="nb">${toPeak(rp.peak - S.time)}</span>`; }
  else { $("wClk").textContent = $("clk").textContent; $("wClkL").textContent = $("clkL").textContent; }
  play.classList.toggle("paused", !app.playing);
  if (play.getAttribute("aria-label") !== words) play.setAttribute("aria-label", words);
  $("wSpeed").parentElement.hidden = !r;
  for (const b of $("wSpeed").querySelectorAll("button")) b.setAttribute("aria-pressed", String(+b.dataset.w === app.walkSpeed));
}

// ---------- entering and leaving ----------
function setVexSlider(v) {
  if (W.vex === v) return;
  $("vex").value = v; $("vex").dispatchEvent(new Event("input"));
}

// fly: swoop down from the map view (false cuts to eye height); while already walking, jump there.
let pendingWalk = 0, walkWater = false, detailOn = false;
// level: a deck's height, to stand on it (walkhud's picking); omitted, the ground.
function start(x, z, yaw, fly = true, level = null) {
  setPlacing(false);
  if (walker.active) { teleport(x, z, level); return; }
  // Street level's shaders (people, the kerb, leafy trees, the walk water, the full facades) are compiled after the
  // first view (world/warmup.js); walking in before they are done waits for them, with the card saying so, rather
  // than freezing mid-swoop as each is first drawn.
  // Only the latest request goes ahead, and a new world cancels it.
  // Not on phones: that warm-up ends with a frame of the whole city at full detail through every output, and on an
  // iPhone it lost the GPU device (Dylan, 19 Dec 2026); there new things are drawn once their pipelines are ready
  // (world/warmup.js asyncAlways), a moment late.
  // The split opening (world/prepare.js) doesn't wait: the street shows with what is ready and fills in.
  if (splitOpening()) wantStreet();
  else if (quality !== "low" && !streetReady()) { const t = ++pendingWalk; warmStreet(showDetail).then(() => { showDetail(1); if (t === pendingWalk) start(x, z, yaw, fly, level); }); showDetail(0.01); return; }
  stopFlights();                                     // a landing or a flight to a place gives way
  wasVex = W.vex;
  setVexSlider(1);                                   // walk at true scale
  document.querySelector('#tools [data-t="look"]').click();
  document.body.classList.add("walking");
  $("walkUi").hidden = false; placeShared();
  enterWalk(x, z, yaw ?? openYaw(x, z, level != null), fly, level);
  uWalk.value = 1; uMarks.value = 0; walkWater = streetPart("water") && streetPart("mirror"); setWaterWalk(walkWater || "lite"); world.setRoofFlags(false); world.pinWalking(true);
  miniClock = 0.3; lastText = ""; drawTime(); how = { x, z, gone: 0, pushed: 0, at: performance.now() }; walkHint();
  shopNote(shopSigns.at.some(s => Math.hypot(s[0] - x, s[1] - z) < 60));
}

// The floods are old and the shop names are today's: said for the first ten seconds of a walk where there are shops.
let shopT = 0;
function shopNote(on) {
  clearTimeout(shopT); $("gShops").hidden = !on;
  if (on) shopT = setTimeout(() => shopNote(false), 10000);
}

function stop(restoreVex = true) {
  shopNote(false);
  if (document.pointerLockElement) document.exitPointerLock();
  exitWalk(restoreVex);                              // a rebuild cuts straight out
  uWalk.value = 0; uMarks.value = 1; setWaterWalk(false); world.setRoofFlags(true); world.pinWalking(false);
  document.body.classList.remove("walking");
  $("walkUi").hidden = true; placeShared();
  if (restoreVex) setVexSlider(wasVex);
}

export function initWalkHud() {
  $("walkBtn").addEventListener("click", () => setPlacing(!placing));
  $("walkExit").addEventListener("click", () => stop());
  // What to do while picking a spot, and the way out of it, where the map's hint sits.
  const bar = document.createElement("div");
  bar.className = "card placebar"; bar.id = "placeBar"; bar.hidden = true; bar.setAttribute("role", "status");
  bar.innerHTML = `<span>${coarse.matches ? "Tap" : "Click"} the spot where you want to stand</span><button class="btn">Cancel</button>`;
  bar.querySelector("button").addEventListener("click", () => setPlacing(false));
  $("standTip").before(bar);
  walkHint();
  world.rebuilds.addEventListener("before", () => { pendingWalk++; setPlacing(false); if (walker.active) stop(false); });   // the new tile sets its own scale
  addEventListener("keydown", e => {                // capture phase: runs before hud.js closes the drawer
    if (e.key !== "Escape" || !$("drawer").hidden) return;   // Esc with the drawer open only closes the drawer
    if (!placing && ["moreCard", "navHelp", "settings"].some(id => $(id)?.hidden === false)) return;   // … and with a card open over the walk, only that (mode.js, settings.js)
    if (!placing && (!walker.active || walker.directed)) return;   // a story shot on foot: Esc is the story's (ui/tour.js)
    // Esc with the mouse looking (pointer lock) only lets the mouse go: the browser ends the lock on the same key,
    // and the keydown can come either side of it.
    if (!placing && (document.pointerLockElement || performance.now() - unlocked < 400)) { e.stopImmediatePropagation(); return; }
    if (placing) setPlacing(false); else stop();
    // Handled: the story's own Esc (ui/tour.js) mustn't also end it, since walking has just ended by now.
    e.stopImmediatePropagation();
  }, true);

  const cv = renderer.domElement;
  let down = null, dragging = null;
  // A click (not a drag) with a mouse while walking: the mouse looks round without holding a button, until Esc.
  // Asked for raw: what the hand did, without the system's own speeding up of quick moves, so the same move always turns you the
  // same amount. A browser or system that can't refuses (NotSupportedError) and is asked again without; older ones just lock.
  const lock = raw => { try { return raw ? cv.requestPointerLock({ unadjustedMovement: true }) : cv.requestPointerLock(); } catch { /* not allowed here (a frame, a sandbox) */ } };
  const lockMouse = () => lock(true)?.catch?.(err => { if (err?.name === "NotSupportedError" && walker.active) lock(false)?.catch?.(() => {}); });
  document.addEventListener("pointerlockchange", () => {
    const on = document.pointerLockElement === cv;
    if (!on) unlocked = performance.now();
    document.body.classList.toggle("mouselook", on);
    walkHint();
  });
  cv.addEventListener("pointerdown", e => {
    down = { x: e.clientX, y: e.clientY };
    if (walker.active) { dragging = { x: e.clientX, y: e.clientY }; try { cv.setPointerCapture(e.pointerId); } catch {} }
  });
  cv.addEventListener("pointermove", e => {
    if (document.pointerLockElement === cv) { if (walker.active) look(e.movementX, e.movementY, true); return; }
    if (placing && e.pointerType === "mouse") {
      if (e.buttons) { aimEv = null; showSpot(null); } else aimEv = { clientX: e.clientX, clientY: e.clientY };
    }
    if (!dragging) return;
    look(e.clientX - dragging.x, e.clientY - dragging.y, e.pointerType !== "touch");
    dragging = { x: e.clientX, y: e.clientY };
  });
  cv.addEventListener("pointerleave", () => { if (placing && aimEv) { aimEv = null; showSpot(null); } });
  cv.addEventListener("pointerup", e => {
    dragging = null;
    if (walker.active && !walker.flying && !walker.directed && e.pointerType === "mouse" && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6 && !document.pointerLockElement) lockMouse();
    if (placing && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) {
      const hit = world.aimAt(e), s = resolve(hit);
      if (s && e.pointerType === "mouse") start(s.x, s.z, undefined, true, s.level);
      else { touchHit = hit; showSpot(s, true); }    // touch: show where you'd stand, then "Stand here"
    }
    down = null;
  });
  $("standGo").addEventListener("click", () => { if (spot) start(spot.x, spot.z, undefined, true, spot.level); });

  // The time bar.
  $("wPlay").addEventListener("click", () => { togglePlay(); drawTime(); });
  $("wSpeed").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { app.walkSpeed = +b.dataset.w; drawTime(); } });
  new ResizeObserver(() => document.documentElement.style.setProperty("--wt-h", $("walkTime").offsetHeight + "px")).observe($("walkTime"));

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
  updateSwoop(dt);
  if (placing) {
    if (aimEv) showSpot(resolve(world.aimAt(aimEv)), false);
    else if (touchHit && (tipClock += dt) > 0.25) { tipClock = 0; showSpot(resolve(touchHit), true); }   // the water moves on
    world.updateStand(); placeTip();
  }
  // Walked in before street level was all in (world/prepare.js): the walk water joins once it and its mirror are ready, and
  // the small card says the rest is on its way.
  if (walker.active && !walkWater && streetPart("water") && streetPart("mirror")) { walkWater = true; setWaterWalk(true); }
  const adding = walker.active && splitOpening() && !streetReady();
  if (adding) showDetail(Math.min(0.98, prepShare())); else if (detailOn) showDetail(1);
  detailOn = adding;
  if (!walker.active) return;
  updateWalk(dt);
  if (!walker.flying) walkedOn();
  if ((timeClock += dt) > 0.2) { timeClock = 0; drawTime(); }
  updateGauge();
  miniClock += dt;
  if (miniClock > 0.5) { miniClock = 0; paintMini(); }
  drawMini();
}

export const isWalking = () => walker.active;
export { start as walkAt, stop as leaveWalk };
// Walk from near a world point: the nearest open ground you can stand on (as placing does), facing open street.
export function walkNear(x, z) {
  const i = Math.round(gridI(x)), j = Math.round(gridJ(z)), c = j * S.NX + i;
  const n = open(c) && S.h[c] < WADE ? { i, j } : nearestStand(i, j);
  if (n) start(cellX(n.i), cellZ(n.j)); else start(x, z);
}
// Walk to exactly a cell (the flood story's marker), so the walk's depth card reads what the story's card said:
// anywhere open with water under DEEP; only a building, the river or deeper water moves you, to the nearest open
// cell under DEEP.
export function walkExact(i, j) {
  const c = j * S.NX + i;
  if (open(c) && S.h[c] < DEEP) { start(cellX(i), cellZ(j)); return; }
  for (const [di, dj] of offsets()) {
    const ii = i + di, jj = j + dj, k = jj * S.NX + ii;
    if (ii > 0 && jj > 0 && ii < S.NX - 1 && jj < S.NY - 1 && open(k) && S.h[k] < DEEP) { start(cellX(ii), cellZ(jj)); return; }
  }
  start(cellX(i), cellZ(j));
}
