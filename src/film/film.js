// Film mode (dev server only): ?film=<name> renders one of the films in films.js frame by frame at exact time
// steps, whatever the machine's speed, and saves it as an MP4 (H.264, WebCodecs + mp4-muxer) to film/ in the
// project through the dev server (vite.config.js, film-save). Nothing shows but the 3D view and the film's own
// captions. The page's frame loop stands still while a film runs; film mode calls main.js's tick() itself with
// a made-up clock, so the swoops, easing, traffic and people move exactly as they would at the film's frame rate.
//
//   ?film=showcase              the whole film, as an MP4
//   &shot=4                     that shot only (from 1; with the shots before it run fast, unrecorded, if they
//                               lead into it without a cut)
//   &stills                     a PNG of each shot's middle frame instead of a video (film/<name>/shot-NN.png)
//   &ss=2                       render at twice the size and scale down (sharper edges; slower)
//   &nocaptions                 no captions or clock (to caption it in an editor)
//   &fps=60                     frames a second (default the film's, usually 30)
//
// window.__film reports progress ({ state, shot, frame, frames, file }); the page title shows it too.
import * as THREE from "three/webgpu";
import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import { camera, controls, view, renderer, params, setQuality, settings } from "../render/engine.js";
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

const NAME = params.get("film") || "showcase";
const FILM = FILMS[NAME];
const SS = Math.max(1, Math.min(3, +params.get("ss") || 1));
let STILLS = params.has("stills");
const CAPTIONS = !params.has("nocaptions");
const ONLY = params.has("shot") ? +params.get("shot") : 0;
const BNE = 10 * 3600e3;
const status = window.__film = { state: "waiting", shot: 0, frame: 0, frames: 0, file: "" };

// Before the page reads its link (main.js): a film opens like a shared link, so a first visit skips the welcome
// card and the first flood loads paused.
export function prepare() {
  document.body.classList.add("film");
  if (!location.hash) history.replaceState(null, "", location.pathname + location.search + `#flood=${FILM?.year || 2022}&council=0`);
}
export const film = { driving: false };

const wait = ms => new Promise(r => setTimeout(r, ms));
const smoother = u => u * u * u * (u * (u * 6 - 15) + 10);
const lerp = (a, b, f) => a + (b - a) * f;
const say = (state, more = {}) => { Object.assign(status, { state }, more); document.title = `Film ${NAME}: ${state}${status.frames ? ` ${status.frame}/${status.frames}` : ""}`; };

// ---------- the frame ----------
const W = () => FILM.width, H = () => FILM.height;
let out = null, ctx = null, font = "Overpass, system-ui, sans-serif";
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
let enc = null, mux = null, frameN = 0;
async function openVideo() {
  const fps = FILM.fps, base = { width: W(), height: H(), bitrate: FILM.bitrate || 10e6, framerate: fps, latencyMode: "quality", avc: { format: "avc" } };
  let cfg = null;
  for (const codec of ["avc1.640028", "avc1.4d0028", "avc1.42e028"]) {
    const c = { ...base, codec };
    if ((await VideoEncoder.isConfigSupported(c)).supported) { cfg = c; break; }
  }
  if (!cfg) throw new Error("This browser can't encode H.264 (WebCodecs)");
  mux = new Muxer({ target: new ArrayBufferTarget(), video: { codec: "avc", width: W(), height: H(), frameRate: fps }, fastStart: "in-memory" });
  enc = new VideoEncoder({ output: (chunk, meta) => mux.addVideoChunk(chunk, meta), error: e => { status.error = String(e); console.error(e); } });
  enc.configure(cfg);
  frameN = 0;
}
async function addFrame() {
  const us = 1e6 / FILM.fps;
  const vf = new VideoFrame(out, { timestamp: Math.round(frameN * us), duration: Math.round(us) });
  enc.encode(vf, { keyFrame: frameN % (FILM.fps * 2) === 0 });
  vf.close();
  frameN++;
  while (enc.encodeQueueSize > 6) await wait(2);
}
async function save(file, blob) {
  const r = await fetch(`/__film/save?file=${encodeURIComponent(file)}`, { method: "POST", body: blob });
  if (!r.ok) throw new Error(`Saving ${file} failed: ${r.status} ${await r.text()}`);
  return (await r.json()).path;
}

// ---------- driving the page ----------
let tickFn = null, clock = 0;
const yieldCh = new MessageChannel(), yielders = [];
yieldCh.port1.onmessage = () => yielders.shift()?.();
const yieldNow = () => new Promise(r => { yielders.push(r); yieldCh.port2.postMessage(0); });
// One frame of the page at the film's frame rate, then the 3D view and the overlays into the output canvas.
function step(overlay) {
  clock += 1000 / FILM.fps;
  newFrame();
  tickFn(clock);
  ctx.drawImage(renderer.domElement, 0, 0, W(), H());
  overlay?.();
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

  // Into position.
  const cut = shot.cut ?? n === 1;
  if (shot.kind === "orbit" || shot.kind === "card") {
    if (walker.active) leaveWalk(false);
    view.orbit = true; view.tilt = true;
  }
  const from = shot.kind === "orbit" || shot.kind === "card" ? (shot.from ? { ...shot.from } : poseNow()) : null;
  if (from && !from.at) Object.assign(from, { at: poseNow().at });
  const to = shot.to ? shot.to : from;
  if (shot.kind === "walk") {
    const [x, z] = shot.at;
    if (!walker.active) walkAt(x, z, shot.yaw ?? 0, false);
    walker.yaw = shot.yaw ?? walker.yaw; walker.pitch = shot.pitch ?? -0.05;
  }
  await showTime(timeAt(0));
  // After a cut, run the scene a while unrecorded so what eases in (the kerb, close trees, people, the water's
  // colour, the walker's eye height, weather) has settled.
  if (cut || shot.pre) {
    const pre = Math.round((shot.pre ?? 2) * fps);
    for (let i = 0; i < pre; i++) {
      if (from) placeOrbit(from);
      step(); if (i % 4 === 3) await yieldNow();
    }
  }
  if (shot.kind === "swoopIn") { const [x, z] = shot.at; walkAt(x, z, shot.yaw ?? 0, true); frames = 0; }
  if (shot.kind === "swoopOut") { leaveWalk(true); frames = 0; }

  const capA = f => { const t = f / fps, d = frames / fps; return d < 1 ? 1 : Math.min(1, t / 0.4, (d - t) / 0.4); };
  for (let f = 0; ; f++) {
    const swoop = shot.kind === "swoopIn" || shot.kind === "swoopOut";
    if (swoop ? !swooping() && f > 1 : f >= frames) break;
    const u = frames > 1 ? f / (frames - 1) : 0, k = shot.ease === "linear" ? u : smoother(u);
    await showTime(swoop ? sim.playTime + rate / fps : timeAt(u));
    if (from) placeOrbit(mixPose(from, to, k));
    if (shot.kind === "walk") {
      const [x0, z0] = shot.at, [x1, z1] = shot.to || shot.at;
      walker.x = lerp(x0, x1, k); walker.z = lerp(z0, z1, k);
      walker.yaw = lerp(shot.yaw ?? walker.yaw, shot.yawTo ?? shot.yaw ?? walker.yaw, k);
      walker.pitch = lerp(shot.pitch ?? -0.05, shot.pitchTo ?? shot.pitch ?? -0.05, k);
    }
    step(() => {
      if (!CAPTIONS) return;
      if (shot.clock !== false && FILM.clock !== false) clockChip(shot.kind === "card" ? 0 : 1);
      if (!swoop) caption(shot.caption, capA(f));
      if (shot.card) endCard(shot.card, Math.min(1, (f / fps) / 0.6));
    });
    status.frame++;
    if (STILLS && record && f === Math.floor(frames / 2)) {
      const blob = await out.convertToBlob({ type: "image/png" });
      status.file = await save(file, blob);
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
  controls.enabled = false; controls.enableDamping = false;
  controls.minDistance = 1; controls.maxPolarAngle = Math.PI / 2 - 0.01; controls.maxDistance = 1e5;
  world.showPin(false);
  sizeView();
  clock = performance.now();
  for (let i = 0; i < 3; i++) step();               // the new size reaches the renderer
  if (!STILLS) await openVideo();
  status.frames = Math.round(FILM.shots.reduce((s, x) => s + (x.dur || 3), 0) * FILM.fps);
  const t0 = performance.now();
  try {
    for (let i = 0; i < FILM.shots.length; i++) {
      const n = i + 1, shot = FILM.shots[i];
      if (ONLY && n > ONLY) break;
      // With &shot=N, shots before it that lead into it run unrecorded; a cut before N skips them.
      if (ONLY && n < ONLY) { const cutAfter = FILM.shots.slice(i + 1, ONLY).some(s => s.cut || s.year); if (cutAfter) continue; }
      say(`shot ${n}`, { shot: n });
      await runShot(shot, n, !ONLY || n === ONLY);
    }
    if (!STILLS) {
      say("encoding");
      await enc.flush(); mux.finalize();
      const file = `${NAME}${ONLY ? `-shot${ONLY}` : ""}.mp4`;
      status.file = await save(file, new Blob([mux.target.buffer], { type: "video/mp4" }));
    }
    say("done", { seconds: Math.round((performance.now() - t0) / 1000) });
    console.log(`Film ${NAME}: done in ${status.seconds} s → ${status.file}`);
  } catch (e) {
    say("failed", { error: String(e?.stack || e) });
    console.error(e);
  }
  readouts();
  // Scouting from the console once the film is done: __film.scout(shot, "name") renders that shot (a films.js
  // shot object; keep dur short) and saves its middle frame to film/scout/name.png.
  status.scout = async (shot, name) => { STILLS = true; await runShot({ cut: true, ...shot }, 1, true, `scout/${name}.png`); return status.file; };
}
