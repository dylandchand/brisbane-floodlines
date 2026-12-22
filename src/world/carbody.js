// Vehicle bodies, built once in code from a table of measurements per shape (x across, + the car's left; y up from the
// road; z forward, centred on the car). Plausible shapes by type (hatch, sedan, SUV, wagon, taxi, ute, van, light truck,
// low-floor bus), not any real model: no badges, blank plates.
//
// A body is three skins:
//   the ring    the lower body, wound once round the car: rows up from the sill to the shoulder, columns from the middle of
//               the tail, round a corner, along the side and round to the middle of the nose. The bumpers, grille, lamps and
//               doors are cells of it, so lamps wrap round the corners as they do on a car. The plan's corners are
//               superellipses; the sill lifts into an arch over each wheel.
//   the house   the glasshouse: a second ring from the shoulder up to the roof, its base longer than its top, so the
//               screens rake and the pillars lean; then the roof.
//   the deck    what is left between the two: bonnet, boot (or a ute's covered tray) and the ledges beside the windows.
//
// Three levels of detail from the same table (`LOD`): 0 beside the viewer (glass you can see through, in a mesh of its own,
// over seats and a dash; lamps set back behind lenses; mirrors, handles, shut lines), 1 in the middle distance and on
// phones (dark glass, flat lamps), 2 far off (about 150 triangles, no wheels). Every vertex carries its material: `tint`
// (colour as its square root, and how much of the vehicle's own paint shows) and `props` (roughness, metalness, opacity,
// and a code for lamps: CODE), so one shader draws every part of every vehicle (carpaint.js).
import * as THREE from "three/webgpu";

export const CODE = { none: 0, head: 1, tail: 2, brake: 3, turn: 4, sign: 5, taxi: 6, reverse: 7, glass: 8, tyre: 9, cabin: 10, lens: 11, redLens: 12, inside: 13 };

// name: [colour, roughness, metalness, share of the vehicle's paint, opacity (the glass mesh), code]
const MAT = {
  paint: [0xffffff, 0.12, 0, 1, 1, 0],
  trim: [0x202224, 0.66, 0, 0, 1, 0],          // unpainted plastic: bumper undersides, cladding
  gap: [0x070808, 0.9, 0, 0, 1, 0],            // shut lines, wheel arches, the underside
  black: [0x08090a, 0.42, 0, 0, 1, 0],         // gloss black: pillars, screen edges
  grille: [0x0e0f10, 0.45, 0, 0, 1, 0],
  metal: [0xa4a8ac, 0.25, 0.85, 0, 1, 0],
  tray: [0x15171a, 0.8, 0, 0, 1, 0],
  box: [0xe4e4df, 0.42, 0, 0, 1, 0],
  frame: [0x8f9496, 0.4, 0.5, 0, 1, 0],
  plate: [0xe9e8e0, 0.45, 0, 0, 1, 0],
  glass: [0x202a30, 0.05, 0.55, 0, 1, CODE.glass],     // opaque glass, where nothing is drawn behind it
  bowl: [0x3a3d40, 0.3, 0.6, 0, 1, 0],         // a headlamp's housing
  beam: [0xdfe3e6, 0.12, 0.6, 0, 1, CODE.head],
  headFlat: [0x8d9498, 0.12, 0.35, 0, 1, CODE.head],
  tailBowl: [0x3a0706, 0.4, 0, 0, 1, 0],
  tail: [0x8c1410, 0.3, 0, 0, 1, CODE.tail],
  brake: [0x5e0b09, 0.3, 0, 0, 1, CODE.brake],
  turn: [0x9a5a16, 0.3, 0, 0, 1, CODE.turn],
  reverse: [0xb9bcba, 0.3, 0, 0, 1, CODE.reverse],
  sign: [0x120d06, 0.5, 0, 0, 1, CODE.sign],
  taxi: [0xf2e6b0, 0.35, 0, 0, 1, CODE.taxi],
  seat: [0x34373b, 0.85, 0, 0, 1, CODE.cabin],
  seatLight: [0x5b564e, 0.85, 0, 0, 1, CODE.cabin],
  dash: [0x1b1d1f, 0.8, 0, 0, 1, CODE.cabin],
  pole: [0xd9a520, 0.4, 0, 0, 1, CODE.cabin],
  busSeat: [0x2f4a6b, 0.8, 0, 0, 1, CODE.inside],
  busLight: [0x86857f, 0.7, 0, 0, 1, CODE.inside],    // a bus's lining, lit after dark
  busFloor: [0x4a4c4e, 0.8, 0, 0, 1, CODE.inside],
  tyre: [0x1a1b1c, 0.92, 0, 0, 1, CODE.tyre],
  rim: [0xffffff, 0.32, 0.75, 1, 1, CODE.tyre],
  rimDark: [0x141516, 0.6, 0.2, 0, 1, CODE.tyre],
  skin: [0xa87b5f, 0.7, 0, 0, 1, CODE.cabin],
  hair: [0x2a211b, 0.8, 0, 0, 1, CODE.cabin],
  shirt: [0x4a5866, 0.85, 0, 0, 1, CODE.cabin],
  // in the glass mesh
  pane: [0x0a1012, 0.04, 0, 0, 0.46, CODE.glass],
  dark: [0x05080a, 0.04, 0, 0, 0.8, CODE.glass],      // privacy glass behind the front doors
  lens: [0x14181a, 0.05, 0, 0, 0.16, CODE.lens],
  redLens: [0x5a0806, 0.08, 0, 0, 0.62, CODE.redLens],
};

// The measurements (metres; z from the tail). Per shape:
//   L, W, r wheel radius, axles; floor, hip: heights of the cabin floor and the seats; front/rear seat rows
//   belt    [z, y]: the shoulder line along the side
//   jr, jf  where the side ends and the corners begin; n: how square the corners are (rear, front)
//   F, R    the nose's and the tail's rows: heights, and how far each is set back
//   lampF, lampR  [row, row, from°, to°]: the lamps' cells (0° the middle, 90° the side); wrap: how far the tail lamp
//           runs on along the side
//   grille  [row, row, to°]
//   house   base and top outlines { w half width, zr, jr, jf, zf }, rail (the roof's edge height along z), crown
//   side    [share along the side, what follows]: s glass, d dark glass, p black pillar, c painted
//   screen, back  degrees up to which the front and rear glass run (back 0: a panel)
//   seams   z of the doors' shut lines; handles: z of the handles
const SILL = [0.21, 0.28, 0.37, 0.53], SIDE_IN = [0.1, 0.02, 0.003, 0.02, 0.012, 0, 0.022, 0.08];
const T = {
  hatch: { kind: 0, L: 4.1, W: 1.76, r: 0.31, axles: [0.74, 3.3], floor: 0.3, hip: 0.5, seats: [2.0, 1.12], seams: [2.92, 1.86, 1.06], handles: [2.02, 1.24],
    belt: [[0, 0.97], [0.34, 0.975], [1.2, 0.945], [2.7, 0.9], [3.1, 0.885], [3.68, 0.81], [4.1, 0.755]], jr: 0.36, jf: 3.68, n: [3.4, 2.7],
    F: [[0.22, 0.26, 0.38, 0.5, 0.605, 0.71, 0.742, 0.765], [0.14, 0.05, 0.01, 0, 0.03, 0.07, 0.11, 0.19]], lampF: [4, 5, 30, 80], grille: [4, 5, 28],
    R: [[0.28, 0.33, 0.45, 0.6, 0.74, 0.89, 0.945, 0.975], [0.15, 0.06, 0.02, 0, 0.03, 0.045, 0.07, 0.12]], lampR: [4, 5, 50, 90], wrap: 0.14, plate: 0.62,
    house: { base: { w: 0.8, zr: 0.17, jr: 0.5, jf: 2.62, zf: 3.14 }, top: { w: 0.6, zr: 0.36, jr: 0.62, jf: 1.98, zf: 2.32 }, rail: [[0.3, 1.39], [1.5, 1.44], [2.35, 1.4]], crown: 0.055 },
    side: [[0, "c"], [0.06, "d"], [0.5, "p"], [0.55, "s"]], screen: 77, back: 62, fin: true },
  sedan: { kind: 0, L: 4.7, W: 1.82, r: 0.325, axles: [0.98, 3.78], floor: 0.3, hip: 0.49, seats: [2.5, 1.62], seams: [3.38, 2.36, 1.52], handles: [2.52, 1.7],
    belt: [[0, 0.985], [0.6, 0.985], [1.6, 0.95], [3.2, 0.9], [3.6, 0.885], [4.25, 0.82], [4.7, 0.76]], jr: 0.42, jf: 4.24, n: [3.2, 2.7],
    F: [[0.21, 0.25, 0.38, 0.5, 0.605, 0.705, 0.74, 0.765], [0.15, 0.05, 0.01, 0, 0.03, 0.08, 0.12, 0.2]], lampF: [4, 5, 32, 82], grille: [4, 5, 30],
    R: [[0.27, 0.32, 0.45, 0.6, 0.75, 0.88, 0.95, 0.985], [0.16, 0.06, 0.02, 0, 0.03, 0.03, 0.04, 0.09]], lampR: [4, 5, 40, 90], wrap: 0.16, plate: 0.62,
    house: { base: { w: 0.83, zr: 0.92, jr: 1.42, jf: 3.14, zf: 3.68 }, top: { w: 0.6, zr: 1.56, jr: 1.84, jf: 2.48, zf: 2.84 }, rail: [[1.5, 1.36], [2.2, 1.4], [2.9, 1.365]], crown: 0.05 },
    side: [[0, "c"], [0.05, "s"], [0.49, "p"], [0.545, "s"]], screen: 77, back: 66 },
  suv: { kind: 0, L: 4.6, W: 1.86, r: 0.36, axles: [0.86, 3.6], floor: 0.42, hip: 0.68, seats: [2.25, 1.32], seams: [3.14, 2.12, 1.24], handles: [2.28, 1.4], clad: true, rails: true,
    belt: [[0, 1.09], [0.4, 1.1], [1.4, 1.075], [3, 1.035], [3.5, 1.02], [4.06, 0.965], [4.6, 0.9]], jr: 0.42, jf: 4.06, n: [3.8, 3],
    sill: [0.3, 0.37, 0.47, 0.64],
    F: [[0.31, 0.36, 0.5, 0.63, 0.75, 0.86, 0.895, 0.925], [0.12, 0.04, 0.01, 0, 0.02, 0.05, 0.08, 0.15]], lampF: [4, 5, 36, 82], grille: [3, 5, 32],
    R: [[0.36, 0.41, 0.54, 0.68, 0.84, 1.02, 1.065, 1.095], [0.12, 0.04, 0.01, 0, 0.04, 0.05, 0.075, 0.12]], lampR: [4, 5, 48, 90], wrap: 0.16, plate: 0.72,
    house: { base: { w: 0.85, zr: 0.17, jr: 0.5, jf: 2.96, zf: 3.5 }, top: { w: 0.665, zr: 0.34, jr: 0.66, jf: 2.32, zf: 2.7 }, rail: [[0.3, 1.575], [1.6, 1.62], [2.7, 1.58]], crown: 0.055 },
    side: [[0, "c"], [0.05, "d"], [0.5, "p"], [0.55, "s"]], screen: 78, back: 62, fin: true },
  // An estate: the roof runs on to the tailgate, three side windows.
  wagon: { kind: 0, L: 4.75, W: 1.82, r: 0.325, axles: [0.95, 3.75], floor: 0.3, hip: 0.5, seats: [2.48, 1.6], seams: [3.36, 2.32, 1.46], handles: [2.48, 1.64], rails: true,
    belt: [[0, 0.99], [0.5, 0.99], [1.6, 0.955], [3.2, 0.905], [3.6, 0.89], [4.22, 0.82], [4.75, 0.76]], jr: 0.4, jf: 4.22, n: [3.4, 2.7],
    F: [[0.21, 0.25, 0.38, 0.5, 0.605, 0.705, 0.74, 0.765], [0.15, 0.05, 0.01, 0, 0.03, 0.08, 0.12, 0.2]], lampF: [4, 5, 32, 82], grille: [4, 5, 30],
    R: [[0.27, 0.32, 0.45, 0.6, 0.75, 0.9, 0.955, 0.99], [0.15, 0.06, 0.02, 0, 0.03, 0.045, 0.07, 0.12]], lampR: [4, 5, 50, 90], wrap: 0.16, plate: 0.62,
    house: { base: { w: 0.83, zr: 0.17, jr: 0.48, jf: 3.12, zf: 3.66 }, top: { w: 0.62, zr: 0.46, jr: 0.74, jf: 2.46, zf: 2.82 }, rail: [[0.4, 1.4], [1.9, 1.44], [2.85, 1.405]], crown: 0.05 },
    side: [[0, "c"], [0.06, "d"], [0.33, "p"], [0.36, "d"], [0.655, "p"], [0.69, "s"]], screen: 77, back: 62 },
  // A dual-cab ute with a hard cover over the tray.
  ute: { kind: 1, L: 5.3, W: 1.88, r: 0.385, axles: [1.1, 4.16], floor: 0.55, hip: 0.8, seats: [3.0, 2.18], seams: [3.84, 2.94, 2.1], handles: [3.1, 2.26], clad: true, tray: 1.66, gate: true,
    belt: [[0, 1.12], [1.62, 1.12], [1.74, 1.125], [3.6, 1.1], [4.1, 1.09], [4.72, 1.045], [5.3, 0.985]], jr: 0.13, jf: 4.7, n: [6, 3.2],
    sill: [0.4, 0.47, 0.56, 0.72],
    F: [[0.42, 0.47, 0.6, 0.72, 0.83, 0.94, 0.975, 1.0], [0.12, 0.04, 0, 0, 0.03, 0.05, 0.08, 0.14]], lampF: [4, 5, 40, 84], grille: [3, 5, 36],
    R: [[0.5, 0.54, 0.64, 0.7, 0.75, 1.02, 1.09, 1.12], [0.1, 0.0, -0.03, 0.03, 0.04, 0.035, 0.035, 0.05]], lampR: [4, 5, 68, 90], wrap: 0.05, plate: 0.6,
    house: { base: { w: 0.84, zr: 1.7, jr: 1.8, jf: 3.58, zf: 4.12 }, top: { w: 0.68, zr: 1.84, jr: 1.96, jf: 2.98, zf: 3.34 }, rail: [[1.8, 1.7], [2.5, 1.74], [3.4, 1.7]], crown: 0.06 },
    side: [[0, "c"], [0.05, "s"], [0.44, "p"], [0.5, "s"]], screen: 78, back: 60 },
  van: { kind: 1, L: 5.0, W: 1.92, r: 0.335, axles: [0.98, 3.98], floor: 0.45, hip: 0.86, seats: [3.55], seams: [4.36, 3.36, 2.16], handles: [3.48, 3.2],
    belt: [[0, 1.16], [3.4, 1.16], [4.0, 1.13], [4.46, 1.05], [5.0, 0.9]], jr: 0.2, jf: 4.46, n: [6, 3],
    sill: [0.24, 0.31, 0.42, 0.62],
    F: [[0.25, 0.3, 0.42, 0.56, 0.72, 0.86, 0.895, 0.92], [0.14, 0.05, 0.01, 0, 0.03, 0.08, 0.12, 0.17]], lampF: [4, 5, 44, 86], grille: [4, 5, 40],
    R: [[0.32, 0.36, 0.46, 0.6, 0.74, 1.1, 1.13, 1.16], [0.06, 0, -0.01, 0.03, 0.03, 0.03, 0.03, 0.03]], lampR: [4, 5, 74, 90], wrap: 0.03, plate: 0.66, gate: true, split: true,
    house: { base: { w: 0.93, zr: 0.035, jr: 0.2, jf: 4.06, zf: 4.62 }, top: { w: 0.83, zr: 0.12, jr: 0.3, jf: 3.5, zf: 3.84 }, rail: [[0, 1.84], [2, 1.87], [3.9, 1.82]], crown: 0.075 },
    side: [[0, "c"], [0.8, "p"], [0.815, "s"]], screen: 79, back: 52, rowTop: 0.84 },
  // A light truck: a cab-over cab in the vehicle's paint before a white box body, twin rear wheels.
  truck: { kind: 1, L: 5.7, W: 2.0, r: 0.37, axles: [1.15, 4.6], floor: 0.8, hip: 1.18, seats: [4.35], seams: [4.98, 4.02], handles: [4.14], clad: true, truck: true, z0: 3.76,
    belt: [[3.76, 1.36], [4.9, 1.34], [5.44, 1.3], [5.7, 1.26]], jr: 3.9, jf: 5.3, n: [6, 4],
    sill: [0.5, 0.57, 0.68, 0.84],
    F: [[0.46, 0.5, 0.62, 0.74, 0.88, 1.03, 1.2, 1.26], [0.06, 0.02, 0, 0, 0.02, 0.04, 0.06, 0.08]], lampF: [3, 4, 44, 84], grille: [4, 5, 40],
    R: [[0.56, 0.6, 0.7, 0.8, 0.95, 1.2, 1.32, 1.36], [0, 0, 0, 0, 0, 0, 0, 0]], plate: 0.62,
    house: { base: { w: 0.95, zr: 3.77, jr: 3.9, jf: 5.2, zf: 5.6 }, top: { w: 0.86, zr: 3.8, jr: 3.95, jf: 5.0, zf: 5.34 }, rail: [[3.7, 2.24], [4.6, 2.27], [5.4, 2.22]], crown: 0.07 },
    side: [[0, "c"], [0.18, "s"]], screen: 76, back: 0 },
  // A low-floor city bus: upright sides with a band of windows, doors on the kerb side, a pod on the roof.
  bus: { kind: 2, L: 12, W: 2.5, r: 0.5, axles: [2.6, 9.55], floor: 0.42, hip: 0.86, seats: [], seams: [], handles: [], clad: true,
    belt: [[0, 1.12], [12, 1.1]], jr: 0.3, jf: 11.55, n: [5, 3.4], sideIn: [0.06, 0.01, 0, 0, 0, 0, 0, 0.004],
    sill: [0.3, 0.36, 0.48, 0.72],
    F: [[0.32, 0.37, 0.48, 0.6, 0.72, 0.9, 1.0, 1.05], [0.08, 0.03, 0.01, 0, 0.01, 0.025, 0.035, 0.04]], lampF: [3, 4, 44, 84], grille: [9, 9, 0],
    R: [[0.36, 0.4, 0.5, 0.62, 0.78, 1.0, 1.1, 1.15], [0.05, 0.01, 0, 0, 0, 0, 0, 0.005]], lampR: [4, 5, 66, 90], wrap: 0.02, plate: 0.55,
    house: { base: { w: 1.246, zr: 0.01, jr: 0.3, jf: 11.55, zf: 11.96 }, top: { w: 1.2, zr: 0.05, jr: 0.35, jf: 11.45, zf: 11.84 }, rail: [[0, 2.98], [12, 2.98]], crown: 0.12 },
    side: [[0, "c"], [0.075, "s"], [0.19, "p"], [0.196, "s"], [0.32, "p"], [0.326, "s"], [0.45, "p"], [0.456, "s"], [0.58, "p"], [0.586, "s"], [0.71, "p"], [0.716, "s"], [0.86, "p"], [0.866, "s"]],
    screen: 84, back: 0, rowTop: 0.8 },
};
T.taxi = { ...T.sedan, taxi: true };
export const SHAPES = Object.fromEntries(Object.entries(T).map(([k, s]) => [k, { ...s, H: s.truck ? 3.04 : Math.max(...s.house.rail.map(p => p[1])) + s.house.crown }]));
export const heightOf = s => s.H;
// Far off, one coarse shape per group, scaled per vehicle to its own size.
export const FAR = { car: SHAPES.sedan, tall: SHAPES.suv, truck: SHAPES.truck, bus: SHAPES.bus };
export const FAR_OF = { hatch: "car", sedan: "car", taxi: "car", wagon: "car", suv: "tall", ute: "tall", van: "tall", truck: "truck", bus: "bus" };

const LOD = [
  { rows: [0, 1, 2, 3, 4, 5, 6, 7], R: [0, 10, 20, 32, 44, 55, 64, 73, 82, 90], F: [0, 9, 18, 28, 38, 48, 57, 66, 74, 82, 90], step: 0.32, arch: 12, v: [0, 0.075, 0.28, 0.5, 0.72, 0.9], deck: [0, 0.3, 0.6, 0.8, 0.9, 0.912, 0.96, 1], roof: [0, 0.35, 0.65, 0.88, 1], round: true },
  { rows: [0, 1, 3, 4, 5, 7], R: [0, 26, 50, 70, 90], F: [0, 26, 50, 72, 90], step: 0.8, arch: 7, v: [0, 0.075, 0.5, 0.9], deck: [0, 0.6, 0.92, 1], roof: [0, 0.6, 1], round: true },
  { rows: [1, 4, 7], R: [0, 55, 90], F: [0, 55, 90], step: 9, arch: 0, v: [0, 1], deck: [0, 1], roof: [0, 1], round: false },
];

const lerp = (a, b, t) => a + (b - a) * t, clamp = (x, a, b) => Math.max(a, Math.min(b, x)), smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const along = (list, z) => { if (z <= list[0][0]) return list[0][1]; for (let i = 1; i < list.length; i++) if (z <= list[i][0]) { const [a, y] = list[i - 1], [b, w] = list[i], t = (z - a) / (b - a); return lerp(y, w, t * t * (3 - 2 * t) * 0.6 + t * 0.4); } return list[list.length - 1][1]; };
const uniq = (a, eps = 0.004) => a.sort((x, y) => x - y).filter((x, i, l) => !i || x - l[i - 1] > eps);

// ---- triangles with their materials ----
class Skin {
  constructor() { this.pos = []; this.mat = []; }
  tri(a, b, c, m) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-12) return;
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); this.mat.push(m);
  }
  // A quad facing the side `out` points to.
  quad(a, b, c, d, m, out) {
    const ux = c[0] - a[0], uy = c[1] - a[1], uz = c[2] - a[2], vx = d[0] - b[0], vy = d[1] - b[1], vz = d[2] - b[2];
    const s = (uy * vz - uz * vy) * out[0] + (uz * vx - ux * vz) * out[1] + (ux * vy - uy * vx) * out[2];
    if (s >= 0) { this.tri(a, b, c, m); this.tri(a, c, d, m); } else { this.tri(a, d, c, m); this.tri(a, c, b, m); }
  }
  // The same on both sides of the car (the points are of the left half, x ≥ 0).
  pair(a, b, c, d, m, out) {
    this.quad(a, b, c, d, m, out);
    const f = p => [-p[0], p[1], p[2]];
    this.quad(f(a), f(b), f(c), f(d), m, [-out[0], out[1], out[2]]);
  }
  // A box, narrowed and shifted toward its top by `top` [scale x, scale z, dz].
  box(cx, y0, cz, sx, sy, sz, m, top = [1, 1, 0]) {
    const p = (i, j, k) => { const w = j ? top[0] : 1, l = j ? top[1] : 1; return [cx + i * sx / 2 * w, y0 + j * sy, cz + k * sz / 2 * l + (j ? top[2] : 0)]; };
    for (const s of [1, -1]) {
      this.quad(p(s, 0, -1), p(s, 1, -1), p(s, 1, 1), p(s, 0, 1), m, [s, 0, 0]);
      this.quad(p(-1, 0, s), p(1, 0, s), p(1, 1, s), p(-1, 1, s), m, [0, 0, s]);
    }
    this.quad(p(-1, 1, -1), p(1, 1, -1), p(1, 1, 1), p(-1, 1, 1), m, [0, 1, 0]);
    this.quad(p(-1, 0, -1), p(1, 0, -1), p(1, 0, 1), p(-1, 0, 1), m, [0, -1, 0]);
  }
  // A rounded blob: rows of a sphere, scaled.
  blob(c, s, m, nu = 8, nv = 5) {
    const at = (i, j) => { const a = i / nu * 2 * Math.PI, b = j / nv * Math.PI; return [c[0] + s[0] * Math.sin(b) * Math.cos(a), c[1] - s[1] * Math.cos(b), c[2] + s[2] * Math.sin(b) * Math.sin(a)]; };
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const q = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], o = [0, 1, 2].map(k => q.reduce((t, p) => t + p[k], 0) / 4 - c[k]); this.quad(...q, m, o); }
  }
  // A flat ring or disc facing along `d` (1 or −1 along z).
  disc(c, r, m, d = 1, n = 10) {
    for (let i = 0; i < n; i++) { const a = i / n * 2 * Math.PI, b = (i + 1) / n * 2 * Math.PI; const p = [c, [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), c[2]], [c[0] + r * Math.cos(b), c[1] + r * Math.sin(b), c[2]]]; d > 0 ? this.tri(...p, m) : this.tri(p[0], p[2], p[1], m); }
  }
  // → BufferGeometry: normals smoothed across edges flatter than `crease`, materials packed in bytes.
  geometry(dz = 0, crease = 0.62) {
    const n = this.pos.length / 3, P = new Float32Array(this.pos), N = new Float32Array(n * 3), F = new Float32Array(n), tint = new Uint8Array(n * 4), props = new Uint8Array(n * 4);
    if (dz) for (let i = 2; i < P.length; i += 3) P[i] += dz;
    const at = new Map(), cs = Math.cos(crease), q = v => Math.round(v * 5000) + 65536;
    for (let t = 0; t < n / 3; t++) {
      const o = t * 9, ux = P[o + 3] - P[o], uy = P[o + 4] - P[o + 1], uz = P[o + 5] - P[o + 2], vx = P[o + 6] - P[o], vy = P[o + 7] - P[o + 1], vz = P[o + 8] - P[o + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
      for (let k = 0; k < 3; k++) {
        const i = t * 3 + k; N[i * 3] = x / l; N[i * 3 + 1] = y / l; N[i * 3 + 2] = z / l; F[i] = l;
        const key = (q(P[i * 3]) * 131072 + q(P[i * 3 + 1])) * 131072 + q(P[i * 3 + 2]);
        const L = at.get(key); if (L) L.push(i); else at.set(key, [i]);
      }
    }
    const out = new Float32Array(n * 3);
    for (const L of at.values()) for (const i of L) {
      let x = 0, y = 0, z = 0; const a = N[i * 3], b = N[i * 3 + 1], c = N[i * 3 + 2];
      for (const j of L) if (N[j * 3] * a + N[j * 3 + 1] * b + N[j * 3 + 2] * c > cs) { x += N[j * 3] * F[j]; y += N[j * 3 + 1] * F[j]; z += N[j * 3 + 2] * F[j]; }
      const l = Math.hypot(x, y, z) || 1; out[i * 3] = x / l; out[i * 3 + 1] = y / l; out[i * 3 + 2] = z / l;
    }
    const col = new THREE.Color();
    const pack = {}; for (const [k, [hex, rough, metal, paint, alpha, code]] of Object.entries(MAT)) { col.set(hex); pack[k] = [col.r, col.g, col.b].map(v => Math.round(Math.sqrt(v) * 255)).concat(Math.round(paint * 255), Math.round(rough * 255), Math.round(metal * 255), Math.round(alpha * 255), code * 16); }
    for (let i = 0; i < n; i++) { const p = pack[this.mat[(i / 3) | 0]]; for (let k = 0; k < 4; k++) { tint[i * 4 + k] = p[k]; props[i * 4 + k] = p[k + 4]; } }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(P, 3)); g.setAttribute("normal", new THREE.BufferAttribute(out, 3));
    g.setAttribute("tint", new THREE.BufferAttribute(tint, 4, true)); g.setAttribute("props", new THREE.BufferAttribute(props, 4, true));
    return g;
  }
}

// A point of an outline at column c: round the tail's corner (k "R", f° from the middle), along the side ("S", z, or u from
// joint to joint), round the nose's ("F").
function outline(o, c, n) {
  if (c.k === "S") return [o.w, c.z ?? lerp(o.jr, o.jf, c.u)];
  const e = 2 / n[c.k === "R" ? 0 : 1], a = c.f * Math.PI / 180, s = Math.sin(a) ** e, k = Math.max(0, Math.cos(a)) ** e;
  return c.k === "R" ? [o.w * s, o.jr - (o.jr - o.zr) * k] : [o.w * s, o.jf + (o.zf - o.jf) * k];
}

// → { body, glass } geometries (glass null below the finest level).
export function buildShape(name, lod = 0) {
  const s = SHAPES[name], D = LOD[lod], B = new Skin(), G = lod === 0 ? new Skin() : null, L = s.L, hw = s.W / 2, z0 = s.z0 || 0;
  const sillY = s.sill || SILL, sideIn = s.sideIn || SIDE_IN, R = s.r + 0.055, [H0, H1] = [s.house.base, s.house.top];
  const belt = z => along(s.belt, z);

  const N2 = s.n2 || [2.6, 2.4];
  const houseCols = [];
  for (const f of uniq([...D.R, ...(s.back ? [s.back] : [])], 3)) houseCols.push({ k: "R", f });
  const tags = s.side, us = lod < 2 ? uniq([...tags.map(t => t[0]), 1, ...(lod ? [] : [0.25, 0.75, 0.9])], 0.004) : [0, 1];
  for (const u of us) if (u > 0 && u < 1) houseCols.push({ k: "S", u });
  for (const f of uniq([...D.F, s.screen, Math.min(88, s.screen + 5)], 3).reverse()) houseCols.push({ k: "F", f });

  // ---- the ring ----
  const sideY = (k, z) => k < 4 ? sillY[k] : k === 7 ? belt(z) : k === 6 ? belt(z) - 0.035 : k === 5 ? belt(z) - 0.11 : Math.max(sillY[3] + 0.03, belt(z) - 0.235);
  const taper = z => 1 - 0.035 * smooth((z - L * 0.72) / (L * 0.28)) - 0.025 * smooth((L * 0.2 - z) / (L * 0.2));
  // Point of the ring at row k, column c.
  const at = (k, c) => {
    const o = { w: hw - sideIn[k], zr: z0 + s.R[1][k], jr: s.jr, jf: s.jf, zf: L - s.F[1][k] }, [x, z] = outline(o, c, s.n);
    let y = sideY(k, z);
    if (c.k !== "S") { const b = smooth((90 - c.f) / 42); y = lerp(y, (c.k === "R" ? s.R : s.F)[0][k], b); }
    if (c.arch != null) { const d = z - c.arch; y = Math.max(y, s.r + Math.sqrt(Math.max(0, R * R - d * d))); }
    return [x * (s.kind === 2 ? 1 : taper(z)), y, z];
  };
  const cols = [];
  const lampAngles = (l, from) => (l && lod < 2 ? [l[2], l[3]].filter(f => f < 90) : []).concat(from);
  // Where the house's base comes over a corner of the plan: the ring's column at the same z, so the two share their points.
  const cornerAt = z => { const back = z < s.jr, e = 2 / s.n[back ? 0 : 1], end = back ? z0 + s.R[1][7] : L - s.F[1][7], t = back ? (s.jr - z) / (s.jr - end) : (z - s.jf) / (end - s.jf); return { k: back ? "R" : "F", f: Math.acos(clamp(t, 0, 1) ** (1 / e)) * 180 / Math.PI }; };
  const over = lod < 2 ? houseCols.map(c => outline(H0, c, N2)[1]) : [], corner = (list, k) => { const own = uniq(list, 3); for (const z of over) if (k === "R" ? z < s.jr : z > s.jf) { const { f } = cornerAt(z); if (own.every(g => Math.abs(g - f) > 0.05)) own.push(f); } return own.sort((a, b) => a - b); };
  for (const f of corner(lampAngles(s.lampR, D.R), "R")) cols.push({ k: "R", f });
  const sideZ = []; for (let z = s.jr + D.step; z < s.jf - D.step * 0.4; z += D.step) sideZ.push(z);
  if (s.wrap && lod < 2) sideZ.push(s.jr + s.wrap);
  // The ring and the deck share their stations along the side (else their edges meet between points, and it shows in the shading):
  // so these take in the house's too, and each wheel arch's.
  const axles = lod < 2 ? s.axles.filter(a => a > z0) : [], must = [s.tray, s.tray && s.tray - 0.02, ...(lod < 2 ? [H0.zf, H0.zr, H0.jf, H0.jr] : [])].filter(z => z && z > s.jr && z < s.jf);
  for (const c of houseCols) { const z = outline(H0, c, N2)[1]; if (z > s.jr + 0.02 && z < s.jf - 0.02 && lod < 1) sideZ.push(z); }
  const side = [];
  for (const a of axles) {
    side.push({ k: "S", z: a - R }, { k: "S", z: a + R + 1e-4 });
    for (let i = 0; i <= D.arch; i++) side.push({ k: "S", z: a - R * Math.cos(i / D.arch * Math.PI) + 5e-5, arch: a });
  }
  const own = side.map(c => c.z), clearOf = (z, l, e) => l.every(o => Math.abs(o - z) > e), archAt = z => axles.find(a => Math.abs(z - a) < R);
  for (const z of uniq(must, 0.004)) if (clearOf(z, own, 0.002)) { side.push({ k: "S", z, arch: archAt(z) }); own.push(z); }
  for (const z of uniq(sideZ, 0.03)) if (clearOf(z, own, 0.03)) side.push({ k: "S", z, arch: archAt(z) });
  side.sort((a, b) => a.z - b.z); cols.push(...side);
  for (const f of corner(lampAngles(s.lampF, [...D.F, ...(s.grille && lod < 2 && s.grille[2] ? [s.grille[2]] : [])]), "F").reverse()) cols.push({ k: "F", f });
  const midF = (a, b) => (a.f + b.f) / 2;
  const cellMat = (k0, k1, a, b) => {
    const k = k1 - k0 > 1 && lod ? k1 - 1 : k0, c = a.k === "S" ? b : a, end = a.k === b.k && a.k !== "S" ? a.k : a.k === "S" && b.k === "S" ? "S" : c.k;
    if (end === "S" || a.k !== b.k) {
      if (s.wrap && s.lampR && lod < 2 && k >= s.lampR[0] && k < s.lampR[1] && (a.k === "R" || a.z < s.jr + s.wrap - 0.01)) return "lampR";
      return k === 0 ? "trim" : s.clad && k <= (s.kind === 2 ? 0 : 1) ? "trim" : "paint";
    }
    const f = midF(a, b);
    if (end === "R") {
      if (s.lampR && lod < 2 && k >= s.lampR[0] && k < s.lampR[1] && f > s.lampR[2]) return "lampR";
      if (s.truck) return "paint";
      return k <= 1 ? "trim" : s.clad && k === 2 && s.kind === 1 ? "trim" : "paint";
    }
    if (s.lampF && lod < 2 && k >= s.lampF[0] && k < s.lampF[1] && f > s.lampF[2] && f < s.lampF[3]) return "lampF";
    if (s.grille && lod < 2 && k >= s.grille[0] && k < s.grille[1] && f < s.grille[2]) return "grille";
    return k === 0 ? "trim" : k === 1 ? (f < 52 && s.kind !== 2 ? "grille" : s.clad ? "trim" : "paint") : "paint";
  };
  const outOf = p => [p[0], 0, p[2] - clamp(p[2], z0 + (L - z0) * 0.3, z0 + (L - z0) * 0.7)];
  const lampCells = { lampF: [], lampR: [] };
  for (let r = 0; r + 1 < D.rows.length; r++) for (let i = 0; i + 1 < cols.length; i++) {
    const k0 = D.rows[r], k1 = D.rows[r + 1], q = [at(k0, cols[i]), at(k0, cols[i + 1]), at(k1, cols[i + 1]), at(k1, cols[i])];
    const m = cellMat(k0, k1, cols[i], cols[i + 1]), out = outOf(q[0].map((v, j) => (v + q[2][j]) / 2));
    if (m === "lampF" || m === "lampR") { lampCells[m].push(q); if (lod === 1) B.pair(...q, m === "lampF" ? "headFlat" : "tail", out); else G.pair(...q, m === "lampF" ? "lens" : "redLens", out); }
    else B.pair(...q, m, out);
  }
  // The underside, from sill to sill.
  for (let i = 0; i + 1 < cols.length; i++) { const a = at(D.rows[0], cols[i]), b = at(D.rows[0], cols[i + 1]); B.quad(a, b, [-b[0], b[1], b[2]], [-a[0], a[1], a[2]], "gap", [0, -1, 0]); }
  // x of the side at a place on it, for what is put on the doors.
  const sideX = (z, y) => { const c = { k: "S", z }; let a = at(0, c); for (let k = 1; k < 8; k++) { const b = at(k, c); if (b[1] >= y) return lerp(a[0], b[0], clamp((y - a[1]) / (b[1] - a[1] || 1), 0, 1)); a = b; } return a[0]; };

  // ---- wheel arches: a dark return into the well, and a lip ----
  for (const a of axles) {
    const edge = [[a - R, sideY(0, a - R)]];
    for (let i = 0; i <= D.arch; i++) { const t = i / D.arch * Math.PI; edge.push([a - R * Math.cos(t), s.r + R * Math.sin(t)]); }
    edge.push([a + R, sideY(0, a + R)]);
    const lip = s.clad ? 0.055 : 0.018, h = 0.012;
    for (let i = 0; i + 1 < edge.length; i++) {
      const [p, q] = [edge[i], edge[i + 1]].map(([z, y]) => [sideX(z, y) * taper(z) / taper(z), y, z]), inn = v => [v[0] - 0.3, v[1], v[2]];
      B.pair(p, q, inn(q), inn(p), "gap", [0, s.r - (p[1] + q[1]) / 2, a - (p[2] + q[2]) / 2]);
      if (lod || s.kind === 2) continue;
      const grow = v => { const dz = v[2] - a, dy = Math.max(0, v[1] - s.r), l = Math.hypot(dz, dy) || 1, z = v[2] + dz / l * lip, y = v[1] + dy / l * lip; return [sideX(z, y) + 0.003, y, z]; };
      const P = [p[0] + h, p[1], p[2]], Q = [q[0] + h, q[1], q[2]];
      B.pair(P, Q, grow(q), grow(p), s.clad ? "trim" : "paint", [1, 0, 0]);
      B.pair(p, q, Q, P, s.clad ? "trim" : "paint", [0, s.r - (p[1] + q[1]) / 2, a - (p[2] + q[2]) / 2]);
    }
  }

  // ---- the deck: bonnet, boot or tray, and the ledges beside the glass ----
  const shoulder = z => at(7, { k: "S", z });
  const inner = z => { if (z <= H0.zr || z >= H0.zf) return 0; if (z >= H0.jr && z <= H0.jf) return H0.w; const f = z < H0.jr, n = s.n2 || [2.6, 2.4], N = n[f ? 0 : 1], t = f ? (H0.jr - z) / (H0.jr - H0.zr) : (z - H0.jf) / (H0.zf - H0.jf); return H0.w * (1 - Math.min(1, t) ** N) ** (1 / N); };
  const zF = at(7, { k: "F", f: 0 })[2], zR = at(7, { k: "R", f: 0 })[2];
  const swell = z => (z > H0.jf ? 0.075 : z < H0.jr ? (s.tray ? 0.0 : 0.045) : 0.05) * smooth(Math.min(zF - z, z - zR) / 0.5);
  const deckY = (x, z, xb, yb) => yb + swell(z) * (1 - Math.min(1, x / (xb || 1)) ** 2.4);
  const edgeAt = z => (z >= s.jr && z <= s.jf ? shoulder(z) : at(7, cornerAt(z)));
  const baseAt = c => { const [x, z] = outline(H0, c, N2), e = edgeAt(z); return [x, deckY(x, z, e[0], e[1]), z]; };
  const railY = z => along(s.house.rail, z), roofY = (x, z) => railY(z) + s.house.crown * (1 - Math.min(1, x / H1.w) ** 2.2);
  const topAt = c => { const [x, z] = outline(H1, c, N2); return [x, roofY(x, z), z]; };
  {
    const rows = [];
    for (const c of cols) if (c.k !== "S") { const p = at(7, c); rows.push(p); }
    for (const c of side) rows.push(at(7, c));
    rows.sort((a, b) => a[2] - b[2]);
    const pt = (p, f) => { const xi = Math.min(inner(p[2]), p[0]), x = lerp(xi, p[0], f), tray = s.tray && p[2] < s.tray && f < 0.95; return [x, deckY(x, p[2], p[0], p[1]) - (tray ? 0.022 : 0), p[2]]; };
    for (let i = 0; i + 1 < rows.length; i++) {
      const a = rows[i], b = rows[i + 1]; if (b[2] - a[2] < 1e-4) continue;
      const cab = Math.min(inner(a[2]), inner(b[2])) > H0.w * 0.98, fr = cab ? [0, 1] : D.deck;
      for (let j = 0; j + 1 < fr.length; j++) {
        const tray = s.tray && b[2] <= s.tray + 0.001 && fr[j + 1] < 0.95, bonnet = lod === 0 && s.kind !== 2 && !s.truck && fr[j] === 0.9 && a[2] > H0.zf - 0.12 && b[2] < zF - 0.05;
        B.pair(pt(a, fr[j]), pt(a, fr[j + 1]), pt(b, fr[j + 1]), pt(b, fr[j]), tray ? "tray" : bonnet ? "gap" : "paint", [0, 1, 0]);
      }
    }
  }

  // ---- the house ----
  const gv = s.rowTop || 0.9, vs = lod < 2 ? D.v.map(v => v * gv / 0.9) : [0, 1];
  const bulge = 0.022;
  const wall = (c, v) => { const a = baseAt(c), b = topAt(c), low = b[1] - 0.05, t = v; const out = bulge * Math.sin(Math.PI * t); const dx = c.k === "S" ? 1 : Math.sin(c.f * Math.PI / 180), dz = c.k === "S" ? 0 : (c.k === "F" ? 1 : -1) * Math.cos(c.f * Math.PI / 180); return [lerp(a[0], b[0], t) + out * dx, lerp(a[1], low, t), lerp(a[2], b[2], t) + out * dz]; };
  // The roof's edge, rounded over: from the wall's top to a little in from the edge.
  const edgeRows = D.round ? [[0.018, 0.016], [0.06, 0.0]] : [];
  const edgePt = (c, [inset, drop]) => { const [x, z] = outline(H1, c, N2), b = topAt(c), dx = c.k === "S" ? 1 : Math.sin(c.f * Math.PI / 180), dz = c.k === "S" ? 0 : (c.k === "F" ? -1 : 1) * Math.cos(c.f * Math.PI / 180); const X = Math.max(0, x - inset * dx), Z = z + inset * dz; return [X, roofY(X, Z) - drop - (drop ? 0 : 0.004), Z]; };
  const tagOf = (a, b) => {
    if (a.k === "F" && b.k === "F") { const f = midF(a, b); return f < s.screen ? "W" : f < s.screen + 5 ? "p" : "c"; }
    if (a.k === "R" && b.k === "R") return midF(a, b) < s.back ? "R" : "c";
    const u = a.k === "S" ? (b.k === "S" ? (a.u + b.u) / 2 : (a.u + 1) / 2) : (b.k === "S" ? b.u / 2 : 0.5);
    let t = tags[0][1]; for (const [x, g] of tags) if (u >= x) t = g; return t;
  };
  const GLASS = { W: "pane", R: "dark", s: "pane", d: "dark" };
  for (let i = 0; i + 1 < houseCols.length; i++) {
    const a = houseCols[i], b = houseCols[i + 1], tag = tagOf(a, b), glass = GLASS[tag];
    for (let j = 0; j + 1 < vs.length; j++) {
      const q = [wall(a, vs[j]), wall(b, vs[j]), wall(b, vs[j + 1]), wall(a, vs[j + 1])], out = outOf(q[0].map((v, n) => (v + q[2][n]) / 2));
      const seal = lod < 2 && j === 0;
      if (glass && !seal) { if (G) G.pair(...q, glass, out); else B.pair(...q, "glass", out); }
      else B.pair(...q, glass || tag === "p" ? "black" : "paint", out);
    }
    if (lod < 2) {
      const top = vs[vs.length - 1], v1 = Math.min(1, top + 0.035);
      const q = [wall(a, top), wall(b, top), wall(b, v1), wall(a, v1)], out = outOf(q[0]);
      B.pair(...q, glass || tag === "p" ? "black" : "paint", out);
      const r = [wall(a, v1), wall(b, v1), wall(b, 1), wall(a, 1)]; B.pair(...r, s.kind === 2 && tag !== "c" && tag !== "R" ? "paint" : "paint", out);
      let P = [wall(a, 1), wall(b, 1)];
      for (const e of edgeRows) { const Q = [edgePt(a, e), edgePt(b, e)]; B.pair(P[0], P[1], Q[1], Q[0], "paint", [out[0], 1, out[2]]); P = Q; }
    }
  }
  {
    const rows = houseCols.map(c => (D.round && lod < 2 ? edgePt(c, edgeRows[1]) : wall(c, 1))).sort((a, b) => a[2] - b[2]);
    for (let i = 0; i + 1 < rows.length; i++) for (let j = 0; j + 1 < D.roof.length; j++) {
      const p = (r, f) => { const x = r[0] * f; return [x, f === 1 ? r[1] : roofY(x, r[2]) - (lod < 2 ? 0.004 : 0.05), r[2]]; };
      B.pair(p(rows[i], D.roof[j]), p(rows[i], D.roof[j + 1]), p(rows[i + 1], D.roof[j + 1]), p(rows[i + 1], D.roof[j]), "paint", [0, 1, 0]);
    }
  }

  // ---- everything put on it ----
  const zf = L, face = (x0, x1, y0, y1, z, d, m, S = B) => S.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], m, [0, 0, d]);
  if (lod === 2) {
    // Lamps and glass-coded cells are too coarse out here: four small lamps for the night.
    const fy = (s.F[0][4] + s.F[0][5]) / 2, ry = (s.R[0][4] + s.R[0][5]) / 2, fz = zf - s.F[1][4] + 0.02;
    for (const x of [1, -1]) { face(x * hw * 0.8 - 0.14, x * hw * 0.8 + 0.14, fy - 0.06, fy + 0.06, fz - 0.05, 1, "headFlat"); face(x * hw * 0.82 - 0.13, x * hw * 0.82 + 0.13, ry - 0.07, ry + 0.07, s.truck ? -0.01 : s.R[1][4] - 0.0, -1, "tail"); }
  }
  if (lod < 2) {
    if (lod === 0) lamps(s, B, lampCells);
    // Plates: blank, on a dark holder.
    { const y = s.F[0][2] - 0.02; face(-0.2, 0.2, y - 0.012, y + 0.122, zf + 0.006, 1, "gap"); face(-0.186, 0.186, y, y + 0.11, zf + 0.01, 1, "plate"); }
    const ry = s.plate, rz = s.truck ? -0.012 : Math.min(...s.R[1].slice(2, 5)) - 0.004; face(-0.2, 0.2, ry - 0.012, ry + 0.122, rz, -1, "gap"); face(-0.186, 0.186, ry, ry + 0.11, rz - 0.004, -1, "plate");
    // Shut lines down the sides, handles, mirrors, the bonnet's and tailgate's edges.
    const line = (pts, w, out) => { for (let i = 0; i + 1 < pts.length; i++) { const [a, b] = [pts[i], pts[i + 1]]; B.pair([a[0], a[1], a[2] - w], [b[0], b[1], b[2] - w], [b[0], b[1], b[2] + w], [a[0], a[1], a[2] + w], "gap", out); } };
    for (const z of s.seams) {
      let lo = sideY(1, z) + 0.02; for (const a of axles) { const d = Math.abs(z - a); if (d < R + 0.02) lo = Math.max(lo, s.r + Math.sqrt(Math.max(0, (R + 0.03) ** 2 - d * d))); }
      const ys = [lo, sideY(2, z), sideY(3, z), sideY(4, z), sideY(5, z), sideY(6, z), belt(z)].filter(y => y >= lo).sort((a, b) => a - b);
      line(ys.map(y => [sideX(z, y) + (lod ? 0.005 : 0.0025), y, z]), lod ? 0.009 : 0.0045, [1, 0, 0]);      // (wider in the plainer body: a thin line breaks into dashes without smoothing)
    }
    for (const z of s.handles) { const y = belt(z) - 0.15, x = sideX(z, y); B.pair([sideX(z - 0.13, y - 0.02) + 0.003, y - 0.02, z - 0.13], [sideX(z + 0.07, y - 0.02) + 0.003, y - 0.02, z + 0.07], [sideX(z + 0.07, y + 0.035) + 0.003, y + 0.035, z + 0.07], [sideX(z - 0.13, y + 0.035) + 0.003, y + 0.035, z - 0.13], "gap", [1, 0, 0]); for (const sx of [1, -1]) B.box(sx * (x + 0.024), y, z - 0.03, 0.03, 0.03, 0.18, "paint", [0.8, 0.94, 0]); }
    if (s.gate) {                                              // a tailgate or barn doors: a line round the panel, a handle
      const y0 = s.R[0][3] + 0.012, y1 = s.R[0][7] - 0.01, x = hw * 0.8, z = s.R[1][4] - 0.006;
      for (const sx of [1, -1]) face(sx * x - 0.005, sx * x + 0.005, y0, y1, z, -1, "gap");
      face(-x, x, y0 - 0.005, y0 + 0.005, z, -1, "gap");
      if (s.split) face(-0.005, 0.005, y0, 1.86, z, -1, "gap"); else { face(-0.13, 0.13, y1 - 0.13, y1 - 0.06, z, -1, "trim"); }
    } else if (s.kind === 0 && lod === 0) {
      const edge = (s.lampR[2] || 50) - 5, back = (k, f) => { const p = at(k, { k: "R", f }); return [p[0], p[1], p[2] - 0.004]; };
      const strip = (P, dx, dy) => { for (let i = 0; i + 1 < P.length; i++) { const [a, b] = [P[i], P[i + 1]]; B.pair([a[0] - dx, a[1] - dy, a[2]], [a[0] + dx, a[1] + dy, a[2]], [b[0] + dx, b[1] + dy, b[2]], [b[0] - dx, b[1] - dy, b[2]], "gap", [0.2, 0, -1]); } };
      strip([3, 4, 5, 6, 7].map(k => back(k, edge)), 0.004, 0);
      strip([0, 12, 22, 32, 40, edge].filter((f, i, l) => !i || f > l[i - 1]).map(f => { const a = back(3, f), b = back(4, f), t = 0.08; return a.map((v, i) => lerp(v, b[i], t)); }), 0, 0.004);
    }
    if (lod === 0) grille(s, B, at);
    mirrors(s, B, belt, sideX, lod);
    if (s.back && s.kind !== 2) { const y = wall({ k: "R", f: 0 }, Math.min(1, gv + 0.05)); face(-0.17, 0.17, y[1] - 0.012, y[1] + 0.012, y[2] - 0.012, -1, "brake"); }
    if (s.rails) for (const sx of [1, -1]) { const a = lerp(H1.jr, H1.jf, 0.02), b = lerp(H1.jr, H1.jf, 1), x = H1.w - 0.05; B.box(sx * x, roofY(x, (a + b) / 2) - 0.005, (a + b) / 2, 0.03, 0.042, b - a, "trim", [0.8, 0.96, 0]); }
    if (s.fin && lod === 0) { const z = H1.jr + 0.1; B.box(0, roofY(0, z) - 0.005, z, 0.045, 0.055, 0.16, "paint", [0.4, 0.35, -0.04]); }
    if (s.taxi) { const z = (H1.jr + H1.jf) / 2, y = roofY(0, z); B.box(0, y - 0.01, z, 0.84, 0.04, 0.3, "trim"); B.box(0, y + 0.03, z, 0.76, 0.15, 0.24, "taxi", [0.94, 0.7, 0]); }
    if (s.truck) truckBox(s, B, lod);
    if (s.kind === 2) busParts(s, B, G, lod, wall);
    if (lod === 0 && s.kind !== 2) cabin(s, B, belt);
  } else if (s.truck) truckBox(s, B, lod);
  return { body: B.geometry(-L / 2), glass: G ? G.geometry(-L / 2) : null };
}

// Lamps set back behind their lenses: a housing, and in it a strip and two projectors (front), or a glowing strip with a brake
// light, an indicator and a reversing light (rear).
function lamps(s, B, cells) {
  const set = (qs, depth, wallM, d) => {
    if (!qs.length) return null;
    const back = p => { const nx = p[0] / (s.W / 2), k = Math.abs(nx) ** 6; return [p[0] - depth * k, p[1], p[2] - d * depth * (1 - k * 0.6)]; };
    const edges = new Map(), key = (a, b) => [a, b].map(p => p.map(v => Math.round(v * 2000)).join()).sort().join("|");
    for (const q of qs) for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4], k = key(a, b); edges.has(k) ? edges.set(k, null) : edges.set(k, [a, b]); }
    const c = [0, 1, 2].map(k => qs.reduce((t, q) => t + (q[0][k] + q[2][k]) / 2, 0) / qs.length);
    for (const e of edges.values()) if (e) { const [a, b] = e; B.pair(a, b, back(b), back(a), wallM, [c[0] - (a[0] + b[0]) / 2, c[1] - (a[1] + b[1]) / 2, 0]); }
    for (const q of qs) B.pair(...q.map(back), wallM, [0.3, 0, d]);
    return { back, c };
  };
  const strip = (q, back, v0, v1, out, m, d) => { const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), f = (a, b, t) => { const p = mix(a, b, t), r = back(p); return mix(r, p, out); }; B.pair(f(q[0], q[3], v0), f(q[1], q[2], v0), f(q[1], q[2], v1), f(q[0], q[3], v1), m, [0.3, 0, d]); };
  const F = set(cells.lampF, 0.055, "bowl", 1);
  if (F) {
    const qs = cells.lampF.slice().sort((a, b) => b[0][0] - a[0][0]);                                  // outermost first
    qs.forEach((q, i) => strip(q, F.back, 0.06, 0.24, 0.55, i === 0 ? "turn" : "beam", 1));
    const xs = qs.flatMap(q => q.map(p => p[0])), y0 = Math.min(...qs.flatMap(q => q.map(p => p[1]))), y1 = Math.max(...qs.flatMap(q => q.map(p => p[1]))), x0 = Math.min(...xs), x1 = Math.max(...xs), r = Math.min(0.036, (y1 - y0) * 0.27);
    for (const t of [0.3, 0.62]) { const x = x0 + (x1 - x0) * t, near = qs.reduce((a, q) => (Math.abs((q[0][0] + q[1][0]) / 2 - x) < Math.abs((a[0][0] + a[1][0]) / 2 - x) ? q : a)), z = (near[0][2] + near[1][2]) / 2 - 0.035, y = y0 + (y1 - y0) * 0.62; for (const sx of [1, -1]) { B.disc([sx * x, y, z], r * 1.25, "metal", 1, 12); B.disc([sx * x, y, z + 0.006], r, "beam", 1, 12); } }
  }
  const Rr = set(cells.lampR, 0.045, "tailBowl", -1);
  if (Rr) {
    const qs = cells.lampR.slice().sort((a, b) => a[0][0] - b[0][0] || a[0][2] - b[0][2]), n = qs.length;    // innermost first
    qs.forEach((q, i) => { const u = n > 1 ? i / (n - 1) : 1; strip(q, Rr.back, 0.1, 0.34, 0.45, "tail", -1); strip(q, Rr.back, 0.48, 0.9, 0.35, u < 0.2 ? "reverse" : u < 0.45 ? "turn" : "brake", -1); });
  }
}

// The grille's bars, and the plate's holder in the air intake under it.
function grille(s, B, at) {
  if (!s.grille[2]) return;
  const [k0, k1, f1] = s.grille, n = s.grille[1] - s.grille[0] > 1 ? 6 : 3, fs = [0, f1 * 0.35, f1 * 0.7, f1 * 0.98], y0 = s.F[0][k0], y1 = s.F[0][k1];
  const on = (y, f) => { let k = k0; while (k + 1 < k1 && s.F[0][k + 1] < y) k++; const a = at(k, { k: "F", f }), b = at(k + 1, { k: "F", f }), t = (y - a[1]) / (b[1] - a[1] || 1); return a.map((v, i) => v + (b[i] - v) * t); };
  for (let j = 0; j <= n; j++) {
    const y = lerp(y0 + 0.008, y1 - 0.008, j / n), h = 0.006, d = 0.008;
    for (let i = 0; i + 1 < fs.length; i++) {
      const [a, b] = [on(y, fs[i]), on(y, fs[i + 1])], o = (p, dy, dz) => [p[0], p[1] + dy, p[2] + dz];
      B.pair(o(a, -h, d), o(b, -h, d), o(b, h, d), o(a, h, d), j === 0 || j === n ? "black" : "trim", [0.2, 0, 1]);
      B.pair(o(a, h, d), o(b, h, d), o(b, h, -0.01), o(a, h, -0.01), "trim", [0, 1, 0]);
    }
  }
}

function mirrors(s, B, belt, sideX, lod) {
  const z = s.kind === 2 ? s.L - 0.1 : s.house.base.jf + 0.08, y = s.kind === 2 ? 2.2 : belt(z) + (s.kind === 1 ? 0.16 : 0.1), x = s.W / 2 + (s.kind === 2 ? 0.16 : 0.07), big = s.kind === 1 ? 1.25 : 1;
  for (const sx of [1, -1]) {
    if (lod || s.kind === 2) B.box(sx * x, y - 0.06 * big, z, 0.2 * big, s.kind === 2 ? 0.4 : 0.13 * big, 0.09, s.kind ? "trim" : "paint", [0.92, 0.8, 0]);
    else {
      B.blob([sx * x, y, z], [0.112 * big, 0.074 * big, 0.062], s.kind === 1 ? "trim" : "paint", 14, 9);
      const w = 0.088 * big, h = 0.054 * big; B.quad([sx * x - w, y - h, z - 0.056], [sx * x + w, y - h, z - 0.056], [sx * x + w, y + h, z - 0.056], [sx * x - w, y + h, z - 0.056], "glass", [0, 0, -1]);
    }
    if (s.kind !== 2) B.box(sx * (s.W / 2 - 0.02), y - 0.09 * big, z + 0.005, 0.13, 0.035, 0.05, "black");
  }
}

// Seats, dash and wheel (on the right: this is Brisbane).
function cabin(s, B, belt) {
  const H = s.house.base, hip = s.hip, w = H.w, seat = (x, z, wide, m) => {
    B.box(x, hip - 0.17, z + 0.2, wide, 0.17, 0.5, m, [0.96, 1, 0]);
    B.box(x, hip - 0.04, z - 0.09, wide, 0.55, 0.14, m, [0.86, 0.7, -0.15]);
  };
  const f = s.seats[0], rest = (x, z) => { B.box(x, hip + 0.5, z - 0.25, 0.25, 0.18, 0.1, "seat", [0.85, 0.8, -0.03]); };
  for (const x of [0.37, -0.37]) { seat(x * w / 0.8, f, 0.5, "seat"); rest(x * w / 0.8, f); }
  if (s.seats[1]) { seat(0, s.seats[1], w * 1.62, "seat"); for (const x of [0.42, 0, -0.42]) rest(x, s.seats[1]); }
  const zd = f + 0.78, yd = belt(zd) - 0.01;
  B.box(0, yd - 0.24, (zd + H.zf - 0.1) / 2, w * 1.9, 0.24, H.zf - 0.1 - zd, "dash", [0.94, 0.86, 0.03]);
  B.box(-0.37 * w / 0.8, yd - 0.02, zd + 0.1, 0.34, 0.07, 0.16, "dash", [0.8, 0.6, 0]);
  B.box(0, hip - 0.2, f + 0.2, 0.2, 0.24, 0.9, "dash", [0.8, 1, 0]);
  // The wheel: a ring tilted toward the driver.
  const c = [-0.37 * w / 0.8, yd - 0.02, zd - 0.13], r = 0.185, ring = (a, R) => [c[0] + R * Math.cos(a), c[1] + R * Math.sin(a) * 0.9, c[2] + R * Math.sin(a) * 0.42];
  for (let i = 0; i < 14; i++) { const a = i / 14 * 2 * Math.PI, b = (i + 1) / 14 * 2 * Math.PI; B.quad(ring(a, r), ring(b, r), ring(b, r - 0.03), ring(a, r - 0.03), "dash", [0, 0.4, -1]); }
  B.quad(ring(Math.PI, r), ring(0, r), [c[0] + 0.07, c[1] - 0.06, c[2] - 0.02], [c[0] - 0.07, c[1] - 0.06, c[2] - 0.02], "dash", [0, 0.4, -1]);
}

// A light truck's box body, its frame, and what hangs under it.
function truckBox(s, B, lod) {
  const z1 = 3.62, y0 = 0.86, y1 = 3.04, w = s.W, e = 0.05;
  B.box(0, y0, z1 / 2, w, y1 - y0, z1, "box");
  if (lod === 2) return;
  for (const x of [1, -1]) {
    for (const z of [e / 2, z1 - e / 2]) B.box(x * (w / 2 - e / 2 + 0.006), y0 - 0.004, z, e, y1 - y0 + 0.008, e + 0.01, "frame");
    for (const y of [y0 - 0.01, y1 - e + 0.012]) B.box(x * (w / 2 - e / 2 + 0.006), y, z1 / 2, e, e, z1, "frame");
    B.box(x * 0.42, 0.62, 2.2, 0.09, 0.2, 4.2, "gap");
    B.box(x * (w / 2 - 0.2), 0.42, 0.4, 0.3, 0.42, 0.02, "gap");                                          // mudflaps
    B.box(x * 0.72, 0.68, 0.02, 0.32, 0.12, 0.04, "tailBowl");
    const f = (x0, x1, m) => B.quad([x * x0, 0.7, -0.004], [x * x1, 0.7, -0.004], [x * x1, 0.78, -0.004], [x * x0, 0.78, -0.004], m, [0, 0, -1]);
    f(0.78, 0.87, "tail"); f(0.69, 0.77, "brake"); f(0.62, 0.68, "turn"); f(0.565, 0.61, "reverse");
    if (!lod) B.box(x * (w / 2 - 0.03), 0.5, 2.35, 0.03, 0.12, 1.1, "frame");                           // side rails
  }
  for (const y of [y0 - 0.01, y1 - e + 0.012]) B.box(0, y, e / 2 - 0.004, w, e, e, "frame");
  B.box(0, 0.62, 0.03, w * 0.94, 0.06, 0.08, "frame");
  const g = (y, h, m) => B.quad([-w / 2 + 0.07, y, -0.004], [w / 2 - 0.07, y, -0.004], [w / 2 - 0.07, y + h, -0.004], [-w / 2 + 0.07, y + h, -0.004], m, [0, 0, -1]);
  for (let y = y0 + 0.3; y < y1 - 0.15; y += 0.3) g(y, 0.012, "frame");                                 // the roller door's slats
  B.box(0, y0 + 0.08, -0.006, 0.3, 0.05, 0.03, "metal");
}

// Words in lit dots, five by seven, `u` metres apart, centred: the bus's destination (a plain word, no route).
const FONT = { C: "01110100011000010000100001000101110", I: "01110001000010000100001000010001110", T: "11111001000010000100001000010000100", Y: "10001100010101000100001000010000100" };
function letters(word, u, y, dot) {
  const wide = (word.length * 6 - 1) * u;
  [...word].forEach((ch, n) => [...FONT[ch]].forEach((b, k) => { if (b === "1") { const x = -wide / 2 + (n * 6 + k % 5) * u, r = 6 - Math.floor(k / 5); dot(x, x + u * 0.8, y + r * u * 1.2, y + r * u * 1.2 + u * 0.95); } }));
}
function busParts(s, B, G, lod, wall) {
  const L = s.L, hw = s.W / 2, x = hw + 0.004, face = (x0, x1, y0, y1, z, d, m) => B.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], m, [0, 0, d]);
  // The destination sign over the windscreen; the rear's engine door.
  const zs = wall({ k: "F", f: 0 }, 0.9)[2] + 0.012;
  face(-0.86, 0.86, 2.62, 2.88, zs, 1, "black"); letters("CITY", 0.022, 2.66, (a, b, c, d) => face(a, b, c, d, zs + 0.004, 1, "sign"));
  face(-0.8, 0.8, 0.56 + 0.16, 1.5, -0.004, -1, "trim");
  for (let y = 0.8; y < 1.45; y += 0.11) face(-0.7, 0.7, y, y + 0.05, -0.007, -1, "gap");
  face(-0.75, 0.75, 1.75, 2.55, -0.004, -1, "glass"); face(-0.2, 0.2, 2.72, 2.77, -0.006, -1, "brake");
  // Doors on the kerb side: glass leaves in a dark frame.
  for (const [a, b] of [[L - 1.66, L - 0.5], [L - 6.6, L - 5.3]]) {
    const q = (z0, z1, y0, y1, o, m) => B.quad([x + o, y0, z0], [x + o, y1, z0], [x + o, y1, z1], [x + o, y0, z1], m, [1, 0, 0]);
    q(a, b, 0.4, 2.62, 0.002, "black"); const m = (a + b) / 2; q(a + 0.05, m - 0.025, 0.5, 2.5, 0.006, "glass"); q(m + 0.025, b - 0.05, 0.5, 2.5, 0.006, "glass");
  }
  B.box(0, s.H - 0.04, L / 2 - 1.2, 1.7, 0.26, 3.0, "box", [0.9, 0.94, 0]);
  B.box(0, s.H - 0.04, 2.0, 1.6, 0.2, 1.6, "box", [0.9, 0.9, 0]);
  if (lod) return;
  // Inside: rows of seats, yellow poles, the driver's bay.
  B.quad([-hw + 0.1, s.floor, 0.4], [hw - 0.1, s.floor, 0.4], [hw - 0.1, s.floor, L - 0.4], [-hw + 0.1, s.floor, L - 0.4], "busFloor", [0, 1, 0]);
  B.quad([-hw + 0.12, 2.68, 0.4], [hw - 0.12, 2.68, 0.4], [hw - 0.12, 2.68, L - 0.9], [-hw + 0.12, 2.68, L - 0.9], "busLight", [0, -1, 0]);
  B.quad([-hw + 0.1, s.floor, 0.3], [hw - 0.1, s.floor, 0.3], [hw - 0.1, 2.68, 0.3], [-hw + 0.1, 2.68, 0.3], "busLight", [0, 0, 1]);
  for (let z = 1.2; z < L - 2.6; z += 0.86) for (const side of [1, -1]) {
    if (side > 0 && z > L - 7 && z < L - 5) continue;
    B.box(side * 0.76, s.hip - 0.1, z + 0.2, 0.84, 0.1, 0.42, "busSeat"); B.box(side * 0.76, s.hip, z - 0.04, 0.84, 0.62, 0.08, "busSeat", [0.96, 0.7, -0.08]);
  }
  for (const [px, z] of [[0.3, 3], [-0.3, 4.7], [0.3, 6.4], [-0.3, 8.1], [0.4, 9.8]]) B.box(px, s.floor, z, 0.035, 2.3, 0.035, "pole");
  B.box(-0.6, s.floor, L - 1.7, 0.6, 1.05, 0.5, "busSeat", [0.9, 0.5, -0.1]); B.box(0, 0.8, L - 0.62, 2.1, 0.34, 0.5, "dash", [0.95, 0.7, 0.05]);
}

// Someone in the driving seat: head, shoulders, arms toward the wheel. Origin at the hip.
export function driverGeometry() {
  const B = new Skin();
  B.box(0, 0, -0.02, 0.36, 0.44, 0.2, "shirt", [1.12, 0.85, -0.07]);
  B.blob([0, 0.6, -0.06], [0.085, 0.12, 0.1], "skin", 9, 6); B.blob([0, 0.645, -0.085], [0.093, 0.095, 0.1], "hair", 9, 6);
  B.box(0, 0.44, -0.075, 0.1, 0.08, 0.1, "skin");
  for (const x of [1, -1]) { B.quad([x * 0.2, 0.4, 0], [x * 0.27, 0.36, 0], [x * 0.2, 0.26, 0.36], [x * 0.13, 0.28, 0.36], "shirt", [0, 1, 0]); B.blob([x * 0.16, 0.27, 0.39], [0.04, 0.04, 0.05], "skin", 6, 4); }
  return B.geometry();
}

// Wheels, lying across the car: 1 wide, 1 across, the outer face at +x (vehicles.js turns the right-hand ones round).
//   alloy  a rounded tyre, a rim with a lip, five paired spokes before a dark brake disc
//   steel  the same tyre on a pressed wheel with holes: vans, trucks and buses
//   plain  a dozen sides and a flat face: the middle distance and phones
export function wheelGeometry(style = "alloy") {
  const B = new Skin(), plain = style === "plain", n = plain ? 14 : 26, p = (a, x, r) => [x, r * Math.sin(a), r * Math.cos(a)];
  const prof = plain ? [[0.46, 0.335, "tyre"], [0.5, 0.42, "tyre"], [0.36, 0.5, "tyre"], [-0.36, 0.5, "tyre"], [-0.5, 0.4, "tyre"], [-0.5, 0.0, ""]]
    : [[0.44, 0.338, "tyre"], [0.5, 0.38, "tyre"], [0.5, 0.44, "tyre"], [0.42, 0.485, "tyre"], [0.26, 0.5, "tyre"], [-0.26, 0.5, "tyre"], [-0.42, 0.485, "tyre"], [-0.5, 0.42, "tyre"], [-0.44, 0.3, "gap"], [-0.44, 0, ""]];
  const spin = (list, out) => { for (let i = 0; i + 1 < list.length; i++) for (let k = 0; k < n; k++) { const a = k / n * 2 * Math.PI, b = (k + 1) / n * 2 * Math.PI, m = list[i][2]; const q = [p(a, list[i][0], list[i][1]), p(b, list[i][0], list[i][1]), p(b, list[i + 1][0], list[i + 1][1]), p(a, list[i + 1][0], list[i + 1][1])]; B.quad(...q, m, out(list[i], list[i + 1], (a + b) / 2)); } };
  const radial = (u, v, a) => { const nx = Math.abs(u[0] + v[0]) > 0.7 ? Math.sign(u[0] + v[0]) : 0; return [nx * 1.2, Math.sin(a), Math.cos(a)]; };
  spin(prof, radial);
  if (plain) {
    spin([[0.46, 0.335, "rimDark"], [0.4, 0.3, ""]], () => [1, 0, 0]);
    spin([[0.4, 0.3, "rimDark"], [0.4, 0, ""]], () => [1, 0, 0]);
    for (let k = 0; k < 5; k++) { const a = k / 5 * 2 * Math.PI, w = 0.2; B.quad(p(a - w, 0.43, 0.315), p(a + w, 0.43, 0.315), p(a + 0.9, 0.44, 0.07), p(a - 0.9, 0.44, 0.07), "rim", [1, 0, 0]); }
  } else {
    // The lip, the barrel going in, and what is seen behind the spokes.
    spin([[0.44, 0.338, "rim"], [0.47, 0.33, "rim"], [0.45, 0.312, "rim"], [0.1, 0.3, ""]], (u, v, a) => (u[0] > 0.44 && v[0] < 0.3 ? [0.2, -Math.sin(a), -Math.cos(a)] : [1, 0, 0]));
    spin([[0.12, 0.3, "gap"], [0.12, 0.235, "rimDark"], [0.14, 0.23, "frame"], [0.14, 0.09, "gap"], [0.14, 0, ""]], () => [1, 0, 0]);
    if (style === "alloy") for (let k = 0; k < 5; k++) for (const o of [-0.2, 0.2]) {
      const a = k / 5 * 2 * Math.PI, inA = a + o * 0.75, outA = a + o * 1.05, wi = 0.23, wo = 0.062;
      const f = [p(outA - wo, 0.4, 0.314), p(outA + wo, 0.4, 0.314), p(inA + wi, 0.43, 0.07), p(inA - wi, 0.43, 0.07)], d = f.map(v => [v[0] - 0.16, v[1], v[2]]);
      B.quad(...f, "rim", [1, 0, 0]);
      for (const [i, j] of [[1, 2], [3, 0]]) { const m = [0, 1, 2].map(t => (f[i][t] + f[j][t]) / 2 - (f[0][t] + f[1][t] + f[2][t] + f[3][t]) / 4); B.quad(f[i], f[j], d[j], d[i], "rim", m); }
    } else {
      spin([[0.38, 0.312, "rim"], [0.28, 0.24, "rim"], [0.34, 0.15, "rim"], [0.42, 0.12, "rim"], [0.43, 0, ""]], () => [1, 0, 0]);
      for (let k = 0; k < 10; k++) { const a = k / 10 * 2 * Math.PI, w = 0.1; B.quad(p(a - w, 0.312, 0.265), p(a + w, 0.312, 0.265), p(a + w * 1.15, 0.302, 0.215), p(a - w * 1.15, 0.302, 0.215), "gap", [1, 0, 0]); }
    }
    spin([[0.445, 0.075, "rim"], [0.46, 0.05, "rimDark"], [0.46, 0, ""]], () => [1, 0, 0]);
  }
  return B.geometry();
}
