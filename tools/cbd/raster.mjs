// Rasterising helpers on a regular grid whose cell (i, j) covers [i·cell, (i+1)·cell) × [j·cell, (j+1)·cell)
// in local metres (x east, y south). A cell counts as inside when its centre is.

// Even-odd scanline fill over all rings together (outer rings and holes alike). Calls hit(i, j).
export function fillRings(rings, NX, NY, cell, hit) {
  let y0 = Infinity, y1 = -Infinity;
  for (const r of rings) for (let k = 1; k < r.length; k += 2) { y0 = Math.min(y0, r[k]); y1 = Math.max(y1, r[k]); }
  const j0 = Math.max(0, Math.floor(y0 / cell - 0.5)), j1 = Math.min(NY - 1, Math.ceil(y1 / cell));
  const xs = [];
  for (let j = j0; j <= j1; j++) {
    const y = (j + 0.5) * cell;
    xs.length = 0;
    for (const r of rings) {
      const n = r.length / 2;
      for (let k = 0; k < n; k++) {
        const ax = r[2 * k], ay = r[2 * k + 1], b = (k + 1) % n, bx = r[2 * b], by = r[2 * b + 1];
        if ((ay > y) !== (by > y)) xs.push(ax + (bx - ax) * (y - ay) / (by - ay));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil(xs[k] / cell - 0.5)), i1 = Math.min(NX - 1, Math.floor(xs[k + 1] / cell - 0.5));
      for (let i = i0; i <= i1; i++) hit(i, j);
    }
  }
}

// Cells whose centre lies within `hw` metres of the polyline [x, y, x, y, ...].
export function strokeLine(pts, hw, NX, NY, cell, hit) {
  for (let k = 0; k + 3 < pts.length; k += 2) {
    const ax = pts[k], ay = pts[k + 1], bx = pts[k + 2], by = pts[k + 3];
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-9;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - hw) / cell)), i1 = Math.min(NX - 1, Math.floor((Math.max(ax, bx) + hw) / cell));
    const j0 = Math.max(0, Math.floor((Math.min(ay, by) - hw) / cell)), j1 = Math.min(NY - 1, Math.floor((Math.max(ay, by) + hw) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = (i + 0.5) * cell, py = (j + 0.5) * cell;
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2));
      const ex = ax + t * dx - px, ey = ay + t * dy - py;
      if (ex * ex + ey * ey <= hw * hw) hit(i, j);
    }
  }
}

// Clip a closed ring [x, y, ...] (no repeated last point) to the rectangle [0, W] × [0, H].
export function clipRing(r, W, H) {
  let pts = [];
  for (let k = 0; k < r.length; k += 2) pts.push([r[k], r[k + 1]]);
  const edges = [[p => p[0] >= 0, (a, b) => cut(a, b, 0, 0)], [p => p[0] <= W, (a, b) => cut(a, b, 0, W)],
    [p => p[1] >= 0, (a, b) => cut(a, b, 1, 0)], [p => p[1] <= H, (a, b) => cut(a, b, 1, H)]];
  function cut(a, b, ax, v) { const t = (v - a[ax]) / (b[ax] - a[ax]); return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]; }
  for (const [inside, inter] of edges) {
    const out = [];
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k], b = pts[(k + 1) % pts.length], ia = inside(a), ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) out.push(inter(a, b));
    }
    pts = out;
    if (!pts.length) break;
  }
  return pts.flat();
}

export function pointInRings(x, y, rings) {
  let c = false;
  for (const r of rings) {
    const n = r.length / 2;
    for (let k = 0, m = n - 1; k < n; m = k++) {
      const ax = r[2 * k], ay = r[2 * k + 1], bx = r[2 * m], by = r[2 * m + 1];
      if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) c = !c;
    }
  }
  return c;
}

export function ringArea(r) {
  let a = 0;
  const n = r.length / 2;
  for (let k = 0, m = n - 1; k < n; m = k++) a += (r[2 * m] - r[2 * k]) * (r[2 * m + 1] + r[2 * k + 1]);
  return a / 2;
}
