// "Share this building" on the building card (ui/inspect.js): a picture made in the browser, 1080 × 1350 (4:5, as
// phones' feeds show it): the view as it is now, cropped round the building, then the card's own answer, laid out as the
// card lays it out: the building's name, the large number for the flood on screen with its words (ui/answer.js), the
// adult and the three floods to one scale (ui/depthfig.js), the site's name and what it isn't (a property report). Sent through the system share sheet (navigator.share with a file) where the browser has one;
// otherwise the picture downloads. Either way a link to this building at this moment (share.js, with the building)
// goes with it, or onto the clipboard. Nothing leaves the browser but what the visitor sends.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { camera, controls, view, renderer, render, afterRender } from "../render/engine.js";
import { orbitPose } from "../camera/tour.js";
import { newFrame } from "../render/prof.js";
import { W, cellX, cellZ, groundCell } from "../world/layout.js";
import { city, towerIn, topAt } from "../world/city.js";
import { app } from "./panels.js";
import { spotFlood } from "./spots.js";
import { answer, WET, REAL } from "./answer.js";
import { figure, paint } from "./depthfig.js";
import { shareLink } from "./share.js";
import { streetNear } from "./places.js";
import { clock12 } from "./when.js";

const $ = id => document.getElementById(id);
const CW = 1080, CH = 1350;                         // the card (the picture's height on it follows the words)
const INK = "#0f1f28", TEXT = "#e6f0f3", MUTE = "#9fb4bd", LINE = "#2a4653", HOT = "#ff5fae", MAG = "#e0388f";
// The drawing's colours: inspect.css's, on this picture's ink.
const FIG = { man: "#cbd6da", water: "rgba(98,167,198,0.32)", level: HOT, "bar-on": "#62a7c6", bar: "#396478", ground: MUTE, lab: TEXT, "lab-on": HOT, mute: MUTE };
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SANS = "Inter, system-ui, sans-serif", SERIF = "'Source Serif 4', Georgia, serif";

// The next frame drawn, copied as it leaves the renderer (a WebGPU or WebGL canvas can only be read in the same
// task it was drawn in). The page's own loop draws it; a page that isn't drawing (a background tab) gets one drawn
// here, with three's frame count moved on (prof.js newFrame) so the scene pass is drawn afresh, not reused.
function grab() {
  return new Promise(res => {
    let timer = 0;
    const f = () => {
      clearTimeout(timer);
      afterRender.splice(afterRender.indexOf(f), 1);
      const src = renderer.domElement, c = document.createElement("canvas");
      c.width = src.width; c.height = src.height;
      c.getContext("2d").drawImage(src, 0, 0);
      res(c);
    };
    afterRender.unshift(f);
    timer = setTimeout(() => { newFrame(); render(0); }, 400);
  });
}

// The building's figures: the deepest water at the door in each real flood, from spots.bin.
function figures(hs) {
  return REAL.map(key => ({ key, f: spotFlood(key, hs.ring) }));
}

const fitText = (g, text, max) => { if (g.measureText(text).width <= max) return text; let t = text; while (t.length > 3 && g.measureText(t + "…").width > max) t = t.slice(0, -1); return t.trimEnd() + "…"; };
// Words over at most `lines` lines of width `max`.
function wrap(g, text, max, lines) {
  const words = text.split(/\s+/), out = [];
  let line = "";
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (g.measureText(t).width <= max || !line) line = t;
    else { out.push(line); line = w; }
  }
  if (line) out.push(line);
  if (out.length > lines) { out.length = lines; out[lines - 1] = fitText(g, out[lines - 1] + " …", max); }
  return out;
}

// The tower pressed, where one stands inside a bigger outline (the card names it too).
const towerAt = ({ house, x, z }) => (house.b != null && city.data ? towerIn(house.b, x + city.data.meta.width / 2, z + city.data.meta.height / 2) : null);
// The picture, as a canvas.
async function compose(spot) {
  const hs = spot.house, b = towerAt(spot) || city.data?.buildings[hs.b];
  await Promise.all([`600 64px ${SERIF}`, `600 30px ${SANS}`, `700 104px ${SANS}`, `400 28px ${SANS}`].map(f => document.fonts.load(f).catch(() => {})));
  // The view as it is if the building stands well inside it and not far off; else, for this one picture, the
  // building framed from the same heading, 34° up (the camera goes back at once).
  const roof = b ? Math.max((b.base ?? 0) + (b.top ?? b.h), city.data.buildings[hs.b].base + topAt(hs.b, (hs.i + 0.5) * S.DX, (hs.j + 0.5) * S.DX)) : groundCell(hs.j * S.NX + hs.i) + 8;   // the roof, where the pin goes
  const at = new THREE.Vector3(cellX(hs.i), roof * W.vex, cellZ(hs.j));
  let p = at.clone().project(camera), restore = null;
  // (A tall screen, a phone, only ever gives a band across its middle: there it is always framed.)
  const el = renderer.domElement, band = Math.min(1, el.clientWidth / 1.49 / el.clientHeight);   // 1.49: about CW / the picture's height
  if (band < 0.75 || !(p.z < 1 && Math.abs(p.x) < 0.8 && Math.abs(p.y) < 0.75 && camera.position.distanceTo(at) < 900)) {
    const t = new THREE.Vector3(at.x, roof * 0.45 * W.vex, at.z), off = camera.position.clone().sub(controls.target);
    const size = (roof - groundCell(hs.j * S.NX + hs.i)) + Math.sqrt(hs.cells.length * S.DX * S.DX / Math.PI);
    // Far enough that the building fills the crop: the crop is the full height of a wide screen, a band across a tall one.
    const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * band);
    const { pos } = orbitPose(t, THREE.MathUtils.radToDeg(Math.atan2(off.x, off.z)), 34, Math.max(150, Math.min(900, size * 1.07 / Math.tan(half))));
    restore = { pos: camera.position.clone(), q: camera.quaternion.clone(), orbit: view.orbit };
    view.orbit = false; camera.position.copy(pos); camera.lookAt(t); camera.updateMatrixWorld();
    p = at.clone().project(camera);
  }
  // A screen narrower than the picture (a phone at its low pixel ratio) draws this one frame sharper.
  const pr0 = renderer.getPixelRatio(), pr = Math.min(2.5, Math.max(pr0, CW / Math.max(1, renderer.domElement.clientWidth)));
  if (pr > pr0 + 0.01) renderer.setPixelRatio(pr);
  let shot;
  try { shot = await grab(); }
  finally { if (pr > pr0 + 0.01) renderer.setPixelRatio(pr0); if (restore) { camera.position.copy(restore.pos); camera.quaternion.copy(restore.q); camera.updateMatrixWorld(); view.orbit = restore.orbit; } }
  const c = document.createElement("canvas"); c.width = CW; c.height = CH;
  const g = c.getContext("2d");
  g.fillStyle = INK; g.fillRect(0, 0, CW, CH);
  // The words first, so the picture gives way to a long name: its height is what they leave.
  const named = !!(hs.name || b?.name), street = streetNear(cellX(hs.i), cellZ(hs.j), 45);
  g.font = `600 64px ${SERIF}`;
  const title = wrap(g, named ? (b?.within != null && b.name) || hs.name || b.name : street ? `A building on ${street}` : "A building", CW - 128, 2);
  const sub = named && street;
  const FW = 500, FH = 350;                          // the drawing
  const PH = CH - (6 + 70 + 72 * (title.length - 1) + (sub ? 44 : 0) + 34 + FH + 50 + 24 + 56);

  // The view, cropped round the building to the picture's shape, as large as the screen allows.
  const sw = shot.width, sh = shot.height, aspect = CW / PH;
  let cw = sw, ch = sw / aspect;
  if (ch > sh) { ch = sh; cw = sh * aspect; }
  const px = (p.x + 1) / 2 * sw, py = (1 - p.y) / 2 * sh;
  // Framed here: the middle of the screen (the camera looks at the building); else round the pin.
  const cx = restore ? (sw - cw) / 2 : Math.max(0, Math.min(sw - cw, px - cw / 2)), cy = restore ? (sh - ch) / 2 : Math.max(0, Math.min(sh - ch, py - ch * 0.55));
  g.drawImage(shot, cx, cy, cw, ch, 0, 0, CW, PH);
  // A pin over the roof, so the building is plain in a picture of a city: a pink dot on a short stem.
  if (p.z < 1) {
    const mx = (px - cx) / cw * CW, my = (py - cy) / ch * PH;
    if (mx > 20 && mx < CW - 20 && my > 70 && my < PH - 40) {
      g.strokeStyle = "#fff"; g.lineWidth = 3; g.beginPath(); g.moveTo(mx, my); g.lineTo(mx, my - 44); g.stroke();
      g.beginPath(); g.arc(mx, my - 54, 13, 0, Math.PI * 2); g.fillStyle = MAG; g.fill(); g.lineWidth = 4; g.stroke();
      g.beginPath(); g.arc(mx, my, 4, 0, Math.PI * 2); g.fillStyle = "#fff"; g.fill();
    }
  }
  const fade = g.createLinearGradient(0, PH - 220, 0, PH);
  fade.addColorStop(0, "rgba(15,31,40,0)"); fade.addColorStop(1, INK);
  g.fillStyle = fade; g.fillRect(0, PH - 220, CW, 220);

  // What the picture shows: the flood and the moment.
  const r = sim.recording;
  if (r) {
    const d = new Date(r.header.clock0 + sim.playTime * 1000 + 10 * 3600e3);
    const what = `${r.header.scenario ? "What if: " : ""}${MON[d.getUTCMonth()]} ${r.header.event} flood · ${clock12(d)}, ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`;
    g.font = `600 26px ${SANS}`;
    const tw = g.measureText(what).width;
    g.fillStyle = "rgba(15,31,40,0.82)"; roundRect(g, 40, 40, tw + 36, 50, 25); g.fill();
    g.fillStyle = TEXT; g.textBaseline = "middle"; g.fillText(what, 58, 66);
  }

  // The words.
  g.textBaseline = "alphabetic";
  let y = PH + 6;
  g.font = `600 24px ${SANS}`; g.fillStyle = MUTE;
  if ("letterSpacing" in g) g.letterSpacing = "3px";
  g.fillText("BRISBANE FLOODLINES", 64, y);
  if ("letterSpacing" in g) g.letterSpacing = "0px";
  y += 70;
  g.font = `600 64px ${SERIF}`; g.fillStyle = TEXT;
  for (const t of title) { g.fillText(t, 64, y); y += 72; }
  y -= 72;
  if (sub) { y += 44; g.font = `400 28px ${SANS}`; g.fillStyle = MUTE; g.fillText(fitText(g, `on ${street}, Brisbane`, CW - 128), 64, y); }
  y += 34;

  // The answer: the number and its words on the left, the drawing on the right, standing on one line.
  const a = answer(hs.ring, hs), foot = y + FH;
  paint(g, figure({ W: FW, H: FH, rows: a.rows, depth: a.depth, fs: 28 }), CW - 64 - FW, y, FIG, (px, bold) => `${bold ? 600 : 400} ${px}px ${SANS}`);
  const tw = CW - 128 - FW - 44;
  g.textAlign = "left";
  g.font = `400 28px ${SANS}`;
  const what = wrap(g, a.what, tw, 5);
  let ty = foot - 8 - 38 * (what.length - 1);
  g.fillStyle = MUTE; what.forEach((s, k) => g.fillText(s, 64, ty + 38 * k));
  ty -= 52;
  if (a.words) { g.font = `600 40px ${SANS}`; g.fillStyle = TEXT; for (const s of wrap(g, a.words, tw, 2).reverse()) { g.fillText(s, 64, ty); ty -= 48; } ty -= 10; }
  let big = 104; do g.font = `700 ${big}px ${SANS}`; while (g.measureText(a.big).width > tw && (big -= 4) > 40);
  g.fillStyle = a.depth >= WET ? HOT : TEXT; g.fillText(a.big, 60, ty);
  g.fillStyle = LINE; g.fillRect(64, CH - 56 - 24 - 28, CW - 128, 2);

  // What it isn't, and where it came from.
  g.font = `400 24px ${SANS}`; g.fillStyle = MUTE;
  g.fillText("A model of the city, not a property report.", 64, CH - 56);
  g.textAlign = "right"; g.font = `600 24px ${SANS}`; g.fillStyle = TEXT;
  g.fillText(location.host || "Brisbane Floodlines", CW - 64, CH - 56);
  g.textAlign = "left";
  return { canvas: c, name: title.join(" "), rows: figures(hs) };
}

function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

// Make the picture and send it on. btn: the card's button (disabled while it works).
export async function shareBuilding(spot, btn) {
  if (!spot?.house) return;
  const say = t => { $("status").textContent = t; };
  btn.disabled = true;
  try {
    const { canvas, name, rows } = await compose(spot);
    const blob = await new Promise(r => canvas.toBlob(r, "image/jpeg", 0.9));
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "building";
    const r = sim.recording, d = r && new Date(r.header.clock0 + sim.playTime * 1000 + 10 * 3600e3);
    const when = d ? `-${r.header.event}-${d.toISOString().slice(5, 16).replace(/[-T:]/g, "")}` : "";   // flood, then MMDDhhmm
    const file = new File([blob], `floodlines-${slug}${when}.jpg`, { type: "image/jpeg" });
    const { url } = shareLink({ building: towerAt(spot) ? city.data.buildings.indexOf(towerAt(spot)) : spot.house.b });
    const text = `${name}: ${rows.map(r => `${r.key} ${r.f && r.f.peak >= 0.05 ? `${r.f.peak.toFixed(2)} m` : "dry"}`).join(" · ")} at the deepest point along its walls, in Brisbane Floodlines' model.`;
    if (import.meta.env.DEV) { window.__shareCard = { canvas, blob, url, text, file: file.name }; if (window.__shareDry) return; }   // console checks: make, don't send
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name, text: `${text} ${url}` }); say(""); return; }
      catch (e) { if (e.name === "AbortError") return; }   // closed the sheet: nothing more to do
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = file.name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    let copied = false;
    try { await navigator.clipboard.writeText(url); copied = true; } catch { /* insecure page or no permission */ }
    say(copied ? "Picture saved, and a link to this building copied." : `Picture saved. Link to this building: ${url}`);
    setTimeout(() => { if ($("status").textContent.startsWith("Picture saved")) say(""); }, 7000);
  } catch (e) {
    console.warn("share card:", e);
    say("The picture couldn't be made.");
  } finally { btn.disabled = false; }
}
