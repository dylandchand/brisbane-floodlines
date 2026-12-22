// Fills the spare fourth channel of the ground's street map (wearmaps.js): reads streets.webp again, off the main thread, and
// hands it back as RGBA bytes.
//   A, on the road (up to 2.1 m behind the kerb line): how many lanes across the road this is, −1 … 7, as 1 … 254. It rises
//      evenly across the lanes, so read between the 1 m texels it is exact: whole numbers are the lanes' edges, the halves
//      their middles. 0 off any road, and in the middle of a junction, where the traffic crosses.
//   A, behind the kerb: how far the nearest building's wall is, 0 … 4 m as 0 … 250.
// The lanes and walls are OpenStreetMap's, as drawn.
const pixels = async url => {
  const r = await fetch(url, { cache: "force-cache" }); if (!r.ok) throw new Error(url + " " + r.status);
  const b = await createImageBitmap(await r.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const c = new OffscreenCanvas(b.width, b.height), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(b, 0, 0);
  return { w: b.width, h: b.height, d: new Uint8Array(g.getImageData(0, 0, b.width, b.height).data.buffer) };
};
// Every texel within `pad` m of the segment a–b: f(index, across (signed, right of a → b), along (0 … length)).
function along(M, m, ax, ay, bx, by, pad, f) {
  const L = Math.hypot(bx - ax, by - ay); if (L < 0.05) return;
  const dx = (bx - ax) / L, dy = (by - ay) / L, { w, h } = M;
  const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - pad) / m)), i1 = Math.min(w - 1, Math.ceil((Math.max(ax, bx) + pad) / m));
  const j0 = Math.max(0, Math.floor((Math.min(ay, by) - pad) / m)), j1 = Math.min(h - 1, Math.ceil((Math.max(ay, by) + pad) / m));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const x = (i + 0.5) * m - ax, y = (j + 0.5) * m - ay, s = x * dx + y * dy, t = -x * dy + y * dx;
    if (Math.abs(t) <= pad && s >= -pad && s <= L + pad) f(j * w + i, t, s, L);
  }
}
const BACK = 6.1 * 255 / 16;                      // the kerb distance (streets R) 2.1 m behind the kerb
const CLASS = { service: 0, living_street: 1, busway: 1, residential: 2, unclassified: 2, tertiary: 3, secondary: 4, primary: 5, trunk: 6, motorway: 6 };

function lanes(M, m, roads) {
  const { w, h, d } = M, n = w * h, mine = new Uint16Array(n), best = new Float32Array(n);
  for (let k = 0; k < n; k++) d[4 * k + 3] = d[4 * k] < BACK ? 0 : 250;            // road: no lane yet; behind the kerb: no wall near
  const order = roads.map((r, k) => k).sort((a, b) => (CLASS[roads[a].c] ?? 0) * 100 + roads[a].k - (CLASS[roads[b].c] ?? 0) * 100 - roads[b].k);
  order.forEach((ri, o) => {
    const r = roads[ri], p = r.p, wc = r.t, lw = wc / r.l, pad = r.k / 2 + 2.6;
    for (let k = 0; k + 3 < p.length; k += 2) along(M, m, p[k], p[k + 1], p[k + 2], p[k + 3], pad, (q, t, s, L) => {
      const over = s < 0 ? -s : s > L ? s - L : 0;
      if (over > (k === 0 && s < 0 || k + 5 > p.length && s > L ? 0.5 : pad) || d[4 * q] >= BACK || d[4 * q + 2] < 20) return;
      const dist = Math.hypot(t, over);
      if (mine[q] === o + 1 && best[q] <= dist) return;
      mine[q] = o + 1; best[q] = dist;
      d[4 * q + 3] = Math.max(1, Math.min(254, Math.round(((t + wc / 2) / lw + 1) / 8 * 253 + 1)));
    });
  });
}
// Where three or more arms of streets meet: [x, y, half the widest one's width, arms].
function junctions(roads) {
  const at = new Map();
  for (const r of roads) {
    if ((CLASS[r.c] ?? 0) < 2) continue;
    for (let k = 0, p = r.p; k < p.length; k += 2) {
      const id = p[k].toFixed(1) + " " + p[k + 1].toFixed(1), j = at.get(id) || [p[k], p[k + 1], 0, 0];
      j[2] = Math.max(j[2], r.k / 2); j[3] += k === 0 || k + 3 > p.length ? 1 : 2;
      at.set(id, j);
    }
  }
  return [...at.values()].filter(j => j[3] > 2);
}
function clear(M, m, J) {
  const { w, h, d } = M;
  for (const [x, y, r] of J) {
    const R = r + 2.5, i0 = Math.max(0, Math.floor((x - R) / m)), i1 = Math.min(w - 1, Math.ceil((x + R) / m)), j0 = Math.max(0, Math.floor((y - R) / m)), j1 = Math.min(h - 1, Math.ceil((y + R) / m));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const q = 4 * (j * w + i); if (Math.hypot((i + 0.5) * m - x, (j + 0.5) * m - y) < R && d[q] < BACK) d[q + 3] = 0; }
  }
}
function walls(M, m, rings) {
  const { d } = M;
  for (const r of rings) for (let k = 0; k < r.length; k += 2) {
    const a = (k + 2) % r.length;
    along(M, m, r[k], r[k + 1], r[a], r[a + 1], 4, (q, t, s, L) => {
      if (d[4 * q] < BACK) return;
      const v = Math.hypot(t, s < 0 ? s : s > L ? s - L : 0) / 4 * 250;
      if (v < d[4 * q + 3]) d[4 * q + 3] = Math.round(v);
    });
  }
}
onmessage = async ({ data: { url, roads, rings, width } }) => {
  try {
    const M = await pixels(url), m = width / M.w;
    lanes(M, m, roads); clear(M, m, junctions(roads)); walls(M, m, rings);
    postMessage(M, [M.d.buffer]);
  } catch (e) { postMessage({ error: e.message }); }
};
