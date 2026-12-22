// The building card's drawing: an adult 1.7 m tall standing in the water, and the three real floods as three bars, all
// to one scale, so "2.21 m" can be seen without reading it. The same drawing goes on the card (as SVG, ui/inspect.js)
// and on the share picture (on a canvas, ui/sharecard.js): figure() lays it out once as a list of shapes, and svg() and
// paint() draw that list.
//
// In the person's place the pale water stands at the flood's deepest there (the card's large number) and the stronger
// water at the depth now. The scale is the tallest thing drawn: the person, or the deepest of the floods, in which
// case the person is drawn smaller with it.
export const ADULT = 1.7;   // m
const WET = 0.05;           // m: less than this is dry, as everywhere on the card

// The adult, 100 units tall, feet at y = 0 and up negative.
const HEAD = "M0-99.6a6.6 6.9 0 1 1 0 13.8a6.6 6.9 0 1 1 0-13.8Z";
const BODY = "M-6.6-84H6.6C11.2-84 13.6-81 13.6-76.6V-50.5a2.4 2.4 0 0 1-4.8 0V-72.5H8.3V-3.4a3.45 3.45 0 0 1-6.9 0V-43.5H-1.4V-3.4a3.45 3.45 0 0 1-6.9 0V-72.5H-8.8V-50.5a2.4 2.4 0 0 1-4.8 0V-76.6C-13.6-81-11.2-84-6.6-84Z";

// Lay the drawing out in W × H px. rows: [{ label, d (m, or null: not known), on (the flood showing) }]; depth: the
// water the person stands in (m); now: the water there now (m); fs: the lettering's size. Returns a list of shapes.
export function figure({ W, H, rows, depth, now = 0, fs = 12 }) {
  const out = [], foot = H - fs * 1.5, head = fs * 1.55, tall = foot - head;
  const top = Math.max(ADULT, depth || 0, now || 0, ...rows.map(r => r.d || 0)), k = tall / top;   // px a metre
  const man = Math.round(W * (rows.length ? 0.23 : 0.4)), gap = fs * 0.5;
  const y = d => foot - d * k;
  // the person, then the water over their legs
  out.push({ t: "path", d: HEAD + BODY, x: man / 2, y: foot, s: ADULT * k / 100, c: "man" });
  if (depth >= WET) out.push({ t: "rect", x: 0, y: y(depth), w: man, h: depth * k, c: "water" });
  if (now >= WET) out.push({ t: "rect", x: 0, y: y(now), w: man, h: now * k, c: "now" });
  if (depth >= WET) out.push({ t: "rect", x: 0, y: y(depth) - 1, w: man, h: Math.max(2, fs / 6), c: "level" });
  out.push({ t: "text", x: man / 2, y: H - fs * 0.25, s: "Adult", c: "mute", fs });
  // the floods
  const x0 = man + fs * 0.9, bw = (W - x0 - gap * (rows.length - 1)) / Math.max(1, rows.length);
  rows.forEach((r, i) => {
    const x = x0 + i * (bw + gap), wet = r.d >= WET;
    if (wet) out.push({ t: "rect", x, y: y(r.d), w: bw, h: r.d * k, c: r.on ? "bar-on" : "bar" });
    if (wet && r.on) out.push({ t: "rect", x, y: y(r.d) - 1, w: bw, h: Math.max(2, fs / 6), c: "level" });
    out.push({ t: "text", x: x + bw / 2, y: (wet ? y(r.d) : foot) - fs * 0.45, s: r.d == null ? "–" : wet ? `${r.d.toFixed(2)} m` : "dry", c: !wet ? (r.on ? "lab" : "mute") : r.on ? "lab-on" : "lab", fs, b: wet || r.on });
    out.push({ t: "text", x: x + bw / 2, y: H - fs * 0.25, s: r.label, c: !r.on ? "mute" : wet ? "lab-on" : "lab", fs, b: r.on });
  });
  out.push({ t: "rect", x: 0, y: foot, w: W, h: Math.max(1, fs / 12), c: "ground" });
  return out;
}

const r1 = v => +v.toFixed(1);
// As the inside of an <svg>, coloured by class (inspect.css).
export const svg = list => list.map(p =>
  p.t === "rect" ? `<rect class="f-${p.c}" x="${r1(p.x)}" y="${r1(p.y)}" width="${r1(p.w)}" height="${r1(p.h)}"/>`
  : p.t === "path" ? `<path class="f-${p.c}" transform="translate(${r1(p.x)} ${r1(p.y)}) scale(${p.s.toFixed(4)})" d="${p.d}"/>`
  : `<text class="f-${p.c}${p.b ? " b" : ""}" x="${r1(p.x)}" y="${r1(p.y)}" text-anchor="middle">${p.s}</text>`).join("");

// On a canvas at x, y; ink: { man, water, … } colours by the same names; font: (px, bold) → a CSS font.
export function paint(g, list, x, y, ink, font) {
  g.save(); g.translate(x, y);
  for (const p of list) {
    g.fillStyle = ink[p.c];
    if (p.t === "rect") g.fillRect(p.x, p.y, p.w, p.h);
    else if (p.t === "path") { g.save(); g.translate(p.x, p.y); g.scale(p.s, p.s); g.fill(new Path2D(p.d)); g.restore(); }
    else { g.font = font(p.fs, p.b); g.textAlign = "center"; g.fillText(p.s, p.x, p.y); }
  }
  g.restore();
}
