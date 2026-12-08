// Landmark labels for the CBD: the tallest named towers (OpenStreetMap names) and the river bridges, as HTML
// tags pinned to points in the scene. They appear as the camera comes within range; where two would overlap,
// the more prominent one wins (taller tower, then bridges). Hidden in walk mode and on the sample suburb.
import * as THREE from "three/webgpu";
import { camera } from "../render/engine.js";
import { S } from "../sim/solver.js";
import { W } from "../world/layout.js";
import { city } from "../world/city.js";
import { bridgeLabels } from "../world/bridges.js";

const TOWER_MIN = 100, TOWER_RANGE = 800, BRIDGE_RANGE = 1700;   // the default view stands ~1300 m off
let layer, items = [], builtFor = null;
const v = new THREE.Vector3();

export function initLabels() {
  layer = document.createElement("div");
  layer.className = "labels"; layer.setAttribute("aria-hidden", "true");
  document.getElementById("view").after(layer);
}

function build() {
  layer.replaceChildren(); items = [];
  builtFor = city.data;
  if (!city.data) return;
  const { meta, buildings } = city.data, ox = meta.width / 2, oz = meta.height / 2, byName = new Map();
  for (const b of buildings) {
    if (b.hidden || !b.name || b.h < TOWER_MIN) continue;
    if ((byName.get(b.name)?.h || 0) >= b.h) continue;
    const r = b.rings[0]; let x = 0, y = 0;
    for (let k = 0; k < r.length; k += 2) { x += r[k]; y += r[k + 1]; }
    x /= r.length / 2; y /= r.length / 2;
    byName.set(b.name, { h: b.h, x: x - ox, z: y - oz, base: b.base });
  }
  for (const [name, t] of byName) items.push({ name, kind: "tower", rank: t.h, range: TOWER_RANGE, p: [t.x, t.base * W.vex + t.h + 3, t.z] });
  for (const b of bridgeLabels) items.push({ name: b.name, kind: "bridge", rank: 1000, range: BRIDGE_RANGE, p: [b.x, b.y, b.z] });
  items.sort((a, b) => b.rank - a.rank);
  for (const it of items) {
    it.el = document.createElement("span");
    it.el.className = "lbl " + it.kind; it.el.textContent = it.name;
    layer.append(it.el);
    it.w = 0;
  }
}

export function updateLabels() {
  if (!layer) return;
  const on = S.scene === "cbd" && !document.body.classList.contains("walking");
  layer.hidden = !on;
  if (!on) return;
  if (builtFor !== city.data) build();
  const W2 = layer.clientWidth, H2 = layer.clientHeight, placed = [];
  for (const it of items) {
    v.set(it.p[0], it.p[1], it.p[2]);
    const d = v.distanceTo(camera.position);
    v.project(camera);
    let show = d < it.range && v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1;
    let x = 0, y = 0;
    if (show) {
      if (!it.w) { it.el.style.display = ""; it.w = it.el.offsetWidth; it.h = it.el.offsetHeight; }
      x = (v.x + 1) / 2 * W2; y = (1 - v.y) / 2 * H2;
      const box = [x - it.w / 2 - 4, y - it.h - 8, x + it.w / 2 + 4, y];
      show = box[0] >= 0 && box[2] <= W2 && box[1] >= 0 && !placed.some(o => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1]);
      if (show) placed.push(box);
    }
    it.el.style.display = show ? "" : "none";
    if (show) it.el.style.transform = `translate(${x - it.w / 2}px, ${y - it.h - 6}px)`;
  }
}
