// The surface solver on WebGPU compute: the same local-inertial step as solver.js, one GPU thread per face or
// cell, for the worker (or a test page) to run many steps per frame. Pure WebGPU, no three.js, no DOM.
//
// One step is five dispatches in one compute pass (WebGPU orders dispatches within a pass):
//   faces   new face flows from the old ones (θ smoothing), the water surface and friction
//   limit   a free cell's outgoing flows scaled back to what it holds (the flux limiter)
//   cont    continuity, the depth clamp, and per workgroup: the deepest free water, the river's inflow and
//           any water the clamp made (summed on the CPU after each batch, in double precision)
//   scalar  one thread: the stage (gauge record, or easing to the target), the river's slope at that stage,
//           the clock, the rain on the land, and the next step's dt from the deepest water
//   bound   the held cells set from the stage (the CBD river along its slope, or the sample's edges), and the
//           faces between two held river cells zeroed
// Face flows ping-pong between two buffers, so the smoothing reads last step's flows while this step's are
// written. Nothing leaves the GPU between steps; run(n) records n steps and read() brings the water, the face
// flows, the clock, the budget and the pipes back into S, the same fields the CPU solver keeps.
//
// The stormwater pipes run first in each step, as on the CPU (gpu-drains.js).
import { S, KIND, G, RISE, stepDt, freeMask } from "./solver.js";
import { gpuDrains } from "./gpu-drains.js";

const WG = 256;
// P: parameters, written each batch. Levels of a gauge record follow from P_REC (the stretch from the batch's
// start on, at most REC_MAX readings), then its upstream and downstream slopes when it has them (P_HASSLOPE).
const P_RAIN = 0, P_N2 = 1, P_THETA = 2, P_CFL = 3, P_TARGET = 4, P_RISE = 5, P_EDGEUP = 6, P_HASREC = 7,
  P_RECT0 = 8, P_RECSTEP = 9, P_RECN = 10, P_LIMIT = 11, P_FREEA = 12, P_ROWS = 13, P_HASSLOPE = 14, P_TABLE = 16,
  P_DON = 32, P_VALVES = 33, P_DTMAX = 34, P_REC = 40, REC_MAX = 600;
// ST: state that lives on the GPU between steps. Partial sums per workgroup start at ST_PART.
const ST_DT = 0, ST_TIME = 1, ST_STAGE = 2, ST_UP = 3, ST_DOWN = 4, ST_HMAX = 5, ST_RAIN = 6, ST_PART = 8;

// WGSL for a grid NX × NY. Flags per cell: 1 free, 2 held (a listed river cell), 4 river channel.
function shader(NX, NY, DX, listed, sloped, cellsW, facesW) {
  const N = NX * NY, NFX = (NX - 1) * NY, NFY = NX * (NY - 1);
  return /* wgsl */ `
const NX = ${NX}u; const NY = ${NY}u; const N = ${N}u; const NFX = ${NFX}u; const NFY = ${NFY}u;
const DX = ${DX.toFixed(6)}; const G = ${G}; const RISE = ${RISE};
const LISTED = ${listed}; const SLOPED = ${sloped};
const CELLS_W = ${cellsW}u; const FACES_W = ${facesW}u;

@group(0) @binding(0) var<storage, read> P: array<f32>;
@group(0) @binding(1) var<storage, read> T: array<f32>;            // ground [0, N), km from the gauge [N, 2N)
@group(0) @binding(2) var<storage, read> F: array<u32>;
@group(0) @binding(3) var<storage, read_write> H: array<f32>;
@group(0) @binding(4) var<storage, read> QO: array<f32>;           // last step's flows: x faces, then y faces
@group(0) @binding(5) var<storage, read_write> Q: array<f32>;      // this step's
@group(0) @binding(6) var<storage, read_write> ST: array<f32>;
@group(0) @binding(7) var<storage, read_write> HM: array<atomic<u32>>;

var<workgroup> sR: array<f32, ${WG}>;
var<workgroup> sM: array<f32, ${WG}>;
var<workgroup> sH: array<f32, ${WG}>;

@compute @workgroup_size(${WG}) fn faces(@builtin(global_invocation_id) g: vec3u) {
  let f = g.y * FACES_W + g.x;
  if (f >= NFX + NFY) { return; }
  let dt = ST[${ST_DT}];
  let th = P[${P_THETA}];
  let side = (1.0 - th) * 0.5;
  var a: u32; var b: u32; var q: f32;
  if (f < NFX) {
    let j = f / (NX - 1u); let i = f - j * (NX - 1u);
    a = j * NX + i; b = a + 1u;
    let l = select(f, f - 1u, i > 0u); let r = select(f, f + 1u, i < NX - 2u);
    q = th * QO[f] + side * (QO[l] + QO[r]);
  } else {
    let c = f - NFX; let j = c / NX;
    a = c; b = c + NX;
    let u = select(c, c - NX, j > 0u); let d = select(c, c + NX, j < NY - 2u);
    q = th * QO[f] + side * (QO[NFX + u] + QO[NFX + d]);
  }
  let za = T[a]; let zb = T[b]; let ea = za + H[a]; let eb = zb + H[b];
  let hf = max(ea, eb) - max(za, zb);
  if (hf <= 1e-3) { Q[f] = 0.0; return; }
  Q[f] = (q - G * hf * dt * (eb - ea) / DX) / (1.0 + G * dt * P[${P_N2}] * abs(q) / (hf * hf * pow(hf, 1.0 / 3.0)));
}

@compute @workgroup_size(${WG}) fn limit(@builtin(global_invocation_id) g: vec3u) {
  let c = g.y * CELLS_W + g.x;
  if (c >= N || (F[c] & 1u) == 0u) { return; }
  let j = c / NX; let i = c - j * NX; let fx = j * (NX - 1u) + i;
  var out = 0.0;
  if (i > 0u) { out -= min(Q[fx - 1u], 0.0); }
  if (i < NX - 1u) { out += max(Q[fx], 0.0); }
  if (j > 0u) { out -= min(Q[NFX + c - NX], 0.0); }
  if (j < NY - 1u) { out += max(Q[NFX + c], 0.0); }
  let dt = ST[${ST_DT}]; let k = dt / DX; let have = H[c] + P[${P_RAIN}] * dt;
  if (out * k <= have) { return; }
  let s = have / (out * k);
  if (i > 0u && Q[fx - 1u] < 0.0) { Q[fx - 1u] *= s; }
  if (i < NX - 1u && Q[fx] > 0.0) { Q[fx] *= s; }
  if (j > 0u && Q[NFX + c - NX] < 0.0) { Q[NFX + c - NX] *= s; }
  if (j < NY - 1u && Q[NFX + c] > 0.0) { Q[NFX + c] *= s; }
}

@compute @workgroup_size(${WG}) fn cont(@builtin(global_invocation_id) g: vec3u, @builtin(local_invocation_index) li: u32,
                                       @builtin(workgroup_id) wg: vec3u, @builtin(num_workgroups) nw: vec3u) {
  let c = g.y * CELLS_W + g.x;
  var inflow = 0.0; var made = 0.0; var deep = 0.0;
  if (c < N) {
    let j = c / NX; let i = c - j * NX; let fx = j * (NX - 1u) + i;
    var d = 0.0;
    if (i > 0u) { d += Q[fx - 1u]; }
    if (i < NX - 1u) { d -= Q[fx]; }
    if (j > 0u) { d += Q[NFX + c - NX]; }
    if (j < NY - 1u) { d -= Q[NFX + c]; }
    let dt = ST[${ST_DT}]; let k = dt / DX;
    var v = H[c] + k * d + P[${P_RAIN}] * dt;
    let fl = F[c];
    if ((fl & 1u) != 0u) { inflow = k * d; if (v < 0.0) { made = -v; } }
    v = max(v, 0.0);
    H[c] = v;
    if (!LISTED || (fl & 4u) == 0u) { deep = v; }
  }
  sR[li] = inflow; sM[li] = made; sH[li] = deep;
  workgroupBarrier();
  for (var s = ${WG / 2}u; s > 0u; s = s >> 1u) {
    if (li < s) { sR[li] += sR[li + s]; sM[li] += sM[li + s]; sH[li] = max(sH[li], sH[li + s]); }
    workgroupBarrier();
  }
  if (li == 0u) {
    let w = ${ST_PART}u + 2u * (wg.y * nw.x + wg.x);
    ST[w] += sR[0]; ST[w + 1u] += sM[0];
    if (sH[0] > 0.0) { atomicMax(&HM[0], bitcast<u32>(sH[0])); }
  }
}

// A series of the gauge record (levels, or a slope) starting at P[b], at time t.
fn series(b: u32, t: f32) -> f32 {
  let n = u32(P[${P_RECN}]);
  let x = (P[${P_RECT0}] + t) / P[${P_RECSTEP}];
  if (x <= 0.0) { return P[b]; }
  if (x >= f32(n - 1u)) { return P[b + n - 1u]; }
  let k = u32(floor(x)); let f = x - f32(k);
  return P[b + k] + (P[b + k + 1u] - P[b + k]) * f;
}

@compute @workgroup_size(1) fn scalar() {
  let dt = ST[${ST_DT}];
  var stage = ST[${ST_STAGE}];
  if (P[${P_HASREC}] > 0.5) { stage = series(${P_REC}u, ST[${ST_TIME}] + dt); }
  else { let lim = RISE * dt; stage += clamp(P[${P_TARGET}] - stage, -lim, lim); }
  ST[${ST_STAGE}] = stage;
  // The river's slope at the stage the flood had without a what-if rise (terrain.js riverProfile).
  let rows = u32(P[${P_ROWS}]);
  let s = stage - P[${P_RISE}];
  var up = 0.0; var down = 0.0;
  if (P[${P_HASSLOPE}] > 0.5) {
    // The slope the gauges up and down the reach read at this moment (solver.js recordSlope).
    let n = u32(P[${P_RECN}]);
    up = series(${P_REC}u + n, ST[${ST_TIME}] + dt); down = series(${P_REC}u + 2u * n, ST[${ST_TIME}] + dt);
  } else if (rows > 0u && s > P[${P_TABLE}]) {
    let last = ${P_TABLE}u + 3u * (rows - 1u);
    up = P[last + 1u]; down = P[last + 2u];
    for (var k = 1u; k < rows; k++) {
      let r = ${P_TABLE}u + 3u * k;
      if (s <= P[r]) {
        let f = (s - P[r - 3u]) / (P[r] - P[r - 3u]);
        up = P[r - 2u] + f * (P[r + 1u] - P[r - 2u]); down = P[r - 1u] + f * (P[r + 2u] - P[r - 1u]);
        break;
      }
    }
  }
  ST[${ST_UP}] = up; ST[${ST_DOWN}] = down;
  ST[${ST_TIME}] += dt;
  ST[${ST_RAIN}] += P[${P_RAIN}] * dt * P[${P_FREEA}];
  let hmax = max(bitcast<f32>(atomicLoad(&HM[0])), 0.3);
  atomicStore(&HM[0], 0u);
  ST[${ST_HMAX}] = hmax;
  ST[${ST_DT}] = min(3.0, P[${P_CFL}] * DX / sqrt(G * hmax));
}

@compute @workgroup_size(${WG}) fn bound(@builtin(global_invocation_id) g: vec3u) {
  let c = g.y * CELLS_W + g.x;
  if (c >= N) { return; }
  let j = c / NX; let i = c - j * NX;
  let stage = ST[${ST_STAGE}];
  if (LISTED) {
    if ((F[c] & 2u) == 0u) { return; }
    var lev = stage;
    if (SLOPED) { let d = T[N + c]; lev = stage + d * select(ST[${ST_DOWN}], ST[${ST_UP}], d > 0.0); }
    H[c] = max(0.0, lev - T[c]);
    if (i < NX - 1u && (F[c + 1u] & 2u) != 0u) { Q[j * (NX - 1u) + i] = 0.0; }
    if (j < NY - 1u && (F[c + NX] & 2u) != 0u) { Q[NFX + c] = 0.0; }
  } else if (j == 0u) {
    H[c] = max(0.0, stage + P[${P_EDGEUP}] - T[c]);
  } else if (j == NY - 1u || i == 0u || i == NX - 1u) {
    H[c] = max(0.0, stage - T[c]);
  }
}
`;
}

// Workgroups for `count` threads, spread over y past the 65,535 limit on x; returns [x, y, threads per row].
const grid = count => { const n = Math.ceil(count / WG), x = Math.min(n, 65535); return [x, Math.ceil(n / x), x * WG]; };

export async function gpuAvailable() {
  try { return !!(globalThis.navigator?.gpu && await navigator.gpu.requestAdapter()); } catch { return false; }
}

// Can the GPU take the current scene? Not a river profile it can't read (the uncertainty runs wrap it).
export const gpuEligible = () => !S.profile || !!S.profile.table;

export async function createGpuSolver() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("no WebGPU adapter");
  const device = await adapter.requestDevice({ requiredLimits: {
    maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
    maxBufferSize: adapter.limits.maxBufferSize,
    // The pipe network runs as one workgroup (gpu-drains.js): as wide a one as the adapter allows.
    maxComputeInvocationsPerWorkgroup: Math.min(1024, adapter.limits.maxComputeInvocationsPerWorkgroup),
    maxComputeWorkgroupSizeX: Math.min(1024, adapter.limits.maxComputeWorkgroupSizeX),
  } });
  let lost = false;
  device.lost.then(() => { lost = true; });

  let shape = null, B = null, pipes = null, groups = null, cur = 0, wgCells = null, wgFaces = null, nParts = 0, drains = null;
  let base = null;                                   // the ledger and clock when the batch started (CPU side)

  const buf = (size, usage) => device.createBuffer({ size: Math.max(16, Math.ceil(size / 4) * 4), usage });
  const STO = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;

  // (Re)build buffers and pipelines for the grid in S.
  function build() {
    const { NX, NY, DX } = S, N = NX * NY, NFX = (NX - 1) * NY, NFY = NX * (NY - 1);
    const listed = !!S.held, sloped = !!(S.riverKm && S.profile);
    const key = [NX, NY, DX, listed, sloped].join();
    if (shape === key) return;
    if (B) for (const b of Object.values(B)) b.destroy?.();
    drains?.destroy(); drains = null;
    wgCells = grid(N); wgFaces = grid(NFX + NFY);
    nParts = wgCells[0] * wgCells[1];
    B = {
      P: buf(4 * 2048, STO), T: buf(8 * N, STO), F: buf(4 * N, STO), H: buf(4 * N, STO),
      Q0: buf(4 * (NFX + NFY), STO), Q1: buf(4 * (NFX + NFY), STO),
      ST: buf(4 * (ST_PART + 2 * nParts), STO), HM: buf(16, STO),
      rH: buf(4 * N, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST),
      rQ: buf(4 * (NFX + NFY), GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST),
      rST: buf(4 * (ST_PART + 2 * nParts), GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST),
    };
    const module = device.createShaderModule({ code: shader(NX, NY, DX, listed, sloped, wgCells[2], wgFaces[2]) });
    const ro = { type: "read-only-storage" }, rw = { type: "storage" }, C = GPUShaderStage.COMPUTE;
    const layout = device.createBindGroupLayout({ entries: [ro, ro, ro, rw, ro, rw, rw, rw].map((buffer, binding) => ({ binding, visibility: C, buffer })) });
    const pl = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    pipes = Object.fromEntries(["faces", "limit", "cont", "scalar", "bound"].map(e =>
      [e, device.createComputePipeline({ layout: pl, compute: { module, entryPoint: e } })]));
    const bg = (qo, q) => device.createBindGroup({ layout, entries: [B.P, B.T, B.F, B.H, qo, q, B.ST, B.HM].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    groups = [bg(B.Q0, B.Q1), bg(B.Q1, B.Q0)];      // groups[cur] reads Q[cur], writes the other
    drains = gpuDrains(device, B, { P_DON, P_VALVES, P_DTMAX });
    shape = key;
  }

  // Parameters for the next batch: the rain, target, record and switches as S has them now.
  function params() {
    const p = new Float32Array(2048), r = S.record, T = S.profile?.table;
    p[P_RAIN] = S.rain; p[P_N2] = S.manning * S.manning; p[P_THETA] = S.theta; p[P_CFL] = S.cfl;
    p[P_TARGET] = S.target; p[P_RISE] = S.rise; p[P_EDGEUP] = S.edgeUp; p[P_LIMIT] = S.limit ? 1 : 0;
    p[P_FREEA] = freeCount * S.DX * S.DX;
    if (r) {
      // From the reading before the batch's start, so the series stays short whatever the record's length.
      const i0 = Math.max(0, Math.min(r.levels.length - 2, Math.floor((r.t0 + S.time) / r.step)));
      const i1 = Math.min(r.levels.length, i0 + REC_MAX), n = i1 - i0;
      p[P_HASREC] = 1; p[P_RECT0] = r.t0 + S.time - i0 * r.step; p[P_RECSTEP] = r.step; p[P_RECN] = n;
      p.set(r.levels.subarray(i0, i1), P_REC);
      if (r.up) { p[P_HASSLOPE] = 1; p.set(r.up.subarray(i0, i1), P_REC + n); p.set(r.down.subarray(i0, i1), P_REC + 2 * n); }
    }
    if (T && S.riverKm) { p[P_ROWS] = T.length; T.forEach((row, k) => p.set(row, P_TABLE + 3 * k)); }
    const D = S.drains;
    if (D) { p[P_DON] = D.on ? 1 : 0; p[P_VALVES] = D.valves ? 1 : 0; p[P_DTMAX] = D.dtMax; }
    device.queue.writeBuffer(B.P, 0, p);
  }

  let freeCount = 0;
  const api = {
    device,
    get lost() { return lost; },
    // Copy the whole state in S to the GPU: after a reset, an edit, a new scene, or a stretch on the CPU.
    upload() {
      build();
      const { NX, NY } = S, N = NX * NY, NFX = (NX - 1) * NY;
      const free = freeMask(); freeCount = 0;
      const f = new Uint32Array(N), heldSet = S.held ? new Uint8Array(N) : null;
      if (heldSet) for (const c of S.held) heldSet[c] = 1;
      for (let c = 0; c < N; c++) {
        f[c] = (free[c] ? 1 : 0) | (heldSet?.[c] ? 2 : 0) | (S.kind[c] === KIND.CHANNEL ? 4 : 0);
        freeCount += free[c];
      }
      const t = new Float32Array(2 * N); t.set(S.z); if (S.riverKm) t.set(S.riverKm, N);
      const q = new Float32Array(NFX + NX * (NY - 1)); q.set(S.qx); q.set(S.qy, NFX);
      cur = 0;
      device.queue.writeBuffer(B.T, 0, t); device.queue.writeBuffer(B.F, 0, f);
      device.queue.writeBuffer(B.H, 0, S.h); device.queue.writeBuffer(B.Q0, 0, q);
      if (S.drains) drains.upload(S.drains, S);
      api.sync();
    },
    // After a batch has been read, or after upload: the clock and budget counters start again from S.
    sync() {
      const st = new Float32Array(ST_PART + 2 * nParts);
      st[ST_DT] = stepDt(); st[ST_STAGE] = S.stage; st[ST_HMAX] = S.hmax;
      device.queue.writeBuffer(B.ST, 0, st); device.queue.writeBuffer(B.HM, 0, new Uint32Array(4));
      base = { time: S.time };
    },
    // Record and submit n steps.
    run(n) {
      params();
      const enc = device.createCommandEncoder(), pass = enc.beginComputePass(), pipesOn = !!S.drains?.on;
      for (let s = 0; s < n; s++) {
        if (pipesOn) drains.encode(pass);
        pass.setBindGroup(0, groups[cur]);
        pass.setPipeline(pipes.faces); pass.dispatchWorkgroups(wgFaces[0], wgFaces[1]);
        if (S.limit) { pass.setPipeline(pipes.limit); pass.dispatchWorkgroups(wgCells[0], wgCells[1]); }
        pass.setPipeline(pipes.cont); pass.dispatchWorkgroups(wgCells[0], wgCells[1]);
        pass.setPipeline(pipes.scalar); pass.dispatchWorkgroups(1);
        pass.setPipeline(pipes.bound); pass.dispatchWorkgroups(wgCells[0], wgCells[1]);
        cur ^= 1;
      }
      pass.end();
      device.queue.submit([enc.finish()]);
    },
    // Bring the batch back into S: depths, face flows, clock, stage, the next dt, and the budget's river,
    // rain and clamp terms. Then the GPU's counters start again.
    async read() {
      const { NX, NY } = S, N = NX * NY, NFX = (NX - 1) * NY, NQ = NFX + NX * (NY - 1);
      const enc = device.createCommandEncoder();
      enc.copyBufferToBuffer(B.H, 0, B.rH, 0, 4 * N);
      enc.copyBufferToBuffer(cur ? B.Q1 : B.Q0, 0, B.rQ, 0, 4 * NQ);
      enc.copyBufferToBuffer(B.ST, 0, B.rST, 0, 4 * (ST_PART + 2 * nParts));
      const D = S.drains;
      if (D) drains.copy(enc);
      device.queue.submit([enc.finish()]);
      await Promise.all([B.rH.mapAsync(GPUMapMode.READ), B.rQ.mapAsync(GPUMapMode.READ), B.rST.mapAsync(GPUMapMode.READ), D && drains.mapped()]);
      if (D) drains.apply(D);
      const h = new Float32Array(B.rH.getMappedRange().slice(0)), q = new Float32Array(B.rQ.getMappedRange()), st = new Float32Array(B.rST.getMappedRange());
      S.h = h; S.qx = q.slice(0, NFX); S.qy = q.slice(NFX, NQ);
      let river = 0, made = 0;
      for (let w = 0; w < nParts; w++) { river += st[ST_PART + 2 * w]; made += st[ST_PART + 2 * w + 1]; }
      S.time = base.time + st[ST_TIME]; S.stage = st[ST_STAGE]; S.hmax = st[ST_HMAX];
      S.slope = S.record?.up ? [st[ST_UP], st[ST_DOWN]] : null;
      const L = S.ledger, A = S.DX * S.DX;
      if (L && L.z === S.z) { L.river += river * A; L.rain += st[ST_RAIN]; L.created += made * A; }
      const dt = st[ST_DT];
      B.rH.unmap(); B.rQ.unmap(); B.rST.unmap();
      // Keep the GPU's own dt, stage and flows; zero only the clock and the sums.
      const z = new Float32Array(ST_PART + 2 * nParts);
      z[ST_DT] = dt; z[ST_STAGE] = S.stage; z[ST_HMAX] = S.hmax; z[ST_UP] = st[ST_UP]; z[ST_DOWN] = st[ST_DOWN];
      device.queue.writeBuffer(B.ST, 0, z);
      base = { time: S.time };
      return dt;
    },
    destroy() { if (B) for (const b of Object.values(B)) b.destroy?.(); drains?.destroy(); device.destroy(); },
  };
  return api;
}
