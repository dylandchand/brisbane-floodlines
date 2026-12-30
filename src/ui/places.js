// Places on the CBD tile (public/data/cbd/places.json, built by tools/cbd/places.mjs from OpenStreetMap):
// suburbs, parks and squares, and named streets. They label the map (labels.js), name the street beside a
// tapped spot (inspect.js), and fill "Find a place": pick one and the camera flies there and opens the
// inspect card on it, so the question "what happened here?" is two clicks away. Addresses and named
// buildings (addresses.json) join the list once something is typed.
import * as THREE from "three/webgpu";
import { S, KIND } from "../sim/solver.js";
import { DEPTH } from "../sim/replay.js";
import { camera, controls } from "../render/engine.js";
import { orbitPose } from "../camera/tour.js";
import { W, gridI, gridJ, groundCell } from "../world/layout.js";
import { flyToView } from "./arrival.js";
import { houseAt } from "../world/index.js";
import { deckOver } from "../world/bridges.js";
import { playingKey, REAL, WET } from "./answer.js";
import { spotPeaks } from "./spots.js";

const $ = id => document.getElementById(id);
let data = null, ox = 0, oz = 0, list = [], addrs = [], onPick = null;

// Called with places.json (or null) and the tile's size when the CBD loads.
export function setPlaces(p, meta) {
  data = p; ox = meta ? meta.width / 2 : 0; oz = meta ? meta.height / 2 : 0;
  list = [];
  if (p) {
    for (const s of p.suburbs) list.push({ n: s.n, k: "Suburb", x: s.x - ox, z: s.y - oz, d: 700 });
    for (const a of p.areas) list.push({ n: a.n, k: a.k === "park" ? "Park" : a.k === "square" ? "Square" : "Area", x: a.x - ox, z: a.y - oz, d: a.ha > 10 ? 600 : 380, r: a.ha });
    const seen = new Map();                        // one entry per street: the middle of its longest run
    for (const s of p.streets) if (!seen.has(s.n) || seen.get(s.n).len < s.len) seen.set(s.n, s);
    for (const s of seen.values()) { const [x, y] = midpoint(s.p); list.push({ n: s.n, k: "Street", x: x - ox, z: y - oz, d: 380, r: s.r }); }
  }
  drawList();
}
// addresses.json ({ addresses: [[label, x, y], ...] } in local metres), or null.
export function setAddresses(a) {
  addrs = (a?.addresses || []).map(([n, x, y]) => ({ n, k: /^\d/.test(n) ? "Address" : "Building", x: x - ox, z: y - oz, d: 260, addr: true, key: words(n).join(" ") }));
  drawList();
}
// A search in words: lower case, common street abbreviations spelled out, so "123 eagle st" finds
// "Riverside Centre, 123 Eagle Street".
const ABBR = { st: "street", rd: "road", tce: "terrace", ave: "avenue", av: "avenue", pde: "parade", pl: "place", hwy: "highway", ln: "lane", dr: "drive", cres: "crescent", bvd: "boulevard", blvd: "boulevard", sq: "square", mt: "mount" };
function words(s) { return s.toLowerCase().replace(/[^\p{L}\p{N}\s/-]/gu, " ").split(/\s+/).filter(Boolean).map(w => ABBR[w] || w); }
export const places = () => (S.scene === "cbd" ? data : null);
export const placeOrigin = () => [ox, oz];

// The point halfway along a polyline [x, y, ...], and the direction there (radians, in local metres).
export function midpoint(p, at = 0.5) {
  let L = 0;
  for (let k = 2; k < p.length; k += 2) L += Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]);
  let want = L * at;
  for (let k = 2; k < p.length; k += 2) {
    const l = Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]);
    if (want <= l || k === p.length - 2) {
      const f = l ? Math.min(1, want / l) : 0;
      return [p[k - 2] + (p[k] - p[k - 2]) * f, p[k - 1] + (p[k + 1] - p[k - 1]) * f, Math.atan2(p[k + 1] - p[k - 1], p[k] - p[k - 2]), L];
    }
    want -= l;
  }
  return [p[0], p[1], 0, 0];
}

// The named street nearest a world point, within `max` metres of its centreline, or null.
export function streetNear(x, z, max = 30, but = null) {
  if (!places()) return null;
  const px = x + ox, py = z + oz;
  let best = null, bd = max * max;
  for (const s of data.streets) {
    if (s.n === but) continue;
    const p = s.p;
    for (let k = 2; k < p.length; k += 2) {
      const ax = p[k - 2], ay = p[k - 1], dx = p[k] - ax, dy = p[k + 1] - ay, L2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)), d = (ax + t * dx - px) ** 2 + (ay + t * dy - py) ** 2;
      if (d < bd) { bd = d; best = s.n; }
    }
  }
  return best;
}

// A whole street, every 5 m along its middle: where recording `key` had it deepest and how much of it got wet:
// { d (m), c, x, z, dir (radians), wet (0 … 1) }, or null where nothing is known. Left out: the river and what
// runs on a deck, where the ground's water is not the street's.
export function streetReach(name, key) {
  const pk = places() && key ? spotPeaks(key) : null;
  if (!pk) return null;
  let best = null, n = 0, wet = 0;
  for (const s of data.streets) if (s.n === name) for (let k = 2; k < s.p.length; k += 2) {
    const [ax, ay, bx, by] = s.p.slice(k - 2, k + 2), L = Math.hypot(bx - ax, by - ay), m = Math.max(1, Math.round(L / 5));
    for (let q = 0; q < m; q++) {
      const x = ax + (bx - ax) * (q + 0.5) / m - ox, z = ay + (by - ay) * (q + 0.5) / m - oz, i = Math.round(gridI(x)), j = Math.round(gridJ(z)), c = j * S.NX + i;
      if (i < 0 || j < 0 || i >= S.NX || j >= S.NY || S.kind[c] === KIND.CHANNEL || deckOver(x, z) < Infinity) continue;
      const d = DEPTH[pk[c]];
      n++; if (d >= WET) wet++;
      if (!best || d > best.d) best = { d, c, x, z, dir: Math.atan2(by - ay, bx - ax) };
    }
  }
  return best && { ...best, wet: wet / n };
}
// The card's line about it: which point this is, and how far along the street the water came.
const SHARE = [[0.97, "All of the street got wet."], [0.85, "Nearly all of the street got wet."], [0.6, "Most of the street got wet."], [0.4, "About half of the street got wet."], [0.28, "About a third of the street got wet."], [0.18, "About a quarter of the street got wet."], [0.07, "A small part of the street got wet; the rest stayed dry."], [0, "Only this part of the street got wet."]];
function streetLine(name, c, x, z) {
  const r = streetReach(name, playingKey());
  if (!r) return "Street";
  if (r.d < WET) return "The whole street stayed dry in this flood.";
  const by = streetNear(x, z, 60, name);
  return `${r.c === c ? `Its deepest point${by ? `, near ${by}` : ""}. ` : by ? `Near ${by}. ` : ""}${SHARE.find(q => r.wet >= q[0])[1]}`;
}

// The nearest park, square or named area within `max` metres (by its label point), or the nearest suburb.
export function placeNear(x, z, max = 350) {
  if (!places()) return null;
  const px = x + ox, py = z + oz;
  let best = null, bd = max * max;
  for (const a of data.areas) { const d = (a.x - px) ** 2 + (a.y - py) ** 2; if (d < bd) { bd = d; best = a.n; } }
  if (best) return "near " + best;
  let sub = null; bd = Infinity;
  for (const s of data.suburbs) { const d = (s.x - px) ** 2 + (s.y - py) ** 2; if (d < bd) { bd = d; sub = s.n; } }
  return sub;
}

// ---------- Find a place ----------
export function initPlaces(pick) {
  onPick = pick;
  $("placesBtn").addEventListener("click", () => openPlaces($("places").hidden));
  $("sPlaces").addEventListener("click", () => openPlaces(true));
  $("placesClose").addEventListener("click", () => openPlaces(false));
  $("placeQ").addEventListener("input", drawList);
  $("placeQ").addEventListener("keydown", e => {
    if (e.key === "Enter") { const b = $("placeList").querySelector("button"); if (b) b.click(); }
    if (e.key === "Escape") openPlaces(false);
  });
}

export function openPlaces(on) {
  $("places").hidden = !on;
  $("placesBtn").setAttribute("aria-expanded", String(on));
  if (on) {
    $("navHelp").hidden = true;
    $("placeQ").value = ""; drawList();
    if (matchMedia("(pointer: fine)").matches) $("placeQ").focus();
  }
}

const ORDER = ["Suburb", "Area", "Park", "Square", "Street", "Building", "Address"];
function drawList() {
  const ul = $("placeList"); if (!ul) return;
  ul.replaceChildren();
  const q = $("placeQ").value.trim().toLowerCase(), qw = words(q);
  // every word typed must start a word of the name (or, for a number, match it whole: "12" isn't "120")
  const hit = key => qw.every(w => (" " + key).includes(" " + w) && (!/^\d+$/.test(w) || new RegExp(`(^| )${w}( |$)`).test(key)));
  const named = list.filter(p => !q || p.n.toLowerCase().includes(q) || hit(words(p.n).join(" ")));
  const found = q && S.scene === "cbd" ? addrs.filter(p => hit(p.key)) : [];
  // the name as typed first (at its start, then anywhere), then word matches; places before addresses
  const rank = p => { const n = p.n.toLowerCase(); return (n.startsWith(q) ? 0 : n.includes(q) ? 2 : 4) + (p.addr ? 1 : 0); };
  const shown = [...named, ...found]
    .sort((a, b) => (q ? rank(a) - rank(b) : 0) || ORDER.indexOf(a.k) - ORDER.indexOf(b.k) || (b.r || 0) - (a.r || 0) || a.n.localeCompare(b.n, "en", { numeric: true }));
  for (const p of shown.slice(0, q ? 40 : 60)) {
    const li = document.createElement("li"), b = document.createElement("button");
    b.innerHTML = `<span></span><small>${p.k}</small>`;
    b.firstChild.textContent = p.n;
    b.addEventListener("click", () => go(p));
    li.append(b); ul.append(li);
  }
  if (!shown.length) {
    const li = document.createElement("li"); li.className = "none";
    li.innerHTML = S.scene === "cbd" ? `Nothing by that name here. This map covers the city centre and South Brisbane. <a href="https://fam.brisbane.qld.gov.au/" target="_blank" rel="noopener">Council's Flood Awareness Map</a> covers all of Brisbane.` : "Places are listed for the Brisbane CBD.";
    ul.append(li);
  }
}

// Fly there, keeping the way the camera faces now, and open the inspect card on the spot.
function go(p) {
  openPlaces(false);
  // a street: its deepest point in the flood on screen, or in whichever flood reached it, seen along the street
  let along = null;
  if (p.k === "Street") {
    const r = [playingKey(), ...REAL].map(key => streetReach(p.n, key)).find(r => r?.d >= WET);
    if (r) { along = r.dir; p = { ...p, x: r.x, z: r.z, d: 300 }; }
    const { n, x, z } = p, c = Math.round(gridJ(z)) * S.NX + Math.round(gridI(x));
    p = { ...p, k: () => streetLine(n, c, x, z) };
  }
  const i = Math.max(0, Math.min(S.NX - 1, Math.round(gridI(p.x)))), j = Math.max(0, Math.min(S.NY - 1, Math.round(gridJ(p.z))));
  const target = new THREE.Vector3(p.x, groundCell(j * S.NX + i) * W.vex, p.z);
  const off = camera.position.clone().sub(controls.target);
  let az = Math.atan2(off.x, off.z);
  if (along !== null) {                              // from whichever end is nearer to where the camera stands now
    const a = Math.atan2(Math.cos(along), Math.sin(along));
    az = Math.cos(a - az) >= 0 ? a : a + Math.PI;
  }
  flyToView(orbitPose(target, THREE.MathUtils.radToDeg(az), along === null ? 42 : 56, p.d));
  // an address or a named building: the building it stands on, or the nearest within 10 m (an address point
  // on the footpath), so the card speaks of the water at its door
  let house = null;
  if (p.addr) for (let r = 0; r <= 2 && !house; r++) for (let dj = -r; dj <= r && !house; dj++) for (let di = -r; di <= r && !house; di++) {
    const ii = i + di, jj = j + dj;
    if (ii >= 0 && jj >= 0 && ii < S.NX && jj < S.NY) house = houseAt(jj * S.NX + ii);
  }
  onPick?.({ i, j, x: p.x, z: p.z, title: p.n, kind: house ? null : p.k, house });
}
