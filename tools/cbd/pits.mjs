// Drain inlets and covers in the street, from Brisbane City Council's stormwater network (the gullies and manholes
// cbd:fetch drains saved; CC BY 4.0). Run after cbd:streets. Writes public/data/cbd/pits.json. Scenery: the model's
// pipes are drains.json; this is only what you'd see of them at your feet.
//
//   kerb   [x, y, nx, ny, grateAlong, grateAcross, lintelBack, lintelFwd, ...]: kerb inlets (Council's gully inlets
//          on a road). The point is moved onto the kerb line as drawn (streets.webp), n points from the road to the
//          footpath. The grate (Council's INLETSIZE, else 900 × 600 mm, the long side along the kerb) lies in the
//          channel; the kerb lintel (the opening in the kerb face) runs from lintelBack behind the grate's middle to
//          lintelFwd ahead of it along the kerb (+ along is n turned a quarter left, (ny, −nx)). Council records
//          LINTELLENGTH and ORIENTATION: an extended inlet's lintel runs out to one side ("left hand" taken as the
//          side on the left looking from the road), a double one both ways, a "matching" one the grate's length.
//   field  [x, y, ux, uy, along, across, kind, ...]: field inlets, grated inlets off the road and trench gratings,
//          where Council has them; u along the grate's long side, squared to the nearest kerb within 8 m, else to
//          the CBD grid's 48.5°. kind 1 grate, 2 trench grating, 3 grated manhole.
//   lids   [x, y, a, kind, ...]: manhole covers, a their angle (radians, from local x toward y), kind 1 a round
//          cast iron lid 0.6 m across (Council's LIDTYPE CI), 2 a square concrete lid 0.9 m (others: a rule, since
//          Council's records give no lid for most).
//
// Points inside a drawn building, in the river or off the tile are left out; so are roof-water inlets (private).
import fs from "fs";
import sharp from "sharp";
import { OUT, W1, H1 } from "./lidar.mjs";
import { fillRings } from "./raster.mjs";
import { AREA } from "./area.mjs";

const RAW = new URL("../../data-raw/cbd/", import.meta.url);
const r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000;
const read = f => JSON.parse(fs.readFileSync(new URL(f, RAW))).features;
const local = ([e, n]) => [e - AREA.E0, AREA.N0 + AREA.H - n];

const st = await sharp(new URL("streets.webp", OUT).pathname.slice(1)).raw().toBuffer({ resolveWithObject: true });
const C = st.info.channels;
const at = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i >= 0 && j >= 0 && i < W1 && j < H1 ? j * W1 + i : -1; };
// The kerb's signed distance, bilinear (positive behind the kerb).
const kerb = (x, y) => {
  const fx = x - 0.5, fy = y - 0.5, i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
  const v = (a, b) => { const p = at(a + 0.5, b + 0.5); return p < 0 ? -4 : st.data[p * C] / 255 * 16 - 4; };
  return (v(i, j) * (1 - tx) + v(i + 1, j) * tx) * (1 - ty) + (v(i, j + 1) * (1 - tx) + v(i + 1, j + 1) * tx) * ty;
};
const grad = (x, y) => { const gx = kerb(x + 1, y) - kerb(x - 1, y), gy = kerb(x, y + 1) - kerb(x, y - 1), L = Math.hypot(gx, gy); return L > 0.2 ? [gx / L, gy / L] : null; };
const built = new Uint8Array(W1 * H1);
for (const b of JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)))) if (!b.part && !b.hidden) fillRings(b.rings, W1, H1, 1, (i, j) => { built[j * W1 + i] = 1; });
const grid = fs.readFileSync(new URL("grid.bin", OUT)), NXC = AREA.W / 5, NC = NXC * (AREA.H / 5);
const river = (x, y) => { const i = Math.floor(x / 5), j = Math.floor(y / 5); return i < 0 || j < 0 || i >= NXC || j >= NC / NXC ? true : grid[NC * 2 + j * NXC + i] === 1; };
const usable = (x, y) => { const p = at(x, y); return p >= 0 && !built[p] && !river(x, y); };

const size = s => { const m = /(\d+)\s*\*\s*(\d+)/.exec(s || ""); if (!m) return null; const a = +m[1] / 1000, b = +m[2] / 1000; return a > 0.2 && b > 0.2 && a < 3 && b < 3 ? [Math.max(a, b), Math.min(a, b)] : null; };
const GRID = 48.5 * Math.PI / 180;
const kerbs = [], fields = [], lids = [], stats = { kerb: 0, kerbMoved: [], kerbNone: 0, field: 0, lid: 0, round: 0, out: 0, roof: 0 };

for (const f of read("drains-gullies.geojson")) {
  const p = f.properties;
  if (p.RETIRED === "YES" || !f.geometry) continue;
  if (/ROOF/.test(p.SUBTYPECD || "")) { stats.roof++; continue; }
  let [x, y] = local(f.geometry.coordinates);
  const it = p.INLETTYPE || "";
  if (/ON ROAD/.test(it)) {
    // Onto the kerb line: march along the kerb field's gradient (at most 6 m).
    let ok = false;
    for (let k = 0; k < 6; k++) {
      const d = kerb(x, y), g = grad(x, y); if (!g) break;
      if (Math.abs(d) < 0.05) { ok = true; break; }
      x -= g[0] * d; y -= g[1] * d;
    }
    const [x0, y0] = local(f.geometry.coordinates);
    if (!ok) {
      // Where the field is flat (well out in the road, or off it) the march can't start: the nearest point within
      // 6 m on the kerb line instead.
      let best = 1e9;
      for (let dy = -6; dy <= 6; dy += 0.25) for (let dx = -6; dx <= 6; dx += 0.25) {
        const r = Math.hypot(dx, dy); if (r >= best || r > 6) continue;
        if (Math.abs(kerb(x0 + dx, y0 + dy)) < 0.12 && grad(x0 + dx, y0 + dy)) { best = r; x = x0 + dx; y = y0 + dy; ok = true; }
      }
    }
    const g = ok && grad(x, y);
    if (!g || Math.hypot(x - x0, y - y0) > 6 || at(x, y) < 0 || river(x, y)) {
      // No kerb drawn near (car parks, service lanes): a grate where Council has it, squared to the grid.
      if (usable(x0, y0)) { const [L, A] = size(p.INLETSIZE) || [0.9, 0.6]; fields.push(r2(x0), r2(y0), r3(Math.cos(GRID)), r3(Math.sin(GRID)), r2(L), r2(A), 1); stats.kerbNone++; } else stats.out++;
      continue;
    }
    const [L, A] = size(p.INLETSIZE) || [0.9, 0.6];
    const lintel = parseFloat(p.LINTELLENGTH) > 0.3 && parseFloat(p.LINTELLENGTH) < 8 ? parseFloat(p.LINTELLENGTH) : null;
    const o = p.ORIENTATION || "";
    let back = L / 2, fwd = L / 2;
    if (/DOUBLE/.test(o)) { const e = lintel ? Math.max(0, (lintel - L) / 2) : 1.2; back += e; fwd += e; }
    else if (/LEFT/.test(o)) fwd += lintel ? Math.max(0, lintel - L) : 1.5;
    else if (/RIGHT/.test(o)) back += lintel ? Math.max(0, lintel - L) : 1.5;
    else if (lintel && lintel > L) { back = fwd = lintel / 2; }
    kerbs.push(r2(x), r2(y), r3(g[0]), r3(g[1]), r2(L), r2(A), r2(back), r2(fwd));
    stats.kerb++; stats.kerbMoved.push(Math.hypot(x - x0, y - y0));
  } else {
    if (!usable(x, y)) { stats.out++; continue; }
    const [L, A] = size(p.INLETSIZE) || (/TRENCH/.test(it) ? [3, 0.3] : [0.9, 0.6]);
    // Squared to the nearest kerb within 8 m, else to the grid.
    let a = GRID;
    { const g = grad(x, y); if (g && Math.abs(kerb(x, y)) <= 8) a = Math.atan2(g[0], -g[1]); }
    const kind = /TRENCH/.test(it) ? 2 : /MANHOLE/.test(it) ? 3 : 1;
    fields.push(r2(x), r2(y), r3(Math.cos(a)), r3(Math.sin(a)), r2(L), r2(A), kind);
    stats.field++;
  }
}
for (const f of read("drains-manholes.geojson")) {
  const p = f.properties;
  if (p.RETIRED === "YES" || !f.geometry) continue;
  const [x, y] = local(f.geometry.coordinates);
  if (!usable(x, y)) { stats.out++; continue; }
  const g = grad(x, y), a = g && Math.abs(kerb(x, y)) < 10 ? Math.atan2(g[0], -g[1]) : GRID;
  const kind = /CI/.test(p.LIDTYPE || "") ? 1 : 2;
  lids.push(r2(x), r2(y), r3(a), kind);
  stats.lid++; if (kind === 1) stats.round++;
}
const out = { sources: "Brisbane City Council stormwater network (CC BY 4.0)", kerb: kerbs, field: fields, lids };
fs.writeFileSync(new URL("pits.json", OUT), JSON.stringify(out));
const mv = stats.kerbMoved.sort((a, b) => a - b);
console.log(`pits.json: ${(fs.statSync(new URL("pits.json", OUT)).size / 1024).toFixed(0)} KB`);
console.log(`kerb inlets ${stats.kerb} (moved to the kerb median ${mv[mv.length >> 1].toFixed(2)} m, p90 ${mv[Math.floor(mv.length * 0.9)].toFixed(2)}), no kerb near ${stats.kerbNone} (drawn as grates); field inlets ${stats.field}; manhole lids ${stats.lid} (${stats.round} cast iron); left out ${stats.out} (in buildings, the river or off the tile), roof-water ${stats.roof}`);
