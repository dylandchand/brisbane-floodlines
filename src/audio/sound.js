// Procedural sound, off until the visitor turns it on (browsers only start audio after a click). No recordings:
// every layer is filtered noise generated here.
//   rain    a broad hiss and a brighter patter band, as loud as the model's rain rate
//   water   a low rush and a gurgle whose pitch wanders, driven by the modelled flow near the listener: at your
//           feet when walking (depth and speed), around the view's centre otherwise (how much is wet and how
//           fast it moves), quieter as the camera pulls away
// It is illustrative: loudness follows the model, but the sound itself is not modelled.
import { S } from "../sim/solver.js";
import { flow } from "../sim/client.js";
import { camera, controls } from "../render/engine.js";
import { gridI, gridJ } from "../world/layout.js";
import { walker } from "../camera/walk.js";

let ctx = null, master, rainG, patterG, rushG, gurgleG, gurgleBP;
let on = false, volume = 0.7, clock = 0, wander = 900;

function noise(seconds, brown) {
  const n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
  let last = 0;
  for (let k = 0; k < n; k++) {
    const w = Math.random() * 2 - 1;
    if (brown) { last = (last + 0.02 * w) / 1.02; d[k] = last * 3.5; } else d[k] = w;
  }
  return buf;
}

function build() {
  ctx = new AudioContext();
  const src = buf => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.start(); return s; };
  const filter = (type, f, q = 0.7) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
  const gain = () => { const g = ctx.createGain(); g.gain.value = 0; return g; };
  master = gain(); master.connect(ctx.destination);
  const white = noise(3, false), brown = noise(4, true);
  rainG = gain();   src(white).connect(filter("highpass", 500)).connect(filter("lowpass", 6000)).connect(rainG).connect(master);
  patterG = gain(); src(white).connect(filter("bandpass", 3200, 0.9)).connect(patterG).connect(master);
  rushG = gain();   src(brown).connect(filter("lowpass", 650)).connect(rushG).connect(master);
  gurgleBP = filter("bandpass", 900, 6);
  gurgleG = gain(); src(white).connect(gurgleBP).connect(gurgleG).connect(master);
  document.addEventListener("visibilitychange", () => { if (document.hidden) ctx.suspend(); else if (on) ctx.resume(); });
}

const ease = (param, v, t = 0.35) => param.setTargetAtTime(v, ctx.currentTime, t);

export function setSound(enable) {
  on = enable;
  if (on && !ctx) build();
  if (!ctx) return;
  if (on) ctx.resume();
  ease(master.gain, on ? volume : 0, 0.15);
}
export function setVolume(v) { volume = v; if (ctx && on) ease(master.gain, v, 0.1); }
export const soundOn = () => on;

// How much moving water is near the listener, 0 to 1.
function waterLevel() {
  const n = S.NX * S.NY, vel = flow.vel.length === n * 2 ? flow.vel : null;
  if (walker.active) {
    if (walker.depth < 0.03) return 0;
    return Math.min(1, 0.25 + 0.6 * Math.hypot(walker.u, walker.v)) * Math.min(1, walker.depth / 0.3);
  }
  const t = controls.target, ci = Math.round(gridI(t.x)), cj = Math.round(gridJ(t.z));
  let wet = 0, speed = 0, cells = 0;
  for (let dj = -6; dj <= 6; dj++) for (let di = -6; di <= 6; di++) {
    const i = ci + di, j = cj + dj;
    if (i < 0 || j < 0 || i >= S.NX || j >= S.NY) continue;
    const c = j * S.NX + i;
    cells++;
    if (S.h[c] > 0.05) { wet++; if (vel) speed += Math.hypot(vel[c * 2], vel[c * 2 + 1]); }
  }
  if (!wet) return 0;
  const cover = wet / cells, mean = speed / wet;
  const near = Math.min(1, Math.max(0.2, 220 / camera.position.distanceTo(t)));
  return Math.min(1, cover * (0.35 + 0.6 * mean)) * near;
}

// Ten times a second is plenty for loudness that changes over seconds.
export function updateSound(dt) {
  if (!on || !ctx) return;
  clock += dt;
  if (clock < 0.1) return;
  clock = 0;
  const rain = Math.min(1, (S.rain * 3.6e6) / 60) ** 0.7, water = waterLevel();
  ease(rainG.gain, 0.32 * rain);
  ease(patterG.gain, 0.12 * rain);
  ease(rushG.gain, 0.55 * water);
  wander = Math.min(1500, Math.max(450, wander + (Math.random() - 0.5) * 260));
  ease(gurgleBP.frequency, wander, 0.12);
  ease(gurgleG.gain, 0.22 * water * (0.55 + 0.45 * Math.random()), 0.08);
}
