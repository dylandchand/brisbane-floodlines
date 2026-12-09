// DEM import: read a GeoTIFF or ESRI ASCII grid, box-average it to about 160 cells across, load it into S.
// No DOM beyond the File API; the drop zone itself is wired in ui.js.
import { S } from "./solver.js";

const GEOTIFF_URL = "https://cdn.jsdelivr.net/npm/geotiff@2.1.3/dist-browser/geotiff.js";

// ESRI ASCII grid → { w, h, res, nodata, data }
export function parseAsc(txt) {
  const lines = txt.split(/\r?\n/), hd = {};
  let k = 0;
  for (; k < lines.length; k++) {
    const m = lines[k].trim().match(/^([a-zA-Z_]+)\s+(\S+)$/);
    if (!m) break;
    hd[m[1].toLowerCase()] = +m[2];
  }
  const w = hd.ncols, h = hd.nrows, res = hd.cellsize;
  if (!w || !h || !res) throw new Error("the .asc header is missing ncols, nrows or cellsize");
  const data = new Float32Array(w * h);
  let p = 0;
  for (; k < lines.length && p < data.length; k++) for (const t of lines[k].trim().split(/\s+/)) if (t !== "") data[p++] = +t;
  return { w, h, res, nodata: hd.nodata_value ?? null, data };
}

// geotiff.js is loaded only when a .tif is dropped.
function loadGeoTiffLib() {
  return new Promise((ok, no) => {
    if (window.GeoTIFF) return ok();
    const s = document.createElement("script");
    s.src = GEOTIFF_URL;
    s.onload = ok;
    s.onerror = () => no(new Error("the GeoTIFF reader could not load"));
    document.head.appendChild(s);
  });
}

async function parseTiff(buf, status) {
  status("Loading the GeoTIFF reader…");
  await loadGeoTiffLib();
  status("Decoding…");
  const tiff = await window.GeoTIFF.fromArrayBuffer(buf), img = await tiff.getImage();
  return {
    w: img.getWidth(), h: img.getHeight(), res: Math.abs(img.getResolution()[0]),
    nodata: img.getGDALNoData(), data: (await img.readRasters({ samples: [0] }))[0],
  };
}

export async function readDem(file, status = () => {}) {
  return /\.asc$/i.test(file.name) ? parseAsc(await file.text()) : parseTiff(await file.arrayBuffer(), status);
}

// Box-average to about `across` cells on the long side. Nodata becomes the maximum elevation (a wall).
export function resample({ w, h, res, nodata, data }, across = 160) {
  const s = Math.max(1, Math.max(w, h) / across);
  const NX = Math.max(8, Math.floor(w / s)), NY = Math.max(8, Math.floor(h / s)), z = new Float32Array(NX * NY);
  let max = -Infinity, min = Infinity;
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    let sum = 0, cnt = 0;
    for (let y = Math.floor(j * s); y < Math.floor((j + 1) * s); y++) for (let x = Math.floor(i * s); x < Math.floor((i + 1) * s); x++) {
      const v = data[y * w + x];
      if (Number.isFinite(v) && v !== nodata && v > -1000) { sum += v; cnt++; }
    }
    const v = cnt ? sum / cnt : NaN;
    z[j * NX + i] = v;
    if (cnt) { if (v > max) max = v; if (v < min) min = v; }
  }
  if (!Number.isFinite(max)) throw new Error("no valid elevations were found");
  for (let c = 0; c < z.length; c++) if (Number.isNaN(z[c])) z[c] = max;
  return { NX, NY, DX: res * s, z, min, max };
}

// Load a resampled grid as bare earth (no houses, no edge push). Returns the lowest edge elevation.
export function applyDem({ NX, NY, DX, z }) {
  Object.assign(S, { NX, NY, DX, z, z0: Float32Array.from(z), kind: new Uint8Array(NX * NY), houses: [], proc: false, edgeUp: 0, levKind: null, start: null, held: null, riverKm: null, profile: null, theta: 1, cfl: 0.7, scene: "dem", drains: null, record: null });
  let edgeMin = Infinity;
  for (let i = 0; i < NX; i++) edgeMin = Math.min(edgeMin, z[i], z[(NY - 1) * NX + i]);
  for (let j = 0; j < NY; j++) edgeMin = Math.min(edgeMin, z[j * NX], z[j * NX + NX - 1]);
  return edgeMin;
}
