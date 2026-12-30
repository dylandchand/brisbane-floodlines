// The timeline while a recording plays: the river level at the gauge across the whole flood, what has played so far,
// the level now and at the peak written over it, the days along its foot, and the playhead; with milestones.json, a
// ring on the river at each milestone (tools/cbd/milestones.mjs) and a line under it naming the next one (or the last,
// once all have passed) that jumps there. The full view adds the number of buildings with water at the door, a magenta
// line. Click or drag to jump (a click beside a milestone lands on it); hovering shows the moment, river and buildings
// wet under the pointer; arrow keys step ten minutes (Shift: an hour), Home and End go to the ends. One timeline
// serves the panel, the simple view's bar and the walk's bar (mode.js placeShared moves it).
import { sim } from "../sim/client.js";
import { app, setPlaying } from "./panels.js";
import { esc } from "./esc.js";
import { local, clock12, dayShort, dayLong } from "./when.js";

const $ = id => document.getElementById(id);
const label = (r, t) => { const d = local(r.header.clock0 + t * 1000); return `${clock12(d)}, ${dayLong(d)}`; };
const short = (r, t) => { const d = local(r.header.clock0 + t * 1000); return `${clock12(d)}, ${dayShort(d)}`; };
const spoken = (r, t) => { const k = Math.min(r.header.frames - 1, Math.round(t / r.header.step)), ms = milestonesFor(r); return `${label(r, t)}. River ${r.header.stage[k].toFixed(1)} metres.${ms ? ` ${ms.wet[Math.min(ms.wet.length - 1, k)]} buildings with water at the door.` : ""}`; };

// This recording's milestones, if milestones.json was made from the same recording (same frame count).
export function milestonesFor(r) {
  const m = r && app.milestones?.events?.[r.header.key || r.header.event];
  return m && m.frames === r.header.frames ? m : null;
}
// For a what-if, the real flood's milestones (same hours, same frames), to draw beside it.
function realFor(r) {
  const m = r?.header.key && app.milestones?.events?.[r.header.event];
  return m && m.frames === r.header.frames ? m : null;
}
const sentence = m => esc(`${m.label}${m.detail ? `: ${m.detail}` : ""}`);

let box, cv, tip, drawn = "", dragging = false, nextMark = null, nextKey = "", hoverX = -1, say = "";

// The readout over the timeline at time t (and x px along it): the moment, the river at the gauge and the
// buildings with water at the door then, or the milestone when the pointer is on one.
function showTip(r, t, x, mark) {
  const ms = milestonesFor(r), k = Math.min(r.header.frames - 1, Math.round(t / r.header.step));
  const real = realFor(r);
  const wet = ms ? ` · ${ms.wet[Math.min(ms.wet.length - 1, k)]} buildings wet${real ? ` (real flood ${real.wet[Math.min(real.wet.length - 1, k)]})` : ""}` : "";
  tip.innerHTML = mark ? `<b>${short(r, mark.t)}</b> · ${esc(mark.label)}` : `<b>${short(r, t)}</b> · river ${r.header.stage[k].toFixed(2)} m${wet}`;
  tip.hidden = false;
  const w = box.clientWidth, half = tip.offsetWidth / 2;
  tip.style.left = `${Math.max(half, Math.min(w - half, x))}px`;
}

// Seek, then refresh the Play button ("Play again" only at the end).
const jump = t => sim.seek(t).then(() => setPlaying(app.playing));

export function initTimeline() {
  box = $("timeline"); cv = $("tlCanvas"); tip = $("tlTip");
  const at = e => {
    const b = cv.getBoundingClientRect(), r = sim.recording;
    if (!r) return 0;
    const f = Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)), near = milestonesFor(r)?.marks.find(m => Math.abs(m.t / r.duration - f) * b.width < 6);
    return near && !dragging ? near.t : f * r.duration;
  };
  cv.addEventListener("pointerdown", e => { if (!sim.recording) return; jump(at(e)); dragging = true; cv.setPointerCapture(e.pointerId); hover(e); });
  $("tlNext").addEventListener("click", () => { if (nextMark) jump(nextMark.t); });
  const hover = e => {
    const r = sim.recording; if (!r) return;
    const b = cv.getBoundingClientRect(), x = e.clientX - b.left, t = at(e);
    const mark = !dragging && milestonesFor(r)?.marks.find(m => m.t === t);
    hoverX = x; drawn = "";
    showTip(r, t, x, mark);
  };
  const leave = () => { tip.hidden = true; hoverX = -1; drawn = ""; };
  cv.addEventListener("pointermove", e => { if (dragging) jump(at(e)); hover(e); });
  cv.addEventListener("pointerenter", hover);
  cv.addEventListener("pointerleave", () => { if (!dragging) leave(); });
  cv.addEventListener("pointerup", e => { dragging = false; if (e.pointerType !== "mouse") leave(); });
  cv.addEventListener("pointercancel", () => { dragging = false; leave(); });
  box.addEventListener("keydown", e => {
    const r = sim.recording; if (!r) return;
    const stepT = e.shiftKey ? 3600 : 600, t = sim.playTime;
    const to = { ArrowRight: t + stepT, ArrowUp: t + stepT, ArrowLeft: t - stepT, ArrowDown: t - stepT, Home: 0, End: r.duration }[e.key];
    if (to === undefined) return;
    e.preventDefault(); e.stopPropagation(); jump(to);   // on foot the arrows would walk too
  });
}

// Every animation frame; redraws only when something visible changed.
export function updateTimeline() {
  const r = sim.recording;
  box.hidden = !r;
  drawNext(r);
  if (!r) { drawn = ""; return; }
  const w = cv.clientWidth, h = cv.clientHeight;
  if (!w) return;
  const t = sim.playTime, key = `${r.header.key || r.header.event}|${w}|${h}|${Math.round(t / r.duration * w * 2)}|${document.body.className}|${hoverX}`;
  if (key === drawn) return;
  drawn = key;
  box.setAttribute("aria-valuemax", String(Math.round(r.duration / 60)));
  box.setAttribute("aria-valuenow", String(Math.round(t / 60)));
  if (say !== (say = `${r.header.key || r.header.event}|${Math.round(t / 600)}`)) box.setAttribute("aria-valuetext", spoken(r, t));

  const px = devicePixelRatio || 1, z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--z")) || 1;   // larger on big monitors (styles.css)
  cv.width = w * px; cv.height = h * px;
  const x = cv.getContext("2d"), S = r.header.stage, F = S.length;
  x.scale(px, px);
  const plain = document.body.classList.contains("simple"), ink = getComputedStyle(box).color, top = 19 * z, bot = h - 15 * z;
  let lo = Infinity, hi = -Infinity;
  const rise = r.header.rise || 0;                   // a what-if: the real river, this much lower, is drawn too
  for (const v of S) { lo = Math.min(lo, v - rise); hi = Math.max(hi, v); }
  lo = Math.floor(lo); hi = Math.max(lo + 1, hi);
  const X = k => k / (F - 1) * w, Y = v => bot - (v - lo) / (hi - lo) * (bot - top), now = t / r.duration * w;
  const curve = () => { x.beginPath(); x.moveTo(0, bot); for (let k = 0; k < F; k++) x.lineTo(X(k), Y(S[k])); x.lineTo(w, bot); x.closePath(); };
  // The days, along the foot: a line at each midnight, its date after it where there is room (every other day on a phone).
  x.strokeStyle = ink; x.lineWidth = 1;
  x.fillStyle = ink; x.font = `${12 * z}px Inter,system-ui,sans-serif`; x.textAlign = "left";
  const c0 = r.header.clock0, day = 86400e3, first = Math.ceil((c0 + 10 * 3600e3) / day) * day - 10 * 3600e3;
  const dayW = day / 1000 / r.duration * w, every = Math.max(1, Math.ceil(50 * z / dayW));
  for (let ms = first, k = 0; ms < c0 + r.duration * 1000; ms += day, k++) {
    const xx = (ms - c0) / 1000 / r.duration * w, name = dayShort(local(ms));
    x.globalAlpha = 0.18; x.beginPath(); x.moveTo(xx, top); x.lineTo(xx, bot + 3); x.stroke();
    if (k % every || xx + x.measureText(name).width > w) continue;
    x.globalAlpha = 0.72; x.fillText(name, xx, h - 1);
  }
  // The river: all of it pale, what has played in depth blue, its line on top.
  x.globalAlpha = 1;
  curve(); x.fillStyle = "rgba(98,167,198,.2)"; x.fill();
  x.save(); x.beginPath(); x.rect(0, 0, now, h); x.clip();
  curve(); x.fillStyle = "rgba(47,127,193,.62)"; x.fill();
  x.restore();
  x.strokeStyle = "rgba(98,167,198,.85)"; x.lineWidth = 1.25; x.lineJoin = "round";
  x.beginPath(); for (let k = 0; k < F; k++) x[k ? "lineTo" : "moveTo"](X(k), Y(S[k])); x.stroke();
  if (rise) {                                        // the real river, dashed
    x.strokeStyle = "rgba(98,167,198,.9)"; x.lineWidth = 1; x.setLineDash([3, 3]);
    x.beginPath(); for (let k = 0; k < F; k++) x[k ? "lineTo" : "moveTo"](X(k), Y(S[k] - rise)); x.stroke(); x.setLineDash([]);
  }
  // The full view: buildings with water at the door, faint ahead, stronger where played, a ring at each milestone; a
  // what-if also draws the real flood's line, dashed in ink. The simple view says the number in words, so only the
  // milestones' rings show, on the river.
  const ms = milestonesFor(r), real = realFor(r), card = getComputedStyle(box.closest(".card") || document.body).backgroundColor;
  const ring = (mx, my, c) => { x.globalAlpha = 1; x.fillStyle = card; x.strokeStyle = c; x.lineWidth = 1.5; x.beginPath(); x.arc(mx, my, 3.2 * z, 0, 7); x.fill(); x.stroke(); };
  if (ms && plain) for (const m of ms.marks) ring(m.t / r.duration * w, Y(S[Math.min(F - 1, Math.round(m.t / r.header.step))]), ink);
  else if (ms) {
    const wet = ms.wet, most = Math.max(1, ...wet, ...(real ? real.wet : [])), Yw = v => bot - v / most * (bot - top) * 0.92;
    if (real) {
      x.strokeStyle = ink; x.lineWidth = 1.2; x.globalAlpha = 0.55; x.setLineDash([3, 3]);
      x.beginPath(); for (let k = 0; k < real.wet.length; k++) x[k ? "lineTo" : "moveTo"](X(k), Yw(real.wet[k])); x.stroke(); x.setLineDash([]);
    }
    const line = () => { x.beginPath(); for (let k = 0; k < wet.length; k++) x[k ? "lineTo" : "moveTo"](X(k), Yw(wet[k])); };
    x.strokeStyle = "#d6127e"; x.lineWidth = 1.5; x.lineJoin = "round";
    x.globalAlpha = 0.3; line(); x.stroke();
    x.save(); x.beginPath(); x.rect(0, 0, now, h); x.clip(); x.globalAlpha = 0.9; line(); x.stroke(); x.restore();
    for (const m of ms.marks) ring(m.t / r.duration * w, Yw(wet[Math.min(wet.length - 1, Math.round(m.t / ms.step))]), "#d6127e");
  }
  // The level now, over the playhead, and at the peak, over its dot: both kept inside the chart, and the peak's makes way.
  const pk = r.header.peak / r.duration * w, pkText = `peak ${r.header.peakLevel.toFixed(2)} m`, nowText = `now ${S[Math.min(F - 1, Math.round(t / r.header.step))].toFixed(2)} m`;
  x.fillStyle = ink; x.textAlign = "left"; x.globalAlpha = 1;
  if (!plain || !ms?.marks.some(m => Math.abs(m.t - r.header.peak) / r.duration * w < 9)) { x.beginPath(); x.arc(pk, Y(r.header.peakLevel), 2.5 * z, 0, 7); x.fill(); }   // else a milestone's ring stands there
  x.font = `600 ${12 * z}px Inter,system-ui,sans-serif`;
  const nw = x.measureText(nowText).width, clamp = (v, ww) => Math.max(0, Math.min(w - ww, v)), nx = clamp(now < pk ? now - nw : now - 1, nw);
  x.fillText(nowText, nx, 10 * z);
  x.font = `${12 * z}px Inter,system-ui,sans-serif`;
  const pw = x.measureText(pkText).width, GAP = 10, free = a => a >= 0 && a + pw <= w && (a + pw + GAP <= nx || a >= nx + nw + GAP);
  const px0 = [clamp(pk - pw / 2, pw), nx + nw + GAP, nx - GAP - pw].filter(free).sort((a, b) => Math.abs(a + pw / 2 - pk) - Math.abs(b + pw / 2 - pk))[0];
  if (px0 !== undefined && Math.abs(px0 + pw / 2 - pk) < pw) { x.globalAlpha = 0.8; x.fillText(pkText, px0, 10 * z); }
  // Where a click would land: a faint line under the pointer.
  if (hoverX >= 0 && !dragging) {
    x.globalAlpha = 0.45; x.strokeStyle = ink; x.lineWidth = 1; x.setLineDash([2, 2]);
    x.beginPath(); x.moveTo(hoverX, top - 5); x.lineTo(hoverX, bot); x.stroke(); x.setLineDash([]);
  }
  // Playhead, in ink: magenta on the map means a building with water at its door, and nothing else.
  x.globalAlpha = 1; x.strokeStyle = ink; x.lineWidth = 2;
  x.beginPath(); x.moveTo(now, top - 6); x.lineTo(now, bot); x.stroke();
}

// The line under the timeline: the next milestone, or the last once all have passed. Redrawn when it changes.
function drawNext(r) {
  const el = $("tlNext"), ms = milestonesFor(r);
  if (!ms) { if (!el.hidden) { el.hidden = true; nextKey = ""; nextMark = null; } return; }
  const t = sim.playTime, ahead = ms.marks.find(m => m.t > t + 60), m = ahead || ms.marks.at(-1);
  const key = `${r.header.key || r.header.event}|${m.t}|${!!ahead}`;
  if (key === nextKey) return;
  nextKey = key; nextMark = m; el.hidden = false;
  el.innerHTML = `<b>${ahead ? "Next" : "Last"}, ${short(r, m.t)}:</b> ${sentence(m)}`;
  el.title = ahead ? "Jump to this moment" : "Jump back to this moment";
}
