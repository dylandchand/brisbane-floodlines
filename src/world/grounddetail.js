// Ground detail near the viewer: what the 1 m street layout and photo survey can't carry. At eye level they were
// soft blotches at your feet; this adds, by surface and only within about 35 m of the camera:
//   footpaths  saw-cut concrete slabs 1.2 m square along the street, stretcher-bond pavers on plazas (more than
//              5 m behind the kerb), each slab or paver its own shade, sand grain and the odd gum spot;
//   asphalt    aggregate chips, a mottle of wear, sealed seams round the resurfaced patches;
//   grass      colour drifting over a metre or so, clumps, tufts and blade-scale stipple;
//   under trees  soil and leaf litter.
// Procedural (nothing downloaded) and returned as a colour multiplier, so the photo survey's colours stay the base.
// Every feature fades to its average (a multiplier of 1) before it is a few pixels across, measured with fwidth
// of the world position, so nothing shimmers at middle distance; fwidth and texture reads stay outside the branch
// that skips the work far from the camera (WGSL allows derivatives only in uniform control flow).
import { Fn, If, vec2, vec3, float, floor, fract, abs, min, max, dot, length, smoothstep, mix, cos, sin, atan, round, select, cameraPosition, mx_noise_float } from "three/tsl";

const NEAR = 36;                          // m: no detail past this
const GRID = 48.5 * Math.PI / 180;         // the CBD street grid's bearing (OSM roads, 48–49° and 58° in local axes)
const STEP = 10 * Math.PI / 180;           // joints turn with the kerb in 10° steps, centred on the grid's bearing

// Dave Hoskins' hashes (no sin): one and two values per cell.
function h12(q) {
  let p3 = fract(vec3(q.x, q.y, q.x).mul(0.1031));
  p3 = p3.add(dot(p3, p3.yzx.add(33.33)));
  return fract(p3.x.add(p3.y).mul(p3.z));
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

// p: world position; w: { pave, tar, grass, under } weights (0–1); d: kerb distance in m (or null); ang: kerbAngle
// (or null); patch: { n, fw } the asphalt patch field and its fwidth (or null); fw: metres per pixel; low: phones.
export function groundDetail({ p, w, d = null, ang = null, patch = null, fw, low = false }) {
  return Fn(() => {
    const m = vec3(1).toVar();
    const dist = p.sub(cameraPosition).length();
    // Derivative-based values are taken here, before the branch.
    const fwv = max(fw, 1e-5).toVar();
    const angV = (ang ?? float(GRID)).toVar();
    const pn = patch ? patch.n.toVar() : null, pfw = patch ? max(patch.fw, 1e-6).toVar() : null;
    const near = smoothstep(NEAR - 10, NEAR, dist).oneMinus().toVar();
    If(near.greaterThan(0.002), () => {
      const xz = p.xz;
      // 1 once a feature of `size` m spans 2·px pixels or more, 0 by the time it spans px.
      const show = (size, px = 4) => smoothstep(size / (2 * px), size / px, fwv).oneMinus();
      // A line `hw` m either side of dist 0, box-filtered: thinner than a pixel, it draws a pixel at lower contrast.
      const line = (dd, hw) => smoothstep(float(hw).sub(fwv.mul(0.6)), float(hw).add(fwv.mul(0.6)), dd).oneMinus().mul(min(float(1), float(2 * hw).div(fwv)));
      const disc = (v, r) => smoothstep(r.sub(fwv.mul(0.6)), r.add(fwv.mul(0.6)), length(v)).oneMinus();
      const stip = (size, seed) => h12(floor(xz.div(size)).add(seed));
      let f = vec3(1);

      // ---- paving ----
      const ca = cos(angV), sa = sin(angV);
      const u = p.x.mul(ca).add(p.z.mul(sa)), v = p.z.mul(ca).sub(p.x.mul(sa));
      const edge = (t, size) => float(0.5).sub(abs(fract(t).sub(0.5))).mul(size);     // m to the nearest joint
      // Slabs, 1.2 m, saw cuts 1 cm wide.
      const su = u.div(1.2), sv = v.div(1.2);
      const slab = float(1).add(h12(floor(vec2(su, sv))).sub(0.5).mul(0.07).mul(show(1.2, 3)))
        .mul(float(1).sub(line(min(edge(su, 1.2), edge(sv, 1.2)), 0.005).mul(0.32).mul(show(1.2, 6))));
      // Pavers, 0.4 × 0.2 m in stretcher bond, 3 mm joints, more varied in tone.
      const row = floor(v.div(0.2)), pu = u.div(0.4).add(row.mul(0.5));
      const paver = float(1).add(h12(vec2(floor(pu), row).add(71)).sub(0.5).mul(0.1).mul(show(0.2, 3)))
        .mul(float(1).sub(line(min(edge(pu, 0.4), edge(v.div(0.2), 0.2)), 0.003).mul(0.35).mul(show(0.2, 5))));
      const plaza = d ? smoothstep(4.5, 5.5, d) : float(0);
      let pave = mix(slab, paver, plaza);
      // Sand and cement grain, and the odd dark gum spot.
      pave = pave.mul(stip(0.025, 13).sub(0.5).mul(0.07).mul(show(0.025, 2)).add(1));
      const gc = floor(xz.div(0.35)), gp = gc.add(h22(gc).mul(0.6).add(0.2)).mul(0.35);
      const gum = disc(xz.sub(gp), h12(gc.add(5)).mul(0.012).add(0.01)).mul(h12(gc.add(9)).lessThan(0.06).select(1, 0));
      pave = pave.mul(float(1).sub(gum.mul(0.35).mul(show(0.03, 3))));
      f = mix(f, vec3(pave), w.pave);

      // ---- asphalt ----
      const ac = floor(xz.div(0.03)), ah = h22(ac);
      const chip = disc(xz.sub(ac.add(ah.mul(0.5).add(0.25)).mul(0.03)), ah.x.mul(0.004).add(0.006));
      let tar = float(1).add(chip.mul(h12(ac.add(3)).lessThan(0.5).select(0.32, -0.14)).mul(show(0.02, 2)));
      if (!low) tar = tar.mul(mx_noise_float(xz.mul(6)).mul(0.07).mul(show(0.16, 4)).add(1));
      if (pn) {
        // Sealed seams where the resurfaced patches (ground.js) meet the old surface: 6 cm of dark, glossy bitumen.
        const metres = abs(pn.sub(0.32)).div(pfw).mul(fwv);
        tar = tar.mul(float(1).sub(line(metres, 0.03).mul(0.38).mul(show(0.06, 2))));
      }
      f = mix(f, vec3(tar), w.tar);

      // ---- grass, and soil and litter under trees ----
      let g = vec3(1);
      if (!low) {
        const n1 = mx_noise_float(xz.mul(0.9)), n2 = mx_noise_float(xz.mul(4.5).add(17));
        // Drift between a yellower and a bluer green over a metre or so, then lighter and darker clumps.
        g = mix(vec3(1), mix(vec3(0.86, 0.97, 0.92), vec3(1.12, 1.06, 0.82), n1.mul(0.5).add(0.5)), show(1, 4));
        g = g.mul(n2.mul(0.18).mul(show(0.25, 4)).add(1));
      }
      g = g.mul(stip(0.06, 31).sub(0.5).mul(0.2).mul(show(0.06, 3)).add(1));             // tufts
      g = g.mul(stip(0.025, 39).sub(0.5).mul(0.24).mul(show(0.025, 2)).add(1));          // blades
      g = g.mul(stip(0.011, 47).sub(0.5).mul(0.34).mul(show(0.011, 1.5)).add(1));
      f = mix(f, g, w.grass);
      // Leaf litter: brown and yellow leaves 6–9 cm long on the soil under canopies.
      // Two scatters of leaves 4–8 cm long, each turned its own way, mostly dull brown, some dry and pale.
      let un = vec3(1);
      for (const [size, seed] of [[0.11, 11], [0.075, 29]]) {
        const lc = floor(xz.div(size).add(seed * 0.37)), lh = h22(lc.add(seed));
        const rel = xz.sub(lc.sub(seed * 0.37).add(lh.mul(0.6).add(0.2)).mul(size)), a = h12(lc.add(seed + 6)).mul(Math.PI);
        const ca2 = cos(a), sa2 = sin(a);
        const rot = vec2(rel.x.mul(ca2).add(rel.y.mul(sa2)), rel.y.mul(ca2).sub(rel.x.mul(sa2))).mul(vec2(1, 2.4));
        const leaf = disc(rot, h12(lc.add(seed + 2)).mul(size * 0.1).add(size * 0.17)).mul(h12(lc.add(seed + 9)).lessThan(0.5).select(1, 0));
        const tone = h12(lc.add(seed + 4));
        un = mix(un, mix(vec3(0.82, 0.72, 0.58), vec3(1.22, 1.02, 0.7), tone.mul(tone)), leaf.mul(0.75).mul(show(size * 0.5, 3)));
      }
      un = un.mul(stip(0.03, 53).sub(0.5).mul(0.18).mul(show(0.03, 2)).add(1));
      f = mix(f, un, w.under);
      m.assign(mix(vec3(1), f, near));
    });
    return m;
  })();
}
