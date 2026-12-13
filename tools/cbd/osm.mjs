// A small reader for OpenStreetMap API XML (nodes, ways, relations) and multipolygon ring assembly.
// The API's output is regular (one element per line), so a line scanner is enough; no XML library.
import fs from "fs";

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) =>
  e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m);
const attr = (line, k) => { const m = line.match(new RegExp(`\\s${k}="([^"]*)"`)); return m ? unescape(m[1]) : undefined; };

export function readOsm(path) {
  const nodes = new Map(), ways = new Map(), rels = [], trees = [], nodeTags = new Map();
  let cur = null;
  for (const raw of fs.readFileSync(path, "utf8").split("\n")) {
    const line = raw.trim();
    if (line.startsWith("<node")) {
      const id = attr(line, "id"), lon = +attr(line, "lon"), lat = +attr(line, "lat");
      nodes.set(id, [lon, lat]);
      cur = line.endsWith("/>") ? null : { kind: "node", id, lon, lat, tags: {} };
    } else if (line.startsWith("<way")) {
      cur = { kind: "way", id: attr(line, "id"), nds: [], tags: {} };
    } else if (line.startsWith("<relation")) {
      cur = { kind: "rel", id: attr(line, "id"), members: [], tags: {} };
    } else if (line.startsWith("<nd") && cur) {
      cur.nds.push(attr(line, "ref"));
    } else if (line.startsWith("<member") && cur) {
      cur.members.push({ type: attr(line, "type"), ref: attr(line, "ref"), role: attr(line, "role") });
    } else if (line.startsWith("<tag") && cur) {
      cur.tags[attr(line, "k")] = attr(line, "v");
    } else if (line.startsWith("</node")) {
      if (cur?.tags.natural === "tree") trees.push([cur.lon, cur.lat]);
      if (cur && Object.keys(cur.tags).length) nodeTags.set(cur.id, cur.tags);
      cur = null;
    } else if (line.startsWith("</way")) {
      ways.set(cur.id, cur); cur = null;
    } else if (line.startsWith("</relation")) {
      rels.push(cur); cur = null;
    }
  }
  return { nodes, ways, rels, trees, nodeTags };
}

// Coordinates of a way, or null if any node is missing (outside what the API returned).
export function wayCoords(osm, w) {
  const out = [];
  for (const id of w.nds) { const p = osm.nodes.get(id); if (!p) return null; out.push(p); }
  return out;
}

// Join member ways of one role into closed rings by matching end nodes. Open leftovers are dropped.
export function assembleRings(osm, rel, role) {
  const parts = rel.members.filter(m => m.type === "way" && (m.role || "outer") === role)
    .map(m => osm.ways.get(m.ref)).filter(Boolean).map(w => w.nds.slice());
  const rings = [];
  while (parts.length) {
    let ring = parts.shift();
    let grown = true;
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
    const coords = wayCoords(osm, { nds: ring });
    if (coords) rings.push(coords);
  }
  return rings;
}

// Every closed area carrying tags that pass `test`: closed ways and multipolygon relations.
// Returns [{ tags, outer: [ring...], inner: [ring...], id }] with rings as [lon, lat] arrays.
export function areas(osm, test) {
  const out = [];
  for (const w of osm.ways.values()) {
    if (!test(w.tags) || w.nds.length < 4 || w.nds[0] !== w.nds[w.nds.length - 1]) continue;
    const c = wayCoords(osm, w);
    if (c) out.push({ id: "w" + w.id, tags: w.tags, outer: [c], inner: [] });
  }
  for (const r of osm.rels) {
    if (r.tags.type !== "multipolygon" || !test(r.tags)) continue;
    const outer = assembleRings(osm, r, "outer");
    if (outer.length) out.push({ id: "r" + r.id, tags: r.tags, outer, inner: assembleRings(osm, r, "inner") });
  }
  return out;
}
