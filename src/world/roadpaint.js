// What is painted on the street, and the kerb's face: two plain materials that weather as the ground does (ground.js). Paint
// wears away in specks and the road shows through; rain and floodwater darken it; silt lies over it once the water has gone. Clean white
// lines on a muddy street, and yellow slabs with nothing on them, were the first thing to look false at eye level.
import * as THREE from "three/webgpu";
import { attribute, positionLocal, positionWorld, vec2, vec3, float, color, mix, smoothstep, fract, length, fwidth, max, vertexIndex, varying, select, step, sin, floor, abs } from "three/tsl";
import { wetAt, depthAt } from "../water/field.js";
import { uSilt, uWalk } from "../water/surface.js";
import { noise2 } from "../water/noise.js";
import { uNight } from "../render/sky.js";
import { nightLightAt, lampRGB } from "./nightlight.js";

const turned = (q, perM, a) => { const c = Math.cos(a) * perM, s = Math.sin(a) * perM; return noise2(vec2(q.x.mul(c).sub(q.y.mul(s)), q.x.mul(s).add(q.y.mul(c)))).toVar(); };

// The mud a flood leaves on what lies in the street: its colour as it dries, and how much of it covers (k). Also the drain lids' (pits.js).
export function siltOver(lump) {
  const wa = wetAt(positionWorld), peak = smoothstep(0.0, 0.008, wa.peak).mul(0.62).add(smoothstep(0.008, 0.14, wa.peak).mul(0.38)),   // (as the ground round it: from the first centimetre, or lines lay clean on a muddy street)
    dried = smoothstep(0.5, 6.5, wa.age.mul(48).add(lump.mul(-1.5)).add(0.5));
  const silt = mix(mix(color("#4b3d2b"), color("#7a6950"), smoothstep(0.0, 0.5, dried)), color("#a8926c"), smoothstep(0.45, 1.0, dried));
  return { wa, silt, dried, k: peak.mul(mix(float(0.78), float(0.6), dried)).mul(lump.mul(0.25).add(1)).clamp(0, 0.95) };
}
// A colour once rain and the flood have been at it, and its roughness: as ground.js, more simply. lump: noise about −0.7 … 0.7.
function weathered(col, dry, lump) {
  const { wa, silt, dried, k } = siltOver(lump), soaked = col.mul(wa.wet.mul(0.36).oneMinus());
  return { col: mix(soaked, silt, k).mul(uNight.mul(-0.35).add(1)), rough: mix(mix(float(dry), float(0.4), wa.wet), float(0.9), k.mul(dried)) };
}

// The lamps and lit shops on it after dark, by its own colour, as the ground takes them (ground.js). Without it white lines were the darkest
// thing on a lamplit road.
function lamplit(col, share = 1) {
  const nl = nightLightAt(positionWorld.xz), soft = x => x.div(x.mul(0.7).add(1));
  return col.div(col.mul(1.6).add(1)).mul(vec3(1, 0.86, 0.68).mul(soft(nl.shop).mul(0.5)).add(lampRGB(1, 0.76, 0.5).mul(soft(nl.lamp)))).mul(uNight).mul(share);
}

// Lines, arrows and tactile pads. The geometry carries `color` (rgb, and in the fourth 1 on a tactile pad) and `uv` (metres on
// the pad).
export function streetPaint() {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const c = attribute("color", "vec4"), pad = c.w, p = positionWorld.xz, big = turned(p, 0.9, 0.55), small = turned(p, 5.3, 2.1), specks = turned(p, 36, 1.1);
  // (Drawn 5 cm over the ground, so it never dips into it; under water it lies on the ground, or lines stood out of a shallow flood.)
  m.positionNode = positionLocal.sub(vec3(0, smoothstep(0.0, 0.015, depthAt(positionLocal.xz)).mul(0.042), 0));
  // Studs 35 mm across, 50 mm apart, on tiles 300 mm square (the hazard pads at Australian kerb ramps): lit on top, dark round the
  // foot; a plain, slightly darker yellow once they are finer than the pixels.
  const q = attribute("uv", "vec2"), fw = max(fwidth(q.x), fwidth(q.y)).max(1e-4), r = length(fract(q.div(0.05)).sub(0.5)).mul(0.05), near = smoothstep(0.008, 0.022, fw).oneMinus();
  const stud = smoothstep(0.0125, 0.0165, r).oneMinus(), foot = smoothstep(0.0165, 0.018, r).mul(smoothstep(0.018, 0.023, r).oneMinus());
  const t = fract(q.div(0.3)).sub(0.5).abs(), gap = smoothstep(0.488, 0.494, max(t.x, t.y));
  const pads = mix(float(0.86), stud.mul(0.3).add(0.8).sub(foot.mul(0.38)), near).mul(gap.mul(near).mul(0.4).oneMinus());
  const dirt = smoothstep(-0.1, 0.55, big.y.add(small.y.mul(0.5))).mul(0.24).oneMinus();
  // Worn to the road in specks the size of its stones, thickest in patches a metre or so long. (As the road's colour, not cut out:
  // it blurs away with distance, where holes left the lines ragged.)
  const worn = smoothstep(0.3, 0.62, specks.x.mul(0.62).add(small.x.mul(0.38)).add(big.x.mul(0.55)).sub(pad.mul(0.15)));
  const w = weathered(mix(c.rgb.mul(mix(float(1), pads, pad)).mul(dirt), vec3(0.09, 0.087, 0.082), worn.mul(0.75)), 0.75, big.x);
  // Silty water hides it within 3 or 4 cm. Done here and not only by the water's murk (surface.js): paint is drawn a little toward the
  // eye, so from ten metres off the water behind it measures next to nothing deep, and lines lay on top of a flooded street.
  const under = smoothstep(0.004, 0.035, depthAt(p)).mul(uSilt).mul(uWalk);
  const col = mix(w.col, vec3(0.05, 0.045, 0.036), under).toVar();
  m.colorNode = col; m.emissiveNode = lamplit(col); m.roughnessNode = w.rough;
  return m;
}

// Fish Lane's own surface (fishlane.js): `uv` in metres, along the lane and across it. Up to u = 150 brown paving laid in rows, with a blue
// stream winding down it; past that only the lines of blue hexagons, a pale ribbon of them winding through, and the asphalt between.
export function laneArt() {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const q = attribute("uv", "vec2"), p = positionWorld.xz, hexes = step(150, q.x), fw = max(fwidth(q.x), fwidth(q.y)).max(1e-4).toVar(), big = turned(p, 0.9, 0.55), small = turned(p, 5.3, 2.1), specks = turned(p, 36, 1.1);
  m.positionNode = positionLocal.sub(vec3(0, smoothstep(0.0, 0.015, depthAt(positionLocal.xz)).mul(0.038), 0));   // (as streetPaint)
  // A winding band: how far inside it a place is (m), its edge softened over a pixel.
  const band = (u, v, a, b, w) => w.sub(v.sub(sin(u.mul(a)).mul(0.72)).sub(sin(u.mul(b).add(1.3)).mul(0.42)).abs());
  const stream = smoothstep(fw.negate(), fw, band(q.x, q.y, 0.74, 0.37, sin(q.x.mul(0.9).add(2)).mul(0.16).add(0.62)));
  // Pavers 0.4 m deep in rows across the lane, each row shifted; joints that fade once they are finer than a pixel.
  const row = q.x.div(0.4), k = floor(row), along = q.y.div(0.8).add(fract(k.mul(0.618))), tone = fract(sin(k.mul(12.99).add(floor(along).mul(78.23))).mul(437.58));
  const joint = max(fract(row).sub(0.5).abs().sub(0.5).mul(0.4), fract(along).sub(0.5).abs().sub(0.5).mul(0.8)).negate(), gap = smoothstep(float(0.004), float(0.004).add(fw), joint).oneMinus().mul(smoothstep(0.006, 0.03, fw).oneMinus());
  const stone = mix(mix(color("#8f6d5b"), color("#a8856f"), tone), mix(color("#8ba3b1"), color("#a2b7c1"), tone), stream).mul(specks.x.mul(0.3).add(small.y.mul(0.16)).add(1)).mul(gap.mul(0.42).oneMinus());
  // Hexagons 0.34 m across, lines 4.5 cm wide.
  const g = q.div(0.34), R = vec2(1, 1.7320508), H = R.mul(0.5), a = fract(g.div(R)).mul(R).sub(H), b = fract(g.sub(H).div(R)).mul(R).sub(H), c = select(a.dot(a).lessThan(b.dot(b)), a, b).toVar(), mid = g.sub(c).mul(0.34);
  const d = abs(c), side = max(d.x, d.x.mul(0.5).add(d.y.mul(0.8660254))).oneMinus().sub(0.5).mul(0.34), line = mix(smoothstep(float(0.0225).add(fw.mul(0.6)), float(0.0225).sub(fw.mul(0.6)).max(0), side), float(0.24), smoothstep(0.05, 0.14, fw));
  const pale = step(0, band(mid.x, mid.y, 0.42, 0.23, sin(mid.x.mul(0.31)).mul(0.14).add(0.42))), blue = mix(color("#234c97"), color("#7cc3de"), pale);
  const inside = smoothstep(2.1, 2.3, mid.y.abs()).oneMinus(), worn = smoothstep(0.25, 0.7, specks.x.mul(0.6).add(small.x.mul(0.4)).add(big.x.mul(0.6)));
  const w = weathered(mix(stone, blue, hexes).mul(smoothstep(-0.1, 0.55, big.y.add(small.y.mul(0.5))).mul(0.2).oneMinus()), 0.82, big.x);
  const under = smoothstep(0.004, 0.035, depthAt(p)).mul(uSilt).mul(uWalk), col = mix(w.col, vec3(0.05, 0.045, 0.036), under).toVar();
  m.colorNode = col; m.emissiveNode = lamplit(col); m.roughnessNode = w.rough;
  m.opacityNode = mix(float(1), line.mul(inside).mul(worn.mul(0.6).oneMinus()).mul(under.oneMinus()), hexes);
  return m;
}

// The kerb's upright face (kerb.js: six points a piece, the second, fifth and sixth at the foot): concrete, scuffed by tyres,
// darker toward the channel.
export function kerbFace() {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, side: THREE.DoubleSide }), k = vertexIndex.mod(6);
  const foot = varying(select(k.equal(1).or(k.greaterThan(3)), float(1), float(0))), p = positionWorld, n = turned(vec2(p.x.add(p.z), p.x.sub(p.z).add(p.y.mul(2))), 1.3, 0.4);
  const w = weathered(vec3(color("#b3aea1")).mul(smoothstep(0.2, 1.0, foot.add(n.x.mul(0.5))).mul(0.34).oneMinus()).mul(n.y.mul(0.14).add(1)), 0.9, n.x);
  const col = w.col.toVar();
  m.colorNode = col; m.emissiveNode = lamplit(col, 0.4); m.roughnessNode = w.rough;
  return m;
}
