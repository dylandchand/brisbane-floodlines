// The night light map's sums (nightlight.js reads the map, and says what it holds): plain arithmetic, free of the page and of three.js, so
// that night-worker.js can do them on a thread of their own while the city is built. 0.6 s of work on a fast desktop, which the first
// view by day never needed.
// The facade shader's hash (city.js), in single precision so the same bays come out lit.
const f = Math.fround, fract = x => f(x - Math.floor(x));
export function hash11(x) { const q = fract(f(f(x) * f(0.1031))); const r = f(q * f(q + f(33.33))); return fract(f(r * f(r + r))); }
export const litBay = (col, bid) => hash11(f(f(col * 11) + f(bid * f(2.3)))) >= 0.5;
// Awnings: about three in four have their downlights on (by their index in footpath.json).
export const awningLit = k => hash11(k * 7.31 + 2.9) < 0.75;
export const MAX = 2.5;                                // the brightest a texel stores (bytes are 0 … MAX)
export const LAMP_REACH = 24;                          // how far from a texel its nearest lamp is looked for (m)

export const sat = v => Math.min(1, Math.max(0, v)), sstep = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// Street lamps: illuminance from a point at height H falls as (1 + (r/H)²)^−1.5 for a bare source; a street
// lantern's optics throw it down and along, so a steeper fall (power 2.5) and a cut-off by about 1.9 H read as
// the pool under each lamp. 1.1 under a street lamp; less under the lanterns of the malls and squares (footpath.js
// plazaLamps), which stand among the street lamps there.
export const poolR = l => 1.9 * Math.max(3, l[1] - l[3]);
export function pool(l, px, pz) {
  const H = Math.max(3, l[1] - l[3]), R = 1.9 * H, r2 = ((px - l[0]) ** 2 + (pz - l[2]) ** 2) / (H * H);
  if (r2 * H * H >= R * R) return 0;
  const q = 1 + r2;
  return (1 - sstep(0.6 * R, R, Math.sqrt(r2) * H)) / (q * q * Math.sqrt(q)) * 1.1 * (l[4] ?? 1);   // q to the 2.5, several times quicker than Math.pow
}
// Fittings under bridge decks (bridges.js deckLights): broad LED floods throwing a wide, even pool under the deck
// and out past its edges, gone by about 1.7 clearances out. Into the lamps' channel.
export const deckR = l => 1.7 * Math.max(2.4, l[1] - l[3]) + 3;
export function deckPool(l, px, pz) {
  const H = Math.max(2.4, l[1] - l[3]), R = 1.7 * H + 3, r2 = ((px - l[0]) ** 2 + (pz - l[2]) ** 2) / (H * H);
  return Math.pow(1 + r2, -1.6) * (1 - sstep(0.55 * R, R, Math.sqrt(r2) * H)) * 0.85;
}
// An open flame [x, y, z, the floor under it, its reach] (the Shrine's, mainwalk/anzac.js): a small source a couple of metres up, gone by its
// reach. Into the lamps' channel too, but it is no lamp: the flood doesn't put it out and wet paving has no streak of it.
export function firePool(l, px, pz) {
  const H = l[1] - l[3], r = Math.hypot(px - l[0], pz - l[2]);
  return 2.6 * Math.pow(1 + (r / H) ** 2, -1.1) * (1 - sstep(0.55 * l[4], l[4], r));
}

// What throws light on the ground from the shops: each one's middle and reach, its light at a point, and the wall it belongs to (a point on it
// and the way it looks), so that a building without power can be left out (nightlight.js).
export function shopSources({ frontage, awnings, origin }) {
  const out = [];
  // Lit ground-storey windows: light falling out over the pavement, strongest at the glass and gone by 5.5 m, spreading
  // sideways as it goes. Shops 1, lobbies 0.6.
  for (const { ax, az, bx, bz, nx, nz, cellW, bid, power, whole } of frontage) {
    const uOf = (x, z) => -nz * x + nx * z, ua = uOf(ax, az), ub = uOf(bx, bz), lo = Math.min(ua, ub), hi = Math.max(ua, ub);
    const L = Math.hypot(bx - ax, bz - az), tx = (bx - ax) / L, tz = (bz - az) / L, dir = Math.sign(ub - ua) || 1;
    for (let c = Math.floor(lo / cellW); c * cellW < hi; c++) {
      if (!litBay(whole ? 0 : c, bid)) continue;
      const u0 = Math.max(lo, c * cellW), u1 = Math.min(hi, (c + 1) * cellW);
      if (u1 - u0 < 0.3) continue;
      // The cell's middle on the wall, and a kernel in wall coordinates (d out, s along).
      const um = (u0 + u1) / 2, sm = (um - ua) * dir, mx = ax + tx * sm, mz = az + tz * sm;
      out.push({ x: mx + nx * 2.5, z: mz + nz * 2.5, rad: (u1 - u0) / 2 + 5, wx: mx, wz: mz, nx, nz, fn: (px, pz) => {
        const d = (px - ax) * nx + (pz - az) * nz;
        if (d < -0.3) return 0;
        const s = uOf(px, pz), sw = 0.5 + 0.7 * Math.max(0, d);
        const lat = sat((s - u0 + sw / 2) / sw) * sat((u1 - s + sw / 2) / sw);
        return power * lat / (1 + (Math.max(0, d) / 1.3) ** 2) * (1 - sstep(3, 5.5, d));
      } });
    }
  }
  // Awning downlights: every 2.4 m, over the middle of the awning, at its height.
  if (awnings) awnings.forEach(([hh, x0, y0, x1, y1, nx, ny, depth], k) => {
    if (!awningLit(k)) return;
    const L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(L / 2.4)), H = Math.max(2.5, hh);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, x = x0 + (x1 - x0) * t + nx * depth * 0.5 - origin[0], z = y0 + (y1 - y0) * t + ny * depth * 0.5 - origin[1];
      out.push({ x, z, rad: 2.2 * H, wx: x - nx * depth * 0.5, wz: z - ny * depth * 0.5, nx, nz: ny,
        fn: (px, pz) => { const r2 = ((px - x) ** 2 + (pz - z) ** 2) / (H * H); return Math.pow(1 + r2, -1.5) * (1 - sstep(1.6 * H, 2.2 * H, Math.sqrt(r2) * H)) * 0.55; } });
    }
  });
  return out;
}

// The whole map: NX × NZ texels of res metres from (x0, z0), as RGBA bytes. The lists are buildNightLight's (nightlight.js).
export function nightSum({ res, NX, NZ, x0, z0, lamps, deckLights, fires, frontage, awnings, origin }) {
  const acc = [new Float32Array(NX * NZ), new Float32Array(NX * NZ)], data = new Uint8Array(NX * NZ * 4);
  // Add light into a channel: a kernel over texels within radius rad of (x, z) world.
  const splat = (ch, x, z, rad, fn) => {
    const i0 = Math.max(0, Math.floor((x - rad - x0) / res)), i1 = Math.min(NX - 1, Math.ceil((x + rad - x0) / res));
    const j0 = Math.max(0, Math.floor((z - rad - z0) / res)), j1 = Math.min(NZ - 1, Math.ceil((z + rad - z0) / res));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = x0 + (i + 0.5) * res, pz = z0 + (j + 0.5) * res, v = fn(px, pz);
      if (v > 0) acc[ch][j * NX + i] += v;
    }
  };
  for (const l of lamps) splat(1, l[0], l[2], poolR(l), (px, pz) => pool(l, px, pz));
  for (const l of deckLights) splat(1, l[0], l[2], deckR(l), (px, pz) => deckPool(l, px, pz));
  for (const l of fires) splat(1, l[0], l[2], l[4], (px, pz) => firePool(l, px, pz));
  for (const q of shopSources({ frontage, awnings, origin })) splat(0, q.x, q.z, q.rad, q.fn);
  for (let k = 0; k < NX * NZ; k++) {
    data[k * 4] = Math.min(255, Math.round(acc[0][k] / MAX * 255));
    data[k * 4 + 1] = Math.min(255, Math.round(acc[1][k] / MAX * 255));
  }
  // The nearest lamp: offsets stored 1 … 255 (128 = none away); 0 in B means no lamp within reach.
  const best = new Float32Array(NX * NZ).fill(Infinity);
  for (const [x, , z] of lamps) {
    const i0 = Math.max(0, Math.floor((x - LAMP_REACH - x0) / res)), i1 = Math.min(NX - 1, Math.floor((x + LAMP_REACH - x0) / res));
    const j0 = Math.max(0, Math.floor((z - LAMP_REACH - z0) / res)), j1 = Math.min(NZ - 1, Math.floor((z + LAMP_REACH - z0) / res));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = x - (x0 + (i + 0.5) * res), dz = z - (z0 + (j + 0.5) * res), r2 = dx * dx + dz * dz, k = j * NX + i;
      if (r2 > LAMP_REACH * LAMP_REACH || r2 >= best[k]) continue;
      best[k] = r2;
      data[k * 4 + 2] = Math.round(dx / LAMP_REACH * 127) + 128;
      data[k * 4 + 3] = Math.round(dz / LAMP_REACH * 127) + 128;
    }
  }
  return data;
}
