// A bridge way's line cut into steps of at most `step` metres, the same way in tools/cbd/decks.mjs (which measures
// the deck at each point) and src/world/bridges.js (which draws it), so the measured heights line up with the points.
// Pure: no DOM or three.js. `pts` is flat [x, y, …]; `z` (optional) is one height or null per point of `pts`, and is
// carried along: a new point between two known heights takes the height between them, else null.
export const STEP = 5;

export function densify(pts, z = null, step = STEP) {
  const xs = [pts[0]], ys = [pts[1]], s = [0], zs = [z ? z[0] : null];
  for (let k = 2; k < pts.length; k += 2) {
    const px = pts[k - 2], py = pts[k - 1], x = pts[k], y = pts[k + 1], L = Math.hypot(x - px, y - py);
    const m = Math.max(1, Math.ceil(L / step - 1e-6)), za = z ? z[k / 2 - 1] : null, zb = z ? z[k / 2] : null;
    for (let q = 1; q <= m; q++) {
      xs.push(px + (x - px) * q / m); ys.push(py + (y - py) * q / m); s.push(s[s.length - 1] + L / m);
      zs.push(q === m ? zb : za != null && zb != null ? za + (zb - za) * q / m : null);
    }
  }
  return { xs, ys, s, z: zs };
}
