// Film mode (dev server only): ?film=<name> renders one of the films in films.js frame by frame at exact time
// steps, whatever the machine's speed, and saves it as an MP4 (H.264, WebCodecs + mp4-muxer) to film/ in the
// project through the dev server (vite.config.js, film-save). Nothing shows but the 3D view and the film's own
// captions. The page's frame loop stands still while a film runs; film mode calls main.js's tick() itself with
// a made-up clock, so the swoops, easing, traffic and people move exactly as they would at the film's frame rate.
//
//   ?film=showcase              the whole film, as an MP4
//   &shot=4                     that shot only (from 1; with the shots before it run fast, unrecorded, if they
//                               lead into it without a cut)
//   &stills                     a PNG of each shot's middle frame instead of a video (film/<name>/shot-NN.png);
//                               &stills=3 for three of them, first to last (shot-NNa, b, c), and so on up to 26
//   &ss=2                       render at twice the size and scale down (sharper edges; slower)
//   &nocaptions                 no captions or clock (to caption it in an editor)
//   &fps=60                     frames a second (default the film's, usually 30)
//   &blur=8                     motion blur: that many moments inside each frame, averaged in linear light over
//                               the film's shutter (FILM.shutter, a share of the frame; default 0.5, a 180° shutter)
//   &noblur                     no motion blur (quick drafts)
//   &realnight                  the site's own dark night (sky.js), for films lit by lamps
// A shot with a `lens` (films.js) spreads those same moments over a lens as well: true depth of field, and very smooth edges.
//
// window.__film reports progress ({ state, shot, frame, frames, file }); the page title shows it too.
import * as THREE from "three/webgpu";
import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import { camera, controls, view, renderer, params, setQuality, settings, beforeRender, afterRender } from "../render/engine.js";
import { newFrame } from "../render/prof.js";
import { S } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { groundAt } from "../world/layout.js";
import * as world from "../world/index.js";
import { walker, swooping } from "../camera/walk.js";
import { orbitPose } from "../camera/tour.js";
import { app, playEvent, setPlaying, readouts } from "../ui/panels.js";
import { walkAt, leaveWalk } from "../ui/walkhud.js";
import { compareWith } from "../ui/scorecard.js";
import { stopFlights } from "../ui/arrival.js";
import { loading } from "../ui/loader.js";
import { toggleSound } from "../ui/settings.js";
import { soundOn } from "../audio/sound.js";
import { FILMS } from "./films.js";
import { wantStreet, prepState } from "../world/prepare.js";
import { streetReady } from "../world/warmup.js";
import { setPipesShown } from "../world/pipes.js";   // the map's spilling-drain rings, off at street level
import { clearance } from "./clearance.js";
import { makeFinish } from "./finish.js";
import { setCloseTrees } from "../world/trees.js";
import { setFinePeople, showPeople, setCast } from "../world/people.js";
import { buildLive, setLive, runLive } from "./live.js";
import { cutPower, updatePower, powerOffAt } from "../world/power.js";
import { dimLamp, lampSpots, sendLamps, blackOut, lampWall } from "../world/nightlight.js";
import { setFilmShare } from "../world/traffic.js";
import { uDullLeaf } from "../world/leaves.js";
import { vehicles } from "../world/vehicles.js";
import { MOON_DIR, moonShare, cityDark, uPale } from "../render/sky.js";
import { hideClosures, showClosures } from "../world/closures.js";
import { uMuddy, uStill, uRough, uLampGlow, uLampShine } from "../water/surface.js";

const NAME = params.get("film") || "showcase";
const FILM = FILMS[NAME];
const SS = Math.max(1, Math.min(3, +params.get("ss") || 1));
let STILLS = params.has("stills");
const EACH = Math.max(1, Math.min(26, +params.get("stills") || 1));
const CAPTIONS = !params.has("nocaptions");
const ONLY = params.has("shot") ? +params.get("shot") : 0;
const CHECK = params.has("check");                // check every shot against the city (clearance.js); render nothing
const BLUR = params.has("noblur") ? 1 : Math.max(1, Math.min(256, +params.get("blur") || FILM?.blur || 1));
const BNE = 10 * 3600e3;
const status = window.__film = { state: "waiting", shot: 0, frame: 0, frames: 0, file: "", checks: [] };

// Before the page reads its link (main.js): a film opens like a shared link, so a first visit skips the welcome
// card and the first flood loads paused.
export function prepare() {
  buildLive(FILM);
  document.body.classList.add("film");
  if (!location.hash) history.replaceState(null, "", location.pathname + location.search + `#flood=${FILM?.year || 2022}&council=0`);
}
export const film = { driving: false };

const wait = ms => new Promise(r => setTimeout(r, ms));
const smoother = u => u * u * u * (u * (u * 6 - 15) + 10);
const lerp = (a, b, f) => a + (b - a) * f;
// What a shot says about the night itself, as the record has it (films.js): `dark`, the ground whose power was cut by area (rings of
// [x, z], world metres), whatever the water has reached, and `lit`, places in it that kept theirs; `traffic`, a share of the usual cars; `moon`, the real one's place in the sky
// instead of the site's own fixed night light; `muddy`, the river's mirror given up to its brown.
const inside = (ring, x, z) => { let on = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [a, b] = ring[i], [c, d] = ring[j]; if ((b > z) !== (d > z) && x < (c - a) * (z - b) / (d - b) + a) on = !on; } return on; };
const siteMoon = MOON_DIR.clone(); let offNow = null, blacked = null;
function setNight(shot) {
  const rings = shot.dark, lit = shot.lit || [], off = rings ? (x, z, signal) => rings.some(r => inside(r, x, z)) && (signal || !lit.some(l => Math.hypot(x - l.at[0], z - l.at[1]) < l.r)) : null;
  setParked(shot); offNow = off; cutPower(off); setFilmShare(shot.traffic ?? 1); uMuddy.value = shot.muddy ?? 0; uStill.value = shot.still ?? 0; uRough.value = shot.rough ?? 0; cityDark.v = shot.unlit ?? 0; cityDark.glow = shot.lamps?.glow ?? 1; uPale.value = shot.pale ?? 0; uDullLeaf.value = shot.dullLeaves ?? 0; uLampGlow.value = shot.lamps?.water ?? 0.3; uLampShine.value = shot.lamps?.shine ?? 16; lampWall.value = shot.lamps?.walls ?? 0.4; hideClosures(shot.barriers === false); showClosures(true); showPeople(shot.people !== false);
  (lampSpots() || []).forEach(([x, , z], k) => dimLamp(k, off?.(x, z) ? 0 : 1));   // (lampfail.js then puts out those the water has reached)
}
// `parked`: which of the parked cars stay, counted from the camera out (0 the nearest), the others within 200 m taken away. No photograph of the
// flooded centre shows a row of them. (updateVehicles hides a car marked as off the road.)
const away = new Set(); let stayed = [];
function setParked(shot) {
  for (const c of away) { c.parked = true; c.move = undefined; } away.clear(); stayed = [];
  if (!shot.parked || !shot.path) return;
  const [x, z] = shot.path[shot.path.length >> 1], near = vehicles().filter(c => c.parked).map(c => [Math.hypot(c.x0 - x, c.z0 - z), c]).filter(q => q[0] < 200).sort((a, b) => a[0] - b[0]);
  stayed = shot.parked.map(k => near[k]?.[1]).filter(Boolean);
  near.forEach(([d, c], k) => { if (k < 14) status.parked = (k ? status.parked : "") + ` ${k}: ${d.toFixed(0)} m at ${c.x0.toFixed(0)}, ${c.z0.toFixed(0)}, ${c.shape};`; if (!shot.parked.includes(k)) { c.parked = false; c.move = { off: true }; away.add(c); } });
}
// The moon over Brisbane at a moment (ms), to about half a degree: x east, y up, z south. Below the horizon it is kept level with it.
function moonAt(ms) {
  const r = Math.PI / 180, d = ms / 864e5 + 2440587.5 - 2451545, lat = -27.47 * r, s = Math.sin, c = Math.cos;
  const M = (134.963 + 13.064993 * d) * r, F = (93.272 + 13.22935 * d) * r, D = (297.85 + 12.190749 * d) * r, Ms = (357.529 + 0.98560028 * d) * r, e = 23.439 * r;
  const l = (218.316 + 13.176396 * d + 6.289 * s(M) + 1.274 * s(2 * D - M) + 0.658 * s(2 * D) + 0.214 * s(2 * M) - 0.186 * s(Ms)) * r, b = (5.128 * s(F) + 0.28 * s(M + F) + 0.277 * s(M - F)) * r;
  const ra = Math.atan2(s(l) * c(e) - Math.tan(b) * s(e), c(l)), dc = Math.asin(s(b) * c(e) + c(b) * s(e) * s(l)), H = ((18.697374558 + 24.06570982441908 * d) % 24 * 15 + 153.03) * r - ra;
  return [-s(H) * c(dc), Math.max(0.01, s(lat) * s(dc) + c(lat) * c(dc) * c(H)), -(s(dc) * c(lat) - c(dc) * s(lat) * c(H))];
}
const say = (state, more = {}) => { Object.assign(status, { state }, more); document.title = `Film ${NAME}: ${state}${status.frames ? ` ${status.frame}/${status.frames}` : ""}`; };

// ---------- the frame ----------
const W = () => FILM.width, H = () => FILM.height;
let out = null, ctx = null, font = "Inter, system-ui, sans-serif";
function sizeView() {
  const v = document.getElementById("view");
  Object.assign(v.style, { inset: "auto", left: "0px", top: "0px", width: `${W()}px`, height: `${H()}px` });
  setQuality("high");                                   // no stepping down to a lower level mid-film
  renderer.setPixelRatio(SS);
  out = new OffscreenCanvas(W(), H());
  ctx = out.getContext("2d", { alpha: false });
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  font = getComputedStyle(document.body).fontFamily || font;
}

// ---------- time ----------
// A moment in the flood: "peak", seconds into the recording, an ISO time in Brisbane ("2022-02-28T09:20"), or
// any of those followed by "+2h" / "-30m".
function timeOf(spec, r) {
  if (spec === undefined || spec === null) return null;
  if (typeof spec === "number") return spec;
  const m = /^(.*?)([+-]\d+(?:\.\d+)?)([hm])$/.exec(spec);
  const base = m ? m[1] : spec, off = m ? +m[2] * (m[3] === "h" ? 3600 : 60) : 0;
  const t = base === "peak" ? r.header.peak : base === "start" ? 0 : base === "end" ? r.duration : (Date.parse(`${base}:00Z`) - BNE - r.header.clock0) / 1000;
  return Math.max(0, Math.min(r.duration, t + off));
}
async function showTime(t) {
  if (Math.abs(t - sim.playTime) < 1e-4) return;
  await sim.seek(t);
}

// ---------- the camera ----------
// An orbit pose: { at: [x, z] world metres, dist, el and az in degrees (az from south toward east, as share
// links and camera/tour.js take it), fov }. Distances ease on a log scale, so a zoom feels even.
function poseNow() {
  const t = controls.target, v = camera.position.clone().sub(t), d = v.length();
  return { at: [t.x, t.z], y: t.y, dist: d, el: THREE.MathUtils.radToDeg(Math.asin(v.y / d)), az: THREE.MathUtils.radToDeg(Math.atan2(v.x, v.z)), fov: camera.fov };
}
function mixPose(a, b, k) {
  let daz = (b.az ?? a.az) - a.az;
  while (daz > 180) daz -= 360; while (daz < -180) daz += 360;
  const at = b.at ? [lerp(a.at[0], b.at[0], k), lerp(a.at[1], b.at[1], k)] : a.at;
  return { at, dist: Math.exp(lerp(Math.log(a.dist), Math.log(b.dist ?? a.dist), k)), el: lerp(a.el, b.el ?? a.el, k), az: a.az + daz * k, fov: lerp(a.fov ?? 35, b.fov ?? a.fov ?? 35, k), lift: lerp(a.lift ?? 0, b.lift ?? a.lift ?? 0, k) };
}
function placeOrbit(p) {
  const target = new THREE.Vector3(p.at[0], groundAt(p.at[0], p.at[1]) + (p.lift || 0), p.at[1]);
  const { pos } = orbitPose(target, p.az, p.el, p.dist);
  controls.target.copy(target);
  camera.position.copy(pos);
  camera.up.set(0, 1, 0);
  camera.lookAt(target);
  if (camera.fov !== p.fov) { camera.fov = p.fov; camera.updateProjectionMatrix(); }
}

// ---------- captions ----------
// The caption card (lower left) and the clock chip (top left), drawn over the frame in the site's own look:
// ink on the land colour, a magenta rule.
const INK = "#13242e", LAND = "rgba(251,251,242,0.93)", MAG = "#d6127e";
function rounded(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function wrap(text, maxW) {
  const words = text.split(" "), lines = []; let line = "";
  for (const w of words) { const t = line ? line + " " + w : w; if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t; }
  if (line) lines.push(line);
  return lines;
}
function caption(c, a) {
  if (!c || a <= 0) return;
  const [title, sub] = Array.isArray(c) ? c : [c, ""], s = W() / 1080, pad = 30 * s, maxW = W() - 2 * 54 * s - 2 * pad;
  ctx.save(); ctx.globalAlpha = a;
  ctx.font = `700 ${46 * s}px ${font}`; const tl = wrap(title, maxW);
  ctx.font = `400 ${32 * s}px ${font}`; const sl = sub ? wrap(sub, maxW) : [];
  const h = pad * 2 + tl.length * 56 * s + (sl.length ? 10 * s + sl.length * 42 * s : 0);
  const w = Math.min(W() - 108 * s, pad * 2 + Math.max(...[...tl.map(t => (ctx.font = `700 ${46 * s}px ${font}`, ctx.measureText(t).width)), ...sl.map(t => (ctx.font = `400 ${32 * s}px ${font}`, ctx.measureText(t).width))]) + 12 * s);
  const x = 54 * s, y = H() - 120 * s - h + (1 - a) * 18 * s;
  ctx.shadowColor = "rgba(0,0,0,0.25)"; ctx.shadowBlur = 24 * s; ctx.fillStyle = LAND; rounded(x, y, w, h, 14 * s); ctx.fill();
  ctx.shadowBlur = 0; ctx.fillStyle = MAG; ctx.fillRect(x, y + 16 * s, 6 * s, h - 32 * s);
  ctx.fillStyle = INK; ctx.textBaseline = "top";
  ctx.font = `700 ${46 * s}px ${font}`; tl.forEach((t, i) => ctx.fillText(t, x + pad + 6 * s, y + pad + i * 56 * s));
  ctx.font = `400 ${32 * s}px ${font}`; sl.forEach((t, i) => ctx.fillText(t, x + pad + 6 * s, y + pad + tl.length * 56 * s + 10 * s + i * 42 * s));
  ctx.restore();
}
// One small line in the corner for the whole of a film (films.js `label`): what it is, for whoever meets it without its post.
function label(text) {
  const s = H() / 1080;
  ctx.save(); ctx.font = `400 ${20 * s}px ${font}`; ctx.textBaseline = "alphabetic"; ctx.shadowColor = "rgba(0,0,0,0.6)"; ctx.shadowBlur = 6 * s;
  ctx.fillStyle = "rgba(255,255,255,0.72)"; ctx.fillText(text, 40 * s, H() - 36 * s); ctx.restore();
}
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function clockChip(a) {
  const r = sim.recording; if (!r || a <= 0) return;
  const d = new Date(r.header.clock0 + S.time * 1000 + BNE), hr = d.getUTCHours(), mi = d.getUTCMinutes();
  const time = `${(hr + 11) % 12 + 1}:${String(mi).padStart(2, "0")} ${hr < 12 ? "am" : "pm"}`;
  const line1 = `${time} · ${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  const line2 = `River ${S.stage.toFixed(2)} m at the City gauge`;
  const s = W() / 1080, pad = 20 * s;
  ctx.save(); ctx.globalAlpha = a;
  ctx.font = `700 ${30 * s}px ${font}`; const w1 = ctx.measureText(line1).width;
  ctx.font = `400 ${25 * s}px ${font}`; const w2 = ctx.measureText(line2).width;
  const w = Math.max(w1, w2) + pad * 2, h = pad * 2 + 36 * s + 30 * s, x = 54 * s, y = 54 * s;
  ctx.shadowColor = "rgba(0,0,0,0.2)"; ctx.shadowBlur = 18 * s; ctx.fillStyle = LAND; rounded(x, y, w, h, 12 * s); ctx.fill();
  ctx.shadowBlur = 0; ctx.fillStyle = INK; ctx.textBaseline = "top";
  ctx.font = `700 ${30 * s}px ${font}`; ctx.fillText(line1, x + pad, y + pad);
  ctx.font = `400 ${25 * s}px ${font}`; ctx.fillStyle = "#3d4f59"; ctx.fillText(line2, x + pad, y + pad + 38 * s);
  ctx.restore();
}
// A closing card over the dimmed frame.
function endCard(c, a) {
  if (!c || a <= 0) return;
  const s = W() / 1080;
  ctx.save(); ctx.globalAlpha = a * 0.45; ctx.fillStyle = INK; ctx.fillRect(0, 0, W(), H()); ctx.globalAlpha = a;
  const w = W() - 160 * s, lines = c.lines || [], h = 120 * s + 90 * s + lines.length * 52 * s, x = 80 * s, y = (H() - h) / 2;
  ctx.fillStyle = LAND; rounded(x, y, w, h, 18 * s); ctx.fill();
  ctx.fillStyle = MAG; ctx.fillRect(x + 60 * s, y + 60 * s, 90 * s, 8 * s);
  ctx.fillStyle = INK; ctx.textBaseline = "top";
  ctx.font = `800 ${76 * s}px ${font}`; ctx.fillText(c.title, x + 60 * s, y + 90 * s);
  ctx.font = `400 ${36 * s}px ${font}`; lines.forEach((t, i) => ctx.fillText(t, x + 60 * s, y + 200 * s + i * 52 * s));
  ctx.restore();
}

// ---------- recording ----------
let enc = null, mux = null, frameN = 0, encCfg = null, fresh = false, encQp = 0;
async function openVideo() {
  // FILM.qp (or &qp=): constant quality (a quantizer, 0–51) instead of a bit rate, so identical frames come out
  // identical wherever they fall (a loop's first and last frames), and a still hold costs next to nothing.
  const fps = FILM.fps, qp = +params.get("qp") || FILM.qp || 0;
  const base = { width: W(), height: H(), bitrate: FILM.bitrate || 10e6, framerate: fps, latencyMode: "quality", avc: { format: "avc" }, ...(qp ? { bitrateMode: "quantizer" } : {}) };
  let cfg = null;
  for (const codec of ["avc1.640028", "avc1.4d0028", "avc1.42e028"]) {
    const c = { ...base, codec };
    if ((await VideoEncoder.isConfigSupported(c)).supported) { cfg = c; break; }
  }
  if (!cfg && qp) throw new Error("This browser can't encode H.264 at a constant quantizer");
  encQp = qp;
  if (!cfg) throw new Error("This browser can't encode H.264 (WebCodecs)");
  mux = new Muxer({ target: new ArrayBufferTarget(), video: { codec: "avc", width: W(), height: H(), frameRate: fps }, fastStart: "in-memory" });
  encCfg = cfg;
  newEncoder();
  frameN = 0;
}
// A hidden page's idle encoder gets reclaimed by the browser (while a flood loads, say): start another, from a key frame.
function newEncoder() {
  enc = new VideoEncoder({ output: (chunk, meta) => mux.addVideoChunk(chunk, meta), error: e => { if (!/reclaimed/i.test(String(e))) { status.error = String(e); console.error(e); } } });
  enc.configure(encCfg);
  fresh = true;
}
// Frames are kept as high-quality JPEGs while the film renders and encoded in one burst at the end: in a hidden page
// the browser reclaims an encoder that sits idle (while a flood loads, say), losing what it held.
const kept = [];
async function addFrame() { kept.push(await out.convertToBlob({ type: "image/jpeg", quality: 0.96 })); }
async function encodeKept(keep = false) {
  const us = 1e6 / FILM.fps;
  for (let i = 0; i < kept.length; i++) {
    if (enc.state === "closed") newEncoder();
    const bmp = await createImageBitmap(kept[i]);
    const vf = new VideoFrame(bmp, { timestamp: Math.round(frameN * us), duration: Math.round(us) });
    enc.encode(vf, { keyFrame: fresh || frameN % Math.round(FILM.fps * (FILM.gop || 2)) === 0 || (FILM.keys || []).some(t => Math.round(t * FILM.fps) === frameN), ...(encQp ? { avc: { quantizer: encQp } } : {}) });
    fresh = false;
    vf.close(); bmp.close();
    frameN++;
    while (enc.encodeQueueSize > 6) await wait(2);
    if (i % 30 === 0) say(`encoding ${Math.round(100 * i / kept.length)}%`);
  }
  if (!keep) kept.length = 0;
}
async function save(file, blob) {
  const r = await fetch(`/__film/save?file=${encodeURIComponent(file)}`, { method: "POST", body: blob });
  if (!r.ok) throw new Error(`Saving ${file} failed: ${r.status} ${await r.text()}`);
  return (await r.json()).path;
}

// ---------- driving the page ----------
// While a film runs its clock is the page's only clock. The ripples, leaves and everything else three moves by `time`, and whatever asks
// performance.now(), otherwise went by the machine's: sixty moments of one frame, taken over three seconds, smeared the water.
let tickFn = null, clock = 0;
const realNow = performance.now.bind(performance);
function takeClock() { clock = Math.max(clock, realNow()); performance.now = () => clock; }
function giveClock() { delete performance.now; }
const yieldCh = new MessageChannel(), yielders = [];
yieldCh.port1.onmessage = () => yielders.shift()?.();
const yieldNow = () => new Promise(r => { yielders.push(r); yieldCh.port2.postMessage(0); });
// One tick of the page, dtMs of film time on.
function render(dtMs) {
  clock += dtMs;
  newFrame();
  tickFn(clock);
}
// One frame of the page at the film's frame rate, then the 3D view and the overlays into the output canvas.
function step(overlay) {
  render(1000 / FILM.fps);
  ctx.drawImage(renderer.domElement, 0, 0, W(), H());
  overlay?.();
}

// ---------- motion blur and grade ----------
// Each moment is read back and added up in linear light, then averaged, with a vignette and a little grain (which
// also breaks up banding in the sky), back into the output canvas. sRGB averaging would darken the streaks.
let finish = null, own = null;                       // FILM.finish: finish.js's look, and the shot's own changes to it
let grab = null, gctx = null, acc = null, LIN = null, SRGB = null, VIG = null, img = null, accN = 0, seed = 1;
function initAcc() {
  const w = W(), h = H();
  grab = new OffscreenCanvas(w, h); gctx = grab.getContext("2d", { willReadFrequently: true, alpha: false });
  gctx.imageSmoothingEnabled = true; gctx.imageSmoothingQuality = "high";
  acc = new Float32Array(w * h * 3); img = new ImageData(w, h);
  if (FILM.finish) finish = makeFinish(w, h);
  LIN = new Float32Array(256).map((_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  SRGB = new Float32Array(4096).map((_, i) => { const l = i / 4095; return 255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055); });
  const v = FILM.vignette ?? 0;
  VIG = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (x - w / 2) / (w / 2), dy = (y - h / 2) / (h / 2), r = Math.min(1, Math.hypot(dx * 0.85, dy) / 1.25);
    VIG[y * w + x] = 1 - v * r * r * (3 - 2 * r);
  }
}
function accumulate() {
  gctx.drawImage(renderer.domElement, 0, 0, W(), H());
  const d = gctx.getImageData(0, 0, W(), H()).data;
  if (accN === 0) acc.fill(0);
  for (let i = 0, j = 0; i < d.length; i += 4, j += 3) { acc[j] += LIN[d[i]]; acc[j + 1] += LIN[d[i + 1]]; acc[j + 2] += LIN[d[i + 2]]; }
  accN++;
}
function resolve() {
  if (finish) { finish(acc, accN, img, { ...(FILM.finish === true ? null : FILM.finish), ...own }); ctx.putImageData(img, 0, 0); accN = 0; return; }
  const o = img.data, inv = 1 / accN, g = FILM.grain ?? 0;
  for (let p = 0, i = 0, j = 0; p < VIG.length; p++, i += 4, j += 3) {
    const k = inv * VIG[p] * 4095;
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    const n = g * ((seed >>> 0) / 4294967296 - 0.5);
    o[i] = SRGB[Math.min(4095, acc[j] * k | 0)] + n;
    o[i + 1] = SRGB[Math.min(4095, acc[j + 1] * k | 0)] + n;
    o[i + 2] = SRGB[Math.min(4095, acc[j + 2] * k | 0)] + n;
    o[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  accN = 0;
}

// ---------- the lens ----------
// Each moment is seen from its own point on a lens `size` m across, the picture shifted so that what is `focus` m away stays put:
// averaged, everything nearer and farther goes soft, as through a real lens. A shift within the pixel smooths the edges.
let lens = null, held = null;
const spread = (k, b) => { let f = 1, r = 0; while (k) { f /= b; r += f * (k % b); k = Math.floor(k / b); } return r; };   // evenly scattered, in no order
beforeRender.push(() => {
  if (!lens) return;
  camera.updateMatrixWorld(true);
  const e = camera.matrixWorld.elements, P = camera.projectionMatrix.elements, r = Math.sqrt(spread(lens.s + 1, 2)) * lens.size / 2, a = lens.s * 2.399963, dx = r * Math.cos(a), dy = r * Math.sin(a);
  held = { p: camera.position.clone(), m: camera.projectionMatrix.clone(), i: camera.projectionMatrixInverse.clone() };
  camera.position.x += e[0] * dx + e[4] * dy; camera.position.y += e[1] * dx + e[5] * dy; camera.position.z += e[2] * dx + e[6] * dy;
  camera.updateMatrixWorld(true);
  P[8] -= P[0] * dx / lens.focus + (spread(lens.s + 1, 3) - 0.5) * 2 / W(); P[9] -= P[5] * dy / lens.focus + (spread(lens.s + 1, 5) - 0.5) * 2 / H();
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
});
afterRender.push(() => {
  if (!held) return;
  camera.position.copy(held.p); camera.projectionMatrix.copy(held.m); camera.projectionMatrixInverse.copy(held.i); camera.updateMatrixWorld(true); held = null;
});

// ---------- titles ----------
// Short-form titles: big, centred in the upper part of the frame (clear of the platform's own buttons at the
// bottom), popping in and out. t is a line or [big line, small line].
function title(t, a, pop) {
  if (!t || a <= 0) return;
  const [big, small] = Array.isArray(t) ? t : [t], w = W(), u = w / 1080;
  ctx.save();
  ctx.globalAlpha = a;
  ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
  const y = H() * 0.2 + (1 - pop) * 18 * u, s = 1 + (1 - pop) * 0.06;
  ctx.translate(w / 2, y); ctx.scale(s, s);
  ctx.shadowColor = "rgba(5,12,18,0.6)"; ctx.shadowBlur = 28 * u; ctx.shadowOffsetY = 3 * u;
  ctx.fillStyle = "#fff";
  ctx.font = `800 ${Math.round(84 * u)}px ${font}`;
  const lines = wrap(big, w * 0.86);
  lines.forEach((l, i) => ctx.fillText(l, 0, i * 92 * u));
  let yy = (lines.length - 1) * 92 * u;
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.fillStyle = MAG; ctx.fillRect(-36 * u, yy + 26 * u, 72 * u, 7 * u);
  if (small) {
    ctx.shadowColor = "rgba(5,12,18,0.6)"; ctx.shadowBlur = 18 * u;
    ctx.fillStyle = "rgba(255,255,255,0.94)";
    ctx.font = `600 ${Math.round(40 * u)}px ${font}`;
    wrap(small, w * 0.82).forEach((l, i) => ctx.fillText(l, 0, yy + 92 * u + i * 50 * u));
  }
  ctx.restore();
}

// ---------- the drone ----------
// A flight along a smooth path through points [x, z, h]: world metres, h above the ground or the water (whichever is
// higher). The camera is the walker's, flying, so the water has its street mirror and night reflections; with
// shot.map the map view's look instead (pink roofs).
// Smoothness: the path is a centripetal Catmull-Rom curve (no overshoot or loops), sampled densely so the camera moves
// at an even pace along its true length (the curve's own arc-length table is coarse and its speed stepped). Where it
// looks and how it banks are worked out for the whole shot first and smoothed over time: it looks `ahead` m along the
// path (so it looks into a turn before it makes it) or at shot.look, and banks as a drone does in a coordinated turn,
// roll = atan(v² κ / g) for its speed v and the path's curvature κ (times shot.bank, default 1), smoothed over
// 0.3 s, so the roll is steady instead of twitching with every bend in the curve.
const easeOf = { linear: u => u, in: u => u * u, out: u => 1 - (1 - u) ** 2, ramp: u => 1 - (1 - u) ** 3, inout: u => smoother(u) };
function base(x, z) { return Math.max(groundAt(x, z), S.stage || 0); }
const TABLE = 720;
function gauss(a, sigma) {                           // smooth an array in place (clamped at its ends)
  if (sigma < 0.5) return a;
  const r = Math.ceil(sigma * 3), w = [];
  for (let k = -r; k <= r; k++) w.push(Math.exp(-k * k / (2 * sigma * sigma)));
  const out = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) {
    let s = 0, ws = 0;
    for (let k = -r; k <= r; k++) { const j = Math.min(a.length - 1, Math.max(0, i + k)); s += a[j] * w[k + r]; ws += w[k + r]; }
    out[i] = s / ws;
  }
  a.set(out); return a;
}
function flightOf(shot) {
  const pts = shot.path.map(([x, z, h]) => new THREE.Vector3(x, base(x, z) + h, z));
  const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal");
  // Dense samples and their running length: a point at any distance along the path.
  const M = Math.max(600, Math.ceil(curve.getLength() / 0.2)), P = [], L = new Float64Array(M + 1);
  for (let i = 0; i <= M; i++) { P.push(curve.getPoint(i / M)); if (i) L[i] = L[i - 1] + P[i].distanceTo(P[i - 1]); }
  const len = L[M];
  const at = (s, v = new THREE.Vector3()) => {
    if (s <= 0) { const d = P[1].clone().sub(P[0]).normalize(); return v.copy(P[0]).addScaledVector(d, s); }
    if (s >= len) { const d = P[M].clone().sub(P[M - 1]).normalize(); return v.copy(P[M]).addScaledVector(d, s - len); }
    let lo = 0, hi = M;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L[m] <= s) lo = m; else hi = m; }
    return v.copy(P[lo]).lerp(P[hi], (s - L[lo]) / (L[hi] - L[lo] || 1));
  };
  const dur = Math.max(0.1, shot.dur || 1), ease = easeOf[shot.ease] || easeOf.linear, K = TABLE;
  const px = new Float64Array(K + 1), py = new Float64Array(K + 1), pz = new Float64Array(K + 1);
  const dx = new Float64Array(K + 1), dy = new Float64Array(K + 1), dz = new Float64Array(K + 1), roll = new Float64Array(K + 1);
  const p = new THREE.Vector3(), q = new THREE.Vector3(), a0 = new THREE.Vector3(), a1 = new THREE.Vector3(), b0 = new THREE.Vector3(), b1 = new THREE.Vector3();
  // Heading over a stretch, and how far it moves across the ground (a near-vertical climb or drop has no heading
  // to speak of, and its curvature would be noise).
  let flat = 0;
  const heading = (s0, s1) => { at(s0, a0); at(s1, a1); flat = Math.hypot(a1.x - a0.x, a1.z - a0.z) / Math.max(1e-6, s1 - s0); return Math.atan2(a1.x - a0.x, a1.z - a0.z); };
  for (let i = 0; i <= K; i++) {
    const u = i / K, s = ease(u) * len;
    at(s, p); px[i] = p.x; py[i] = p.y; pz[i] = p.z;
    const du = 1 / K, v = Math.abs(ease(Math.min(1, u + du)) - ease(Math.max(0, u - du))) / (Math.min(1, u + du) - Math.max(0, u - du)) * len / dur;
    // Where it looks.
    if (shot.look) { const [x, z, h] = shot.look; q.set(x, base(x, z) + h, z); }
    else at(s + Math.max(shot.ahead ?? 30, v * 0.5), q);
    q.y -= Math.tan(THREE.MathUtils.degToRad(shot.tilt ?? 8)) * p.distanceTo(q);
    q.sub(p).normalize(); dx[i] = q.x; dy[i] = q.y; dz[i] = q.z;
    // Curvature over ±8 m (turning left positive), and the roll of a coordinated turn at this speed.
    const span = Math.min(8, len / 4);
    const h1 = heading(s, s + span), f1 = flat, h0 = heading(s - span, s), f0 = flat;
    let dh = h1 - h0;
    while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
    const kappa = dh / Math.max(1, span * 2) * Math.min(1, Math.max(0, (Math.min(f0, f1) - 0.3) / 0.4));
    roll[i] = Math.max(-0.6, Math.min(0.6, Math.atan(v * v * kappa / 9.8) * (shot.bank ?? 1)));
  }
  const perSec = K / dur;
  gauss(roll, 0.3 * perSec);
  if (!shot.look) { gauss(dx, 0.12 * perSec); gauss(dy, 0.12 * perSec); gauss(dz, 0.12 * perSec); }
  return { curve, len, px, py, pz, dx, dy, dz, roll };
}
const fv = new THREE.Vector3(), fa = new THREE.Vector3(), fl = new THREE.Vector3();
function flyPose(fl0, u) {
  const K = TABLE, f = Math.min(K, Math.max(0, u * K)), i = Math.min(K - 1, Math.floor(f)), k = f - i;
  const m = (a) => a[i] + (a[i + 1] - a[i]) * k;
  return { x: m(fl0.px), y: m(fl0.py), z: m(fl0.pz), dx: m(fl0.dx), dy: m(fl0.dy), dz: m(fl0.dz), roll: m(fl0.roll) };
}
function placeFly(shot, fl0, u) {
  const c = flyPose(fl0, u);
  fv.set(c.x, c.y, c.z); fa.set(c.dx, c.dy, c.dz).normalize().multiplyScalar(100).add(fv);
  // Heading counts from south toward east, so a rising heading is a left turn; rotateZ by a positive roll tips the
  // camera's up to its left, banking into it.
  camera.position.copy(fv); camera.up.set(0, 1, 0); camera.lookAt(fa); camera.rotateZ(c.roll);
  const fov = shot.fov ?? 70;
  if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
  // What the near detail and shadows follow: where the view meets the ground, else a point ahead.
  fl.subVectors(fa, fv).normalize();
  const gy = base(fv.x, fv.z), dist = fl.y < -0.02 ? Math.min(400, (fv.y - gy) / -fl.y) : 60;
  controls.target.set(fv.x + fl.x * dist, gy, fv.z + fl.z * dist);
  if (walker.active) { walker.x = fv.x; walker.z = fv.z; walker.yaw = Math.atan2(-fl.x, -fl.z); }
}

// How close a shot's camera comes to the city (clearance.js): the least clearance over the shot and where.
function checkShot(shot, fly, from, to) {
  let min = Infinity, where = null, badFrom = -1, bad = [];
  const n = 240;
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    let p;
    if (fly) { const c = flyPose(fly, u); p = { x: c.x, y: c.y, z: c.z }; }
    else if (from) {
      const k = shot.ease === "linear" ? u : smoother(u), pose = mixPose(from, to, k);
      const target = new THREE.Vector3(pose.at[0], groundAt(pose.at[0], pose.at[1]) + (pose.lift || 0), pose.at[1]);
      p = orbitPose(target, pose.az, pose.el, pose.dist).pos;
    } else return null;
    const c = clearance(p, shot.side, shot.up);
    if (c < min) { min = c; where = [Math.round(p.x), Math.round(p.z), Math.round(p.y)]; }
    if (c < 0 && badFrom < 0) badFrom = u;
    if ((c >= 0 || i === n) && badFrom >= 0) { bad.push([+badFrom.toFixed(2), +u.toFixed(2)]); badFrom = -1; }
  }
  return { min: +min.toFixed(1), where, bad };
}

// The shots, each { kind, dur, ... } (films.js says what each takes). Fills in the derived timing.
async function setYear(year) {
  if (app.replayYear === year && sim.recording) return;
  say(`loading ${year}`);
  await playEvent(year);
  for (let i = 0; i < 600 && !(sim.recording && app.replayYear === year && app.replay); i++) await wait(50);
  await wait(1500);                                 // the page starts the new recording at its own opening moment
  setPlaying(false);
}

async function runShot(shot, n, record, file = `${NAME}/shot-${String(n).padStart(2, "0")}.png`) {
  const r = () => sim.recording;
  if (shot.year) await setYear(shot.year);
  setPlaying(false);
  if (shot.council !== undefined) compareWith(shot.council);
  const fps = FILM.fps;
  const t0 = timeOf(Array.isArray(shot.t) ? shot.t[0] : shot.t, r()), t1 = timeOf(Array.isArray(shot.t) ? shot.t[1] : shot.t, r());
  const startT = t0 ?? sim.playTime, rate = shot.rate || 0;     // rate: flood seconds per film second, when t isn't given
  let frames = Math.max(1, Math.round((shot.dur || 0) * fps));
  const timeAt = u => t0 !== null ? (t1 !== null ? lerp(t0, t1, u) : t0) : startT + rate * u * (shot.dur || 0);

  setNight(shot);
  const moonlit = t => { if (shot.moon) { const [x, y, z] = moonAt(r().header.clock0 + t * 1000); MOON_DIR.set(x, y, z).normalize(); moonShare.v = y > 0.012 ? 1 : 0; } else { MOON_DIR.copy(siteMoon); moonShare.v = 1; } };
  moonlit(timeAt(0));

  // Into position.
  const cut = shot.cut ?? n === 1;
  if (shot.kind === "orbit" || shot.kind === "card" || (shot.kind === "fly" && shot.map)) {
    if (walker.active) { walker.flying = false; leaveWalk(false); }
    view.orbit = shot.kind !== "fly"; view.tilt = true;
  }
  const fly = shot.kind === "fly" ? flightOf(shot) : null;
  world.showStand(null);                            // walking in shows where you'd stand; a film never does
  if (fly && !shot.map) {
    const p = fly.curve.getPointAt(0);
    if (!walker.active) walkAt(p.x, p.z, 0, false);
    walker.flying = true; view.orbit = false;
  }
  if (shot.kind === "walk" && walker.active) walker.flying = false;
  const from = shot.kind === "orbit" || shot.kind === "card" ? (shot.from ? { ...shot.from } : poseNow()) : null;
  if (from && !from.at) Object.assign(from, { at: poseNow().at });
  const to = shot.to ? shot.to : from;
  if (shot.kind === "walk") {
    const [x, z] = shot.at;
    if (!walker.active) walkAt(x, z, shot.yaw ?? 0, false);
    walker.yaw = shot.yaw ?? walker.yaw; walker.pitch = shot.pitch ?? -0.05;
  }
  await showTime(timeAt(0)); sendLamps(1e9); if (offNow && offNow !== blacked) { updatePower(); blackOut(blacked = offNow, powerOffAt); }
  setLive(shot, stayed); setCast(shot.cast || null);
  if (shot.kind === "fly" || shot.kind === "orbit") {
    const rep = checkShot(shot, fly, from, to);
    if (rep) { status.checks.push({ shot: n, ...rep }); if (rep.bad.length) console.warn(`Film ${NAME} shot ${n}: within the clearance at u ${JSON.stringify(rep.bad)}, worst ${rep.min} m at ${rep.where}`); }
  }
  if (CHECK) return;
  // After a cut, run the scene a while unrecorded so what eases in (the kerb, close trees, people, the water's
  // colour, the walker's eye height, weather) has settled.
  if (cut || shot.pre) {
    const pre = Math.round((shot.pre ?? 2) * fps);
    for (let i = 0; i < pre; i++) {
      if (from) placeOrbit(from);
      if (fly) placeFly(shot, fly, 0);
      step(); if (i % 4 === 3) await yieldNow();
    }
  }
  if (shot.kind === "swoopIn") { const [x, z] = shot.at; walkAt(x, z, shot.yaw ?? 0, true); frames = 0; }
  if (shot.kind === "swoopOut") { leaveWalk(true); frames = 0; }

  const capA = f => { const t = f / fps, d = frames / fps; return d < 1 ? 1 : Math.min(1, t / 0.4, (d - t) / 0.4); };
  const swoop = shot.kind === "swoopIn" || shot.kind === "swoopOut";
  // Where everything stands at u (0–1 through the shot; past 1 only inside the last frame's shutter).
  const place = async uf => {
    const u = Math.min(1, uf), k = shot.ease === "linear" ? u : smoother(u);
    world.showStand(null); world.showPin(false);
    if (shot.moon) moonlit(timeAt(u));
    runLive(uf * (frames - 1) / fps);
    await showTime(swoop ? sim.playTime : timeAt(u));
    if (from) placeOrbit(mixPose(from, to, k));
    if (fly) { if (!shot.map) { walker.flying = true; view.orbit = false; setPipesShown(false); } placeFly(shot, fly, u); }   // nothing in the page may land the drone mid-shot
    if (shot.kind === "walk") {
      const [x0, z0] = shot.at, [x1, z1] = shot.to || shot.at;
      walker.x = lerp(x0, x1, k); walker.z = lerp(z0, z1, k);
      walker.yaw = lerp(shot.yaw ?? walker.yaw, shot.yawTo ?? shot.yaw ?? walker.yaw, k);
      walker.pitch = lerp(shot.pitch ?? -0.05, shot.pitchTo ?? shot.pitch ?? -0.05, k);
    }
  };
  // Which frames are kept as stills, and what each adds to the name.
  const wanted = !STILLS || !record ? {} : EACH > 1 && frames >= EACH ? Object.fromEntries(Array.from({ length: EACH }, (_, k) => [Math.round(k * (frames - 1) / (EACH - 1)), String.fromCharCode(97 + k)])) : { [Math.floor(frames / 2)]: "" };
  own = shot.finish; const F = shot.lens?.focus, focusAt = u => Array.isArray(F) ? F[0] * (F[1] / F[0]) ** smoother(Math.max(0, Math.min(1, (u - (shot.lens.from ?? 0)) / ((shot.lens.to ?? 1) - (shot.lens.from ?? 0))))) : F;
  for (let f = 0; ; f++) {
    if (swoop ? !swooping() && f > 1 : f >= frames) break;
    const frameMs = 1000 / fps, keep = STILLS ? f in wanted : record;
    const subs = keep ? BLUR : 1, shutter = FILM.shutter ?? 0.5, subMs = frameMs * shutter / subs;
    if (swoop) await showTime(sim.playTime + rate / fps);
    for (let s = 0; s < subs; s++) {
      await place(frames > 1 ? (f + (subs > 1 ? s / subs * shutter : 0)) / (frames - 1) : 0);
      if (shot.lens && subs > 1) lens = { s, size: shot.lens.size, focus: focusAt(frames > 1 ? f / (frames - 1) : 0) };
      render(s === 0 ? frameMs - (subs - 1) * subMs : subMs); lens = null;
      if (keep && (subs > 1 || finish || FILM.grain || FILM.vignette)) accumulate();
    }
    if (accN) resolve(); else ctx.drawImage(renderer.domElement, 0, 0, W(), H());
    if (CAPTIONS) {
      if (shot.clock !== false && FILM.clock !== false) clockChip(shot.kind === "card" ? 0 : 1);
      if (FILM.label) label(FILM.label);
      if (!swoop) caption(shot.caption, capA(f));
      for (const [t, a, b] of shot.titles || (shot.title ? [[shot.title, ...(shot.titleAt || [0, frames / fps])]] : [])) {
        const ts = f / fps, x = Math.min((ts - a) / 0.18, (b - ts) / 0.18);
        title(t, Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, (ts - a) / 0.22)));
      }
      if (shot.card) endCard(shot.card, Math.min(1, (f / fps) / 0.6));
    }
    status.frame++;
    if (f in wanted) {
      const blob = await out.convertToBlob({ type: "image/png" });
      status.file = await save(file.replace(".png", wanted[f] + ".png"), blob);
    }
    if (record && !STILLS) await addFrame(); else if (f % 4 === 3) await yieldNow();
    if (f % 15 === 0) say(STILLS ? "stills" : record ? "recording" : "running", { shot: n });
  }
}

export async function startFilm(tick) {
  if (!FILM) { console.error(`No film "${NAME}" (films.js has ${Object.keys(FILMS).join(", ")})`); return; }
  tickFn = tick;
  FILM.fps = +params.get("fps") || FILM.fps || 30;
  say("loading the site");
  while (loading() || !sim.recording || !app.replay) await wait(100);
  await wait(300);
  film.driving = true;                               // main.js's own frame loop stops ticking
  stopFlights();
  if (soundOn()) toggleSound(); else { toggleSound(); toggleSound(); }   // off, and walking won't turn it on
  settings.tilt = false;
  if (FILM.weather === false) settings.weather = false;   // clear skies (not saved: the page's own setting stays)
  controls.enabled = false; controls.enableDamping = false;
  controls.minDistance = 1; controls.maxPolarAngle = Math.PI / 2 - 0.01; controls.maxDistance = 1e5;
  world.showPin(false);
  world.setFilmSync(true);                           // near things built at once, at the film's own clock
  if (FILM.detail !== false) { setCloseTrees(FILM.trees ?? 160); setFinePeople(FILM.people ?? 45); }
  sizeView();
  initAcc();
  clock = performance.now();
  for (let i = 0; i < 3; i++) step();               // the new size reaches the renderer
  status.frames = Math.round(FILM.shots.reduce((s, x) => s + (x.dur || 3), 0) * FILM.fps);
  // Street level is made in spare frames after the map opens (world/prepare.js); until it is all in, water draws like sand with no
  // reflections. So a film with shots down there stands in its first one until everything is.
  const down = FILM.shots.find(x => (x.kind === "fly" && !x.map) || x.kind === "walk");
  if (down && !CHECK) for (let i = 0; i < 60; i++) {
    say("waiting for the street"); wantStreet();
    await runShot({ ...down, dur: 0.1, pre: 1, cut: true }, 1, false);
    const st = prepState(); if (streetReady() && st.near && st.phase !== "street") break;
    await wait(500);
  }
  const t0 = realNow();
  takeClock();
  try {
    for (let i = 0; i < FILM.shots.length; i++) {
      const n = i + 1, shot = FILM.shots[i];
      if (ONLY && n > ONLY) break;
      // With &shot=N, shots before it that lead into it run unrecorded; a cut before N skips them.
      if (ONLY && n < ONLY) { const cutAfter = FILM.shots.slice(i + 1, ONLY).some(s => s.cut || s.year); if (cutAfter) continue; }
      say(`shot ${n}`, { shot: n });
      await runShot(shot, n, !ONLY || n === ONLY);
    }
    if (!STILLS && !CHECK) {
      say("encoding");
      await openVideo();
      await encodeKept(true);                         // kept for __film.encode
      await enc.flush(); mux.finalize();
      const file = `${NAME}${ONLY ? `-shot${ONLY}` : ""}.mp4`;
      status.file = await save(file, new Blob([mux.target.buffer], { type: "video/mp4" }));
    }
    say("done", { seconds: Math.round((realNow() - t0) / 1000) });
    console.log(`Film ${NAME}: done in ${status.seconds} s → ${status.file}`);
  } catch (e) {
    say("failed", { error: String(e?.stack || e) });
    console.error(e);
  }
  giveClock();
  readouts();
  // Scouting from the console once the film is done: __film.scout(shot, "name") renders that shot (a films.js
  // shot object; keep dur short) and saves its middle frame to film/scout/name.png.
  // __film.check(shot): how close a films.js fly or orbit shot comes to the city, without rendering it.
  // __film.encode({ qp, bitrate, gop, file }): encode the frames just rendered again with other settings (to tune a size).
  status.encode = async ({ qp = 0, bitrate = FILM.bitrate, gop = FILM.gop, file } = {}) => {
    FILM.qp = qp; FILM.bitrate = bitrate; FILM.gop = gop;
    await openVideo(); await encodeKept(true); await enc.flush(); mux.finalize();
    return save(file || `${NAME}-q${qp || bitrate}.mp4`, new Blob([mux.target.buffer], { type: "video/mp4" }));
  };
  status.check = shot => checkShot(shot, shot.kind === "fly" ? flightOf(shot) : null, shot.from, shot.to ?? shot.from);
  // __film.map(x, z, h, R, step): a plan of the clearance round (x, z) at h m over the ground or water, rows north to
  // south, columns west to east: "." clear by a metre, ":" clear, "#" too close; "@" the middle.
  status.map = (cx, cz, h, R = 30, step = 2) => {
    const rows = [];
    for (let z = cz - R; z <= cz + R; z += step) {
      let r = "";
      for (let x = cx - R; x <= cx + R; x += step) {
        const c = clearance({ x, y: base(x, z) + h, z });
        r += Math.abs(x - cx) < step / 2 && Math.abs(z - cz) < step / 2 ? "@" : c >= 1 ? "." : c >= 0 ? ":" : "#";
      }
      rows.push(r);
    }
    return rows.join("\n");
  };
  status.scout = async (shot, name) => { STILLS = true; takeClock(); try { await runShot({ cut: true, ...shot }, 1, true, `scout/${name}.png`); } finally { giveClock(); } return status.file; };
}
