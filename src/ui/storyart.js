// Small drawings on the story's cards (ui/story.js `art`, drawn by ui/tour.js), made from the model's own numbers:
//   riverArt   a long section of the river through the map, its surface now from the profile the model holds
//   drainArt   a cutaway of one street drain, its pipe and its outlet at the river (heights to scale, length not)
//   hoursArt   buildings newly wet each hour of the rise, the fastest hour in pink, the hour showing marked
//   gaugeArt   the guess as a gauge board: the river now, your mark, and once answered the peak and 1974's
// Each returns { el, place, update(state) }: el is a <figure> (an SVG with a text description for screen readers),
// place says where the card puts it ("card": above the thing to do; "act": inside it; "side": beside it), and
// update redraws it for the moment showing (tour.js calls it a few times a second, and the stop's controls with
// their own values). SVGs are drawn in pixels at the figure's own width, so the lettering keeps its size on phones.
// The picture comes first, so a drawing waits behind a link ("How the drains let it in"), except the river's long section
// and the gauge on a window with room for them: those are what their cards are about.
import { S, KIND } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { TYPE } from "../sim/drains.js";
import { depthWords } from "./depth.js";

const NS = "http://www.w3.org/2000/svg";
const phone = () => matchMedia("(max-width:720px)").matches;
let shown = false;   // phones: the visitor asked to see the drawings (kept for the rest of the visit)
const f2 = v => v.toFixed(2);
const esc = t => String(t).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const fmt = n => n.toLocaleString("en-AU");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// A figure with an SVG drawn at its own width, a one-line caption, and on phones a button that shows it.
// `ask`: the link that shows the drawing, on every window; without it only phones wait for one.
function figure(cls, caption, draw, ask = "") {
  const el = document.createElement("figure");
  el.className = `tour-art ${cls}${ask ? " fold" : ""}${shown ? " open" : ""}`;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("role", "img");
  const cap = document.createElement("figcaption");
  cap.textContent = caption;
  const btn = document.createElement("button");
  btn.className = "linkbtn art-toggle";
  btn.type = "button";
  btn.setAttribute("aria-expanded", String(shown));
  btn.addEventListener("click", () => {
    shown = !el.classList.contains("open");
    el.classList.toggle("open", shown);
    btn.textContent = shown ? "Hide the drawing" : ask || "Show the drawing";
    btn.setAttribute("aria-expanded", String(shown));
    redraw();
  });
  btn.textContent = shown ? "Hide the drawing" : ask || "Show the drawing";
  el.append(btn, svg, cap);
  let last = {};
  const redraw = (state = last) => {
    last = state;
    if ((ask || phone()) && !el.classList.contains("open")) return;
    const w = Math.round(el.clientWidth || svg.clientWidth || 0) || 480;
    const { body, h, label, width = w } = draw(w, state);
    svg.setAttribute("viewBox", `0 0 ${width} ${h}`);
    svg.setAttribute("width", width);
    svg.setAttribute("height", h);
    svg.setAttribute("aria-label", label);
    svg.innerHTML = body;
  };
  return { el, update: s => redraw({ ...last, ...s }) };
}
// Lettering: Inter from the page, text in the card's inks.
const text = (x, y, s, { anchor = "start", cls = "", size = 11, weight = 500 } = {}) =>
  `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" font-size="${size}" font-weight="${weight}" class="${cls}">${esc(s)}</text>`;
const line = (x1, y1, x2, y2, cls, extra = "") => `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="${cls}"${extra}/>`;
const poly = (pts, cls) => `<polygon points="${pts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ")}" class="${cls}"/>`;
const path = (pts, cls) => `<polyline points="${pts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ")}" class="${cls}"/>`;

// Labels on one side of a vertical scale, pushed apart so none overlaps: [{ y, ... }] → each gets ly.
function spread(items, gap, top, bottom) {
  const a = items.slice().sort((p, q) => p.y - q.y);
  for (const it of a) it.ly = it.y;
  for (let pass = 0; pass < 20; pass++) {
    let moved = false;
    for (let k = 1; k < a.length; k++) {
      const d = a[k].ly - a[k - 1].ly;
      if (d < gap) { const m = (gap - d) / 2; a[k].ly += m; a[k - 1].ly -= m; moved = true; }
    }
    for (const it of a) it.ly = clamp(it.ly, top, bottom);
    if (!moved) break;
  }
  return items;
}

// The river's surface at a point km along it (upstream positive) for a City gauge reading, as riverLevel() does.
function levelAt(stage, km) {
  if (!S.profile) return stage;
  const [up, down] = S.slope || S.profile(stage - (S.rise || 0));
  return stage + km * (km > 0 ? up : down);
}

// ---------- A river that slopes ----------
// peakLevel: this flood's peak at the City gauge, for a faint line and the scale.
export function riverArt({ peakLevel }) {
  // The held river's ends, and the ground along the banks: open land 10–20 m back from the river (the cells right
  // beside it are the intertidal edge), in 100 m steps along the river, by the nearest river cell's km.
  let k0 = Infinity, k1 = -Infinity;
  const { NX, NY, kind, z } = S, bins = new Map(), dist = new Uint8Array(NX * NY).fill(255), km = new Float32Array(NX * NY);
  let front = [];
  for (const c of S.held || []) { const k = S.riverKm[c]; k0 = Math.min(k0, k); k1 = Math.max(k1, k); dist[c] = 0; km[c] = k; front.push(c); }
  for (let d = 1; d <= 4 && front.length; d++) {
    const next = [];
    for (const c of front) {
      const i = c % NX, j = (c / NX) | 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= NX || jj >= NY) continue;
        const e = jj * NX + ii;
        if (dist[e] !== 255 || kind[e] === KIND.CHANNEL || kind[e] === KIND.BUILDING) continue;
        dist[e] = d; km[e] = km[c]; next.push(e);
        if (d >= 2) { const b = Math.round(km[c] * 10); if (!bins.has(b)) bins.set(b, []); bins.get(b).push(z[e]); }
      }
    }
    front = next;
  }
  const q = (a, p) => a[Math.min(a.length - 1, Math.floor(p * a.length))];
  const bank = [...bins.entries()].sort((a, b) => a[0] - b[0]).map(([b, v]) => { v.sort((x, y) => x - y); return [b / 10, q(v, 0.15), q(v, 0.4)]; });
  // smoothed over five steps, so the band reads as a bank and not as noise
  const band = bank.map((p, k) => {
    const w = bank.slice(Math.max(0, k - 2), k + 3);
    return [p[0], w.reduce((s, x) => s + x[1], 0) / w.length, w.reduce((s, x) => s + x[2], 0) / w.length];
  });
  const lo = 0, hi = Math.max(6, Math.ceil(levelAt(peakLevel, k1) + 0.6));
  const bankLo = Math.min(...band.map(b => b[1])), bankMid = band.map(b => b[2]).sort((a, b) => a - b)[band.length >> 1];
  const fig = figure("art-river", "Heights to scale; the river is drawn straight.", (w, st) => {
    const stage = st.stage ?? S.stage, h = 128, L = 30, R = 8, T = 10, B = 20, pw = w - L - R, ph = h - T - B;
    const X = km => L + (k1 - km) / (k1 - k0) * pw, Y = v => T + (1 - (clamp(v, lo, hi) - lo) / (hi - lo)) * ph;
    let s = "";
    for (let v = 0; v <= hi; v += 2) { s += line(L, Y(v), w - R, Y(v), "a-grid"); s += text(L - 5, Y(v) + 3.5, `${v} m`, { anchor: "end", cls: "a-mute", size: 10 }); }
    // a normal high tide
    s += line(L, Y(1), w - R, Y(1), "a-tide");
    s += text(w - R - 2, Y(1) - 4, "normal high tide, 1 m", { anchor: "end", cls: "a-mute", size: 10 });
    // the peak, faint
    const pk = [[X(k1), Y(levelAt(peakLevel, k1))], [X(0), Y(peakLevel)], [X(k0), Y(levelAt(peakLevel, k0))]];
    s += path(pk, "a-peak");
    s += text(X(k0) - 2, pk[2][1] - 4, `at the peak, ${f2(levelAt(peakLevel, k0))} m`, { anchor: "end", cls: "a-mute", size: 10 });
    // the river now, its water under it
    const up = levelAt(stage, k1), down = levelAt(stage, k0), now = [[X(k1), Y(up)], [X(0), Y(stage)], [X(k0), Y(down)]];
    s += poly([...now, [X(k0), Y(lo)], [X(k1), Y(lo)]], "a-water");
    s += path(now, "a-surface");
    // the lower ground by the banks, over the water, so the river shows where it stands above it
    s += poly([...band.map(b => [X(b[0]), Y(b[2])]), ...band.slice().reverse().map(b => [X(b[0]), Y(b[1])])], "a-bank");
    const bl = band[band.length - 1];
    s += text(X(bl[0]) + 2, Math.min(Y(bl[2]) - 4, Y(levelAt(peakLevel, k1)) - 4), "low ground by the banks", { cls: "a-mute", size: 10 });
    // the City gauge
    const gx = X(0), gy = Y(stage);
    s += `<circle cx="${gx.toFixed(1)}" cy="${gy.toFixed(1)}" r="4" class="a-dot"/>`;
    s += text(gx, gy - 8, `City gauge ${f2(stage)} m`, { anchor: gx > w * 0.7 ? "end" : "middle", weight: 600 });
    s += text(L, h - 5, "← upstream", { cls: "a-mute", size: 10 });
    s += text(L + pw / 2, h - 5, `${(k1 - k0).toFixed(1)} km of river`, { anchor: "middle", cls: "a-mute", size: 10 });
    s += text(w - R, h - 5, "downstream →", { anchor: "end", cls: "a-mute", size: 10 });
    return {
      body: s, h,
      label: `Long section of the river through the map, upstream on the left, heights in metres above sea level. The river surface now runs from ${f2(up)} m where it enters the map to ${f2(down)} m where it leaves, ${(k1 - k0).toFixed(1)} km downstream; the City gauge reads ${f2(stage)} m. At the peak it runs from ${f2(levelAt(peakLevel, k1))} to ${f2(levelAt(peakLevel, k0))} m. A normal high tide is 1 m. The lower ground 10 to 20 m back from the banks is mostly ${f2(bankLo)} to ${f2(bankMid)} m.`,
    };
  });
  return { el: fig.el, place: "card", update: fig.update };
}

// ---------- Up through the drains ----------
// The network's counts, and the street drain nearest a spot (local metres) that a pipe joins to an outlet the river
// can come in by, with the way to it.
function network(D) {
  const nn = D.nn, adj = Array.from({ length: nn }, () => []);
  for (let k = 0; k < D.np; k++) { adj[D.a[k]].push([D.b[k], D.len[k]]); adj[D.b[k]].push([D.a[k], D.len[k]]); }
  // street drains joined by pipes to any outlet
  const seen = new Int32Array(nn).fill(-1);
  let comp = 0;
  const outIn = new Set();
  for (let n = 0; n < nn; n++) {
    if (seen[n] >= 0) continue;
    const st = [n]; seen[n] = comp; let hasOut = false;
    while (st.length) { const v = st.pop(); if (D.type[v] === TYPE.OUTLET) hasOut = true; for (const [u] of adj[v]) if (seen[u] < 0) { seen[u] = comp; st.push(u); } }
    if (hasOut) outIn.add(comp);
    comp++;
  }
  let gullies = 0, reach = 0;
  for (let n = 0; n < nn; n++) if (D.type[n] === TYPE.GULLY) { gullies++; if (outIn.has(seen[n])) reach++; }
  return { adj, gullies, reach, km: D.km };
}
export function drainArt({ at }) {
  const D = S.drains;
  if (!D) return null;
  const net = network(D);
  // shortest pipe run from every node to an outlet the river can come in by (not a shut valve)
  const dist = new Float64Array(D.nn).fill(Infinity), via = new Int32Array(D.nn).fill(-1), done = new Uint8Array(D.nn);
  const open = [];
  for (let n = 0; n < D.nn; n++) if (D.type[n] === TYPE.OUTLET && D.river[n] >= 0 && !(D.valves && D.valve[n])) { dist[n] = 0; via[n] = n; open.push(n); }
  while (open.length) {   // the network is small: a plain search for the nearest open node is quick enough
    let bi = 0; for (let k = 1; k < open.length; k++) if (dist[open[k]] < dist[open[bi]]) bi = k;
    const v = open[bi]; open[bi] = open[open.length - 1]; open.pop();
    if (done[v]) continue; done[v] = 1;
    for (const [u, l] of net.adj[v]) if (dist[v] + l < dist[u]) { dist[u] = dist[v] + l; via[u] = via[v]; open.push(u); }
  }
  let g = -1, bd = Infinity;
  for (let n = 0; n < D.nn; n++) {
    if (D.type[n] !== TYPE.GULLY || !isFinite(dist[n]) || D.inCell[n] < 0) continue;
    const d = Math.hypot(D.x[n] - at[0], D.y[n] - at[1]);
    if (d < bd) { bd = d; g = n; }
  }
  const counts = `${Math.round(net.km)} km of pipe; ${fmt(net.reach)} of ${fmt(net.gullies)} street drains reach the river.`;
  if (g < 0) return null;
  const o = via[g], run = dist[g], G = D.ground[g], F = D.floor[g], Fo = D.floor[o], cell = D.inCell[g];
  const riverAt = () => { const c = D.river[o], k = S.riverKm?.[c] ?? 0; return levelAt(S.stage, k); };
  const lo = Math.min(F, Fo) - 0.8, hiFix = G + 0.5;
  const fig = figure("art-drain", `Diagram: heights to scale, length not. ${counts}`, w => {
    const R = riverAt(), P = Math.max(D.H[g] || 0, F), depth = Math.max(0, S.h?.[cell] || 0);
    const hi = Math.max(hiFix, R + 0.3, G + depth + 0.3), h = 124, T = 16, Bm = 6, ph = h - T - Bm;
    const Y = v => T + (1 - (v - lo) / (hi - lo)) * ph;
    const xPit = 46, pitW = 14, xBank = w * 0.7, xOut = xBank + 10, xEnd = w - 4;
    let s = "";
    // the river, at its level beside the outlet (the bank, drawn over it, hides what lies inside the land)
    const bed = Y(lo + 0.15);
    if (R > lo) s += `<rect x="${xBank}" y="${Y(R).toFixed(1)}" width="${(xEnd - xBank).toFixed(1)}" height="${(bed - Y(R)).toFixed(1)}" class="a-water"/>`;
    // the ground: the street, the bank down to the river bed
    s += poly([[0, Y(G)], [xPit, Y(G)], [xPit, Y(F)], [xPit + pitW, Y(F)], [xPit + pitW, Y(G)], [xBank, Y(G)], [xOut, Y(Fo - 0.5)], [xOut + 20, bed], [xEnd, bed], [xEnd, h], [0, h]], "a-soil");
    s += line(Math.max(xBank, xOut - 6), Y(R), xEnd, Y(R), "a-surface");
    // the pipe, from the pit's floor to the outlet, and its water up to a straight line between the two ends' levels
    const pipeH = 9, x1 = xPit + pitW, y1 = Y(F), x2 = xOut, y2 = Y(Fo);
    const top = t => [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t - pipeH];
    const pts = []; for (let k = 0; k <= 20; k++) pts.push(k / 20);
    s += poly([...pts.map(top), ...pts.slice().reverse().map(t => [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t])], "a-pipe");
    // water inside: the level along the pipe runs from the pit's to the river's
    const wl = t => Y(P + (R - P) * t);
    const fill = pts.map(t => { const [x, yt] = top(t), yb = y1 + (y2 - y1) * t; return [x, clamp(wl(t), yt, yb), yb]; });
    if (fill.some(p => p[1] < p[2] - 0.2)) s += poly([...fill.map(p => [p[0], p[1]]), ...fill.slice().reverse().map(p => [p[0], p[2]])], "a-water-in");
    // the pit, its water, and the street's
    s += `<rect x="${xPit}" y="${Y(G).toFixed(1)}" width="${pitW}" height="${(Y(F) - Y(G)).toFixed(1)}" class="a-pit"/>`;
    if (P > F + 0.02) s += `<rect x="${xPit}" y="${Y(Math.min(P, G)).toFixed(1)}" width="${pitW}" height="${(Y(F) - Y(Math.min(P, G))).toFixed(1)}" class="a-water-in"/>`;
    if (depth > 0.02) s += poly([[0, Y(G + depth)], [xBank, Y(G + depth)], [xBank, Y(G)], [0, Y(G)]], "a-water-in");
    s += line(0, Y(G), xBank, Y(G), "a-street");
    s += line(xPit - 3, Y(G) - 1, xPit + pitW + 3, Y(G) - 1, "a-grate");
    // labels
    s += text(xPit + pitW + 8, Y(G) - 6, depth > 0.02 ? `street drain · water ${depthWords(depth)}, ${f2(depth)} m` : `street drain, ground ${f2(G)} m`, { weight: 600 });
    const mid = [x1 + (x2 - x1) * 0.5, y1 + (y2 - y1) * 0.5], back = R > P + 0.03, out = P > R + 0.03;
    s += text(mid[0], mid[1] + 13, `pipe, ${Math.round(run)} m to the river${back ? " · the river pushes in" : out ? " · draining out" : ""}`, { anchor: "middle", cls: "a-mute", size: 10 });
    s += text(xEnd, Y(R) - 5, `river ${f2(R)} m`, { anchor: "end", weight: 600 });
    s += text(xOut - 4, y2 + 12, `outlet ${f2(Fo)} m`, { anchor: "end", cls: "a-mute", size: 10 });
    return {
      body: s, h,
      label: `Diagram of one street drain here, its pipe and its outlet at the river; heights to scale, length not. The street is ${f2(G)} m above sea level and the outlet ${f2(Fo)} m; the pipe runs ${Math.round(run)} m. The river stands at ${f2(R)} m at the outlet, and the water in the drain at ${f2(P)} m${depth > 0.02 ? `, ${f2(depth)} m deep on the street` : ""}. ${counts}`,
    };
  }, "How the drains let it in");
  return { el: fig.el, place: "card", update: fig.update };
}

// ---------- The fastest hour ----------
// wet: buildings with water at the door per recorded frame (milestones.json); step: seconds a frame; rise: the
// fastest hour's start (s); peak (s); clock: s → "HH:MM"; day: s → "28 Feb".
export function hoursArt({ wet, step, rise, peak, clock, day }) {
  const at = t => `${clock(t)} on ${day(t)}`;
  const per = Math.round(3600 / step), kr = Math.round(rise / step), last = Math.min(wet.length - 1, Math.round(peak / step) + per);
  const bars = [];
  for (let s = kr % per; s + per <= last; s += per) bars.push({ t: s * step, n: Math.max(0, wet[s + per] - wet[s]), fast: s === kr });
  const top = Math.max(1, ...bars.map(b => b.n)), fast = bars.find(b => b.fast);
  const fig = figure("art-hours", "Buildings newly wet each hour, up to the peak; the fastest hour in pink.", (w, st) => {
    const t = st.t ?? sim.playTime, h = 92, L = 4, R = 4, T = 14, B = 18, pw = w - L - R, ph = h - T - B, n = bars.length;
    const bw = pw / n, X = tt => L + tt / (n * per * step) * pw - (bars[0].t / (n * per * step)) * pw;
    let s = line(L, T + ph + 0.5, w - R, T + ph + 0.5, "a-axis");
    for (const [k, b] of bars.entries()) {
      const x = L + k * bw + 1, bh = Math.max(b.n ? 2 : 0, b.n / top * ph), y = T + ph - bh;
      s += `<g><title>${clock(b.t)} to ${clock(b.t + 3600)}: ${b.n} building${b.n === 1 ? "" : "s"} newly wet</title><rect x="${x.toFixed(1)}" y="${T}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${ph}" fill="transparent"/>`
        + (bh ? `<path d="M${x.toFixed(1)},${(T + ph).toFixed(1)}V${(y + Math.min(2, bh)).toFixed(1)}q0,-2 2,-2h${Math.max(0, bw - 6).toFixed(1)}q2,0 2,2V${(T + ph).toFixed(1)}Z" class="${b.fast ? "a-hot" : "a-bar"}"/>` : "") + "</g>";
      if (b.fast) s += text(x + (bw - 2) / 2, y - 4, String(b.n), { anchor: "middle", weight: 700 });
    }
    // midnights, with the new day's date; the first day's at the left
    const firstMid = bars.findIndex((b, k) => k && day(b.t) !== day(bars[k - 1].t));
    if (firstMid < 0 || firstMid * bw > 52) s += text(L + 2, T + 7, day(bars[0].t), { cls: "a-mute", size: 10 });
    for (let k = 1; k < n; k++) if (day(bars[k].t) !== day(bars[k - 1].t)) {
      const x = L + k * bw, end = x > w - R - 40;
      s += line(x, T, x, T + ph + 4, "a-grid");
      s += text(end ? x - 3 : x + 3, T + 7, day(bars[k].t), { anchor: end ? "end" : "start", cls: "a-mute", size: 10 });
    }
    // the hour showing, and the peak at the right
    const mx = clamp(X(t), L, w - R), lx = clamp(mx, L + 16, w - R - 16), px = X(peak);
    s += line(mx, T - 4, mx, T + ph + 4, "a-now");
    s += text(lx, h - 4, clock(t), { anchor: "middle", weight: 600, size: 10 });
    if (Math.abs(lx - (w - R - 30)) > 64) s += text(w - R, h - 4, `peak ${clock(peak)}`, { anchor: "end", cls: "a-mute", size: 10 });
    s += line(px, T + ph, px, T + ph + 4, "a-axis");
    return {
      body: s, h,
      label: `Bar chart: buildings newly wet each hour, from ${at(bars[0].t)} to ${at(bars[n - 1].t + 3600)}, around the peak. The fastest hour, from ${at(fast?.t ?? rise)}, added ${fast?.n ?? 0}. Hour by hour: ${bars.map((b, k) => `${k && day(b.t) === day(bars[k - 1].t) ? clock(b.t) : at(b.t)}, ${b.n}`).join("; ")}. Showing ${at(t)}.`,
    };
  }, "Every hour of the rise");
  return { el: fig.el, place: "act", update: fig.update };
}

// ---------- The peak: a gauge board ----------
// ask: the guess's moment; peakLevel, year; open() says whether the guess has been answered; guess() the value.
export function gaugeArt({ peakLevel, year, open, guess }) {
  const P74 = 5.45, top = 6;
  const fig = figure("art-gauge", "The City gauge as a board, in metres above sea level.", (w, st) => {
    const stage = st.stage ?? S.stage, g = st.guess ?? guess(), ans = open();
    const h = 156, T = 8, B = 8, ph = h - T - B, sx = 30, sw = 12, Y = v => T + (1 - v / top) * ph;
    let s = `<rect x="${sx}" y="${T}" width="${sw}" height="${ph}" class="a-board"/>`;
    // the water on the board, up to the river now
    s += `<rect x="${sx}" y="${Y(stage).toFixed(1)}" width="${sw}" height="${(Y(0) - Y(stage)).toFixed(1)}" class="a-water"/>`;
    s += line(sx - 4, Y(stage), sx + sw + 4, Y(stage), "a-surface");
    for (let v = 0; v <= top * 10; v++) {
      const y = Y(v / 10), long = v % 5 === 0;
      s += line(sx + sw, y, sx + sw - (long ? 7 : 3.5), y, "a-tick");
      if (v % 10 === 0) s += text(sx - 6, y + 3.5, String(v / 10), { anchor: "end", cls: "a-mute", size: 10 });
    }
    // marks on the right, labels pushed apart
    const marks = [{ v: 1, text: "normal high tide 1.00 m", cls: "a-tide", tc: "a-mute" }, { v: stage, text: `${ans ? "river" : "river now"} ${f2(stage)} m`, cls: "a-surface", tc: "" }];
    if (g != null) marks.push({ v: g, text: `your guess ${f2(g)} m`, cls: "a-hotl", tc: "", bold: true });
    if (ans) {
      marks.push({ v: peakLevel, text: `the peak ${f2(peakLevel)} m`, cls: "a-ink", tc: "", bold: true });
      if (+year !== 1974) marks.push({ v: P74, text: `1974 peak ${f2(P74)} m`, cls: "a-tide", tc: "a-mute" });
    }
    for (const m of marks) m.y = Y(m.v);
    spread(marks, 13, T + 6, h - B - 2);
    const lx = sx + sw + 22;
    for (const m of marks) {
      s += line(sx - 2, m.y, sx + sw + 8, m.y, m.cls);
      s += `<polyline points="${sx + sw + 8},${m.y.toFixed(1)} ${lx - 4},${m.ly.toFixed(1)}" class="a-lead"/>`;
      s += text(lx, m.ly + 3.5, m.text, { cls: m.tc, weight: m.bold ? 700 : 500 });
    }
    const width = lx + 136;
    return {
      body: s, h, width,
      label: `Gauge board from 0 to ${top} m above sea level. A normal high tide is 1 m; the river ${ans ? "stands" : "now stands"} at ${f2(stage)} m${g != null ? `; your guess is ${f2(g)} m` : ""}${ans ? `; the real peak was ${f2(peakLevel)} m${+year !== 1974 ? `; the 1974 peak was ${f2(P74)} m` : ""}` : ""}.`,
    };
  });
  return { el: fig.el, place: "side", update: fig.update };
}
