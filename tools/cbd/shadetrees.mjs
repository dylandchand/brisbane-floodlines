// Trees the towers' shade hid. cbd:survey finds crowns in the 2022 aerial photo and leaves deep shadow unread, so streets
// between tall buildings came out nearly bare (Queen Street beside the Post Office had one tree of a dozen and more). The State's 2019
// LiDAR sees in the dark: this adds the crowns it measured where the photo couldn't be read. Run after cbd:survey, before cbd:trees
// (which gives every crown its height, trunk and form): npm run cbd:shadetrees.
//
//   public/data/cbd/survey.json  the found crowns at the end of `trees`, [x, y, crown radius, r, g, b] as the rest; `shade`: where they
//                                begin, `palms`: which are known to be palms. Run again it drops the earlier ones first.
//   data-raw/cbd/shadetrees-preview.jpg  (with --look x,z in world metres) 160 m of the photo there with its shadows lifted: the
//                                photo's crowns yellow, the added ones pink
//
// Rules, at 1 m squares:
//   - greenery 3.5 to 30 m over the ground (points classed medium or high vegetation), off buildings, the river and the rail corridors, and
//     outside every crown the photo gave (its radius and 1 m);
//   - unread by the photo in shade, or dark in it: what the photo saw in the light and called paving or road was felled between 2019 and 2022;
//   - ragged on top, as leaves are: awnings, sails and gantries that the survey classed as greenery are level or evenly sloped (the
//     middle height difference to the squares either side, less the slope, under 0.35 m, over most of the 9 m round a square);
//   - crowns as cbd:survey picks them, from the deepest point inwards, at least 1.5 m deep; a smaller one stands clear of a larger by half its
//     own radius, or one ragged crown breaks into several;
//   - within 9 m of a kerb or 3.5 m of a path: the rest stand in yards and on banks nobody passes, and every tree costs a phone memory;
//   - colour: shade hides it, so the middle of the five nearest crowns the photo did read.
import fs from "fs";
import sharp from "sharp";
import { surface, ground2019, OUT, W1, H1, CLASS } from "./lidar.mjs";
import { AREA, NX } from "./area.mjs";
import { fillRings } from "./raster.mjs";

const RAW = new URL("../../data-raw/cbd/", import.meta.url), PATH = new URL("survey.json", OUT);
const top = await surface([CLASS.MID_VEG, CLASS.HIGH_VEG], "canopy-1m.bin", "vegetation"), ground = ground2019();
const survey = JSON.parse(fs.readFileSync(PATH));
if (survey.shade != null) survey.trees.length = survey.shade;
const read = async (url, w = W1, h = H1) => { const r = await sharp(fs.readFileSync(url)).raw().toBuffer({ resolveWithObject: true }); if (r.info.width !== w || r.info.height !== h) throw new Error(`${url} is ${r.info.width} × ${r.info.height}`); return r; };
const st = await read(new URL("streets.webp", OUT)), sf = await read(new URL("surface.webp", RAW)), sc = st.info.channels, fc = sf.info.channels;
const P2 = 4, PW = AREA.W * P2, photo = fs.readFileSync(new URL("photo-025.raw", RAW));                 // the photo at 25 cm, RGB
const grid = fs.readFileSync(new URL("grid.bin", OUT)), NC = grid.length / 4, river = (i, j) => grid[2 * NC + Math.floor(j / AREA.DX) * NX + Math.floor(i / AREA.DX)] === 1;
const built = new Uint8Array(W1 * H1);
for (const b of JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)))) if (!b.part && !b.open) fillRings(b.rings, W1, H1, 1, (i, j) => { built[j * W1 + i] = 1; });
const covered = new Uint8Array(W1 * H1), cover = (x, y, r) => { for (let j = Math.max(0, Math.floor(y - r)); j <= Math.min(H1 - 1, y + r); j++) for (let i = Math.max(0, Math.floor(x - r)); i <= Math.min(W1 - 1, x + r); i++) if ((i + 0.5 - x) ** 2 + (j + 0.5 - y) ** 2 < r * r) covered[j * W1 + i] = 1; };
for (const [x, y, R] of survey.trees) cover(x, y, R + 1);

// How bright the photo is over a 1 m square (0 to 255).
const light = (i, j) => { let s = 0; for (let b = 0; b < P2; b++) for (let a = 0; a < P2; a++) { const p = ((j * P2 + b) * PW + i * P2 + a) * 3; s += photo[p] + photo[p + 1] + photo[p + 2]; } return s / (3 * P2 * P2); };
const high = c => { const h = top[c] - ground[c]; return h > 3.5 && h < 30 ? h : 0; };
const leafy = new Uint8Array(W1 * H1), even = new Uint8Array(W1 * H1), why = { green: 0, read: 0, level: 0 };
for (let j = 2; j < H1 - 2; j++) for (let i = 2; i < W1 - 2; i++) {
  const c = j * W1 + i, h = high(c);
  if (!h || covered[c] || built[c] || river(i, j) || st.data[c * sc + 2] === 0) continue;
  why.green++;
  if (sf.data[c * fc + 3] === 255 && light(i, j) > 70) { why.read++; continue; }
  const d = []; for (const o of [1, W1, W1 + 1, W1 - 1]) for (const s of [1, 2]) { const a = high(c - o * s), b = high(c + o * s); if (a && b) d.push(Math.abs(a + b - 2 * h) / 2); }
  d.sort((a, b) => a - b);
  even[c] = d.length > 2 && d[d.length >> 1] < 0.35 ? 1 : 0; leafy[c] = 1;
}
// Level over most of the 9 m round it: a built thing. (Square by square, the smooth middle of a broad crown went, and one tree became six.)
const flat = []; for (let j = 5; j < H1 - 5; j++) for (let i = 5; i < W1 - 5; i++) {
  if (!leafy[j * W1 + i]) continue;
  let n = 0, e = 0; for (let b = -4; b <= 4; b++) for (let a = -4; a <= 4; a++) { const c = (j + b) * W1 + i + a; n += leafy[c]; e += even[c]; }
  if (e > 0.6 * n) flat.push(j * W1 + i);
}
why.level = flat.length; for (const c of flat) leafy[c] = 0;
// Close the pinholes a ragged top leaves, then how deep each square lies inside its patch.
const shut = leafy.slice(); for (let j = 1; j < H1 - 1; j++) for (let i = 1; i < W1 - 1; i++) { const c = j * W1 + i; if (leafy[c]) continue; let n = 0; for (const o of [-1, 1, -W1, W1, -W1 - 1, -W1 + 1, W1 - 1, W1 + 1]) n += leafy[c + o]; if (n >= 5 && !built[c] && !covered[c]) shut[c] = 1; }
const deep = [], REACH = 9;
for (let j = REACH; j < H1 - REACH; j++) for (let i = REACH; i < W1 - REACH; i++) {
  if (!shut[j * W1 + i]) continue;
  let m = REACH * REACH; for (let b = -REACH; b <= REACH; b++) for (let a = -REACH; a <= REACH; a++) if (a * a + b * b < m && !shut[(j + b) * W1 + i + a]) m = a * a + b * b;
  const d = Math.sqrt(m) - 0.5; if (d >= 1.5) deep.push([d, i + 0.5, j + 0.5]);
}
deep.sort((a, b) => b[0] - a[0] || a[2] - b[2] || a[1] - b[1]);
const cell = new Map(), found = [], key = (x, y) => `${Math.floor(x / 10)},${Math.floor(y / 10)}`;
for (const [d, x, y] of deep) {
  let ok = true;
  for (let b = -1; b <= 1 && ok; b++) for (let a = -1; a <= 1 && ok; a++) for (const [X, Y, R] of cell.get(key(x + a * 10, y + b * 10)) || []) if (Math.hypot(X - x, Y - y) < Math.max(R, d) + 0.5 * Math.min(R, d)) { ok = false; break; }
  const c = Math.floor(y) * W1 + Math.floor(x);
  if (!ok || !(st.data[c * sc] / 255 * 16 - 4 < 9 || st.data[c * sc + 1] / 255 * 8 - 4 < 3.5)) continue;
  const R = Math.round(Math.min(7, d + 0.7) * 10) / 10, k = key(x, y), t = [x, y, R]; found.push(t); (cell.get(k) || cell.set(k, []).get(k)).push(t);
}
// The two fan palms at either end of the old National Bank in Queen Street: slim tops 13 and 11 m up in the points, seen to be palms in
// photographs on Wikimedia Commons (looked at only). World metres from the tile's middle, and the crown's radius.
const PALMS = [[213.5, -562, 1.9], [226.5, -564.3, 1.8]].map(([x, z, R]) => [x + AREA.W / 2, z + AREA.H / 2, R]);
for (const [x, y, R] of PALMS) for (let k = found.length - 1; k >= 0; k--) if (Math.hypot(found[k][0] - x, found[k][1] - y) < R + 0.6) found.splice(k, 1);
found.push(...PALMS);
const mid = l => l.sort((a, b) => a - b)[l.length >> 1], base = survey.trees.slice();
survey.shade = base.length; survey.palms = PALMS.map((_, i) => base.length + found.length - PALMS.length + i);
for (const [x, y, R] of found) {
  const near = base.map(t => [(t[0] - x) ** 2 + (t[1] - y) ** 2, t]).sort((a, b) => a[0] - b[0]).slice(0, 5).map(n => n[1]);
  survey.trees.push([x, y, R, mid(near.map(t => t[3])), mid(near.map(t => t[4])), mid(near.map(t => t[5]))]);
}
const tall = found.map(([x, y]) => high(Math.floor(y) * W1 + Math.floor(x))).filter(h => h);
console.log(`greenery with no crown over it: ${(why.green / 1e4).toFixed(1)} ha; ${(why.read / 1e4).toFixed(1)} ha the photo saw in the light and called something else, ${(why.level / 1e4).toFixed(1)} ha level on top`);
console.log(`${found.length} crowns added to ${base.length}; middle radius ${mid(found.map(t => t[2]))} m, middle height ${mid(tall).toFixed(1)} m`);

const at = process.argv.indexOf("--look");
if (at > 0) {
  const [x, z] = process.argv[at + 1].split(",").map(Number), S = 160, x0 = Math.round(x + AREA.W / 2 - S / 2), y0 = Math.round(z + AREA.H / 2 - S / 2), n = S * P2, Q = 1120 / S, o = Buffer.alloc(n * n * 3);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) o[(j * n + i) * 3 + k] = 255 * Math.pow(photo[((y0 * P2 + j) * PW + x0 * P2 + i) * 3 + k] / 255, 0.45);
  const ring = (l, col) => l.filter(([a, b]) => a > x0 && a < x0 + S && b > y0 && b < y0 + S).map(([a, b, R]) => `<circle cx="${(a - x0) * Q}" cy="${(b - y0) * Q}" r="${R * Q}" fill="none" stroke="${col}" stroke-width="2"/>`).join("");
  const pic = await sharp(o, { raw: { width: n, height: n, channels: 3 } }).resize(1120).png().toBuffer();
  await sharp(pic).composite([{ input: Buffer.from(`<svg width="1120" height="1120">${ring(base, "#ffe100")}${ring(found, "#ff2fa0")}</svg>`) }]).jpeg({ quality: 85 }).toFile(new URL("shadetrees-preview.jpg", RAW).pathname.slice(1));
  console.log("preview drawn; survey.json left as it was");
} else fs.writeFileSync(PATH, JSON.stringify(survey));
