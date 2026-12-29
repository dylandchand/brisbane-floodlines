// The film finish: what a cinema camera and a lab do to a picture. Film mode only (film.js), on the averaged frame in linear light:
// glow round real lights, a gentle film curve, calmer colour with cooler shadows and warmer lights, softer corners, grain.
//   FILM.finish  true, or any of these to change; a shot's own `finish` goes over the film's.
const LOOK = { expose: 1, glow: 1, curve: 0.42, colour: 0.84, corners: 0.34, grain: 0.17 };
const enc = l => l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055;
const ENC = Float32Array.from({ length: 4097 }, (_, i) => enc(i / 4096)), TINT = [1, 0.6, 0.38], T = 512;

export function makeFinish(w, h) {
  const qw = w >> 2, qh = h >> 2, small = new OffscreenCanvas(qw, qh), sc = small.getContext("2d", { willReadFrequently: true }), hot = new ImageData(qw, qh);
  const soft = [2, 10].map(() => new OffscreenCanvas(w, h)), cs = soft.map(c => c.getContext("2d", { willReadFrequently: true }));
  // Grain a little softer than a pixel, one tile, laid down at a new place each frame.
  const raw = new OffscreenCanvas(T, T), rc = raw.getContext("2d", { willReadFrequently: true }), n = rc.createImageData(T, T), grain = new Float32Array(T * T);
  for (let i = 0; i < n.data.length; i += 4) { n.data[i] = n.data[i + 1] = n.data[i + 2] = 128 + 54 * (Math.random() + Math.random() + Math.random() - 1.5); n.data[i + 3] = 255; }
  rc.putImageData(n, 0, 0); rc.filter = "blur(0.7px)"; rc.drawImage(raw, 0, 0); const g = rc.getImageData(0, 0, T, T).data; for (let i = 0; i < grain.length; i++) grain[i] = (g[i * 4] - 128) / 255;
  const corner = new Float32Array(w * h);
  for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) { const r = Math.min(1, Math.hypot((x / w * 2 - 1) * 0.9, (y / h * 2 - 1) * 0.85) / 1.2); corner[p] = r * r * (3 - 2 * r); }
  // acc: the sum of `count` moments, linear, three to a pixel; into out (ImageData).
  return (acc, count, out, own) => {
    const L = { ...LOOK, ...own }, k = 1 / count, o = out.data, s2l = v => (v / 255) ** 2.2;
    for (let y = 0, i = 0; y < qh; y++) for (let x = 0; x < qw; x++, i += 4) { const j = ((y * 4 + 1) * w + x * 4 + 1) * 3; for (let c = 0; c < 3; c++) hot.data[i + c] = Math.max(0, 255 * enc(Math.min(1, acc[j + c] * k)) - 175) * 3; hot.data[i + 3] = 255; }
    sc.putImageData(hot, 0, 0);
    const [a, b] = cs.map((c, i) => { c.filter = `blur(${[7, 38][i]}px)`; c.imageSmoothingEnabled = true; c.drawImage(small, 0, 0, w, h); return c.getImageData(0, 0, w, h).data; });
    const gx = Math.random() * T | 0, gy = Math.random() * T | 0, q = [0, 0, 0];
    for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) {
      const j = p * 3, i = p * 4, v = (1 - L.corners * corner[p]) * L.expose;
      for (let c = 0; c < 3; c++) q[c] = ENC[Math.min(4096, 4096 * v * (acc[j + c] * k + L.glow * (s2l(a[i + c]) * 0.1 * (c ? TINT[c] : 1) + s2l(b[i + c]) * 0.22 * TINT[c]))) | 0];
      const l = q[0] * 0.2126 + q[1] * 0.7152 + q[2] * 0.0722, sh = 1 - Math.min(1, l * 2), hi = Math.max(0, l * 1.6 - 0.6), gr = grain[((y + gy) % T) * T + (x + gx) % T] * L.grain * (1 - l * 0.55);
      for (let c = 0; c < 3; c++) {
        let u = l + (q[c] - l) * L.colour; u += (u * u * (3 - 2 * u) - u) * L.curve;
        o[i + c] = 255 * (0.012 + u * 0.985 + sh * (c === 0 ? -0.006 : c === 1 ? 0.002 : 0.014) + hi * (c === 0 ? 0.012 : c === 1 ? 0.003 : -0.02) + gr) + 0.5;
      }
      o[i + 3] = 255;
    }
  };
}
