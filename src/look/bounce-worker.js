// Bounced light over the street look's block (bounce.js), worked out off the main thread. A grid of points (probes) fills the
// street air; from each, rays go out in every direction and note what they meet (the open sky, a wall, the ground, a
// roof, leaves). That part depends only on the city, so it is traced once. Then for each sun: the light each surface
// met takes from the sun (marched toward it through the same city, leaves letting some through), from the sky it can
// see and from its neighbours (three rounds), and sends on by its own colour, is gathered back at every probe.
// Each probe keeps the light's average and its lean toward a side (a first-order fit), which gives the light on a
// surface facing any way. Units follow three.js: a light's colour × intensity is the irradiance on a surface
// facing it.
let A = null;

const half = (() => {                       // float → half float
  const f = new Float32Array(1), u = new Uint32Array(f.buffer);
  return v => {
    f[0] = v; const x = u[0], s = (x >> 16) & 0x8000, e = ((x >> 23) & 255) - 112, m = x & 0x7fffff;
    if (e <= 0) return e < -10 ? s : s | (((m | 0x800000) >> (1 - e)) + 0x1000 >> 13);
    return e >= 31 ? s | 0x7bff : (s | (e << 10) | (m >> 13)) + ((m >> 12) & 1);
  };
})();

// g: { n (cells a side of the solid grid), nl (its levels), c (cell, m), x0, z0, y0; top, gnd, slab: Float32Array(n²),
//      leaf: Uint8Array(n²·nl) share of light a cell of crown stops; p: { nx, ny, nz, x0, y0, z0, dx, dy }, wall, floor, roof: Float32Array(n²·3) }
function trace(g) {
  const { n, nl, c, x0, z0, y0, top, gnd, slab, leaf, p } = g, n2 = n * n;
  const solid = (i, j, y) => { const k = j * n + i; return y < gnd[k] || y < top[k] || (y > slab[k] && y < slab[k] + 1.6); };
  const ND = 64, dirs = [];
  for (let k = 0; k < ND; k++) { const y = 1 - 2 * (k + 0.5) / ND, r = Math.sqrt(1 - y * y), a = k * 2.399963; dirs.push([r * Math.cos(a), y, r * Math.sin(a)]); }
  const np = p.nx * p.ny * p.nz, hit = new Int32Array(np * ND).fill(-1), tr = new Uint8Array(np * ND), crown = new Int32Array(np * ND).fill(-1), ok = new Uint8Array(np);
  const at = (x, y, z) => [Math.floor((x - x0) / c), Math.floor((z - z0) / c)];
  const nrm = new Map();                    // wall surface id → [nx, nz]
  const wallN = (i, j, y) => {
    let a = 0, b = 0;
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
      if (!solid(ii, jj, y)) { a += di; b += dj; }
    }
    const l = Math.hypot(a, b); return l ? [a / l, b / l] : [0, 0];
  };
  for (let q = 0, kz = 0; kz < p.nz; kz++) for (let ky = 0; ky < p.ny; ky++) for (let kx = 0; kx < p.nx; kx++, q++) {
    const X = p.x0 + kx * p.dx, Y = p.y0 + ky * p.dy, Z = p.z0 + kz * p.dx, [i0, j0] = at(X, Y, Z);
    if (i0 < 0 || j0 < 0 || i0 >= n || j0 >= n || solid(i0, j0, Y)) continue;
    ok[q] = 1;
    for (let d = 0; d < ND; d++) {
      const [ax, ay, az] = dirs[d], s = q * ND + d; let T = 1, t = c * 0.5, lastV = -1;
      for (;;) {
        const x = X + ax * t, y = Y + ay * t, z = Z + az * t, i = Math.floor((x - x0) / c), j = Math.floor((z - z0) / c);
        if (i < 0 || j < 0 || i >= n || j >= n || t > 160 || y > y0 + nl * c + 60) break;
        const k = j * n + i;
        if (y < gnd[k]) { hit[s] = k; break; }                                              // ground
        if (y > slab[k] && y < slab[k] + 1.6) { hit[s] = n2 + k; break; }                    // a deck: as a roof
        if (y < top[k]) {
          if (y > top[k] - c * 0.6 && ay < -0.2) { hit[s] = n2 + k; break; }                  // roof
          const l = Math.min(nl - 1, Math.max(0, Math.floor((y - y0) / c))), id = 2 * n2 + l * n2 + k;
          hit[s] = id; if (!nrm.has(id)) nrm.set(id, wallN(i, j, y)); break;
        }
        const l = Math.floor((y - y0) / c);
        if (l >= 0 && l < nl) {
          const v = l * n2 + k;
          if (v !== lastV && leaf[v]) { if (crown[s] < 0) crown[s] = v; T *= 1 - leaf[v] / 255; lastV = v; }
        }
        if (T < 0.03) { T = 0; break; }
        t += c * (t < 20 ? 0.6 : t < 60 ? 1 : 1.6);
      }
      tr[s] = Math.round(T * 255);
    }
  }
  A = { g, solid, ND, dirs, np, hit, tr, crown, ok, nrm };
}

function light({ dir, sun, sky, wet }) {
  const { g, solid, ND, dirs, np, hit, tr, crown, ok, nrm } = A, { n, nl, c, x0, z0, y0, top, gnd, leaf, p, wall, floor, roof } = g, n2 = n * n;
  // How much of the sun reaches a point: through the leaves, 0 behind anything solid.
  const reach = (x, y, z) => {
    let T = 1, lastV = -1;
    for (let t = c * 0.6; t < 260; t += c * (t < 40 ? 0.7 : 1.4)) {
      const px = x + dir[0] * t, py = y + dir[1] * t, pz = z + dir[2] * t, i = Math.floor((px - x0) / c), j = Math.floor((pz - z0) / c);
      if (i < 0 || j < 0 || i >= n || j >= n || py > y0 + 220) break;
      if (solid(i, j, py)) return 0;
      const l = Math.floor((py - y0) / c);
      if (l >= 0 && l < nl) { const v = l * n2 + j * n + i; if (v !== lastV && leaf[v]) { T *= 1 - leaf[v] / 255; lastV = v; if (T < 0.03) return 0; } }
    }
    return T;
  };
  const F = 12, sh = new Float32Array(np * F * 1), vis = new Float32Array(np * 4);   // sh: rgb average, then lean (x, y, z) per channel
  for (let q = 0; q < np; q++) {
    if (!ok[q]) continue;
    let v0 = 0, vx = 0, vy = 0, vz = 0;
    for (let d = 0; d < ND; d++) { const s = q * ND + d; if (hit[s] >= 0) continue; const t = tr[s] / 255, w = dirs[d]; v0 += t; vx += t * w[0]; vy += t * w[1]; vz += t * w[2]; }
    vis[q * 4] = v0 / ND; vis[q * 4 + 1] = 3 * vx / ND; vis[q * 4 + 2] = 3 * vy / ND; vis[q * 4 + 3] = 3 * vz / ND;
  }
  const probe = (x, y, z) => {              // the nearest open probe to a point in the block, else −1
    const kx = Math.round((x - p.x0) / p.dx), ky = Math.min(p.ny - 1, Math.max(0, Math.round((y - p.y0) / p.dy))), kz = Math.round((z - p.z0) / p.dx);
    if (kx < 0 || kz < 0 || kx >= p.nx || kz >= p.nz) return -1;
    for (let u = 0; u < 3; u++) { const y1 = Math.min(p.ny - 1, ky + u), q = (kz * p.ny + y1) * p.nx + kx; if (ok[q]) return q; }
    return -1;
  };
  // The surfaces and crown cells met, once each, with their light from the sun.
  const ids = new Map(), cr = new Map();
  for (let s = 0; s < hit.length; s++) { if (hit[s] >= 0 && !ids.has(hit[s])) ids.set(hit[s], null); if (crown[s] >= 0 && !cr.has(crown[s])) cr.set(crown[s], null); }
  const PI = Math.PI;
  const E = (q, nx, ny, nz, ch) => Math.max(0, PI * sh[q * F + ch] + 2 * PI / 3 * (sh[q * F + 3 + ch * 3] * nx + sh[q * F + 4 + ch * 3] * ny + sh[q * F + 5 + ch * 3] * nz));
  const V = (q, nx, ny, nz) => Math.min(1, Math.max(0, vis[q * 4] + 2 / 3 * (vis[q * 4 + 1] * nx + vis[q * 4 + 2] * ny + vis[q * 4 + 3] * nz)));
  for (const id of ids.keys()) {
    const k = id % n2, i = k % n, j = (k / n) | 0, kind = id < n2 ? 0 : id < 2 * n2 ? 1 : 2;
    let x = x0 + (i + 0.5) * c, z = z0 + (j + 0.5) * c, y, nx = 0, ny = 1, nz = 0, al;
    if (kind === 0) { y = gnd[k] + 0.3; al = floor; } else if (kind === 1) { y = Math.max(gnd[k], top[k]) + 0.3; al = roof; }
    else { const w = nrm.get(id); nx = w[0]; ny = 0; nz = w[1]; x += nx * c * 1.1; z += nz * c * 1.1; y = y0 + (((id / n2) | 0) - 2 + 0.5) * c; al = wall; }
    const cosS = Math.max(0, nx * dir[0] + ny * dir[1] + nz * dir[2]), S = cosS > 0 ? cosS * reach(x, y, z) : 0;
    const q = probe(x + nx, y + ny, z + nz), v = q < 0 ? (ny ? 0.75 : 0.35) : V(q, nx, ny, nz);
    let a0 = al[k * 3], a1 = al[k * 3 + 1], a2 = al[k * 3 + 2];
    if (kind === 0 && wet[k]) { a0 = 0.085; a1 = 0.075; a2 = 0.055; }            // silty floodwater over it
    ids.set(id, { q, n: [nx, ny, nz], e: [S * sun[0] + v * sky[0], S * sun[1] + v * sky[1], S * sun[2] + v * sky[2]], a: [a0 / PI, a1 / PI, a2 / PI], L: [0, 0, 0] });
  }
  for (const v of cr.keys()) {
    const l = (v / n2) | 0, k = v % n2, x = x0 + (k % n + 0.5) * c, z = z0 + (((k / n) | 0) + 0.5) * c, y = y0 + (l + 0.5) * c;
    const S = 0.45 * reach(x, y, z);
    // Leaves send light on both ways (they let about as much through as they reflect), so a sunlit crown glows green.
    cr.set(v, [0.13 / PI * (S * sun[0] + 0.6 * sky[0]), 0.2 / PI * (S * sun[1] + 0.6 * sky[1]), 0.05 / PI * (S * sun[2] + 0.6 * sky[2])]);
  }
  for (let round = 0; round < 3; round++) {
    for (const o of ids.values()) for (let ch = 0; ch < 3; ch++)
      o.L[ch] = o.a[ch] * (o.e[ch] + (o.q < 0 ? 0.12 * o.e[ch] : E(o.q, o.n[0], o.n[1], o.n[2], ch)));
    sh.fill(0);
    for (let q = 0; q < np; q++) {
      if (!ok[q]) continue;
      for (let d = 0; d < ND; d++) {
        const s = q * ND + d, t = tr[s] / 255, w = dirs[d], h = hit[s] >= 0 ? ids.get(hit[s]).L : null, k = crown[s] >= 0 ? cr.get(crown[s]) : null;
        if (!h && !k) continue;
        for (let ch = 0; ch < 3; ch++) {
          const L = ((h ? h[ch] * t : 0) + (k ? k[ch] * (1 - t) : 0)) / ND, o = q * F + 3 + ch * 3;
          sh[q * F + ch] += L; sh[o] += 3 * L * w[0]; sh[o + 1] += 3 * L * w[1]; sh[o + 2] += 3 * L * w[2];
        }
      }
    }
  }
  // Out: three slabs along z, each padded by one layer of its own ends: sky (average, lean), bounce colour, bounce lean.
  const { nx, ny, nz } = p, dz = nz + 2, out = new Float32Array(nx * ny * dz * 3 * 4), good = Uint8Array.from(ok);
  const S = [0, 1, 2].map(() => new Float32Array(np * 4));
  for (let q = 0; q < np; q++) {
    if (!ok[q]) continue;
    for (let e = 0; e < 4; e++) S[0][q * 4 + e] = vis[q * 4 + e];
    const r = sh[q * F], gg = sh[q * F + 1], b = sh[q * F + 2], sum = r + gg + b + 1e-6;
    S[1].set([r, gg, b, 1], q * 4);
    for (let e = 0; e < 3; e++) S[2][q * 4 + e] = (sh[q * F + 3 + e] + sh[q * F + 6 + e] + sh[q * F + 9 + e]) / sum;
  }
  // Points inside walls take their open neighbours' light, so a wall's surface isn't darkened by them.
  for (let pass = 0; pass < 3; pass++) {
    const add = [];
    for (let kz = 0, q = 0; kz < nz; kz++) for (let ky = 0; ky < ny; ky++) for (let kx = 0; kx < nx; kx++, q++) {
      if (good[q]) continue;
      const acc = new Float32Array(12); let w = 0;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) {
        const X = kx + d, Y = ky + b, Z = kz + a; if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz) continue;
        const o = (Z * ny + Y) * nx + X; if (!good[o]) continue;
        const u = 1 / (1 + Math.abs(a) + Math.abs(b) + Math.abs(d)); w += u;
        for (let s = 0; s < 3; s++) for (let e = 0; e < 4; e++) acc[s * 4 + e] += u * S[s][o * 4 + e];
      }
      if (w) add.push([q, acc.map(v => v / w)]);
    }
    for (const [q, acc] of add) { good[q] = 1; for (let s = 0; s < 3; s++) for (let e = 0; e < 4; e++) S[s][q * 4 + e] = acc[s * 4 + e]; }
  }
  const layer = nx * ny * 4;
  for (let s = 0; s < 3; s++) for (let z = 0; z < dz; z++) {
    const src = Math.min(nz - 1, Math.max(0, z - 1)) * layer;
    out.set(S[s].subarray(src, src + layer), (s * dz + z) * layer);
  }
  const hf = new Uint16Array(out.length); for (let k = 0; k < hf.length; k++) hf[k] = half(out[k]);
  return hf;
}

onmessage = ({ data }) => {
  const t0 = performance.now();
  if (data.grid) { trace(data.grid); postMessage({ traced: performance.now() - t0 }); return; }
  const out = light(data);
  postMessage({ out, ms: performance.now() - t0, id: data.id }, [out.buffer]);
};
