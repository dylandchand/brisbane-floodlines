// A building's outer walls as straight runs, shared by the shop placer (tools/cbd/shops.mjs, which stores a shopfront as
// "run r, from s0 to s1 metres along it") and the page (shopfronts.js, which hangs the sign there). Pure, no DOM.
// Both sides must number the runs alike, so change this only together with a fresh `npm run cbd:shops`.

export function inFlat(x, y, r) {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
    if ((r[i + 1] > y) !== (r[j + 1] > y) && x < r[i] + (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1])) c = !c;
  return c;
}

// A footprint's outer walls joined into straight runs: consecutive edges within 4° and on one line (OSM splits a
// straight wall at every node), each with its outward normal. In footprint metres (x east, y south).
export function wallRuns(b) {
  const list = [];
  for (const ring of b.rings.slice(0, b.n || 1)) {
    const m = ring.length / 2, edges = [];
    for (let e = 0; e < m; e++) {
      const ax = ring[2 * e], ay = ring[2 * e + 1], bx = ring[2 * ((e + 1) % m)], by = ring[2 * ((e + 1) % m) + 1], L = Math.hypot(bx - ax, by - ay);
      if (L < 0.05) continue;
      let nx = (by - ay) / L, ny = -(bx - ax) / L;
      if (inFlat((ax + bx) / 2 + nx * 0.3, (ay + by) / 2 + ny * 0.3, ring)) { nx = -nx; ny = -ny; }
      edges.push({ ax, ay, bx, by, nx, ny });
    }
    for (const e of edges) {
      const last = list[list.length - 1];
      if (last && last.ring === ring && last.nx * e.nx + last.ny * e.ny > 0.9976 && Math.abs((e.ax - last.ax) * last.nx + (e.ay - last.ay) * last.ny) < 0.25) {
        last.bx = e.bx; last.by = e.by;
      } else list.push({ ...e, ring });
    }
  }
  return list;
}

// Which way a run faces as a whole: square to the line between its ends. Its own nx, ny are its first edge's, which can be a short one
// a couple of degrees off, and a metre out at the far end.
export function facing(w) {
  const dx = w.bx - w.ax, dy = w.by - w.ay, L = Math.hypot(dx, dy) || 1, s = dy * w.nx - dx * w.ny < 0 ? -1 : 1;
  return [s * dy / L, -s * dx / L];
}
