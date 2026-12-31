// npm run cbd:rails (after cbd:streets): the railway tracks on the ground, from OpenStreetMap. Writes public/data/cbd/rails.json. Scenery.
//
//   lines  [[g, x, y, x, y, ...], ...] in local decimetres along each track's middle; g the gauge: 0 Queensland's 1.067 m,
//          1 standard 1.435 m, 2 both on one track
//
// railway=rail and light_rail ways, in use, sidings and yards with them. Left out: bridges (bridges.js draws those decks with
// their own rails), tunnels, whatever lies inside a drawn building that isn't an open roof, over the river or on a carriageway, and
// pieces under 6 m. Where a track runs is mapped; ballast, sleepers and rails are drawn by rule (src/world/tracks.js).
import fs from "fs";
import sharp from "sharp";
import { OUT, W1, H1 } from "./lidar.mjs";
import { fillRings } from "./raster.mjs";
import { readOsm, wayCoords } from "./osm.mjs";
import { AREA, toLocal } from "./area.mjs";

const osm = readOsm(new URL("../../data-raw/cbd/osm.xml", import.meta.url).pathname.slice(1));
const st = await sharp(new URL("streets.webp", OUT).pathname.slice(1)).raw().toBuffer({ resolveWithObject: true }), C = st.info.channels;
const no = new Uint8Array(W1 * H1), grid = fs.readFileSync(new URL("grid.bin", OUT)), NX = AREA.W / 5, NC = NX * (AREA.H / 5);
for (const b of JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)))) if (!b.part && !b.hidden && !b.open) fillRings(b.rings, W1, H1, 1, (i, j) => { no[j * W1 + i] = 1; });
const why = { built: 0, river: 0, road: 0, m: 0 };
const ok = (x, y) => {
  if (x < 0 || y < 0 || x >= W1 || y >= H1) return false;
  const p = Math.floor(y) * W1 + Math.floor(x);
  if (no[p]) { why.built++; return false; }
  if (grid[NC * 2 + Math.floor(y / 5) * NX + Math.floor(x / 5)] === 1) { why.river++; return false; }
  if (st.data[p * C] / 255 * 16 - 4 < -1) { why.road++; return false; }
  return true;
};
const yes = v => v && v !== "no", lines = [];
for (const w of osm.ways.values()) {
  const t = w.tags;
  if (t.railway !== "rail" && t.railway !== "light_rail" || yes(t.bridge) || yes(t.tunnel) || t.location === "underground") continue;
  const c = wayCoords(osm, w); if (!c) continue;
  const g = /1067/.test(t.gauge || "1067") ? /1435/.test(t.gauge || "") ? 2 : 0 : 1, pts = c.map(q => toLocal(q[0], q[1]));
  // Every metre along it, cut where it can't be drawn; then only the corners are kept.
  let run = [], left = 0;
  const end = () => {
    const L = (run.length - 1); if (L >= 6) {
      const keep = [run[0]]; let a = 0;
      for (let i = 1; i < run.length; i++) { let far = 0; for (let k = a + 1; k < i; k++) { const [ax, ay] = run[a], [bx, by] = run[i], n = Math.hypot(bx - ax, by - ay) || 1; far = Math.max(far, Math.abs((run[k][0] - ax) * (by - ay) - (run[k][1] - ay) * (bx - ax)) / n); } if (far > 0.04 || i - a > 60) { keep.push(run[i - 1]); a = i - 1; } }
      keep.push(run[run.length - 1]); lines.push([g, ...keep.flat().map(v => Math.round(v * 10))]); why.m += L;
    } run = [];
  };
  for (let k = 0; k < pts.length - 1; k++) {
    const [ax, ay] = pts[k], [bx, by] = pts[k + 1], L = Math.hypot(bx - ax, by - ay);
    let d = left; for (; d < L; d++) { const x = ax + (bx - ax) * d / L, y = ay + (by - ay) * d / L; if (ok(x, y)) run.push([x, y]); else end(); }
    left = d - L;
  }
  end();
}
fs.writeFileSync(new URL("rails.json", OUT), JSON.stringify({ lines }));
console.log(`${lines.length} tracks, ${(why.m / 1000).toFixed(1)} km; left out: ${why.built} m in buildings, ${why.river} m over the river, ${why.road} m on roads; ${fs.statSync(new URL("rails.json", OUT)).size} bytes`);
