// Watch it rise: from a building's card (ui/inspect.js), stand on foot in the street about 6 m out from its door,
// looking at it, and watch the flood playing come up to it. The clock jumps to about an hour before water first
// reached the door, then plays so the rise to the door's own peak takes about 30 seconds; a large readout counts the
// depth at the door (the deepest of the building's ring cells, as the card measures it) and how fast it is rising;
// the flood's own line on the wall (world/highwater.js) shows faint and dashed where it will stop. At the peak it
// pauses with a sentence from the recording and how the other two real floods compared there (spots.bin), then
// Watch again and Back to the map. You can look around but not walk (walker.held); Esc, Back to the map or the
// gauge's own button leave at any moment and hand back the clock, the play state, the speed and the map view.
//
// Also from the card: Show the flood lines here, on foot at the same spot with the lines in view, at a moment after
// the playing flood's water has left the door (so its own line shows), paused; leaving hands the moment back if it
// wasn't moved meanwhile.
//
// The door's depth over the whole flood is read once from the recording (replay.js series: only the ring cells'
// depth codes, a few ms a chunk), for the start, the peak, the rate and the closing sentence. The readout itself is
// the water shown now (S.h over the ring), the same figure the card gives, so at the peak they agree exactly.
import { freeRun } from "../camera/room.js";
import { S, KIND } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { DEPTH } from "../sim/replay.js";
import { cellX, cellZ, gridI, gridJ, groundCell, W } from "../world/layout.js";
import { city } from "../world/city.js";
import { walker } from "../camera/walk.js";
import { camera } from "../render/engine.js";
import { walkAt, leaveWalk } from "./walkhud.js";
import { app, setPlaying, readouts } from "./panels.js";
import { spotFlood, spotPeaks, hasSpots } from "./spots.js";
import { depthWords, hazard, speedAt, cap } from "./depth.js";
import { uPreview, wallLine, FLOODS, highwater } from "../world/highwater.js";
import * as world from "../world/index.js";
import { deckOver } from "../world/bridges.js";
import { esc } from "./esc.js";
import { visitLines } from "./floodlines.js";
import { clock12, local } from "./when.js";

const $ = id => document.getElementById(id);
const RISE = 30;          // s of playback from the start to the door's peak
const LEAD = 3600;        // s before water first reaches the door
const OUT = 6;            // m out from the door where you stand
const WET = 0.05;         // m: water has reached the door (spots.bin's "first wet" too)
const STEP = 0.15;        // m: over the step, as the card counts a building wet (solver.js houseWet)

let w = null;             // the watch or lines visit under way
const cache = new WeakMap();   // recording → Map(building index → door series)

// ---------- reading the recording ----------
// The deepest water over the ring cells (m) in every frame of recording r.
const doorSeries = (r, hs) => cellsSeries(r, hs.ring, hs.b);
// The deepest water over `cells` (m) in every frame of recording r, cached by `id` (a building's index, or a key of
// the caller's own). Also the building card's flood chart (ui/doorchart.js).
export async function cellsSeries(r, cells, id) {
  let m = cache.get(r); if (!m) cache.set(r, m = new Map());
  if (m.has(id)) return m.get(id);
  const p = (async () => {
    const all = r.cells, idx = [];
    for (const c of cells) {                         // all is sorted: binary search
      let lo = 0, hi = all.length - 1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (all[mid] < c) lo = mid + 1; else if (all[mid] > c) hi = mid - 1; else { idx.push(mid); break; } }
    }
    const F = r.header.frames, out = new Float32Array(F);
    if (idx.length) {
      const codes = await r.series(idx), n = idx.length;
      for (let f = 0; f < F; f++) { let b = 0; for (let a = 0; a < n; a++) b = Math.max(b, codes[f * n + a]); out[f] = DEPTH[b]; }
    }
    return out;
  })();
  m.set(id, p);                                      // the promise, so two callers share one read
  p.catch(() => m.delete(id));
  return p;
}
// The series at playback time t (s), linear between frames as the player draws them.
const at = (s, step, t) => { const x = Math.max(0, Math.min(s.length - 1, t / step)), k = Math.floor(x), k2 = Math.min(s.length - 1, k + 1); return s[k] + (s[k2] - s[k]) * (x - k); };

// The real flood a recording plays (a FLOODS entry), or null (a what-if, or none).
const realFlood = r => r && !r.header.scenario ? FLOODS.find(f => f.key === String(r.header.event)) || null : null;

// ---------- where to stand ----------
const open = c => { const k = S.kind[c]; return k !== KIND.BUILDING && k !== KIND.ROOF && k !== KIND.CHANNEL; };
const cellOf = (x, z) => { const i = Math.round(gridI(x)), j = Math.round(gridJ(z)); return i < 1 || j < 1 || i >= S.NX - 1 || j >= S.NY - 1 ? -1 : j * S.NX + i; };
// The door to watch: where the water comes. The card's "at the door" is the deepest of the building's ring cells, so
// stand where that water is seen (`depth`: the ring's deepest water per cell, m, for the flood that counts). In turn:
// buildings.json's door (the middle of the outer wall facing the nearest street, with its outward normal) when the
// ring there comes within 5 cm of the deepest; then the wall by each wet ring cell, deepest first (in 2 cm steps; among
// equals the nearest the tap). The first with a clear view of it wins. S Block's mapped door faces a street the 2022
// water never reached (it came from the river side), and its deepest ring cells lie in a narrow gap under a Goodwill
// Bridge ramp; it is watched from the nearest clear ground beside them. Without data, the tapped side.
function placeFor(hs, near, depth) {
  const b = city.data?.buildings[hs.b], meta = city.data?.meta, ox = meta ? meta.width / 2 : 0, oz = meta ? meta.height / 2 : 0;
  const ci = c => c % S.NX, cj = c => (c / S.NX) | 0;
  const tap = near ? near.j * S.NX + near.i : hs.ring[0];
  const ringNear = (x, z) => { let best = hs.ring[0], bd = Infinity; for (const c of hs.ring) { const d = (cellX(ci(c)) - x) ** 2 + (cellZ(cj(c)) - z) ** 2; if (d < bd) { bd = d; best = c; } } return best; };
  const doors = [];
  const dm = depth ? Math.max(...hs.ring.map(depth)) : 0;
  if (b?.door && meta) {
    const [x, y, nx, ny] = b.door, L = Math.hypot(nx, ny) || 1, d = { x: x - ox, z: y - oz, nx: nx / L, nz: ny / L };
    if (!depth || depth(ringNear(d.x + d.nx * 2.5, d.z + d.nz * 2.5)) >= dm - 0.05) doors.push(d);
  }
  const cells = depth ? hs.ring.filter(c => depth(c) >= Math.min(WET, dm)) : [tap];
  const dist = c => (ci(c) - ci(tap)) ** 2 + (cj(c) - cj(tap)) ** 2;
  cells.sort((p, q) => Math.round((depth ? depth(q) - depth(p) : 0) * 50) || dist(p) - dist(q));   // 2 cm steps, then the tap
  for (const c of cells) doors.push(wallBy(hs, b, ox, oz, c));
  for (const d of doors) { const st = standFor(d); if (st) return { d, st }; }
  const d = doors[0];
  return { d, st: { x: d.x + d.nx * 3, z: d.z + d.nz * 3, yaw: Math.atan2(d.nx, d.nz), dist: 3 } };
}
// The nearest point of the outline's walls to ring cell c, facing out toward it.
function wallBy(hs, b, ox, oz, c) {
  const px = cellX(c % S.NX), pz = cellZ((c / S.NX) | 0);
  let wx = cellX(hs.i), wz = cellZ(hs.j), bd = Infinity;
  for (const r of b?.rings?.slice(0, b.n || 1) || []) {
    for (let i = 0, m = r.length / 2; i < m; i++) {
      const j = (i + 1) % m, ax = r[i * 2] - ox, az = r[i * 2 + 1] - oz, ex = r[j * 2] - ox - ax, ez = r[j * 2 + 1] - oz - az;
      const t = Math.max(0, Math.min(1, ((px - ax) * ex + (pz - az) * ez) / (ex * ex + ez * ez || 1))), qx = ax + ex * t, qz = az + ez * t, d = (qx - px) ** 2 + (qz - pz) ** 2;
      if (d < bd) { bd = d; wx = qx; wz = qz; }
    }
  }
  let nx = px - wx, nz = pz - wz, L = Math.hypot(nx, nz);
  if (L < 0.5) { nx = px - cellX(hs.i); nz = pz - cellZ(hs.j); L = Math.hypot(nx, nz) || 1; }
  return { x: wx, z: wz, nx: nx / L, nz: nz / L };
}
// OUT m out from the door on open ground with a clear view of it: no building, and no bridge deck or ramp lower than
// head room, anywhere between. A little to one side first, whichever sees farther down the street past the wall (from straight
// out the picture was one blank wall), then straight out, nearer or farther, then turning off the wall's normal by up to 75°.
// Facing the door. Null if there is none.
function standFor(d) {
  const clear = (x, z) => { const c = cellOf(x, z); if (c < 0 || !open(c)) return false; const u = deckOver(x, z); return u == null || u > groundCell(c) + 2.6; };
  const past = s => Math.max(freeRun(s.x, s.z, s.yaw + 0.8), freeRun(s.x, s.z, s.yaw - 0.8));
  for (const turns of [[0.65, -0.65], [0], [0.4, -0.4], [0.8, -0.8], [1.2, -1.2], [1.5, -1.5]]) {
    const found = [];
    for (const turn of turns) {
      const cs = Math.cos(turn), sn = Math.sin(turn), nx = d.nx * cs - d.nz * sn, nz = d.nx * sn + d.nz * cs;
      for (const r of [OUT, 5, 7, 4, 8, 3, 10, 12]) {
        if (turns[0] === 0.65 && r < 5) continue;
        let ok = true;
        for (let k = 1.5; k <= r && ok; k += 1) ok = clear(d.x + nx * k, d.z + nz * k);
        const x = d.x + nx * r, z = d.z + nz * r;
        if (ok && clear(x, z)) { found.push({ x, z, yaw: Math.atan2(nx, nz), dist: r }); break; }
      }
    }
    if (found.length) return found.sort((p, q) => past(q) - past(p))[0];
  }
  return null;
}
// Look so the door's foot and the height `top` (m AHD, the line to watch) are both in view.
function aim(d, foot, top) {
  const eye = camera.position.y, dist = Math.hypot(camera.position.x - d.x, camera.position.z - d.z) || OUT;
  const mid = ((foot + top) / 2) * W.vex;
  walker.pitch = Math.max(-0.35, Math.min(0.6, Math.atan2(mid - eye, dist)));
  walker.yaw = Math.atan2(camera.position.x - d.x, camera.position.z - d.z);
}

// ---------- words ----------
const m2 = x => `${x.toFixed(2)} m`;
const hours = s => { const h = s / 3600; return h < 0.9 ? `${Math.max(10, Math.round(h * 6) * 10)} minutes` : h < 1.5 ? "an hour" : `${Math.round(h)} hours`; };
const rate = mh => { const a = Math.abs(mh); return a < 0.01 ? "steady" : `${mh > 0 ? "rising" : "falling"} ${a < 1 ? `${Math.round(a * 100)} cm` : `${a.toFixed(1)} m`} an hour`; };
const clockOf = ms => clock12(local(ms));

// The ring's water shown now: the card's "Water at the door" (inspect.js).
function doorNow(hs) {
  let d = 0, v = 0;
  for (const c of hs.ring) { d = Math.max(d, S.h[c]); if (S.h[c] > 0.02) v = Math.max(v, speedAt(c)); }
  return { d, v };
}

// ---------- the buttons on the card ----------
// Whether the building got wet (over the step) in the flood playing now: a real flood's recording, not a what-if or
// the live model, and not during the story (it sets the clock itself).
export function canWatch(hs) {
  if (!hs || S.scene !== "cbd" || document.body.classList.contains("story")) return false;
  const f = realFlood(sim.recording);
  if (!f || !app.replay || app.replayKey !== f.key) return false;
  return (spotFlood(f.key, hs.ring)?.peak ?? 0) > STEP;
}
// Whether any real flood's line is drawn by this building.
export function hasLines(hs) {
  if (!hs || S.scene !== "cbd" || !hasSpots() || !highwater.ready || document.body.classList.contains("story")) return false;
  return FLOODS.some(f => (spotFlood(f.key, hs.ring)?.peak ?? 0) >= WET);
}

function begin(mode, hs, near, depth) {
  if (w) end(false);
  const { d, st } = placeFor(hs, near, depth);
  if (mode === "lines") visitLines(true);         // the lines show for this visit whatever the switch says
  w = { mode, hs, d, st, r: sim.recording, phase: "going", entered: false, ready: false, clock: 0,
    saved: { t: sim.playTime, playing: app.playing, speed: app.speed, walkSpeed: app.walkSpeed, r: sim.recording, time: S.time } };
  setPlaying(false);
  document.body.classList.toggle("watching", mode === "watch");
  walkAt(st.x, st.z, st.yaw);
  return w;
}

export async function watchHere(hs, near) {
  const f = realFlood(sim.recording); if (!f) return;
  const pk = spotPeaks(f.key);
  const v = begin("watch", hs, near, pk && (c => DEPTH[pk[c]])), r = v.r, step = r.header.step;
  v.flood = f;
  $("watch").hidden = false; $("wtEnd").hidden = true; $("wtAgain").hidden = true;
  $("wtWhat").innerHTML = `<b>${esc(hs.name || "This building")}</b><span class="sep">·</span>${f.text.replace(/^(\w)(\w+)/, (_, a, b) => a + b.toLowerCase())}`;
  $("wtD").textContent = "…"; $("wtRate").textContent = "Reading the flood at this building"; $("wtMean").hidden = true;
  const s = await doorSeries(r, hs);
  if (w !== v || sim.recording !== r) return;
  let first = -1, kPeak = 0;
  for (let k = 0; k < s.length; k++) { if (first < 0 && s[k] >= WET) first = k; if (s[k] > s[kPeak]) kPeak = k; }
  if (first < 0) { end(true); return; }
  v.s = s; v.step = step;
  v.t0 = Math.max(0, first * step - LEAD); v.tPeak = kPeak * step; v.first = first * step;
  v.speed = Math.max(60, (v.tPeak - v.t0) / RISE);
  v.peak = s[kPeak];
  let over = 0; for (let k = 0; k < s.length; k++) if (s[k] > STEP) over += step;
  v.over = over; v.still = s[s.length - 1] > STEP;
  // the line to watch: this flood's on the wall, else the door's ground plus its deepest water
  const foot = Math.min(...hs.ring.map(groundCell)), line = wallLine(FLOODS.indexOf(f), v.d.x, v.d.z, v.d.nx, v.d.nz);
  v.foot = foot; v.top = line && line.carry > 0.5 ? line.level : foot + v.peak;
  uPreview.value = 1;
  await sim.seek(v.t0);
  if (w !== v) return;
  readouts();
  v.ready = true;
}

export async function linesHere(hs, near) {
  // stand where the lines stand highest above the ground: the ring cell the floods reached deepest, all three together
  const pks = FLOODS.map(f => spotPeaks(f.key)).filter(Boolean);
  const v = begin("lines", hs, near, pks.length ? c => pks.reduce((a, p) => a + DEPTH[p[c]], 0) : null), r = v.r, f = realFlood(r);
  const levels = FLOODS.map((_, k) => wallLine(k, v.d.x, v.d.z, v.d.nx, v.d.nz)).filter(l => l && l.carry > 0.5).map(l => l.level);
  v.foot = Math.min(...hs.ring.map(groundCell));
  v.top = levels.length ? Math.max(...levels) : v.foot + 1.5;
  if (f && r) {
    // after this flood's water has left the door (so its own line shows), else the end of the record
    const s = await doorSeries(r, hs);
    if (w !== v || sim.recording !== r) return;
    let kPeak = 0; for (let k = 0; k < s.length; k++) if (s[k] > s[kPeak]) kPeak = k;
    let k = kPeak; while (k < s.length - 1 && s[k] >= 0.02) k++;
    if (s[kPeak] >= WET) { v.moment = Math.min(r.duration, k * r.header.step); await sim.seek(v.moment); if (w !== v) return; readouts(); }
  }
  v.ready = true;
}

// Hand back: the walk (if still on), the clock and play state, the speeds, the preview. `back`: false when the flood
// itself changed meanwhile (nothing to hand the clock back to).
function end(leave = true, back = true) {
  const v = w; if (!v) return;
  w = null;
  uPreview.value = 0; walker.held = false; visitLines(false);
  document.body.classList.remove("watching");
  $("watch").hidden = true;
  if (leave && walker.active) leaveWalk();
  app.speed = v.saved.speed; app.walkSpeed = v.saved.walkSpeed;
  if (!back) return;
  // A lines visit leaves the clock where you put it if you moved it meanwhile.
  const moved = v.mode === "lines" && v.moment != null && Math.abs(sim.playTime - v.moment) > 1;
  if (sim.recording && sim.recording === v.saved.r && !moved && (v.mode === "watch" || v.moment != null)) sim.seek(v.saved.t).then(() => readouts());
  setPlaying(moved ? app.playing : v.saved.playing); readouts();
}
export const watching = () => !!w;

function again() {
  if (!w || w.mode !== "watch" || !w.ready) return;
  w.phase = "rise"; $("wtEnd").hidden = true; $("wtAgain").hidden = true;
  sim.seek(w.t0).then(() => { if (!w) return; readouts(); app.speed = app.walkSpeed = w.speed; setPlaying(true); });
}

export function initWatch() {
  $("wtBack").addEventListener("click", () => end(true));
  $("wtAgain").addEventListener("click", again);
  world.rebuilds.addEventListener("before", () => end(false));
  if (import.meta.env.DEV) window.__watch = { get w() { return w; }, watchHere, linesHere, doorSeries, placeFor, end };
}

// Once a frame.
export function updateWatch(dt) {
  const v = w; if (!v) return;
  if (walker.active) v.entered = true;
  else if (v.entered) { end(false); return; }      // left by Esc, the gauge's button or a new world: hand back
  if (v.r !== sim.recording) { end(false, false); return; }   // another flood was picked: nothing to hand back to
  if (v.mode === "watch" && v.ready && (v.clock -= dt) <= 0) { v.clock = 0.1; draw(v); }
  if (!walker.active || walker.flying || !v.ready) return;
  if (v.mode === "lines") { if (v.phase === "going") { v.phase = "here"; aim(v.d, v.foot, v.top); } return; }
  walker.held = true;
  if (v.phase === "going") {
    v.phase = "rise"; aim(v.d, v.foot, v.top);
    app.speed = app.walkSpeed = v.speed; setPlaying(true);
  }
  if (v.phase === "rise" && sim.playTime >= v.tPeak) {
    v.phase = "done"; setPlaying(false);
    sim.seek(v.tPeak).then(() => { if (w !== v) return; readouts(); say(v); });
  }
}

function draw(v) {
  const { d, v: speed } = doorNow(v.hs), t = sim.playTime;
  $("wtD").textContent = m2(d);
  const mh = at(v.s, v.step, t) - at(v.s, v.step, t - 3600);
  if (d < 0.02) {
    const ms = app.replay.clock0 + v.first * 1000;
    $("wtRate").textContent = t < v.first ? `Dry. Water reaches its walls at ${clockOf(ms)}` : "Dry along its walls";
  } else $("wtRate").textContent = `${cap(depthWords(d))} · ${Math.abs(t - v.tPeak) < v.step / 2 ? "at its highest here" : rate(mh)}`;
  const hz = hazard(d, speed);
  $("wtMean").hidden = !hz;
  if (hz) { $("wtMean").innerHTML = `<span class="haz" style="--hz:${hz.colour}"><span><span class="full-only">${hz.cls}: </span>${hz.line}</span></span>`; }
}

// At the peak: one sentence from the recording, and the other two real floods there.
function say(v) {
  draw(v);
  const rose = v.tPeak - v.first;
  $("wtSay").textContent = `Here the water rose ${m2(v.peak)} in ${hours(Math.max(v.step, rose))}, and stood above the step for ${hours(v.over)}${v.still ? ", still there when the record ends" : ""}.`;
  const parts = [];
  for (const f of FLOODS) {
    if (f === v.flood) continue;
    const o = spotFlood(f.key, v.hs.ring); if (!o) continue;
    const diff = o.peak - v.peak;
    parts.push(o.peak < WET ? `in ${f.year} it stayed dry` : Math.abs(diff) < 0.03 ? `in ${f.year} it came about as high` : `in ${f.year} it stood ${m2(Math.abs(diff))} ${diff > 0 ? "higher" : "lower"}`);
  }
  $("wtOthers").textContent = parts.length ? cap(parts.join("; ")) + "." : "";
  $("wtOthers").hidden = !parts.length;
  $("wtEnd").hidden = false; $("wtAgain").hidden = false;
}
