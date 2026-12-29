// The Story Bridge (1940; J. J. C. Bradfield recommended its design), drawn over the decks
// bridges.js lays along its two OpenStreetMap carriageways ("Bradfield Highway"). Published: a steel cantilever
// bridge, 777 m long, main span 282 m, 24 m wide, 74 m high, 30.4 m clear under mid-span (Wikipedia); the main
// bridge is 446 m: two 82.1 m anchor spans and a centre span of two 93.9 m cantilever arms carrying a 93.9 m
// suspended span; on the approach, 93 m of shallow steel Warren trusses under a concrete deck and 118 m of concrete
// beam-and-slab spans, nine spans in three continuous sets of three; the two principal piers are each two tapered
// rectangular shafts, hollow to 7 m below cap level, tied together below the cap by a deep arched brace; the southern
// main pier stands on caissons 40 m below ground (Queensland Heritage Register 600240, as quoted in search results:
// the register's own site refused automated requests); one pier on the northern bank, two on the lower southern
// bank (main and anchor), the north end anchored into the schist cliff; three lanes each way and a shared path on
// each side; concrete deck; lit for celebrations by coloured LEDs (Wikipedia; State Library of Queensland,
// "Story Bridge" essay). Where it stands: the cantilever bridge's outline (OSM way 507264554, man_made=bridge,
// bridge=cantilever) runs from the north anchorage at local y −114 to y 328.5; the 2019 LiDAR deck (decks.json) has
// its crown at about y 110, the middle of that outline. The spans are laid out from that middle at the published
// lengths, so the north main pier (y −34) and the north anchorage stand off the tile; inside it are the south anchor
// span, the south main pier, the south cantilever arm, the suspended span and the south 55 m of the north arm.
// Not published (or not found), so a guess: the truss's depths (the top chord's peak over the main piers at 74 m AHD,
// taking "74 m high" as above the water; 8–10 m over the road at the anchor pier and mid-span; the bottom chord 5 m
// under the road where the road runs through, from the 30.4 m clearance; the main piers' bearings at 20 m AHD), the
// curves between them, panels of 11.74 m (the published spans divide into 7 and 8 equal panels at that length),
// K-bracing in the deep panels and Warren diagonals elsewhere, the bracing between the trusses, the truss lines at
// the drawn carriageways' outer edges (the drawn decks are wider than the real 24 m, so the trusses stand 23–24 m
// apart, not about 20), the shared paths outside the trusses (bridges.js draws them), the shafts' sizes and the arch,
// the Art Deco caps as stepped bands, the anchor pier's form, the approach spans on the Kangaroo Point side starting
// at the anchor pier (the 93 m of Warren trusses in three spans, then the concrete spans), their piers, and every
// colour (a blue-grey steel, weathered concrete). Scenery: the flood model never sees it.
import * as THREE from "three/webgpu";
import { C, paint, beam } from "../bridgekit.js";
import { feet } from "./piers.js";

const STEEL = C("#7d898d"), STEEL_D = C("#6b777b"), CONCRETE = C("#b7b0a2"), CONCRETE_D = C("#a39c8e");

// The part off the tile (the rest of the north arm, the north main pier, the north anchor span and the road over them): scenery for
// the land beyond, drawn only from eye level with it (world/backdrop.js), as the mapped decks stop at the tile's edge. Its road and
// widths are the south half's, turned about mid-span; the anchor span runs into the cliff.
export const beyond = { parts: [] };

export const match = names => names.has("Bradfield Highway") || names.has("Story Bridge");

// Plan layout along the bridge, local y (south positive), from OSM's outline and the published spans.
const MID = (-114 + 328.5) / 2;                          // middle of the cantilever bridge's outline
const SUSP = 93.9, ARM = 93.9, ANCH = 82.1, PANEL = 11.7375;
const Y_PN = MID - SUSP / 2 - ARM, Y_PS = MID + SUSP / 2 + ARM;          // main piers
const Y_AN = Y_PN - ANCH, Y_AS = Y_PS + ANCH;                            // north anchorage, south anchor pier
const Y_WARREN = Y_AS + 93, Y_CONC = Y_WARREN + 118;                     // end of the steel, end of the concrete spans

// A segment's point where it crosses local y (first crossing; clamped to its nearer end).
function byY(seg) {
  const { xs, ys, Y, deck, hw } = seg, N = xs.length;
  return y => {
    for (let k = 1; k < N; k++) {
      const a = ys[k - 1], b = ys[k];
      if (a !== b && (y - a) * (y - b) <= 0) {
        const t = (y - a) / (b - a), f = (A) => A[k - 1] + (A[k] - A[k - 1]) * t;
        return { x: f(xs), Y: f(Y), deck: f(deck), hw: f(hw) };
      }
    }
    const k = Math.abs(ys[0] - y) < Math.abs(ys[N - 1] - y) ? 0 : N - 1;
    return { x: xs[k], Y: Y[k], deck: deck[k], hw: hw[k] };
  };
}

// A rectangular frustum (a tapered shaft) centred on plan point (wx, wz), turned to the bridge: `a` along, `b` across,
// from y0 to y1, sizes at the foot (a0, b0) and the top (a1, b1).
function shaft(wx, wz, rot, y0, y1, a0, b0, a1, b1, c) {
  const g = new THREE.CylinderGeometry(Math.SQRT1_2, Math.SQRT1_2, y1 - y0, 4, 1).toNonIndexed();
  g.rotateY(Math.PI / 4);
  const p = g.attributes.position;
  for (let v = 0; v < p.count; v++) {
    const t = (p.getY(v) + (y1 - y0) / 2) / (y1 - y0);
    p.setX(v, p.getX(v) * (b0 + (b1 - b0) * t)); p.setZ(v, p.getZ(v) * (a0 + (a1 - a0) * t));
  }
  g.deleteAttribute("normal"); g.deleteAttribute("uv");
  g.rotateY(rot); g.translate(wx, (y0 + y1) / 2, wz);
  return paint(g, c);
}
// An across-the-bridge wall from an elevation outline (pairs [across offset, height]) `t` thick along the bridge.
function elevation(outline, wx, wz, rot, t, c) {
  const sh = new THREE.Shape(outline.map(([u, h]) => new THREE.Vector2(u, h)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, -t / 2); g.deleteAttribute("normal"); g.deleteAttribute("uv");
  g.rotateY(rot); g.translate(wx, 0, wz);
  return paint(g, c);
}

export function build({ segs, ox, oz, groundY }) {
  const parts = [], clear = [];
  const foot = feet("story");
  const road = segs.filter(g => g.kind === "road" && g.wet.includes(true));
  if (road.length < 1) return { parts, clear };
  const fs = road.map(byY);
  // West and east carriageways (one may be missing: then both truss lines come off the one).
  const order = fs.map(f => f(MID).x), wi = order.indexOf(Math.min(...order)), ei = order.indexOf(Math.max(...order));
  const fw = fs[wi], fe = fs[ei];
  // The bridge's axis direction (local), from the carriageways between the tile edge and the anchor pier.
  const a0 = (fw(0).x + fe(0).x) / 2, a1 = (fw(Y_AS).x + fe(Y_AS).x) / 2, L = Math.hypot(a1 - a0, Y_AS);
  const ax = (a1 - a0) / L, ay = Y_AS / L, ex = ay, ey = -ax;               // along (south), across (east)
  const rot = Math.atan2(ax, ay);                                           // turns +z to along, +x to across

  // Decks are cut at the tile's edge from their first point inside it: cut the steel there too.
  let yCut = 0;
  for (const g of road) { let m = Infinity; for (let k = 0; k < g.xs.length; k++) if (g.ys[k] >= 0 && g.ys[k] < m) m = g.ys[k]; if (m < Infinity) yCut = Math.max(yCut, m); }
  const ZMIN = yCut - oz;

  // At local y: the axis centre (local x), half the truss spacing, the drawn road Y and the lift (view − m AHD).
  const st = y0 => {
    const off = y0 < yCut, y = off ? 2 * MID - y0 : y0, W = fw(y), E = fe(y);
    const cx = off ? (fw(yCut).x + fe(yCut).x) / 2 + (y0 - yCut) * ax / ay : (W.x + E.x) / 2, hs = (E.x - W.x) / 2 + (W.hw + E.hw) / 2 + 0.45, Y = (W.Y + E.Y) / 2;
    return { cx, hs, Y, lift: Y - (W.deck + E.deck) / 2 };
  };
  // A world point on the line `off` metres east of the axis at local y, at height h (drawn).
  const P = (y, off, h) => { const s = st(y); return [s.cx + ex * off - ox, h, y + ey * off - oz]; };

  // Members clipped to the tile's north edge (world z ≥ ZMIN).
  const far = beyond.parts = [];
  const B = (a, b, w, h, c = STEEL) => {
    const put = (p, q, into) => { if (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) >= 0.05) into.push(beam(p, q, w, h, c)); };
    const ina = a[2] >= ZMIN, inb = b[2] >= ZMIN;
    if (ina === inb) { put(a, b, ina ? parts : far); return; }
    const t = (ZMIN - a[2]) / (b[2] - a[2]), m = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, ZMIN];
    put(a, m, ina ? parts : far); put(m, b, inb ? parts : far);
  };

  // The truss's profile at local y (drawn heights): top chord, bottom chord, and the road.
  const PEAK = 74, CAP = 20;
  const prof = y => {
    const s = st(y), road = s.Y, floor = road - 5.0, peak = PEAK + s.lift, cap = CAP + s.lift;
    let top, bot;
    if (y >= Y_PN && y <= Y_PS) {
      // Centre span: the top chord sags from peak to peak, lowest at mid-span, like a cable.
      const d = Math.abs(y - MID) / (Y_PS - MID), low = st(MID).Y + 10;
      top = low + (peak - low) * Math.pow(d, 2.3);
      const fromP = Math.min(y - Y_PN, Y_PS - y);                         // metres from the nearer main pier
      const t = Math.min(1, fromP / ARM);
      bot = cap + (floor - cap) * (1 - (1 - t) ** 2);                     // arched soffit, flat over the suspended span
    } else {
      // Anchor spans: from the peak down to a shallow end at the anchor pier (the north one is in the cliff).
      const t = Math.min(1, Math.max(0, y < Y_PN ? (Y_PN - y) / ANCH : (y - Y_PS) / ANCH));
      top = road + 8 + (peak - road - 8) * Math.pow(1 - t, 1.8);
      bot = cap + (floor - cap) * (1 - (1 - t) ** 2);
    }
    return { top, bot, road, floor, hs: s.hs };
  };

  // Panel points from the north anchorage to the south anchor pier: 7 + 8 + 8 + 8 + 7 panels.
  const nodes = [];
  const add = (y0, y1, n) => { for (let i = 0; i < n; i++) nodes.push(y0 + (y1 - y0) * i / n); };
  add(Y_AN, Y_PN, 7); add(Y_PN, Y_PN + ARM, 8); add(Y_PN + ARM, Y_PS - ARM, 8); add(Y_PS - ARM, Y_PS, 8); add(Y_PS, Y_AS, 7);
  nodes.push(Y_AS);
  const pr = nodes.map(prof);
  const nearPier = y => Math.min(Math.abs(y - Y_PN), Math.abs(y - Y_PS));

  // The two trusses.
  for (const sg of [-1, 1]) {
    const off = (i, y = nodes[i]) => sg * prof(y).hs;
    const T = (y) => { const p = prof(y); return P(y, sg * p.hs, p.top); };
    const Bt = (y) => { const p = prof(y); return P(y, sg * p.hs, p.bot); };
    for (let i = 0; i < nodes.length; i++) {
      const y = nodes[i], p = pr[i], depth = p.top - p.bot, heavy = depth > 30 ? 1.35 : depth > 18 ? 1.15 : 1;
      // Vertical post.
      B(P(y, off(i), p.bot), P(y, off(i), p.top), 0.85 * heavy, 0.75 * heavy);
      if (i === nodes.length - 1) continue;
      const y1 = nodes[i + 1], q = pr[i + 1], ym = (y + y1) / 2;
      // Chords, two pieces a panel so they follow the curves.
      B(T(y), T(ym), 1.15 * heavy, 1.3 * heavy); B(T(ym), T(y1), 1.15 * heavy, 1.3 * heavy);
      B(Bt(y), Bt(ym), 1.15 * heavy, 1.4 * heavy); B(Bt(ym), Bt(y1), 1.15 * heavy, 1.4 * heavy);
      // Web: K-bracing in deep panels (the K points away from the nearer main pier), Warren diagonals elsewhere.
      const dm = ((p.top - p.bot) + (q.top - q.bot)) / 2;
      if (dm > 20) {
        const [yk, yo, pk] = nearPier(y) > nearPier(y1) ? [y, y1, p] : [y1, y, q];
        const po = yo === y ? p : q, mid = P(yk, sg * pk.hs, (pk.top + pk.bot) / 2);
        B(mid, P(yo, sg * po.hs, po.top), 0.6, 0.7); B(mid, P(yo, sg * po.hs, po.bot), 0.6, 0.7);
        // A strut across each half at the K's point, stiffening the tall posts.
        B(mid, P(yo, sg * po.hs, (po.top + po.bot) / 2), 0.45, 0.5, STEEL_D);
      } else if (i % 2 === 0) B(P(y, off(i), p.bot), P(y1, sg * q.hs, q.top), 0.6, 0.7);
      else B(P(y, off(i), p.top), P(y1, sg * q.hs, q.bot), 0.6, 0.7);
    }
  }

  // Between the trusses: floor beams under the road at every panel point; struts and laterals between the top chords
  // where they clear the traffic; between the bottom chords; sway frames across the tall posts over the main piers.
  for (let i = 0; i < nodes.length; i++) {
    const y = nodes[i], p = pr[i], W = s => P(y, -p.hs, s), E = s => P(y, p.hs, s);
    B(W(p.road - 2.3), E(p.road - 2.3), 0.7, 1.8, STEEL_D);
    if (p.top > p.road + 6.5) B(W(p.top), E(p.top), 0.7, 0.9);
    B(W(p.bot), E(p.bot), 0.6, 0.8, STEEL_D);
    if (p.top - p.road > 18) for (let h = p.road + 9; h < p.top - 5; h += 10) {
      B(W(h), E(h), 0.5, 0.6);
      if (h + 10 < p.top - 3) { B(W(h), E(h + 10), 0.35, 0.35); B(E(h), W(h + 10), 0.35, 0.35); }
    }
    if (p.road - p.bot > 10) for (let h = p.road - 6; h > p.bot + 3; h -= 9) {
      B(W(h), E(h), 0.5, 0.6, STEEL_D);
      const g = Math.max(p.bot, h - 9); B(W(h), E(g), 0.35, 0.35, STEEL_D); B(E(h), W(g), 0.35, 0.35, STEEL_D);
    }
    if (i === nodes.length - 1) continue;
    const y1 = nodes[i + 1], q = pr[i + 1];
    if (p.top > p.road + 6.5 && q.top > q.road + 6.5) {
      B(P(y, -p.hs, p.top), P(y1, q.hs, q.top), 0.3, 0.3); B(P(y, p.hs, p.top), P(y1, -q.hs, q.top), 0.3, 0.3);
    }
    B(P(y, -p.hs, p.bot), P(y1, q.hs, q.bot), 0.3, 0.3, STEEL_D); B(P(y, p.hs, p.bot), P(y1, -q.hs, q.bot), 0.3, 0.3, STEEL_D);
  }

  // Piers: the south main pier (two tapered shafts under the trusses, Art Deco stepped caps, an arched brace below
  // the caps) and the south anchor pier (the same, smaller). The north main pier stands off the tile, on the far bank.
  const twin = (y, topY, a0, b0, a1, b1, archRise, into = parts) => {
    const parts = into, off = into === far;
    const s = st(y), lc = (off) => [s.cx + ex * off, y + ey * off];
    if (y + 6 < yCut && !off) return;
    for (const sg of [-1, 1]) {
      const [lx, ly] = lc(sg * s.hs), wx = lx - ox, wz = ly - oz, g0 = off ? -4 : groundY(lx, ly) - 1;
      parts.push(shaft(wx, wz, rot, g0, topY - 3.2, a0, b0, a1, b1, CONCRETE)); if (!off) foot(wx, wz, ax, ay, a0, b0);
      // Stepped capital: three bands, each wider than the one under it, then the bearing block.
      for (let k = 0; k < 3; k++) {
        const h0 = topY - 3.2 + k * 0.8, gr = 0.35 * (k + 1);
        parts.push(shaft(wx, wz, rot, h0, h0 + 0.8, a1 + gr, b1 + gr, a1 + gr, b1 + gr, k === 1 ? CONCRETE_D : CONCRETE));
      }
      parts.push(shaft(wx, wz, rot, topY - 0.8, topY, a1 - 1, b1 - 1, a1 - 1, b1 - 1, CONCRETE_D));
      // Fluting: two shallow ribs up each face along the bridge.
      for (const fs2 of [-1, 1]) for (const r of [-0.3, 0.3]) {
        const fx = lx + ex * r * b1 + ax * fs2 * (a1 / 2 + 0.05), fy = ly + ey * r * b1 + ay * fs2 * (a1 / 2 + 0.05);
        parts.push(shaft(fx - ox, fy - oz, rot, g0 + 1, topY - 3.6, 0.5, 0.6, 0.3, 0.6, CONCRETE_D));
      }
    }
    // The arched brace between the shafts' inner faces, from under the capitals down to an arched soffit.
    const inner = s.hs - (b1 + b0) / 4, top = topY - 3.4, spring = top - archRise - 4.5, out = [];
    out.push([-inner, top], [inner, top]);
    for (let k = 0; k <= 16; k++) { const v = 1 - 2 * k / 16; out.push([inner * v, spring + archRise * Math.sqrt(Math.max(0, 1 - v * v))]); }
    const [mx, my] = lc(0);
    parts.push(elevation(out, mx - ox, my - oz, rot, Math.min(a0, a1) * 0.7, CONCRETE));
  };
  const pS = prof(Y_PS), pA = prof(Y_AS);
  twin(Y_PS, pS.bot - 0.7, 9, 7, 7, 5.5, 6);
  twin(Y_PN, prof(Y_PN).bot - 0.7, 9, 7, 7, 5.5, 6, far);
  for (let y = yCut; y > Y_AN - 50; y -= 10) {
    const y1 = y - 10, a = st(y), b = st(y1), w = a.hs + 3.4, run = (off, h, wd, ht, c) => far.push(beam(P(y, off, a.Y + h), P(y1, off, b.Y + h), wd, ht, c));
    run(0, -0.6, 2 * w, 1.1, C("#6d6c69"));
    for (const sg of [-1, 1]) { run(sg * w, 0.45, 0.35, 1.3, CONCRETE); run(sg * (a.hs + 0.6), 0.35, 0.3, 0.8, CONCRETE_D); }
  }
  twin(Y_AS, pA.bot - 0.7, 6, 4.6, 5, 4, 5);

  // The approach on Kangaroo Point: 93 m of shallow Warren deck trusses (three spans) under the road, then 118 m of
  // concrete spans (nine) on two-column bents with a crosshead.
  const girder = (y0, y1) => {
    const n = 6;
    for (const sg of [-1, 1]) {
      const at = (y, dz) => { const s = st(y); return P(y, sg * (s.hs - 3), s.Y + dz); };
      for (let k = 0; k < n; k++) {
        const ya = y0 + (y1 - y0) * k / n, yb = y0 + (y1 - y0) * (k + 1) / n, ym = (ya + yb) / 2;
        B(at(ya, -1.8), at(yb, -1.8), 0.6, 0.7); B(at(ya, -6.1), at(yb, -6.1), 0.6, 0.8);
        B(at(ya, -6.1), at(ym, -1.8), 0.45, 0.5); B(at(ym, -1.8), at(yb, -6.1), 0.45, 0.5);
      }
    }
    for (const y of [y0, (y0 + y1) / 2, y1]) {
      const s = st(y), w = s.hs - 3;
      B(P(y, -w, s.Y - 1.8), P(y, w, s.Y - 1.8), 0.5, 0.6); B(P(y, -w, s.Y - 6.1), P(y, w, s.Y - 6.1), 0.5, 0.6);
      B(P(y, -w, s.Y - 1.8), P(y, w, s.Y - 6.1), 0.3, 0.3); B(P(y, w, s.Y - 1.8), P(y, -w, s.Y - 6.1), 0.3, 0.3);
    }
  };
  const bent = (y, under, col, conc) => {
    const s = st(y), w = s.hs - 3;
    for (const sg of [-1, 1]) {
      const lx = s.cx + ex * sg * w, ly = y + ey * sg * w;
      parts.push(shaft(lx - ox, ly - oz, rot, groundY(lx, ly) - 1, s.Y - under - 1.6, col, col, col * 0.9, col * 0.9, conc)); foot(lx - ox, ly - oz, ax, ay, col, col);
    }
    const [lx, ly] = [s.cx, y];
    parts.push(shaft(lx - ox, ly - oz, rot, s.Y - under - 1.6, s.Y - under, col + 0.4, 2 * w + col + 1, col + 0.4, 2 * w + col + 1, CONCRETE_D));
  };
  const wSpan = (Y_WARREN - Y_AS) / 3;
  for (let k = 0; k < 3; k++) girder(Y_AS + k * wSpan, Y_AS + (k + 1) * wSpan);
  for (let k = 1; k <= 3; k++) bent(Y_AS + k * wSpan, 6.3, 2.2, CONCRETE);
  const cSpan = (Y_CONC - Y_WARREN) / 9;
  for (let k = 1; k <= 9; k++) bent(Y_WARREN + k * cSpan, 1.4, k % 3 === 0 ? 1.8 : 1.3, CONCRETE);
  for (const sg of [-1, -0.35, 0.35, 1]) {                                  // beams of the beam-and-slab spans
    for (let k = 0; k < 9; k++) {
      const ya = Y_WARREN + k * cSpan, yb = ya + cSpan, sa = st(ya), sb = st(yb);
      B(P(ya, sg * (sa.hs - 3), sa.Y - 1.9), P(yb, sg * (sb.hs - 3), sb.Y - 1.9), 0.6, 1.0, CONCRETE_D);
    }
  }

  // No generic piers along the whole drawn structure: the river span, the anchor span and both approaches.
  for (let y = Math.max(0, yCut - 10); y <= Y_CONC + 4; y += 12) clear.push([st(y).cx, y, 17]);
  return { parts, clear };
}
