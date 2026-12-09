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
