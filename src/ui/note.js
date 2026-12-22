// A note pinned in the scene while the flood story plays, the way a newspaper graphic labels a building: what the
// place is, and the water at the magenta marker now, on a thin leader line from the marker. Placed each frame;
// the words refresh a few times a second. A stop can name the place itself (`note` in story.js); otherwise the
// nearest street or park says where it is.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { camera } from "../render/engine.js";
import { W, cellX, cellZ, groundCell } from "../world/layout.js";
import { app } from "./panels.js";
import { streetNear, placeNear } from "./places.js";
import { depthWords, meaning, speedAt } from "./depth.js";

const $ = id => document.getElementById(id);
const v = new THREE.Vector3();
let title = null, clock = 1;

// Show the note over the marker with this title (or the place's name when it's empty); null hides it.
export function sceneNote(t) { title = t; clock = 1; if (t === null) $("sceneNote").hidden = true; }

function words() {
  const p = app.probe, c = p.j * S.NX + p.i, d = S.h[c], x = cellX(p.i), z = cellZ(p.j);
  $("snT").textContent = title || streetNear(x, z, 45) || placeNear(x, z) || "Here";
  $("snS").textContent = S.kind[c] === 1 ? "The river" : d < 0.02 ? "Dry here now" : `${d.toFixed(2)} m of water now, ${depthWords(d)}`;
  const m = S.kind[c] === 1 ? "" : meaning(d, speedAt(c));
  $("snM").textContent = m; $("snM").hidden = !m;
}

export function updateNote(dt) {
  const el = $("sceneNote"), b = document.body.classList;
  const show = title !== null && b.contains("story") && (!b.contains("walking") || b.contains("directed")) && !b.contains("inspecting") && S.scene === "cbd";
  if (!show) { el.hidden = true; return; }
  clock += dt;
  if (clock > 0.25) { clock = 0; words(); }
  const p = app.probe, c = p.j * S.NX + p.i;
  v.set(cellX(p.i), (groundCell(c) + S.h[c]) * W.vex, cellZ(p.j)).project(camera);
  const host = el.parentElement.getBoundingClientRect(), tour = $("tour").getBoundingClientRect();
  const px = (v.x + 1) / 2 * host.width, py = (1 - v.y) / 2 * host.height;
  // Off screen, behind the camera or under the story card: no note.
  if (v.z > 1 || px < 8 || px > host.width - 8 || py < 8 || (tour.height && py > tour.top - 6 && px > tour.left - 6 && px < tour.right + 6)) { el.hidden = true; return; }
  el.hidden = false;
  const box = el.lastElementChild, bw = box.offsetWidth, bh = box.offsetHeight;
  // The label stands up and to the right of the marker, or to the left near the right edge, clear of the top.
  const right = px + 40 + bw < host.width - 80;
  const bx = Math.max(8, Math.min(host.width - bw - 8, right ? px + 40 : px - 40 - bw)), by = Math.max(12, py - 70 - bh);
  el.style.transform = `translate(${Math.round(bx)}px, ${Math.round(by)}px)`;
  // The leader runs from the marker to the label's nearer bottom corner.
  const ax = right ? 0 : bw, ay = bh, dx = px - bx - ax, dy = py - by - ay;
  const line = el.firstElementChild;
  line.style.width = `${Math.hypot(dx, dy)}px`;
  line.style.transform = `translate(${ax}px, ${ay}px) rotate(${Math.atan2(dy, dx)}rad)`;
}
