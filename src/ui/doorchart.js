// The building card's "my building" result (ui/inspect.js): a small chart of the water at the door through each
// real flood, and the uncertainty runs counted at the door.
//
// The chart: for 2022, 2011 and 1974 (and a what-if while one plays), the deepest water over the building's ring cells
// (the card's "at the door") in every 10-minute frame of each recording, read once per building and recording
// (watch.js cellsSeries) and lined up on each flood's peak at the City gauge, hours before and after. The flood playing
// is drawn strong in pink with the moment showing marked; the others in ink. Behind them, faint blue, the river beside
// the building through the flood playing, as a height above the ground at the door (the same scale as the water:
// where the blue line stands above the door's line, the river is higher than the water that reached it). The step
// (0.15 m, where the card counts a building wet) is a dashed line. Other floods' recordings are fetched in the
// background the first time a chart needs them and kept (panels.js recordingFor). Phones: behind "Show the chart".
//
// The runs: ranges.bin (spots.js spotRuns) holds each uncertainty run's deepest water at every cell where the runs
// differ, so the card counts them: "Water reached this door in 6 of 8 runs of the model; 0.1–0.4 m deep", drawn as a
// row of dots, one a run.
import { S, riverLevel } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { groundCell } from "../world/layout.js";
import { app, recordingFor } from "./panels.js";
import { cellsSeries } from "./watch.js";
import { spotFlood, spotRange, spotRuns } from "./spots.js";

const REAL = ["2022", "2011", "1974"];
const WET = 0.05, STEP = 0.15;
const phone = () => matchMedia("(max-width:720px)").matches;
let shown = false;          // phones: the visitor asked to see the chart (kept for the visit)
let cur = null;             // { id, cells, keys, series: Map(key → Float32Array), rec: Map(key → recording), failed }
const f2 = v => v.toFixed(2);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const when = ms => { const d = new Date(ms + 10 * 3600e3); return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };

// The recording playing, if it is one of the floods (or a what-if): its key, else "".
const playingKey = () => (sim.recording && app.replay ? app.replayKey : "");

// Start reading the series for `cells` (id: a cache key) from each flood's recording, the one playing first.
function load(id, cells) {
  const play = playingKey(), keys = [...new Set([play, ...REAL].filter(Boolean))];
  cur = { id, cells, keys, series: new Map(), rec: new Map(), failed: false };
  const me = cur;
  (async () => {
    for (const k of keys) {
      try {
        const r = k === play && sim.recording ? sim.recording : await recordingFor(k);
        const s = await cellsSeries(r, cells, id);
        if (cur !== me) return;
        me.rec.set(k, r); me.series.set(k, s);
      } catch (e) { console.warn(`door chart: ${k} not read`, e); if (cur === me) me.failed = true; }
    }
  })();
}

// Draw the chart into `host` (a <figure>), or hide it. id: a cache key for these cells (a building's index, or
// "c" + the cell); door: a building (words say "at the door"). Called a few times a second by inspect.js.
export function drawChart(host, { id, cells, door }) {
  const play = playingKey();
  const any = REAL.some(k => (spotFlood(k, cells)?.peak ?? 0) >= WET) || (play && !REAL.includes(play) && (spotFlood(play, cells)?.peak ?? 0) >= WET);
  host.hidden = !any || S.scene !== "cbd";
  if (host.hidden) return;
  const btn = host.querySelector(".chart-toggle"), svg = host.querySelector("svg"), cap = host.querySelector("figcaption");
  if (!btn.onclick) btn.onclick = () => { shown = !shown; drawChart(host, { id, cells, door }); };
  btn.textContent = shown ? "Hide the chart" : "Show the chart";
  btn.setAttribute("aria-expanded", String(shown));
  host.classList.toggle("open", shown);
  if (phone() && !shown) return;
  if (!cur || cur.id !== id || (play && !cur.keys.includes(play))) load(id, cells);
  cap.textContent = `${door ? "Water at the door" : "Water here"} through each flood, lined up on the river's peak at the City gauge. Faint blue: the river beside it${play ? " in this flood" : ""}.`;
  const w = Math.round(host.clientWidth || 272), h = phone() ? 112 : 128;
  const { body, label } = plot(w, h, cells, door);
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.setAttribute("width", w); svg.setAttribute("height", h);
  svg.setAttribute("aria-label", label);
  svg.innerHTML = body;
}

function plot(W, H, cells, door) {
  const play = playingKey(), L = 30, R = 8, T = 14, B = 17, pw = W - L - R, ph = H - T - B;
  const ser = cur.series, keys = cur.keys.filter(k => ser.has(k));
  if (!ser.has(play || keys[0] || "2022")) {
    return { body: `<text x="${L}" y="${T + ph / 2}" class="c-mute">${cur.failed ? "The recordings couldn't be read." : "Reading the floods' recordings…"}</text>`, label: "Loading the chart" };
  }
  // The window: the flood playing, else the last 36 hours to the peak and 12 after.
  const pr = play && cur.rec.get(play);
  const x0 = pr ? -pr.header.peak / 3600 : -36, x1 = pr ? (pr.duration - pr.header.peak) / 3600 : 12;
  const hr = (r, f) => (f * r.header.step - r.header.peak) / 3600;
  // The river beside the building through the flood playing (or 2022), above the ground at the door.
  let ground = Infinity; for (const c of cells) ground = Math.min(ground, groundCell(c));
  const rr = cur.rec.get(play || "2022"), rise = rr?.header.rise || 0;
  const river = rr?.header.stage ? Array.from(rr.header.stage, st => riverLevel(st, cells[0]) + rise - ground) : null;
  let top = 0.3;
  for (const k of keys) for (const v of ser.get(k)) top = Math.max(top, v);
  if (river) for (const v of river) top = Math.max(top, Math.min(v, top + 1.5));
  const tick = top <= 0.6 ? 0.2 : top <= 1.5 ? 0.5 : top <= 3.5 ? 1 : 2, ymax = Math.ceil(top / tick + 0.15) * tick;
  const X = t => L + (t - x0) / (x1 - x0) * pw, Y = v => T + ph - Math.max(-0.08, Math.min(ymax, v)) / ymax * ph;
  let s = `<defs><clipPath id="dcClip"><rect x="${L}" y="${T - 2}" width="${pw}" height="${ph + 2}"/></clipPath></defs>`;
  for (let v = 0; v <= ymax + 1e-6; v += tick) s += `<line class="c-grid" x1="${L}" x2="${L + pw}" y1="${Y(v)}" y2="${Y(v)}"/><text class="c-mute" x="${L - 5}" y="${Y(v) + 3.5}" text-anchor="end">${v === 0 ? "0" : `${+v.toFixed(1)} m`}</text>`;
  const span = x1 - x0, step = span > 60 ? 24 : 12;
  for (let t = Math.ceil(x0 / step) * step; t <= x1; t += step) {
    s += `<line class="c-axis" x1="${X(t)}" x2="${X(t)}" y1="${T + ph}" y2="${T + ph + 3}"/><text class="c-mute" x="${X(t)}" y="${H - 3}" text-anchor="middle">${t === 0 ? "peak" : `${t > 0 ? "+" : "−"}${Math.abs(t)} h`}</text>`;
  }
  s += `<line class="c-peak" x1="${X(0)}" x2="${X(0)}" y1="${T}" y2="${T + ph}"/>`;
  s += `<line class="c-step" x1="${L}" x2="${L + pw}" y1="${Y(STEP)}" y2="${Y(STEP)}"/><text class="c-mute" x="${L + pw - 2}" y="${Y(STEP) - 3}" text-anchor="end">step</text>`;
  if (river) s += `<polyline class="c-river" clip-path="url(#dcClip)" points="${river.map((v, f) => `${X(hr(rr, f)).toFixed(1)},${Y(v).toFixed(1)}`).join(" ")}"/>`;
  // Lines: the others first, the one playing on top.
  const order = keys.filter(k => k !== play).concat(keys.includes(play) ? [play] : []), labels = [];
  for (const k of order) {
    const r = cur.rec.get(k), v = ser.get(k), on = k === play, what = !REAL.includes(k);
    const cls = on ? (what ? "c-on c-what" : "c-on") : k === "1974" ? "c-off c-dash" : what ? "c-off c-what" : "c-off";
    s += `<polyline class="${cls}" clip-path="url(#dcClip)" points="${Array.from(v, (d, f) => `${X(hr(r, f)).toFixed(1)},${Y(d).toFixed(1)}`).join(" ")}"/>`;
    let pk = 0, pf = 0; for (let f = 0; f < v.length; f++) if (v[f] > pk) { pk = v[f]; pf = f; }
    if (pk >= WET && hr(r, pf) >= x0 && hr(r, pf) <= x1) labels.push({ x: X(hr(r, pf)), y: Y(pk), text: `${what ? `${k.slice(0, 4)}+sea` : k} ${f2(pk)} m`, on });
  }
  // Peak labels: above each peak, nudged apart.
  labels.sort((a, b) => a.y - b.y);
  const placed = [];
  for (const l of labels) {
    let y = l.y - 5;
    for (const p of placed) if (Math.abs(p.x - l.x) < 70 && Math.abs(p.y - y) < 11) y = p.y + 11;
    y = Math.max(9, Math.min(T + ph - 2, y));
    placed.push({ x: l.x, y });
    const anchor = l.x > L + pw - 40 ? "end" : l.x < L + 40 ? "start" : "middle";
    s += `<circle class="${l.on ? "c-dot-on" : "c-dot"}" cx="${l.x.toFixed(1)}" cy="${l.y.toFixed(1)}" r="2.5"/><text class="${l.on ? "c-lab-on" : "c-lab"}" x="${l.x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}">${l.text}</text>`;
  }
  // The moment showing.
  if (pr && ser.has(play)) {
    const t = sim.playTime, x = X((t - pr.header.peak) / 3600), v = ser.get(play), k = Math.max(0, Math.min(v.length - 1, t / pr.header.step));
    const d = v[Math.floor(k)] + (v[Math.min(v.length - 1, Math.floor(k) + 1)] - v[Math.floor(k)]) * (k - Math.floor(k));
    s += `<line class="c-now" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${T}" y2="${T + ph}"/><circle class="c-dot-now" cx="${x.toFixed(1)}" cy="${Y(d).toFixed(1)}" r="3.5"/>`;
  }
  const words = order.map(k => { const v = ser.get(k); let pk = 0; for (const d of v) pk = Math.max(pk, d); return `${k}: ${pk >= WET ? `${f2(pk)} m at its deepest` : "dry"}`; });
  const label = `Chart of the water ${door ? "at the door" : "here"} over each flood, hours from the river's peak. ${words.join("; ")}.${pr ? ` Now: ${when(pr.header.clock0 + sim.playTime * 1000)}.` : ""}`;
  return { body: s, label };
}

// ---------- the runs ----------
const RUN = {
  base: "the run as recorded", "slope-lo": "the river's slope ×0.7", "slope-hi": "the river's slope ×1.3", "grate-lo": "the drain grates 25% blocked",
  "grate-hi": "the drain grates 75% blocked", "rough-lo": "smoother ground", "rough-hi": "rougher ground", valves: "the Margaret Street valves the other way",
};
const rng = (a, b) => {
  if (b - a < 0.05) return `about ${f2((a + b) / 2)} m`;
  const p = a.toFixed(1) === b.toFixed(1) ? 2 : 1;
  return `${a.toFixed(p)}–${b.toFixed(p)} m`;
};

// One line about the uncertainty runs of flood `key` at `cells`, as HTML (a row of dots and words), or "" when there
// were no runs for that flood or none of them put water there. door: a building.
export function runsLine(key, cells, door) {
  const where = door ? "this door" : "here";
  const r = spotRuns(key, cells);
  if (r) {
    const M = r.depth.length, wet = Array.from(r.depth).filter(d => d >= WET), N = wet.length;
    if (!N) return "";
    const lo = Math.min(...wet), hi = Math.max(...wet);
    const dots = Array.from(r.depth, (d, k) => `<i class="${d >= WET ? "on" : ""}${r.runs[k] === "base" ? " base" : ""}" title="${RUN[r.runs[k]] || r.runs[k]}: ${d >= WET ? `${f2(d)} m` : "dry"}"></i>`).join("");
    // Where one run differs from the rest, say which.
    const odd = N === 1 ? r.runs[r.depth.findIndex(d => d >= WET)] : N === M - 1 ? r.runs[r.depth.findIndex(d => d < WET)] : "";
    const why = odd ? ` (${N === 1 ? "with" : "not with"} ${RUN[odd] || odd})` : "";
    const text = N === M ? `Water reached ${where} in all ${M} runs of the model; ${rng(lo, hi)} deep.`
      : `Water reached ${where} in ${N} of ${M} runs of the model${why}; ${rng(lo, hi)} deep ${N === 1 ? "in that run" : "in those"}.`;
    return `<span class="runs-dots" aria-hidden="true">${dots}</span><span class="runs-t">${text}</span>`;
  }
  // An older ranges.bin with only the lowest and highest: say what that can say.
  const g = spotRange(key, cells);
  if (!g || g.hi < WET) return "";
  return `<span class="runs-t">${g.lo >= WET ? `Water reached ${where} in every run of the model; ${rng(g.lo, g.hi)} deep.` : `Water reached ${where} in some runs of the model, up to ${f2(g.hi)} m deep.`}</span>`;
}
