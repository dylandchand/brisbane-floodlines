// The weather of the day, drawn from the record while a CBD flood plays: cloud cover, rain, visibility and wind every
// half hour from Brisbane Airport's reports, the rain scaled to the city's daily gauge (tools/cbd/weather.mjs,
// public/data/cbd/weather.json). Drawing only: the model's CBD runs have no rain, so the rain seen falling never
// reaches the water. The rain streaks, the wet ground, umbrellas, the sound and the sky read `drawn` (or
// drawnRain(), which is the larger of it and the live model's own rain, on the sample suburb).
import { S } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { setWind } from "./wind.js";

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
  return { cloud: at(e.cloud) / 100, rain: at(e.rain) / 10, vis: at(e.vis) * 100, ...(e.wind ? windOf(e, i, j, t) : {}) };
}
// Wind between half hours: the speed and gusts linearly, the direction by the vector mean (the short way round).
function windOf(e, i, j, t) {
  const v = k => { const a = e.dir[k] * Math.PI / 180, s = Math.max(0.1, e.wind[k]); return [Math.sin(a) * s, Math.cos(a) * s]; };
  const [x0, y0] = v(i), [x1, y1] = v(j), x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
  return { wind: (e.wind[i] + (e.wind[j] - e.wind[i]) * t) / 10, dir: (Math.atan2(x, y) * 180 / Math.PI + 360) % 360, gust: (e.gust[i] + (e.gust[j] - e.gust[i]) * t) / 10 };
}
// The wind at a moment (UTC ms) of a flood: { speed m/s, dir degrees it blows from, gust m/s (0: none reported) },
// or null outside the record (or a record from before wind was added).
export function windAt(year, ms) {
  const w = weatherAt(year, ms);
  return w?.wind != null ? { speed: w.wind, dir: w.dir, gust: w.gust } : null;
}
// With no record showing (the live model, High tide, the sample suburb, a dropped DEM, before the first flood): a
// light breeze off the sea, from the east, as on most Brisbane afternoons.
export const BREEZE = { speed: 3, dir: 80, gust: 0 };

// What is drawn now: eased toward the record (a few seconds of play), set at once after a jump.
// cloud 0–1 of the sky; rain mm/h; haze 0 (15 km or more) … 1 (1 km or less).
export const drawn = { cloud: 0, rain: 0, haze: 0, on: false, wind: BREEZE.speed, gust: 0, wx: Math.sin(BREEZE.dir * Math.PI / 180), wz: Math.cos(BREEZE.dir * Math.PI / 180) };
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
  // The wind eases over a few seconds too (its direction as a vector, so it turns the short way).
  const wd = w?.wind != null ? { speed: w.wind, dir: w.dir, gust: w.gust } : BREEZE, a = wd.dir * Math.PI / 180;
  const kw = jump && w ? 1 : 1 - Math.exp(-dt / 2);
  drawn.wind += (wd.speed - drawn.wind) * kw; drawn.gust += (wd.gust - drawn.gust) * kw;
  drawn.wx += (Math.sin(a) - drawn.wx) * kw; drawn.wz += (Math.cos(a) - drawn.wz) * kw;
  if (drawn.wx * drawn.wx + drawn.wz * drawn.wz < 1e-6) drawn.wx = Math.sin(a);
  setWind(drawn.wind, (Math.atan2(drawn.wx, drawn.wz) * 180 / Math.PI + 360) % 360, drawn.gust, dt);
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
