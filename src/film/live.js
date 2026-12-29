// A film's night kept alive (films.js; the dev server only): what glows and moves in the windows, a street lamp with a bad contact, a
// police car's lights from round a corner, and a stranded car's hazard lights. Drawn for the look. The record has people at the water's edge and police
// at the cordons in the small hours of 13 January 2011; which window, which lamp and which car is made up.
import * as THREE from "three/webgpu";
import { vec3, vec2, float, floor, step, smoothstep, mix, sin, time, uniform } from "three/tsl";
import { scene } from "../render/engine.js";
import { lampSpots, lampLevel, dimLamp, sendLamps } from "../world/nightlight.js";
import { hazard } from "../world/vehicles.js";
import { filmParts } from "../world/city.js";
import { groundAt } from "../world/layout.js";

// ---------- windows ----------
// How many of the flats have a television on (of those with power), or a candle or a torch (of those without), and seconds into the shot.
export const uTv = uniform(0), uCandle = uniform(0), uShot = uniform(0);
// For the facade's shader: `keep`, what a lit window holds on to (some are switched off during the shot, a few tubes stutter), and `glow`, light added in the pane.
filmParts.windows = function liveWindows({ hash, id, bid, upper, homes, powered, fy, wx }) {
  const h = k => hash(id.mul(k).add(bid.mul(1.3)).add(k)), t = time;
  const goes = step(0.86, h(7.1)), keep = float(1).sub(goes.mul(step(h(9.7).mul(7).add(0.6), uShot)));
  const tube = step(0.93, h(5.9)), beat = hash(floor(t.mul(13)).add(id)), spell = step(0.45, hash(floor(t.mul(0.8)).add(id.mul(3.7))));
  const holds = keep.mul(mix(float(1), step(0.4, beat).mul(0.8).add(0.2), tube.mul(spell)));
  // A television: a new picture every half second or so, its light trembling a little inside each, blue more often than not.
  const cut = floor(t.mul(h(3.3).mul(1.3).add(1.4)).add(h(2.1).mul(40))), pic = hash(cut.add(id.mul(1.7))), next = hash(cut.mul(2.3).add(id)), shake = sin(t.mul(23).add(id)).mul(0.06).add(1);
  const tv = step(h(4.7), uTv).mul(powered).mul(mix(vec3(0.35, 0.56, 1), vec3(1, 0.8, 0.62), step(0.72, next))).mul(pic.mul(0.85).add(0.15)).mul(shake).mul(0.3);
  // A candle low in the pane: a small warm pool that leans and dips.
  const w = sin(t.mul(9.1).add(id)).mul(0.5).add(sin(t.mul(5.3).add(id.mul(2.1))).mul(0.5)), at = vec2(h(6.1).mul(0.5).add(0.25).add(w.mul(0.012)), 0.3), d = vec2(wx.sub(at.x), fy.sub(at.y).mul(0.9)).length();
  const candle = step(h(8.3), uCandle).mul(powered.oneMinus()).mul(vec3(1, 0.5, 0.14)).mul(w.mul(0.16).add(0.84)).mul(smoothstep(0, 0.5, d).oneMinus().pow(3).mul(0.16).add(0.006));
  return { keep: mix(float(1), holds, upper), glow: tv.add(candle).mul(homes).mul(upper) };
};

// ---------- police lights from round the corner ----------
// One light for the red and the blue, made before the page's shaders are so that they all know it.
let beacon = null;
export function buildLive(film) {
  if (film?.shots?.some(s => s.live?.police)) { beacon = new THREE.PointLight(0x1040ff, 0, 0, 2); beacon.castShadow = false; scene.add(beacon); }
}
// Two quick flashes of blue, two of red, as a light bar runs: how bright, t s in.
const FLASH = 0.92, pulse = (u, a, w) => Math.max(0, 1 - Math.abs(u - a) / w);
function bar(t) {
  const u = t % FLASH, blue = pulse(u, 0.05, 0.05) + pulse(u, 0.19, 0.05), red = pulse(u, 0.51, 0.05) + pulse(u, 0.65, 0.05);
  return [blue, red];
}

// ---------- a shot ----------
// shot.live: { tv, candles (shares of the flats), stutter: [{ lamp: [x, z], beats: [[s, share of its light], …] }], police: { at: [x, height over the road, z],
// power }, hazards: which of the parked cars left, nearest first }.
let now = null;
const nearest = ([x, z]) => { let b = -1, m = 36; (lampSpots() || []).forEach((l, k) => { if (!lampLevel(k)) return; const d = (l[0] - x) ** 2 + (l[2] - z) ** 2; if (d < m) { m = d; b = k; } }); return b; };
export function setLive(shot, cars) {
  for (const c of now?.cars || []) hazard(c, false);
  if (beacon) beacon.intensity = 0;
  const L = shot.live; uTv.value = L?.tv ?? 0; uCandle.value = L?.candles ?? 0; uShot.value = 0; now = null;
  if (!L) return;
  now = { L, cars: (L.hazards || []).map(k => cars[k]).filter(Boolean), lamps: (L.stutter || []).map(s => ({ k: nearest(s.lamp), beats: s.beats })).filter(s => s.k >= 0) };
  if (beacon && L.police) { const [x, h, z] = L.police.at; beacon.position.set(x, groundAt(x, z) + h, z); }
}
// At t s into the shot.
export function runLive(t) {
  if (!now) return;
  uShot.value = t;
  const { L, lamps, cars } = now;
  for (const { k, beats } of lamps) { let v = 1; for (const [s, share] of beats) if (t >= s) v = share; dimLamp(k, v); }
  if (lamps.length) sendLamps(1e9);
  if (beacon && L.police) { const [b, r] = bar(t); beacon.color.setRGB(r + 0.02 * b, 0.06 * b, b); beacon.intensity = L.police.power * Math.max(b, r); }
  for (const c of cars) hazard(c, t * 1.45 % 1 < 0.52);
}
