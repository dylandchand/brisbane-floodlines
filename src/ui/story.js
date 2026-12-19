// The guided story of a recorded CBD flood: the stops of the tour (ui/tour.js) when the CBD is showing. Each
// stop is a moment of the recording, a camera view and a short card. The moments and places come from
// milestones.json (tools/cbd/milestones.mjs, read from the same recordings), so the cards describe what the
// recording shows; the figures on them (river level, buildings wet, the score) are read live as it plays.
import * as THREE from "three/webgpu";
import { S, KIND, summary } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { groundAt } from "../world/layout.js";
import * as world from "../world/index.js";
import { orbitPose } from "../camera/tour.js";
import { milestonesFor } from "./timeline.js";
import { liveScore } from "./scorecard.js";
import { roofNoteSaid } from "./explain.js";
import { sunPosition } from "../render/solar.js";
import { EVENTS } from "../sim/validate.js";
import { app } from "./panels.js";
import { drawBeside } from "./beside.js";
import { depthWords } from "./inspect.js";
import { openPlaces } from "./places.js";

const SEP = "|";
const touch = matchMedia("(pointer: coarse)").matches;
// The things to do at a stop (tour.js draws them into the card with its helpers, `c`): a line saying what, and a
// control. Each returns nothing, or a function to undo what it set up when the visitor moves on.
const html = (el, h) => { el.innerHTML = h; return sel => el.querySelector(sel); };
const seg = (opts, on) => `<div class="seg mini">${opts.map(([v, t]) => `<button data-v="${v}" aria-pressed="${v === on}">${t}</button>`).join("")}</div>`;
const onSeg = (el, fn) => el.querySelector(".seg").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  for (const x of el.querySelectorAll(".seg button")) x.setAttribute("aria-pressed", String(x === b));
  fn(b.dataset.v);
});
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const local = ms => new Date(ms + 10 * 3600e3);   // Brisbane, UTC+10
const hhmm = d => `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;

// A spot in local metres (milestones.json) as a world point on the ground.
const spot = ([x, y]) => {
  const wx = x - S.NX * S.DX / 2, wz = y - S.NY * S.DX / 2;
  return new THREE.Vector3(wx, groundAt(wx, wz), wz);
};
// The open cell (not river, not building) nearest a spot, for the pin.
const pinAt = ([x, y]) => {
  const i0 = Math.floor(x / S.DX), j0 = Math.floor(y / S.DX);
  for (let r = 0; r < 12; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
    if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
    const i = i0 + di, j = j0 + dj, c = j * S.NX + i;
    if (i > 0 && j > 0 && i < S.NX - 1 && j < S.NY - 1 && S.kind[c] !== KIND.CHANNEL && S.kind[c] !== KIND.BUILDING) return { i, j };
  }
  return { i: i0, j: j0 };
};
// Viewpoints come in from the south-west, as the opening view does: across the river toward the towers.
const inPlace = w => (w.startsWith("near ") ? w : "in " + w);
// Near the tile's edge they come from outside it, looking in, so the view doesn't run off the end of the city.
const near = (at, dist = 400, el = 44) => {
  const p = spot(at), ox = p.x / (S.NX * S.DX / 2), oz = p.z / (S.NY * S.DX / 2);
  const edge = Math.max(Math.abs(ox), Math.abs(oz)) > 0.55;
  return orbitPose(p, edge ? THREE.MathUtils.radToDeg(Math.atan2(ox, oz)) : -40, edge ? Math.max(el, 56) : el, dist);
};

// The City gauge: the held river cell nearest 0 km along the river, and a river cell 1.2 km upstream of it.
function gauge() {
  if (!S.held || !S.riverKm) return null;
  let g = -1, u = -1, bg = Infinity, bu = Infinity;
  for (const c of S.held) {
    const k = S.riverKm[c];
    if (Math.abs(k) < bg) { bg = Math.abs(k); g = c; }
    if (Math.abs(k - 1.2) < bu) { bu = Math.abs(k - 1.2); u = c; }
  }
  const at = c => [((c % S.NX) + 0.5) * S.DX, (((c / S.NX) | 0) + 0.5) * S.DX];
  return { at: at(g), up: at(u) };
}

export function storyStations() {
  const r = sim.recording;
  if (!r) return null;
  const hd = r.header, m = milestonesFor(r), year = hd.event;
  const when = t => { const d = local(hd.clock0 + t * 1000); return `${hhmm(d)} on ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };
  const d0 = local(hd.clock0), month = `${LONG[d0.getUTCMonth()]} ${d0.getUTCFullYear()}`;
  const stageAt = t => hd.stage[Math.max(0, Math.min(hd.stage.length - 1, Math.round(t / hd.step)))];
  const metres = v => `${v.toFixed(2)} m`;
  const hoursBefore = Math.round(hd.peak / 3600), end = r.duration;
  const live = () => {
    const s = summary();
    return `${when(S.time)}${SEP}river ${S.stage.toFixed(2)} m${SEP}${s.housesWet} buildings with water at the door`;
  };
  const mark = k => m?.marks.find(x => x.kind === k && x.at);
  const first = mark("first"), drain = mark("drain"), road = mark("road"), rise = mark("rise"), miss = m?.missed;
  const wide = () => { const t = world.framePose().target; return orbitPose(t, -40, 40, 1350); };
  const st = [];

  // ---------- before the water gets in ----------
  st.push({
    title: `The ${month} flood`,
    body: () => `This is Brisbane's city centre as it stands today: the ground from the State's laser survey, and ${S.houses.length.toLocaleString()} buildings from OpenStreetMap. On a normal day a high tide brings the river to about 1 m above sea level here. At ${when(0)} it stood at ${metres(stageAt(0))} and was still rising, ${hoursBefore} hours from its peak. Everything you'll see was worked out by a flood model and played back. Drag to look around and ${touch ? "pinch" : "scroll"} to zoom: the story waits while you read.`,
    pose: () => world.framePose(),
    at: 0,
    live,
  });

  const g = gauge();
  if (g) st.push({
    title: "A river that slopes",
    body: () => "A flood doesn't lie flat. Upstream, to the west, the river stands higher than at the City gauge, and downstream it stands lower. The model tilts its river to match levels recorded along it in past floods. The riverbanks start full, so a few riverside buildings are wet from the start.",
    pose: () => {
      // looking upstream along the river from downstream of the gauge, high enough to see both banks
      const t = spot(g.at), u = spot(g.up), az = THREE.MathUtils.radToDeg(Math.atan2(t.x - u.x, t.z - u.z));
      return orbitPose(u, az, 30, 1700);
    },
    at: Math.round((m?.marks[0]?.t ?? hd.peak / 2) * 0.6 / 600) * 600,
    live,
  });

  // ---------- the rise, in the order it happened ----------
  const stops = [];
  if (first) stops.push({
    at: first.t,
    title: "Water gets behind the riverfront",
    body: () => `At ${when(first.t)} water reaches ${first.detail || "a building"}, the first building more than 25 m back from the river: over 15 cm deep at its door. Every building with water at its door gets a pink roof.`,
    enter: roofNoteSaid,
    act: (el, c) => {
      const q = html(el, `<p class="act-q">Try it: ${touch ? "tap" : "click"} any pink roof to see how deep the water is at its door, and when it came.</p><div class="act-row"><button class="btn">Show me this one</button></div>`);
      q("button").addEventListener("click", () => c.inspectNear(first.at));
    },
    pin: first.at,
    note: () => first.detail || "",
    pose: () => near(first.at),
  });
  if (drain) stops.push({
    at: drain.t,
    title: "Up through the drains",
    body: () => `This hollow${drain.detail ? " " + inPlace(drain.detail) : ""} has filled, though nothing joins it to the river over the ground. The river has backed up the stormwater pipes and is coming up out of the street drains. This view shows the model's own 5 m squares by depth, and the pipes shaded by how full they are.`,
    pin: drain.at,
    pose: () => near(drain.at, 520, 62),
    mode: "depth",
    act: (el, c) => {
      html(el, `<p class="act-q">Switch between the model's own view and the street as you'd see it.</p>${seg([["depth", "Pipes and depths"], ["real", "As it looks"]], "depth")}`);
      onSeg(el, v => c.setWaterMode(v));
    },
  });
  if (road) stops.push({
    at: road.t,
    title: "The first main road goes under",
    body: () => `By ${when(road.t)} ${road.detail} has more than 15 cm of water along it: the first main road to go under. Moving water 15 cm deep can float a small car.`,
    pin: road.at,
    pose: () => near(road.at),
    act: (el, c) => {
      const q = html(el, `<p class="act-q">See it from the footpath: step into the street, look around, then come back up to the story.</p><div class="act-row"><button class="btn">Stand in this street</button></div>`);
      q("button").addEventListener("click", () => c.walk(road.at));
    },
  });
  // The darkest moment between the first road going under and the peak, if the flood rose through a night.
  const from = road?.t ?? first?.t ?? 0, place = road?.at ?? rise?.at ?? first?.at;
  let dark = null, low = -0.15;
  for (let t = from + hd.step; t < hd.peak - hd.step && place; t += hd.step) {
    const a = sunPosition(hd.clock0 + t * 1000).alt;
    if (a < low) { low = a; dark = t; }
  }
  if (dark !== null) stops.push({
    at: dark,
    title: "The city empties overnight",
    body: () => `Through the night the river keeps rising: ${metres(stageAt(dark))} at ${when(dark)}. Where the water crosses a road, the road is closed (the red and white barriers), and the city empties. The cars and people are drawn for the look, fewer as the river rises; the model doesn't count them.`,
    pin: place,
    pose: () => near(place, 320, 40),
    act: (el, c) => {
      const q = html(el, `<p class="act-q">Stand in the street at night, with the water and the barriers.</p><div class="act-row"><button class="btn">Stand here</button></div>`);
      q("button").addEventListener("click", () => c.walk(place));
    },
  });
  if (rise) stops.push({
    at: rise.t,
    title: "The fastest hour",
    body: () => `From ${when(rise.t)}, ${rise.detail.replace(" wet in an hour", "")} get water at the door in a single hour, the fastest rise of the flood${rise.where ? `, many of them ${inPlace(rise.where)}` : ""}. The ground here sits just under the peak, so a few more centimetres of river reach a whole street at once.`,
    pin: rise.at,
    pose: () => near(rise.at, 380, 42),
    act: (el, c) => {
      const lo = Math.max(0, rise.t - 1800), hi = Math.min(hd.peak, rise.t + 3600);
      const q = html(el, `<p class="act-q">Drag through the hour and watch the pink roofs spread.</p><div class="act-row"><input type="range" min="${lo}" max="${hi}" step="600" value="${rise.t}" aria-label="Time"><output></output></div><p class="act-out"></p>`);
      const rg = q("input"), out = q("output"), line = q(".act-out");
      const draw = () => { out.textContent = hhmm(local(hd.clock0 + +rg.value * 1000)); line.innerHTML = `<b>${summary().housesWet}</b> buildings with water at the door`; };
      draw();
      rg.addEventListener("input", () => { out.textContent = hhmm(local(hd.clock0 + +rg.value * 1000)); c.seek(+rg.value).then(draw); });
    },
  });
  stops.sort((a, b) => a.at - b.at);
  for (const s of stops) st.push({ ...s, live });

  // ---------- the peak ----------
  const peakStop = {
    title: "The peak",
    gate: true,
    act: (el, c) => {
      const s = peakStop;
      if (s.open) {
        const off = s.guess - hd.peakLevel, close = Math.abs(off) < 0.15;
        html(el, `<p class="act-q">You guessed ${s.guess.toFixed(2)} m. ${close ? "Close: it" : "It"} peaked at ${hd.peakLevel.toFixed(2)} m, ${Math.abs(off) < 0.005 ? "spot on" : `${Math.abs(off).toFixed(2)} m ${off > 0 ? "lower" : "higher"} than your guess`}.</p>`);
        return;
      }
      const q = html(el, `<p class="act-q">First, a guess: how high do you think the river rose at the City gauge?</p><div class="act-row"><input type="range" min="2" max="6" step="0.05" value="${s.guess ?? 3}" aria-label="Your guess, metres above sea level"><output></output><button class="btn main">Show me</button></div>`);
      const rg = q("input"), out = q("output");
      const draw = () => { out.textContent = `${(+rg.value).toFixed(2)} m`; };
      draw();
      rg.addEventListener("input", draw);
      q("button").addEventListener("click", () => { s.guess = +rg.value; c.release(); });
    },
    body: () => {
      if (!peakStop.open) return `The river is still rising: ${metres(S.stage)} at the City gauge now. The hatching is Council's map of where the ${year} flood reached at its worst.`;
      const s = summary();
      return `At ${when(hd.peak)} the river peaks at ${hd.peakLevel.toFixed(2)} m at the City gauge. ${s.housesWet} buildings have water at the door and ${s.wetHa.toFixed(0)} ha of streets and parks are under water. The hatching is Council's map of where it reached.`;
    },
    pose: wide,
    at: hd.peak,
    compare: year,
    live,
  };
  st.push(peakStop);

  const stand = rise || road || first;
  // Where to stand at the peak: the open ground within 80 m of the fastest-rise street whose water is nearest
  // waist deep (deep enough to see, shallow enough to stand in), found when the recording gets there.
  let wade = null;
  const findWade = () => {
    const p = pinAt(stand.at), R = Math.round(80 / S.DX);
    let best = null, bs = Infinity;
    for (let j = Math.max(1, p.j - R); j < Math.min(S.NY - 1, p.j + R); j++) for (let i = Math.max(1, p.i - R); i < Math.min(S.NX - 1, p.i + R); i++) {
      const c = j * S.NX + i, d = S.h[c];
      if (S.kind[c] === KIND.CHANNEL || S.kind[c] === KIND.BUILDING || d < 0.15 || d > 1.2) continue;
      const score = Math.abs(d - 0.7) + 0.004 * Math.hypot(i - p.i, j - p.j);
      if (score < bs) { bs = score; best = { i, j }; }
    }
    wade = best;
    return best;
  };
  if (stand) st.push({
    title: "Standing in it",
    arrive: findWade,
    body: () => {
      const where = rise?.where ? ` ${inPlace(rise.where)}` : "";
      if (!wade) return `At the peak the water${where} has spread through the streets around the magenta marker. From the map it looks shallow; from the footpath it doesn't.`;
      const d = S.h[wade.j * S.NX + wade.i];
      return `At the peak the water${where} is ${metres(d)} deep at the magenta marker: ${depthWords(d)}. From the map it looks shallow; from the footpath it doesn't.`;
    },
    pin: stand.at,
    pose: () => near(stand.at, 200, 30),
    at: hd.peak,
    compare: year,
    act: (el, c) => {
      const q = html(el, `<p class="act-q">Step into the water at the peak and look around.</p><div class="act-row"><button class="btn main">Stand in the water</button></div>`);
      q("button").addEventListener("click", () => c.walk(wade ? [(wade.i + 0.5) * S.DX, (wade.j + 0.5) * S.DX] : stand.at));
    },
    live,
  });

  if (miss) st.push({
    title: "Where the model and Council disagree",
    body: () => {
      const sc = liveScore();
      const overall = sc ? ` Across the whole map, the model's water covers ${Math.round(100 * sc.hits / sc.mapped)}% of the land Council mapped, and wets ${sc.falseAlarms.toFixed(1)} ha Council didn't.` : "";
      return `Council mapped these ${miss.ha.toFixed(1)} ha ${miss.where} under water in ${year}; in the model they stay dry. ${miss.why === "above"
        ? "Here the real flood stood higher than the model's river, which slopes evenly between gauges."
        : "The ground is below the river's peak, but nothing joins it to the river over the ground, and the pipes that reach it don't fill it. A leaking valve or rain on the day might explain it; the model can't say which."}${overall}`;
    },
    pin: miss.at,
    pose: () => near(miss.at, 420, 52),
    at: hd.peak,
    compare: year,
    act: (el, c) => {
      html(el, `<p class="act-q">Turn Council's map off and on to see the patch the model leaves dry.</p>${seg([["on", "Council's map on"], ["off", "Off"]], "on")}`);
      onSeg(el, v => c.compare(v === "on" ? year : 0));
    },
    live,
  });

  // ---------- beside the other floods ----------
  const others = EVENTS.filter(e => e.year !== +year);
  const MONTHS = { 2022: "Feb", 2011: "Jan", 1974: "Jan" };
  const most = a => (a?.length ? Math.max(...a) : null);
  const worst = y => most(app.milestones?.events?.[y]?.wet);
  st.push({
    title: "Beside the other floods",
    body: () => `The purple line shows how far another flood had reached at its own peak, lined up with this one: play on or drag the timeline and both move together. How they compare, by the river's peak at the City gauge and the most buildings with water at their doors: ${[{ year: +year, peak: hd.peakLevel }, ...others].map((e, k) => `${MONTHS[e.year]} ${e.year}, ${e.peak.toFixed(2)} m${worst(e.year) ? `, ${worst(e.year)}${k ? "" : " buildings"}` : ""}`).join("; ")}.`,
    pose: wide,
    at: hd.peak,
    act: el => {
      const was = app.beside;
      const pick = y => { app.beside = y; drawBeside(); };
      html(el, `<p class="act-q">Set another flood beside this one.</p>${seg([...others.map(e => [String(e.year), `${MONTHS[e.year]} ${e.year}`]), ["", "Off"]], String(others[0].year))}`);
      onSeg(el, pick);
      pick(String(others[0].year));
      return () => { app.beside = was; drawBeside(); };
    },
    live,
  });

  // ---------- after ----------
  const after = rise || road || first;
  st.push({
    title: "The water goes down",
    body: () => `By ${when(end)} the river is down to ${metres(stageAt(end))}. Water still stands in hollows the drains can't empty, and where it has gone it leaves mud. The mud is drawn for the look: the model follows the water, not the silt. The recording ends here, ${Math.round((end - hd.peak) / 3600)} hours after the peak.`,
    pin: after?.at,
    pose: () => (after ? near(after.at, 320, 42) : world.framePose()),
    at: end,
    live,
  });

  st.push({
    title: "Your street",
    body: () => "Search for a street or a building to see how deep the water came there in each flood, and when. This is a model of the city, not a property report: for a real address, Council's FloodWise report is the authority.",
    pose: () => world.framePose(),
    at: end,
    act: (el, c) => {
      const q = html(el, `<div class="act-row"><button class="btn main">Find a place</button><a class="linkbtn" href="https://floodwise.brisbane.qld.gov.au/" target="_blank" rel="noopener">Council's FloodWise report</a></div>`);
      q("button").addEventListener("click", () => { c.explore(); openPlaces(true); });
    },
    live,
    last: true,
  });

  // where "Walk here" puts you: the fastest-rise street if there is one
  const walkTo = (rise || first || road)?.at;
  for (const s of st) if (s.last && !s.walk && walkTo) s.walk = walkTo;
  for (const s of st) if (s.pin) s.pin = pinAt(s.pin);
  return { stations: st, year, sep: SEP, when, spot };
}
