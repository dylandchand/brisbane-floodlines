// The wind, for the scene only: how hard and from where it blows now (world/weather.js hands it over each frame:
// the record's while a CBD flood plays, a light breeze otherwise), turned into a few uniforms, and the sway the
// trees (trees.js) and the lawn edges' grass and shrubs (lawnedge.js) draw in their vertex shaders. Plausible
// motion, the record's strength and direction (Brisbane Airport's 10 m wind stands for the city's).
//
// One bend field per tree, a function of the tree's foot, its height and a vertex's height above the foot, so the
// trunk, its limbs and its leaves bend together and stay joined (a limb's ends move with the trunk and the clump it
// reaches). It is a steady lean downwind plus a sway at the tree's own frequency (taller trees slower), both scaled
// by gusts: a pattern of long waves across the tile drifting downwind at about the wind's speed, so neighbouring
// trees bend together a moment apart. Leaves add a ripple through the crown (branches) and a flutter (leaf cards
// faster and larger than the clumps' surfaces). The same position goes to the shadow pass (three's renderer hands a
// material's positionNode to it), so shadows sway with the trees.
//
// Reduced motion (prefers-reduced-motion): the sway is kept at a quarter and the flutter at a fifth, so the trees
// stay alive but nothing moves much.
import * as THREE from "three/webgpu";
import { uniform, vec2, vec3, float, sin, fract, floor, length, smoothstep, attribute, positionLocal, dot } from "three/tsl";

// Toward where the wind blows, in world x (east) and z (south), unit length.
export const uWindDir = uniform(new THREE.Vector2(-1, 0));
export const uWindBend = uniform(0);     // mean lean at a tree's top, as a share of its height
export const uWindOsc = uniform(0);      // sway at a tree's top, as a share of its height
export const uWindFlut = uniform(0);     // leaf flutter, metres
export const uWindStr = uniform(0);      // 0 calm … 1 a strong wind (14 m/s at the airport)
export const uWindGusty = uniform(0.45); // how much the gusts vary the wind (± share)
export const uWindDrift = uniform(0);    // how far the gust pattern has drifted downwind, metres
export const uWindTime = uniform(0);     // seconds since the page started

const still = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
// What is drawn now: speed (m/s at 10 m), the direction it blows from (degrees), gusts (m/s, 0 none reported).
export const windNow = { speed: 0, dir: 0, gust: 0 };

// From world/weather.js each frame: the wind to draw (speed m/s, from-direction degrees, gust m/s) and frame seconds.
// For console checks: windTest.speed (and .dir, .gust) set, the scene draws that wind instead of the record's.
export const windTest = { speed: null, dir: null, gust: null };
export function setWind(speed, dirDeg, gust, dt) {
  if (windTest.speed != null) { speed = windTest.speed; dirDeg = windTest.dir ?? dirDeg; gust = windTest.gust ?? gust; }
  windNow.speed = speed; windNow.dir = dirDeg; windNow.gust = gust;
  const a = dirDeg * Math.PI / 180;
  uWindDir.value.set(-Math.sin(a), Math.cos(a));          // blowing from north (0) toward south (+z)
  const rm = still?.matches ? 1 : 0, calm = rm ? 0.25 : 1;
  // The city is rougher than the airport's open ground: street-level trees feel about 0.8 of it.
  const s = speed * 0.8;
  uWindBend.value = 0.0003 * s * s * calm;
  uWindOsc.value = (0.00015 * s * s + 0.0012 * Math.min(1, s / 3)) * calm;
  uWindFlut.value = Math.min(0.06, 0.006 + 0.004 * s) * (rm ? 0.2 : 1);
  uWindStr.value = Math.min(1, s / 11);
  uWindGusty.value = gust > speed && speed > 0.5 ? Math.min(0.9, Math.max(0.25, gust / speed - 1)) : 0.45;
  uWindDrift.value += speed * 1.2 * dt * (rm ? 0.5 : 1);
  uWindTime.value += dt;
}

// The gust at a point (world x, z): 1 ± uWindGusty, long waves drifting downwind.
export function gustAt(x, z) {
  const along = x.mul(uWindDir.x).add(z.mul(uWindDir.y)).sub(uWindDrift), across = z.mul(uWindDir.x).sub(x.mul(uWindDir.y));
  const g = sin(along.mul(0.045).add(sin(across.mul(0.031)).mul(0.8))).mul(0.6)
    .add(sin(along.mul(0.13).add(across.mul(0.05)).add(1.3)).mul(0.4));
  return float(1).add(g.mul(uWindGusty));
}

// A tree's sway at a vertex: the instance attribute "sway" holds the tree's foot (x, y, z) and its height in tenths
// of a metre plus half its flexibility (H × 10 rounded, + flex / 2: a fig 0.4, a palm 1.3). p: the vertex after
// instancing (positionLocal; the trees' group sits at the origin). Returns the displacement (world metres) and
// parts the leaves reuse.
export function treeSway(p = positionLocal) {
  const sw = attribute("sway", "vec4"), foot = sw.xyz, H = floor(sw.w).div(10).max(1), flex = fract(sw.w).mul(2);
  const gust = gustAt(foot.x, foot.z);
  const ph = fract(foot.x.mul(0.1271).add(foot.z.mul(0.3113))).mul(6.2832);
  const w = uWindTime.mul(float(10.7).div(H.sqrt())).add(ph);          // 1.7/√H Hz: a 16 m tree 0.42 Hz
  const osc = sin(w).mul(0.8).add(sin(w.mul(2.13).add(1.7)).mul(0.25));
  const top = H.mul(flex);
  const al = top.mul(uWindBend.mul(gust).add(uWindOsc.mul(gust.mul(0.6).add(0.4)).mul(osc)));
  const ac = top.mul(uWindOsc).mul(sin(w.mul(0.83).add(ph.mul(1.7)))).mul(0.35);
  const r = p.y.sub(foot.y).div(H).clamp(0, 1.4), shape = r.mul(r);
  const d = uWindDir;
  const disp = vec3(d.x.mul(al).sub(d.y.mul(ac)), 0, d.y.mul(al).add(d.x.mul(ac))).mul(shape);
  return { disp, H, r, gust, ph, w, foot };
}

// Leaves: the tree's sway, a ripple through the crown (branches: neighbouring clumps out of step) and a flutter
// (`flutter` metres at full wind; leaf cards 1, clump surfaces less).
export function leafSway(flutter = 0.4) {
  const p = positionLocal, s = treeSway(p);
  const q = dot(p, vec3(0.55, 0.4, 0.6)).add(s.ph);
  const br = uWindOsc.mul(s.H).mul(0.3).mul(s.gust).mul(s.r).mul(sin(s.w.mul(2.4).add(q)));
  const f = dot(p, vec3(4.1, 3.3, 5.7)), t = uWindTime, k = uWindFlut.mul(flutter).mul(s.gust);
  const fl = vec3(sin(t.mul(15.1).add(f)), sin(t.mul(18.7).add(f.mul(1.3))).mul(0.6), sin(t.mul(12.9).add(f.mul(0.7)))).mul(k);
  return s.disp.add(vec3(uWindDir.x, 0.15, uWindDir.y).mul(br)).add(fl);
}

// A palm's fronds: the tree's sway, and the fronds streaming downwind and lifting with the wind, flapping at their tips.
export function frondSway() {
  const p = positionLocal, s = treeSway(p);
  const reach = length(p.xz.sub(s.foot.xz)), u = smoothstep(0, 4, reach), u2 = u.mul(u);
  const str = uWindStr.mul(s.gust);
  const stream = u2.mul(float(0.05).add(str.mul(0.9)));
  const flap = sin(uWindTime.mul(8.2).add(dot(p.xz, vec2(1.7, 2.3))).add(s.ph)).mul(u).mul(float(0.03).add(str.mul(0.22)));
  return s.disp.add(vec3(uWindDir.x.mul(stream), u2.mul(str).mul(0.35).add(flap), uWindDir.y.mul(stream)));
}

// Grass and low plants: t 0 at the foot … 1 at the top, `hgt` their height (m). Bend downwind by height², waves
// running downwind over the lawn, and a quick flutter.
export function lowSway(t, hgt, flutter = 1) {
  const p = positionLocal, gust = gustAt(p.x, p.z);
  const along = p.x.mul(uWindDir.x).add(p.z.mul(uWindDir.y));
  const wave = sin(along.mul(0.9).sub(uWindDrift.mul(0.9))).mul(0.5).add(0.5);
  const bend = t.mul(t).mul(hgt).mul(uWindStr.mul(0.35).add(0.03)).mul(gust).mul(wave.mul(0.7).add(0.3));
  const f = dot(p, vec3(6.1, 4.3, 7.7));
  const fl = vec3(sin(uWindTime.mul(13.3).add(f)), 0, sin(uWindTime.mul(11.1).add(f.mul(1.4)))).mul(uWindFlut.mul(0.25 * flutter).mul(t));
  return vec3(uWindDir.x.mul(bend), bend.mul(bend).mul(-0.5).div(hgt.max(0.05)), uWindDir.y.mul(bend)).add(fl);
}
