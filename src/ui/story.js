// The guided story of a recorded CBD flood: the stops of the tour (ui/tour.js) when the CBD is showing. Each
// stop is a moment of the recording, a camera view and a short card. The moments and places come from
// milestones.json (tools/cbd/milestones.mjs, read from the same recordings), so the cards describe what the
// recording shows. The figures on a card (river level, buildings wet, land under water) are those of the stop's own
// moment, from the recording's header and milestones.json (`figuresAt`), so they are right before it lands; the
// live line under the card says what is showing now as the recording plays toward it.
// Each stop is one picture: where the camera stands and how it moves is in storyshots.js, by eye; the card says one
// thing about it, in about 30 words. Some stops play the water in (`roll`): the last hour to the stop's moment runs
// while the camera moves, so what the card says can be seen happening.
import * as THREE from "three/webgpu";
import { S, KIND, summary, riverLevel } from "../sim/solver.js";
import { quality } from "../render/engine.js";
import { sim } from "../sim/client.js";
import { groundAt, groundCell, cellX, cellZ } from "../world/layout.js";
import * as world from "../world/index.js";
import { orbitPose, placeOnScreen } from "../camera/tour.js";
import { milestonesFor } from "./timeline.js";
import { liveScore } from "./scorecard.js";
import { roofNoteSaid } from "./explain.js";
import { sunPosition } from "../render/solar.js";
import { EVENTS } from "../sim/validate.js";
import { app } from "./panels.js";
import { drawBeside } from "./beside.js";
import { depthWords, meaning, speedAt } from "./depth.js";
import { spotFlood } from "./spots.js";
import { FLOODS, uLines, highwater, lineAt } from "../world/highwater.js";
import { DEPTH } from "../sim/replay.js";
import { openMoment, shotFor } from "./storyshots.js";
import { openPlaces } from "./places.js";
import { riverArt, drainArt, hoursArt, gaugeArt } from "./storyart.js";
import { clock12 } from "./when.js";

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
const hhmm = clock12;   // one clock for the whole page (ui/when.js)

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
const inPlace = w => (w.startsWith("near ") ? w : "in " + w);
// A plain view of a spot, for a stop with no shot of its own: from the south-west, or near the tile's edge from outside it,
// looking in, so the view doesn't run off the end of the city.
const near = (at, dist = 400, el = 44, az = null) => {
  const p = spot(at), ox = p.x / (S.NX * S.DX / 2), oz = p.z / (S.NY * S.DX / 2);
  const edge = Math.max(Math.abs(ox), Math.abs(oz)) > 0.55;
  return orbitPose(p, az !== null ? az : edge ? THREE.MathUtils.radToDeg(Math.atan2(ox, oz)) : -40, edge ? Math.max(el, 56) : el, dist);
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
  const clock = t => hhmm(local(hd.clock0 + t * 1000));
  const when = t => { const d = local(hd.clock0 + t * 1000); return `${hhmm(d)} on ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };
  const d0 = local(hd.clock0), month = `${LONG[d0.getUTCMonth()]} ${d0.getUTCFullYear()}`;
  const frameOf = t => Math.max(0, Math.min(hd.frames - 1, Math.round(t / hd.step)));
  const stageAt = t => hd.stage[frameOf(t)], end = r.duration;
  // The figures of a moment: the river at the City gauge, buildings with water at the door and hectares of land
  // under water, at the recorded frame nearest it (milestones.json; without it, the moment showing).
  const figuresAt = t => {
    const k = frameOf(t);
    if (!m) { const s = summary(); return { stage: stageAt(t), wet: s.housesWet, ha: s.wetHa }; }
    return { stage: stageAt(t), wet: m.wet[Math.min(k, m.wet.length - 1)], ha: m.land[Math.min(k, m.land.length - 1)] / 10 };
  };
  const ha = v => `${v.toFixed(v < 10 ? 1 : 0)} ha`;
  const metres = v => `${v.toFixed(2)} m`;
  const live = () => {
    const s = summary();
    return `${when(S.time)}${SEP}river ${S.stage.toFixed(2)} m${SEP}${s.housesWet} buildings with water at the door`;
  };
  const mark = k => m?.marks.find(x => x.kind === k && x.at);
  const first = mark("first"), drain = mark("drain"), road = mark("road"), rise = mark("rise"), miss = m?.missed;

  // ---------- light ----------
  // A picture that can be taken in daylight is: the first moment from t on (or before it, with back) that the sun is up.
  const sun = t => sunPosition(hd.clock0 + t * 1000).alt;
  const daylight = (t, step = hd.step, alt = 0.17) => { for (let q = t; q >= 0 && q <= end; q += step) if (sun(q) > alt) return q; return t; };
  // Too dark at t for the picture to show its water: the first good daylight from there (or before, with back).
  const lit = (t, step = hd.step) => (sun(t) > 0.09 ? t : daylight(t, step, 0.3));
  const openAt = openMoment(hd);

  // ---------- the shots (storyshots.js) as poses ----------
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const cellOf = ([x, z]) => pinAt([x + S.NX * S.DX / 2, z + S.NY * S.DX / 2]);
  const markOf = key => { const q = shotFor(year, key)?.mark; return q && cellOf(q); };
  const markerAt = ({ i, j }) => { const p = V(cellX(i), 0, cellZ(j)); return [p.x, groundAt(p.x, p.z) + 1, p.z, 1]; };
  // An aerial, pulled back and up in steps until its marker and 45% of the water it is about (over `min` m deep, within
  // `reach` m of the marker, or all of it) sit clear of the card: a small window's card covers more of the view.
  const aerial = async (key, t, { pin = null, reach = 150, min = 0.05, share = 0.45, q = shotFor(year, key) } = {}) => {
    if (q.phone && quality === "low") q = q.phone;
    const p = pin && markerAt(pin), T = ([x, z]) => V(x, groundAt(x, z), z);
    const pts = (await wetPoints(r, t, min)).filter(w => !p || Math.hypot(w[0] - p[0], w[2] - p[2]) < reach);
    let a, k = 1, up = 0;
    for (let n = 0; n < 12; n++, k *= 1.12, up += 2) {
      a = orbitPose(T(q.at), q.az, Math.min(75, q.el + up), q.dist * k);
      if ((!p || placeOnScreen([p], a).free) && (!pts.length || placeOnScreen(pts, a).free >= share)) break;
    }
    const e = q.to; if (!e) return a;
    const b = orbitPose(T(e.at || q.at), e.az ?? q.az, Math.min(75, (e.el ?? q.el) + up), (e.dist ?? q.dist) * k);
    // the move mustn't end with the marker or the water behind the card
    const ok = (!p || placeOnScreen([p], b).free) && (!pts.length || placeOnScreen(pts, b).free >= share - 0.05);
    return { ...a, to: ok ? b : null, secs: q.secs };
  };
  // A shot on foot. The eye keeps 0.7 m clear of the water at the stop's moment.
  const street = async (key, t) => {
    const q = shotFor(year, key);
    if (q.phone && quality === "low") return aerial(key, t, { pin: markOf(key), q: q.phone });
    const wet = await wetAt(r, t);
    const E = ([x, z, h]) => { const c = cellOf([x, z]); return V(x, groundAt(x, z) + Math.max(h, wet[c.j * S.NX + c.i] + 0.7), z); };
    const L = ([x, z, h]) => V(x, groundAt(x, z) + h, z);
    const at = (eye, look) => ({ pos: E(eye), target: L(look) }), e = q.to;
    return { street: true, ...at(q.eye, q.look), to: e ? at(e.eye || q.eye, e.look || q.look) : null, secs: q.secs };
  };

  // The story is seven main stops, in the order the flood did them, after a first picture taken in daylight. A main stop
  // can offer side trips ("More on this", `more`): cards with their own moment and view that the visitor opens from it and
  // comes back from, not counted in the story's progress (tour.js).
  const out = { stations: null, year, sep: SEP, when, spot, figuresAt, seen: null };
  const side = s => ({ ...s, isSide: true, live });
  const MONTHS = { 2022: "Feb", 2011: "Jan", 1974: "Jan" };
  const others = EVENTS.filter(e => e.year !== +year);
  // The published peak where the record replayed here differs (1974: hourly Port Office readings top out at 5.43 m;
  // the published City peak is 5.45 m).
  const published = () => { const e = EVENTS.find(x => x.year === +year); return e && Math.abs(e.peak - hd.peakLevel) >= 0.005 ? ` in the hourly readings replayed here (${e.peak.toFixed(2)} m published)` : ""; };
  const most = a => (a?.length ? Math.max(...a) : null);
  const worst = y => most(app.milestones?.events?.[y]?.wet);

  // ---------- 1. the flood, and how the river slopes ----------
  const g = gauge();
  // How far the river falls across the map at a level, and over how many km of river (the held cells' ends).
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
      const f = fall(stageAt(openAt)), p = fall(hd.peakLevel);
      return `A flood doesn't lie flat: the river runs downhill to the sea. Here it stands ${metres(f.drop)} higher where it enters this map than where it leaves, ${f.km.toFixed(1)} km downstream. At the peak, ${metres(p.drop)}.`;
    },
    pose: async () => {
      // looking upstream along the river from downstream of the gauge, high enough to see both banks
      const t = spot(g.at), u = spot(g.up), az = THREE.MathUtils.radToDeg(Math.atan2(t.x - u.x, t.z - u.z)), pts = await wetPoints(r, openAt, 0.3);
      let a, k = 1, e = 0;
      for (let n = 0; n < 14; n++, k *= 1.1, e += 2.5) { a = orbitPose(u, az, 30 + e, 1500 * k); if (!pts.length || placeOnScreen(pts, a).free >= 0.45) break; }
      return { ...a, to: orbitPose(u, az + 5, 30 + e, 1440 * k), secs: 16 };
    },
    at: openAt, wide: true,
    art: () => riverArt({ peakLevel: hd.peakLevel }),
  });
  const wait = (hd.peak - openAt) / 3600, before = wait > 22 && wait < 26 ? "a day" : `${Math.round(wait)} hours`;
  const f0 = figuresAt(openAt), early = first && openAt > first.t;
  const opening = {
    title: `The ${month} flood`,
    first: true,
    enter: roofNoteSaid,
    hint: `Drag to look around, ${touch ? "pinch" : "scroll"} to zoom.`,
    pose: () => aerial("open", openAt, { min: 0.3 }),
    body: () => (early
      ? `This is Brisbane's centre ${before} before the river peaked. ${f0.wet} buildings already have water at the door: they have the pink roofs. Here is how it got there.`
      : `This is Brisbane's centre ${before} before the river peaked. The river is high, but most streets are still dry. A pink roof means water at the door.`),
    at: openAt,
    live,
    wide: true,
    more: slope ? [slope] : [],
  };

  // ---------- 2–4. the rise: behind the riverfront, up through the drains, the fastest hour ----------
  // On foot, because the water comes in under the raised expressway, which hides it from the air; in the first light if it
  // came in the dark.
  const firstS = first && {
    at: lit(first.t),
    title: "Water gets behind the riverfront",
    body: () => `${first.detail || "This building"} is the first building back from the river to get water at its door. The river has come up over the low ground under the expressway to reach it.`,
    act: (el, c) => {
      const q = html(el, `<div class="act-row"><button class="btn">How deep did it get here?</button></div>`);
      q("button").addEventListener("click", () => c.inspectNear(first.at));
    },
    pin: first.at,
    note: () => first.detail || "",
    roll: { from: 0, secs: 8 },
    pose: () => street("first", firstS.at),
  };
  if (firstS) firstS.roll.from = Math.max(0, firstS.at - 3600);
  // The street that fills from its own drains: Merivale Street in South Brisbane, 400 m back from the river. The moment is
  // read from the recording: the water over the marker first at least `deep` m, in daylight if the flood gave it one.
  const drainPin = drain && markOf("drain");
  const drainS = drain && {
    at: drain.t,                                      // found below (`settle`), once the recording has been read
    title: "Up through the drains",
    body: () => `This street is ${Math.round(riverWay(drainPin) / 50) * 50} m from the river, and no water has come over the ground. The river has pushed back up the stormwater pipes and out of the drains in the gutter.`,
    pin: drainPin,
    note: () => "At the drain",
    roll: { from: 0, secs: 12 },
    pose: () => street("drain", drainS.at),
    shots: { street: () => street("drain", drainS.at), pipes: () => aerial("pipes", drainS.at, { pin: drainPin }) },
    art: () => drainArt({ at: [cellX(drainPin.i) + S.NX * S.DX / 2, cellZ(drainPin.j) + S.NY * S.DX / 2] }),
    act: (el, c) => {
      html(el, seg([["street", "At the drain"], ["pipes", "The pipes below"]], "street"));
      onSeg(el, v => { c.setWaterMode(v === "pipes" ? "depth" : "real"); c.look(v); });
    },
  };
  const roadPin = road && (markOf("road") || pinAt(road.at));
  const roadS = road && side({
    at: road.t,
    title: "The first main road goes under",
    body: () => `By ${clock(road.t)} part of ${road.detail} has more than 15 cm of water on it. That hides kerbs, holes and open drains, and moving water that deep can float a small car.`,
    pin: roadPin,
    pose: () => street("road", road.t),
    act: (el, c) => {
      const q = html(el, `<div class="act-row"><button class="btn">Walk around here</button></div>`);
      q("button").addEventListener("click", () => c.walk(roadPin));
    },
  });
  const hourEnd = rise && Math.min(hd.peak, rise.t + 3600);
  const riseS = rise && {
    at: hourEnd,
    title: "The fastest hour",
    body: () => `In one hour, ${rise.detail.replace(" more buildings wet in an hour", "")} more buildings get water at the door${rise.where ? `, many ${inPlace(rise.where)}` : ""}. The ground here sits just under the peak, so a little more river reaches whole streets at once.`,
    pin: markOf("rise") || rise.at,
    roll: { from: rise.t, secs: 10 },
    pose: () => aerial("rise", hourEnd, { pin: riseS.pin, reach: 250 }),
    art: () => m?.wet && hoursArt({ wet: m.wet, step: m.step || hd.step, rise: rise.t, peak: hd.peak, clock, day: t => { const d = local(hd.clock0 + t * 1000); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; } }),
    act: (el, c) => {
      const lo = rise.t, hi = hourEnd;
      const q = html(el, `<div class="act-row"><input type="range" min="${lo}" max="${hi}" step="600" value="${hi}" aria-label="Go through the hour"><output></output></div>`);
      const rg = q("input"), out = q("output");
      const draw = () => { out.textContent = clock(+rg.value); };
      draw();
      rg.addEventListener("input", () => { draw(); c.art({ t: +rg.value }); c.seek(+rg.value); });
    },
  };
  // The darkest moment between the first road going under and the peak, if the flood rose through a night.
  const from = road?.t ?? first?.t ?? 0, place = road?.at ?? rise?.at ?? first?.at;
  let dark = null, low = -0.15;
  for (let t = from + hd.step; t < hd.peak - hd.step && place; t += hd.step) {
    const a = sun(t);
    if (a < low) { low = a; dark = t; }
  }
  const darkPin = dark !== null && (markOf("dark") || pinAt(place));
  const darkS = dark !== null && side({
    at: dark,
    title: "The city empties overnight",
    body: () => `Where water crosses a road, the road is closed, and the streets empty. The signs, tape, sandbags, cars and people are drawn for the look; the model only knows the water.`,
    pin: darkPin,
    pose: () => street("dark", dark),
    act: (el, c) => {
      const q = html(el, `<div class="act-row"><button class="btn">Walk around here</button></div>`);
      q("button").addEventListener("click", () => c.walk(darkPin));
    },
  });

  // ---------- 5. the peak (the guess), and where the model and Council disagree ----------
  // The guess: whichever way the visitor arrives (Next, a chapter, Back), the stop first goes to a fixed moment two
  // hours before the peak (or, when that was in the dark, the last of the daylight before it) and asks there, beside the river, then plays on to the peak and rises over the whole flood once
  // they've answered. Its side trip shows only once it has been answered, so it can't give the answer away.
  // (Later if the fastest hour ends after that, so the story never steps back.)
  const ask = Math.max(0, hourEnd || 0, lit(Math.round((hd.peak - 7200) / hd.step) * hd.step, -hd.step)), fa = figuresAt(ask);
  const peakStop = {
    get title() { return this.open ? "The peak" : "Still rising"; },   // (it asks hours before the peak)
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
      const q = html(el, `<p class="act-q">How high will it go?</p><div class="act-row"><input type="range" min="2" max="6" step="0.01" value="${s.guess ?? from}" aria-label="Your guess, metres above sea level"><output></output><button class="btn main">Show me</button></div>`);
      const rg = q("input"), out = q("output");
      const draw = () => { out.textContent = `${(+rg.value).toFixed(2)} m`; c.art({ guess: +rg.value }); };
      draw();
      rg.addEventListener("input", draw);
      q("button").addEventListener("click", () => { s.guess = +rg.value; c.release(); });
    },
    body: () => {
      if (!peakStop.open) {
        const h = (hd.peak - ask) / 3600;
        return `It is ${when(ask)}, ${h > 3 ? `${Math.round(h)} hours` : `${h < 2 ? "less than " : ""}two hours`} before the peak. The river stands at ${metres(fa.stage)} at the City gauge and is still rising.`;
      }
      const f = figuresAt(hd.peak);
      return `At ${clock(hd.peak)} the river peaks at ${hd.peakLevel.toFixed(2)} m${published()}. ${f.wet} buildings have water at the door. The hatching is where Council mapped the real flood.`;
    },
    pose: () => (peakStop.open ? aerial("peak", hd.peak, { min: 0.3 }) : aerial("ask", ask, { min: 9 })),
    at: hd.peak,
    get compare() { return this.open ? year : 0; },
    get wide() { return !!this.open; },
    live,
    more: [],
  };
  const missS = miss && side({
    title: "Where the model and Council disagree",
    body: () => {
      // The overall score is the model's deepest water so far against Council's map, so it is said only once the
      // recording stands at this stop's moment.
      const sc = Math.abs(sim.playTime - endAt()) < 60 ? liveScore() : null;
      const overall = sc ? ` Overall it covers ${Math.round(100 * sc.hits / sc.mapped)}% of the land Council mapped, and wets ${sc.falseAlarms.toFixed(1)} ha it didn't.` : "";
      return `Council mapped these ${miss.ha.toFixed(1)} ha ${miss.where} under water; the model keeps them dry. ${miss.why === "above"
        ? "The real flood stood higher here than the model's evenly sloping river."
        : "No path over the ground or filled pipe reaches this hollow: a leaking valve or rain might explain it."}${overall}`;
    },
    pin: miss.at,
    pose: async () => {
      // back and up until the marker and 45% of the water round it are clear of the card
      const k = markerAt(missS.pin), pts = (await wetPoints(r, hd.peak, 0.05)).filter(w => Math.hypot(w[0] - k[0], w[2] - k[2]) < 150);
      let a, n = 0;
      for (; n < 14; n++) { a = near(miss.at, 300 * 1.12 ** n, Math.min(72, 50 + 2 * n), shotFor(year, "miss")?.az ?? null); if (placeOnScreen([k], a).free && (!pts.length || placeOnScreen(pts, a).free >= 0.45)) break; }
      return a;
    },
    at: endAt(),                                     // in daylight: the comparison is of the deepest water so far
    compare: year,
    act: (el, c) => {
      html(el, seg([["on", "Council's map on"], ["off", "Off"]], "on"));
      onSeg(el, v => c.compare(v === "on" ? year : 0));
    },
  });

  // ---------- 6. standing in it ----------
  // On foot at the peak, or if that came in the dark, at first light after it, and the card says which.
  const standT = daylight(hd.peak), standPin = markOf("stand");
  const standS = {
    title: "Standing in it",
    body: () => {
      const c = standPin.j * S.NX + standPin.i, d = Math.abs(sim.playTime - standT) < 60 ? S.h[c] : out.standDepth;
      return `${standT === hd.peak ? "At the peak" : "At first light after the peak"} the water here is ${metres(d)} deep, ${depthWords(d)}. ${meaning(d, speedAt(c))}`;
    },
    pin: standPin,
    pose: () => street("stand", standT),
    at: standT,
    act: (el, c) => {
      const q = html(el, `<div class="act-row"><button class="btn">Walk around here</button></div>`);
      q("button").addEventListener("click", () => c.walk(standPin));
    },
    live,
    more: [],
  };

  // ---------- 7. what it came to: the flood summed up, then beside the others, and the water going down ----------
  // At the top of the Botanic Gardens, where the three floods differ most plainly: 2022 left these streets dry.
  const besideY = { 2022: "2011", 2011: "1974", 1974: "2011" }[year] || String(others[0].year);
  const besideS = side({
    title: "Beside the other floods",
    body: () => `The purple line is how far another flood came into the streets by the Gardens. River peak at the City gauge, and most buildings with water at the door: ${[EVENTS.find(e => e.year === +year), ...others].map(e => `${e.year}, ${e.peak.toFixed(2)} m${worst(e.year) ? ` and ${worst(e.year)}` : ""}`).join("; ")}.`,
    pin: markOf("beside"),
    pose: () => aerial("beside", endAt(), { pin: besideS.pin }),
    at: endAt(),
    act: el => {
      const was = app.beside;
      const pick = y => { app.beside = y; drawBeside(); };
      html(el, seg([...others.map(e => [String(e.year), `${MONTHS[e.year]} ${e.year}`]), ["", "Off"]], besideY));
      onSeg(el, pick);
      pick(besideY);
      return () => { app.beside = was; drawBeside(); };
    },
  });
  // The last daylight the recording has, after the peak.
  const downAt = Math.max(hd.peak, daylight(end, -hd.step)), downPin = markOf("down");
  const downS = side({
    title: "The water goes down",
    body: () => `By ${when(downAt)} the river is down to ${metres(stageAt(downAt))}, but here the water is still ${metres(out.downDepth)} deep: low ground empties last. The mud is drawn for the look; the model doesn't follow it.`,
    pin: downPin,
    pose: () => street("down", downAt),
    at: downAt,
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
  // At the peak, or if that came in the dark, at first light after it (the live line says the moment).
  function endAt() { return daylight(hd.peak); }
  // What it meant for people, first: the one part of the story the model knows nothing about. Deaths as the Queensland Government gives them, each
  // with its area: 2011, State Library of Queensland and Get Ready Queensland; 1974, Get Ready Queensland; 2022, its statement of
  // 12 October 2022 on the Inspector-General's review. (2011's volunteers: the Museum of Brisbane says about 55,000, others from 12,000, so no count is printed. How the 2011 floods compare with
  // the others in buildings is said at "Beside the other floods".)
  const PEOPLE = {
    2011: "Thirty-three people died in the floods across Queensland that summer. As the river fell, thousands of volunteers came out to help clean up.",
    1974: "Sixteen people died in the floods across Queensland that January, and more than 6,700 homes in Brisbane were flooded.",
    2022: "Thirteen people died in South East Queensland's rain and floods that February and March, by the State government's count.",
  };
  const ending = {
    title: "What it came to",
    last: true,
    body: () => {
      const w = most(m?.wet);
      const sum = w != null
        ? `At its highest, the water in this model reaches the door of ${w} buildings in this part of the city.`
        : `The river peaked at ${hd.peakLevel.toFixed(2)} m at the City gauge.`;
      const guess = peakStop.guess != null ? ` You guessed ${peakStop.guess.toFixed(2)} m for the peak; it reached ${hd.peakLevel.toFixed(2)} m.` : "";
      return (PEOPLE[year] || `The ${month} flood is over.`) + "\n\n" + sum + seenLine() + guess;   // two paragraphs (.tour #tourBody keeps the break)
    },
    pose: () => aerial("end", endAt(), { min: 0.3 }),   // the first card's view, with the water in it
    at: endAt(),
    wide: true,
    act: (el, c) => {
      const q = html(el, `<p class="act-q">The river has passed major flood level at the City gauge (3.5 m) in 1974, 2011 and 2022. Ground that went under once can go under again.</p>`
        + `<div class="act-row"><button class="btn main" data-a="find">Find your street</button><button class="btn" data-a="walk">Walk the streets</button><button class="btn" data-a="next">Try the ${next} story</button></div>`
        + `<p class="act-links"><a class="linkbtn" href="https://floodwise.brisbane.qld.gov.au/" target="_blank" rel="noopener">Council's FloodWise report<span class="act-long"> for an address</span></a><button class="linkbtn" data-a="share">Copy a link<span class="act-long"> to this moment</span></button></p>`);
      q('[data-a="find"]').addEventListener("click", () => { c.explore(); openPlaces(true); });
      q('[data-a="walk"]').addEventListener("click", () => c.walkStreets());
      q('[data-a="next"]').addEventListener("click", () => c.story(next));
      q('[data-a="share"]').addEventListener("click", () => c.share());
    },
    live: () => live().split(SEP).slice(0, 2).join(SEP),   // without this moment's count of buildings, beside the flood's
    more: [besideS, downS],
  };

  // Moments and depths that have to be read from the recording first (tour.js waits for this before the first card).
  out.settle = async () => {
    out.standDepth = (await wetAt(r, standT))[standPin.j * S.NX + standPin.i];
    out.downDepth = (await wetAt(r, downAt))[downPin.j * S.NX + downPin.i];
    if (out.standDepth > 1.7) standS.title = "Over your head";
    if (!drainS) return;
    const c = drainPin.j * S.NX + drainPin.i;
    let dry = null, t = null;
    for (let q = Math.max(0, (first?.t ?? 0)); q <= hd.peak; q += hd.step) {
      const d = (await wetAt(r, q))[c];
      if (d < 0.02) dry = q;
      if (d >= 0.2) { t = q; break; }
    }
    if (t === null) return;
    drainS.at = t; drainS.roll.from = dry ?? Math.max(0, t - 5400);
    order();
  };

  // Side trips belong to their stop, or to the nearest main stop there is when a flood has no such mark.
  const mids = [firstS, drainS, riseS].filter(Boolean);
  for (const s of mids) { s.live = live; s.more = []; }
  const host = (...c) => c.find(Boolean);
  if (roadS) host(drainS, firstS, riseS, peakStop).more.push(roadS);
  if (darkS) host(riseS, peakStop).more.push(darkS);
  if (missS) peakStop.more.push(missS);
  const order = () => { mids.sort((a, b) => a.at - b.at); out.stations = [opening, ...mids, peakStop, standS, ending]; };
  order();
  // where "Walk the streets" puts you: the fastest-rise street if there is one
  const walkTo = (rise || first || road)?.at;
  if (walkTo) ending.walk = walkTo;
  for (const s of out.stations) for (const x of [s, ...(s.more || [])]) if (Array.isArray(x.pin)) x.pin = pinAt(x.pin);
  return out;
}
// How far a cell is from the river's own cells, in a straight line (m).
function riverWay({ i, j }) {
  let b = Infinity;
  for (const c of S.held || []) b = Math.min(b, (c % S.NX - i) ** 2 + (((c / S.NX) | 0) - j) ** 2);
  return Math.sqrt(b) * S.DX;
}

// Land cells over `min` m deep at moment t of recording r, as world points [x, y, z, weight]: what a view of the water has
// to fit in.
export async function wetPoints(r, t, min = 0.3) {
  const wet = await wetAt(r, t);
  const pts = [], half = S.NX * S.DX / 2, halfz = S.NY * S.DX / 2;
  for (let c = 0; c < wet.length; c++) {
    const d = wet[c];
    if (d < min || S.kind[c] === KIND.CHANNEL || S.kind[c] === KIND.BUILDING) continue;
    const x = ((c % S.NX) + 0.5) * S.DX - half, z = (((c / S.NX) | 0) + 0.5) * S.DX - halfz;
    pts.push([x, groundAt(x, z) + d, z, Math.min(2, d)]);
  }
  return pts;
}

// The depth in every cell at moment t of recording r (m; the river's own cells are 0).
export async function wetAt(r, t) {
  const k = Math.max(0, Math.min(r.header.frames - 1, Math.round(t / r.header.step)));
  await r.ready(k);
  const f = r.frame(k), wet = new Float32Array(S.NX * S.NY);
  if (f) for (let i = 0; i < r.cells.length; i++) wet[r.cells[i]] = DEPTH[f.d[i]];
  else wet.set(S.h);
  return wet;
}
