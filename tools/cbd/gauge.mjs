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
import fs from "fs";
import { pathToFileURL } from "url";

export const PORT_OFFICE_LAT_AHD = 6.439 - 5.185;
const STEP = 600;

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

export function buildGauge(raw) {
  const events = {}, log = [];
  for (const year of [2022, 2011]) {
    const d = JSON.parse(fs.readFileSync(new URL(`gauge/bc-${year}.json`, raw)))[0].data;
    const pts = d.filter(r => Number.isFinite(r[1])).map(([t, v]) => [Date.parse(t) / 1000, v]);
    const { t0, levels } = resample(pts, STEP);
    events[year] = { gauge: "143838A Brisbane R at Brisbane City", via: "Bureau of Meteorology Water Data Online", start: iso(t0), step: STEP, levels };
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
  return { json: { units: "m AHD, local time (UTC+10)", events }, log };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const g = buildGauge(new URL("../../data-raw/cbd/", import.meta.url));
  fs.writeFileSync(new URL("../../public/data/cbd/gauge.json", import.meta.url), JSON.stringify(g.json));
  for (const l of g.log) console.log(l);
}
