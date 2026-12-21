// The State's Brisbane 2019 LiDAR point cloud (classified LAZ, GDA94 / MGA 56, heights AHD), ordered free from ELVIS
// (elevation.fsdf.org.au) and unpacked into data-raw/cbd/lidar/ (the 9 one-kilometre tiles E 501–503 km,
// N 6960–6962 km); flown 11 Jun–16 Aug 2019. Shared by roofs.mjs (buildings) and trees.mjs (vegetation).
import fs from "fs";
import proj4 from "proj4";
import { createLazPerf } from "laz-perf";
import { AREA } from "./area.mjs";

export const RAW = new URL("../../data-raw/cbd/", import.meta.url), OUT = new URL("../../public/data/cbd/", import.meta.url);
const LIDAR = new URL("lidar/", RAW);
export const W1 = AREA.W, H1 = AREA.H;                // 1 m squares over the tile (x east, y south)
export const CLASS = { LOW_VEG: 3, MID_VEG: 4, HIGH_VEG: 5, BUILDING: 6 };   // ASPRS

// ---- GDA94 → GDA2020: ICSM GDA2020 Technical Manual, seven parameters (coordinate frame rotation) ----
// tx, ty, tz m; rx, ry, rz arc-seconds; scale ppm. Over 2 km the shift varies by well under a millimetre, so
// one shift, worked out at the tile's centre, serves every point.
export function gda94to2020Shift(E, N) {
  const utm = "+proj=utm +zone=56 +south +ellps=GRS80 +units=m +no_defs";
  const [lon, lat] = proj4(utm, "+proj=longlat +ellps=GRS80 +no_defs", [E, N]);
  const a = 6378137, f = 1 / 298.257222101, e2 = f * (2 - f), d = Math.PI / 180;
  const ecef = (lo, la, h) => { const n = a / Math.sqrt(1 - e2 * Math.sin(la * d) ** 2); return [(n + h) * Math.cos(la * d) * Math.cos(lo * d), (n + h) * Math.cos(la * d) * Math.sin(lo * d), (n * (1 - e2) + h) * Math.sin(la * d)]; };
  const [X, Y, Z] = ecef(lon, lat, 0);
  const s = 1 - 0.009994e-6, as = Math.PI / 180 / 3600;
  const rx = -0.0394924 * as, ry = -0.0327221 * as, rz = -0.0328979 * as;
  const X2 = 0.06155 + s * (X + rz * Y - ry * Z), Y2 = -0.01087 + s * (-rz * X + Y + rx * Z), Z2 = -0.04019 + s * (ry * X - rx * Y + Z);
  // back to latitude and longitude (Bowring, plenty for metres), then to MGA
  const p = Math.hypot(X2, Y2), lo2 = Math.atan2(Y2, X2) / d;
  let la2 = Math.atan2(Z2, p * (1 - e2));
  for (let k = 0; k < 5; k++) { const n = a / Math.sqrt(1 - e2 * Math.sin(la2) ** 2); la2 = Math.atan2(Z2 + e2 * n * Math.sin(la2), p); }
  const [E2, N2] = proj4("+proj=longlat +ellps=GRS80 +no_defs", utm, [lo2, la2 / d]);
  return [E2 - E, N2 - N];
}

// ---- LAS header and points (laz-perf decodes; the header is read here) ----
function header(buf) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const minor = v.getUint8(25);
  return {
    format: v.getUint8(104) & 0x3f, length: v.getUint16(105, true),
    count: minor >= 4 ? Number(v.getBigUint64(247, true)) || v.getUint32(107, true) : v.getUint32(107, true),
    scale: [v.getFloat64(131, true), v.getFloat64(139, true), v.getFloat64(147, true)],
    offset: [v.getFloat64(155, true), v.getFloat64(163, true), v.getFloat64(171, true)],
  };
}

// The highest point per 1 m square among the given ASPRS classes (the lowest with `lowest`), moved to GDA2020 (the
// ICSM seven-parameter transformation, about 1.5 m here): a surface (NaN where there are none), cached in
// data-raw/cbd/<cache> (delete it to read the tiles again; about 2 minutes for the 9 tiles). `per` squares per metre
// (2: 0.5 m squares, W1 × 2 by H1 × 2; roofs carry about 25 points per m², so 5–6 in a 0.5 m square).
export async function surface(classes, cache, label, lowest = false, per = 1) {
  const CACHE = new URL(cache, RAW), GW = W1 * per, GH = H1 * per;
  if (fs.existsSync(CACHE)) {
    const b = fs.readFileSync(CACHE);
    return new Float32Array(b.buffer, b.byteOffset, GW * GH);
  }
  const files = fs.readdirSync(LIDAR).filter(f => /\.laz$/i.test(f));
  if (!files.length) { console.log("no .laz files in data-raw/cbd/lidar/: order the Brisbane 2019 point cloud from ELVIS"); process.exit(2); }
  const [dE, dN] = gda94to2020Shift(AREA.E0 + AREA.W / 2, AREA.N0 + AREA.H / 2);
  console.log(`GDA94 → GDA2020 here: ${dE.toFixed(3)} m east, ${dN.toFixed(3)} m north`);
  const top = new Float32Array(GW * GH).fill(NaN), want = new Uint8Array(256);
  for (const c of classes) want[c] = 1;
  const L = await createLazPerf();
  for (const f of files) {
    const t0 = performance.now();
    const buf = fs.readFileSync(new URL(f, LIDAR)), hd = header(buf);
    const ptr = L._malloc(buf.length); L.HEAPU8.set(buf, ptr);
    const zip = new L.LASZip(); zip.open(ptr, buf.length);
    const n = zip.getCount(), len = zip.getPointLength(), pp = L._malloc(len);
    const clsAt = hd.format >= 6 ? 16 : 15, clsMask = hd.format >= 6 ? 0xff : 0x1f;
    let kept = 0;
    for (let k = 0; k < n; k++) {
      zip.getPoint(pp);
      const dv = new DataView(L.HEAPU8.buffer, pp, len);   // the heap can grow, so take the view each time
      if (!want[dv.getUint8(clsAt) & clsMask]) continue;
      const E = dv.getInt32(0, true) * hd.scale[0] + hd.offset[0] + dE;
      const N = dv.getInt32(4, true) * hd.scale[1] + hd.offset[1] + dN;
      const x = Math.floor((E - AREA.E0) * per), y = Math.floor((AREA.N0 + AREA.H - N) * per);
      if (x < 0 || y < 0 || x >= GW || y >= GH) continue;
      const z = dv.getInt32(8, true) * hd.scale[2] + hd.offset[2], c = y * GW + x;
      if (lowest ? !(top[c] <= z) : !(top[c] >= z)) top[c] = z;
      kept++;
    }
    zip.delete(); L._free(pp); L._free(ptr);
    console.log(`${f}: ${(n / 1e6).toFixed(1)}M points, ${(kept / 1e6).toFixed(2)}M ${label} points in the tile, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
  }
  fs.writeFileSync(CACHE, Buffer.from(top.buffer));
  return top;
}

// The 2019 bare-earth DEM at 1 m (fetched by cbd:fetch), NaN where void.
export function ground2019() {
  const z = new Float32Array(W1 * H1).fill(NaN), n = W1 * (H1 / 2);
  ["north", "south"].forEach((k, o) => {
    const b = fs.readFileSync(new URL(`dem2019-${k}.bsq`, RAW));
    const f = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + n * 4)), m = b.subarray(n * 4);
    for (let i = 0; i < n; i++) if ((m[i >> 3] >> (7 - (i & 7))) & 1) z[o * n + i] = f[i];
  });
  return z;
}

// A 1 m surface median-filtered over 3 × 3 squares (masts, rails and stray points out), NaN where empty.
export function median3x3(src) {
  const out = new Float32Array(W1 * H1).fill(NaN), w = [];
  for (let y = 1; y < H1 - 1; y++) for (let x = 1; x < W1 - 1; x++) {
    const c = y * W1 + x; if (src[c] !== src[c]) continue;
    w.length = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const z = src[c + j * W1 + i]; if (z === z) w.push(z); }
    w.sort((a, b) => a - b); out[c] = w[w.length >> 1];
  }
  return out;
}

// Either year's bare-earth DEM at 1 m (2019 or 2014, fetched by cbd:fetch), NaN where void.
export function dem(year) {
  const z = new Float32Array(W1 * H1).fill(NaN), n = W1 * (H1 / 2);
  ["north", "south"].forEach((k, o) => {
    const b = fs.readFileSync(new URL(`dem${year}-${k}.bsq`, RAW));
    const f = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + n * 4)), m = b.subarray(n * 4);
    for (let i = 0; i < n; i++) if ((m[i >> 3] >> (7 - (i & 7))) & 1) z[o * n + i] = f[i];
  });
  return z;
}
