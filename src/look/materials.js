// Photographed materials for the street look (Poly Haven, CC0; packed by tools/look/materials.mjs into public/data/look/).
// One array texture holds them all: layers 0–5 colour, as a ratio to the material's own average so a wall keeps its
// building's colour, with roughness in alpha; layers 6–11 the surface's slope; and layer 12 small water ripples, made
// in the worker, as slopes. Until it has loaded a flat stand-in of the same kind is bound, so loading it builds no shader.
import * as THREE from "three/webgpu";
import { Fn, If, texture, vec2, vec3, float, mix, uniform, select, dFdx, dFdy } from "three/tsl";
import { LOOK } from "./block.js";

export const LAYER = { asphalt: 0, concrete: 1, formed: 2, brick: 3, plaster: 4, sandstone: 5 };
const FILES = ["asphalt_02", "brushed_concrete", "concrete_wall_008", "red_brick_03", "painted_plaster_wall", "white_sandstone_bricks"];
const METRES = [3, 2.5, 2.71, 1, 2, 2], N = FILES.length, SIZE = 1024;
const LAYERS = N * 2 + 1, make = (data, s) => Object.assign(new THREE.DataArrayTexture(data, s, s, LAYERS), { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, colorSpace: THREE.NoColorSpace,
  minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 8, generateMipmaps: true, needsUpdate: true });
const blank = () => { const d = new Uint8Array(4 * 4 * 4 * LAYERS); for (let k = 0; k < d.length; k += 4) d.set([128, 128, k < d.length / 2 ? 128 : 255, 200], k); return make(d, 4); };
let node = null;
const tex = () => (node ||= texture(blank())), uOn = uniform(0);
export const materialsOn = uOn;

// Loaded after the first view, decoded off the main thread (materials-worker.js).
let loading = false;
export function loadMaterials() {
  if (!LOOK || loading) return;
  loading = true;
  const w = new Worker(new URL("./materials-worker.js", import.meta.url), { type: "module" });
  const done = why => { if (why) console.warn("street materials not loaded:", why); w.terminate(); };
  w.onerror = e => done(e.message || "worker");
  w.onmessage = ({ data }) => { if (data.error) return done(data.error); tex().value = make(data.out, SIZE); uOn.value = 1; done(); };
  w.postMessage({ files: FILES.map(f => new URL(`${import.meta.env.BASE_URL}data/look/${f}`, document.baseURI).href), size: SIZE });
}
// TSL: the ripples' slope (about −1 … 1) at uv, in tiles.
export const rippleSlope = uv => tex().sample(uv).depth(N * 2).xy.mul(2).sub(1).mul(uOn);

// Materials at uv (metres; x along, y up or away), strength k: { tone: multiply the colour by it, rough: its
// roughness, n: the slope of its surface along x and y }. layer: a node, 0–5. `second` also mixes in a larger, turned copy, which hides
// the tile's repeat over a whole road. Derivatives are taken before the branch.
export function photoSurface({ uv, layer, k, second = false }) {
  // `rough` and `n` are the shader's own variables, set as the colour is worked out (as city.js reliefVars).
  const rough = float(0.85).toVar(), n = vec2(0).toVar(), on = float(0).toVar();
  const tone = Fn(() => {
    const l = layer.toVar(), out = vec3(1).toVar(), kk = k.mul(uOn).toVar();
    const size = METRES.slice(1).reduce((a, m, i) => select(l.greaterThan(i + 0.5), float(m), a), float(METRES[0])).toVar();
    const q = uv.mul(vec2(1, -1)).toVar(), dx = dFdx(q).toVar(), dy = dFdy(q).toVar();
    on.assign(kk);
    If(kk.greaterThan(0.002), () => {
      const get = (p, a, b, s) => { const at = o => tex().sample(p.div(s)).depth(l.add(o).toInt()).grad(a.div(s), b.div(s)); return [at(0), at(N)]; };
      const [c, m] = get(q, dx, dy, size);
      let t = c.rgb.mul(2), r = c.a, nn = m.xy.mul(2).sub(1);
      if (second) {
        const T = v => vec2(v.x.mul(0.8).sub(v.y.mul(0.6)), v.x.mul(0.6).add(v.y.mul(0.8)));
        const [c2, m2] = get(T(q), T(dx), T(dy), size.mul(2.63)), n2 = m2.xy.mul(2).sub(1);
        t = t.add(c2.rgb.mul(2)).mul(0.5); r = r.add(c2.a).mul(0.5);
        nn = nn.add(vec2(n2.x.mul(0.8).add(n2.y.mul(0.6)), n2.y.mul(0.8).sub(n2.x.mul(0.6))).mul(0.6));
      }
      out.assign(mix(vec3(1), t.mul(t), kk)); rough.assign(r); n.assign(nn.mul(kk));
    });
    return out;
  })().toVar();
  return { tone, rough, n, k: on };
}
