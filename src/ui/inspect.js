// Tap to inspect: a tap (not a drag) on the map moves the magenta pin there and opens a card about that spot,
// kept up to date as the flood plays: the water there now in plain words, the deepest it has been so far,
// the ground against the river, and whether Brisbane City Council mapped it under water in 2022, 2011 and
// 1974. A tap on a building speaks of the water at its door. The card stands beside the pin and follows it
// as the camera moves; on a phone it sits at the top of the map. It ends with what it isn't: a property report.
import * as THREE from "three/webgpu";
import { S, houseWet, riverLevel } from "../sim/solver.js";
import { camera } from "../render/engine.js";
import { W, cellX, cellZ, groundCell } from "../world/layout.js";
import { setProbe, app } from "./panels.js";
import { peakAt } from "./scorecard.js";
import { streetNear, placeNear } from "./places.js";
import { spotFlood, hasSpots, onSpotsLoaded } from "./spots.js";
import { takeSharedBuilding } from "./share.js";
import { drawChart, runsLine } from "./doorchart.js";
import { shareBuilding } from "./sharecard.js";
import { SCENARIOS } from "../sim/terrain.js";
import { walkAt } from "./walkhud.js";
import { watchHere, linesHere, canWatch, hasLines } from "./watch.js";
import { city } from "../world/city.js";
import * as world from "../world/index.js";
import { esc } from "./esc.js";
import { depthWords, meaning, speedAt } from "./depth.js";

const $ = id => document.getElementById(id);
const v = new THREE.Vector3();
let spot = null, clock = 0, card = null, w = 0, h = 0;

const BITS = [[2022, 1], [2011, 2], [1974, 4]];
const m2 = x => x.toFixed(2) + " m";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const when = ms => { const d = new Date(ms + 10 * 3600e3); return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };

// Depth in words, for a standing adult, and what it means (depth.js, shared with the walk, the tag and the story).
export { depthWords };
const means = (d, v) => { const m = meaning(d, v); return m ? ` <span class="mean">${m}</span>` : ""; };

export function initInspect() {
  card = $("inspect");
  $("inClose").addEventListener("click", closeInspect);
  $("inWalk").addEventListener("click", () => {
    if (!spot) return;
    const off = camera.position.clone().sub(v.set(cellX(spot.i), 0, cellZ(spot.j)));
    const yaw = Math.atan2(-off.x, -off.z);               // face the way the camera was looking
    const at = spot.door ?? spot;
    closeInspect();
    walkAt(cellX(at.i), cellZ(at.j), yaw);
  });
  // On foot at the door: watch this flood come up to it, or see the past floods' lines on its walls (ui/watch.js).
  $("inWatch").addEventListener("click", () => { const s = spot; if (!s?.house) return; closeInspect(); watchHere(s.house, s.door); });
  $("inLines").addEventListener("click", () => { const s = spot; if (!s?.house) return; closeInspect(); linesHere(s.house, s.door); });
  // A picture of this building's floods to send on (ui/sharecard.js).
  $("inShare").addEventListener("click", () => { if (spot) shareBuilding(spot, $("inShare")); });
  addEventListener("keydown", e => { if (e.key === "Escape" && spot && $("drawer").hidden) closeInspect(); });
  world.rebuilds.addEventListener("before", closeInspect);
  // A shared link to a building (ui/sharecard.js) opens its card once every flood's figures are in.
  onSpotsLoaded(() => { const b = takeSharedBuilding(); if (b != null && S.scene === "cbd") inspectBuilding(b); });
  if (import.meta.env.DEV) { window.__inspect = inspect; window.__inspectBuilding = inspectBuilding; }   // console checks: open the card on a building
}

// Open the card on what inspectAt (world/index.js) found, or on a place from the list ({ i, j, x, z, title, kind }).
export function inspect(hit) {
  if (!hit) return;
  const hs = hit.house || null;
  let door = null;
  if (hs) {                                          // the pin goes on the open ground at the door nearest the tap
    let bd = Infinity;
    for (const c of hs.ring) {
      const i = c % S.NX, j = (c / S.NX) | 0, d = (cellX(i) - hit.x) ** 2 + (cellZ(j) - hit.z) ** 2;
      if (d < bd) { bd = d; door = { i, j }; }
    }
  }
  spot = { i: hit.i, j: hit.j, x: hit.x, z: hit.z, house: hs, door, title: hit.title || null, kind: hit.kind || null };
  setProbe(door || { i: hit.i, j: hit.j });
  card.hidden = false; w = 0;
  document.body.classList.add("inspecting");
  clock = 0; draw();
}

// Open the card on building k (its index in buildings.json), at its middle.
export function inspectBuilding(k) {
  const hs = S.houses?.find(h => h.b === k);
  if (hs) inspect({ i: hs.i, j: hs.j, x: cellX(hs.i), z: cellZ(hs.j), house: hs });
}

export function closeInspect() { spot = null; if (card) card.hidden = true; document.body.classList.remove("inspecting"); }
export const inspecting = () => !!spot;

function draw() {
  const { NX } = S, hs = spot.house, c = spot.j * NX + spot.i;
  const river = S.kind[c] === 1, cbd = S.scene === "cbd";
  const cells = hs ? hs.ring : [c];
  let now = 0, peak = 0, ground = Infinity, bits = 0, fast = 0;
  for (const k of cells) {
    now = Math.max(now, S.h[k]); if (S.h[k] > 0.02) fast = Math.max(fast, speedAt(k)); peak = Math.max(peak, peakAt(k) ?? S.h[k]);
    ground = Math.min(ground, groundCell(k)); if (S.floods) bits |= S.floods[k];
  }
  const street = streetNear(spot.x, spot.z, hs ? 45 : 30), near = placeNear(spot.x, spot.z);

  // Title and the line under it.
  let title, sub = [];
  if (spot.title) {
    title = spot.title; if (spot.kind) sub.push(spot.kind);
    const b = cbd && hs?.b != null ? spotBuilding(hs.b) : null;   // an address: the building it names
    if (b) sub.push(`${Math.round(b.top ?? b.h)} m tall${b.src === "guess" ? " (height guessed)" : ""}`);
    if (near && !near.endsWith(spot.title)) sub.push(near);
  }
  else if (hs) {
    title = hs.name || (cbd ? "A building" : "A house");
    const b = cbd && hs.b != null ? spotBuilding(hs.b) : null;
    if (b) sub.push(`${Math.round(b.top ?? b.h)} m tall${b.src === "guess" ? " (height guessed)" : ""}`);
    if (street) sub.push("on " + street);
    else if (near) sub.push(near);
  } else if (river) { title = cbd ? "Brisbane River" : "The river"; if (near) sub.push(near); }
  else { title = street || (cbd ? "This spot" : "This spot in the sample suburb"); if (near) sub.push(near); }
  $("inT").textContent = title;
  $("inSub").textContent = sub.join(" · ");
  $("inSub").hidden = !sub.length;

  // The water now.
  if (river) {
    $("inNow").innerHTML = `The river here stands <b>${m2(groundCell(c) + S.h[c])}</b> above sea level.`;
  } else if (hs) {
    const wet = houseWet(hs);
    $("inNow").innerHTML = wet ? `Water at the door: <b>${m2(now)}</b>, ${depthWords(now)}.${means(now, fast)}` : now >= 0.05 ? `A little water near the door (${m2(now)}), not yet over the step.` : "Dry at the door.";
  } else {
    $("inNow").innerHTML = now >= 0.05 ? `<b>${m2(now)}</b> of water here, ${depthWords(now)}.${means(now, fast)}` : "Dry here.";
  }

  // Deepest so far, and the ground against the river.
  const rows = [];
  if (!river) {
    rows.push(["Deepest so far", peak >= 0.05 ? `${m2(peak)}, ${depthWords(peak)}` : "it has stayed dry"]);
    const rv = riverLevel(S.stage, cells[0]), vs = ground - rv;   // the river's surface along its slope, abreast of here
    rows.push([hs ? "Ground at the door" : "Ground", `${m2(ground)} above sea level, ${Math.abs(vs) < 0.05 ? "level with" : `${m2(Math.abs(vs))} ${vs > 0 ? "above" : "below"}`} the river beside it now (${m2(rv)})`]);
  }
  $("inRows").replaceChildren(...rows.flatMap(([k, val]) => { const dt = document.createElement("dt"), dd = document.createElement("dd"); dt.textContent = k; dd.textContent = val; return [dt, dd]; }));

  // Every flood here: the model's deepest water and when it came, from each recording, beside Council's maps.
  const council = cbd && !river && S.floods;
  $("inCouncil").hidden = !council;
  if (council) {
    const model = hasSpots(), playing = app.replay ? app.replayKey : "";
    $("inCouncilT").textContent = hs ? "Every flood at this building" : "Every flood here";
    $("inModelH").textContent = model ? (hs ? "Deepest at the door, in the model" : "Deepest in the model") : "";
    const rows = [...BITS.map(([y, b]) => ({ key: String(y), label: String(y), bit: b })),
      ...SCENARIOS.map(sc => ({ key: sc.key, label: `${sc.year}, sea +${sc.rise} m`, what: true }))];
    let html = "", ranged = false;
    for (const r of rows) {
      const f = model ? spotFlood(r.key, cells) : null;
      if (r.what && !f) continue;                    // a what-if shows only once its recording is in
      const depth = !model ? "" : !f ? "–" : f.peak >= 0.05 ? `${m2(f.peak)}, ${depthWords(f.peak)}${f.first ? `<small>water from ${when(f.first)}</small>` : ""}` : "stayed dry";
      const cm = r.what ? `<span class="cm" title="Council has no map of a what-if">–</span>` : `<span class="cm${bits & r.bit ? " on" : ""}" aria-label="${bits & r.bit ? "mapped under water" : "not mapped"}">${bits & r.bit ? "wet" : "dry"}</span>`;
      const cls = `${r.key === playing ? "now" : ""}${r.what ? " what" : ""}`;
      html += `<tr class="${cls}"><th scope="row">${esc(r.label)}</th><td>${depth}</td><td>${cm}</td></tr>`;
      // The uncertainty runs (2022 and 2011), counted at this door, under the recorded figure (ui/doorchart.js).
      const runs = f && !r.what ? runsLine(r.key, cells, !!hs) : "";
      if (runs) { ranged = true; html += `<tr class="runs ${cls}"><td colspan="3">${runs}</td></tr>`; }
    }
    $("inFloods").innerHTML = html;
    $("inRange").hidden = !ranged;
    drawChart($("inChart"), { id: hs ? hs.b ?? `h${hs.i},${hs.j}` : `c${c}`, cells, door: !!hs });
    // Where this flood's recording is past its peak and the two disagree, say so plainly.
    const yr = app.replay ? app.replayYear : 0, bit = BITS.find(([y]) => y === yr)?.[1], past = app.replay && S.time > app.replay.peak + 1800;
    let odd = "";
    if (bit && past && bits & bit && peak < 0.05) odd = `In ${yr} Council mapped water here, but the model kept it dry. It can't say why: a leaking valve, a drain missing from its records, or ground a little off.`;
    else if (bit && past && !(bits & bit) && peak >= 0.05) odd = `In ${yr} the model put water here where Council's map shows none.`;
    $("inOdd").textContent = odd; $("inOdd").hidden = !odd;
  }
  $("inWalk").hidden = river;
  $("inWatch").hidden = !(cbd && canWatch(hs));
  $("inLines").hidden = !(cbd && hasLines(hs));
  $("inShare").hidden = !(cbd && hs && hasSpots());
  $("inNote").hidden = !cbd;
  w = 0;                                             // measure again: the card's height follows its words
}

const spotBuilding = k => city.data?.buildings[k] || null;

// Once a frame: refresh the words a few times a second and keep the card beside the pin.
export function updateInspect(dt) {
  if (!spot) return;
  if (document.body.classList.contains("walking")) { closeInspect(); return; }
  clock += dt;
  if (clock > 0.25) { clock = 0; draw(); }
  if (innerWidth <= 720) { card.style.transform = ""; return; }   // docked at the top on phones
  const p = app.probe, c = p.j * S.NX + p.i;
  v.set(cellX(p.i), (groundCell(c) + S.h[c]) * W.vex, cellZ(p.j)).project(camera);
  if (!w) { w = card.offsetWidth; h = card.offsetHeight; }
  const host = card.parentElement.getBoundingClientRect();
  let x = (v.x + 1) / 2 * host.width + 18, y = (1 - v.y) / 2 * host.height - h - 18;
  const left = document.body.classList.contains("simple") || !$("panel").classList.contains("folded") ? $("panel").getBoundingClientRect().right + 12 : 12;
  if (v.z > 1) { x = host.width - w - 72; y = 80; }   // behind the camera
  x = Math.max(left, Math.min(host.width - w - 72, x));
  const bar = $("deskBar").getBoundingClientRect(), top = $("deskTop").getBoundingClientRect();   // the simple view's cards
  y = Math.max(12, Math.min((bar.height ? bar.top : host.height) - h - 12, y));
  if (top.height && x < top.right + 8 && y < top.bottom + 8) x = Math.min(host.width - w - 72, top.right + 12);
  const leg = $("legend").getBoundingClientRect();     // keep clear of the legend at the top right
  if (leg.width && x + w > leg.left - 8 && y < leg.bottom + 8) y = Math.min(host.height - h - 12, leg.bottom + 12);
  card.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}
