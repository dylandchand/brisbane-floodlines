// Streams BBBike's Brisbane OpenStreetMap extract (XML, gzipped, about 1 GB unpacked: too big for osm.mjs, which
// reads a whole file) and keeps what the backdrop needs inside a box: buildings, land use, water and green areas,
// as rings in the tile's local metres (x east from the tile's west edge, y south from its north edge).
// The result is cached as backdrop/osm-areas.json beside the extract.
import fs from "fs";
import zlib from "zlib";
import readline from "readline";
import { toLocal } from "./area.mjs";

const KEEP = ["building", "landuse", "natural", "leisure", "water", "waterway", "amenity", "aeroway"];
const TAG_KEEP = new Set([...KEEP, "height", "building:levels", "name", "type", "golf"]);
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unesc = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m);
const attr = (line, k) => { const i = line.indexOf(` ${k}="`); if (i < 0) return undefined; const a = i + k.length + 3; return line.slice(a, line.indexOf('"', a)); };

// box: { west, south, east, north } in degrees.
export async function readExtract(gz, box) {
  let ids = new Float64Array(1 << 20), xy = new Float32Array(2 << 20), n = 0;
  const idx = id => { let lo = 0, hi = n - 1; while (lo <= hi) { const m = (lo + hi) >> 1, v = ids[m]; if (v === id) return m; if (v < id) lo = m + 1; else hi = m - 1; } return -1; };
  const ways = new Map(), rels = [];
  let cur = null, lines = 0, sorted = true, lastId = -1;
  const rl = readline.createInterface({ input: fs.createReadStream(gz).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  for await (const raw of rl) {
    if (++lines % 5e6 === 0) console.log(`  ${(lines / 1e6) | 0} M lines, ${n} nodes kept, ${ways.size} ways`);
    const line = raw.trimStart();
    const c1 = line.charCodeAt(1);
    if (c1 === 110 && line.startsWith("<node")) {          // n
      const lat = +attr(line, "lat"), lon = +attr(line, "lon");
      cur = line.endsWith("/>") ? null : { skip: true };
      if (lat < box.south || lat > box.north || lon < box.west || lon > box.east) continue;
      const id = +attr(line, "id");
      if (id < lastId) sorted = false;
      lastId = id;
      if (n === ids.length) { const a = new Float64Array(n * 2); a.set(ids); ids = a; const b = new Float32Array(n * 4); b.set(xy); xy = b; }
      const [x, y] = toLocal(lon, lat);
      ids[n] = id; xy[2 * n] = x; xy[2 * n + 1] = y; n++;
    } else if (c1 === 119 && line.startsWith("<way")) {    // w
      cur = { kind: "w", id: +attr(line, "id"), nds: [], tags: {}, inBox: false };
    } else if (c1 === 114 && line.startsWith("<relation")) {
      cur = { kind: "r", id: +attr(line, "id"), members: [], tags: {} };
    } else if (!cur || cur.skip) {
      if (line.startsWith("</")) cur = null;
      continue;
    } else if (line.startsWith("<nd")) {
      const k = idx(+attr(line, "ref"));
      cur.nds.push(k);
      if (k >= 0) cur.inBox = true;
    } else if (line.startsWith("<member")) {
      if (attr(line, "type") === "way") cur.members.push({ ref: +attr(line, "ref"), role: attr(line, "role") || "outer" });
    } else if (line.startsWith("<tag")) {
      const k = unesc(attr(line, "k"));
      if (TAG_KEEP.has(k)) cur.tags[k] = unesc(attr(line, "v"));
    } else if (line.startsWith("</way")) {
      if (cur.inBox) ways.set(cur.id, { nds: cur.nds, tags: KEEP.some(k => cur.tags[k]) ? cur.tags : null });
      cur = null;
    } else if (line.startsWith("</relation")) {
      if (cur.tags.type === "multipolygon" && KEEP.some(k => cur.tags[k])) rels.push(cur);
      cur = null;
    }
  }
  if (!sorted) throw new Error("the extract's nodes aren't in id order");
  console.log(`  ${n} nodes, ${ways.size} ways, ${rels.length} multipolygons in the box`);
  const coords = nds => { const out = []; for (const k of nds) { if (k < 0) return null; out.push(Math.round(xy[2 * k] * 10) / 10, Math.round(xy[2 * k + 1] * 10) / 10); } return out; };
  const areas = [];
  for (const [id, w] of ways) {
    if (!w.tags || w.nds.length < 4 || w.nds[0] !== w.nds[w.nds.length - 1]) continue;
    const c = coords(w.nds.slice(0, -1));
    if (c) areas.push({ id: "w" + id, tags: w.tags, outer: [c], inner: [] });
  }
  const rings = (r, role) => {
    const parts = r.members.filter(m => m.role === role).map(m => ways.get(m.ref)).filter(Boolean).map(w => w.nds.slice());
    const out = [];
    while (parts.length) {
      let ring = parts.shift(), grown = true;
      while (ring[0] !== ring[ring.length - 1] && grown) {
        grown = false;
        for (let k = 0; k < parts.length; k++) {
          const p = parts[k], end = ring[ring.length - 1];
          if (p[0] === end) ring = ring.concat(p.slice(1));
          else if (p[p.length - 1] === end) ring = ring.concat(p.slice(0, -1).reverse());
          else if (p[p.length - 1] === ring[0]) ring = p.concat(ring.slice(1));
          else if (p[0] === ring[0]) ring = p.slice(1).reverse().concat(ring);
          else continue;
          parts.splice(k, 1); grown = true; break;
        }
      }
      if (ring[0] !== ring[ring.length - 1]) continue;
      // Members reaching out of the box have missing nodes: keep the ring's nodes that are known (it is clipped to the
      // box later anyway), as long as most of it is there.
      const known = ring.slice(0, -1).filter(k => k >= 0);
      if (known.length >= 3 && known.length > 0.5 * (ring.length - 1)) out.push(coords(known));
    }
    return out;
  };
  for (const r of rels) {
    const outer = rings(r, "outer");
    if (outer.length) areas.push({ id: "r" + r.id, tags: r.tags, outer, inner: rings(r, "inner") });
  }
  return areas;
}
