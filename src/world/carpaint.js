// What vehicles are made of, as three materials shared by every shape:
//   bodyMaterial    everything opaque: paint, trim, seats, tyres, lamps. Each vertex says what it is made of (carbody.js:
//                   `tint`, `props`); each vehicle its paint and its state (`paint`, `state`), so nothing compiles twice.
//   glassMaterial   windows you can see in through, and lamp lenses: they darken what is behind them and mirror the street.
//   underMaterial   what a vehicle does to the road: the dark gap under it, and its headlights' pool ahead.
// `state`, per vehicle: x lights on, y brake lights (1) or reversing (−1), z the indicator lit now (1 the car's left, −1 its right,
// 2 both), w how high the water has stood on it (world y): below that line the paint is dulled by silt. The silt is drawn for
// the look; the height is the model's own water.
import * as THREE from "three/webgpu";
import { attribute, vec2, vec3, vec4, float, mix, step, abs, max, smoothstep, positionWorld, positionGeometry, positionViewDirection, normalView, normalWorldGeometry, frontFacing, uv, select, specularColor, specularColorBlended, specularF90, diffuseColor, metalness, roughness, mrt } from "three/tsl";
import { quality, renderer, params } from "../render/engine.js";
import { uNight } from "../render/sky.js";
import { reflectGlass } from "../render/probe.js";
import { uRainWet } from "../water/field.js";
import { noise2 } from "../water/noise.js";
import { CODE } from "./carbody.js";

const SILT = vec3(0.25, 0.178, 0.098);       // dried river mud, linear light
export const DRY_MARK = -1e4;

const parts = () => {
  const props = attribute("props", "vec4"), state = attribute("state", "vec4"), code = props.w.mul(255 / 16);
  return { props, state, is: k => step(abs(code.sub(k)), 0.5) };
};
// How much of the surface the silt covers (0 … 1): everything the water stood over, its edge a little ragged, thinner here and there.
function silt(state) {
  const p = positionGeometry, n = noise2(p.xz.mul(5).add(p.y.mul(3.7)).add(state.w.mul(0.31)));
  // It ran down as it dried: fine streaks along the height, and a coarser cloud.
  const m = noise2(vec2(p.z.add(p.x).mul(38), p.y.mul(2.2).add(p.x.mul(0.7))));
  const line = state.w.add(n.x.mul(0.018)), y = positionWorld.y;
  const under = smoothstep(line.sub(0.015), line.add(0.006), y).oneMinus();
  const tide = smoothstep(line.sub(0.05), line.sub(0.012), y);                 // it dries thickest just under the line
  return under.mul(n.y.mul(0.1).add(m.x.mul(0.13)).add(0.72).add(tide.mul(0.2))).clamp(0, 0.95);
}
// Just above the water a body is wet where ripples slap it: a hand's width or two, ragged, darker and glossier than the dry paint. Drawn for the look,
// and in films only (?film): the site's cars don't pay for it.
function splashed(state) {
  const p = positionGeometry, n = noise2(vec2(p.z.add(p.x).mul(6), p.y.mul(1.4).add(state.w.mul(0.31)))), up = positionWorld.y.sub(state.w);
  return smoothstep(n.x.mul(0.05).add(0.05), n.x.mul(0.05).add(0.17), up).oneMinus().mul(step(-0.02, up));
}
// How much a surface mirrors, seen square on (`f0`): a car's lacquer and its glass, two surfaces each, a little more than the 4% every
// plain material here has.
function mirrorsBy(m, f0) {
  m.setupSpecular = () => { specularColor.assign(vec3(0.04)); specularColorBlended.assign(mix(vec3(f0), diffuseColor.rgb, metalness)); specularF90.assign(1); };
}
// The glint of the sun, or after dark of the one light that stands in for the moon. On smooth glass its highlight is a point thousands
// of times brighter than white, and the frame's bloom (render/sky.js: from 0.5 up at night) made a white star of it on every car facing
// that way. So it levels off (`GLINT`: by day, at night), and after dark it is spread a little first: a soft, dim gleam. Only this
// light's highlight: what the glass mirrors of the street and its lamps is untouched.
const GLINT = [3, 0.13], SPREAD = 0.11;
function softGlint(m) {
  const make = m.setupLightingModel;
  m.setupLightingModel = builder => {
    const model = make.call(m, builder), direct = model.direct;
    model.direct = (light, b) => {
      const out = light.reflectedLight.directSpecular, was = vec3(out).toVar(), smooth = float(roughness).toVar();
      roughness.assign(max(smooth, uNight.mul(SPREAD)));
      direct.call(model, light, b);
      roughness.assign(smooth);
      const glint = out.sub(was).toVar(), most = mix(float(GLINT[0]), float(GLINT[1]), uNight);
      out.assign(was.add(glint.mul(most).div(glint.add(most))));
    };
    return model;
  };
}
// The lamps' own light. `on` parts as coded, for the opaque lamps and (fainter) their lenses.
function lampLight(is, state, tint) {
  const night = uNight, run = state.x, side = positionGeometry.x;
  const turn = max(step(0.5, state.z.mul(side.sign())), step(1.5, abs(state.z)));
  const brake = max(state.y, 0), back = max(state.y.negate(), 0);
  return vec3(1, 0.95, 0.86).mul(is(CODE.head).mul(run).mul(night.mul(3.4).add(0.45)))
    .add(vec3(1, 0.035, 0.02).mul(is(CODE.tail).mul(run).mul(night.mul(0.75).add(0.12))))
    .add(vec3(1, 0.045, 0.025).mul(is(CODE.brake).mul(max(brake.mul(night.mul(0.5).add(2)), run.mul(night).mul(0.16)))))
    .add(vec3(1, 0.36, 0.03).mul(is(CODE.turn).mul(turn).mul(2.3)))
    .add(vec3(1, 0.97, 0.9).mul(is(CODE.reverse).mul(back).mul(1.5)))
    .add(vec3(1, 0.5, 0.08).mul(is(CODE.sign).mul(run).mul(night.mul(0.9).add(0.9))))
    .add(tint.xyz.mul(tint.xyz).mul(vec3(1, 0.95, 0.86)).mul(is(CODE.inside).mul(run).mul(night.mul(1.5).add(0.03))))
    .add(vec3(1, 0.84, 0.45).mul(is(CODE.taxi).mul(night.mul(0.75).add(0.1))));
}

export function bodyMaterial() {
  const low = quality === "low", { props, state, is } = parts();
  const m = new THREE.MeshStandardNodeMaterial({ name: "vehicle body", side: low ? THREE.FrontSide : THREE.DoubleSide });
  const tint = attribute("tint", "vec4"), paint = attribute("paint", "vec3");
  const own = tint.xyz.mul(tint.xyz);
  let col = own.mul(mix(vec3(1), paint, tint.w));
  // Road film low on the doors: a car in use is never as clean at the sills as on the roof.
  const film = is(CODE.none).mul(tint.w).mul(smoothstep(0.3, 0.85, positionGeometry.y).oneMinus()).mul(0.22);
  col = mix(col, vec3(0.16, 0.145, 0.125), film);
  const mud = silt(state).toVar();
  // Wet, the paint shines more; the silt takes the shine off.
  let rough = props.x.mul(mix(float(1), float(0.72), uRainWet)).add(film.mul(0.5)), metal = props.y;
  if (!low && import.meta.env.DEV && params.has("film")) { const sp = splashed(state).toVar(); col = col.mul(sp.mul(0.42).oneMinus()); rough = mix(rough, rough.mul(0.45), sp); }
  col = mix(col, SILT, mud); rough = mix(rough, float(0.92), mud); metal = metal.mul(mud.oneMinus());
  if (!low) {
    // The backs of the panels, seen from inside through the glass: dark trim.
    const front = select(frontFacing, float(1), float(0)).toVar();
    col = mix(vec3(0.022, 0.023, 0.025), col, front); rough = mix(float(0.85), rough, front); metal = metal.mul(front);
  }
  m.colorNode = col; m.roughnessNode = rough.clamp(0.04, 1); m.metalnessNode = metal;
  // Its own shadow on it, looked up 7 cm out from the surface: the shadow map's 8 cm squares drew faint wavy bands over smooth panels.
  m.receivedShadowPositionNode = positionWorld.add(normalWorldGeometry.mul(0.07));
  m.emissiveNode = lampLight(is, state, tint).mul(mud.mul(0.7).oneMinus());
  // Ambient occlusion (render/engine.js) is a rough thing over a smooth panel, where it shows as a weave of dots: mostly left off the bodies,
  // whose own shapes and the shade under them (underMaterial) do its work. Only where the target has such a mask (as in leaves.js).
  if (!low) { const ao = mrt({ aoMask: vec4(0.3, 0, 0, 1) }); Object.defineProperty(m, "mrtNode", { get: () => (renderer.getRenderTarget()?.textures?.some(t => t.name === "aoMask") ? ao : null), set() {}, configurable: true, enumerable: true }); }
  mirrorsBy(m, mix(float(0.04), float(0.1), max(is(CODE.glass), tint.w.mul(is(CODE.none))).mul(mud.oneMinus())));
  softGlint(m);
  // Paint and glass mirror the street round the walker (render/probe.js), not only the sky.
  return reflectGlass(m, max(is(CODE.glass), tint.w.mul(is(CODE.none)).mul(0.9)).mul(mud.oneMinus()));
}

// Near windows. Drawn after the solid things and before the water, writing depth, so water stands in front of a drowned car's
// windows. What it adds (the mirrored street) isn't dimmed by how clear it is: colour is added whole, what is behind it
// dimmed by the opacity.
export function glassMaterial() {
  const { props, state, is } = parts(), tint = attribute("tint", "vec4");
  const m = new THREE.MeshStandardNodeMaterial({ name: "vehicle glass", transparent: true, depthWrite: true });
  Object.assign(m, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation });
  const mud = silt(state).mul(0.85).toVar(), clear = props.z;
  const face = max(normalView.dot(positionViewDirection), 0).oneMinus(), fr = face.mul(face).mul(face).mul(face).mul(face);
  const a = max(mix(clear, float(1), fr.mul(0.8)), mud);
  m.colorNode = mix(tint.xyz.mul(tint.xyz).mul(clear), SILT.mul(mud), mud);
  m.roughnessNode = mix(props.x, float(0.9), mud); m.metalnessNode = float(0).mul(mud);
  m.opacityNode = a;
  // Lit lamps show in their lenses.
  const red = is(CODE.redLens), clearLens = is(CODE.lens), brake = max(state.y, 0);
  m.emissiveNode = vec3(1, 0.04, 0.025).mul(red.mul(state.x.mul(uNight).mul(0.1).add(brake.mul(0.35)))).add(vec3(1, 0.95, 0.86).mul(clearLens.mul(state.x).mul(uNight).mul(0.12)));
  mirrorsBy(m, float(0.09).mul(mud.oneMinus())); softGlint(m);
  return reflectGlass(m, mud.oneMinus());
}

// On the road: `mode` 0, the shade under a vehicle; 1, its headlights' pool. The low beams are two lobes from the lamps (0.6 m either
// side of the middle), each spreading at about 16° and falling off with distance (an inverse square softened over the first
// metres): strongest 4–8 m ahead, one pool farther on, gone by about 24 m. Added to the scene, after dark only. Kept low, and lower still in the
// wet, when a road throws the light on ahead instead of back: two and a half times as strong, one car at the lights washed the whole junction pale.
export const BEAM_W = 9, BEAM_L = 24;
export function underMaterial() {
  const m = new THREE.MeshBasicNodeMaterial({ name: "vehicle shade", transparent: true, depthWrite: false, fog: false });
  Object.assign(m, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation });
  const mode = attribute("mode", "float"), on = attribute("state", "vec4").x;
  const s = uv().y.oneMinus().mul(BEAM_L), a = uv().x.sub(0.5).mul(BEAM_W);   // m ahead of the bumper, m across
  const w = s.mul(0.28).add(0.35);
  const lobe = off => { const q = a.sub(off).div(w); return q.mul(q).oneMinus().max(0).pow(1.5); };
  const fall = float(1).div(s.div(9).pow(2).add(1)).mul(smoothstep(0.3, 4, s)).mul(smoothstep(BEAM_L * 0.7, BEAM_L, s).oneMinus());
  m.colorNode = vec3(1, 0.93, 0.8).mul(lobe(-0.6).add(lobe(0.6)).mul(fall)).mul(uNight).mul(on).mul(mode).mul(uRainWet.mul(-0.45).add(1)).mul(0.08);
  const q = abs(uv().sub(0.5)).mul(2), edge = smoothstep(0.5, 1, q.x).oneMinus().mul(smoothstep(0.78, 1, q.y).oneMinus());
  m.opacityNode = edge.mul(on).mul(mode.oneMinus()).mul(0.78);
  m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2;
  return m;
}
