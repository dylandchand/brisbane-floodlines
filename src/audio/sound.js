// Procedural sound, off until the visitor turns it on (browsers only start audio after a click). No recordings:
// every layer is filtered noise generated here.
//   rain    a broad hiss and a brighter patter band, as loud as the rain drawn (the model's, or the weather record's);
//           soft in the street, fainter from the map
//   steps   walking only: a scuff on dry ground, a splash when wading (longer and louder the deeper), a slow
//           stroke when swimming, one per stride of the walker's own movement
// There were also beds of running water (a low rush and a gurgle whose pitch wandered) and a city hum; as
// filtered noise they sounded like wind, which drew attention from the flood, so they were taken out (19 Dec 2026).
// It is illustrative: loudness follows the model, but the sound itself is not modelled.
import { walker } from "../camera/walk.js";
import { drawnRain } from "../world/weather.js";
import { params } from "../render/engine.js";
import { buildStreet, updateStreet } from "./street.js";

let ctx = null, master, rainG, patterG, white;
let on = false, volume = 0.7, clock = 0;
// Quiet on purpose: sound sits in the background under the picture. The loudest setting of the volume slider is
// this share of full scale, and turning sound on fades it in over about two seconds, never a sudden burst.
const QUIET = 0.3;
const STREET = params.has("street");            // the street's own sounds (street.js), hidden until they have been listened to

function noise(seconds) {
  const n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
  for (let k = 0; k < n; k++) d[k] = Math.random() * 2 - 1;
  return buf;
}

function build() {
  ctx = new AudioContext();
  const src = buf => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.start(); return s; };
  const filter = (type, f, q = 0.7) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
  const gain = () => { const g = ctx.createGain(); g.gain.value = 0; return g; };
  master = gain(); master.connect(ctx.destination);
  white = noise(3);
  rainG = gain();   src(white).connect(filter("highpass", 500)).connect(filter("lowpass", 6000)).connect(rainG).connect(master);
  patterG = gain(); src(white).connect(filter("bandpass", 3200, 0.9)).connect(patterG).connect(master);
  if (STREET) buildStreet(ctx, master, white);
  document.addEventListener("visibilitychange", () => { if (document.hidden) ctx.suspend(); else if (on) ctx.resume(); });
}

const ease = (param, v, t = 0.35) => param.setTargetAtTime(v, ctx.currentTime, t);

export function setSound(enable) {
  on = enable;
  if (on && !ctx) build();
  if (!ctx) return;
  if (on) ctx.resume();
  ease(master.gain, on ? volume * QUIET : 0, on ? 0.6 : 0.15);
}
export function setVolume(v) { volume = v; if (ctx && on) ease(master.gain, v * QUIET, 0.1); }
export const soundOn = () => on;
export const audioParts = () => ({ ctx, master, white });   // for checks from the console

// One footstep: a burst of filtered noise. Dry, a short scuff; wading, a splash; swimming, a slow stroke.
function footstep(depth, swimming) {
  const t = ctx.currentTime, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  let dur, peak, attack = 0.006;
  if (swimming) { f.type = "lowpass"; f.frequency.value = 520; dur = 0.55; peak = 0.22; attack = 0.12; }
  else if (depth < 0.03) { f.type = "lowpass"; f.frequency.value = 650 + Math.random() * 350; dur = 0.08; peak = 0.16; }
  else { f.type = "bandpass"; f.Q.value = 1.1; f.frequency.value = 700 + Math.random() * 600; dur = 0.16 + Math.min(0.3, depth * 0.4); peak = 0.14 + Math.min(0.26, depth * 0.45); }
  s.buffer = white;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.001, t + attack + dur);
  s.connect(f).connect(g).connect(master);
  s.start(t, Math.random() * 2.4, attack + dur + 0.05);
}

let lastX = null, lastZ = 0, stride = 0;
function steps() {
  if (!walker.active || walker.flying) { lastX = null; return; }
  if (lastX === null) { lastX = walker.x; lastZ = walker.z; stride = 0; return; }
  const d = Math.hypot(walker.x - lastX, walker.z - lastZ);
  lastX = walker.x; lastZ = walker.z;
  if (d > 5) return;                                  // a jump on the mini-map, not a step
  stride += d;
  if (stride >= (walker.swimming ? 1.6 : 0.78)) { stride = 0; footstep(walker.depth, walker.swimming); }
}

// Steps every frame; loudness ten times a second, plenty for something that changes over seconds.
export function updateSound(dt) {
  if (!on || !ctx) return;
  steps();
  clock += dt;
  if (clock < 0.1) return;
  clock = 0;
  // Rain is a soft hiss at street level and fainter still from the map, where you look down on the city from
  // hundreds of metres up (Dylan found it too loud there). It eases between the two through the swoops.
  const rain = Math.min(1, drawnRain() / 60) ** 0.7 * (walker.active && !walker.flying ? 1 : 0.3);
  ease(rainG.gain, 0.2 * rain, 1);
  ease(patterG.gain, 0.07 * rain, 1);
  if (STREET) updateStreet(0.1, on);
}
