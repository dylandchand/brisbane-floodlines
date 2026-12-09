// The timeline under the clock while a recording plays: the river level at the gauge across the whole flood,
// what has played so far, the peak, midnights, and the playhead. Click or drag to jump; arrow keys step ten
// minutes (Shift: an hour), Home and End go to the ends.
import { sim } from "../sim/client.js";
import { app, setPlaying } from "./panels.js";

const $ = id => document.getElementById(id);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const local = ms => new Date(ms + 10 * 3600e3);   // Brisbane, UTC+10
const label = (r, t) => { const d = local(r.header.clock0 + t * 1000); return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} on ${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };

let box, cv, drawn = "", dragging = false;

// Seek, then refresh the Play button ("Play again" only at the end).
const jump = t => sim.seek(t).then(() => setPlaying(app.playing));

export function initTimeline() {
  box = $("timeline"); cv = $("tlCanvas");
  const at = e => { const b = cv.getBoundingClientRect(), r = sim.recording; return r ? Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * r.duration : 0; };
  cv.addEventListener("pointerdown", e => { if (!sim.recording) return; dragging = true; cv.setPointerCapture(e.pointerId); jump(at(e)); });
  cv.addEventListener("pointermove", e => { if (dragging) jump(at(e)); });
  cv.addEventListener("pointerup", () => { dragging = false; });
  cv.addEventListener("pointercancel", () => { dragging = false; });
  box.addEventListener("keydown", e => {
    const r = sim.recording; if (!r) return;
    const stepT = e.shiftKey ? 3600 : 600, t = sim.playTime;
    const to = { ArrowRight: t + stepT, ArrowUp: t + stepT, ArrowLeft: t - stepT, ArrowDown: t - stepT, Home: 0, End: r.duration }[e.key];
    if (to === undefined) return;
    e.preventDefault(); jump(to);
  });
}

// Every animation frame; redraws only when something visible changed.
export function updateTimeline() {
  const r = sim.recording;
  box.hidden = !r;
  if (!r) { drawn = ""; return; }
  const w = cv.clientWidth, h = cv.clientHeight;
  if (!w) return;
  const t = sim.playTime, key = `${r.header.event}|${w}|${h}|${Math.round(t / r.duration * w * 2)}|${document.body.className}`;
  if (key === drawn) return;
  drawn = key;
  box.setAttribute("aria-valuemax", String(Math.round(r.duration / 60)));
  box.setAttribute("aria-valuenow", String(Math.round(t / 60)));
  box.setAttribute("aria-valuetext", label(r, t));

  const px = devicePixelRatio || 1;
  cv.width = w * px; cv.height = h * px;
  const x = cv.getContext("2d"), S = r.header.stage, F = S.length;
  x.scale(px, px);
  const ink = getComputedStyle(document.body).color, top = 13, bot = h - 2;
  let lo = Infinity, hi = -Infinity;
  for (const v of S) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  lo = Math.floor(lo); hi = Math.max(lo + 1, hi);
  const X = k => k / (F - 1) * w, Y = v => bot - (v - lo) / (hi - lo) * (bot - top), now = t / r.duration * w;
  const curve = () => { x.beginPath(); x.moveTo(0, bot); for (let k = 0; k < F; k++) x.lineTo(X(k), Y(S[k])); x.lineTo(w, bot); x.closePath(); };
  // Midnights.
  x.strokeStyle = ink; x.globalAlpha = 0.18; x.lineWidth = 1;
  x.fillStyle = ink; x.font = "11px Overpass,sans-serif"; x.textAlign = "left";
  const c0 = r.header.clock0, day = 86400e3, first = Math.ceil((c0 + 10 * 3600e3) / day) * day - 10 * 3600e3;
  for (let ms = first; ms < c0 + r.duration * 1000; ms += day) {
    const xx = (ms - c0) / 1000 / r.duration * w, d = local(ms);
    x.globalAlpha = 0.18; x.beginPath(); x.moveTo(xx, top - 2); x.lineTo(xx, bot); x.stroke();
    x.globalAlpha = 0.55; x.fillText(`${d.getUTCDate()} ${MON[d.getUTCMonth()]}`, xx + 3, 10);
  }
  // The river: all of it pale, what has played in depth blue.
  x.globalAlpha = 1;
  curve(); x.fillStyle = "rgba(47,127,193,.16)"; x.fill();
  x.save(); x.beginPath(); x.rect(0, 0, now, h); x.clip();
  curve(); x.fillStyle = "rgba(47,127,193,.55)"; x.fill();
  x.restore();
  // Peak.
  const pk = r.header.peak / r.duration * w;
  x.fillStyle = ink; x.textAlign = pk > w - 60 ? "right" : "left";
  x.beginPath(); x.arc(pk, Y(r.header.peakLevel), 2.5, 0, 7); x.fill();
  x.globalAlpha = 0.8; x.fillText(`peak ${r.header.peakLevel.toFixed(2)} m`, pk + (pk > w - 60 ? -5 : 5), Math.max(top + 9, Y(r.header.peakLevel) + 4));
  // Playhead.
  x.globalAlpha = 1; x.strokeStyle = "#d6127e"; x.lineWidth = 2;
  x.beginPath(); x.moveTo(now, top - 3); x.lineTo(now, bot); x.stroke();
}
