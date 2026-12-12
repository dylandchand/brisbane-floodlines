// The stormwater pipes (drains.js) on WebGPU compute, run by gpu.js inside each surface step, before the face
// flows, as stepDrains() runs inside step() on the CPU. Same equations, same order:
//   pipes    one thread per pipe: the flow from the levels at its two ends (an outlet's level is the river beside
//            it, never below its floor), friction, and the valves (out only)
//   nodes    one thread per node: the sum of its pipes' flows into its stored volume, read back to a level through
//            its volume table; an outlet passes its share to the river instead
//   gullies  one thread per street cell with drains in it, taking them in node order (43 cells hold more than
//            one), trading water between the cell and each pit
// The network is small (2,672 pipes, 2,738 nodes), so a whole surface step of it runs as one dispatch of one
// workgroup: its threads share out the pipes, then the nodes, then the street cells, with barriers between,
// for ns = ⌈dt / dtMax⌉ sub-steps as on the CPU, dt from the GPU's own clock. (Three dispatches per sub-step,
// recorded for the most sub-steps a step could need, cost 0.3–0.5 ms a step in launches alone.) Totals (river,
// clamp losses, in from and out to the street) accumulate per node or per cell over a batch and are summed on
// the CPU in double precision.
// Pure WebGPU, no DOM.
import { G } from "./solver.js";
import { PIPE_N, LMIN, CW, CO, TYPE, DH } from "./drains.js";


// Static network data in one u32 array (floats stored as their bits), with the offset of each field.
function pack(D, S) {
  const { nn, np } = D;
  // Street cells holding drains, each with its drains in node order.
  const byCell = new Map();
  for (let n = 0; n < nn; n++) { const c = D.inCell[n]; if (c >= 0) (byCell.get(c) || byCell.set(c, []).get(c)).push(n); }
  const cells = [...byCell.keys()], ng = cells.length;
  // Pipes meeting each node: 2k for the pipe's a end, 2k + 1 for its b end.
  const deg = new Uint32Array(nn + 1);
  for (let k = 0; k < np; k++) { deg[D.a[k] + 1]++; deg[D.b[k] + 1]++; }
  for (let n = 0; n < nn; n++) deg[n + 1] += deg[n];
  const fill = deg.slice(0, nn), csr = new Uint32Array(2 * np);
  for (let k = 0; k < np; k++) { csr[fill[D.a[k]]++] = 2 * k; csr[fill[D.b[k]]++] = 2 * k + 1; }
  const fields = [
    ["floor", nn, "f", D.floor], ["pit", nn, "f", D.pit], ["type", nn, "u", D.type], ["valve", nn, "u", D.valve],
    ["river", nn, "u", Uint32Array.from(D.river, v => Math.max(0, v))], ["tOff", nn + 1, "u", D.tOff],
    ["weir", nn, "f", D.weir], ["orifice", nn, "f", D.orifice], ["csrOff", nn + 1, "u", deg], ["csr", 2 * np, "u", csr],
    ["a", np, "u", D.a], ["b", np, "u", D.b], ["d", np, "f", D.d], ["w", np, "f", D.w], ["len", np, "f", D.len],
    ["ia", np, "f", D.ia], ["ib", np, "f", D.ib],
    ["gCell", ng, "u", Uint32Array.from(cells)], ["gOff", ng + 1, "u", null], ["gNode", 0, "u", null],
    ["table", D.table.length, "f", D.table],
  ];
  const gOff = new Uint32Array(ng + 1), gNode = [];
  cells.forEach((c, g) => { gOff[g] = gNode.length; gNode.push(...byCell.get(c)); }); gOff[ng] = gNode.length;
  fields.find(f => f[0] === "gOff")[3] = gOff;
  const gn = fields.find(f => f[0] === "gNode"); gn[1] = gNode.length; gn[3] = Uint32Array.from(gNode);
  const O = {}; let off = 0;
  for (const [name, len] of fields) { O[name] = off; off += len; }
  const buf = new ArrayBuffer(4 * off), u = new Uint32Array(buf), f = new Float32Array(buf);
  for (const [name, , t, src] of fields) (t === "f" ? f : u).set(src, O[name]);
  return { u, O, ng, size: off };
}

function shader(D, S, O, ng, WG) {
  const { nn, np } = D, c = (k, v) => `const ${k} = ${v}u;`;
  return /* wgsl */ `
${Object.entries(O).map(([k, v]) => c(`O_${k}`, v)).join("\n")}
const NN = ${nn}u; const NP = ${np}u; const NG = ${ng}u; const N = ${S.NX * S.NY}u;
const CELLA = ${(S.DX * S.DX).toFixed(6)}; const G = ${G}; const DH = ${DH}; const PN2 = ${PIPE_N * PIPE_N};
const LMIN = ${LMIN.toFixed(1)}; const CW = ${CW}; const CO = ${CO}; const PI = 3.14159265358979;
const OUTLET = ${TYPE.OUTLET}u;
const Q0 = 0u; const V0 = NP; const H0 = NP + NN; const AR = NP + 2u * NN; const AL = NP + 3u * NN; const AF = NP + 4u * NN; const AT = AF + NG;

@group(0) @binding(0) var<storage, read> P: array<f32>;
@group(0) @binding(1) var<storage, read> T: array<f32>;
@group(0) @binding(2) var<storage, read_write> H: array<f32>;
@group(0) @binding(3) var<storage, read> ST: array<f32>;
@group(0) @binding(4) var<storage, read> DN: array<u32>;
@group(0) @binding(5) var<storage, read_write> DS: array<f32>;

fn fl(i: u32) -> f32 { return bitcast<f32>(DN[i]); }
fn areaPerim(y: f32, d: f32, w: f32) -> vec2f {
  if (y <= 0.0) { return vec2f(0.0, 0.0); }
  if (w > 0.0) { let yy = min(y, d); return vec2f(w * yy, select(2.0 * (w + d), w + 2.0 * yy, y < d)); }
  if (y >= d) { return vec2f(PI * d * d / 4.0, PI * d); }
  let th = 2.0 * acos(1.0 - 2.0 * y / d);
  return vec2f(d * d * (th - sin(th)) / 8.0, d * th / 2.0);
}
fn level(n: u32) -> f32 {                      // a node's level; an outlet stands at the river beside it
  if (DN[O_type + n] == OUTLET) { let c = DN[O_river + n]; return max(T[c] + H[c], fl(O_floor + n)); }
  return DS[H0 + n];
}
fn levelOf(n: u32, v: f32) -> f32 {
  let lo0 = DN[O_tOff + n]; let hi0 = DN[O_tOff + n + 1u] - 1u; let f0 = fl(O_floor + n);
  if (v <= 0.0) { return f0; }
  let top = fl(O_table + hi0);
  if (v >= top) { return f0 + f32(hi0 - lo0) * DH + (v - top) / fl(O_pit + n); }
  var lo = lo0; var hi = hi0;
  loop { if (hi - lo <= 1u) { break; } let m = (lo + hi) >> 1u; if (fl(O_table + m) <= v) { lo = m; } else { hi = m; } }
  let tl = fl(O_table + lo); let th = fl(O_table + hi);
  var span = th - tl; if (span == 0.0) { span = 1.0; }
  return f0 + (f32(lo - lo0) + (v - tl) / span) * DH;
}

fn pipe(k: u32, dts: f32) {
  let a = DN[O_a + k]; let b = DN[O_b + k];
  let ha = level(a); let hb = level(b);
  let y = max(ha, hb) - max(fl(O_ia + k), fl(O_ib + k));
  if (y <= 1e-3) { DS[Q0 + k] = 0.0; return; }
  let ap = areaPerim(y, fl(O_d + k), fl(O_w + k));
  let R = ap.x / ap.y; let L = max(fl(O_len + k), LMIN); let q = DS[Q0 + k];
  var qn = (q - G * ap.x * dts * (hb - ha) / L) / (1.0 + G * dts * PN2 * abs(q) / (pow(R, 4.0 / 3.0) * ap.x));
  if (P[${"P_VALVES"}] > 0.5 && ((DN[O_valve + b] != 0u && qn < 0.0) || (DN[O_valve + a] != 0u && qn > 0.0))) { qn = 0.0; }
  DS[Q0 + k] = qn;
}

fn node(n: u32, dts: f32) {
  var dv = 0.0;
  for (var e = DN[O_csrOff + n]; e < DN[O_csrOff + n + 1u]; e++) {
    let x = DN[O_csr + e]; let q = DS[Q0 + (x >> 1u)] * dts;
    if ((x & 1u) == 1u) { dv += q; } else { dv -= q; }
  }
  if (DN[O_type + n] == OUTLET) { DS[AR + n] += dv; DS[H0 + n] = level(n); return; }
  var v = DS[V0 + n] + dv;
  if (v < 0.0) { DS[AL + n] -= v; v = 0.0; }
  DS[V0 + n] = v; DS[H0 + n] = levelOf(n, v);
}

fn gully(gi: u32, dts: f32) {
  let c = DN[O_gCell + gi]; let zc = T[c];
  for (var e = DN[O_gOff + gi]; e < DN[O_gOff + gi + 1u]; e++) {
    let n = DN[O_gNode + e];
    let hc = H[c]; let eta = zc + hc; let hn = DS[H0 + n]; let pit = fl(O_pit + n);
    let orif = fl(O_orifice + n);
    var vol = 0.0;
    if (hn > eta + 1e-4 && hn > zc) {                                   // surcharge: out onto the street
      let head = hn - eta; let eq = head / (1.0 / pit + 1.0 / CELLA);
      vol = -min(min(CO * orif * sqrt(2.0 * G * head) * dts, 0.5 * eq), DS[V0 + n]);
    } else if (hc > 1e-3) {                                             // street water into the inlet
      let dd = eta - max(hn, zc);
      if (dd > 1e-4) {
        var q = min(CW * fl(O_weir + n) * pow(dd, 1.5), CO * orif * sqrt(2.0 * G * dd)) * dts;
        if (hn > zc) { q = min(q, 0.5 * (eta - hn) / (1.0 / pit + 1.0 / CELLA)); }
        vol = min(q, 0.25 * hc * CELLA);
      }
    }
    if (vol != 0.0) {
      H[c] = hc - vol / CELLA;
      let v = DS[V0 + n] + vol; DS[V0 + n] = v; DS[H0 + n] = levelOf(n, v);
      if (vol > 0.0) { DS[AF + gi] += vol; } else { DS[AT + gi] -= vol; }
    }
  }
}

@compute @workgroup_size(${WG}) fn network(@builtin(local_invocation_index) li: u32) {
  if (P[${"P_DON"}] < 0.5) { return; }
  let dt = ST[0];
  let ns = max(1u, u32(ceil(dt / P[${"P_DTMAX"}] - 1e-6)));
  let dts = dt / f32(ns);
  for (var s = 0u; s < ns; s++) {
    for (var k = li; k < NP; k += ${WG}u) { pipe(k, dts); }
    storageBarrier();
    for (var n = li; n < NN; n += ${WG}u) { node(n, dts); }
    storageBarrier();
    for (var gi = li; gi < NG; gi += ${WG}u) { gully(gi, dts); }
    storageBarrier();
  }
}
`;
}

// The pipes' part of the GPU solver. `B` holds gpu.js's shared buffers (P, T, H, ST); `P_` its parameter slots.
export function gpuDrains(device, B, P_) {
  let For = null, DN = null, DS = null, rDS = null, pipe = null, group = null, ng = 0;
  const STO = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const dsLen = D => D.np + 4 * D.nn + 2 * ng;

  function build(D, S) {
    const key = D;
    if (For === key && group) return;
    for (const b of [DN, DS, rDS]) b?.destroy();
    const pk = pack(D, S); ng = pk.ng;
    DN = device.createBuffer({ size: 4 * pk.size, usage: STO }); device.queue.writeBuffer(DN, 0, pk.u);
    DS = device.createBuffer({ size: 4 * dsLen(D), usage: STO });
    rDS = device.createBuffer({ size: 4 * dsLen(D), usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const WG = Math.min(1024, device.limits.maxComputeInvocationsPerWorkgroup, device.limits.maxComputeWorkgroupSizeX);
    let code = shader(D, S, pk.O, ng, WG);
    for (const [k, v] of Object.entries(P_)) code = code.replaceAll(`P[${k}]`, `P[${v}]`);
    const module = device.createShaderModule({ code });
    const ro = { type: "read-only-storage" }, rw = { type: "storage" }, C = GPUShaderStage.COMPUTE;
    const layout = device.createBindGroupLayout({ entries: [ro, ro, rw, ro, ro, rw].map((buffer, binding) => ({ binding, visibility: C, buffer })) });
    pipe = device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint: "network" } });
    group = device.createBindGroup({ layout, entries: [B.P, B.T, B.H, B.ST, DN, DS].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    For = key;
  }

  return {
    // The pipes' flows, volumes and levels from D; the batch's totals start at zero.
    upload(D, S) {
      build(D, S);
      const ds = new Float32Array(dsLen(D));
      ds.set(D.Q, 0); ds.set(D.V, D.np); ds.set(D.H, D.np + D.nn);
      device.queue.writeBuffer(DS, 0, ds);
    },
    // Record this step's network (before the surface's face flows).
    encode(pass) { pass.setBindGroup(0, group); pass.setPipeline(pipe); pass.dispatchWorkgroups(1); },
    copy(enc) { enc.copyBufferToBuffer(DS, 0, rDS, 0, 4 * dsLen(For)); },
    mapped: () => rDS.mapAsync(GPUMapMode.READ),
    // Back into D: flows, volumes, levels, and the batch's totals added to D's; then the GPU's totals are zeroed.
    apply(D) {
      const ds = new Float32Array(rDS.getMappedRange()), { nn, np } = D;
      for (let k = 0; k < np; k++) D.Q[k] = ds[k];
      for (let n = 0; n < nn; n++) { D.V[n] = ds[np + n]; D.H[n] = ds[np + nn + n]; }
      let river = 0, lost = 0, from = 0, to = 0;
      for (let n = 0; n < nn; n++) { river += ds[np + 2 * nn + n]; lost += ds[np + 3 * nn + n]; }
      for (let g = 0; g < ng; g++) { from += ds[np + 4 * nn + g]; to += ds[np + 4 * nn + ng + g]; }
      D.toRiver += river; D.lost += lost; D.fromSurface += from; D.toSurface += to;
      rDS.unmap();
      device.queue.writeBuffer(DS, 4 * (np + 2 * nn), new Float32Array(2 * nn + 2 * ng));
    },
    destroy() { for (const b of [DN, DS, rDS]) b?.destroy(); },
  };
}
