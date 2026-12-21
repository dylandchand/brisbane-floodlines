// Decodes the packed street materials into one array texture's bytes and makes its water-ripple layer (materials.js).
let SIZE = 1024;
async function pixels(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + " " + r.status);
  const b = await createImageBitmap(await r.blob(), { colorSpaceConversion: "none" }), c = new OffscreenCanvas(SIZE, SIZE), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(b, 0, 0, SIZE, SIZE); return g.getImageData(0, 0, SIZE, SIZE).data;
}
// A tile of small waves, as slopes: 90 sine waves that repeat over the tile, most within 60° of one direction (a
// breeze) and the rest any way (walls and legs send them back), shorter ones lower, sharpened at the crests.
function waterRipples() {
  let a = 7; const r = () => ((a = (a * 16807) % 2147483647) / 2147483647), W = [];
  while (W.length < 90) {
    const n = 2 + Math.floor(46 * r() ** 1.8), th = r() < 0.7 ? (r() - 0.5) * 2.1 : r() * 6.283, i = Math.round(n * Math.cos(th)), j = Math.round(n * Math.sin(th));
    if (i || j) W.push([i, j, r() * 6.283, 1 / Math.hypot(i, j) ** 0.75]);
  }
  const s = new Float32Array(SIZE * SIZE * 2), T = 2 * Math.PI / SIZE, sn = new Float64Array(SIZE), cs = new Float64Array(SIZE); let m = 0;
  for (const [i, j, ph, A] of W) {
    const l = Math.hypot(i, j), gx = A * i / l, gy = A * j / l;
    for (let x = 0; x < SIZE; x++) { sn[x] = Math.sin(T * i * x); cs[x] = Math.cos(T * i * x); }
    for (let y = 0, k = 0; y < SIZE; y++) {
      const sy = Math.sin(T * j * y + ph), cy = Math.cos(T * j * y + ph);
      for (let x = 0; x < SIZE; x++, k += 2) { const q = (cs[x] * cy - sn[x] * sy) * (1 + 0.35 * (sn[x] * cy + cs[x] * sy)); s[k] += gx * q; s[k + 1] += gy * q; }
    }
  }
  for (const v of s) m += v * v; m = Math.sqrt(m / s.length) * 3;
  const o = new Uint8Array(SIZE * SIZE * 4), b = v => 127.5 + 127.5 * Math.max(-1, Math.min(1, v / m));
  for (let k = 0; k < SIZE * SIZE; k++) { o[k * 4] = b(s[k * 2]); o[k * 4 + 1] = b(s[k * 2 + 1]); o[k * 4 + 2] = o[k * 4 + 3] = 255; }
  return o;
}
onmessage = async ({ data }) => {
  try {
    SIZE = data.size; const N = data.files.length, L = SIZE * SIZE * 4, out = new Uint8Array(L * (N * 2 + 1));
    await Promise.all(data.files.map(async (f, k) => {
      const [c, n] = await Promise.all([pixels(f + "-c.avif"), pixels(f + "-n.avif")]), o = out.subarray(k * L), q = out.subarray((k + N) * L);
      for (let i = 0; i < L; i += 4) { o[i] = c[i]; o[i + 1] = c[i + 1]; o[i + 2] = c[i + 2]; o[i + 3] = n[i + 2]; q[i] = n[i]; q[i + 1] = n[i + 1]; q[i + 2] = q[i + 3] = 255; }
    }));
    out.set(waterRipples(), 2 * N * L);
    postMessage({ out }, [out.buffer]);
  } catch (e) { postMessage({ error: e.message }); }
};
