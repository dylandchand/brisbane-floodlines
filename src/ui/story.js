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
  const hoursBefore = Math.round(hd.peak / 3600);
  const live = () => {
    const s = summary();
    return `${when(S.time)}${SEP}river ${S.stage.toFixed(2)} m AHD${SEP}${s.housesWet} buildings with water at the door`;
  };
  const mark = k => m?.marks.find(x => x.kind === k && x.at);
  const st = [];

  st.push({
    title: `The ${month} flood, replayed`,
    body: () => `This is Brisbane's CBD on its real ground (the State's 2019 LiDAR), with ${S.houses.length.toLocaleString()} buildings from OpenStreetMap. The river follows the level recorded at the City gauge from ${when(0)}, ${hoursBefore} hours before it peaked at ${hd.peakLevel.toFixed(2)} m. The model ran once, offline, through the whole flood; this is that run, played back. At any stop, drag to look around and ${matchMedia("(pointer: coarse)").matches ? "pinch" : "scroll"} to zoom: the story waits while you read.`,
    pose: () => world.framePose(),
    at: 0,
    live,
  });

  const g = gauge();
  if (g) {
    const first = m?.marks[0]?.t ?? hd.peak / 2;
    st.push({
      title: "A river that slopes",
      body: () => "The City gauge sits on this reach of the river, looking upstream. A flood doesn't lie flat: upstream, to the west, the river stands higher than at the gauge, and downstream lower, from the peaks the 2015 Brisbane River flood study records along the river. The banks start filled to 2 m, so a few riverside buildings are wet from the first frame.",
      pose: () => {
        // looking upstream along the river from downstream of the gauge, high enough to see both banks
        const t = spot(g.at), u = spot(g.up), az = THREE.MathUtils.radToDeg(Math.atan2(t.x - u.x, t.z - u.z));
        return orbitPose(u, az, 30, 1700);   // the whole reach through the city, from downstream
      },
      at: Math.round(first * 0.6 / 600) * 600,
      live,
    });
  }

  const first = mark("first"), drain = mark("drain"), road = mark("road"), rise = mark("rise");
  const stops = [];
  if (first) stops.push({
    t: first.t,
    title: "Water gets behind the riverfront",
    body: () => `At ${when(first.t)}, ${first.detail || "a building"} is the first building more than 25 m back from the river with water at its door: deeper than 15 cm beside it. A pink roof marks every building with water at its door.`,
    enter: roofNoteSaid,
    act: (el, c) => {
      const q = html(el, `<p class="act-q">Try it: ${touch ? "tap" : "click"} any pink roof to see how deep the water is at its door, and when it came.</p><div class="act-row"><button class="btn">Show me this one</button></div>`);
      q("button").addEventListener("click", () => c.inspectNear(first.at));
    },
    pin: first.at,
    pose: () => near(first.at),
  });
  if (drain) stops.push({
    t: drain.t,
    title: "Up through the drains",
    body: () => `Water is standing in this hollow${drain.detail ? " " + inPlace(drain.detail) : ""}, though no path over the ground joins it to the river. The river has backed up Council's stormwater pipes and is spilling out of the street drains. The map now shows each model cell by depth, with the pipes shaded by how full they are and rings on drains spilling now. Adding the pipes was the biggest single gain in how well the model matches Council's maps.`,
    pin: drain.at,
    pose: () => near(drain.at, 520, 62),
    mode: "depth",
    act: (el, c) => {
      html(el, `<p class="act-q">Switch between the model's own view and the street as you'd see it.</p>${seg([["depth", "Pipes and depths"], ["real", "As it looks"]], "depth")}`);
      onSeg(el, v => c.setWaterMode(v));
    },
  });
  if (road) stops.push({
    t: road.t,
    title: "The first main road goes under",
    body: () => `By ${when(road.t)}, ${road.detail} has more than 15 cm of water along 15 m of it: the first main road in the tile to go under. Floodwater 15 cm deep can float a small car.`,
    pin: road.at,
    pose: () => near(road.at),
    act: (el, c) => {
      const q = html(el, `<p class="act-q">See it from the footpath: step into the street, look around, then come back up to the story.</p><div class="act-row"><button class="btn">Stand in this street</button></div>`);
      q("button").addEventListener("click", () => c.walk(road.at));
    },
  });
  if (rise) stops.push({
    t: rise.t,
    title: "The fastest hour",
    body: () => `From ${when(rise.t)}, ${rise.detail.replace(" wet in an hour", "")} get water at the door in a single hour, the fastest rise of the flood${rise.where ? `, many of them ${inPlace(rise.where)}` : ""}. The ground here sits only a little below the peak, so a few centimetres more river reach a whole street at once.`,
    pin: rise.at,
    pose: () => near(rise.at, 380, 42),
    act: (el, c) => {
      const lo = Math.max(0, rise.t - 1800), hi = Math.min(hd.peak, rise.t + 3600);
      const q = html(el, `<p class="act-q">Drag through the hour and watch the pink roofs spread.</p><div class="act-row"><input type="range" min="${lo}" max="${hi}" step="600" value="${rise.t}" aria-label="Time"><output></output></div><p class="act-out"></p>`);
      const r = q("input"), out = q("output"), line = q(".act-out");
      const draw = () => { out.textContent = hhmm(local(hd.clock0 + +r.value * 1000)); line.innerHTML = `<b>${summary().housesWet}</b> buildings with water at the door`; };
      draw();
      r.addEventListener("input", () => { out.textContent = hhmm(local(hd.clock0 + +r.value * 1000)); c.seek(+r.value).then(draw); });
    },
  });
  stops.sort((a, b) => a.t - b.t);
  for (const s of stops) st.push({ title: s.title, body: s.body, pose: s.pose, mode: s.mode, pin: s.pin, enter: s.enter, act: s.act, at: s.t, live });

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
      const r = q("input"), out = q("output");
      const draw = () => { out.textContent = `${(+r.value).toFixed(2)} m`; };
      draw();
      r.addEventListener("input", draw);
      q("button").addEventListener("click", () => { s.guess = +r.value; c.release(); });
    },
    body: () => {
      if (!peakStop.open) return `The river is still rising${S.stage ? `, at ${S.stage.toFixed(2)} m at the City gauge now` : ""}. The hatching is Council's map of where the ${year} flood reached at its worst.`;
      const s = summary(), sc = liveScore();
      const score = sc ? ` The hatching is Council's map of where the ${year} flood reached. Measured on open land, the model's water covers ${Math.round(100 * sc.hits / sc.mapped)}% of it, with ${sc.falseAlarms.toFixed(1)} ha wet that Council didn't map.` : "";
      return `At ${when(hd.peak)} the river peaks at ${hd.peakLevel.toFixed(2)} m at the City gauge. ${s.housesWet} buildings have water at the door and ${s.wetHa.toFixed(0)} ha of streets and parks are under water.${score}`;
    },
    pose: () => { const t = world.framePose().target; return orbitPose(t, -40, 40, 1350); },
    at: hd.peak,
    compare: year,
    live,
    last: !m?.missed,
  };
  st.push(peakStop);

  const miss = m?.missed;
  if (miss) st.push({
    title: "Where the model and Council disagree",
    body: () => `Council mapped these ${miss.ha.toFixed(1)} ha ${miss.where} under water in ${year}; in the model they stay dry for the whole flood. ${miss.why === "above"
      ? "The ground here stands above the model's river beside it: the real flood climbed higher here than a river sloping evenly between gauges can."
      : "The ground is below the river's peak, but nothing joins it to the river over the ground, and the pipes that reach it don't fill it in this run. A leaking valve, rain on the day, or something else: the model can't say which."} This is a model, not a property report.`,
    pin: miss.at,
    pose: () => near(miss.at, 420, 52),
    act: (el, c) => {
      html(el, `<p class="act-q">Turn Council's map off and on to see the patch the model leaves dry.</p>${seg([["on", "Council's map on"], ["off", "Off"]], "on")}`);
      onSeg(el, v => c.compare(v === "on" ? year : 0));
    },
    at: hd.peak,
    compare: year,
    live,
    last: true,
  });

  // where "Walk here" puts you: the fastest-rise street if there is one
  const walkTo = (rise || first || road)?.at;
  for (const s of st) if (s.last && !s.walk && walkTo) s.walk = walkTo;
  for (const s of st) if (s.pin) s.pin = pinAt(s.pin);
  return { stations: st, year, sep: SEP, when, spot };
}
