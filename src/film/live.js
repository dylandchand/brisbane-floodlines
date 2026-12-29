// A film's night kept alive (films.js; the dev server only): how much glows and moves in the windows (livewindows.js), a street lamp with a bad contact, a
// police car's lights from round a corner, and a stranded car's hazard lights. Drawn for the look. The record has people at the water's edge and police
// at the cordons in the small hours of 13 January 2011; which window, which lamp and which car is made up.
import * as THREE from "three/webgpu";
import { scene } from "../render/engine.js";
import { lampSpots, lampLevel, dimLamp, sendLamps } from "../world/nightlight.js";
import { hazard } from "../world/vehicles.js";
import { uTv, uCandle } from "../world/livewindows.js";
import { groundAt } from "../world/layout.js";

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
  const L = shot.live; uTv.value = L?.tv ?? 0.07; uCandle.value = L?.candles ?? 0; now = null;
  if (!L) return;
  now = { L, cars: (L.hazards || []).map(k => cars[k]).filter(Boolean), lamps: (L.stutter || []).map(s => ({ k: nearest(s.lamp), beats: s.beats })).filter(s => s.k >= 0) };
  if (beacon && L.police) { const [x, h, z] = L.police.at; beacon.position.set(x, groundAt(x, z) + h, z); }
}
// At t s into the shot.
export function runLive(t) {
  if (!now) return;
  const { L, lamps, cars } = now;
  for (const { k, beats } of lamps) { let v = 1; for (const [s, share] of beats) if (t >= s) v = share; dimLamp(k, v); }
  if (lamps.length) sendLamps(1e9);
  if (beacon && L.police) { const [b, r] = bar(t); beacon.color.setRGB(r + 0.02 * b, 0.06 * b, b); beacon.intensity = L.police.power * Math.max(b, r); }
  for (const c of cars) hazard(c, t * 1.45 % 1 < 0.52);
}
