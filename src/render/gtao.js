// Adapted from three.js (examples/jsm/tsl/display/GTAONode.js, r187), © 2010-2026 three.js authors, MIT licence: licences/three.js.txt.
// Ambient occlusion: three's GTAO (its GTAONode, r187) with the same sums, the same samples and so the same picture, written out for what
// this page asks of it: 0.42 ms a frame where it was 0.55, at every place. Two things made it dear:
//   where a sample lies in space was worked out with a whole matrix and three divisions, 36 times a pixel. In a perspective view a line
//     in the plane of the picture is a straight, even line on screen too, so a sample's texel and its direction are each one sum;
//   it read the picture's depth out of the 4 × smoothed (multisampled) texture. Here one pass copies it out first, as metres from the camera.
// It keeps GTAONode's settings and its pass; it does without its half resolution, its turning from frame to frame and flat (orthographic) cameras.
// WebGPU only: on WebGL 2 it came out too light (why wasn't looked into), so three's own is drawn there. ?aores=1 draws three's own, to compare.
import { FloatType, NearestFilter, RedFormat } from "three/webgpu";
import GTAONode from "three/addons/tsl/display/GTAONode.js";
import {
  Fn, If, Loop, PI, abs, acos, clamp, context, cos, cross, dot, float, floor, getViewPosition, int, interleavedGradientNoise, inverseSqrt, ivec2,
  max, min, mix, normalize, pow, rand, rtt, screenCoordinate, select, sin, textureSize, uv, vec2, vec3, vec4,
} from "three/tsl";

const DIRECTIONS = 3, STEPS = 6, NONE = 1e9;         // (GTAONode's for 16 samples; NONE: the sky)

class Occlusion extends GTAONode {
  setup(builder) {
    const P = this._cameraProjectionMatrix, inverse = this._cameraProjectionMatrixInverse;
    const depth = this.depthNode.sample(uv()).r;
    const far = this._far ||= rtt(vec4(select(depth.greaterThanEqual(1), float(NONE), getViewPosition(uv(), depth, inverse).z.negate()), 0, 0, 1), null, null,
      { type: FloatType, format: RedFormat, depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter });
    this._ao = Fn(() => {
      const size = vec2(textureSize(far, 0)).toConst(), px = uv().mul(size).toConst(), here = floor(px).toConst();
      const L = far.load(ivec2(here)).r.toConst();
      L.greaterThan(NONE / 10).discard();
      // A point's place: (slope, -1) × its distance L. lens: how the camera stretches x and y; shift: a view set off its middle.
      const lens = vec2(P.element(0).x, P.element(1).y).toConst(), shift = P.element(2).xy;
      const slope = vec2(uv().x.mul(2).sub(1), float(1).sub(uv().y.mul(2))).add(shift).div(lens).toConst();
      const at = vec3(slope.mul(L), L.negate()).toConst(), toEye = normalize(at.negate()).toConst();
      const normal = this.normalNode.sample(uv()).rgb.normalize().toConst();
      const perR2 = this.radius.mul(this.radius).reciprocal().toConst(), reach = this.radius.div(L).toConst();
      const spin = this._noiseNode.sample(vec2(uv().x, uv().y.oneMinus()).mul(this._resolution.div(textureSize(this._noiseNode, 0)))).xy.mul(2).sub(1).normalize().toConst();
      const jitter = interleavedGradientNoise(screenCoordinate.add(this._temporalOffset)).add(rand(uv().mul(2).sub(1))).toConst();
      const ao = float(0).toVar();
      Loop({ start: int(0), end: int(DIRECTIONS), type: "int", condition: "<" }, ({ i }) => {
        const angle = float(i).div(DIRECTIONS).mul(PI).toConst(), c = cos(angle).toConst(), s = sin(angle).toConst();
        const dir = vec2(spin.x.mul(c).sub(spin.y.mul(s)), spin.y.mul(c).add(spin.x.mul(s))).toConst();
        const across = normalize(cross(vec3(dir, 0), toEye)).toConst(), along = cross(across, toEye).toConst();
        // The normal laid into this slice, and its angle there.
        const raw = normal.sub(across.mul(dot(normal, across))).toConst(), len = raw.length().toConst(), n = raw.div(max(len, 0.0001)).toConst();
        const nSin = dot(n, along).toConst(), nCos = clamp(dot(n, toEye), 0, 1).toConst();
        const angleN = select(nSin.greaterThanEqual(0), float(1), float(-1)).mul(acos(nCos)).toConst();
        const start = dot(toEye, cross(n, across)).toConst(), horizon = vec2(start, start.negate()).toVar();
        const slopeStep = dir.mul(reach).toConst(), pxStep = slopeStep.mul(lens).mul(vec2(0.5, -0.5)).mul(size).toConst();
        Loop({ end: int(STEPS), type: "int", name: "j", condition: "<" }, ({ j }) => {
          const t = float(j).add(1).add(jitter).div(STEPS).toConst(), k = t.mul(t).toConst();
          for (const side of ["x", "y"]) {
            const go = (side === "x" ? k : k.negate()).toConst(), q = floor(px.add(pxStep.mul(go))).toConst(), Lq = far.load(ivec2(q)).r.toConst();
            const d = vec3(slope.add(slopeStep.mul(go)).mul(Lq).sub(at.xy), L.sub(Lq)).toConst(), d2 = dot(d, d).toConst(), h = horizon[side];
            const inside = q.x.greaterThanEqual(0).and(q.y.greaterThanEqual(0)).and(q.x.lessThan(size.x)).and(q.y.lessThan(size.y));
            If(inside.and(q.x.notEqual(here.x).or(q.y.notEqual(here.y))).and(abs(d.z).lessThan(this.thickness)), () => {
              h.assign(mix(max(h, dot(toEye, d).mul(inverseSqrt(max(d2, 1e-8)))), h, min(d2.mul(perR2), 1)));
            });
          }
        });
        const up = acos(horizon.y).mul(2).toConst(), down = acos(horizon.x).mul(-2).toConst();
        const side = a => cos(a.sub(angleN)).negate().add(nCos).add(a.mul(nSin));
        ao.addAssign(len.mul(side(up).add(side(down)).mul(0.25)));
      });
      return pow(clamp(ao.div(DIRECTIONS), 0, 1), this.scale);
    });
    this._sharedContext = builder.getSharedContext();
    this._currentSamples = this.samples.value;
    this._material.contextNode = context(this._sharedContext);
    this._material.fragmentNode = this._ao();
    this._material.needsUpdate = true;
    return this._textureNode;
  }
  dispose() { super.dispose(); this._far?.dispose(); }
}

export const occlusion = (depth, normal, camera) => new Occlusion(depth, normal, camera);
