// Leaves for the trees (trees.js) and the planted beds (lawnedge.js): sprays of foliage drawn in code on a canvas
// (no photographs), the quads that carry them, and the materials.
//
// A crown is a set of clumps, and a clump is a cloud of cards, each a flat spray of leaves on its twig, over a small
// dark lumpy core that stops the sky showing straight through. Until 22 Dec 2026 it was the other way round: a solid
// lumpy ball with leaves stuck on it, which read as a balloon from below and as a green ball from the map.
//
// Distance: one build of cards covers every distance. The cards of a clump are in a fixed random order; as the camera
// draws away the last in the order shrink to nothing and the rest grow to cover for them (`keep`), all by distance in
// the vertex shader. The coarser geometries that trees.js swaps in farther out are the same cards with the ones that
// have already gone left off, so a swap changes nothing on screen.
//
// Edges: the texture's clear parts carry the leaves' own colour, not black (a canvas's clear pixels are black, and
// averaging them in drew a black speckle round every crown), its smaller copies (mipmaps) keep the share of a spray
// that is leaf, so crowns don't thin out with distance, and where the scene is multisampled a leaf's edge covers part
// of a pixel (alpha to coverage) instead of all or nothing.
import * as THREE from "three/webgpu";
import { positionGeometry, positionLocal, vec2, vec3, vec4, float, varying, texture, uniform, uv, smoothstep, mix, distance, mrt,
  cameraPosition, positionWorld, normalize, attribute, floor, mod, length, dot, sin, cos, Fn, select, fwidth, dFdx, dFdy, cross, max, transformNormalToView, normalGeometry } from "three/tsl";
import { rng } from "./layout.js";
import { quality, renderer, params } from "../render/engine.js";
// Film mode, 0 to 1: duller, darker leaves, as a camera sees them in low light (in the morning photographs of the flood they are near black-green).
const FILM = import.meta.env.DEV && params.has("film");
export const uDullLeaf = uniform(0);
const dull = c => FILM ? mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))).mul(vec3(0.62, 0.72, 0.58)), uDullLeaf.mul(0.75)) : c.mul(mix(ON_FOOT, vec3(1), uMapLook));
// On foot leaves are darker and a cooler green than from the map: beside photographs of the same streets (31 Dec 2026) the city's figs and
// tuckeroos stood nearly black-green against the sky, and ours a pale yellow-green.
const ON_FOOT = vec3(0.66, 0.74, 0.62);
import { uSun, uMapLook } from "../render/sky.js";
import { leafSway } from "./wind.js";
import { whole } from "./pace.js";

// The viewer's position, for everything that changes with distance: the same in the shadow, mirror and probe passes,
// whose own cameras stand elsewhere. And world metres a pixel covers per metre from the camera, for fading detail
// before it is a few pixels across. trees.js sets both each frame.
export const uEye = uniform(new THREE.Vector3());
export const uPix = uniform(0.0008);
// How much farther out than usual the leaves thin (film mode, which has no frame budget: 160 m of full crowns for 90).
export const uReach = uniform(1);
const away = p => distance(uEye, p).div(uReach);

// The four sprays, by kind (the atlas's top row), and under each the same foliage as seen from farther off, a mass of
// small leaves for the few, larger cards that stand in for many: 0 broad oval leaves (figs, brush box, most street trees), 1 long hanging sickle leaves
// (eucalypts), 2 fine ferny leaves (poinciana, jacaranda: the umbrella crowns), 3 ropes of short needles (hoop pine).
export const KIND = { round: 0, column: 0, fig: 0, palm: 0, eucalypt: 1, bamboo: 1, umbrella: 2, conifer: 3 };

// A texel: R how light the leaf is there, G and B which way it is tilted (each leaf its own, 0.5 flat), A covered.
let atlas = null;
export const leafAtlas = () => atlas || whole(atlasPieces());
export function* atlasPieces() {   // (a piece at a time: pace.js)
  if (atlas) return atlas;
  const N = quality === "low" ? 256 : 512, cv = document.createElement("canvas"); cv.width = N * 4; cv.height = N * 2;
  const g = cv.getContext("2d", { willReadFrequently: true }), r = rng(2718);
  g.scale(N, N); g.lineCap = "round"; g.lineJoin = "round";
  const tone = (l, a, b) => `rgb(${Math.round(255 * Math.min(1, Math.max(0.02, l)))},${Math.round(255 * a)},${Math.round(255 * b)})`;
  const twig = (x0, y0, x1, y1, w, bow = 0) => {
    g.strokeStyle = tone(0.24, 0.5, 0.5); g.lineWidth = w; g.beginPath(); g.moveTo(x0, y0);
    g.quadraticCurveTo((x0 + x1) / 2 + (y1 - y0) * bow, (y0 + y1) / 2 - (x1 - x0) * bow, x1, y1); g.stroke();
  };
  // One leaf from its foot (x, y) along angle a: two halves of slightly different tone either side of a pale midrib.
  // bend curves it (sickle leaves); wide is where along it it is widest.
  const leaf = (x, y, a, L, W, l, bend = 0, wide = 0.42) => {
    const t1 = r(), t2 = r(), half = (s, k) => {
      g.fillStyle = tone(l * k, t1 * 0.8 + 0.1 + s * 0.08, t2 * 0.8 + 0.1);
      g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(L * wide * 0.5, s * W + bend * L * 0.3, L * (wide + 0.25), s * W * 0.9 + bend * L * 0.9, L, bend * L);
      g.quadraticCurveTo(L * 0.5, bend * L * 0.35, 0, 0); g.fill();
    };
    g.save(); g.translate(x, y); g.rotate(a);
    half(1, 0.88); half(-1, 1.08);
    g.strokeStyle = tone(l * 1.28, t1 * 0.8 + 0.1, t2 * 0.8 + 0.1); g.lineWidth = W * 0.09;
    g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(L * 0.5, bend * L * 0.35, L * 0.94, bend * L * 0.94); g.stroke();
    g.restore();
  };
  // Each spray in its own cell, its twig's foot at the bottom middle, growing up; kept 3% inside the cell.
  const cell = (k, draw) => { g.save(); g.translate(k % 4, k >> 2); g.beginPath(); g.rect(0.012, 0.012, 0.976, 0.976); g.clip(); draw(); g.restore(); };
  const UPW = -Math.PI / 2;
  // Side twigs either side of a stem: [foot x, y, tip x, y, angle].
  const branch = (n, reach, spread, y0 = 0.9, y1 = 0.2) => Array.from({ length: n }, (_, k) => {
    const u = k / (n - 1), y = y0 + (y1 - y0) * u, s = k % 2 ? 1 : -1, x = 0.5 + 0.03 * Math.sin(u * 5), a = UPW + s * (spread - u * spread * 0.55 + (r() - 0.5) * 0.25), L = reach * (0.75 + 0.35 * Math.sin(Math.PI * (0.25 + u * 0.7)));
    return [x, y, x + Math.cos(a) * L, y + Math.sin(a) * L, a];
  });
  yield; cell(0, () => {
    twig(0.5, 1, 0.5, 0.22, 0.014, 0.03);
    const tw = branch(13, 0.35, 1.2, 0.93, 0.18);
    for (const [x0, y0, x1, y1] of tw) twig(x0, y0, x1, y1, 0.007, 0.06);
    // Leaves behind first and darker, then those in front, in whorls toward the ends of the twigs.
    for (let layer = 0; layer < 3; layer++) for (const [x0, y0, x1, y1, a] of [...tw, [0.5, 0.4, 0.5, 0.18, UPW]]) for (let k = 0; k < 6; k++) {
      const u = 0.22 + 0.78 * (k + r() * 0.8) / 6, x = x0 + (x1 - x0) * u, y = y0 + (y1 - y0) * u, s = (k + layer) % 2 ? 1 : -1;
      const L = 0.066 + r() * 0.034;
      leaf(x, y, a + s * (0.35 + r() * 0.75) * (1.25 - u * 0.6), L, L * (0.27 + r() * 0.07), 0.42 + layer * 0.13 + r() * 0.16);
    }
  });
  yield; cell(1, () => {
    twig(0.5, 1, 0.5, 0.2, 0.012, -0.05);
    const tw = branch(8, 0.32, 1.25, 0.92, 0.16);
    for (const [x0, y0, x1, y1] of tw) twig(x0, y0, x1, y1, 0.006, 0.12);
    // Sickle leaves hang from their twigs, whichever way the twig grows.
    for (let layer = 0; layer < 3; layer++) for (const [x0, y0, x1, y1] of tw) for (let k = 0; k < 5; k++) {
      const u = 0.2 + 0.8 * (k + r()) / 5, x = x0 + (x1 - x0) * u, y = y0 + (y1 - y0) * u, L = 0.15 + r() * 0.09;
      leaf(x, y, Math.PI / 2 + (r() - 0.5) * 1.5 + (x1 > x0 ? -0.3 : 0.3), L, L * 0.105, 0.45 + layer * 0.12 + r() * 0.2, (r() - 0.5) * 0.36, 0.35);
    }
  });
  yield; cell(2, () => {
    twig(0.5, 1, 0.5, 0.5, 0.013, 0.02);
    // Ferny leaves fanning from the twig: a rib, side ribs along it, and two rows of tiny leaflets on each.
    for (let k = 0; k < 13; k++) {
      const a = UPW + (k % 2 ? 1 : -1) * (0.12 + Math.floor(k / 2) * 0.27 + r() * 0.12), L = 0.44 + r() * 0.1, x0 = 0.5, y0 = 0.94 - k * 0.032, l = 0.42 + k * 0.022, bow = (k % 2 ? 1 : -1) * 0.22;
      const t1 = 0.2 + r() * 0.6, t2 = 0.2 + r() * 0.6, at = u => { const s = u * L, c = bow * u * u * L; return [x0 + Math.cos(a) * s - Math.sin(a) * c, y0 + Math.sin(a) * s + Math.cos(a) * c]; };
      const NP = 13;
      for (let i = 2; i <= NP; i++) for (const s of [-1, 1]) {
        const u = i / NP, [px, py] = at(u), aa = a + 2 * bow * u + s * (1.05 - 0.3 * u), PL = 0.085 * Math.sin(Math.PI * (0.12 + 0.8 * u)) + 0.02;
        const ex = px + Math.cos(aa) * PL, ey = py + Math.sin(aa) * PL, sh = l + (r() - 0.5) * 0.16;
        // (A solid strip under the leaflets: with sky between them each was a dot, and against a bright sky a crown broke into specks.)
        g.strokeStyle = tone(sh * 0.74, t1 + s * 0.12, t2); g.lineWidth = 0.0105; g.lineCap = "butt"; g.beginPath(); g.moveTo(px, py); g.lineTo(ex, ey); g.stroke();
        g.strokeStyle = tone(sh, t1 + s * 0.12, t2); g.lineWidth = 0.0115; g.setLineDash([0.0062, 0.0062 + 0.0045]); g.lineCap = "butt";
        g.beginPath(); g.moveTo(px, py); g.lineTo(ex, ey); g.stroke(); g.setLineDash([]); g.lineCap = "round";
      }
      g.strokeStyle = tone(l * 1.1, t1, t2); g.lineWidth = 0.004; g.beginPath(); g.moveTo(...at(0)); for (let i = 1; i <= 8; i++) g.lineTo(...at(i / 8)); g.stroke();
    }
  });
  yield; cell(3, () => {
    twig(0.5, 1, 0.5, 0.12, 0.018, 0.02);
    // Branchlets like ropes, curving up at their ends, thick with short needles.
    const rope = (x0, y0, a, L, up, l) => {
      const n = Math.round(L / 0.008), t1 = 0.25 + r() * 0.5, t2 = 0.25 + r() * 0.5; let x = x0, y = y0, b = a;
      for (let i = 0; i < n; i++) {
        const u = i / n; b += up / n; x += Math.cos(b) * 0.008; y += Math.sin(b) * 0.008;
        for (const s of [-1, 1]) {
          const q = b + s * (0.75 + r() * 0.35), W = 0.026 * (1 - 0.5 * u * u) * (0.8 + r() * 0.4);
          g.strokeStyle = tone((l + (r() - 0.5) * 0.24) * (s < 0 ? 1.1 : 0.9), t1 + s * 0.2, t2); g.lineWidth = 0.0058;
          g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(q) * W, y + Math.sin(q) * W); g.stroke();
        }
      }
    };
    for (let k = 0; k < 16; k++) {
      const u = k / 15, s = k % 2 ? 1 : -1;
      rope(0.5, 0.94 - u * 0.68, UPW + s * (1.3 - u * 0.75), (0.42 - 0.2 * u) * (0.85 + r() * 0.3), -s * 0.75, 0.4 + r() * 0.24);
    }
    rope(0.5, 0.36, UPW, 0.3, 0.05, 0.62);
  });
  // From farther off: bunches of small leaves scattered over a ragged patch, each bunch's own shade.
  const mass = (k, bunches, each, L, W, draw) => cell(k, () => {
    for (let b = 0; b < bunches; b++) {
      const q = b / bunches, rad = Math.sqrt(q < 0.5 ? r() : r() * 0.8) * 0.4, a = b * 2.4 + r(), x = 0.5 + Math.cos(a) * rad, y = 0.5 + Math.sin(a) * rad, l = 0.4 + 0.2 * q + (r() - 0.5) * 0.16, R = 0.05 + r() * 0.035;
      for (let i = 0; i < each; i++) { const c = r() * 6.3, s = Math.sqrt(r()) * R; draw(x + Math.cos(c) * s, y + Math.sin(c) * s, c + (r() - 0.5), L * (0.75 + r() * 0.5), W, l + (r() - 0.5) * 0.12); }
    }
  });
  yield; mass(4, 44, 14, 0.036, 0.4, (x, y, a, L, W, l) => leaf(x, y, a, L, L * W, l));
  yield; mass(5, 40, 13, 0.06, 0.13, (x, y, a, L, W, l) => leaf(x, y, Math.PI / 2 + (r() - 0.5) * 1.8, L, L * W, l + 0.04, (r() - 0.5) * 0.3));
  yield; mass(6, 44, 13, 0.05, 0.26, (x, y, a, L, W, l) => leaf(x, y, a, L, L * W, l));
  yield; mass(7, 34, 16, 0.05, 0.17, (x, y, a, L, W, l) => leaf(x, y, UPW + (a % 1.6 - 0.8), L, L * W, l - 0.03));
  yield; const mips = yield* coverMips(g.getImageData(0, 0, N * 4, N * 2).data, N * 4, N * 2);
  atlas = new THREE.DataTexture(null, N * 4, N * 2);
  atlas.mipmaps = mips;
  atlas.image = atlas.mipmaps[0];
  atlas.generateMipmaps = false; atlas.minFilter = THREE.LinearMipmapLinearFilter; atlas.magFilter = THREE.LinearFilter;
  atlas.colorSpace = THREE.NoColorSpace; atlas.anisotropy = quality === "low" ? 1 : 2; atlas.flipY = false; atlas.needsUpdate = true;
  return atlas;
}
// The texture's smaller copies: colour averaged over the covered part only, and covered shares scaled so that as much
// of each copy passes the cut as does at full size; then each copy's clear texels take the colour of the copy below.
const CUT = 0.45;
// The k-th smallest of a list of numbers (which it shuffles): what sorting it all would put there, for a tenth of the work.
function nth(a, k) {
  for (let lo = 0, hi = a.length - 1; lo < hi;) {
    const v = a[(lo + hi) >> 1]; let i = lo, j = hi;
    while (i <= j) { while (a[i] < v) i++; while (a[j] > v) j--; if (i <= j) { const t = a[i]; a[i++] = a[j]; a[j--] = t; } }
    if (k <= j) hi = j; else if (k >= i) lo = i; else break;
  }
  return a[k];
}
function* coverMips(px, W, H) {
  const levels = [{ data: new Uint8Array(px.buffer.slice(0)), width: W, height: H }];
  let a = new Float32Array(W * H * 4), n = W, h = H, hit = 0;
  for (let k = 0; k < W * H; k++) { const w = px[k * 4 + 3] / 255; a[k * 4] = px[k * 4] * w; a[k * 4 + 1] = px[k * 4 + 1] * w; a[k * 4 + 2] = px[k * 4 + 2] * w; a[k * 4 + 3] = w; if (w > CUT) hit++; }
  const share = hit / (W * H);
  while (n > 1 || h > 1) {
    const m = Math.max(1, n >> 1), mh = Math.max(1, h >> 1), b = new Float32Array(m * mh * 4), al = new Float32Array(m * mh), dx = n > 1 ? 4 : 0, dy = h > 1 ? n * 4 : 0;
    for (let y = 0; y < mh; y++, yield) for (let x = 0; x < m; x++) {
      const o = (y * m + x) * 4, p = (y * (h > 1 ? 2 : 1) * n + x * (n > 1 ? 2 : 1)) * 4, q = p + dy;
      for (let c = 0; c < 4; c++) b[o + c] = (a[p + c] + a[p + dx + c] + a[q + c] + a[q + dx + c]) / 4;
      al[y * m + x] = b[o + 3];
    }
    yield; const cut = nth(al, Math.max(0, Math.min(m * mh - 1, Math.floor((1 - share) * m * mh)))), k = Math.min(3, CUT / Math.max(0.02, cut)), d = new Uint8Array(m * mh * 4);
    for (let i = 0; i < m * mh; i++) { const w = b[i * 4 + 3]; if (w > 0) for (let c = 0; c < 3; c++) d[i * 4 + c] = Math.round(b[i * 4 + c] / w); d[i * 4 + 3] = Math.min(255, Math.round(w * k * 255)); }
    levels.push({ data: d, width: m, height: mh }); yield;
    a = b; n = m; h = mh;
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const { data: d, width: w, height: h } = levels[l], up = levels[l + 1], u = up.data;
    for (let y = 0; y < h; y++, yield) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (d[i + 3] > 40) continue; const j = (Math.min(up.height - 1, y >> 1) * up.width + Math.min(up.width - 1, x >> 1)) * 4; d[i] = u[j]; d[i + 1] = u[j + 1]; d[i + 2] = u[j + 2]; }
  }
  return levels;
}

// A clump's lumps: pushed in and out by a smooth function of direction.
export function bumpOf(seed) {
  const r = rng(seed), a = Array.from({ length: 9 }, () => r() * 6.3);
  return (x, y, z) => 1 + 0.12 * Math.sin(3.1 * x + a[0]) * Math.sin(2.7 * y + a[1]) + 0.1 * Math.sin(4.3 * z + 1.7 * x + a[2])
    + 0.07 * Math.sin(5.1 * y + 2.3 * z + a[3]) + 0.05 * Math.sin(7.3 * x - 3.1 * z + a[4]);
}
// n cards over a clump of radius 1. Each stands on its twig: the spray grows outward and a little down from inside the
// clump, turned at random, its face within about 50° of facing out. `of`: how many cards the full build has (a coarser
// one is its first n). size: half a card's width. Attribute "card": the card's centre, and its place in the order (0–1).
// still: cards that don't thin out with distance (the far blobs').
export function cardGeometry(seed, n, of = n, size = 0.295, dome = false, still = false) {
  const r = rng(seed), bump = bumpOf(seed), pos = [], nor = [], uvs = [], card = [], idx = [];
  const d = new THREE.Vector3(), f = new THREE.Vector3(), t = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Vector3(), e = new THREE.Vector3();
  // Directions spread evenly over the ball (a golden spiral), taken in a scattered order, so the first few of the order
  // already cover it all round.
  const order = Array.from({ length: of }, (_, k) => [((k * 0.6180339887) % 1), k]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  for (let k = 0; k < n; k++) {
    const g = order[k], u = 1 - 2 * (g + 0.5) / of, ph = g * 2.399963 + r() * 0.5, sq = Math.sqrt(1 - u * u);
    d.set(sq * Math.cos(ph), dome ? Math.abs(u) : u, sq * Math.sin(ph)).normalize();
    const depth = k % 6 === 5 ? 0.45 + r() * 0.2 : 0.72 + r() * 0.24;       // one in six deeper inside
    c.copy(d).multiplyScalar(bump(d.x, d.y, d.z) * depth); if (d.y < 0) c.y *= 0.86;
    e.set(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(2);
    t.copy(d).multiplyScalar(0.5).add(e).addScaledVector(e.set(0, -1, 0), 0.22);   // the way the spray grows
    f.copy(d).add(s.set(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.5)).normalize();
    t.addScaledVector(f, -t.dot(f)); if (t.lengthSq() < 1e-3) t.set(f.y, -f.x, 0); t.normalize();
    s.crossVectors(t, f).normalize();
    const h = size * (0.82 + r() * 0.36), b = pos.length / 3, flip = r() < 0.5 ? 1 : -1;
    for (const [a1, a2] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      pos.push(c.x + (s.x * a1 * flip + t.x * a2) * h, c.y + (s.y * a1 * flip + t.y * a2) * h, c.z + (s.z * a1 * flip + t.z * a2) * h);
      nor.push(f.x, f.y, f.z); uvs.push((a1 + 1) / 2, (a2 + 1) / 2); card.push(c.x, c.y, c.z, still ? 0 : k / of);
    }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute("card", new THREE.Float32BufferAttribute(card, 4));
  g.setIndex(idx);
  return g;
}
// The core under the cards: a lumpy ball, smooth-shaded.
export function coreGeometry(seed, detail, dome = false) {
  const b = new THREE.IcosahedronGeometry(1, detail), p = b.attributes.position, bump = bumpOf(seed), g = new THREE.InstancedBufferGeometry(), nor = new Float32Array(p.count * 3), v = new THREE.Vector3();
  for (let k = 0; k < p.count; k++) {
    v.fromBufferAttribute(p, k).normalize(); v.toArray(nor, k * 3); v.multiplyScalar(bump(v.x, v.y, v.z)); if (dome && v.y < 0) v.y *= 0.15;
    p.setXYZ(k, v.x, v.y, v.z);
  }
  g.setAttribute("position", p); g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  return g;
}

// A phone's crown close to: seven lumps in one shape, so it isn't a ball, with solid sprigs standing out of them so its outline is
// leafy; no see-through leaves, which cost phones most (560 triangles, and about 850 for the sprigs, both sides).
export function lumpGeometry(seed, sprigs = 520) {
  const parts = [], balls = [], q = k => { const s = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453; return s - Math.floor(s); }, c = new THREE.Vector3();
  for (let k = 0; k < 7; k++) {
    const g = coreGeometry(seed + k, 1), p = g.attributes.position, a = k * 2.4 + q(k) * 0.9, r = k ? 0.42 + q(k + 9) * 0.12 : 0.7;
    c.set(k ? Math.cos(a) * 0.56 : 0, k ? (q(k + 20) - 0.42) * 0.85 : 0.1, k ? Math.sin(a) * 0.56 : 0);
    for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * r + c.x, p.getY(i) * r * 1.1 + c.y, p.getZ(i) * r + c.z);
    parts.push(g); balls.push([c.x, c.y, c.z, r]);
  }
  // A sprig: one long triangle from just under a lump's surface, out and to a side, seen from both sides and lit as the surface is
  // (its normal leaned at random, so each catches the light its own way). None inside another lump.
  const P = [], Nn = [], n = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), at = new THREE.Vector3(), lit = new THREE.Vector3();
  for (let k = 0; k < sprigs; k++) {
    const [x, y, z, r] = balls[k % 7], h = 1 - 2 * q(k + 100), a = q(k + 900) * Math.PI * 2, w = Math.sqrt(1 - h * h);
    n.set(Math.cos(a) * w, h, Math.sin(a) * w); at.set(x + n.x * r * 0.93, y + n.y * r * 1.02, z + n.z * r * 0.93);
    if (balls.some((o, i) => i !== k % 7 && (at.x - o[0]) ** 2 + ((at.y - o[1]) / 1.1) ** 2 + (at.z - o[2]) ** 2 < (o[3] * 0.9) ** 2)) continue;
    const turn = q(k + 1700) * Math.PI * 2; t.set(-n.z, 0, n.x); if (t.lengthSq() < 0.01) t.set(1, 0, 0); t.normalize(); b.crossVectors(n, t);
    lit.copy(t).multiplyScalar(Math.cos(turn)).addScaledVector(b, Math.sin(turn)); b.crossVectors(n, lit); t.copy(lit);
    const L = 0.075 + 0.085 * q(k + 2500), wd = L * (0.36 + 0.18 * q(k + 3300)), up = 0.35 + 0.5 * q(k + 4100);
    const A = [at.x - b.x * wd - t.x * L * 0.3, at.y - b.y * wd - t.y * L * 0.3, at.z - b.z * wd - t.z * L * 0.3], B = [at.x + b.x * wd - t.x * L * 0.3, at.y + b.y * wd - t.y * L * 0.3, at.z + b.z * wd - t.z * L * 0.3];
    const T = [at.x + t.x * L + n.x * L * up, at.y + t.y * L + n.y * L * up - L * 0.12, at.z + t.z * L + n.z * L * up];
    P.push(...A, ...B, ...T, ...B, ...A, ...T);
    lit.copy(n).addScaledVector(t, 0.9 * (q(k + 5000) - 0.5)).addScaledVector(b, 0.9 * (q(k + 5800) - 0.5)); lit.y += 0.15; lit.normalize();
    for (let i = 0; i < 6; i++) Nn.push(lit.x, lit.y, lit.z);
  }
  const extra = new THREE.BufferGeometry(); extra.setAttribute("position", new THREE.BufferAttribute(new Float32Array(P), 3)); extra.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(Nn), 3)); parts.push(extra);
  const g = new THREE.InstancedBufferGeometry();
  for (const n of ["position", "normal"]) { const A = new Float32Array(parts.reduce((s, t) => s + t.attributes[n].array.length, 0)); let o = 0; for (const t of parts) { A.set(t.attributes[n].array, o); o += t.attributes[n].array.length; } g.setAttribute(n, new THREE.BufferAttribute(A, 3)); }
  parts.forEach(t => t.dispose());
  return g;
}

// One record per clump (or per far blob), STRIDE floats in one interleaved buffer:
//   0–2 centre, 3 turn about the vertical; 4 radius, 5 half height, 6 colour (24 bits, square roots), 7 kind + 8 × (depth
//   to width, 200ths); 8–10 its crown's centre, 11 the crown's radii (20ths of a metre, R × 1000 + Ry); 12–14 its tree's
//   foot, 15 the tree's height × 10 + flexibility / 2 (wind.js).
export const STRIDE = 16;
const q8 = v => Math.max(0, Math.min(255, Math.round(Math.sqrt(Math.max(0, v)) * 255)));
export const packColour = c => q8(c.r) * 65536 + q8(c.g) * 256 + q8(c.b);
export const packKind = (kind, ratio = 1) => kind + 8 * Math.round(Math.min(1, ratio) * 200);
export function leafMesh(geometry, material, cap) {
  const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(Math.max(1, cap) * STRIDE), STRIDE);
  ["i0", "i1", "crown", "sway"].forEach((n, k) => geometry.setAttribute(n, new THREE.InterleavedBufferAttribute(buf, 4, k * 4)));
  geometry.instanceCount = 0;
  const m = new THREE.Mesh(geometry, material);
  m.frustumCulled = false; m.castShadow = m.receiveShadow = true; m.userData.records = buf;
  return m;
}

const unpack = () => {
  const a = attribute("i0", "vec4"), b = attribute("i1", "vec4"), c = b.z;
  const col = vec3(floor(c.div(65536)), floor(mod(c, 65536).div(256)), mod(c, 256)).div(255);
  return { at: a.xyz, yaw: a.w, size: vec3(b.x, b.y, b.x.mul(floor(b.w.div(8)).div(200))), kind: mod(b.w, 8), col: col.mul(col) };
};
const turn = (v, yaw) => { const c = cos(yaw), s = sin(yaw); return vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s))); };
// How much of a clump's full build shows at distance d: all of it to 30 m, two fifths by 85 m, a fifth by 220 m.
export const LOD = [[30, 85, 0.39], [105, 220, 0.195]];
const keepAt = d => LOD.reduce((k, [a, b, to], i) => mix(k, float(to), smoothstep(a, b, d)), float(1));

// Where a fragment lies in its crown (r: 0 at the centre, 1 on its ellipsoid) and the shade that gives: a crown is dark
// inside and underneath, light on its outer shell and top.
function crownAt(p) {
  const cr = attribute("crown", "vec4"), R = floor(cr.w.div(1000)).div(20), Ry = mod(cr.w, 1000).div(20), d = p.sub(cr.xyz);
  const e = vec3(d.x.div(R), d.y.div(Ry), d.z.div(R)), r = length(e);
  return { out: normalize(vec3(d.x.div(R.mul(R)), d.y.div(Ry.mul(Ry)), d.z.div(R.mul(R))).add(vec3(0, 1e-4, 0))), r,
    shade: mix(float(0.42), float(1.06), smoothstep(0.25, 0.95, r)).mul(mix(float(0.72), float(1.08), smoothstep(-0.7, 0.7, e.y))) };
}

// The leaves. sway(): the wind's displacement for the vertex in positionLocal.
export function leafMaterial(std, sway) {
  const m = std({ roughness: 1, side: THREE.DoubleSide });
  const { at, yaw, size, kind, col } = unpack(), card = attribute("card", "vec4"), pg = positionGeometry;
  const keep = keepAt(away(at)), grow = smoothstep(0, 0.12, keep.sub(card.w)).mul(keep.pow(-0.3));
  // Ferny crowns (jacaranda, poinciana) are few wide clumps: their sprays stand closer in, or the outer ones hung in the air clear of any twig.
  const ferny = kind.sub(2).abs().lessThan(0.5), own = card.xyz.mul(select(ferny, float(0.84), float(1)));
  const place = v => at.add(turn(v.mul(size), yaw)), mid = place(own);
  // Right at the eye a card shrinks away, so a walk through low leaves never fills the screen with one.
  // One seen on its edge does too, or it would draw a bare straight line against the sky.
  const s = grow.mul(smoothstep(0.5, 1.5, distance(uEye, mid))).mul(smoothstep(0.04, 0.22, dot(turn(normalGeometry, yaw), normalize(uEye.sub(mid))).abs()));
  const rest = place(own.add(pg.sub(card.xyz).mul(s)));
  m.positionNode = Fn(() => { positionLocal.assign(rest); return positionLocal.add(sway()); })();
  const cr = crownAt(mid), dir = turn(normalize(card.xyz.div(size)), yaw);
  // Lit as the mass of leaves is, not as flat cards: mostly the crown's own roundness and the clump's, a little the card's.
  const face = turn(normalGeometry, yaw), nW = varying(normalize(cr.out.mul(0.55).add(dir.mul(0.75)).add(face.mul(0.3))));
  const deep = smoothstep(0.35, 0.95, length(card.xyz)), one = sin(dot(mid, vec3(12.99, 78.23, 37.72))).mul(43758.5).fract();
  const tint = varying(col.mul(cr.shade).mul(mix(float(0.58), float(1.05), deep)).mul(one.mul(0.3).add(0.85))
    .mul(vec3(one.mul(0.16).add(0.92), 1, float(1.05).sub(one.mul(0.2)))));
  // Each card turns from its spray to the mass of small leaves at a distance of its own, so no crown changes at once.
  const massed = away(at).greaterThan(mix(float(40), float(105), one.mul(7).fract()));
  const cell = varying(vec2(kind, select(massed, float(1), float(0)))), tc = texture(leafAtlas(), cell.add(vec2(uv().x, uv().y.oneMinus())).mul(vec2(0.25, 0.5)));
  const tilt = vec3(tc.g.sub(0.5), tc.g.add(tc.b).sub(1).mul(0.5), tc.b.sub(0.5));
  // Light comes through leaves: they catch the sun a little past edge on. And a leaf mass has no smooth rim to mirror the
  // sky, as a ball's would: turned a little to the viewer, or crown edges wash out against a bright sky.
  const N = normalize(nW.add(tilt.mul(1.1)).add(uSun.mul(0.2)).add(normalize(cameraPosition.sub(positionWorld)).mul(0.3)));
  m.normalNode = transformNormalToView(N);
  m.colorNode = dull(vec3(tint.mul(tc.r.mul(1.45).add(0.2)).mul(vec3(tc.r.mul(0.3).add(0.86), 1, float(1.08).sub(tc.r.mul(0.24))))));
  soften(m, tc.a);
  m.userData.blockSoft = true;             // the street look's bounced light (look/bounce.js)
  return m;
}
// Cut a material by the leaves' covered share, softly where the scene is multisampled.
const soften = (m, a) => cover(m, a.sub(CUT).div(max(fwidth(a), 0.02)).add(0.5).clamp(0, 1), a.greaterThan(CUT));
// The same from the share of the pixel covered, c, and whether it casts a shadow there.
export function cover(m, c, solid = c.greaterThan(0.5)) {
  m.maskShadowNode = solid;
  if (quality === "low") { m.maskNode = solid; return; }
  m.opacityNode = c; m.maskNode = c.greaterThan(0.08); m.alphaToCoverage = true;
  // The covered share goes out as the picture's alpha, and part of a leaf must not leave the page showing through: over
  // a clear picture (alpha 1) this adds up to 1 again, colours written as they are.
  Object.assign(m, { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor });
  renderer?.setClearAlpha(1);
  // Ambient occlusion reads each leaf as a hole in the picture and speckles crowns black: leave it off them.
  // (Only into a target that has such a picture: the mirror's and the probe's don't, and a shader left with no outputs fails.)
  if (!renderer) return;
  const ao = mrt({ aoMask: vec4(0, 0, 0, 1) });
  Object.defineProperty(m, "mrtNode", { get: () => (renderer.getRenderTarget()?.textures?.some(t => t.name === "aoMask") ? ao : null), set() {}, configurable: true, enumerable: true });
}

// The core. Close by it is smallest, a smudge behind the leaves (at a third of the clump it read as dark balls in the crown); farther out, where cards are few, it fills the clump.
// lumps(p, dist): { bend, tone } from trees.js's noise. fixed: one size and shade at every distance (the far blobs).
// ragged: a phone's crowns close by, which have no leaves round them: bitten into toward their rim along the leaf masses, with
// smaller, stronger leaves on them (whole, they stood in the parks as smooth green boulders).
export function coreMaterial(std, sway, lumps, fixed = 0, ragged = false) {
  const m = std({ roughness: 1 });
  const { at, yaw, size, kind, col } = unpack(), d = away(at);
  const k = fixed ? float(fixed) : mix(mix(select(kind.sub(2).abs().lessThan(0.5), float(0.42), float(0.3)).mul(mix(float(0.6), float(1), smoothstep(12, 32, d))), float(0.62), smoothstep(20, 85, d)), float(0.74), smoothstep(100, 220, d));
  const rest = at.add(turn(positionGeometry.mul(size).mul(k), yaw)), put = p => Fn(() => { positionLocal.assign(p); return sway ? positionLocal.add(sway()) : positionLocal; })();
  m.positionNode = put(rest);
  // Its shadow is smaller still close by, so light comes down between the leaves, and as wide as the clump past 90 m,
  // where the cards cast none (trees.js).
  if (!fixed) m.castShadowPositionNode = put(at.add(turn(positionGeometry.mul(size).mul(mix(float(0.2), float(0.86), smoothstep(55, 95, d))), yaw)));
  const cr = crownAt(rest), pos = varying(rest), nW = varying(normalize(cr.out.mul(0.6).add(turn(normalize(normalGeometry.div(size)), yaw))));
  const { bend, tone } = lumps(pos, distance(cameraPosition, pos));
  // Leaves over it, from the atlas's masses laid on from the side it faces (mirrored at each edge, so there is no seam),
  // 4.5 m a repeat (9 m on the far blobs, whose bunches are whole boughs; 2.4 m on phones, where blobs are all there is: at 4 m the masses read as camouflage paint), shifted about by the lumps, averaged out before a repeat is a few pixels across. The gaps are dark
  // and, on computers, open, so a core's outline is as ragged as the leaves round it.
  const phone = quality === "low", tile = ragged ? 1.7 : phone ? 2.4 : fixed ? 9 : 4.5, on0 = positionGeometry.mul(size).add(at.zxy.mul(0.37)), on = varying(phone ? on0.add(sin(on0.yzx.mul(1.3)).mul(0.6)) : on0), flat = normalGeometry.abs(), uvA = select(flat.y.greaterThan(max(flat.x, flat.z)), on.xz, select(flat.x.greaterThan(flat.z), on.zy, on.xy)).div(tile).add(bend.xy.mul(0.35));
  const tc = texture(leafAtlas(), vec2(varying(kind), 1).add(uvA.fract().sub(0.5).abs().mul(0.96).add(0.26)).mul(vec2(0.25, 0.5)));
  const far = smoothstep(tile * 0.04, tile * 0.12, distance(cameraPosition, pos).mul(uPix)), leafy = mix(mix(float(ragged ? 0.5 : phone ? 0.68 : 0.42), ragged ? tc.r.mul(1.35).add(0.32) : phone ? tc.r.mul(1.1).add(0.42) : tc.r.mul(1.5).add(0.22), smoothstep(0.15, 0.7, tc.a)), float(0.9), far), tilt = vec3(tc.g.sub(0.5), tc.g.add(tc.b).sub(1).mul(0.5), tc.b.sub(0.5));
  m.normalNode = transformNormalToView(normalize(nW.add(bend).add(tilt.mul(far.oneMinus())).add(uSun.mul(0.25))));
  // (Ragged only toward its rim: gaps in the middle of a core let the bright sky through as a lattice of white dots.)
  const facing = smoothstep(0.3, 0.55, dot(normalize(cross(dFdx(positionWorld), dFdy(positionWorld))), normalize(cameraPosition.sub(positionWorld))).abs());
  if (!phone) cover(m, max(tc.a.sub(CUT).div(max(fwidth(tc.a), 0.02)).add(0.5).clamp(0, 1), max(far, facing)), positionWorld.y.greaterThan(-1e4));   // its shadow stays whole
  if (ragged) {
    // (Discarded, not blended: phones have no multisampling to cover by. The rim goes by the smooth shape, as its facets are wide.)
    const rim = dot(normalize(varying(turn(normalize(normalGeometry.div(size)), yaw))), normalize(cameraPosition.sub(positionWorld))).abs();
    m.maskNode = tc.a.add(smoothstep(0.12, 0.62, rim)).add(far).greaterThan(0.62);
  }
  m.colorNode = dull(vec3(varying(col.mul(cr.shade).mul(fixed ? float(1) : mix(mix(float(0.8), float(0.55), smoothstep(12, 32, d)), float(1), smoothstep(40, 200, d)))).mul(tone).mul(leafy)));
  m.userData.blockSoft = true;
  return m;
}

// The one leaf material, shared by the trees, the beds and any planter, so they share its shader.
let shared = null;
export const leaves = () => (shared ||= leafMaterial(o => new THREE.MeshStandardNodeMaterial({ metalness: 0, ...o }), () => leafSway(1)));
// A shrub: 30 cards over a dome of radius 1, its foot at 0. shrubRecord writes one at (x, y, z) into a leaf mesh's records:
// r its radius, h its height (m), colour, turn; kind as KIND.
export const shrubGeometry = () => { const g = cardGeometry(57, 30, 30, 0.42, true); return g; };
export function shrubRecord(D, k, x, y, z, r, h, colour, turn = 0, kind = 0) {
  const o = k * STRIDE, col = packColour(colour);
  D[o] = x; D[o + 1] = y; D[o + 2] = z; D[o + 3] = turn; D[o + 4] = r; D[o + 5] = h; D[o + 6] = col; D[o + 7] = packKind(kind);
  D[o + 8] = x; D[o + 9] = y; D[o + 10] = z; D[o + 11] = Math.max(1, Math.round(r * 22)) * 1000 + Math.max(1, Math.round(h * 22));
  D[o + 12] = x; D[o + 13] = y; D[o + 14] = z; D[o + 15] = Math.max(10, Math.round(h * 10)) + 0.4;
}
// Shrubs that stay where they are (planters): items [THREE.Vector3 foot, turn, THREE.Vector3 (radius, height, radius), colour].
export function shrubMesh(items) {
  const m = leafMesh(shrubGeometry(), leaves(), items.length);
  items.forEach(([p, a, s, c], k) => shrubRecord(m.userData.records.array, k, p.x, p.y, p.z, s.x, s.y, c, a));
  m.geometry.instanceCount = items.length;
  return m;
}
