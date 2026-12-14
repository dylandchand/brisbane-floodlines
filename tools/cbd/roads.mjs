// Carriageway widths from OpenStreetMap road tags, shared by build.mjs (features.json, for lane markings and
// traffic) and streets.mjs (the drawn street layout), so markings and kerbs line up. Drawing only.
// Kerb to kerb = travel lanes × lane width + a gutter strip each side, plus a kerbside parking lane on minor
// two-way city streets. An explicit `width` tag wins. Returns { k: kerb-to-kerb m, t: travel width m }.
const LANE = { motorway: 3.5, trunk: 3.5, primary: 3.3, secondary: 3.3, tertiary: 3.1, busway: 3.5 };
const PARKED = new Set(["tertiary", "residential", "unclassified", "living_street"]);
export function lanesOf(t) {
  const hw = (t.highway || "").replace("_link", "");
  return Math.max(1, Math.round(+t.lanes || (hw === "service" || hw === "living_street" ? 1 : 2)));
}
export function carriageway(t) {
  const hw = (t.highway || "").replace("_link", ""), lanes = lanesOf(t);
  const oneway = t.oneway === "yes" || t.junction === "roundabout" || hw === "motorway";
  const tw = lanes * (LANE[hw] ?? 3.0);
  let k = tw + 2 * 0.4 + (PARKED.has(hw) && !oneway && lanes <= 2 ? 2 * 2.2 : 0);
  if (hw === "service") k = Math.max(k, 4.5);
  const w = parseFloat(t.width);
  if (w > 3 && w < 40) k = w;
  return { k: Math.round(k * 10) / 10, t: Math.round(Math.min(tw, k - 0.8) * 10) / 10 };
}

// Streets under a bridge. OSM marks a road that runs beneath a viaduct `covered=yes` (sometimes with a layer below
// 0), as it does a road through a building or a tunnel, but from the street it is an ordinary road with a deck over
// it: Creek Street and the Wickham Terrace underpass under the Turbot Street viaduct, Peel and Hope Streets under
// the South Brisbane rail viaduct, Roma Street. So a covered way that isn't tagged a tunnel counts as at grade when
// at least half its points lie within 9 m of a bridge way. Returns the set of such way ids; `local(lon, lat)` →
// [x, y]. Used by build.mjs (features.json roads, road cells) and streets.mjs (the drawn street layout).
export function underBridge(osm, wayCoords, local) {
  const lines = [];
  for (const w of osm.ways.values()) {
    const t = w.tags;
    if (!(t.bridge && t.bridge !== "no" && (t.highway || t.railway))) continue;
    const c = wayCoords(osm, w); if (c) lines.push(c.map(([lon, lat]) => local(lon, lat)));
  }
  const near = (x, y) => lines.some(p => {
    for (let i = 1; i < p.length; i++) {
      const [ax, ay] = p[i - 1], dx = p[i][0] - ax, dy = p[i][1] - ay, L2 = dx * dx + dy * dy || 1e-9;
      const s = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
      if (Math.hypot(ax + s * dx - x, ay + s * dy - y) < 9) return true;
    }
    return false;
  });
  const out = new Set();
  for (const w of osm.ways.values()) {
    const t = w.tags;
    if (!t.highway || (t.tunnel && t.tunnel !== "no") || (t.bridge && t.bridge !== "no") || !(t.covered === "yes" || +t.layer < 0)) continue;
    const c = wayCoords(osm, w); if (!c) continue;
    const p = c.map(([lon, lat]) => local(lon, lat));
    if (p.filter(([x, y]) => near(x, y)).length >= p.length / 2) out.add(w.id);
  }
  return out;
}
