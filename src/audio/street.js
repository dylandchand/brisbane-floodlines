// The street's own sounds, on foot, over the rain and your steps: the tick of a crossing's button (slow while the man is red, quick
// while he is green), cars going by, drips under an awning in the rain, a few birds by day and crickets after dark.
// All generated, all quiet, and all from what is drawn: the tick from the nearest working lantern, the hiss from the
// moving cars, the gulls from the gulls. Behind ?street until it has been listened to (sound.js calls it).
import { S } from "../sim/solver.js";
import { walker } from "../camera/walk.js";
import { city } from "../world/city.js";
import { walkState, deadSignals } from "../world/streetlife.js";
import { carsAbout } from "../world/traffic.js";
import { coverAt } from "../world/cover.js";
import { uRainWet } from "../water/field.js";
import { drawnRain } from "../world/weather.js";
import { sunHeight } from "../render/sky.js";
import { lawnAt } from "../world/lawnedge.js";
import { birdState } from "../world/birds.js";

// How loud each is at its nearest, as a share of the master (a footstep is 0.16).
export const LEVEL = { tick: 0.09, car: 0.1, drip: 0.06, bird: 0.045, gull: 0.06, cricket: 0.008 };
const VOICES = 4, FAR = 48;
let A = null, cars = [], cricket = null, lanterns = null, next = { tick: 0, drip: 0, bird: 0, gull: 0 };

// ctx, out (the master) and a few seconds of white noise, from sound.js; made once, silent.
export function buildStreet(ctx, out, white) {
  A = { ctx, out, white };
  cars = Array.from({ length: VOICES }, () => {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), low = ctx.createBiquadFilter(), g = ctx.createGain(), p = ctx.createStereoPanner();
    s.buffer = white; s.loop = true; s.start(0, Math.random() * 2);
    f.type = "bandpass"; f.frequency.value = 900; f.Q.value = 0.5; low.type = "lowpass"; low.frequency.value = 2200; g.gain.value = 0;
    s.connect(f).connect(low).connect(g).connect(p).connect(out);
    return { f, low, g, p, car: null };
  });
  // Crickets: a thin note at 4.3 kHz, chopped 28 times a second in bursts.
  const o = ctx.createOscillator(), am = ctx.createGain(), lfo = ctx.createOscillator(), depth = ctx.createGain(), burst = ctx.createOscillator(), bd = ctx.createGain(), bg = ctx.createGain(), g = ctx.createGain();
  o.frequency.value = 4300; am.gain.value = 0.5; lfo.frequency.value = 28; depth.gain.value = 0.5; burst.frequency.value = 1.7; bd.gain.value = 0.5; bg.gain.value = 0.5; g.gain.value = 0;
  lfo.connect(depth).connect(am.gain); burst.connect(bd).connect(bg.gain);
  o.connect(am).connect(bg).connect(g).connect(out); for (const k of [o, lfo, burst]) k.start();
  cricket = g;
}

// Where a sound comes from, left or right of the way you face: −1 … 1, never hard over.
function panOf(dx, dz) { const d = Math.hypot(dx, dz) || 1; return 0.8 * Math.max(-1, Math.min(1, (dx * Math.cos(walker.yaw) - dz * Math.sin(walker.yaw)) / d)); }
// One short note: a pitch that slides from f0 to f1 over dur seconds, swelling in `rise` and dying away.
function note(type, f0, f1, dur, vol, pan, at = 0, rise = 0.004, soft = 0) {
  const { ctx, out } = A, t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain(), p = ctx.createStereoPanner();
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + rise); g.gain.exponentialRampToValueAtTime(vol * 0.001 + 1e-6, t + dur); p.pan.value = pan;
  let n = o; if (soft) { const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = soft; o.connect(f); n = f; }
  n.connect(g).connect(p).connect(out); o.start(t); o.stop(t + dur + 0.02);
  o.onended = () => p.disconnect();
}
const rand = (a, b) => a + Math.random() * (b - a);

function crossings() {
  if (lanterns) return lanterns;
  const F = city.data?.footpath, m = city.data?.meta; if (!F?.signals || !m) return [];
  lanterns = [];
  for (const s of F.signals) for (let k = 5; k < s.length; k += 5) if (s[k] === 3) { lanterns.push({ x: s[0] - m.width / 2, z: s[1] - m.height / 2, g: s[k + 3], ph: s[k + 4] }); break; }
  return lanterns;
}
export function resetStreet() { lanterns = null; }

// Ten times a second. t: the signals' clock, seconds.
export function updateStreet(dt, on) {
  if (!A) return;
  const { ctx } = A, now = ctx.currentTime, foot = on && walker.active && !walker.flying && !walker.directed && S.scene === "cbd", rain = drawnRain(), wet = uRainWet.value;
  const ease = (p, v, k) => p.setTargetAtTime(v, now, k);
  // Cars: a voice each for the nearest few, louder and sharper as they come, a longer hiss on a wet road.
  const near = foot ? carsAbout(walker.x, walker.z, FAR, VOICES) : [];
  for (const v of cars) if (v.car && !near.includes(v.car)) { v.car = null; ease(v.g.gain, 0, 0.25); }
  for (const c of near) {
    let v = cars.find(q => q.car === c); if (!v) { v = cars.find(q => !q.car); if (!v) continue; v.car = c; }
    const dx = c.x - walker.x, dz = c.z - walker.z, d = Math.hypot(dx, dz), fall = Math.max(0, 1 - d / FAR) ** 2 * 6 / (6 + d), sp = Math.min(1, c.move.v / 13);
    ease(v.g.gain, LEVEL.car * fall * 2 * sp * (1 + 0.15 * wet), 0.12); ease(v.f.frequency, 500 + 500 * sp + 1500 * wet, 0.2); ease(v.low.frequency, 900 + 3200 * fall * (1 + wet), 0.15); ease(v.p.pan, panOf(dx, dz), 0.1);
  }
  const day = Math.min(1, Math.max(0, (sunHeight() + 0.02) / 0.1)), lawn = foot ? lawnAt(walker.x, walker.z) : null, green = lawn !== null && lawn < 1.5 ? 1 : 0.35;
  ease(cricket.gain, foot ? LEVEL.cricket * (1 - day) * Math.max(0, 1 - rain / 2) * green : 0, 1.5);
  if (!foot) return;
  // The crossing's button: nearest within 20 m that still has power.
  if (now >= next.tick) {
    let best = null, bd = 20; for (const l of crossings()) { const d = Math.hypot(l.x - walker.x, l.z - walker.z); if (d < bd && !deadSignals.has(l.g)) { bd = d; best = l; } }
    if (best) {                                                       // (the quick ones a few ahead, on the audio clock: ten looks a second are too coarse for an even beat)
      const go = walkState(best.g, best.ph, performance.now() / 1000) === 0, vol = LEVEL.tick * (1 - bd / 20) ** 1.5, pan = panOf(best.x - walker.x, best.z - walker.z), n = go ? 3 : 1, from = Math.max(0, now - next.tick < 0.12 ? next.tick + 0.12 - now : 0.12);
      for (let k = 0; k < n; k++) note("triangle", go ? 1000 : 820, go ? 760 : 600, 0.035, vol, pan, from + k * 0.12, 0.002);
      next.tick = go ? now + from + (n - 1) * 0.12 : now + 1.9;
    } else next.tick = now + 0.4;
  }
  // Drips, while something overhead keeps the rain off (or it has just stopped).
  if (now >= next.drip) {
    const over = coverAt(walker.x, walker.z), cover = over == null ? 0 : over - walker.feet, run = Math.max(rain > 0.2 ? 1 : 0, wet > 0.5 ? 0.35 : 0);
    if (cover > 0 && cover < 9 && run) { const f = rand(650, 1500); note("sine", f, f * rand(1.25, 1.6), rand(0.03, 0.07), LEVEL.drip * rand(0.3, 1), rand(-0.7, 0.7), 0, 0.002); next.drip = now + rand(0.06, 0.4) / run; }
    else next.drip = now + 0.5;
  }
  // Small birds in the trees by day: a phrase of two to five chirps, now and then; hardly any in the rain.
  if (now >= next.bird) {
    if (day > 0.5 && rain < 1.5) { const n = 2 + Math.floor(Math.random() * 4), f = rand(2300, 3700), pan = rand(-0.8, 0.8), vol = LEVEL.bird * rand(0.25, 1) * green, up = Math.random() < 0.5 ? 1.35 : 0.72; for (let k = 0; k < n; k++) note("sine", f * rand(0.96, 1.04), f * up, rand(0.05, 0.11), vol, pan, k * rand(0.11, 0.17), 0.012); }
    next.bird = now + rand(2, 9) / green;
  }
  if (now >= next.gull) {
    const g = birdState()?.flocks.gull.filter(b => Math.hypot(b.x - walker.x, b.z - walker.z) < 90);
    if (g?.length) { const b = g[Math.floor(Math.random() * g.length)], d = Math.hypot(b.x - walker.x, b.z - walker.z), n = 1 + Math.floor(Math.random() * 3), f = rand(1050, 1300); for (let k = 0; k < n; k++) note("sawtooth", f, f * 0.68, rand(0.22, 0.34), LEVEL.gull * (1 - d / 110), panOf(b.x - walker.x, b.z - walker.z), k * 0.38, 0.05, 2600); }
    next.gull = now + rand(5, 16);
  }
}
// For checks from the console.
export const streetSound = () => ({ cars: cars.filter(v => v.car).length, lanterns: lanterns?.length ?? 0, next, t: A?.ctx.currentTime });
