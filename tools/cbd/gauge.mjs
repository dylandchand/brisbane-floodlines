// River level records at the City for the three floods, resampled and in m AHD, for public/data/cbd/gauge.json.
// Called by build.mjs; also runs alone (node tools/cbd/gauge.mjs) to rebuild just this file.
//   2022, 2011  Seqwater gauge 143838A "Brisbane R at Brisbane City", from the Bureau of Meteorology's Water Data
//               Online (Water Course Level, CombinedProv.Merged). Already m AHD: the peaks read 3.85 and 4.46,
//               the published City gauge peaks. Readings every 5–15 minutes, resampled to 10 minutes.
//   1974        Maritime Safety Queensland tide gauge 046006B, Port Office (Edward St), hourly, in metres above
//               the station's lowest astronomical tide datum. Its benchmark, PSM 10210 ("H&M Port Office -
//               City"), stands 6.439 m above that datum and 5.185 m AHD (State survey control register, spirit
//               levelling), so AHD = reading − 1.254. The record's peak, 6.682 at 2 am on 29 Jan 1974, becomes
//               5.43 m AHD, 2 cm under the published 5.45 m.
//
// The river's slope through 2022 and 2011, from Brisbane City Council's river gauges up and down the reach (Water
// Data Online, Water Course Level, DMQaQc.Merged; m AHD: Council's own City gauge, BNA749, reads the same as
// 143838A to the millimetre through 2022). Each is read on the City record's 10-minute grid, and the slope is
// its difference from the City over the distance between them along the river. Distances (AMTD, km) are each
// station's nearest point on the OpenStreetMap centreline of the Brisbane River, anchored at the City gauge
// (22.728, as build.mjs anchors the tile's river); Breakfast Creek mouth lands at 15.42, the flood study's 15.46.
// The nearest upstream gauge is 11.5 km above the City (16 km in 2011, before St Lucia's opened), so the
// slope is an average over that reach, used for the 3.3 km of river in the tile. 1974 has no such gauges.
// A trial, not used by the page: the slopes go to data-raw/cbd/gauge-slope.json (writeSlope), which
// tests/gpu/?full&gaugeslope reads, keyed by event like gauge.json.
import fs from "fs";
import { pathToFileURL } from "url";

export const PORT_OFFICE_LAT_AHD = 6.439 - 5.185;
const STEP = 600;
export const REACH = {
  2022: { from: "2022-02-24", to: "2022-03-06",
    up: { station: "BNA856", ts: 489207010, name: "Brisbane River at St Lucia (Esplanade)", amtd: 34.21 },
    down: { station: "BNA857", ts: 489231010, name: "Brisbane River at Hawthorne (Hardcastle Park)", amtd: 17.40 } },
  2011: { from: "2011-01-08", to: "2011-01-20",
    up: { station: "OXA588", ts: 488448010, name: "Brisbane River at the mouth of Oxley Creek", amtd: 38.74 },
    down: { station: "BVA594", ts: 487116010, name: "Brisbane River at the mouth of Breakfast Creek", amtd: 15.42 } },
};
const points = f => JSON.parse(fs.readFileSync(f))[0].data.filter(r => Number.isFinite(r[1])).map(([t, v]) => [Date.parse(t) / 1000, v]);
function at(pts, t) {                    // level at t (seconds), bridging gaps linearly; null outside the record
  if (t < pts[0][0] || t > pts[pts.length - 1][0]) return null;
  let lo = 0, hi = pts.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m][0] <= t) lo = m; else hi = m; }
  const [ta, a] = pts[lo], [tb, b] = pts[hi];
  return a + (b - a) * ((t - ta) / (tb - ta || 1));
}

function resample(pts, step) {          // pts: [[seconds since epoch, level], ...] sorted; gaps are bridged linearly
  const t0 = Math.ceil(pts[0][0] / step) * step, out = [];
  let k = 0;
  for (let t = t0; t <= pts[pts.length - 1][0]; t += step) {
    while (k < pts.length - 2 && pts[k + 1][0] < t) k++;
    const [ta, a] = pts[k], [tb, b] = pts[k + 1];
    out.push(Math.round(1000 * (a + (b - a) * Math.min(1, Math.max(0, (t - ta) / (tb - ta || 1))))) / 1000);
  }
  return { t0, levels: out };
}
const iso = s => new Date((s + 10 * 3600) * 1000).toISOString().slice(0, 16) + "+10:00";

export function buildGauge(raw, cityAmtd = 22.728) {
  const events = {}, log = [], slopes = {};
  for (const year of [2022, 2011]) {
    const pts = points(new URL(`gauge/bc-${year}.json`, raw));
    const { t0, levels } = resample(pts, STEP);
    events[year] = { gauge: "143838A Brisbane R at Brisbane City", via: "Bureau of Meteorology Water Data Online", start: iso(t0), step: STEP, levels };
    // The slope, m per km: up = (upstream − City) / km between, down = (City − downstream) / km between.
    const R = REACH[year], files = [R.up, R.down].map(g => new URL(`gauge/reach/${g.station}-${year}.json`, raw));
    if (!files.every(f => fs.existsSync(f))) { log.push(`gauge ${year}: no reach gauges (npm run cbd:fetch reach), slope from the City level`); continue; }
    const [up, down] = files.map(points), su = [], sd = [];
    let first = null, last = null;
    levels.forEach((c, k) => {
      const t = t0 + k * STEP, u = at(up, t), d = at(down, t);
      if (u == null || d == null) { su.push(null); sd.push(null); return; }
      su.push(Math.round(1e4 * (u - c) / (R.up.amtd - cityAmtd)) / 1e4); sd.push(Math.round(1e4 * (c - d) / (cityAmtd - R.down.amtd)) / 1e4);
      if (first == null) first = k; last = k;
    });
    // Before the first or after the last reading of both, hold the nearest slope.
    for (let k = 0; k < levels.length; k++) { const j = k < first ? first : k > last ? last : k; su[k] = su[j]; sd[k] = sd[j]; }
    const strip = ({ ts, ...g }) => g;
    slopes[year] = { units: "m per km", up: strip(R.up), down: strip(R.down), city: cityAmtd, by: "Brisbane City Council", licence: "CC BY 4.0", up_: su, down_: sd };
    const pk = levels.indexOf(Math.max(...levels));
    log.push(`gauge ${year}: slope from ${R.up.station} (${(R.up.amtd - cityAmtd).toFixed(1)} km up) and ${R.down.station} (${(cityAmtd - R.down.amtd).toFixed(1)} km down): at the City's peak ${su[pk].toFixed(3)} up, ${sd[pk].toFixed(3)} down; ${Math.min(...su).toFixed(3)}–${Math.max(...su).toFixed(3)} up over the record`);
  }
  const rows = fs.readFileSync(new URL("gauge/po-1974.csv", raw), "utf8").split(/\r?\n/).filter(l => /^\d\d\/\d\d\/1974/.test(l)).map(l => {
    const [d, t, , v] = l.split(","), [dd, mm, yy] = d.trim().split("/");
    return [Date.parse(`${yy}-${mm}-${dd}T${t.trim()}:00+10:00`) / 1000, +v - PORT_OFFICE_LAT_AHD];
  });
  const r74 = resample(rows, 3600);
  events[1974] = { gauge: "046006B Port Office, Brisbane River", via: "Maritime Safety Queensland (data.qld.gov.au)", start: iso(r74.t0), step: 3600, levels: r74.levels, datum: `reading − ${PORT_OFFICE_LAT_AHD.toFixed(3)} m (PSM 10210)` };
  for (const [y, e] of Object.entries(events)) {
    const k = e.levels.indexOf(Math.max(...e.levels));
    e.peak = { at: iso(Date.parse(e.start) / 1000 + k * e.step), level: e.levels[k] };
    log.push(`gauge ${y}: ${e.levels.length} readings every ${e.step / 60} min from ${e.start}; peak ${e.peak.level.toFixed(2)} m AHD at ${e.peak.at}`);
  }
  return { json: { units: "m AHD, local time (UTC+10)", events }, slopes, log };
}
export const writeSlope = (raw, g) => fs.writeFileSync(new URL("gauge-slope.json", raw), JSON.stringify(g.slopes));

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const meta = JSON.parse(fs.readFileSync(new URL("../../public/data/cbd/meta.json", import.meta.url)));
  const g = buildGauge(new URL("../../data-raw/cbd/", import.meta.url), meta.river?.gauge);
  fs.writeFileSync(new URL("../../public/data/cbd/gauge.json", import.meta.url), JSON.stringify(g.json));
  writeSlope(new URL("../../data-raw/cbd/", import.meta.url), g);
  for (const l of g.log) console.log(l);
}
