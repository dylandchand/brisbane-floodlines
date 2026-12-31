// Map labels for the CBD, as HTML tags pinned to points in the scene: suburbs, parks and squares, and streets
// (places.json, ui/places.js), the tallest named towers (OpenStreetMap names) and the river bridges. Each
// appears as the camera comes within its range; where two would overlap, the more prominent one wins
// (suburbs, then bridges, big parks, towers by height, small parks, then streets by class). Street names lie
// along their street, turned to match it on screen, and are left out where a building hides that street. A name that would stand half behind a card is left out. Hidden in walk mode and on the sample suburb.
import * as THREE from "three/webgpu";
import { camera } from "../render/engine.js";
import { S } from "../sim/solver.js";
import { behindRoof } from "../water/standin.js";
import { W, groundAt } from "../world/layout.js";
import { places, midpoint } from "./places.js";
import { city } from "../world/city.js";
import { bridgeLabels } from "../world/bridges.js";
import { uNight } from "../render/sky.js";
import { cardRects } from "./clear.js";

const TOWER_MIN = 100, TOWER_RANGE = 800, BRIDGE_RANGE = 1700;   // the opening view stands ~1300 m off
const STREET_RANGE = 900, STREET_EVERY = 260;                      // a label per 260 m of street
let layer, items = [], builtFor = null;
const v = new THREE.Vector3(), v2 = new THREE.Vector3();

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
  const P = places();
  if (P) {
    const at = (x, y, up) => [x - ox, groundAt(x - ox, y - oz) + up, y - oz];
    for (const s of P.suburbs) items.push({ name: s.n, kind: "suburb", rank: 3000, range: 4000, p: at(s.x, s.y, 30) });
    for (const a of P.areas) {
      if (a.ha < 0.5 && a.k !== "area") continue;
      items.push({ name: a.n, kind: a.k === "area" ? "area" : "park", rank: a.ha >= 5 ? 600 + a.ha : 60 + a.ha, range: a.ha >= 5 ? 2400 : a.k === "area" ? 1400 : 900, p: at(a.x, a.y, 6) });
    }
    for (const s of P.streets) {
      const n = Math.max(1, Math.floor(s.len / STREET_EVERY));
      for (let k = 0; k < n; k++) {
        const [x, y, ang] = midpoint(s.p, (k + 0.5) / n), dx = Math.cos(ang) * 12, dy = Math.sin(ang) * 12;
        items.push({ name: s.n, kind: "street", rank: 20 + s.r * 5 + s.len / 1e4, range: STREET_RANGE, p: at(x, y, 1.5), q: at(x + dx, y + dy, 1.5) });
      }
    }
  }
  items.sort((a, b) => b.rank - a.rank);
  for (const it of items) {
    it.el = document.createElement("span");
    it.el.className = "lbl " + it.kind; it.el.textContent = it.name;
    layer.append(it.el);
    it.w = 0;
  }
}

const AGAIN = 460, AIR = 16;                      // px between a street's own names (a little less once shown, so they don't blink), and round a suburb's
export function updateLabels() {
  if (!layer) return;
  const on = S.scene === "cbd" && !document.body.classList.contains("walking");
  layer.hidden = !on;
  if (!on) return;
  if (builtFor !== city.data) build();
  layer.classList.toggle("night", uNight.value > 0.5);   // light letters with dark halos after dark, in either theme
  const seen = new Map(), W2 = layer.clientWidth, H2 = layer.clientHeight, placed = cardRects().map(r => [r.left - 4, r.top - 4, r.right + 4, r.bottom + 4]);   // the page's cards come first
  for (const it of items) {
    v.set(it.p[0], it.p[1], it.p[2]);
    const d = v.distanceTo(camera.position);
    v.project(camera);
    let show = d < it.range && v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1;
    // A street's name goes where the street is seen: laid over the tower in front of it, it read as the tower's own.
    // (So does a bridge's or a park's: with the map tilted low the towers in front wore them.)
    if (show && (it.q || it.kind === "bridge" || it.kind === "park") && behindRoof(it.p, camera.position)) show = false;
    let x = 0, y = 0, rot = 0;
    if (show) {
      if (!it.w) { it.el.style.display = ""; it.w = it.el.offsetWidth; it.h = it.el.offsetHeight; }
      x = (v.x + 1) / 2 * W2; y = (1 - v.y) / 2 * H2;
      let box;
      if (it.q) {                                    // a street: centred on its line, turned along it
        v2.set(it.q[0], it.q[1], it.q[2]).project(camera);
        rot = Math.atan2((1 - v2.y) / 2 * H2 - y, (v2.x + 1) / 2 * W2 - x);
        if (rot > Math.PI / 2) rot -= Math.PI; else if (rot < -Math.PI / 2) rot += Math.PI;
        const c = Math.abs(Math.cos(rot)), s = Math.abs(Math.sin(rot)), hw = (it.w * c + it.h * s) / 2 + 2, hh = (it.w * s + it.h * c) / 2 + 2;
        box = [x - hw, y - hh, x + hw, y + hh];
      } else if (it.kind === "suburb" || it.kind === "area" || it.kind === "park") { const m = it.kind === "park" ? 4 : AIR; box = [x - it.w / 2 - m, y - it.h / 2 - m, x + it.w / 2 + m, y + it.h / 2 + m]; }
      else box = [x - it.w / 2 - 4, y - it.h - 8, x + it.w / 2 + 4, y];
      show = box[0] >= 0 && box[2] <= W2 && box[1] >= 0 && box[3] <= H2 && !placed.some(o => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1]);
      // A long street has its name along it several times over: once in any one part of the screen is enough.
      if (show && it.q) { const l = seen.get(it.name) || [], apart = it.on ? AGAIN * 0.85 : AGAIN; show = !l.some(o => Math.hypot(o[0] - x, o[1] - y) < apart); if (show) seen.set(it.name, [...l, [x, y]]); }
      if (show) placed.push(box);
    }
    it.el.style.display = show ? "" : "none"; it.on = show;
    if (!show) continue;
    if (it.q) it.el.style.transform = `translate(${x - it.w / 2}px, ${y - it.h / 2}px) rotate(${rot}rad)`;
    else if (it.kind === "suburb" || it.kind === "area" || it.kind === "park") it.el.style.transform = `translate(${x - it.w / 2}px, ${y - it.h / 2}px)`;
    else it.el.style.transform = `translate(${x - it.w / 2}px, ${y - it.h - 6}px)`;
  }
}
