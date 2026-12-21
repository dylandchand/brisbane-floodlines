// The weather over each flood, for the scene only (the model has no rain in the CBD runs): cloud cover, rain,
// visibility and wind every half hour through the window of each gauge record, written to public/data/cbd/weather.json.
// Run after `npm run cbd:fetch weather`: node tools/cbd/weather.mjs
//
// Sources (data-raw/cbd/weather/, from fetch.mjs):
//   isd-ybbn-<year>.csv  Brisbane Airport (YBBN, 13 km north-east of the tile) from NOAA NCEI's Integrated Surface
//                        Database (global hourly): the Bureau of Meteorology's METARs every half hour (and specials)
//                        in 2011 and 2022, its synoptic reports every three to six hours in 1974.
//   ghcn-<year>.csv      daily rainfall to 9 am from NCEI's GHCN-Daily: Brisbane (040913, in the city) for 2011 and
//                        2022, Brisbane Regional Office (040214, Spring Hill) for 1974. GHCN files a day's 9 am
//                        reading under that day: 13 Jan 2011 holds the 24 h to 9 am on the 13th (the city's 9 am
//                        synop that morning reports 0.4 mm in 24 h; GHCN 0.4 mm).
//
// How the series is made:
//   cloud  the reported layers (METAR FEW 1.5 oktas, SCT 3.5, BKN 6, OVC 8; the highest is the total; vertical
//          visibility 8; CAVOK and NSC none) or the synop's total cover, between reports linearly.
//   vis    the reported visibility (9999 counts as 15 km), between reports linearly.
//   wind   ISD's WND field (the 10 m wind at the airport: direction it blows from, speed in m/s, quality-coded; calm
//          is 0), on every report that has it: the METARs in 2011 and 2022, the synops in 1974. Between reports the
//          speed linearly and the direction by the vector mean (so a backing wind turns the short way). Gusts from
//          the METAR's wind group (dddffGggKT) at the nearest report within 45 min, else none (1974 has none).
//   rain   the weather reported at the nearest report (within 45 min; 4 h for synops) gives a rate by kind and
//          intensity (light, moderate, heavy rain, showers, thunderstorms, drizzle: RATE and WW below); each
//          9 am-to-9 am day's rates are then scaled so they add up to that day's gauge total in the city. A day
//          with rain in the gauge but none reported spreads its total evenly over its overcast half-hours (6 oktas
//          or more). So the hours come from the airport's reports and the amounts from the city's gauge.
import fs from "fs";

const RAW = new URL("../../data-raw/cbd/weather/", import.meta.url);
const OUT = new URL("../../public/data/cbd/weather.json", import.meta.url);
const gauge = JSON.parse(fs.readFileSync(new URL("../../public/data/cbd/gauge.json", import.meta.url)));
const DAILY = { 1974: "ASN00040214", 2011: "ASN00040913", 2022: "ASN00040913" };
const STATION = { ASN00040214: "Brisbane Regional Office (040214)", ASN00040913: "Brisbane (040913)" };
const STEP = 1800, H10 = 10 * 3600e3;

function csv(file) {
  const rows = fs.readFileSync(new URL(file, RAW), "utf8").trim().split(/\r?\n/).map(l => {
    const o = []; let cur = "", q = false;
    for (const ch of l) { if (ch === '"') q = !q; else if (ch === "," && !q) { o.push(cur); cur = ""; } else cur += ch; }
    o.push(cur); return o;
  });
  const H = rows.shift();
  return rows.map(r => Object.fromEntries(r.map((v, i) => [H[i], v])));
}

// mm/h by METAR weather group: [light, moderate, heavy]. Thunder without rain, showers in the vicinity, recent
// weather: none.
const RATE = { DZ: [0.3, 0.6, 1], RA: [1.5, 4, 10], SHRA: [2, 6, 15], TSRA: [3, 8, 20], DZRA: [1, 2, 4] };
function metar(text) {
  const t = text.replace(/^MET\d+/, "").replace(/[=;]/g, " ").trim().split(/\s+/);
  let i = t.findIndex(x => x === "METAR" || x === "SPECI");
  if (i < 0) return null;
  i += 3;                                   // station, time
  const body = [];
  for (; i < t.length; i++) { if (/^(FM\d{4}|TEMPO|INTER|BECMG|RMK|NOSIG|PROB\d+)$/.test(t[i])) break; body.push(t[i]); }
  let vis = null, cloud = null, rain = 0, gust = null;
  for (const x of body) {
    const wg = /^(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)$/.exec(x);
    if (wg) { gust = wg[3] ? +wg[3] * (wg[4] === "KT" ? 0.5144 : 1) : 0; continue; }
    if (vis === null && /^\d{4}$/.test(x)) vis = x === "9999" ? 15000 : +x;
    else if (x === "CAVOK") { vis = 15000; cloud = 0; }
    else if (/^(NSC|NCD|SKC|CLR)$/.test(x)) cloud = Math.max(cloud ?? 0, 0);
    else if (/^VV\d{3}$/.test(x)) cloud = 8;
    else {
      const m = /^(FEW|SCT|BKN|OVC)(\d{3}|\/\/\/)/.exec(x);
      if (m) { cloud = Math.max(cloud ?? 0, { FEW: 1.5, SCT: 3.5, BKN: 6, OVC: 8 }[m[1]]); continue; }
      const w = /^([+-]?)(TS|SH)?((?:DZ|RA)+)$/.exec(x);
      if (w) {
        const kind = w[3] === "DZ" ? "DZ" : w[3] === "RA" ? (w[2] === "TS" ? "TSRA" : w[2] === "SH" ? "SHRA" : "RA") : "DZRA";
        rain = Math.max(rain, RATE[kind][w[1] === "-" ? 0 : w[1] === "+" ? 2 : 1]);
      }
    }
  }
  return { vis, cloud, rain, gust };
}
// mm/h by synop present weather (WMO code 4677).
function ww(c) {
  if (c >= 50 && c <= 55) return [0.3, 0.3, 0.6, 0.6, 1, 1][c - 50];
  if (c >= 56 && c <= 59) return 1.5;
  if (c >= 60 && c <= 65) return [1.5, 1.5, 4, 4, 10, 10][c - 60];
  if (c >= 66 && c <= 69) return 4;
  if (c >= 80 && c <= 84) return [2, 6, 15, 3, 6][c - 80];
  if (c >= 91 && c <= 99) return [2, 6, 0, 0, 8, 8, 15, 12, 15][c - 91];
  return 0;
}
// ISD WND: "ddd,q,type,ssss,q" (degrees the wind blows from, 999 none; type N normal, C calm, V variable, 9 missing;
// speed in m/s × 10, 9999 missing; quality 1, 5 passed, 2, 3, 6, 7 suspect or erroneous). Variable winds keep their
// speed with no direction (they don't move the vector mean).
function wnd(text) {
  const [d, dq, type, s, sq] = (text || "").split(",");
  if (!type || type === "9" || s === "9999" || /[2367]/.test(sq)) return null;
  const spd = type === "C" ? 0 : +s / 10;
  const dir = type === "C" || d === "999" || /[2367]/.test(dq) ? null : +d;
  return { spd, dir };
}
function windOf(r) {
  const w = wnd(r.WND);
  if (!w) return { spd: null, wu: null, wv: null };
  const a = (w.dir ?? 0) * Math.PI / 180, on = w.dir != null && w.spd > 0;
  return { spd: w.spd, wu: on ? -w.spd * Math.sin(a) : w.spd === 0 ? 0 : null, wv: on ? -w.spd * Math.cos(a) : w.spd === 0 ? 0 : null };
}
function synop(r) {
  const g = (r.GF1 || "").split(","), cover = +g[0];
  const v = +(r.VIS || "").split(",")[0], mw = +(r.MW1 || "").split(",")[0];
  return { cloud: cover <= 8 ? cover : cover === 9 ? 8 : null, vis: v > 0 && v < 999999 ? Math.min(15000, v) : null, rain: r.MW1 ? ww(mw) : null };
}

const out = { version: 2, step: STEP, sources: "Brisbane Airport observations (Bureau of Meteorology, via NOAA NCEI Integrated Surface Database); daily rainfall from the Bureau via NCEI GHCN-Daily", licence: "© Bureau of Meteorology; non-US data in NCEI's archives is shared under WMO Resolution 40: no commercial redistribution", events: {} };
for (const year of [2022, 2011, 1974]) {
  const e = gauge.events[year], t0 = Date.parse(e.start), t1 = t0 + e.levels.length * e.step * 1000;
  // Reports, by UTC ms.
  const rows = csv(`isd-ybbn-${year}.csv`);
  const mets = rows.filter(r => /METAR|SPECI/.test(r.REM || "")).map(r => ({ t: Date.parse(r.DATE + "Z"), ...metar(r.REM), ...windOf(r) })).filter(o => o.vis !== undefined);
  const useMetar = mets.length > 50;
  const obs = (useMetar ? mets : rows.filter(r => r.REPORT_TYPE.trim() === "FM-12").map(r => ({ t: Date.parse(r.DATE + "Z"), ...synop(r), ...windOf(r) }))).sort((a, b) => a.t - b.t);
  const near = useMetar ? 45 * 60e3 : 4 * 3600e3;
  // The grid runs over whole 9 am days round the window, so each day's scaling sees all of its half-hours.
  const day9 = ms => { const l = ms + H10, d = Math.floor((l - 9 * 3600e3) / 864e5); return d * 864e5 + 9 * 3600e3 - H10; };   // the 9 am (UTC ms) that starts the day holding ms
  const g0 = day9(t0), g1 = day9(t1) + 864e5, n = Math.round((g1 - g0) / (STEP * 1000));
  const lerp = (k, ms) => {
    let a = null, b = null;
    for (const o of obs) { if (o[k] == null) continue; if (o.t <= ms) a = o; else { b = o; break; } }
    if (!a) return b?.[k] ?? null; if (!b) return a[k];
    return a[k] + (b[k] - a[k]) * (ms - a.t) / (b.t - a.t);
  };
  const nearest = ms => {
    let best = null;
    for (const o of obs) if (o.rain != null && Math.abs(o.t - ms) <= near && (!best || Math.abs(o.t - ms) < Math.abs(best.t - ms))) best = o;
    return best ? best.rain : 0;
  };
  const gustNear = ms => {
    let best = null;
    for (const o of obs) if (o.gust != null && Math.abs(o.t - ms) <= 45 * 60e3 && (!best || Math.abs(o.t - ms) < Math.abs(best.t - ms))) best = o;
    return best ? best.gust : 0;
  };
  const cloud = [], vis = [], rain = [], wind = [], dir = [], gust = [];
  for (let k = 0; k < n; k++) {
    const ms = g0 + (k + 0.5) * STEP * 1000;       // the middle of each half hour
    cloud.push(lerp("cloud", ms) ?? 0); vis.push(lerp("vis", ms) ?? 15000); rain.push(nearest(ms));
    const sp = lerp("spd", ms) ?? 0, u = lerp("wu", ms) ?? 0, v = lerp("wv", ms) ?? 0;
    wind.push(sp); dir.push(u * u + v * v > 1e-6 ? (Math.atan2(-u, -v) * 180 / Math.PI + 360) % 360 : 0);
    gust.push(useMetar ? gustNear(ms) : 0);
  }
  // Scale each 9 am day to the city gauge.
  const daily = new Map(csv(`ghcn-${year}.csv`).filter(r => r.STATION === DAILY[year] && r.PRCP !== "").map(r => [r.DATE, +r.PRCP / 10]));
  const days = [], per = 864e5 / (STEP * 1000);
  for (let d = 0; d * per < n; d++) {
    const end = new Date(g0 + (d + 1) * 864e5 + H10).toISOString().slice(0, 10), mm = daily.get(end);
    const ks = [...Array(per).keys()].map(i => d * per + i), reported = ks.reduce((s, k) => s + rain[k] * STEP / 3600, 0);
    let how = "reports";
    if (mm == null) how = "no gauge total";
    else if (reported > 0) { const f = mm / reported; for (const k of ks) rain[k] *= f; how = `reports × ${f.toFixed(2)}`; }
    else if (mm >= 0.5) {
      let wet = ks.filter(k => cloud[k] >= 6); if (!wet.length) wet = ks;
      for (const k of wet) rain[k] = mm / (wet.length * STEP / 3600);
      how = `spread over ${wet.length / 2} overcast hours`;
    } else for (const k of ks) rain[k] = 0;
    days.push({ to9am: end, mm: mm ?? null, reported: +reported.toFixed(1), how });
  }
  // Cut to the gauge window (a half hour either side).
  const a = Math.max(0, Math.floor((t0 - g0) / (STEP * 1000)) - 1), b = Math.min(n, Math.ceil((t1 - g0) / (STEP * 1000)) + 1);
  const start = new Date(g0 + a * STEP * 1000 + H10).toISOString().slice(0, 16) + "+10:00";
  out.events[year] = {
    start, from: useMetar ? "METARs" : "synoptic reports", reports: obs.length, daily: STATION[DAILY[year]], days,
    cloud: cloud.slice(a, b).map(v => Math.round(v / 8 * 100)),          // % of the sky
    rain: rain.slice(a, b).map(v => Math.round(v * 10)),                  // mm/h × 10
    vis: vis.slice(a, b).map(v => Math.round(v / 100)),                    // m / 100
    wind: wind.slice(a, b).map(v => Math.round(v * 10)),                  // m/s × 10, 10 m above the airport
    dir: dir.slice(a, b).map(v => Math.round(v) % 360),                    // degrees it blows from (0 north, 90 east)
    gust: gust.slice(a, b).map(v => Math.round(v * 10)),                  // m/s × 10 (0: none reported)
  };
  const ev = out.events[year], wet = ev.rain.filter(v => v > 0).length / 2;
  console.log(`${year}: ${ev.cloud.length} half-hours from ${start} (${obs.length} ${ev.from}); ${wet} h of rain, most ${Math.max(...ev.rain) / 10} mm/h`);
  const ws = [...ev.wind].sort((p, q) => p - q);
  console.log(`   wind: ${obs.filter(o => o.spd != null).length} reports; median ${ws[ws.length >> 1] / 10} m/s, most ${ws[ws.length - 1] / 10} m/s, gusts to ${Math.max(...ev.gust) / 10} m/s`);
  for (const d of days) console.log(`   to 9 am ${d.to9am}: gauge ${d.mm ?? "–"} mm, reported ${d.reported} mm, ${d.how}`);
}
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`weather.json: ${(fs.statSync(OUT).size / 1024).toFixed(1)} KB`);
