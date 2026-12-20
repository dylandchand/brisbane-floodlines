// The guided story of a recorded CBD flood: the stops of the tour (ui/tour.js) when the CBD is showing. Each
// stop is a moment of the recording, a camera view and a short card. The moments and places come from
// milestones.json (tools/cbd/milestones.mjs, read from the same recordings), so the cards describe what the
// recording shows. The figures on a card (river level, buildings wet, land under water) are those of the stop's own
// moment, from the recording's header and milestones.json (`figuresAt`), so they are right before it lands; the
// live line under the card says what is showing now as the recording plays toward it.
import * as THREE from "three/webgpu";
import { S, KIND, summary, riverLevel } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { groundAt, groundCell, cellX, cellZ } from "../world/layout.js";
import * as world from "../world/index.js";
import { orbitPose, framePoints, placeOnScreen } from "../camera/tour.js";
import { milestonesFor } from "./timeline.js";
import { liveScore } from "./scorecard.js";
import { roofNoteSaid } from "./explain.js";
import { sunPosition } from "../render/solar.js";
import { EVENTS } from "../sim/validate.js";
import { app } from "./panels.js";
import { drawBeside } from "./beside.js";
import { depthWords, meaning, speedAt } from "./depth.js";
import { spotPeaks, spotFlood } from "./spots.js";
import { FLOODS, uLines, highwater, lineAt } from "../world/highwater.js";
import { DEPTH } from "../sim/replay.js";
import { openPlaces } from "./places.js";
import { riverArt, drainArt, hoursArt, gaugeArt } from "./storyart.js";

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
  const frameOf = t => Math.max(0, Math.min(hd.frames - 1, Math.round(t / hd.step)));
  const stageAt = t => hd.stage[frameOf(t)];
  // The figures of a moment: the river at the City gauge, buildings with water at the door and hectares of land
  // under water, at the recorded frame nearest it (milestones.json; without it, the moment showing).
  const figuresAt = t => {
    const k = frameOf(t);
    if (!m) { const s = summary(); return { stage: stageAt(t), wet: s.housesWet, ha: s.wetHa }; }
    return { stage: stageAt(t), wet: m.wet[Math.min(k, m.wet.length - 1)], ha: m.land[Math.min(k, m.land.length - 1)] / 10 };
  };
  const ha = v => `${v.toFixed(v < 10 ? 1 : 0)} ha`;
  const metres = v => `${v.toFixed(2)} m`;
  const hoursBefore = Math.round(hd.peak / 3600), end = r.duration;
  const live = () => {
    const s = summary();
    return `${when(S.time)}${SEP}river ${S.stage.toFixed(2)} m${SEP}${s.housesWet} buildings with water at the door`;
  };
  const mark = k => m?.marks.find(x => x.kind === k && x.at);
  const first = mark("first"), drain = mark("drain"), road = mark("road"), rise = mark("rise"), miss = m?.missed;
  // A view that frames the water at moment t: the land over 30 cm deep then (from the recording), with another
  // flood's deepest water (spots.bin) when `extra` names one, fitted into the part of the screen the card leaves free.
  // With `at` (a stop's marker) the marker must show too, and only the water within `reach` m of it is framed.
  const markerAt = at => { const q = pinAt(at), p = spot([(q.i + 0.5) * S.DX, (q.j + 0.5) * S.DX]); return [p.x, p.y + 5, p.z, 1]; };
  const frameWater = (t, extra = "", at = null, reach = Infinity) => wetPoints(r, t, 0.3, extra).then(p => {
    const k = at && markerAt(at), use = k ? p.filter(q => Math.hypot(q[0] - k[0], q[2] - k[2]) < reach) : p;
    return framePoints(use, k) || (at ? near(at) : world.framePose());
  });
  // A close view of a stop's marker at moment t (near), pulled back and up in steps until the marker and 45% of the
  // water within 150 m of it sit clear of the card: a small window's card covers more of the view.
  const nearFit = async (at, t, dist = 400, el = 44) => {
    const k = markerAt(at), pts = (await wetPoints(r, t, 0.05)).filter(q => Math.hypot(q[0] - k[0], q[2] - k[2]) < 150);
    let pose;
    for (let n = 0; n < 6; n++) {
      pose = near(at, dist * 1.15 ** n, el + 4 * n);
      if (placeOnScreen([k], pose).free && (!pts.length || placeOnScreen(pts, pose).free >= 0.45)) break;
    }
    return pose;
  };
  // A wide view, pulled back and up in steps until 45% of the land over 30 cm deep at moment t sits clear of the card.
  const wideFit = async (t, make) => {
    const pts = await wetPoints(r, t, 0.3);
    let pose;
    for (let n = 0; n < 10; n++) { pose = make(1.12 ** n, 3 * n); if (!pts.length || placeOnScreen(pts, pose).free >= 0.45) break; }
    return pose;
  };
  // The story is seven main stops, in the order the flood did them. A main stop can offer side trips ("More on
  // this", `more`): cards with their own moment and view that the visitor opens from it and comes back from, not
  // counted in the story's progress (tour.js). Main cards keep to about 45 words, side cards to about 70.
  const out = { stations: null, year, sep: SEP, when, spot, figuresAt, seen: null };
  const side = s => ({ ...s, isSide: true, live });
  const LONGMON = { 2022: "February", 2011: "January", 1974: "January" }, MONTHS = { 2022: "Feb", 2011: "Jan", 1974: "Jan" };
  const others = EVENTS.filter(e => e.year !== +year);
  const TIDE = 1;                                  // a normal high tide at the City, m AHD (about mean high water springs)
  // The published peak where the record replayed here differs (1974: hourly Port Office readings top out at 5.43 m;
  // the published City peak is 5.45 m).
  const published = () => { const e = EVENTS.find(x => x.year === +year); return e && Math.abs(e.peak - hd.peakLevel) >= 0.005 ? ` in the hourly readings replayed here (${e.peak.toFixed(2)} m published)` : ""; };
  const most = a => (a?.length ? Math.max(...a) : null);
  const worst = y => most(app.milestones?.events?.[y]?.wet);

  // ---------- 1. the flood, and how the river slopes ----------
  const g = gauge(), slopeAt = Math.round((m?.marks[0]?.t ?? hd.peak / 2) * 0.6 / 600) * 600;
  // How far the river falls across the map at the peak, and over how many km of river (the held cells' ends).
  const fall = stage => {
    let hi = -Infinity, lo = Infinity, k0 = Infinity, k1 = -Infinity;
    for (const c of S.held || []) {
      const v = riverLevel(stage, c), k = S.riverKm?.[c] ?? 0;
      hi = Math.max(hi, v); lo = Math.min(lo, v); k0 = Math.min(k0, k); k1 = Math.max(k1, k);
    }
    return { drop: hi - lo, km: k1 - k0 };
  };
  const slope = g && side({
    title: "A river that slopes",
    body: () => {
      const f = fall(stageAt(slopeAt)), p = fall(hd.peakLevel);
      return `A flood doesn't lie flat: the river runs downhill to the sea. Now it stands ${metres(f.drop)} higher where it enters this map than where it leaves, ${f.km.toFixed(1)} km downstream, and at the peak ${metres(p.drop)}. The model tilts its river to match levels recorded along it in past floods. The banks start full, so a few riverside buildings are wet from the start.`;
    },
    pose: () => {
      // looking upstream along the river from downstream of the gauge, high enough to see both banks
      const t = spot(g.at), u = spot(g.up), az = THREE.MathUtils.radToDeg(Math.atan2(t.x - u.x, t.z - u.z));
      return wideFit(slopeAt, (k, e) => orbitPose(u, az, 30 + e, 1700 * k));
    },
    at: slopeAt,
    art: () => riverArt({ peakLevel: hd.peakLevel }),
  });
  const opening = {
    title: `The ${month} flood`,
    first: true,
    hint: `Drag to look around and ${touch ? "pinch" : "scroll"} to zoom. The story waits while you read.`,
    pose: () => frameWater(0),
    body: () => `This is Brisbane's city centre today, with the ${month} flood replayed on it by a flood model. At ${when(0)} the river stood at ${metres(stageAt(0))}, ${stageAt(0) > 1.5 ? `${stageAt(0) - TIDE >= 0.95 ? "a metre" : metres(stageAt(0) - TIDE)} above a normal high tide, ` : ""}and still rising: ${hoursBefore} hours to the peak.`,
    at: 0,
    live,
    more: slope ? [slope] : [],
  };

  // ---------- 2–4. the rise: behind the riverfront, up through the drains, the fastest hour ----------
  const firstS = first && {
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
    pose: () => nearFit(first.at, first.t),
  };
  const drainS = drain && {
    at: drain.t,
    title: "Up through the drains",
    body: () => `This hollow${drain.detail ? " " + inPlace(drain.detail) : ""} has filled, though nothing joins it to the river over the ground. The river has backed up the stormwater pipes and is coming up out of the street drains. The pipes are shaded by how full they are.`,
    pin: drain.at,
    pose: () => nearFit(drain.at, drain.t, 520, 62),
    mode: "depth",
    art: () => drainArt({ at: drain.at }),
    act: (el, c) => {
      html(el, `<p class="act-q">Switch between the model's own view (its 5 m squares by depth, and the pipes) and the street as you'd see it.</p>${seg([["depth", "Pipes and depths"], ["real", "As it looks"]], "depth")}`);
      onSeg(el, v => c.setWaterMode(v));
    },
  };
  const roadS = road && side({
    at: road.t,
    title: "The first main road goes under",
    body: () => `By ${when(road.t)} ${road.detail} has more than 15 cm of water along it: the first main road to go under. Water that deep hides kerbs, holes and open drains, and moving water 15 cm deep can float a small car.`,
    pin: road.at,
    pose: () => nearFit(road.at, road.t),
    act: (el, c) => {
      const q = html(el, `<p class="act-q">See it from the footpath: step into the street, look around, then come back up to the story.</p><div class="act-row"><button class="btn">Stand in this street</button></div>`);
      q("button").addEventListener("click", () => c.walk(pinAt(road.at)));
    },
  });
  const riseS = rise && {
    at: rise.t,
    title: "The fastest hour",
    body: () => `From ${when(rise.t)}, ${rise.detail.replace(" wet in an hour", "")} get water at the door in a single hour, the fastest of the flood${rise.where ? `, many ${inPlace(rise.where)}` : ""}. The ground here sits just under the peak, so a few centimetres more river reaches whole streets at once.`,
    pin: rise.at,
    pose: () => frameWater(rise.t, "", rise.at, 450),
    art: () => m?.wet && hoursArt({ wet: m.wet, step: m.step || hd.step, rise: rise.t, peak: hd.peak, clock: t => hhmm(local(hd.clock0 + t * 1000)), day: t => { const d = local(hd.clock0 + t * 1000); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; } }),
    act: (el, c) => {
      const lo = Math.max(0, rise.t - 1800), hi = Math.min(hd.peak, rise.t + 3600);
      const q = html(el, `<p class="act-q">Drag through the hour and watch the pink roofs spread.</p><div class="act-row"><input type="range" min="${lo}" max="${hi}" step="600" value="${rise.t}" aria-label="Time"><output></output></div><p class="act-out"></p>`);
      const rg = q("input"), out = q("output"), line = q(".act-out");
      const draw = () => { out.textContent = hhmm(local(hd.clock0 + +rg.value * 1000)); line.innerHTML = `<b>${figuresAt(+rg.value).wet}</b> buildings with water at the door`; };
      draw();
      rg.addEventListener("input", () => { out.textContent = hhmm(local(hd.clock0 + +rg.value * 1000)); c.art({ t: +rg.value }); c.seek(+rg.value).then(draw); });
    },
  };
  // The darkest moment between the first road going under and the peak, if the flood rose through a night.
  const from = road?.t ?? first?.t ?? 0, place = road?.at ?? rise?.at ?? first?.at;
  let dark = null, low = -0.15;
  for (let t = from + hd.step; t < hd.peak - hd.step && place; t += hd.step) {
    const a = sunPosition(hd.clock0 + t * 1000).alt;
    if (a < low) { low = a; dark = t; }
  }
  const darkS = dark !== null && side({
    at: dark,
    title: "The city empties overnight",
    body: () => `Through the night the river keeps rising: ${metres(stageAt(dark))} at ${when(dark)}. Where the water crosses a road, the road is closed (the red and white barriers), and the city empties. The cars and people are drawn for the look, fewer as the river rises; the model doesn't count them.`,
    pin: place,
    pose: () => nearFit(place, dark, 320, 40),
    act: (el, c) => {
      const q = html(el, `<p class="act-q">Stand in the street at night, with the water and the barriers.</p><div class="act-row"><button class="btn">Stand here</button></div>`);
      q("button").addEventListener("click", () => c.walk(pinAt(place)));
    },
  });
  const mids = [firstS, drainS, riseS].filter(Boolean).sort((a, b) => a.at - b.at).map(s => ({ ...s, live, more: [] }));

  // ---------- 5. the peak (the guess), and where the model and Council disagree ----------
  // The guess: whichever way the visitor arrives (Next, a chapter, Back), the stop first goes to a fixed moment two
  // hours before the peak and asks there, then plays on to the peak once they've answered. Its side trip shows only
  // once it has been answered, so it can't give the answer away.
  const ask = Math.max(0, Math.round((hd.peak - 7200) / hd.step) * hd.step), fa = figuresAt(ask);
  const peakStop = {
    title: "The peak",
    gate: true,
    ask,
    art: () => gaugeArt({ peakLevel: hd.peakLevel, year, open: () => !!peakStop.open, guess: () => peakStop.guess }),
    act: (el, c) => {
      const s = peakStop;
      if (s.open) {
        const off = s.guess - hd.peakLevel, close = Math.abs(off) < 0.15;
        html(el, `<p class="act-q">You guessed ${s.guess.toFixed(2)} m. ${close ? "Close: it" : "It"} peaked at ${hd.peakLevel.toFixed(2)} m, ${Math.abs(off) < 0.005 ? "spot on" : `${Math.abs(off).toFixed(2)} m ${off > 0 ? "lower" : "higher"} than your guess`}.</p>`);
        return;
      }
      const from = Math.min(6, Math.max(2, fa.stage)).toFixed(2);   // the slider starts at the river now
      const q = html(el, `<p class="act-q">At ${hhmm(local(hd.clock0 + ask * 1000))} the river is ${metres(fa.stage)} and rising. How high will it go at the City gauge?</p><div class="act-row"><input type="range" min="2" max="6" step="0.01" value="${s.guess ?? from}" aria-label="Your guess, metres above sea level"><output></output><button class="btn main">Show me</button></div>`);
      const rg = q("input"), out = q("output");
      const draw = () => { out.textContent = `${(+rg.value).toFixed(2)} m`; c.art({ guess: +rg.value }); };
      draw();
      rg.addEventListener("input", draw);
      q("button").addEventListener("click", () => { s.guess = +rg.value; c.release(); });
    },
    body: () => {
      if (!peakStop.open) return `At ${when(ask)}, two hours before the peak, the river stands at ${metres(fa.stage)} and is still rising. ${fa.wet} buildings have water at the door. The hatching is Council's map of where the ${year} flood reached.`;
      const f = figuresAt(hd.peak);
      return `At ${when(hd.peak)} the river peaks at ${hd.peakLevel.toFixed(2)} m at the City gauge${published()}. ${f.wet} buildings have water at the door and ${ha(f.ha)} of streets and parks are under water. The hatching is Council's map of where it reached.`;
    },
    pose: () => frameWater(hd.peak),
    at: hd.peak,
    compare: year,
    live,
    more: [],
  };
  const missS = miss && side({
    title: "Where the model and Council disagree",
    body: () => {
      // The overall score is the model's deepest water so far against Council's map, so it is said only once the
      // recording stands at this stop's moment.
      const sc = Math.abs(sim.playTime - hd.peak) < 60 ? liveScore() : null;
      const overall = sc ? ` Overall, the model's water covers ${Math.round(100 * sc.hits / sc.mapped)}% of the land Council mapped, and wets ${sc.falseAlarms.toFixed(1)} ha it didn't.` : "";
      return `Council mapped these ${miss.ha.toFixed(1)} ha ${miss.where} under water in ${year}; the model keeps them dry. ${miss.why === "above"
        ? "Here the real flood stood higher than the model's river, which slopes evenly between gauges."
        : "The ground is below the river's peak, but no path over the ground or filled pipe reaches it: a leaking valve or rain on the day might explain it."}${overall}`;
    },
    pin: miss.at,
    pose: () => nearFit(miss.at, hd.peak, 420, 52),
    at: hd.peak,
    compare: year,
    act: (el, c) => {
      html(el, `<p class="act-q">Turn Council's map off and on to see the patch the model leaves dry.</p>${seg([["on", "Council's map on"], ["off", "Off"]], "on")}`);
      onSeg(el, v => c.compare(v === "on" ? year : 0));
    },
  });

  // ---------- 6. standing in it ----------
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
  // The past flood lines (world/highwater.js) at the marker, while they're switched on: which of the other floods'
  // lines stand above the water there now, or that they are all under it.
  const linesHere = c => {
    if (!uLines.value || !highwater.ready) return "";
    const x = cellX(c % S.NX), z = cellZ((c / S.NX) | 0), top = groundCell(c) + S.h[c];
    const k = FLOODS.map((f, n) => ({ f, l: f.year !== +year && lineAt(n, x, z) })).filter(q => q.l);
    const up = k.filter(q => q.l.level > top + 0.05).map(q => q.f.year).sort((a, b) => b - a);
    if (up.length) return ` The line${up.length > 1 ? "s" : ""} on the walls show${up.length > 1 ? "" : "s"} where the ${up.join(" and ")} flood${up.length > 1 ? "s" : ""} reached here.`;
    return k.length ? ` The other floods' lines on the walls are under the water here.` : "";
  };
  const standS = stand && {
    title: "Standing in it",
    arrive: findWade,
    body: () => {
      const where = rise?.where ? ` ${inPlace(rise.where)}` : "";
      if (!wade) return `At the peak the water${where} has spread through the streets around the marker. It looks shallow from the map, not from the footpath.`;
      const c = wade.j * S.NX + wade.i, d = S.h[c];
      return `At the peak the water${where} is ${metres(d)} at the marker, ${depthWords(d)}. ${meaning(d, speedAt(c))} It looks shallow from the map, not from the footpath.${linesHere(c)}`;
    },
    pin: stand.at,
    pose: () => nearFit(stand.at, hd.peak, 260, 36),
    at: hd.peak,
    compare: year,
    act: (el, c) => {
      const q = html(el, `<p class="act-q">Step into the water at the peak and look around.</p><div class="act-row"><button class="btn main">Stand in the water</button></div>`);
      q("button").addEventListener("click", () => c.walk(() => wade || pinAt(stand.at)));   // onto the marker itself, once found
    },
    live,
    more: [],
  };

  // ---------- 7. what it came to: the flood summed up, then beside the others, and the water going down ----------
  const besideS = side({
    title: "Beside the other floods",
    body: () => `The purple line shows the furthest another flood reached. How they compare, by the river's peak at the City gauge and the most buildings with water at their doors: ${[EVENTS.find(e => e.year === +year), ...others].map((e, k) => `${MONTHS[e.year]} ${e.year}, ${e.peak.toFixed(2)} m${worst(e.year) ? `, ${worst(e.year)}${k ? "" : " buildings"}` : ""}`).join("; ")}.`,
    pose: () => frameWater(hd.peak, String(others[0].year)),
    at: hd.peak,
    act: el => {
      const was = app.beside;
      const pick = y => { app.beside = y; drawBeside(); };
      html(el, `<p class="act-q">Set another flood beside this one.</p>${seg([...others.map(e => [String(e.year), `${MONTHS[e.year]} ${e.year}`]), ["", "Off"]], String(others[0].year))}`);
      onSeg(el, pick);
      pick(String(others[0].year));
      return () => { app.beside = was; drawBeside(); };
    },
  });
  const after = rise || road || first;
  const downS = side({
    title: "The water goes down",
    body: () => `By ${when(end)} the river is down to ${metres(stageAt(end))}. Water still stands in hollows the drains can't empty, and where it has gone it leaves mud. The mud is drawn for the look: the model follows the water, not the silt. The recording ends here, ${Math.round((end - hd.peak) / 3600)} hours after the peak.`,
    pin: after?.at,
    pose: () => (after ? nearFit(after.at, end, 320, 42) : world.framePose()),
    at: end,
  });
  // The next flood's story: 2022 → 2011 → 1974 → 2022, so going on from each reaches all three.
  const NEXT = { 2022: 2011, 2011: 1974, 1974: 2022 }, next = NEXT[year] || 2022;
  // The building the visitor opened a card on along the way (tour.js sets `out.seen` to its door cell), at its worst.
  const seenLine = () => {
    const c = out.seen && out.seen.j * S.NX + out.seen.i, hs = c != null && S.houses.find(h => h.ring.includes(c));
    const f = hs && spotFlood(String(year), hs.ring);
    if (!f) return "";
    const name = hs.name || "The building you looked at";
    return f.peak >= 0.05 ? ` ${name}${hs.name ? ", which you looked at," : ""} had ${metres(f.peak)} at its door.` : ` ${name}${hs.name ? ", which you looked at," : ""} stayed dry at its door.`;
  };
  const ending = {
    title: "What it came to",
    last: true,
    body: () => {
      const w = most(m?.wet), land = most(m?.land);
      const sum = w != null
        ? `At its worst the ${month} flood put water at the door of ${w} buildings in this part of the city, with ${ha(land / 10)} of streets and parks under water.`
        : `The ${month} flood peaked at ${hd.peakLevel.toFixed(2)} m at the City gauge.`;
      const rest = others.filter(e => worst(e.year) != null);
      const cmp = rest.length ? ` ${rest.map((e, k) => `${k ? "in" : "In"} ${LONGMON[e.year]} ${e.year}${k ? "," : " it was"} ${worst(e.year)}${k ? "" : " buildings"}`).join("; ")}.` : "";
      const guess = peakStop.guess != null ? ` You guessed ${peakStop.guess.toFixed(2)} m for the peak; it reached ${hd.peakLevel.toFixed(2)} m.` : "";
      return sum + cmp + seenLine() + guess;
    },
    pose: () => frameWater(hd.peak),                   // the whole of this flood at its worst, to find your street in
    at: hd.peak,
    act: (el, c) => {
      const q = html(el, `<p class="act-q">The river at the City gauge has passed major flood level (3.5 m) three times since 1974, in 1974, 2011 and 2022, and ground that went under once can go under again.<span class="act-long"> Find your street to see how deep each flood came there.</span></p>`
        + `<div class="act-row"><button class="btn main" data-a="find">Find a place</button><button class="btn" data-a="walk">Walk the streets</button><button class="btn" data-a="next">Try the ${next} story</button></div>`
        + `<p class="act-links"><a class="linkbtn" href="https://floodwise.brisbane.qld.gov.au/" target="_blank" rel="noopener">Council's FloodWise report<span class="act-long"> for an address</span></a><span class="sep">·</span><button class="linkbtn" data-a="share">Copy a link<span class="act-long"> to this moment</span></button></p>`);
      q('[data-a="find"]').addEventListener("click", () => { c.explore(); openPlaces(true); });
      q('[data-a="walk"]').addEventListener("click", () => c.walkStreets());
      q('[data-a="next"]').addEventListener("click", () => c.story(next));
      q('[data-a="share"]').addEventListener("click", () => c.share());
    },
    live,
    more: [besideS, downS],
  };

  // Side trips belong to their stop, or to the nearest main stop there is when a flood has no such mark.
  const host = (...c) => c.find(Boolean);
  const hostOf = s => mids.find(x => x.title === s?.title);
  if (roadS) host(hostOf(drainS), hostOf(firstS), hostOf(riseS), peakStop).more.push(roadS);
  if (darkS) host(hostOf(riseS), peakStop).more.push(darkS);
  if (missS) peakStop.more.push(missS);

  const st = [opening, ...mids, peakStop, standS, ending].filter(Boolean);
  // where "Walk the streets" puts you: the fastest-rise street if there is one
  const walkTo = (rise || first || road)?.at;
  if (walkTo) ending.walk = walkTo;
  for (const s of st) for (const x of [s, ...(s.more || [])]) if (Array.isArray(x.pin)) x.pin = pinAt(x.pin);
  out.stations = st;
  return out;
}

// Land cells over `min` m deep at moment t of recording r (and, with `extra`, over `min` in that recording's deepest
// water, spots.bin), as world points [x, y, z, weight]: what a stop that frames the water has to fit in.
export async function wetPoints(r, t, min = 0.3, extra = "") {
  const k = Math.max(0, Math.min(r.header.frames - 1, Math.round(t / r.header.step)));
  await r.ready(k);
  const f = r.frame(k), wet = new Float32Array(S.NX * S.NY);
  if (f) for (let i = 0; i < r.cells.length; i++) wet[r.cells[i]] = DEPTH[f.d[i]];
  else wet.set(S.h);
  const more = extra ? spotPeaks(extra) : null;
  if (more) for (let c = 0; c < wet.length; c++) wet[c] = Math.max(wet[c], DEPTH[more[c]]);
  const pts = [], half = S.NX * S.DX / 2, halfz = S.NY * S.DX / 2;
  for (let c = 0; c < wet.length; c++) {
    const d = wet[c];
    if (d < min || S.kind[c] === KIND.CHANNEL || S.kind[c] === KIND.BUILDING) continue;
    const x = ((c % S.NX) + 0.5) * S.DX - half, z = (((c / S.NX) | 0) + 0.5) * S.DX - halfz;
    pts.push([x, groundAt(x, z) + d, z, Math.min(2, d)]);
  }
  return pts;
}
