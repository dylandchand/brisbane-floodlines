// The Riverside Expressway (built from late 1968, opened 22 July 1976: State Library of Queensland; Wikipedia), the
// elevated motorway along the city's river bank from North Quay round to the Captain Cook Bridge, much of it standing
// in the river's edge. Drawn under the decks bridges.js lays along OpenStreetMap's carriageways ("Riverside
// Expressway", "Pacific Motorway"), leaving the Captain Cook Bridge's own spans to captaincook.js. Published: little
// about its structure beyond steel pot bearings carrying the deck to its supports (replaced in 2013; Queensland
// Government statement). Not published, so a guess, as a concrete viaduct of its time: precast girders under the deck
// (one per 2.6 m of width, 1 m deep under the slab), a crosshead on round columns every 30 m (two under a carriageway
// of two lanes, three under a wider one), standing on the bank or in the river, and lamp posts every 45 m along the
// left edge; every colour (weathered concrete). The deck's line and height are OSM's and the 2019 LiDAR's. Scenery:
// the flood model never sees it.
import { C, beam, member, strip, along } from "../bridgekit.js";
import { feet } from "./piers.js";

const GIRDER = C("#a7a297"), HEAD = C("#a19c91"), COLUMN = C("#aaa599"), POLE = C("#8e959a"), LAMP = C("#d8d6cc");
const THICK = 1.4;                                     // the deck slab bridges.js draws, top to soffit
const SPAN = 30, GD = 1.0, STEP = 5;                   // bent spacing, girder depth, station spacing (m)

export const match = names => names.has("Riverside Expressway") || names.has("Pacific Motorway");

// The Captain Cook Bridge's axis (captaincook.js): its spans are drawn there.
const N_END = [1140, 1738], S_END = [1456, 2194];
const AX = S_END[0] - N_END[0], AY = S_END[1] - N_END[1], AL = Math.hypot(AX, AY);
const onCaptainCook = (x, y) => {
  const vx = x - N_END[0], vy = y - N_END[1], t = (vx * AX + vy * AY) / AL, n = (-vx * AY + vy * AX) / AL;
  return Math.abs(n) < 25 && t > -40 && t < AL + 40;
};

export function build({ segs, all, ox, oz, hx, hz, groundY }) {
  const parts = [], clear = [];
  const foot = feet("riverside");
  // Another deck under a column (a lower carriageway, a ramp, a riverwalk): the column would stand in it, so it goes.
  const decksAt = (g0, x, y, top) => (all || segs).some(o => o !== g0 && o.xs.some((ox2, k) =>
    o.Y[k] < top - 1 && Math.hypot(ox2 - x, o.ys[k] - y) < o.hw[k] + 1.5));
  for (const g of segs) {
    if (g.kind !== "road") continue;
    const A = along(g, ox, oz);
    // Stations where the deck stands clear (soffit 3 m over the ground), inside the tile, off the Captain Cook.
    const ok = P => Math.abs(P.wx) <= hx && Math.abs(P.wz) <= hz && !onCaptainCook(P.x, P.y)
      && P.Y - THICK - groundY(P.x, P.y) > 3;
    const runs = []; let run = null;
    for (let q = 0; q <= A.len; q = Math.min(A.len, q + STEP)) {
      const P = A.at(q);
      if (ok(P)) { (run ||= []).push(P); clear.push([P.x, P.y, P.h + 1.5]); } else if (run) { runs.push(run); run = null; }
      if (q >= A.len) break;
    }
    if (run) runs.push(run);
    for (const R of runs) {
      if (R.length < 2) continue;
      const h = R[0].h, n = Math.max(3, Math.round((2 * h) / 2.6));
      // Girders: left, bottom and right faces swept along the run.
      for (let i = 0; i < n; i++) {
        const o = -h + 0.6 + (2 * h - 1.2) * i / (n - 1);
        const row = (off, dy) => R.map(P => A.side(P, 1, off, P.Y - THICK + dy));
        const lt = row(o + 0.25, 0), lb = row(o + 0.25, -GD), rb = row(o - 0.25, -GD), rt = row(o - 0.25, 0);
        parts.push(strip(lt, lb, GIRDER), strip(lb, rb, GIRDER), strip(rb, rt, GIRDER));
      }
      // Bents every SPAN along the run, from the middle of the run outward so short runs get one.
      const L = (R.length - 1) * STEP;
      const cols = 2 * h >= 12 ? [-(h - 2.2), 0, h - 2.2] : [-(h - 2), h - 2];
      for (let d = (L % SPAN) / 2; d <= L + 0.01; d += SPAN) {
        const P = R[Math.min(R.length - 1, Math.round(d / STEP))];
        const top = P.Y - THICK - GD, hd = 1.3;
        parts.push(beam(A.side(P, 1, h - 0.4, top - hd / 2), A.side(P, -1, h - 0.4, top - hd / 2), 1.8, hd, HEAD));
        for (const o of cols) {
          const [x, , z] = A.side(P, 1, o, 0), bed = groundY(x + ox, z + oz) - 0.5;
          if (top - hd - bed < 1 || decksAt(g, x + ox, z + oz, top - hd)) continue;
          parts.push(member([x, bed, z], [x, top - hd + 0.05, z], 0.75, 0.75, COLUMN, 12)); foot(x, z, 1, 0, 1.5, 1.5, 12);
        }
      }
      // Lamp posts on the left edge, on the parapet, the arm reaching over the outer lane.
      for (let d = 20; d <= L - 5; d += 45) {
        const P = R[Math.round(d / STEP)], base = P.Y + 0.9, top = base + 11;
        const foot = A.side(P, 1, h + 0.1, base), head = A.side(P, 1, h + 0.1, top), tip = A.side(P, 1, h - 2.2, top + 0.4);
        parts.push(member(foot, head, 0.13, 0.08, POLE, 6), member(head, tip, 0.06, 0.05, POLE, 5),
          beam(A.side(P, 1, h - 1.9, top + 0.3), A.side(P, 1, h - 2.6, top + 0.35), 0.35, 0.16, LAMP));
      }
    }
  }
  return { parts, clear };
}
