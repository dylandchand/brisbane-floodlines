// Tap to inspect: "how deep did it get here?". A tap (not a drag) on the map moves the magenta pin there and opens a
// card about that spot. The card answers in one look: one large number, the flood on screen's deepest water there with
// its depth in words (ui/answer.js), an adult standing in that water beside the three real floods as bars, all to one
// scale (ui/depthfig.js), and one main button, "Watch the water come" (else "Stand here"). Below the fold of
// "Details", closed at first: the water now and what it means, the ground against the river, the chart through each
// flood and the runs of the model (ui/doorchart.js), and Council's maps. What the card isn't, a property report, stays
// in view with the way to Council's.
//
// A tap on a building speaks of the water at its door. The card stands beside the pin and follows it as the camera
// moves, clear of the other cards; on a phone it sits at the top of the map. The markup is here, the look in
// inspect.css.
import * as THREE from "three/webgpu";
import "./inspect.css";
import { S, riverLevel } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { camera } from "../render/engine.js";
import { W, cellX, cellZ, groundCell } from "../world/layout.js";
import { setProbe, app } from "./panels.js";
import { streetNear, placeNear } from "./places.js";
import { spotFlood, spotRuns, hasSpots, onSpotsLoaded } from "./spots.js";
import { takeSharedBuilding } from "./share.js";
import { drawChart, runsLine } from "./doorchart.js";
import { shareBuilding } from "./sharecard.js";
import { SCENARIOS } from "../sim/terrain.js";
import { walkDoor } from "./walkhud.js";
import { directed } from "../camera/direct.js";
import { watchHere, linesHere, canWatch, hasLines } from "./watch.js";
import { city, towerIn } from "../world/city.js";
import * as world from "../world/index.js";
import { esc } from "./esc.js";
import { depthWords, meaning } from "./depth.js";
import { clock12 } from "./when.js";
import { answer, nowWords, waterNow, m2, WET, REAL } from "./answer.js";
import { figure, svg, ADULT } from "./depthfig.js";

const $ = id => document.getElementById(id);
const v = new THREE.Vector3(), phone = matchMedia("(max-width:720px)");
let spot = null, clock = 0, card = null, w = 0, h = 0, closedH = 0, open = false, back = null;

const BIT = { 2022: 1, 2011: 2, 1974: 4 };
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const when = ms => { const d = new Date(ms + 10 * 3600e3); return `${clock12(d)} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };

export { depthWords };

const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const WALK = icon(`<circle cx="12" cy="4.5" r="2"/><path d="M12 7.5v6M12 13.5l-3 7M12 13.5l3 7M7.5 11l4.5-2.5 4.5 2.5"/>`);
const CARD = `
  <div class="ic-hd">
    <div><h3 id="inT" tabindex="-1"></h3><p id="inSub"></p></div>
    <button class="icon" id="inClose" aria-label="Close">${icon(`<path d="M6 6l12 12M18 6L6 18"/>`)}</button>
  </div>
  <p class="ic-vh" id="inSay" role="status"></p>
  <div class="ic-ans">
    <p class="ic-big"><b id="inBig"></b> <strong id="inWords"></strong> <span id="inWhat"></span></p>
    <svg class="ic-fig" id="inFig" role="img"></svg>
  </div>
  <p class="ic-doubt" id="inDoubt" hidden></p>
  <button class="btn main ic-main" id="inWatch" hidden>${icon(`<path d="M3 17c2.5 0 2.5-1.5 5-1.5s2.5 1.5 5 1.5 2.5-1.5 5-1.5 2.5 1.5 3 1.5M3 21c2.5 0 2.5-1.5 5-1.5s2.5 1.5 5 1.5 2.5-1.5 5-1.5 2.5 1.5 3 1.5M12 3v9M8.5 8.5L12 12l3.5-3.5"/>`)}Watch the water come</button>
  <button class="btn main ic-main" id="inWalk" hidden>${WALK}Stand here</button>
  <div class="ic-row" id="inRow">
    <button class="ic-q" id="inMore" aria-expanded="false" aria-controls="inDetails">Details${icon(`<path d="M6 9.5l6 6 6-6"/>`)}</button>
    <button class="ic-q" id="inWalk2" hidden>${WALK}Stand here</button>
    <button class="ic-q" id="inShare" hidden>${icon(`<path d="M12 15V3M7.5 7.5L12 3l4.5 4.5M5 12v7.5a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5V12"/>`)}Share</button>
  </div>
  <div class="ic-more" id="inDetails" role="group" aria-label="Details" tabindex="0" hidden>
    <dl class="ic-rows" id="inRows"></dl>
    <figure class="in-chart" id="inChart" hidden><svg role="img"></svg><figcaption></figcaption></figure>
    <div id="inCouncil">
      <table class="in-tab"><caption id="inCouncilT"></caption><thead><tr><th scope="col">Flood</th><th scope="col" id="inModelH"></th><th scope="col">Council's map</th></tr></thead><tbody id="inFloods"></tbody></table>
      <p class="ic-odd" id="inOdd" hidden></p>
      <p class="ic-small" id="inRange" hidden>Runs: the model run again with one thing changed at a time: the river's slope, how blocked the drain grates are, how rough the ground is, and in 2022 the Margaret Street valves. Each dot is a run; filled, water reached it.</p>
    </div>
    <p class="ic-small" id="inScale"></p>
    <button class="btn" id="inLines" hidden>${icon(`<path d="M4 3v18M20 3v18M4 9h16M4 14h16"/>`)}Show the flood lines here</button>
  </div>
  <p class="ic-note" id="inNote">A model of the city, not a property report. For a real address, see Council's <a href="https://floodwise.brisbane.qld.gov.au/" target="_blank" rel="noopener">FloodWise report</a>.</p>`;

// Words and markup set only when they change: the card redraws a few times a second while a flood plays, and a needless
// write would drop a selection or make a screen reader start over.
const was = new WeakMap();
const text = (id, s) => { const el = $(id); if (was.get(el) !== s) { was.set(el, s); el.textContent = s; } };
const html = (id, s) => { const el = $(id); if (was.get(el) !== s) { was.set(el, s); el.innerHTML = s; } };

export function initInspect() {
  card = $("inspect");
  card.innerHTML = CARD;
  $("inClose").addEventListener("click", closeInspect);
  const stand = () => {
    if (!spot) return;
    const at = spot.door ?? spot;
    closeInspect();
    walkDoor(cellX(at.i), cellZ(at.j));
  };
  $("inWalk").addEventListener("click", stand);
  $("inWalk2").addEventListener("click", stand);
  // On foot at the door: watch this flood come up to it, or see the past floods' lines on its walls (ui/watch.js).
  $("inWatch").addEventListener("click", () => { const s = spot; if (!s?.house) return; closeInspect(); watchHere(s.house, s.door); });
  $("inLines").addEventListener("click", () => { const s = spot; if (!s?.house) return; closeInspect(); linesHere(s.house, s.door); });
  // A picture of this building's floods to send on (ui/sharecard.js).
  $("inShare").addEventListener("click", () => { if (spot) shareBuilding(spot, $("inShare")); });
  $("inMore").addEventListener("click", () => { details(!open); draw(); place(); });
  // Reading the details with the keyboard: these keys scroll them, and don't move the flood's clock (panels.js).
  $("inDetails").addEventListener("keydown", e => { if (e.target === e.currentTarget && /^(Arrow| |Page|Home|End)/.test(e.key)) e.stopPropagation(); });
  addEventListener("keydown", e => { if (e.key === "Escape" && spot && $("drawer").hidden) closeInspect(); });
  world.rebuilds.addEventListener("before", closeInspect);
  // A shared link to a building (ui/sharecard.js) opens its card once every flood's figures are in.
  onSpotsLoaded(() => { const b = takeSharedBuilding(); if (b != null && S.scene === "cbd") inspectBuilding(b); });
  if (import.meta.env.DEV) { window.__inspect = inspect; window.__inspectBuilding = inspectBuilding; }   // console checks: open the card on a building
}

// Open or close the details.
function details(on) {
  open = on;
  $("inDetails").hidden = !on;
  $("inMore").setAttribute("aria-expanded", String(on));
  card.classList.toggle("open", on);
  if (on) $("inDetails").scrollTop = 0;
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
  const focus = document.activeElement, keyed = lastKey > lastPointer;
  if (!spot) back = keyed && focus && focus !== document.body && !card.contains(focus) ? focus : null;
  spot = { i: hit.i, j: hit.j, x: hit.x, z: hit.z, house: hs, door, title: hit.title || null, kind: hit.kind || null };
  setProbe(door || { i: hit.i, j: hit.j });
  details(false);
  card.hidden = false; w = 0; spotAt = -1;
  document.body.classList.add("inspecting");
  clock = 0; draw();
  if (keyed) $("inT").focus({ preventScroll: true });   // opened from the keyboard (Find a place): carry on from the card
}
let lastKey = 0, lastPointer = 1;
addEventListener("keydown", () => { lastKey = performance.now(); }, true);
addEventListener("pointerdown", () => { lastPointer = performance.now(); }, true);

// Open the card on building k (its index in buildings.json), at its middle.
export function inspectBuilding(k) {
  const hs = S.houses?.find(h => h.b === k), o = hs ? null : S.houses?.find(h => h.b === spotBuilding(k)?.within);
  if (o) { const r = spotBuilding(k).rings[0], n = r.length / 2; let x = -city.data.meta.width / 2, z = -city.data.meta.height / 2; for (let i = 0; i < r.length; i += 2) { x += r[i] / n; z += r[i + 1] / n; } inspect({ i: o.i, j: o.j, x, z, house: o }); }
  if (hs) inspect({ i: hs.i, j: hs.j, x: cellX(hs.i), z: cellZ(hs.j), house: hs });
}

export function closeInspect() {
  const had = spot && card?.contains(document.activeElement);
  spot = null;
  if (card) card.hidden = true;
  document.body.classList.remove("inspecting");
  if (had && back?.isConnected && back.offsetParent) back.focus({ preventScroll: true });   // back where the keyboard was
  back = null;
}
export const inspecting = () => !!spot;

function draw() {
  const { NX } = S, hs = spot.house, c = spot.j * NX + spot.i;
  const river = S.kind[c] === 1, cbd = S.scene === "cbd", cells = hs ? hs.ring : [c];
  const street = streetNear(spot.x, spot.z, hs ? 45 : 30), near = placeNear(spot.x, spot.z);

  // Title and the line under it.
  let title, sub = "";
  if (spot.title) { title = spot.title; sub = (typeof spot.kind === "function" ? spot.kind() : spot.kind) || (near && !near.endsWith(spot.title) ? near : ""); }
  else if (hs) { title = (cbd && spotTower(hs)?.name) || hs.name || (cbd ? "A building" : "A house"); sub = street ? "on " + street : near || ""; }
  else if (river) { title = cbd ? "Brisbane River" : "The river"; sub = near || ""; }
  else { title = street || (cbd ? "This spot" : "This spot in the sample suburb"); sub = near || ""; }
  text("inT", title); text("inSub", sub); $("inSub").hidden = !sub;

  // The answer.
  const a = river ? null : answer(cells, hs);
  if (river) {
    text("inBig", m2(groundCell(c) + S.h[c])); text("inWords", "above sea level"); text("inWhat", "The river here, now");
  } else {
    text("inBig", a.big); text("inWords", a.words);
    const { now } = waterNow(cells);
    html("inWhat", `${esc(a.what)}<small>${now < WET ? "Now dry" : `<i></i>Now ${m2(now)}`}</small>`);
  }
  $("inWords").hidden = !river && !a.words;
  card.classList.toggle("river", river); card.classList.toggle("dry", !!a && a.depth < WET);
  $("inFig").toggleAttribute("hidden", river);
  if (a) {
    const [W, H] = phone.matches ? [172, 142] : [186, 148], wet = r => r.d >= WET ? m2(r.d) : "dry";
    $("inFig").setAttribute("viewBox", `0 0 ${W} ${H}`);   // inspect.css draws it at this size, so its lettering stays 12 px
    html("inFig", svg(figure({ W, H, rows: a.rows, depth: a.depth, now: waterNow(cells).now })));
    $("inFig").setAttribute("aria-label", `Drawn to one scale: an adult ${ADULT} m tall${a.depth >= WET ? ` in ${m2(a.depth)} of water` : ", dry"}${a.rows.length ? `, beside the deepest water ${hs ? "along its walls" : "here"} in three floods: ${a.rows.map(r => `${r.label}, ${r.d == null ? "not known" : wet(r)}`).join("; ")}` : ""}.`);
  }
  // Said once to a screen reader when the card opens or another flood is picked, not as the clock runs.
  if (river) text("inSay", `${title}.`);
  else if (!a.so) text("inSay", `${title}. ${a.big}${a.words ? `, ${a.words.toLowerCase()}` : ""}, ${a.what}.`);
  else text("inSay", `${title}.`);

  // One line where the answer is not settled: the model's own runs disagree, or Council's map does.
  const real = a && REAL.includes(a.key), bits = S.floods ? cells.reduce((b, k) => b | S.floods[k], 0) : 0, mapped = real && !!(bits & BIT[a.key]);
  let doubt = "";
  if (real) {
    const r = spotRuns(a.key, cells), n = r ? r.depth.filter(d => d >= WET).length : 0;
    if (r && n > 0 && n < r.depth.length) doubt = `Not certain: water reached ${hs ? "this door" : "here"} in ${n} of ${r.depth.length} runs of the model.`;
    else if (mapped && a.depth < WET) doubt = `Not certain: Council's map shows water here in ${a.key}.`;
    else if (S.floods && !mapped && a.depth >= WET) doubt = `Not certain: Council's map shows no water here in ${a.key}.`;
  }
  text("inDoubt", doubt); $("inDoubt").hidden = !doubt;

  // The buttons: one of them the main one.
  const watch = !!(cbd && canWatch(hs));
  $("inWatch").hidden = !watch;
  const tight = phone.matches && document.body.classList.contains("touring");   // the story's own card holds half a phone
  $("inWalk").hidden = river || watch || tight || directed();   // (in a story's street shot you are standing there already)
  $("inWalk2").hidden = river || !(watch || tight) || directed();
  $("inShare").hidden = !(cbd && hs && hasSpots());
  $("inRow").hidden = river;
  $("inNote").hidden = !cbd;
  if (open && !river) drawDetails(cells, hs, c, cbd, bits, a);
  w = 0;                                             // measure again: the card's height follows its words
  look();
}

const spotBuilding = k => city.data?.buildings[k] || null;
// The tower pressed, where it is mapped inside a bigger outline: its name and height are the ones to give. The water is the outline's.
const spotTower = hs => (hs?.b != null && city.data && spot ? towerIn(hs.b, spot.x + city.data.meta.width / 2, spot.z + city.data.meta.height / 2) : null);

function drawDetails(cells, hs, c, cbd, bits, a) {
  const { now, peak, fast } = waterNow(cells), rows = [];
  rows.push(["Now", now < WET ? (hs ? "Dry all round." : "Dry here.") : `${nowWords(cells, hs)}. ${meaning(now, fast)}`]);
  rows.push(["Deepest so far", peak >= WET ? `${m2(peak)}, ${depthWords(peak)}` : "It has stayed dry"]);
  const ground = cells.reduce((g, k) => Math.min(g, groundCell(k)), Infinity);
  const rv = riverLevel(S.stage, cells[0]), vs = ground - rv;   // the river's surface along its slope, abreast of here
  rows.push([hs ? "Lowest ground" : "Ground", `${m2(ground)} above sea level, ${Math.abs(vs) < 0.05 ? "level with" : `${m2(Math.abs(vs))} ${vs > 0 ? "above" : "below"}`} the river beside it now (${m2(rv)})`]);
  const b = cbd && hs?.b != null ? spotTower(hs) || spotBuilding(hs.b) : null;
  if (b) rows.push(["Building", `${Math.round(b.top ?? b.h)} m tall${b.src === "guess" ? " (height guessed)" : ""}`]);
  html("inRows", rows.map(([k, val]) => `<dt>${k}</dt><dd>${esc(val)}</dd>`).join(""));

  // Every flood here: the model's deepest water and when it came, from each recording, beside Council's maps.
  const council = cbd && S.floods;
  $("inCouncil").hidden = !council;
  $("inLines").hidden = !(cbd && hasLines(hs));
  text("inScale", `${hs ? "The ground is rarely level round a building, so its door may have had less water than this. " : ""}The figure is an adult ${ADULT} m tall, drawn to the same scale as the water.`);
  if (!council) { $("inChart").hidden = true; return; }
  const model = hasSpots();
  text("inCouncilT", hs ? "Every flood at this building" : "Every flood here");
  text("inModelH", model ? (hs ? "Deepest along its walls, in the model" : "Deepest in the model") : "");
  let out = "", ranged = false;
  for (const r of [...REAL.map(y => ({ key: y, label: y, bit: BIT[y] })), ...SCENARIOS.map(sc => ({ key: sc.key, label: `${sc.year}, sea +${sc.rise} m`, what: true }))]) {
    const f = model ? spotFlood(r.key, cells) : null;
    if (r.what && !f) continue;                      // a what-if shows only once its recording is in
    const depth = !model ? "" : !f ? "–" : f.peak >= WET ? `${m2(f.peak)}, ${depthWords(f.peak)}${f.first ? `<small>water from ${when(f.first)}</small>` : ""}` : "stayed dry";
    const on = bits & r.bit, cm = r.what ? `<span title="Council has no map of a what-if">–</span>` : `<span class="cm${on ? " on" : ""}" aria-label="${on ? "mapped under water" : "not mapped"}">${on ? "wet" : "dry"}</span>`;
    const cls = `${r.key === a.key ? "now" : ""}${r.what ? " what" : ""}`;
    out += `<tr class="${cls}"><th scope="row">${esc(r.label)}</th><td>${depth}</td><td>${cm}</td></tr>`;
    // The uncertainty runs (2022 and 2011), counted at this door, under the recorded figure (ui/doorchart.js).
    const runs = f && !r.what ? runsLine(r.key, cells, !!hs) : "";
    if (runs) { ranged = true; out += `<tr class="runs ${cls}"><td colspan="3">${runs}</td></tr>`; }
  }
  html("inFloods", out);
  $("inRange").hidden = !ranged;
  drawChart($("inChart"), { id: hs ? hs.b ?? `h${hs.i},${hs.j}` : `c${c}`, cells, door: !!hs });
  // Where the flood on screen and Council's map disagree here, say so plainly.
  const real = REAL.includes(a.key), mapped = real && bits & BIT[a.key];
  const odd = mapped && a.depth < WET ? `In ${a.key} Council mapped water here, but the model kept it dry. It can't say why: a leaking valve, a drain missing from its records, or ground a little off.`
    : real && !mapped && a.depth >= WET ? `In ${a.key} the model put water here where Council's map shows none.` : "";
  text("inOdd", odd); $("inOdd").hidden = !odd;
}

// ---------- where the card stands ----------
// Beside the pin where nothing else is: the places round the pin and beside each other card are tried in turn, and the
// one that covers least and moves least wins. The one it holds has an edge, so it doesn't hop about as you orbit.
const OTHERS = ["deskTop", "legend", "tour", "panel", "moreCard", "settings", "places", "navHelp", "tools"];
let others = [], floor = 0, spotAt = -1;
function look() {                                    // where the other cards are, a few times a second
  others = OTHERS.map(id => $(id)?.getBoundingClientRect()).filter(r => r?.width && r.height);
  const bar = $("deskBar").getBoundingClientRect(), H = card.parentElement.clientHeight;
  floor = Math.min(bar.height ? bar.top : H, document.querySelector(".attrib")?.getBoundingClientRect().top || H);   // above the time bar and the map's credit
  if (!phone.matches) { card.style.maxHeight = `${Math.round(floor - 24)}px`; return; }
  // a phone: at the top of the map, down to whatever stands at the bottom (the time bar, the panel's sheet, the story)
  for (const r of others) if (r.top > H * 0.3) floor = Math.min(floor, r.top);
  card.style.maxHeight = `${Math.max(200, Math.round(floor - card.offsetTop - 6))}px`;
}
function place() {
  if (phone.matches) { card.style.transform = ""; return; }
  const p = app.probe, c = p.j * S.NX + p.i, host = card.parentElement;
  v.set(cellX(p.i), (groundCell(c) + S.h[c]) * W.vex, cellZ(p.j)).project(camera);
  if (!w) { w = card.offsetWidth; h = card.offsetHeight; if (!open) closedH = h; }
  const hw = host.clientWidth, right = hw - w - 72, down = floor - h - 12;
  const px = (v.x + 1) / 2 * hw, py = (1 - v.y) / 2 * host.clientHeight, behind = v.z > 1;
  const up = py - closedH - 18;                      // opening the details grows the card downward from where it stood
  const at = [[px + 18, up], [px - w - 18, up], [px + 18, py + 18], [px - w - 18, py + 18], [px + 26, py - closedH / 2], [px - w - 26, py - closedH / 2]];
  if (behind) at.splice(0, at.length, [right, 80]);
  for (const r of others) at.push([r.right + 12, up], [r.left - w - 12, up], [px + 18, r.bottom + 12]);
  let best = null, bs = Infinity;
  at.forEach(([x, y], k) => {
    x = Math.max(12, Math.min(right, x)); y = Math.max(12, Math.min(down, y));
    let s = Math.hypot(x + w / 2 - px, y + h / 2 - py) * 0.25 + (k === spotAt ? -40 : 0);
    if (!behind && px > x - 8 && px < x + w + 8 && py > y - 8 && py < y + h + 8) s += 400;   // over its own pin
    for (const r of others) s += Math.max(0, Math.min(x + w + 8, r.right) - Math.max(x - 8, r.left)) * Math.max(0, Math.min(y + h + 8, r.bottom) - Math.max(y - 8, r.top)) * 0.05;
    if (s < bs) { bs = s; best = [x, y, k]; }
  });
  spotAt = best[2];
  card.style.transform = `translate(${Math.round(best[0])}px, ${Math.round(best[1])}px)`;
}

// Once a frame: refresh the words a few times a second and keep the card beside the pin.
export function updateInspect(dt) {
  if (!spot) return;
  if (document.body.classList.contains("walking") && !directed()) { closeInspect(); return; }   // (a story's street shot keeps it)
  clock += dt;
  if (clock > 0.25) { clock = 0; draw(); }
  place();
}
