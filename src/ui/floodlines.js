// Past flood lines (world/highwater.js) on the page: the "Past flood lines" switch (in More, and in Display settings
// for the full view; off in the simple view and on in the full one until chosen, then remembered; a visit to a wall's
// lines from the building card shows them whatever the switch says), the playing flood handed to the shader each frame, and one label per
// flood on the nearest wall in view that carries its line ("1974: 2.38 m above the ground here", from the model's ground
// in front of the wall, as the building card measures water at a door), placed as the map
// labels are (ui/labels.js): an HTML tag projected each frame onto a point in the scene.
import * as THREE from "three/webgpu";
import { camera } from "../render/engine.js";
import { S, KIND } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { W } from "../world/layout.js";
import { city } from "../world/city.js";
import { standAt } from "../world/kerb.js";
import { fieldTex } from "../water/field.js";
import { walker } from "../camera/walk.js";
import * as HW from "../world/highwater.js";
import { FLOODS, wallLine, OUT, highwater, uLines, playHighwater, reachedAt } from "../world/highwater.js";
import { app } from "./panels.js";
import { underCard } from "./clear.js";

const KEY = "flood-a-street:floodLines";          // the project's old prefix, as the other saved choices
const $ = id => document.getElementById(id);
const STEP = 2, BUCKET = 20;                      // m between wall points; grid for finding them
const RANGE_WALK = 70, RANGE_MAP = 250;           // labels only for walls this close to the camera
let on = true, visit = false, layer = null, tags = [], pts = null, grid = null, roofY = null, builtFor = null, clock = 0;
const v = new THREE.Vector3();

function setOn(x, keep = true) {
  on = x; uLines.value = on || visit ? 1 : 0;
  for (const id of ["sLines", "linesChk"]) { const el = $(id); if (el) el.checked = x; }
  if (keep) try { localStorage.setItem(KEY, x ? "1" : "0"); } catch { /* private mode */ }
}

export function visitLines(x) { visit = x; uLines.value = on || visit ? 1 : 0; }

export function initFloodLines() {
  if (import.meta.env.DEV) window.__lines = HW;   // console checks
  if (import.meta.env.DEV) window.__lineWalls = () => { if (builtFor !== city.data) build(); return pts; };
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch { /* private mode */ }
  setOn(saved ? saved === "1" : !document.body.classList.contains("simple"), false);
  for (const id of ["sLines", "linesChk"]) $(id)?.addEventListener("change", e => setOn(e.target.checked));
  layer = document.createElement("div");
  layer.className = "fl-labels"; layer.setAttribute("aria-hidden", "true");
  $("view").after(layer);
  tags = FLOODS.map(f => {
    const el = document.createElement("span");
    el.className = "fl-lbl";
    el.innerHTML = `<b>${f.year}:</b> <span></span> above the ground<small>the model's highest water here</small>`;
    el.hidden = true;
    layer.append(el);
    return { el, txt: el.querySelector("span"), at: null, w: 0, h: 0 };
  });
}

// Points every 2 m along every wall drawn from the ground (outer rings of outlines, not raised parts or canopies),
// with the outward normal, bucketed; and the drawn roof's height per model cell, to tell when a wall is hidden.
function build() {
  builtFor = city.data; pts = null; grid = new Map(); roofY = null;
  if (!city.data) return;
  const { meta, buildings } = city.data, ox = meta.width / 2, oz = meta.height / 2, out = [];
  buildings.forEach(b => {
    if (b.hidden || b.open || (b.mh || 0) > 2) return;
    for (const r of b.rings.slice(0, b.n || 1)) {
      let area = 0;
      for (let i = 0, m = r.length / 2; i < m; i++) { const j = (i + 1) % m; area += r[i * 2] * r[j * 2 + 1] - r[j * 2] * r[i * 2 + 1]; }
      const sgn = area > 0 ? 1 : -1;
      for (let i = 0, m = r.length / 2; i < m; i++) {
        const j = (i + 1) % m, x0 = r[i * 2], y0 = r[i * 2 + 1], x1 = r[j * 2], y1 = r[j * 2 + 1], L = Math.hypot(x1 - x0, y1 - y0);
        if (L < 1) continue;
        // outward: the ring's right for a positive (in x east, y south) area, left otherwise
        const nx = (y1 - y0) / L * sgn, ny = -(x1 - x0) / L * sgn;
        for (let s = STEP / 2; s < L; s += STEP) out.push(x0 + (x1 - x0) * s / L - ox, y0 + (y1 - y0) * s / L - oz, nx, ny);
      }
    }
  });
  pts = Float32Array.from(out);
  for (let i = 0; i < pts.length; i += 4) {
    const key = Math.floor(pts[i] / BUCKET) + "," + Math.floor(pts[i + 1] / BUCKET);
    let a = grid.get(key); if (!a) grid.set(key, a = []); a.push(i);
  }
  roofY = new Float32Array(S.NX * S.NY).fill(-Infinity);
  for (const hs of S.houses || []) {
    const b = buildings[hs.b]; if (!b) continue;
    const y = (b.base || 0) * W.vex + Math.max(b.h || 0, b.top || 0);
    for (const c of hs.cells) roofY[c] = Math.max(roofY[c], y);
  }
}

// Whether a building stands between the camera and point (x, y, z): the ray marched every 2.5 m over the drawn roofs.
function hidden(x, y, z) {
  const c0 = camera.position, dx = x - c0.x, dy = y - c0.y, dz = z - c0.z, L = Math.hypot(dx, dy, dz), n = Math.floor((L - 3) / 2.5);
  for (let k = 1; k <= n; k++) {
    const t = k * 2.5 / L, px = c0.x + dx * t, pz = c0.z + dz * t;
    const i = Math.round(px / S.DX + (S.NX - 1) / 2), j = Math.round(pz / S.DX + (S.NY - 1) / 2);
    if (i < 0 || j < 0 || i >= S.NX || j >= S.NY) continue;
    if (roofY[j * S.NX + i] > c0.y + dy * t) return true;
  }
  return false;
}
// The water drawn now at (x, z), m (the field's surface, nearest cell; beside water its level, else under the ground).
function waterAt(x, z) {
  const d = fieldTex?.image.data; if (!d) return -Infinity;
  const i = Math.round(x / S.DX + (S.NX - 1) / 2), j = Math.round(z / S.DX + (S.NY - 1) / 2);
  if (i < 0 || j < 0 || i >= S.NX || j >= S.NY) return -Infinity;
  return d[(j * S.NX + i) * 4];
}

// The playing flood: a real flood's recording, or the live model running on from one.
function playing() {
  if (S.scene !== "cbd" || !app.replay) return { play: -1 };
  const r = sim.recording, key = r ? (r.header.scenario ? "" : String(r.header.event)) : app.replayKey;
  const play = FLOODS.findIndex(f => f.key === key);
  if (play < 0) return { play: -1 };
  if (!r) return { play, live: true };
  return { play, run: sim.recordedPeak(), frame: Math.floor(sim.playTime / r.header.step), pastPeak: sim.playTime >= r.header.peak, since: (sim.playTime - r.header.peak) / 3600 };
}

export function updateFloodLines(dt) {
  if (!layer) return;
  const pl = playing();
  playHighwater(sim.dry ? -1 : pl.play, pl.run, pl.frame, pl.pastPeak, pl.live, pl.since);
  const walking = document.body.classList.contains("walking");
  const show = (on || visit) && S.scene === "cbd" && highwater.ready && !document.body.classList.contains("loading") && (walking || !document.body.classList.contains("story"));
  layer.hidden = !show;
  if (!show) return;
  if (builtFor !== city.data) build();
  if (!pts) { layer.hidden = true; return; }
  clock -= dt;
  if (clock <= 0) { clock = 0.25; choose(walking, pl); }
  place();
}

// Each flood's label on the nearest wall point in view, facing the camera and not behind a building, whose line shows.
function choose(walking, pl) {
  const cam = camera.position, R = walking ? RANGE_WALK : RANGE_MAP, near = [], lim = walking ? { x: 0.8, y: 0.5 } : { x: 0.55, y: 0.4 };
  const bi0 = Math.floor((cam.x - R) / BUCKET), bi1 = Math.floor((cam.x + R) / BUCKET), bj0 = Math.floor((cam.z - R) / BUCKET), bj1 = Math.floor((cam.z + R) / BUCKET);
  for (let bi = bi0; bi <= bi1; bi++) for (let bj = bj0; bj <= bj1; bj++) {
    const a = grid.get(bi + "," + bj); if (!a) continue;
    for (const i of a) {
      const x = pts[i], z = pts[i + 1], dx = cam.x - x, dz = cam.z - z, d2 = dx * dx + dz * dz;
      if (d2 > R * R || dx * pts[i + 2] + dz * pts[i + 3] <= 0.15 * Math.sqrt(d2)) continue;   // too far, or facing away
      near.push(d2, i);
    }
  }
  const order = [];
  for (let k = 0; k < near.length; k += 2) order.push(k);
  order.sort((a, b) => near[a] - near[b]);
  const want = new Set(FLOODS.map((_, k) => k)), found = [];
  let tries = 0;
  for (const o of order) {
    if (!want.size || ++tries > 3000) break;
    const i = near[o + 1], x = pts[i], z = pts[i + 1], nx = pts[i + 2], nz = pts[i + 3];
    let street = null;
    for (const k of want) {
      const la = wallLine(k, x, z, nx, nz);
      if (!la || la.carry < 0.65) continue;
      street ??= Math.max(standAt(x + nx * 0.4, z + nz * 0.4), standAt(x + nx * 1.5, z + nz * 1.5)) + 0.03;
      const y = la.level * W.vex;
      if (y < street + 0.04) continue;
      const cur = waterAt(x + nx * 2, z + nz * 2);
      if (k === pl.play) { if (pl.live || la.level - cur < 0.06 || !reachedAt(x + nx * OUT, z + nz * OUT)) continue; }
      else if (la.level - cur < 0.03) continue;
      v.set(x, y, z).project(camera);
      if (v.z > 1 || Math.abs(v.x) > lim.x || v.y < -lim.y || v.y > 0.7) continue;   // clear of the screen's edges, where the cards sit
      if (hidden(x + nx * 0.3, y, z + nz * 0.3)) continue;
      found[k] = { x: x + nx * 0.05, y, z: z + nz * 0.05, above: la.ground != null ? la.level - la.ground : (y - (street - 0.03)) / W.vex };
      want.delete(k);
    }
  }
  tags.forEach((t, k) => {
    t.at = found[k] || null;
    if (t.at) t.txt.textContent = `${t.at.above.toFixed(2)} m`;
  });
}

function place() {
  const W2 = layer.clientWidth, H2 = layer.clientHeight, boxes = [];
  // highest line first, so a lower one steps down out of its way
  const order = tags.map((t, k) => k).filter(k => tags[k].at).sort((a, b) => tags[b].at.y - tags[a].at.y);
  for (const t of tags) if (!t.at) t.el.hidden = true;
  for (const k of order) {
    const t = tags[k];
    v.set(t.at.x, t.at.y, t.at.z).project(camera);
    if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) { t.el.hidden = true; continue; }
    if (t.el.hidden) { t.el.hidden = false; t.w = t.el.offsetWidth; t.h = t.el.offsetHeight; }
    // The label's tick points at the wall from 6 px in; near the screen's right edge (a phone) the label slides left
    // to stay on screen and its tick moves along it to keep pointing at the same spot.
    const ax = (v.x + 1) / 2 * W2, x = Math.max(4, Math.min(ax - 6, W2 - t.w - 4));
    let y = (1 - v.y) / 2 * H2 - t.h - 4;
    for (const b of boxes) if (x < b[2] && x + t.w > b[0] && y < b[3] && y + t.h > b[1]) y = b[3] + 2;
    const r = layer.getBoundingClientRect(), X = x + r.left, Y = y + r.top;
    if (underCard(X, Y, X + t.w, Y + t.h, 0)) { t.el.hidden = true; continue; }
    boxes.push([x, y, x + t.w, y + t.h]);
    t.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    t.el.style.setProperty("--tick", `${Math.round(Math.max(3, Math.min(t.w - 4, ax - x)))}px`);
  }
}
