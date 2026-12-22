// Bounced light, worked out on the graphics card in small pieces between frames (bounce.js decides what and when).
// Points in the air (probes) each send 64 rays through the city's height grid (solids.js) and note what they meet: the
// open sky, or a wall, the ground, a roof, a deck, leaves. What a ray meets sends back the light it takes: from the
// sun (a map over the tile of the height above which the sun is seen, so no second ray is needed), from the sky it can
// see, and from the surfaces round it (read from the light as last worked out, so each pass adds a bounce). A probe
// keeps the light's average and its lean toward a side (a first-order fit), which gives the light on a surface facing
// any way. Units follow three.js: a light's colour × intensity is the irradiance on a surface facing it.
//
// Two grids of probes, in one 3D texture (one texture because the ground's shader is at WebGPU's limit):
//   near  2.5 m apart, 320 m square round the walker, 16 levels from 2.5 m under the street's height to 35 m over it. Its probes stand
//         at fixed places; moving the square only works out the rows it gains, stored where the rows it lost were (it
//         wraps), so nothing already lit changes.
//   far   10 m apart over the whole tile, 12 levels 8 m apart: the streets in the distance, and the bounce for `near`.
// A probe inside a wall is moved to the nearest open air first, so a wall's surface never reads its dark inside, nor
// the light of the street behind it.
import * as THREE from "three/webgpu";
import { renderer, params } from "../render/engine.js";
import { CELL } from "./solids.js";

export const NEAR = { n: 128, ny: 16, y0: -2.5, dy: 2.5 }, FAR = { step: 4, ny: 12, y0: -4, dy: 8 };
const WORDS = 6;                          // a probe: 12 half floats: sky (average, lean), bounce colour + 1, bounce lean, base height

const WGSL = (a) => /* wgsl */`
struct Job { a: vec4u, b: vec4i, dir: vec4f, sun: vec4f, sky: vec4f, box: vec4f, mix: vec4f };
@group(0) @binding(0) var<uniform> J: Job;
@group(0) @binding(1) var<storage, read> geo: array<vec4f>;
@group(0) @binding(2) var<storage, read> col: array<u32>;
@group(0) @binding(3) var<storage, read_write> sunlit: array<vec2f>;
@group(0) @binding(4) var<storage, read> wet: array<u32>;
@group(0) @binding(5) var<storage, read_write> next: array<u32>;
@group(0) @binding(6) var atlas: texture_3d<f32>;
@group(0) @binding(7) var smp: sampler;
@group(1) @binding(0) var<storage, read> shown: array<u32>;
@group(1) @binding(1) var<storage, read> ready: array<u32>;
@group(1) @binding(2) var target_: texture_storage_3d<rgba16float, write>;
@group(1) @binding(3) var<uniform> K: Job;
const C = ${CELL}; const NX = ${a.nx}; const NZ = ${a.nz}; const X0 = ${a.x0.toFixed(2)}; const Z0 = ${a.z0.toFixed(2)};
const N = ${NEAR.n}; const NY = ${NEAR.ny}; const FX = ${a.fx}; const FZ = ${a.fz}; const FY = ${FAR.ny};
const FARS = ${a.farStart}u;             // where the far grid's probes start in the buffers
const DIM = vec3f(${a.w}, ${a.h}, ${a.d});
const PI = 3.14159265;
fn inside(i: i32, j: i32) -> bool { return i >= 0 && j >= 0 && i < NX && j < NZ; }
fn solid(g: vec4f, y: f32) -> bool { return y < g.x || y < g.y || (y > g.z && y < g.z + 1.6); }
fn low(g: vec4f) -> bool { return g.z < g.x + 8.0; }
fn rgb(v: u32) -> vec3f { let c = unpack4x8unorm(v).xyz; return c * c; }
fn cellOf(x: f32, z: f32) -> vec2i { return vec2i(floor(vec2f((x - X0) / C, (z - Z0) / C))); }

// ---- the sun over the tile: per cell, the height above which it is seen past everything solid, and the share of it that
// reaches the ground through leaves (0 under a deck) ----
@compute @workgroup_size(64) fn sunMap(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= J.a.y) { return; }
  let k = J.a.x + id.x; let i = i32(k) % NX; let j = i32(k) / NX;
  let h = max(length(J.dir.xz), 0.02); let d = J.dir.xz / h; let rise = J.dir.y / h;
  let p = vec2f((f32(i) + 0.5) * C, (f32(j) + 0.5) * C); let g0 = geo[k]; let y0 = max(g0.x, g0.y) + 0.3;
  var lit = -1000.0; var T = 1.0; var s = 2.0;
  // Low lids (awnings, canopies) shade what stands behind and under them, not the wall above: they count with the solid
  // things (lit), where a high deck shades the ground alone (T). Its own first: the ray leaves it half a cell out.
  if (low(g0) && y0 + 1.25 * rise > g0.z) { lit = g0.z + 0.3; }
  for (var n = 0; n < 150; n++) {
    let ds = select(select(6.0, 3.0, s < 120.0), 1.75, s < 40.0);
    let q = vec2i(floor((p + d * s) / C)); let up = s * rise;
    if (!inside(q.x, q.y) || up > 300.0 || s > 420.0) { break; }
    let g = geo[q.y * NX + q.x]; let y = y0 + up;
    lit = max(lit, max(g.x, g.y) - up);
    if (low(g)) { if (y > g.z - ds * rise) { lit = max(lit, g.z + 0.3 - up); } }
    else if (y > g.z - ds * rise && y < g.z + 1.6) { T = 0.0; }
    let l = unpack4x8unorm(bitcast<u32>(g.w));
    if (l.x > 0.0 && y > g.x + l.y * 63.75 - ds * rise * 0.5 && y < g.x + l.z * 63.75 + ds * rise * 0.5) { T *= exp(-l.x * ds * sqrt(1.0 + rise * rise)); }
    s += ds;
  }
  sunlit[k] = vec2f(lit, T);
}
fn sunAt(x: f32, y: f32, z: f32) -> f32 {
  let q = cellOf(x, z); if (!inside(q.x, q.y)) { return 1.0; }
  let k = q.y * NX + q.x; let s = sunlit[k];
  return smoothstep(s.x - 0.6, s.x + 0.6, y) * mix(s.y, 1.0, smoothstep(6.0, 14.0, y - geo[k].x));
}

// ---- the light as last shown, at a point on a surface facing n: the share of the sky it sees (x) and the bounce ----
fn tap(u: f32, y: f32, w: f32) -> vec4f { return textureSampleLevel(atlas, smp, vec3f(u, y, w) / DIM, 0.0); }
fn lightAt(p: vec3f, n: vec3f) -> vec4f {
  let e = min(min(p.x - J.box.x, J.box.z - p.x), min(p.z - J.box.y, J.box.w - p.z));
  var u: f32; var w: f32; var y: f32; var first: f32; var ny: f32;
  if (e > 5.0) {
    let g = (vec2f(p.x - X0, p.z - Z0) / C - 0.5) / f32(N); let f = fract(g) * f32(N);
    u = f.x + 1.5; w = f.y + 1.5; first = 0.0; ny = f32(NY);
    y = (p.y - tap(u, 2.0 * ny + 0.5, w).w - (${NEAR.y0.toFixed(1)})) / ${NEAR.dy.toFixed(1)};
  } else {
    let g = (vec2f(p.x - X0, p.z - Z0) / C) / ${FAR.step.toFixed(1)} - 0.5;
    u = clamp(g.x, 0.0, f32(FX - 1)) + 0.5; w = clamp(g.y, 0.0, f32(FZ - 1)) + 0.5; first = f32(3 * NY); ny = f32(FY);
    y = (p.y - tap(u, first + 2.0 * ny + 0.5, w).w - (${FAR.y0.toFixed(1)})) / ${FAR.dy.toFixed(1)};
  }
  y = clamp(y, 0.0, ny - 1.0) + 0.5 + first;
  let a = tap(u, y, w); let b = tap(u, y + ny, w); let d = tap(u, y + 2.0 * ny, w);
  let v = clamp(a.x + 2.0 / 3.0 * dot(a.yzw, n), 0.0, 1.0);
  return vec4f(b.rgb * PI * max(1.0 + 2.0 / 3.0 * dot(d.xyz, n), 0.0), v);
}

// ---- what a ray met, and the light it sends back ----
fn wallN(i: i32, j: i32, y: f32) -> vec2f {
  var a = vec2f(0.0);
  for (var dj = -2; dj <= 2; dj++) { for (var di = -2; di <= 2; di++) {
    if (abs(di) + abs(dj) < 2) { continue; }
    let ii = i + di; let jj = j + dj; if (!inside(ii, jj)) { continue; }
    let g = geo[jj * NX + ii]; if (y >= g.y && y >= g.x) { a += vec2f(f32(di), f32(dj)); }
  } }
  let l = length(a); return select(vec2f(0.0), a / l, l > 0.01);
}
fn surface(p: vec3f, n: vec3f, al: vec3f) -> vec3f {
  let c = max(0.0, dot(n, J.dir.xyz)); var s = 0.0;
  if (c > 0.0) { s = c * sunAt(p.x, p.y, p.z); }
  let l = lightAt(p, n); let first = J.mix.x;               // the very first pass has no light to read yet
  let v = mix(l.w, 0.5 + 0.3 * n.y, first);
  return al / PI * (s * J.sun.rgb + v * J.sky.rgb + l.rgb * (1.0 - first));
}
fn openAt(i: i32, j: i32, y: f32) -> bool { return inside(i, j) && !solid(geo[j * NX + i], y); }

@compute @workgroup_size(64) fn trace(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= J.a.y) { return; }
  let q = J.a.x + id.x; let far = J.b.z == 1; let ny = u32(J.b.w);
  let nl = select(ny, J.a.w, J.a.w > 0u);                    // levels worked out: all, or the lowest few
  let lx = i32(q % J.a.z) + J.b.x; let ky = (q / J.a.z) % nl; let lz = i32(q / (J.a.z * nl)) + J.b.y;
  // Where it stands, and where it is kept.
  var ci: vec2i; var x: f32; var z: f32; var slot: u32; var y: f32; var R: i32;
  if (far) {
    ci = vec2i(lx, lz) * ${FAR.step} + ${FAR.step / 2}; x = X0 + f32(ci.x) * C; z = Z0 + f32(ci.y) * C; R = 5;
    slot = FARS + (u32(lz) * ny + ky) * u32(FX) + u32(lx);
  } else {
    if (!inside(lx, lz)) { return; }
    ci = vec2i(lx, lz); x = X0 + (f32(lx) + 0.5) * C; z = Z0 + (f32(lz) + 0.5) * C; R = 3;
    slot = (u32(lz % N) * ny + ky) * u32(N) + u32(lx % N);
  }
  let base = bitcast<f32>(col[u32(ci.y * NX + ci.x) * 3u + 2u]);
  y = base + select(${NEAR.y0.toFixed(1)} + f32(ky) * ${NEAR.dy.toFixed(1)}, ${FAR.y0.toFixed(1)} + f32(ky) * ${FAR.dy.toFixed(1)}, far);
  let g0 = geo[ci.y * NX + ci.x]; y = max(y, g0.x + 0.4);
  var alive = true;
  if (solid(g0, y)) {
    // In a wall or a deck: to the nearest open air, up through the roof, down from the deck, or out to a side.
    var best = 1e6; var to = vec3f(x, y, z);
    if (y < g0.y) { best = g0.y + 0.4 - y; to.y = g0.y + 0.4; } else { best = y - g0.z + 0.4; to.y = g0.z - 0.4; }
    for (var dj = -R; dj <= R; dj++) { for (var di = -R; di <= R; di++) {
      let d = length(vec2f(f32(di), f32(dj))) * C;
      if (d < best && openAt(ci.x + di, ci.y + dj, y)) { best = d; to = vec3f(X0 + (f32(ci.x + di) + 0.5) * C, y, Z0 + (f32(ci.y + dj) + 0.5) * C); }
    } }
    alive = best < f32(R) * C + 1.0; x = to.x; y = to.y; z = to.z;
  }
  var v = vec4f(0.35, 0.0, 0.5, 0.0); var c = vec3f(0.0); var lean = vec3f(0.0);
  if (alive) {
    v = vec4f(0.0);
    for (var r = 0; r < 64; r++) {
      let dy = 1.0 - 2.0 * (f32(r) + 0.5) / 64.0; let rr = sqrt(1.0 - dy * dy); let an = f32(r) * 2.399963;
      let d = vec3f(rr * cos(an), dy, rr * sin(an));
      var T = 1.0; var t = C * 0.5; var L = vec3f(0.0); var leaf = vec3f(0.0); var had = false; var met = false; var before = vec2i(-1);
      for (var n = 0; n < 64; n++) {
        let ds = C * select(select(1.6, 1.0, t < 60.0), 0.6, t < 20.0);
        let p = vec3f(x, y, z) + d * t; let i = i32(floor((p.x - X0) / C)); let j = i32(floor((p.z - Z0) / C));
        if (!inside(i, j) || t > 160.0) { break; }
        let k = j * NX + i; let g = geo[k];
        if (p.y < g.x) {                                       // the ground, or floodwater over it
          let m = (j / 2) * (NX / 2) + i / 2; let isWet = ((wet[u32(m) >> 5u] >> (u32(m) & 31u)) & 1u) == 1u;
          L = surface(vec3f(p.x, g.x + 0.3, p.z), vec3f(0.0, 1.0, 0.0), select(rgb(col[k * 3 + 1]), vec3f(0.085, 0.075, 0.055), isWet)); met = true; break;
        }
        if (p.y > g.z && p.y < g.z + 1.6) {                    // a deck, from below or above
          if (d.y > 0.0) { L = 0.3 / PI * lightAt(vec3f(p.x, g.z - 0.5, p.z), vec3f(0.0, -1.0, 0.0)).rgb; } else { L = surface(vec3f(p.x, g.z + 1.9, p.z), vec3f(0.0, 1.0, 0.0), vec3f(0.3)); }
          met = true; break;
        }
        if (p.y < g.y) {
          if (p.y > g.y - C * 0.6 && d.y < -0.2) { L = surface(vec3f(p.x, g.y + 0.3, p.z), vec3f(0.0, 1.0, 0.0), vec3f(0.3)); }
          else { let w = wallN(i, j, p.y); let o = vec2f(X0 + (f32(i) + 0.5) * C, Z0 + (f32(j) + 0.5) * C) + w * C * 1.1;
            L = surface(vec3f(o.x, p.y, o.y), vec3f(w.x, 0.0, w.y), rgb(col[k * 3])); }
          met = true; break;
        }
        let l = unpack4x8unorm(bitcast<u32>(g.w));
        if (l.x > 0.0 && p.y > g.x + l.y * 63.75 && p.y < g.x + l.z * 63.75) {
          // Leaves send light on both ways (they let about as much through as they reflect), so a sunlit crown glows green.
          if (!had) { had = true; leaf = vec3f(0.13, 0.2, 0.05) / PI * (0.45 * sunAt(p.x, p.y, p.z) * J.sun.rgb + 0.6 * J.sky.rgb); }
          T *= exp(-l.x * ds);
          if (T < 0.03) { T = 0.0; break; }
        }
        t += ds;
      }
      if (!met && d.y < 0.0) { L = vec3f(0.15) / PI * (max(J.dir.y, 0.0) * J.sun.rgb + J.sky.rgb); met = true; }   // land beyond the tile
      if (!met) { v += vec4f(1.0, 3.0 * d) * T; }
      let Lr = L * T + leaf * (1.0 - T);
      c += Lr; lean += 3.0 * (Lr.r + Lr.g + Lr.b) * d;
    }
    v /= 64.0; lean /= max(c.r + c.g + c.b, 1e-6); c /= 64.0;
  }
  let o = slot * ${WORDS}u;
  next[o] = pack2x16float(v.xy); next[o + 1u] = pack2x16float(v.zw); next[o + 2u] = pack2x16float(c.rg);
  next[o + 3u] = pack2x16float(vec2f(c.b, 1.0)); next[o + 4u] = pack2x16float(lean.xy); next[o + 5u] = pack2x16float(vec2f(lean.z, base));
}

// ---- into the texture: from the light shown to the light just worked out, by K.mix.x; the near grid with one row repeated
// past its end, so the wrap filters across ----
fn put(slot: u32, at: vec3u, ny: u32) {
  let o = slot * ${WORDS}u; let t = K.mix.x;
  var a: array<vec4f, 3>;
  for (var s = 0u; s < 3u; s++) {
    let i = o + s * 2u;
    a[s] = mix(vec4f(unpack2x16float(shown[i]), unpack2x16float(shown[i + 1u])), vec4f(unpack2x16float(ready[i]), unpack2x16float(ready[i + 1u])), t);
    textureStore(target_, at + vec3u(0u, s * ny, 0u), a[s]);
  }
}
@compute @workgroup_size(4, 4, 4) fn showNear(@builtin(global_invocation_id) id: vec3u) {
  if (id.x > u32(N) || id.z > u32(N) || id.y >= u32(NY)) { return; }
  put(((id.z % u32(N)) * u32(NY) + id.y) * u32(N) + id.x % u32(N), vec3u(id.x + 1u, id.y, id.z + 1u), u32(NY));
}
@compute @workgroup_size(4, 4, 4) fn showFar(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= u32(FX) || id.z >= u32(FZ) || id.y >= u32(FY)) { return; }
  put(FARS + (id.z * u32(FY) + id.y) * u32(FX) + id.x, vec3u(id.x, id.y + 3u * u32(NY), id.z), u32(FY));
}`;

export const atlasSize = (nx, nz) => {
  const fx = nx / FAR.step, fz = nz / FAR.step;
  return { fx, fz, w: Math.max(NEAR.n + 2, fx), h: 3 * (NEAR.ny + FAR.ny), d: Math.max(NEAR.n + 2, fz) };
};

// tex: the THREE.Storage3DTexture the materials read, atlasSize big. → { sunMap, trace, show, keep, wet, stats, dispose }
export async function lightGpu(city, tex) {
  const dev = renderer.backend.device, { nx, nz, x0, z0 } = city, { fx, fz, w, h, d } = atlasSize(nx, nz);
  const nearN = NEAR.n * NEAR.n * NEAR.ny, farN = fx * fz * FAR.ny, U = GPUBufferUsage;
  renderer.initTexture(tex);
  const gpuTex = renderer.backend.get(tex).texture, view = gpuTex.createView({ dimension: "3d" });
  const buf = (size, usage, data) => { const b = dev.createBuffer({ size, usage: usage | U.COPY_DST, label: "street light" }); if (data) dev.queue.writeBuffer(b, 0, data); return b; };
  const module = dev.createShaderModule({ code: WGSL({ nx, nz, x0, z0, fx, fz, w, h, d, farStart: nearN }), label: "street light" });
  const V = GPUShaderStage.COMPUTE, st = type => ({ buffer: { type } });
  const L0 = dev.createBindGroupLayout({ entries: [{ binding: 0, visibility: V, buffer: { type: "uniform", hasDynamicOffset: true } }, { binding: 1, visibility: V, ...st("read-only-storage") }, { binding: 2, visibility: V, ...st("read-only-storage") },
    { binding: 3, visibility: V, ...st("storage") }, { binding: 4, visibility: V, ...st("read-only-storage") }, { binding: 5, visibility: V, ...st("storage") }, { binding: 6, visibility: V, texture: { viewDimension: "3d" } }, { binding: 7, visibility: V, sampler: {} }] });
  const L1 = dev.createBindGroupLayout({ entries: [{ binding: 0, visibility: V, ...st("read-only-storage") }, { binding: 1, visibility: V, ...st("read-only-storage") },
    { binding: 2, visibility: V, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "3d" } }, { binding: 3, visibility: V, buffer: { type: "uniform", hasDynamicOffset: true } }] });
  const none = dev.createBindGroupLayout({ entries: [] });
  const pipe = (entryPoint, layouts) => dev.createComputePipelineAsync({ layout: dev.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module, entryPoint }, label: "street light " + entryPoint });
  const [pSun, pTrace, pNear, pFar] = await Promise.all([pipe("sunMap", [L0]), pipe("trace", [L0]), pipe("showNear", [none, L1]), pipe("showFar", [none, L1])]);

  const SLOT = 256, SLOTS = 8, bytes = (nearN + farN) * WORDS * 4;
  const B = { job: buf(SLOT * SLOTS, U.UNIFORM), geo: buf(city.geo.byteLength, U.STORAGE, city.geo), col: buf(city.col.byteLength, U.STORAGE, city.col), sun: buf(nx * nz * 8, U.STORAGE),
    wet: buf(Math.ceil(nx * nz / 4 / 32) * 4, U.STORAGE), next: buf(bytes, U.STORAGE | U.COPY_SRC), shown: buf(bytes, U.STORAGE) };
  const smp = dev.createSampler({ magFilter: "linear", minFilter: "linear" });
  const res = b => ({ buffer: b });
  const G0 = dev.createBindGroup({ layout: L0, entries: [{ buffer: B.job, size: 112 }, res(B.geo), res(B.col), res(B.sun), res(B.wet), res(B.next)].map((r, binding) => ({ binding, resource: r })).concat([{ binding: 6, resource: view }, { binding: 7, resource: smp }]) });
  const G1 = dev.createBindGroup({ layout: L1, entries: [{ binding: 0, resource: res(B.shown) }, { binding: 1, resource: res(B.next) }, { binding: 2, resource: view }, { binding: 3, resource: { buffer: B.job, size: 112 } }] });
  const E1 = dev.createBindGroup({ layout: none, entries: [] });

  // GPU time, with ?gputime where the device has timestamps: the total so far and the latest frame's.
  const timing = params.has("gputime") && dev.features.has("timestamp-query"), stats = { ms: 0, last: 0, frames: 0, bytes: bytes * 2 + city.geo.byteLength + city.col.byteLength + nx * nz * 8 + w * h * d * 8 };
  const qs = timing ? dev.createQuerySet({ type: "timestamp", count: 2 }) : null, qb = timing ? dev.createBuffer({ size: 16, usage: U.QUERY_RESOLVE | U.COPY_SRC }) : null;

  // The frame's work: a list of jobs, submitted together before the frame is drawn.
  let list = [];
  const uni = new ArrayBuffer(SLOT * SLOTS), uf = new Float32Array(uni), uu = new Uint32Array(uni), ui = new Int32Array(uni);
  const slot = (a, b, L, box, mix) => {
    const o = list.length * SLOT / 4; uu.set(a, o); ui.set(b, o + 4);
    uf.set(L ? [...L.dir, 0] : [0, 1, 0, 0], o + 8); uf.set(L ? [...L.sun, 0] : [0, 0, 0, 0], o + 12); uf.set(L ? [...L.sky, 0] : [0, 0, 0, 0], o + 16);
    uf.set(box || [0, 0, 0, 0], o + 20); uf.set([mix, 0, 0, 0], o + 24);
    return o * 4;
  };
  const push = (pipeline, g1, off, n) => list.push({ pipeline, g1, off, n });
  return {
    stats, cells: nx * nz, farN, lost: false,
    // cells first … first + count of the sun's map
    sunMap: (first, count, L) => push(pSun, false, slot([first, count, 0, 0], [0, 0, 0, 0], L, null, 0), [Math.ceil(count / 64)]),
    // probes first … first + count of a region of the near grid ({ x, z, sx, sz } in cells, ny: its lowest levels only) or the far one (null)
    trace: (r, first, count, L, box, blank) => push(pTrace, false, slot([first, count, r ? r.sx : fx, r?.ny || 0], [r ? r.x : 0, r ? r.z : 0, r ? 0 : 1, r ? NEAR.ny : FAR.ny], L, box, blank ? 1 : 0), [Math.ceil(count / 64)]),
    // draws the light into the texture, t of the way from the light shown to the light just worked out
    show: (near, t) => push(near ? pNear : pFar, true, slot([0, 0, 0, 0], [0, 0, 0, 0], null, null, t), near ? [33, NEAR.ny / 4, 33] : [Math.ceil(fx / 4), Math.ceil(FAR.ny / 4), Math.ceil(fz / 4)]),
    // the light just worked out becomes the light shown
    keep: near => list.push({ copy: near ? [0, nearN * WORDS * 4] : [nearN * WORDS * 4, farN * WORDS * 4] }),
    wet: bits => dev.queue.writeBuffer(B.wet, 0, bits),
    submit() {
      if (!list.length) return;
      dev.queue.writeBuffer(B.job, 0, uni, 0, SLOT * list.length);
      const enc = dev.createCommandEncoder({ label: "street light" });
      let pass = null, first = timing && !qb.busy;
      for (const q of list) {
        if (q.copy) { pass?.end(); pass = null; enc.copyBufferToBuffer(B.next, q.copy[0], B.shown, q.copy[0], q.copy[1]); continue; }
        if (!pass) { pass = enc.beginComputePass(first ? { timestampWrites: { querySet: qs, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } } : undefined); if (first) first = "used"; if (first === "used") first = false, qb.used = true; }
        pass.setPipeline(q.pipeline);
        if (q.g1) { pass.setBindGroup(0, E1); pass.setBindGroup(1, G1, [q.off]); } else pass.setBindGroup(0, G0, [q.off]);
        pass.dispatchWorkgroups(...q.n);
      }
      pass?.end(); list = [];
      let rb = null;
      if (timing && qb.used) { rb = dev.createBuffer({ size: 16, usage: U.MAP_READ | U.COPY_DST }); enc.resolveQuerySet(qs, 0, 2, qb, 0); enc.copyBufferToBuffer(qb, 0, rb, 0, 16); qb.busy = true; qb.used = false; }
      dev.queue.submit([enc.finish()]);
      if (rb) rb.mapAsync(GPUMapMode.READ).then(() => { const t = new BigUint64Array(rb.getMappedRange()); stats.last = Number(t[1] - t[0]) / 1e6; stats.ms += stats.last; stats.frames++; rb.destroy(); qb.busy = false; }, () => { qb.busy = false; });
    },
    // For checks from the console: the light shown for some probes, as floats.
    async readBack(first, count) {
      const size = count * WORDS * 4, rb = dev.createBuffer({ size, usage: U.MAP_READ | U.COPY_DST }), enc = dev.createCommandEncoder();
      enc.copyBufferToBuffer(B.next, first * WORDS * 4, rb, 0, size); dev.queue.submit([enc.finish()]);
      await rb.mapAsync(GPUMapMode.READ); const o = rb.getMappedRange().slice(0); rb.destroy(); return new Uint16Array(o);
    },
    dispose() { for (const b of Object.values(B)) b.destroy(); qs?.destroy(); qb?.destroy(); },
  };
}
