// Brisbane City Council's mapped flood extent for one event, drawn over the ground and the water: an ink
// outline with a faint tint inside. The extents are per-cell bits in S.floods (1 = 2022, 2 = 2011,
// 4 = 1974; tools/cbd/build.mjs). They are lightly blurred before upload (marks.js) so the outline follows
// a smooth contour rather than the 5 m cell staircase. Both the ground and water materials call extentOverlay(), so
// the outline stays visible where the model has flooded the ground.
import { uniform, abs, smoothstep, fwidth, fract, mix, color } from "three/tsl";
import { S } from "../sim/solver.js";
import { setMark, marksAt } from "./marks.js";
import { doubtOverlay } from "./doubt.js";
import { reachOverlay } from "./reach.js";

// 0 while walking: map marks (Council's outline, the unsure dots, another flood's reach) are for the map view;
// at eye level they were drawn across the street as a jagged dark line.
export const uMarks = uniform(1);
const BITS = [1, 2, 4], YEARS = [2022, 2011, 1974];
let bit = 0;                                    // the event shown, 0 none

export function showExtent(year) {
  const b = BITS[YEARS.indexOf(year)] || 0;
  if (b === bit) return;
  bit = b;
  setMark(0, b ? c => S.floods?.[c] & b : null);
}

// Mix the overlay into a colour node at world position p. Returns { col, line } so a transparent material
// can also raise its opacity under the line.
export function extentOverlay(col, p) {
  const plain = col;
  const tx = marksAt(p), m = tx.x;
  col = doubtOverlay(col, p, tx);              // the unsure edge of the model's own flood, under Council's outline
  const rc = reachOverlay(col, tx);            // another flood's furthest reach, also under it
  col = rc.col;
  // Outline about 3 px wide whatever the zoom, with a pale halo so it reads on asphalt and on water.
  const w = fwidth(m).add(0.002), d = abs(m.sub(0.5));
  const line = smoothstep(w.mul(0.9), w.mul(1.7), d).oneMinus();
  const halo = smoothstep(w.mul(1.7), w.mul(3.2), d).oneMinus().sub(line);
  // Inside, on land: diagonal hatching every 8 m, fading to a flat tint where it would alias.
  const inside = smoothstep(0.45, 0.55, m).mul(smoothstep(0.5, 0.9, tx.w));    // land only: the river is in every extent
  const u = p.x.add(p.z).div(8), fu = fwidth(u), tri = abs(fract(u).sub(0.5)).mul(2);
  const hatch = smoothstep(fu.mul(-2).add(0.82), fu.mul(2).add(0.82), tri).mul(smoothstep(0.12, 0.3, fu).oneMinus());
  const ink = color("#13242e");
  let out = mix(col, ink, inside.mul(hatch.mul(0.4).add(0.07)));
  out = mix(out, color("#fbfbf2"), halo.mul(0.55));
  out = mix(out, ink, line.mul(0.95));
  return { col: mix(plain, out, uMarks), line: line.add(halo.mul(0.55)).add(rc.line).min(1).mul(uMarks), inside: inside.mul(uMarks) };
}
