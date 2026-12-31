// Ground detail near the viewer: what the 1 m street layout and photo survey can't carry. At eye level they were
// soft blotches at your feet; this adds, by surface:
//   footpaths  (to 75 m; 36 m on phones) saw-cut concrete slabs 1.2 m square along the street, stretcher-bond
//              pavers on plazas (more than 5 m behind the kerb), each slab or paver its own shade, a shade apart in
//              patches, sand grain, the odd gum spot, and stains a few metres across;
//   places     (to 110 m) the paving of malls, squares and parks, below;
//   lawns      (to 140 m, not on phones) mowing stripes, hollows, dry patches, a paler glancing view, the longer
//              grass along the edge, the turf's lip, and planted beds along some edges (with lawnedge.js);
//   and within about 35 m of the camera:
//   asphalt    aggregate chips and a mottle of wear (its tracks, seams and patches are in ground.js);
//   grass      colour drifting over a metre or so, clumps, tufts and blade-scale stipple;
//   under trees  soil and leaf litter;
//   lawn edges a thin line of soil where the grass meets a path or bed (with the land cover map's edge);
//   rock       stones of a revetment or seawall, 0.2–0.7 m, rounded, with dark gaps between them;
//   mud        wet sheen and grit, and mangrove pneumatophores (pencil roots) as dark dots.
// Procedural (nothing downloaded) and returned as a colour multiplier, so the photo survey's colours stay the base.
// Every feature fades to its average (a multiplier of 1) before it is a few pixels across, measured with fwidth
// of the world position, or, for joints and stripes, with the pixel's footprint across those lines (so lines that
// run toward the eye outlast those across the view), so nothing shimmers at middle distance; derivatives and
// texture reads stay outside the branches that skip the work far from the camera (WGSL allows derivatives only in
// uniform control flow). The noise is read once, in ground.js, and shared (`noise`).
import { Fn, If, vec2, vec3, float, uint, floor, fract, abs, min, max, dot, length, smoothstep, step, mix, cos, sin, atan, round, select, cameraPosition, dFdx, dFdy } from "three/tsl";
import { BED, HK, NOBED, bedAt } from "./beds.js";
export { BED, bedAt };

const NEAR = 36;                          // m: asphalt, grass, litter, rock and mud detail stop here
const PAVE = 75;                          // m: the footpaths' slabs and pavers (fading from 60 m)
const LAWN = 140;                         // m: the lawns' stripes, hollows and beds (fading from 110 m)
export const GRID = 48.5 * Math.PI / 180;         // the CBD street grid's bearing (OSM roads, 48–49° and 58° in local axes)
const STEP = 10 * Math.PI / 180;           // joints turn with the kerb in 10° steps, centred on the grid's bearing

// Dave Hoskins' hashes (no sin): one and two values per cell.
function h12(q) {
  let p3 = fract(vec3(q.x, q.y, q.x).mul(0.1031));
  p3 = p3.add(dot(p3, p3.yzx.add(33.33)));
  return fract(p3.x.add(p3.y).mul(p3.z));
}
export function h3(q) {
  let p3 = fract(vec3(q.x, q.y, q.x).mul(vec3(0.1031, 0.103, 0.0973)));
  p3 = p3.add(dot(p3, p3.yxz.add(33.33)));
  return fract(p3.xxy.add(p3.yzz).mul(p3.zyx));
}
function h22(q) {
  let p3 = fract(vec3(q.x, q.y, q.x).mul(vec3(0.1031, 0.103, 0.0973)));
  p3 = p3.add(dot(p3, p3.yzx.add(33.33)));
  return fract(p3.xx.add(p3.yz).mul(p3.zy));
}

// The angle the paving's joints follow: the kerb line's, from the kerb distance field's gradient (streets.webp R,
// read at the pixel and one texel east and south), snapped to 10° steps; the grid's own bearing where the field is
// flat (more than 12 m from a kerb, or no street layout).
export function kerbAngle(r0, rx, rz) {
  const gx = rx.sub(r0), gz = rz.sub(r0);
  const a = atan(gz, gx), k = round(a.sub(GRID).div(STEP));
  return select(length(vec2(gx, gz)).greaterThan(1e-4), k.mul(STEP).add(GRID), float(GRID));
}
export const kerbGrad = (x0, x1, z0, z1) => vec2(x1.sub(x0), z1.sub(z0)).add(1e-6);

// The paving of a place (the land cover map's G off the lawn: tools/cbd/landcover.mjs), out to MID m: the Queen Street
// Mall's and other malls' granite with dark bands across and a border along the shopfronts, squares' large pale
// slabs, the parks' warm slabs with strips of exposed aggregate (South Bank's promenade), each laid along its place;
// and a concrete mowing strip where any paving meets a lawn. Plausible by rule, not surveyed: OSM says where the
// places are, not how they are paved.
const MID = 110;
// One texel of the map, its own value (no filtering), at world xz: the place's code, or 0. A place's texel has R (the
// lawn distance) at 1.6 m or more; nearer the lawn, G holds the soil under the grass, or 8 on a park's paths.
function placeTexel(tex, xz, span, tw, th) {
  const uv = xz.div(vec2(span[0], span[1])).add(0.5);
  const q = floor(uv.mul(vec2(tw, th))).add(0.5).div(vec2(tw, th));
  const t = tex.sample(q).level(0), g = t.g.mul(255).round();
  // Park paving near a lawn (a path between lawns) carries 8 where the soil would be: read as a path (254).
  return t.r.greaterThan(229.75 / 255).select(g, g.equal(8).select(254, 0));
}

// Planted beds along some lawn edges: a strip of mulch 0.8–1.4 m wide just inside the lawn's edge, with low shrubs
// and groundcover in it (drawn by lawnedge.js), in about a quarter of BED.cell-metre squares of the map. The rule is
// an integer hash of the square, worked out the same way here (u32 arithmetic in the shader) and in lawnedge.js
// (bedAt), so the mulch and the shrubs agree. Plausible by rule, not surveyed. Within BED.far m of the camera only
// (the shrubs are drawn no further), faded from BED.near.
// The rule itself is in beds.js (no three.js), so the build tools can keep benches out of the beds too.
function uhashN(c, k) {
  const i = uint(c.x), j = uint(c.y);
  let x = i.mul(uint(73856093)).bitXor(j.mul(uint(19349663))).bitXor(uint(HK[k]));
  x = x.bitXor(x.shiftRight(uint(13))).mul(uint(1274126177));
  x = x.bitXor(x.shiftRight(uint(16)));
  return float(x).div(4294967296);
}

// p: world position; w: { pave, tar, grass, under } weights (0–1); d: kerb distance in m (or null); ang: kerbAngle
// (or null); calm: 1 where the kerb runs straight, 0 round a bend, where no joints are drawn (or null); noise: ground.js's, two
// a read, each named for the size of its lumps (n9 about 9 m, n17 1.7 m, n04 0.4 m, n01 14 cm); fw: metres per pixel; low: phones;
// lawn: distance to the lawn's edge in m, negative on the lawn (or null). w may also carry rock and mud, and cliff: how far
// that rock is a cliff's (broken blocks) rather than a bank's pitched stones.
// place: { tex (a texture node), span: [x m, z m], size: [w, h] texels } the land cover map, for the places' paving (or null);
// fp: distance to the footpath's edge (streets.webp G, negative inside: a mall's or square's edge), or null.
// up: the ground's own normal (world), for laying stones on a steep face, or null.
export function groundDetail({ p, w, up = null, d = null, ang = null, calm = null, noise, fw, low = false, lawn = null, place = null, fp = null }) {
  return Fn(() => {
    // (Copied here so they are the shader's own before any branch reads them.)
    const [n9, n3, n1, n04, n01, n17] = ["n9", "n3", "n1", "n04", "n01", "n17"].map(k => noise[k].toVar());
    const dist = p.sub(cameraPosition).length().toVar();
    // Derivative-based values are taken here, before the branches.
    const fwv = max(fw, 1e-5).toVar();
    const angV = (ang ?? float(GRID)).toVar();
    const ln = lawn ? lawn.toVar() : null;
    const fpv = fp ? fp.toVar() : null;
    // The ground's position on screen, per pixel each way: how many metres a pixel spans along any direction on the
    // ground (foot). At eye level a pixel is a few centimetres across the view and metres along it, so joints that run
    // toward the eye stay sharp far past the point where those across it (and a slab's own shade) blur away; each
    // set of lines fades by its own footprint, not by the larger of the two.
    const dpx = dFdx(p.xz).toVar(), dpy = dFdy(p.xz).toVar();
    const near = smoothstep(NEAR - 10, NEAR, dist).oneMinus().toVar();
    // 1 once a feature of `size` m spans 2·px pixels or more, 0 by the time it spans px.
    const show = (size, px = 4) => smoothstep(size / (2 * px), size / px, fwv).oneMinus();
    // A line `hw` m either side of dist 0, box-filtered: thinner than a pixel, it draws a pixel at lower contrast.
    const line = (dd, hw) => smoothstep(float(hw).sub(fwv.mul(0.6)), float(hw).add(fwv.mul(0.6)), dd).oneMinus().mul(min(float(1), float(2 * hw).div(fwv)));
    const edge = (t, size) => float(0.5).sub(abs(fract(t).sub(0.5))).mul(size);     // m to the nearest joint
    // Metres a pixel spans across lines of constant x·c + z·s.
    const foot = (c, s) => max(abs(dpx.x.mul(c).add(dpx.y.mul(s))).add(abs(dpy.x.mul(c).add(dpy.y.mul(s)))), 1e-5);
    const showF = (size, px, f) => smoothstep(size / (2 * px), size / px, f).oneMinus();
    // A joint seen at footprint f: box-filtered as `line`, but never under about a pixel wide, its contrast falling
    // with the square root of its share of the pixel, so far joints still read as faint lines rather than vanishing.
    const lineF = (dd, hw, f) => {
      const we = max(float(hw), f.mul(0.5));
      return smoothstep(we.sub(f.mul(0.5)), we.add(f.mul(0.5)), dd).oneMinus().mul(min(float(1), float(2 * hw).div(f)).sqrt());
    };
    const jointF = (dd, hw, k, size, px, f) => float(1).sub(lineF(dd, hw, f).mul(k).mul(showF(size, px, f)));
    // The head joints of a bond (each row's joints offset half a unit from the next): while the rows can be told
    // apart (rowRes 1), as they lie; once they blur together, the two rows' joints averaged, lines every half unit at
    // half the contrast, so they still run off toward the horizon instead of vanishing or shimmering.
    const bond = (eHead, eBoth, hw, k, size, px, f, rowRes) => mix(jointF(eBoth, hw, k * 0.5, size / 2, px, f), jointF(eHead, hw, k, size, px, f), rowRes);
    // Weathering of any paving: broad stains a few metres across and a finer mottle, which outlast the joints and
    // the slabs' own shades (the multiplier is near 1 on average, so the map view doesn't change).
    const stained = low ? float(1) : float(1).add(n9.y.mul(0.6).add(n3.y).mul(0.085)).add(n1.y.mul(0.05)).sub(smoothstep(0.3, 0.6, n1.x.add(n3.x.mul(0.5))).mul(0.07)).toVar();

    // The planted bed here (its width, 0 for none): outside the branches, as the lawn's edge moves with it.
    const bedW = (ln && !low) ? select(uhashN(floor(p.xz.div(BED.cell)).add(BED.off), 0).lessThan(BED.share).and(length(p.xz.sub(vec2(NOBED.x, NOBED.z))).greaterThan(NOBED.r)), uhashN(floor(p.xz.div(BED.cell)).add(BED.off), 1).mul(0.6).add(0.8), float(0)).toVar() : float(0);
    // The lawn's own edge: where a bed runs along it, the grass stops at the bed's inner side.
    const le = ln ? ln.add(bedW).toVar() : null;

    // ---- the place's paving (out to MID m): pm multiplies the paving, pw 1 where it replaces the street paving ----
    const pm = vec3(1).toVar(), pw = float(0).toVar();
    if (place) If(dist.lessThan(MID).and(w.pave.greaterThan(0.002)), () => {
      const { tex, span, size: [tw, th] } = place, xz = p.xz;
      // The place here: the highest code at the point and 1.6 m round it (which also reaches past the band near a
      // lawn that carries no code). Inside it where the filtered map passes half that code, so the boundary between
      // two places runs smoothly between texels rather than in 1 m steps; near a lawn, inside whenever one is near.
      // A path's code (254) yields to any other place's among the five: wide paved areas come out of the land cover
      // map as paths and park paving in alternating rows of texels, which drew as blocky patches of plain concrete
      // among the slabs.
      const tx = (o) => placeTexel(tex, xz.add(o), span, tw, th);
      const taps = [tx(vec2(0, 0)), tx(vec2(1.6, 0)), tx(vec2(-1.6, 0)), tx(vec2(0, 1.6)), tx(vec2(0, -1.6))].map(t => t.toVar());
      const notPath = (t) => select(t.lessThan(252), t, float(0));
      const all = max(max(taps[0], max(taps[1], taps[2])), max(taps[3], taps[4]));
      const other = max(max(notPath(taps[0]), max(notPath(taps[1]), notPath(taps[2]))), max(notPath(taps[3]), notPath(taps[4])));
      const c = select(other.greaterThanEqual(64), other, all).toVar();
      const here = tex.sample(xz.div(vec2(span[0], span[1])).add(0.5)).level(0);
      // (Near: as far out as the filtered G still takes in a lawn texel's soil, 2 m. At 1.6 m, where the codes begin, that soil pulled
      // it under half the code, and slivers of the street's own pavers showed through along every lawn.)
      const nearLawn = here.r.lessThan(254.5 / 255);
      const inside = c.greaterThanEqual(64).and(nearLawn.or(here.g.mul(255).greaterThanEqual(c.mul(0.5))));
      If(inside, () => {
        const style = floor(c.div(64)), ai = c.sub(style.mul(64)), a = ai.mul(Math.PI / 60);
        const ca = cos(a), sa = sin(a);
        const u = p.x.mul(ca).add(p.z.mul(sa)), v = p.z.mul(ca).sub(p.x.mul(sa));
        const fu = foot(ca, sa).toVar(), fv = foot(sa.negate(), ca).toVar(), fi = max(fu, fv).toVar();
        const tone = (cell, amt, seed, size) => h12(cell.add(seed)).sub(0.5).mul(amt).mul(showF(size, 3, fi));
        const toEdge = fpv ?? float(-4);
        // A street's own footpath can be laid as a square or a mall (Council's centre streets and laneways), and round a
        // bend the map turns its paving a few degrees at a time: each piece's darker course fell somewhere else, single
        // dark slabs at odd angles. The street look leaves out those courses and borders near a kerb, and the joints round the bend.
        const street = calm ? smoothstep(9, 11.5, d).oneMinus().toVar() : float(0), courses = street.oneMinus(), bend = calm ? street.mul(calm.oneMinus()).toVar() : float(0);
        // (A park path's code also falls on single metres of a street's footpath beside a lawn, tan slabs among the grey: not there.)
        const fade = smoothstep(MID - 30, MID, dist).oneMinus().mul(d ? ai.greaterThanEqual(60).select(smoothstep(4.4, 5, d), float(1)) : float(1));
        const res = vec3(1).toVar();
        If(style.equal(1), () => {
          // A mall: granite setts 0.6 m across the mall by 0.3 m along it in running courses, pale grey with
          // speckle; a band of charcoal granite 0.9 m wide across it every 7.2 m; a dark border course along the
          // shopfronts (0.75 m) with a steel slot drain inside it.
          const row = floor(u.div(0.3)), pv = v.div(0.6).add(row.mul(0.5));
          const field = float(1).add(tone(vec2(floor(pv), row), 0.06, 3, 0.3))
            .mul(jointF(edge(u.div(0.3), 0.3), 0.002, 0.35, 0.3, 5, fu))
            .mul(bond(edge(pv, 0.6), edge(v.div(0.3), 0.3), 0.002, 0.35, 0.6, 5, fv, showF(0.3, 3, fu)));
          const um = fract(u.div(7.2)).mul(7.2), bandK = smoothstep(0.0, fu.mul(1.2), um).mul(smoothstep(0.9, float(0.9).add(fu.mul(1.2)), um).oneMinus());
          const bv = v.div(0.45);
          const band = float(0.52).add(tone(vec2(floor(bv), floor(u.div(7.2))), 0.06, 7, 0.45))
            .mul(jointF(edge(bv, 0.45), 0.002, 0.4, 0.45, 5, fv)).mul(jointF(min(um, float(0.9).sub(um)).abs(), 0.002, 0.4, 0.9, 5, fu));
          let g = mix(mix(field, band, bandK.mul(showF(0.9, 1.5, fu).mul(0.85).add(0.15)).mul(courses)), float(1), bend);
          const bord = smoothstep(-0.78, -0.72, toEdge).mul(smoothstep(0.15, 0.3, toEdge).oneMinus()).mul(courses);
          const bu = u.div(0.6);
          g = mix(g, float(0.62).add(tone(vec2(floor(bu), 0), 0.06, 11, 0.6)).mul(jointF(edge(bu, 0.6), 0.002, 0.4, 0.6, 5, fu)), bord);
          g = g.mul(float(1).sub(line(toEdge.add(0.98).abs(), 0.025).mul(0.6).mul(show(0.05, 1.5)).mul(courses)));   // slot drain
          const spk = h12(floor(xz.div(0.012)).add(19)).sub(0.5).mul(0.14).mul(show(0.012, 1.5)).add(1);
          res.assign(vec3(g.mul(spk)).mul(vec3(1.02, 1.0, 0.97)));
        }).ElseIf(style.equal(2), () => {
          // A square: pale granite slabs 0.9 m square, a darker course every 6.3 m, a dark border 0.6 m wide; slabs
          // a shade apart in patches of a few, where they were relaid.
          const su = u.div(0.9), sv = v.div(0.9), sc = floor(vec2(su, sv));
          const field = float(1).add(tone(sc, 0.06, 23, 0.9)).add(tone(floor(sc.div(4)), 0.05, 27, 3.6))
            .mul(jointF(edge(su, 0.9), 0.003, 0.3, 0.9, 6, fu)).mul(jointF(edge(sv, 0.9), 0.003, 0.3, 0.9, 6, fv));
          const um = fract(u.div(6.3)).mul(6.3), bandK = smoothstep(0.0, fu.mul(1.2), um).mul(smoothstep(0.9, float(0.9).add(fu.mul(1.2)), um).oneMinus());
          let g = mix(field, field.mul(0.88), bandK.mul(showF(0.9, 1.5, fu).mul(0.8).add(0.2)).mul(courses));
          g = mix(g, float(1), bend);
          const bord = smoothstep(-0.63, -0.57, toEdge).mul(smoothstep(0.15, 0.3, toEdge).oneMinus()).mul(courses);
          g = mix(g, float(0.93).add(tone(vec2(floor(u.div(0.6)), 1), 0.06, 29, 0.6)).mul(jointF(edge(u.div(0.6), 0.6), 0.002, 0.4, 0.6, 5, fu)), bord);
          const spk = h12(floor(xz.div(0.015)).add(37)).sub(0.5).mul(0.1).mul(show(0.015, 1.5)).add(1);
          res.assign(vec3(g.mul(spk).mul(stained)).mul(vec3(1.05, 1.04, 1.02)));
        }).ElseIf(ai.greaterThanEqual(60), () => {
          // A path through a park (under 6 m wide, no one direction): concrete with exposed aggregate, warm grey,
          // pebbles at two sizes and a soft mottle, stained.
          const agg = h12(floor(xz.div(0.022)).add(47)).sub(0.5).mul(0.22).mul(show(0.022, 1.5))
            .add(h12(floor(xz.div(0.009)).add(53)).sub(0.5).mul(0.16).mul(show(0.009, 1.5))).add(1);
          const mot = low ? float(1) : n17.y.mul(0.05).add(1);
          res.assign(vec3(agg.mul(mot).mul(stained)).mul(vec3(1.03, 1.0, 0.93)));
        }).Else(() => {
          // Park paving: warm sandstone-toned slabs 1.2 × 0.6 m in running bond along the way, and a strip of
          // exposed aggregate 0.45 m wide across it every 9.6 m; slabs a shade apart in patches.
          const row = floor(v.div(0.6)), pu = u.div(1.2).add(row.mul(0.5));
          const field = float(1).add(tone(vec2(floor(pu), row), 0.08, 41, 0.6)).add(tone(floor(vec2(pu, row).div(vec2(3, 5))), 0.06, 45, 3.6))
            .mul(jointF(edge(v.div(0.6), 0.6), 0.003, 0.32, 0.6, 6, fv))
            .mul(bond(edge(pu, 1.2), edge(u.div(0.6), 0.6), 0.003, 0.32, 1.2, 6, fu, showF(0.6, 3, fv)));
          const um = fract(u.div(9.6)).mul(9.6), stripK = smoothstep(0.0, fu.mul(1.2), um).mul(smoothstep(0.45, float(0.45).add(fu.mul(1.2)), um).oneMinus());
          const agg = float(0.8).mul(h12(floor(xz.div(0.018)).add(43)).sub(0.5).mul(0.45).mul(show(0.018, 1.5)).add(1));
          res.assign(vec3(mix(field, agg, stripK.mul(showF(0.45, 1.5, fu).mul(0.8).add(0.2))).mul(stained)).mul(vec3(1.07, 1.0, 0.88)));
        });
        pm.assign(mix(vec3(1), res, fade));
        pw.assign(fade);
      });
      // A concrete mowing strip, 0.25 m wide, where paving meets a lawn (or a bed): paler, its joint with the
      // paving dark.
      if (ln) {
        const ms = smoothstep(0.0, 0.02, ln).mul(smoothstep(0.25, float(0.25).add(fwv), ln).oneMinus());
        pm.assign(pm.mul(mix(float(1), float(1.12), ms.mul(show(0.25, 1.5)))).mul(float(1).sub(line(ln.sub(0.25).abs(), 0.004).mul(0.35).mul(show(0.25, 4)))));
      }
    });

    // ---- footpaths beside the streets (out to PAVE m): slabs along the kerb, pavers on plazas ----
    const pave = vec3(1).toVar(), PV = low ? NEAR : PAVE;   // (phones keep the old reach: the ground is most of their frame)
    If(dist.lessThan(PV).and(w.pave.greaterThan(0.002)).and(pw.lessThan(0.998)), () => {
      const xz = p.xz;
      const ca = cos(angV), sa = sin(angV);
      const u = p.x.mul(ca).add(p.z.mul(sa)), v = p.z.mul(ca).sub(p.x.mul(sa));
      const fu = foot(ca, sa).toVar(), fv = foot(sa.negate(), ca).toVar(), fi = max(fu, fv).toVar();
      // Slabs, 1.2 m, saw cuts 1 cm wide; a shade apart in patches of a few, where they were relaid.
      const su = u.div(1.2), sv = v.div(1.2), sc = floor(vec2(su, sv));
      const slab = float(1).add(h12(sc).sub(0.5).mul(0.07).mul(showF(1.2, 3, fi))).add(h12(floor(sc.div(3)).add(83)).sub(0.5).mul(0.05).mul(showF(3.6, 3, fi)))
        .mul(jointF(edge(su, 1.2), 0.005, 0.32, 1.2, 6, fu)).mul(jointF(edge(sv, 1.2), 0.005, 0.32, 1.2, 6, fv));
      const poured = calm ? mix(float(1), slab, calm) : slab;       // plain where the kerb bends (ground.js)
      // Pavers, 0.4 × 0.2 m in stretcher bond, 3 mm joints, more varied in tone.
      const row = floor(v.div(0.2)), pu = u.div(0.4).add(row.mul(0.5));
      const paver = float(1).add(h12(vec2(floor(pu), row).add(71)).sub(0.5).mul(0.1).mul(showF(0.2, 3, fi)))
        .mul(jointF(edge(v.div(0.2), 0.2), 0.003, 0.35, 0.2, 5, fv))
        .mul(bond(edge(pu, 0.4), edge(u.div(0.2), 0.2), 0.003, 0.35, 0.4, 5, fu, showF(0.2, 3, fv)));
      const plaza = d ? smoothstep(4.5, 5.5, d) : float(0);
      let pv = mix(poured, paver, plaza);
      // Sand and cement grain, and the odd dark gum spot.
      pv = pv.mul(h12(floor(xz.div(0.025)).add(13)).sub(0.5).mul(0.07).mul(show(0.025, 2)).add(1));
      const gc = floor(xz.div(0.35)), gp = gc.add(h22(gc).mul(0.6).add(0.2)).mul(0.35);
      const gum = smoothstep(h12(gc.add(5)).mul(0.012).add(0.01).sub(fwv.mul(0.6)), h12(gc.add(5)).mul(0.012).add(0.01).add(fwv.mul(0.6)), length(xz.sub(gp))).oneMinus()
        .mul(h12(gc.add(9)).lessThan(0.06).select(1, 0));
      pv = pv.mul(float(1).sub(gum.mul(0.35).mul(show(0.03, 3)))).mul(stained);
      // (A place's own paving, above, replaces these.)
      pave.assign(mix(vec3(1), vec3(mix(pv, float(1), pw)), smoothstep(PV - 15, PV, dist).oneMinus()));
    });
    const base = mix(vec3(1), pave, w.pave).toVar();
    const m = vec3(base).toVar();

    If(near.greaterThan(0.002), () => {
      const xz = p.xz;
      const disc = (v, r) => smoothstep(r.sub(fwv.mul(0.6)), r.add(fwv.mul(0.6)), length(v)).oneMinus();
      const stip = (size, seed) => h12(floor(xz.div(size)).add(seed));
      let f = vec3(base);

      // ---- asphalt ----
      const ac = floor(xz.div(0.03)), ah = h22(ac);
      const chip = disc(xz.sub(ac.add(ah.mul(0.5).add(0.25)).mul(0.03)), ah.x.mul(0.004).add(0.006));
      let tar = float(1).add(chip.mul(h12(ac.add(3)).lessThan(0.5).select(0.32, -0.14)).mul(show(0.02, 2)));
      if (!low) tar = tar.mul(n01.x.mul(0.08).add(1));
      f = mix(f, vec3(tar), w.tar);

      // ---- grass, and soil and litter under trees ----
      let g = vec3(1);
      if (!low) {
        // Drift between a yellower and a bluer green over a metre or so, then lighter and darker clumps.
        g = mix(vec3(1), mix(vec3(0.86, 0.97, 0.92), vec3(1.12, 1.06, 0.82), n1.x.mul(0.5).add(0.5)), show(1, 4));
        g = g.mul(n04.y.mul(0.12).add(n01.y.mul(0.14)).add(1));
      }
      g = g.mul(stip(0.06, 31).sub(0.5).mul(0.2).mul(show(0.06, 3)).add(1));             // tufts
      if (low) g = g.mul(stip(0.025, 39).sub(0.5).mul(0.24).mul(show(0.025, 2)).add(1)).mul(stip(0.011, 47).sub(0.5).mul(0.34).mul(show(0.011, 1.5)).add(1));
      else {
        // Blades: three layers of short strokes, one a cell, each lying its own way in its own shade over a dark thatch;
        // the layers' grids turned apart and bent, or the rows show as a weave.
        // (Averages 1, so the lawn keeps its colour where they blur away.)
        const bl = float(0.8).toVar();
        for (const [size, seed, turn] of [[0.036, 39, 0.35], [0.027, 47, 1.25], [0.02, 59, 2.2]]) {
          const ct = Math.cos(turn) / size, st = Math.sin(turn) / size, q = vec2(xz.x.mul(ct).sub(xz.y.mul(st)), xz.x.mul(st).add(xz.y.mul(ct))).add(n01.mul(0.9)).add(n04.mul(1.6)), c = floor(q), h = h22(c.add(seed)), v = fract(q).sub(h.mul(0.5).add(0.25)), a = h12(c.add(seed + 7)).mul(Math.PI), ca = cos(a), sa = sin(a);
          const on = smoothstep(0.045, 0.13, abs(v.y.mul(ca).sub(v.x.mul(sa)))).oneMinus().mul(smoothstep(0.3, 0.5, abs(v.x.mul(ca).add(v.y.mul(sa)))).oneMinus());
          bl.assign(mix(bl, h.x.mul(0.62).add(0.98), on));
        }
        g = g.mul(mix(float(1), bl, show(0.026, 1.5)));
      }
      f = mix(f, g, w.grass);
      // Two scatters of leaves 4–8 cm long on the soil under canopies, each turned its own way, mostly dull brown,
      // some dry and pale.
      let un = vec3(1);
      for (const [size, seed] of [[0.11, 11], [0.075, 29]]) {
        const lc = floor(xz.div(size).add(seed * 0.37)), lh = h22(lc.add(seed));
        const rel = xz.sub(lc.sub(seed * 0.37).add(lh.mul(0.6).add(0.2)).mul(size)), a = h12(lc.add(seed + 6)).mul(Math.PI);
        const ca2 = cos(a), sa2 = sin(a);
        const rot = vec2(rel.x.mul(ca2).add(rel.y.mul(sa2)), rel.y.mul(ca2).sub(rel.x.mul(sa2))).mul(vec2(1, 2.4));
        const leaf = disc(rot, h12(lc.add(seed + 2)).mul(size * 0.1).add(size * 0.17)).mul(h12(lc.add(seed + 9)).lessThan(low ? 0.5 : 0.62).select(1, 0));
        const tone = h12(lc.add(seed + 4));
        un = mix(un, mix(vec3(0.78, 0.68, 0.55), low ? vec3(1.22, 1.02, 0.7) : vec3(1.75, 1.4, 0.92), tone.mul(tone)), leaf.mul(0.8).mul(show(size * 0.5, 3)));
      }
      un = un.mul(stip(0.03, 53).sub(0.5).mul(0.18).mul(show(0.03, 2)).add(1));
      f = mix(f, un, w.under);

      // ---- the lawn's edge: 4 cm of soil just inside it, where mowing and feet wear the grass back ----
      if (le) f = f.mul(float(1).sub(line(le.add(0.04).abs(), 0.03).mul(0.25).mul(show(0.06, 2))));

      // ---- rock: pitched stones on a jittered 0.46 m grid, each its own shade, dark gaps between (distance to the nearest
      // two centres, as Worley's F2 − F1) ----
      const fv = vec3(f).toVar();
      // (Each only where its weight is, so ordinary streets don't pay for them.)
      if (w.rock) If(w.rock.greaterThan(0.002), () => {
        let rk = vec3(1);
        // On a face steeper than about 45° the stones are laid along and up it: laid by plan position, they were drawn out down it.
        // (Along x or along z, whichever the face runs nearer to, so its own direction needn't be measured.)
        const rz = up ? select(up.y.lessThan(0.72), select(up.x.abs().greaterThan(up.z.abs()), vec2(p.z, p.y.negate()), vec2(p.x, p.y.negate())), xz).toVar() : xz, rip = (size, seed) => h12(floor(rz.div(size)).add(seed));
        if (!low) {
          // (The grid is bent by noise a hand's breadth, so the stones' sides aren't straight and no two are of a size.)
          // (A cliff's blocks are larger and taller than wide: each a flat face tilted its own way, so its shade runs across it, with only here and there a dark crack between.)
          const cl = (w.cliff ?? float(0)).greaterThan(0.5).toVar();
          const rc = rz.div(select(cl, vec2(0.9, 1.3), vec2(0.46))).add(n1.mul(select(cl, float(0.45), float(0.22)))).add(n01.mul(select(cl, float(0.02), float(0.05)))).toVar(), cb = floor(rc), f1 = float(9).toVar(), f2 = float(9).toVar(), id = vec2(0).toVar(), own = vec2(0).toVar();
          for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
            const c = cb.add(vec2(a, b)), q = c.add(h22(c.add(61)).mul(0.86).add(0.07)), v = rc.sub(q).toVar(), dd = length(v);
            If(dd.lessThan(f1), () => { f2.assign(f1); f1.assign(dd); id.assign(c); own.assign(v); }).ElseIf(dd.lessThan(f2), () => { f2.assign(dd); });
          }
          // Each stone: its own grey, some warmer, some rusty; rounded, so lighter to the north where the sun stands and dark
          // toward its edge; the gap deep, with weeds in it here and there.
          const e = f2.sub(f1), far = show(0.46, 4), gap = max(smoothstep(0.015, 0.06, e), select(cl, smoothstep(-0.1, 0.5, n3.y.add(n04.y.mul(0.4))).mul(0.55).add(0.45), float(0))), h = h12(id.add(67)), k = h12(id.add(73));
          const hue = mix(vec3(1.02, 0.99, 0.95), mix(vec3(0.95, 0.99, 1.02), vec3(1.06, 0.97, 0.88), step(0.84, k)), step(0.45, k));
          const round = select(cl, own.y.mul(h12(id.add(79)).mul(0.7).sub(0.55)).add(own.x.mul(h.sub(0.5)).mul(1.1)).add(1), smoothstep(0, 0.42, e).mul(0.3).add(0.74).add(own.y.mul(-0.32)).add(own.x.mul(0.1)));
          const stone = hue.mul(h.sub(0.5).mul(0.5).add(1)).mul(round), weed = mix(vec3(0.3, 0.28, 0.25), vec3(0.33, 0.37, 0.23), smoothstep(0.15, 0.6, n3.x.add(n01.y.mul(0.5))));
          rk = mix(vec3(0.94), mix(weed, stone, gap), far);
          // Pale lichen in blotches, and a grain at two sizes.
          rk = rk.mul(smoothstep(0.35, 0.7, n01.y.add(n04.x.mul(0.6))).mul(0.16).add(n01.x.mul(0.1)).add(1))
            .mul(rip(0.014, 71).sub(0.5).mul(0.2).mul(show(0.014, 1.5)).add(rip(0.006, 79).sub(0.5).mul(0.22).mul(show(0.006, 1.5))).add(1));
        } else rk = rk.mul(rip(0.04, 71).sub(0.5).mul(0.16).mul(show(0.04, 2)).add(1));
        fv.assign(mix(fv, rk, w.rock));
      });
      // ---- mud: fine grit and shell, and the pencil roots of grey mangroves (5–8 mm, about 8 cm apart in patches) ----
      if (w.mud) If(w.mud.greaterThan(0.002), () => {
        let md = vec3(1).mul(stip(0.02, 83).sub(0.5).mul(0.14).mul(show(0.02, 2)).add(1));
        const pc = floor(xz.div(0.08)), pp = pc.add(h22(pc.add(89)).mul(0.6).add(0.2)).mul(0.08);
        const peg = disc(xz.sub(pp), h12(pc.add(97)).mul(0.002).add(0.003))
          .mul(h12(pc.add(101)).lessThan(n3.x.mul(0.5).add(0.3)).select(1, 0));
        md = md.mul(float(1).sub(peg.mul(0.55).mul(show(0.012, 2))));
        fv.assign(mix(fv, md, w.mud));
      });
      m.assign(mix(base, fv, near));
    });

    // ---- lawns (out to LAWN m, not on phones): so a lawn reads as grass on the ground, not a green rug on the
    // paving. Mowing stripes 1.3 m wide whose light and dark swap as you walk round them (the blades lie the way the
    // mower went: seen along it they show their pale sides); damper, darker hollows and drier patches a few metres
    // across; paler grass at a glancing view; the longer grass the mower leaves along the edge; the turf standing a
    // few centimetres above the paving, as its shadow on the paving beside it; and the planted beds' mulch, with a
    // steel edge between bed and grass. Drawn for the look, by rule. ----
    const lm = vec3(1).toVar();
    if (ln && !low) If(dist.lessThan(LAWN).and(ln.lessThan(0.06)), () => {
      const xz = p.xz, fi = fwv;
      const V = cameraPosition.sub(p).normalize(), graz = V.y.abs().oneMinus();
      // Stripes: lines of constant mu run along the mowing direction md.
      const mc = Math.cos(GRID), msn = Math.sin(GRID), W_ = 1.3;
      const mu = p.x.mul(mc).add(p.z.mul(msn)), fmu = foot(float(mc), float(msn));
      const tri = abs(fract(mu.div(2 * W_)).sub(0.5)).mul(4).sub(1);
      const sq = tri.div(max(fmu.mul(2 / W_), 0.3)).clamp(-1, 1).mul(showF(W_, 3, fmu));
      const along = V.x.mul(-msn).add(V.z.mul(mc));     // the view along the stripes (0 from straight above)
      const stripe = float(1).add(sq.mul(along.mul(0.16).add(0.04)));
      // Hollows and dry patches.
      const hn = n9.x.mul(0.65).add(n3.x.mul(0.35)).toVar();
      const hol = mix(vec3(1), vec3(0.84, 0.9, 0.83), smoothstep(0.05, 0.55, hn).mul(showF(6, 2, fi)));
      const dry = mix(vec3(1), vec3(1.08, 1.05, 0.9), smoothstep(-0.3, -0.65, hn).mul(showF(6, 2, fi)));
      const sheen = mix(vec3(1), vec3(1.12, 1.1, 0.97), graz.mul(graz).mul(graz));
      // Longer, darker grass for 0.4 m inside the edge (and the bed's inner edge).
      const band = mix(float(0.9), float(1), smoothstep(-0.45, -0.08, le).oneMinus().max(smoothstep(-0.02, 0.02, le)));
      const grassM = vec3(stripe).mul(hol).mul(dry).mul(sheen).mul(band);
      lm.assign(mix(vec3(1), grassM, w.grass));
      // The bed: dark bark mulch in chips, with a steel edge at its inner side.
      const aa = fwv.mul(0.7);
      const inBed = smoothstep(bedW.negate().sub(aa), bedW.negate().add(aa), ln).mul(bedW.greaterThan(0).select(1, 0))
        .mul(smoothstep(BED.near, BED.far, dist).oneMinus()).mul(w.grass.add(w.under).clamp(0, 1));
      const chip = h12(floor(xz.div(0.035)).add(131)).sub(0.5).mul(0.5).mul(showF(0.035, 2, fi)).add(1)
        .mul(n1.y.mul(0.12).add(1));
      const mulch = vec3(0.74, 0.4, 0.55).mul(chip).mul(float(1).sub(line(ln.add(bedW).abs(), 0.006).mul(0.55).mul(show(0.05, 2))));
      lm.assign(mix(lm, mulch, inBed));
      // The turf's (or bed's) lip: its shadow on the paving beside it, 3 cm, a faint line far off.
      const lip = lineF(ln.sub(0.016).abs(), 0.016, fwv).mul(smoothstep(-0.004, 0.004, ln));
      lm.assign(lm.mul(float(1).sub(lip.mul(0.4))));
      lm.assign(mix(vec3(1), lm, smoothstep(LAWN - 30, LAWN, dist).oneMinus()));
    });
    return m.mul(lm).mul(mix(vec3(1), pm, w.pave));
  })();
}
