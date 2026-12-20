// The weather of the day, drawn from the record while a CBD flood plays: cloud cover, rain and visibility every
// half hour from Brisbane Airport's reports, the rain scaled to the city's daily gauge (tools/cbd/weather.mjs,
// public/data/cbd/weather.json). Drawing only: the model's CBD runs have no rain, so the rain seen falling never
// reaches the water. The rain streaks, the wet ground, umbrellas, the sound and the sky read `drawn` (or
// drawnRain(), which is the larger of it and the live model's own rain, on the sample suburb).
import { S } from "../sim/solver.js";
import { sim } from "../sim/client.js";

let rec = null;
export function setWeatherRecord(json) { rec = json?.events ? json : null; }

// The record at a moment (UTC ms) of a flood (year), linearly between half hours, or null outside it.
export function weatherAt(year, ms) {
  const e = rec?.events?.[year];
  if (!e) return null;
  const f = (ms - Date.parse(e.start)) / (rec.step * 1000) - 0.5, n = e.cloud.length;   // values sit at the middle of each half hour
  if (f < -1 || f > n) return null;
  const i = Math.max(0, Math.min(n - 1, Math.floor(f))), j = Math.min(n - 1, i + 1), t = Math.max(0, Math.min(1, f - i));
  const at = a => a[i] + (a[j] - a[i]) * t;
  return { cloud: at(e.cloud) / 100, rain: at(e.rain) / 10, vis: at(e.vis) * 100 };
}

// What is drawn now: eased toward the record (a few seconds of play), set at once after a jump.
// cloud 0–1 of the sky; rain mm/h; haze 0 (15 km or more) … 1 (1 km or less).
export const drawn = { cloud: 0, rain: 0, haze: 0, on: false };
const hazeOf = vis => Math.min(1, Math.max(0, Math.log(15000 / Math.max(1000, vis)) / Math.log(15)));
let lastMs = null, ctx = null;
// year and ms: the flood showing and its moment (null for none: clear, as before); dt: frame seconds.
export function updateWeather(year, ms, dt, clock0 = null) {
  ctx = year && clock0 != null ? { year, clock0 } : null;
  const w = year && ms != null ? weatherAt(year, ms) : null;
  const target = w ? { cloud: w.cloud, rain: w.rain, haze: hazeOf(w.vis) } : { cloud: 0, rain: 0, haze: 0 };
  const jump = lastMs === null || ms === null || Math.abs(ms - lastMs) > 20 * 60e3 + dt * 3.6e6;
  lastMs = ms;
  const k = jump ? 1 : 1 - Math.exp(-dt / 0.8);
  for (const key of ["cloud", "rain", "haze"]) drawn[key] += (target[key] - drawn[key]) * k;
  drawn.on = !!w;
  return jump;
}
// Rain to draw in mm/h: the record's, or the live model's where it has rain of its own (the sample suburb). None on
// a normal day ("See it dry"): the sky keeps the hour's cloud, but no rain falls on the dry streets.
export const drawnRain = () => sim.dry ? 0 : Math.max(drawn.rain, (S.rain || 0) * 3.6e6);

// The ground's rain wetness after a jump to the model time t (s), from the record; null with no record showing.
export const rainWetAt = t => (ctx && drawn.on ? wetAfter(ctx.year, ctx.clock0 + t * 1000) : null);

// How wet the ground would be after the record's last few hours (1 while it rains, up over ten minutes of rain and
// drying over two hours, as field.js does frame by frame): for a jump in time, so a scrub lands on the right street.
export function wetAfter(year, ms) {
  let wet = 0;
  for (let t = ms - 4 * 3600e3; t <= ms; t += 600e3) {
    const r = weatherAt(year, t)?.rain || 0;
    wet = r > 0 ? Math.min(1, wet + Math.min(1, r / 10)) : Math.max(0, wet - 600 / 7200);
  }
  return wet;
}
