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
  seal: [0x0a0b0c, 0.78, 0, 0, 1, 0],          // rubber round the glass, wipers: takes no shine
  grille: [0x0e0f10, 0.45, 0, 0, 1, 0],
  metal: [0xa4a8ac, 0.25, 0.85, 0, 1, 0],
  tray: [0x15171a, 0.8, 0, 0, 1, 0],
  box: [0xe4e4df, 0.42, 0, 0, 1, 0],
  frame: [0x8f9496, 0.4, 0.5, 0, 1, 0],
  plate: [0xe9e8e0, 0.45, 0, 0, 1, 0],
  mark: [0x4a2028, 0.6, 0, 0, 1, 0],           // a plate's row of marks: blocks, not letters
  reflector: [0x8c100c, 0.18, 0, 0, 1, 0],
  glass: [0x202a30, 0.05, 0.55, 0, 1, CODE.glass],     // opaque glass, where nothing is drawn behind it
  bowl: [0x3a3d40, 0.3, 0.6, 0, 1, 0],         // a headlamp's housing
  beam: [0x9aa0a3, 0.25, 0.3, 0, 1, CODE.head],
  ball: [0x2b3135, 0.07, 0.2, 0, 1, CODE.head],      // a projector's lens: dark until it is lit
  headFlat: [0x8d9498, 0.12, 0.35, 0, 1, CODE.head],
  tailBowl: [0x3a0706, 0.4, 0, 0, 1, 0],
  tail: [0x8c1410, 0.3, 0, 0, 1, CODE.tail],
  tailBar: [0x9c150e, 0.3, 0, 0, 1, CODE.tail],      // behind the lens
  brake: [0x7c0e0a, 0.3, 0, 0, 1, CODE.brake],
  turn: [0x8a4a12, 0.3, 0, 0, 1, CODE.turn],
  reverse: [0xa4a8a8, 0.3, 0, 0, 1, CODE.reverse],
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
  smoke: [0x181a1c, 0.05, 0, 0, 0.36, CODE.lens],     // the reversing light's
  redLens: [0x860a06, 0.07, 0, 0, 0.6, CODE.redLens],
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
//   Rows run 0 (the sill) to 7 (the shoulder). Beside the viewer there are rows between them too (LOD's `cars`), named by where they
//   fall: 2.5 the crease low on the doors, 3.3 to 3.55 the step where the tail's panel is set in over the bumper (`Rx`, and `Fx` at the nose:
//   their heights and setbacks), 4.8 and 5 either side of the shoulder's crease, 6.5 the turn on to the ledge. A row with no figures of
//   its own is on the straight line between its neighbours.
//   pocket  the tail rows the plate is set in between; bar: the strip over it, [material, half width, heights]; lid: where the lid's edge runs (°)
//   spoiler (m past the roof's edge), wiper (a rear one), bright (a chrome line under the side windows), darkEnd (black last pillars)
const SILL = [0.21, 0.28, 0.37, 0.53];
// How far each row of the side stands in from the widest: tucked under at the sill, out at the low crease, hollow over it (it catches the sky),
// out again to the shoulder's crease, then leaning in to the glass.
const SIDE_IN = { 0: 0.105, 1: 0.045, 2: 0.02, 2.5: 0.004, 3: 0.027, 3.3: 0.031, 3.45: 0.031, 3.55: 0.03, 4: 0.018, 4.8: 0.001, 5: 0.002, 6: 0.026, 6.5: 0.047, 7: 0.08 };
const T = {
  hatch: { kind: 0, L: 4.1, W: 1.76, r: 0.31, axles: [0.74, 3.3], floor: 0.3, hip: 0.5, seats: [2.0, 1.12], seams: [2.92, 1.86, 1.06], handles: [2.02, 1.24],
    belt: [[0, 0.97], [0.34, 0.975], [1.2, 0.945], [2.7, 0.9], [3.1, 0.885], [3.68, 0.81], [4.1, 0.755]], jr: 0.36, jf: 3.68, n: [2.8, 2.6],
    F: [[0.22, 0.26, 0.38, 0.5, 0.605, 0.71, 0.742, 0.765], [0.14, 0.05, 0.01, 0, 0.03, 0.07, 0.11, 0.19]], lampF: [4, 5, 30, 80], grille: [4, 5, 28],
    R: [[0.28, 0.33, 0.45, 0.6, 0.74, 0.88, 0.945, 0.975], [0.16, 0.07, 0.02, 0.002, 0.064, 0.05, 0.078, 0.125]], lampR: [3.55, 5, 56, 90], wrap: 0.13, plate: 0.62,
    Fx: { 2.5: [0.45, 0], 3.3: [0.542, 0.003], 3.45: [0.552, 0.022], 3.55: [0.561, 0.028], 4.8: [0.692, 0.052], 5: [0.71, 0.062], 6.5: [0.756, 0.145] },
    Rx: { 2.5: [0.53, 0], 3.3: [0.626, 0.012], 3.45: [0.637, 0.052], 3.55: [0.646, 0.064], 4.8: [0.866, 0.049], 6.5: [0.966, 0.096] }, pocket: [3.55, 4.8], bar: ["paint", 0.3, 0.818, 0.862], spoiler: 0.1, wiper: true,
    house: { base: { w: 0.8, zr: 0.17, jr: 0.5, jf: 2.62, zf: 3.14 }, top: { w: 0.6, zr: 0.36, jr: 0.62, jf: 1.98, zf: 2.32 }, rail: [[0.3, 1.39], [1.5, 1.44], [2.35, 1.4]], crown: 0.055 },
    side: [[0, "c"], [0.15, "d"], [0.5, "p"], [0.545, "s"]], screen: 78, back: 60, fin: true },
  sedan: { kind: 0, L: 4.7, W: 1.82, r: 0.325, axles: [0.98, 3.78], floor: 0.3, hip: 0.49, seats: [2.5, 1.62], seams: [3.38, 2.36, 1.52], handles: [2.52, 1.7],
    belt: [[0, 0.985], [0.6, 0.985], [1.6, 0.95], [3.2, 0.9], [3.6, 0.885], [4.25, 0.82], [4.7, 0.76]], jr: 0.42, jf: 4.24, n: [2.8, 2.6],
    F: [[0.21, 0.25, 0.38, 0.5, 0.605, 0.705, 0.74, 0.765], [0.15, 0.05, 0.01, 0, 0.03, 0.08, 0.12, 0.2]], lampF: [4, 5, 32, 82], grille: [4, 5, 30],
    R: [[0.27, 0.32, 0.45, 0.6, 0.755, 0.885, 0.955, 0.988], [0.17, 0.07, 0.02, 0.002, 0.058, 0.036, 0.042, 0.085]], lampR: [4, 5, 36, 90], wrap: 0.2, plate: 0.62, lid: 46,
    Fx: { 2.5: [0.45, 0], 3.3: [0.54, 0.003], 3.45: [0.55, 0.022], 3.55: [0.559, 0.028], 4.8: [0.688, 0.058], 5: [0.705, 0.068], 6.5: [0.754, 0.155] },
    Rx: { 2.5: [0.53, 0], 3.3: [0.63, 0.012], 3.45: [0.641, 0.048], 3.55: [0.65, 0.058], 4.8: [0.872, 0.036], 6.5: [0.978, 0.055] }, pocket: [3.55, 4.8], bar: ["metal", 0.4, 0.838, 0.866], bright: true,
    house: { base: { w: 0.83, zr: 0.92, jr: 1.42, jf: 3.14, zf: 3.68 }, top: { w: 0.6, zr: 1.56, jr: 1.84, jf: 2.48, zf: 2.84 }, rail: [[1.5, 1.36], [2.2, 1.4], [2.9, 1.365]], crown: 0.05 },
    side: [[0, "c"], [0.05, "s"], [0.49, "p"], [0.535, "s"]], screen: 78, back: 64 },
  suv: { kind: 0, L: 4.6, W: 1.86, r: 0.36, axles: [0.86, 3.6], floor: 0.42, hip: 0.68, seats: [2.25, 1.32], seams: [3.14, 2.12, 1.24], handles: [2.28, 1.4], clad: true, rails: true,
    belt: [[0, 1.09], [0.4, 1.1], [1.4, 1.075], [3, 1.035], [3.5, 1.02], [4.06, 0.965], [4.6, 0.9]], jr: 0.42, jf: 4.06, n: [3, 2.8],
    sill: [0.3, 0.37, 0.47, 0.64],
    F: [[0.31, 0.36, 0.5, 0.63, 0.75, 0.86, 0.895, 0.925], [0.12, 0.04, 0.01, 0, 0.02, 0.05, 0.08, 0.15]], lampF: [4, 5, 36, 82], grille: [3, 5, 32],
    R: [[0.36, 0.41, 0.54, 0.68, 0.895, 1.0, 1.062, 1.095], [0.14, 0.05, 0.012, 0.002, 0.066, 0.046, 0.076, 0.12]], lampR: [4, 5, 26, 90], wrap: 0.2, plate: 0.72, lid: 54,
    Fx: { 2.5: [0.57, 0], 4.8: [0.843, 0.04], 6.5: [0.914, 0.112] },
    Rx: { 2.5: [0.6, -0.004], 3.3: [0.706, 0.012], 3.45: [0.717, 0.052], 3.55: [0.727, 0.064], 4.8: [0.986, 0.045], 6.5: [1.084, 0.092] }, pocket: [3.55, 4], bar: ["black", 0.47, 0.902, 0.994], spoiler: 0.13, wiper: true, bright: true,
    house: { base: { w: 0.85, zr: 0.17, jr: 0.5, jf: 2.96, zf: 3.5 }, top: { w: 0.665, zr: 0.34, jr: 0.66, jf: 2.32, zf: 2.7 }, rail: [[0.3, 1.575], [1.6, 1.62], [2.7, 1.58]], crown: 0.055 },
    side: [[0, "p"], [0.05, "d"], [0.5, "p"], [0.545, "s"]], screen: 78, back: 60, darkEnd: true, fin: true },
  // An estate: the roof runs on to the tailgate, three side windows.
  wagon: { kind: 0, L: 4.75, W: 1.82, r: 0.325, axles: [0.95, 3.75], floor: 0.3, hip: 0.5, seats: [2.48, 1.6], seams: [3.36, 2.32, 1.46], handles: [2.48, 1.64], rails: true,
    belt: [[0, 0.99], [0.5, 0.99], [1.6, 0.955], [3.2, 0.905], [3.6, 0.89], [4.22, 0.82], [4.75, 0.76]], jr: 0.4, jf: 4.22, n: [2.9, 2.6],
    F: [[0.21, 0.25, 0.38, 0.5, 0.605, 0.705, 0.74, 0.765], [0.15, 0.05, 0.01, 0, 0.03, 0.08, 0.12, 0.2]], lampF: [4, 5, 32, 82], grille: [4, 5, 30],
    R: [[0.27, 0.32, 0.45, 0.58, 0.74, 0.895, 0.957, 0.99], [0.16, 0.07, 0.02, 0.002, 0.06, 0.044, 0.074, 0.12]], lampR: [4, 6, 48, 90], wrap: 0.16, plate: 0.62,
    Fx: { 2.5: [0.45, 0], 3.3: [0.54, 0.003], 3.45: [0.55, 0.022], 3.55: [0.559, 0.028], 4.8: [0.688, 0.058], 5: [0.705, 0.068], 6.5: [0.754, 0.155] },
    Rx: { 2.5: [0.51, 0], 3.3: [0.606, 0.012], 3.45: [0.617, 0.05], 3.55: [0.626, 0.06], 4.8: [0.882, 0.043], 6.5: [0.98, 0.092] }, pocket: [3.55, 4.8], bar: ["metal", 0.36, 0.846, 0.872], spoiler: 0.07, wiper: true, bright: true,
    house: { base: { w: 0.83, zr: 0.17, jr: 0.48, jf: 3.12, zf: 3.66 }, top: { w: 0.62, zr: 0.46, jr: 0.74, jf: 2.46, zf: 2.82 }, rail: [[0.4, 1.4], [1.9, 1.44], [2.85, 1.405]], crown: 0.05 },
    side: [[0, "c"], [0.06, "d"], [0.33, "p"], [0.355, "d"], [0.655, "p"], [0.685, "s"]], screen: 78, back: 60 },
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
  { rows: [0, 1, 2, 3, 4, 5, 6, 7], cars: [0, 1, 2, 2.5, 3, 3.3, 3.45, 3.55, 4, 4.8, 5, 6, 6.5, 7], vans: [0, 1, 2, 2.5, 3, 4, 4.8, 5, 6, 6.5, 7], R: [0, 18, 34, 47, 56, 63, 69, 75, 82, 90], H: [0, 16, 31, 46, 72, 81, 90], F: [0, 9, 18, 28, 38, 48, 57, 66, 74, 82, 90], step: 0.32, arch: 14, v: [0, 0.075, 0.28, 0.5, 0.72, 0.9], deck: [0, 0.35, 0.62, 0.69, 0.9, 0.912, 0.96, 1], roof: [0, 0.35, 0.65, 0.88, 1], round: true },
  { rows: [0, 1, 3, 4, 5, 7], cars: [0, 1, 2.5, 4, 5, 7], vans: [0, 1, 2.5, 4, 5, 7], R: [0, 26, 50, 70, 90], F: [0, 26, 50, 72, 90], step: 0.8, arch: 7, v: [0, 0.075, 0.5, 0.9], deck: [0, 0.6, 0.92, 1], roof: [0, 0.6, 1], round: true },
  { rows: [1, 4, 7], cars: [1, 4, 7], vans: [1, 4, 7], R: [0, 55, 90], F: [0, 55, 90], step: 9, arch: 0, v: [0, 1], deck: [0, 1], roof: [0, 1], round: false },
];

const lerp = (a, b, t) => a + (b - a) * t, clamp = (x, a, b) => Math.max(a, Math.min(b, x)), smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const along = (list, z) => { if (z <= list[0][0]) return list[0][1]; for (let i = 1; i < list.length; i++) if (z <= list[i][0]) { const [a, y] = list[i - 1], [b, w] = list[i], t = (z - a) / (b - a); return lerp(y, w, t * t * (3 - 2 * t) * 0.6 + t * 0.4); } return list[list.length - 1][1]; };
// Row k's figure in a table by row, or what falls on the straight line between its neighbours'.
const rowOf = (t, k) => { if (t[k] !== undefined) return t[k]; let a = 0, b = 7; for (const j in t) { const n = +j; if (n < k && n > a) a = n; if (n > k && n < b) b = n; } return lerp(t[a], t[b], (k - a) / (b - a)); };
const uniq = (a, eps = 0.004) => a.sort((x, y) => x - y).filter((x, i, l) => !i || x - l[i - 1] > eps);

// ---- triangles with their materials ----
class Skin {
  constructor() { this.pos = []; this.mat = []; this.up = null; }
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
  blob(c, s, m, nu = 8, nv = 5, cut = Infinity) {      // (cut: flat behind that far back)
    const at = (i, j) => { const a = i / nu * 2 * Math.PI, b = j / nv * Math.PI; return [c[0] + s[0] * Math.sin(b) * Math.cos(a), c[1] - s[1] * Math.cos(b), c[2] + Math.max(-cut, s[2] * Math.sin(b) * Math.sin(a))]; };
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
    for (let i = 0; i < n; i++) { const p = pack[this.mat[(i / 3) | 0]]; for (let k = 0; k < 4; k++) { tint[i * 4 + k] = p[k]; props[i * 4 + k] = p[k + 4]; } if (this.up?.[i]) props[i * 4 + 1] = Math.round(this.up[i] * 255); }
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
  const belt = z => along(s.belt, z), rows = D[s.truck || s.kind === 2 ? "rows" : s.kind === 1 ? "vans" : "cars"].map(k => (lod === 1 && k === 4 && s.lampR?.[0] === 3.55 ? 3.55 : k));

  const N2 = s.n2 || [2.6, 2.4];
  const houseCols = [];
  for (const f of uniq([...(D.H || D.R), ...(s.back ? [s.back, s.back + 4] : [])], 3)) houseCols.push({ k: "R", f });
  const tags = s.side, us = lod < 2 ? uniq([...tags.map(t => t[0]), 1, ...(lod ? [] : [0.25, 0.75, 0.9])], 0.004) : [0, 1];
  for (const u of us) if (u > 0 && u < 1) houseCols.push({ k: "S", u });
  for (const f of uniq([...D.F, s.screen, Math.min(88, s.screen + 4)], 3).reverse()) houseCols.push({ k: "F", f });

  // ---- the ring ----
  const DROP = { 4: 0.235, 4.8: 0.138, 5: 0.125, 6: 0.045, 6.5: 0.012, 7: 0 };
  const sideY = (k, z) => { if (k <= 3) return k === 2.5 ? sillY[2] + 0.045 : sillY[k]; if (k > 3.4 && k < 3.6) return lerp(sideY(3, z), sideY(4, z), 0.5) + (k - 3.5) * 0.08; const b = belt(z), y4 = Math.max(sillY[3] + 0.03, b - DROP[4]); return k < 4 ? lerp(sillY[3], y4, k - 3) : k === 4 ? y4 : b - DROP[k]; };
  const taper = z => 1 - 0.035 * smooth((z - L * 0.72) / (L * 0.28)) - 0.025 * smooth((L * 0.2 - z) / (L * 0.2));
  const table = (T, X) => { const y = { ...T[0] }, d = { ...T[1] }; for (const k in X || {}) [y[k], d[k]] = X[k]; return { y, d }; }, tail = table(s.R, s.Rx), nose = table(s.F, s.Fx);
  // How far in the side stands at height y; and how far the wings swell out round the wheels.
  const profile = lod < 2 ? rows : D.rows, inAt = (y, z) => { let k0 = profile[0]; for (const k of profile) { if (sideY(k, z) >= y) return lerp(rowOf(sideIn, k0), rowOf(sideIn, k), clamp((y - sideY(k0, z)) / (sideY(k, z) - sideY(k0, z) || 1), 0, 1)); k0 = k; } return rowOf(sideIn, 7); };
  const swells = lod < 2 && s.kind !== 2 ? s.axles.filter(a => a > z0) : [], wing = (y, z) => { let w = 0; for (const a of swells) w = Math.max(w, 0.013 * (1 - smooth((Math.hypot(z - a, Math.max(0, y - s.r)) - R) / 0.2))); return w; };
  // Point of the ring at row k, column c.
  const at = (k, c) => {
    const o = { w: hw - rowOf(sideIn, k), zr: z0 + rowOf(tail.d, k), jr: s.jr, jf: s.jf, zf: L - rowOf(nose.d, k) }, [x0, z] = outline(o, c, s.n);
    let x = x0, y = sideY(k, z);
    if (c.k !== "S") { const b = smooth((90 - c.f) / 42); y = lerp(y, rowOf((c.k === "R" ? tail : nose).y, k), b); }
    if (c.arch != null) { const d = z - c.arch, edge = s.r + Math.sqrt(Math.max(0, R * R - d * d)); if (y < edge) { y = edge; x = hw - inAt(y, z); } }
    // (the end of a lamp that runs on along the side leans back)
    const lean = c.tip ? 0.05 * clamp(k - 4.5, -0.5, 0.5) * (k > 3 && k < 6.5 ? 1 : 0) : 0;
    return [x * (s.kind === 2 ? 1 : taper(z)) + wing(y, z) * (x / hw) ** 4, y, z + lean];
  };
  const cols = [];
  const lampAngles = (l, from) => (l && lod < 2 ? [l[2], l[3]].filter(f => f < 90) : []).concat(from);
  // Where the house's base comes over a corner of the plan: the ring's column at the same z, so the two share their points.
  const cornerAt = z => { const back = z < s.jr, e = 2 / s.n[back ? 0 : 1], end = back ? z0 + s.R[1][7] : L - s.F[1][7], t = back ? (s.jr - z) / (s.jr - end) : (z - s.jf) / (end - s.jf); return { k: back ? "R" : "F", f: Math.acos(clamp(t, 0, 1) ** (1 / e)) * 180 / Math.PI }; };
  const over = lod < 2 ? houseCols.map(c => outline(H0, c, N2)[1]) : [], corner = (list, k) => { const own = uniq(list, 3); for (const z of over) if (k === "R" ? z < s.jr : z > s.jf) { const { f } = cornerAt(z); if (own.every(g => Math.abs(g - f) > 0.05)) own.push(f); } return own.sort((a, b) => a - b); };
  const pocketF = s.pocket && lod === 0 ? Math.asin(clamp(0.262 / hw, 0, 1) ** (s.n[0] / 2)) * 180 / Math.PI : 0;      // the plate's pocket: 52 cm wide
  for (const f of corner(lampAngles(s.lampR, pocketF ? [pocketF, ...D.R.filter(f => !f || Math.abs(f - pocketF) > 4)] : D.R), "R")) cols.push({ k: "R", f });
  const sideZ = []; for (let z = s.jr + D.step; z < s.jf - D.step * 0.4; z += D.step) sideZ.push(z);
  const tipZ = s.wrap && lod < 2 ? s.jr + s.wrap : 0; if (tipZ) sideZ.push(tipZ);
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
  if (tipZ && s.kind === 0) { const c = side.reduce((a, b) => (Math.abs(b.z - tipZ) < Math.abs(a.z - tipZ) ? b : a)); if (Math.abs(c.z - tipZ) < 0.02) c.tip = true; }
  for (const f of corner(lampAngles(s.lampF, [...D.F, ...(s.grille && lod < 2 && s.grille[2] ? [s.grille[2]] : [])]), "F").reverse()) cols.push({ k: "F", f });
  const midF = (a, b) => (a.f + b.f) / 2;
  const cellMat = (k0, k1, a, b) => {
    const k = k1 - k0 > 1 && lod ? k1 - 1 : k0, c = a.k === "S" ? b : a, end = a.k === b.k && a.k !== "S" ? a.k : a.k === "S" && b.k === "S" ? "S" : c.k;
    if (end === "S" || a.k !== b.k) {
      if (s.wrap && s.lampR && lod < 2 && k >= s.lampR[0] && k < s.lampR[1] && (a.k === "R" || a.z < s.jr + s.wrap - 0.01)) return "lampR";
      if (k === 3.45 && Math.max(a.z ?? 0, b.z ?? 0) <= axles[0] - R + 0.01 || k === 3.45 && Math.min(a.z ?? L, b.z ?? L) >= axles[1] + R - 0.01) return "gap";
      return k === 0 ? "trim" : s.clad && k <= (s.kind === 2 ? 0 : 1) ? "trim" : "paint";
    }
    const f = midF(a, b);
    if (end === "R") {
      if (s.lampR && lod < 2 && k >= s.lampR[0] && k < s.lampR[1] && f > s.lampR[2]) return "lampR";
      if (s.truck) return "paint";
      return k <= 1 ? (k === 0 || f < 62 || s.clad ? "trim" : "paint") : k === 3.45 && s.Rx ? "gap" : s.clad && (k === 2 || k === 1.5) && s.kind === 1 ? "trim" : "paint";
    }
    if (s.lampF && lod < 2 && k >= s.lampF[0] && k < s.lampF[1] && f > s.lampF[2] && f < s.lampF[3]) return "lampF";
    if (s.grille && lod < 2 && k >= s.grille[0] && k < s.grille[1] && f < s.grille[2]) return "grille";
    return k === 0 ? "trim" : k === 1 ? (f < 52 && s.kind !== 2 ? "grille" : s.clad ? "trim" : "paint") : k === 2 && f < 41 && s.Fx && !s.clad && lod === 0 ? "grille" : "paint";
  };
  const outOf = p => [p[0], 0, p[2] - clamp(p[2], z0 + (L - z0) * 0.3, z0 + (L - z0) * 0.7)];
  const lampCells = { lampF: [], lampR: [] }, pocketCells = [];
  for (let i = 0; i + 1 < cols.length; i++) { const col = { lampF: [], lampR: [] }; for (let r = 0; r + 1 < rows.length; r++) {
    const k0 = rows[r], k1 = rows[r + 1], q = [at(k0, cols[i]), at(k0, cols[i + 1]), at(k1, cols[i + 1]), at(k1, cols[i])];
    const m = cellMat(k0, k1, cols[i], cols[i + 1]), out = outOf(q[0].map((v, j) => (v + q[2][j]) / 2));
    if (pocketF && cols[i + 1].k === "R" && cols[i + 1].f <= pocketF + 0.01 && k0 >= s.pocket[0] && k1 <= s.pocket[1]) pocketCells.push(q);
    else if (m === "lampF" || m === "lampR") { if (lod === 1) B.pair(...q, m === "lampF" ? "headFlat" : "tail", out); else col[m].push(Object.assign(q, { out })); }
    else if (lod === 0 && (k0 === 1 || k0 === 2) && (m === "trim" || m === "grille") && s.kind === 0 && cols[i].k === cols[i + 1].k && cols[i].k !== "S") {
      const R1 = cols[i].k === "R", n = cols[i + (R1 ? 2 : -1)], next = n && cellMat(k0, k1, R1 ? cols[i + 1] : n, R1 ? n : cols[i]);
      if (next === "paint") for (const [t, tm] of R1 ? [[[0, 1, 3], m], [[1, 2, 3], next]] : [[[0, 1, 2], m], [[0, 2, 3], next]]) B.pair(q[t[0]], q[t[1]], q[t[2]], q[t[2]], tm, out); else B.pair(...q, m, out);
    }
    else B.pair(...q, m, out);
  } for (const m of ["lampF", "lampR"]) if (col[m].length) lampCells[m].push(col[m]); }
  // The underside, from sill to sill.
  for (let i = 0; i + 1 < cols.length; i++) { const a = at(rows[0], cols[i]), b = at(rows[0], cols[i + 1]); B.quad(a, b, [-b[0], b[1], b[2]], [-a[0], a[1], a[2]], "gap", [0, -1, 0]); }
  // x of the side at a place on it, for what is put on the doors.
  const sideX = (z, y) => { const c = { k: "S", z }; let a = at(profile[0], c); for (const k of profile.slice(1)) { const b = at(k, c); if (b[1] >= y) return lerp(a[0], b[0], clamp((y - a[1]) / (b[1] - a[1] || 1), 0, 1)); a = b; } return a[0]; };

  // ---- wheel arches: a dark return into the well, and a lip ----
  for (const a of axles) {
    const edge = [[a - R, sideY(0, a - R)]];
    for (let i = 0; i <= D.arch; i++) { const t = i / D.arch * Math.PI; edge.push([a - R * Math.cos(t), s.r + R * Math.sin(t)]); }
    edge.push([a + R, sideY(0, a + R)]);
    const lip = s.clad ? 0.05 : 0.014, proud = s.clad ? 0.016 : 0.011, fall = lip + (s.clad ? 0.012 : 0.036), lipM = s.clad ? "trim" : "paint";
    for (let i = 0; i + 1 < edge.length; i++) {
      const [p, q] = [edge[i], edge[i + 1]].map(([z, y]) => [sideX(z, y), y, z]), inn = v => [v[0] - 0.3, v[1], v[2]];
      B.pair(p, q, inn(q), inn(p), "gap", [0, s.r - (p[1] + q[1]) / 2, a - (p[2] + q[2]) / 2]);
      if (lod || s.kind === 2) continue;
      const grow = (v, by, up) => { const dz = v[2] - a, dy = Math.max(0, v[1] - s.r), l = Math.hypot(dz, dy) || 1, z = v[2] + dz / l * by, y = v[1] + dy / l * by; return [sideX(z, y) + up, y, z]; };
      const low = v => clamp((v[1] - sideY(0, v[2])) / 0.12, s.clad ? 0.5 : 0.12, 1), hp = proud * low(p), hq = proud * low(q);
      const P = [p[0] + hp, p[1], p[2]], Q = [q[0] + hq, q[1], q[2]], P1 = grow(p, lip * low(p), hp), Q1 = grow(q, lip * low(q), hq);
      B.pair(P, Q, Q1, P1, lipM, [1, 0, 0]);
      B.pair(P1, Q1, grow(q, fall * low(q), 0.0005), grow(p, fall * low(p), 0.0005), lipM, [1, 0, 0]);
      B.pair(p, q, Q, P, lipM, [0, s.r - (p[1] + q[1]) / 2, a - (p[2] + q[2]) / 2]);
    }
  }

  // ---- the deck: bonnet, boot or tray, and the ledges beside the glass ----
  const shoulder = z => at(7, { k: "S", z });
  const inner = z => { if (z <= H0.zr || z >= H0.zf) return 0; if (z >= H0.jr && z <= H0.jf) return H0.w; const f = z < H0.jr, n = s.n2 || [2.6, 2.4], N = n[f ? 0 : 1], t = f ? (H0.jr - z) / (H0.jr - H0.zr) : (z - H0.jf) / (H0.zf - H0.jf); return H0.w * (1 - Math.min(1, t) ** N) ** (1 / N); };
  const zF = at(7, { k: "F", f: 0 })[2], zR = at(7, { k: "R", f: 0 })[2];
  const swell = z => (z > H0.jf ? 0.075 : z < H0.jr ? (s.tray ? 0.0 : 0.045) : 0.05) * smooth(Math.min(zF - z, z - zR) / 0.5);
  const ridge = z => (s.kind === 0 && lod === 0 && z > H0.jf ? 0.013 * smooth((z - H0.jf) / 0.3) * smooth((zF - 0.05 - z) / 0.5) : 0);
  const deckY = (x, z, xb, yb) => { const f = Math.min(1, x / (xb || 1)); return yb + swell(z) * (1 - f ** 2.4) + ridge(z) * (1 - smooth((f - 0.62) / 0.07)); };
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
  const wall = (c, v, o = 0) => { const a = baseAt(c), b = topAt(c), low = b[1] - 0.05, t = v; const out = bulge * Math.sin(Math.PI * t) + o; const dx = c.k === "S" ? 1 : Math.sin(c.f * Math.PI / 180), dz = c.k === "S" ? 0 : (c.k === "F" ? 1 : -1) * Math.cos(c.f * Math.PI / 180); return [lerp(a[0], b[0], t) + out * dx, lerp(a[1], low, t) - (v || lod === 2 ? 0 : 0.012), lerp(a[2], b[2], t) + out * dz]; };
  // The roof's edge, rounded over: from the wall's top to a little in from the edge.
  const edgeRows = D.round ? [[0.018, 0.016], [0.06, 0.0]] : [];
  const edgePt = (c, [inset, drop]) => { const [x, z] = outline(H1, c, N2), b = topAt(c), dx = c.k === "S" ? 1 : Math.sin(c.f * Math.PI / 180), dz = c.k === "S" ? 0 : (c.k === "F" ? -1 : 1) * Math.cos(c.f * Math.PI / 180); const X = Math.max(0, x - inset * dx), Z = z + inset * dz; return [X, roofY(X, Z) - drop - (drop ? 0 : 0.004), Z]; };
  const tagOf = (a, b) => {
    if (a.k === "F" && b.k === "F") { const f = midF(a, b); return f < s.screen ? "W" : f < s.screen + 5 ? "p" : "c"; }
    if (a.k === "R" && b.k === "R") { const f = midF(a, b); return f < s.back ? "R" : s.back && (f < s.back + 4 || s.darkEnd && lod === 0) ? "p" : "c"; }
    const u = a.k === "S" ? (b.k === "S" ? (a.u + b.u) / 2 : (a.u + 1) / 2) : (b.k === "S" ? b.u / 2 : 0.5);
    let t = tags[0][1]; for (const [x, g] of tags) if (u >= x) t = g; return t;
  };
  const GLASS = { W: "pane", R: "dark", s: "pane", d: "dark" };
  const SET = -0.011, glassAt = i => i >= 0 && i + 1 < houseCols.length && !!GLASS[tagOf(houseCols[i], houseCols[i + 1])];
  for (let i = 0; i + 1 < houseCols.length; i++) {
    const a = houseCols[i], b = houseCols[i + 1], tag = tagOf(a, b), glass = GLASS[tag];
    for (let j = 0; j + 1 < vs.length; j++) {
      const seal = lod < 2 && j === 0, o = G && glass && !seal ? SET : 0;
      const q = [wall(a, vs[j], o), wall(b, vs[j], o), wall(b, vs[j + 1], o), wall(a, vs[j + 1], o)], out = outOf(q[0].map((v, n) => (v + q[2][n]) / 2));
      if (glass && !seal && G) {
        const from = G.pos.length / 3, mid = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4, h = v => (v - vs[1]) / (vs[vs.length - 1] - vs[1]); G.up ||= []; G.pair(...q, glass, out);
        for (let n = from; n < G.pos.length / 3; n++) G.up[n] = h(vs[G.pos[n * 3 + 1] > mid ? j + 1 : j]);
      } else if (glass && !seal) B.pair(...q, "glass", out);
      else B.pair(...q, glass || tag === "p" && a.k === "S" ? "seal" : tag === "p" ? "black" : "paint", out);
      if (!o) continue;
      const mid = [0, 1, 2].map(n => (q[0][n] + q[2][n]) / 2), rim = (c0, v0, c1, v1) => { const [e, f] = [wall(c0, v0), wall(c1, v1)]; B.pair(e, f, wall(c1, v1, SET), wall(c0, v0, SET), "seal", [0, 1, 2].map(n => mid[n] - (e[n] + f[n]) / 2)); };
      if (j === 1) rim(a, vs[1], b, vs[1]); if (j + 2 === vs.length) rim(a, vs[j + 1], b, vs[j + 1]);
      if (i && !glassAt(i - 1)) rim(a, vs[j], a, vs[j + 1]); if (i + 2 < houseCols.length && !glassAt(i + 1)) rim(b, vs[j], b, vs[j + 1]);
    }
    if (lod < 2) {
      const top = vs[vs.length - 1], v1 = Math.min(1, top + 0.035);
      const q = [wall(a, top), wall(b, top), wall(b, v1), wall(a, v1)], out = outOf(q[0]);
      B.pair(...q, glass || tag === "p" ? "seal" : "paint", out);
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
    if (lod === 0) lamps(s, B, G, lampCells);
    // Plates: blank, on a dark holder.
    { const y = s.F[0][2] - 0.02; face(-0.2, 0.2, y - 0.012, y + 0.122, zf + 0.006, 1, "gap"); face(-0.186, 0.186, y, y + 0.11, zf + 0.01, 1, "plate"); if (!lod) marks(B, y + 0.055, zf + 0.0125, 1); }
    if (pocketCells.length) pocket(s, B, pocketCells);
    else { const ry = s.plate, rz = s.truck ? -0.012 : Math.min(...s.R[1].slice(2, 5)) - 0.004; face(-0.2, 0.2, ry - 0.012, ry + 0.122, rz, -1, "gap"); face(-0.186, 0.186, ry, ry + 0.11, rz - 0.004, -1, "plate"); if (!lod) marks(B, ry + 0.055, rz - 0.0065, -1); }
    // Shut lines down the sides, handles, mirrors, the bonnet's and tailgate's edges.
    const line = (pts, w, out) => { for (let i = 0; i + 1 < pts.length; i++) { const [a, b] = [pts[i], pts[i + 1]]; B.pair([a[0], a[1], a[2] - w], [b[0], b[1], b[2] - w], [b[0], b[1], b[2] + w], [a[0], a[1], a[2] + w], "gap", out); } };
    for (const z of s.seams) {
      let lo = sideY(1, z) + 0.02; for (const a of axles) { const d = Math.abs(z - a); if (d < R + 0.02) lo = Math.max(lo, s.r + Math.sqrt(Math.max(0, (R + 0.03) ** 2 - d * d))); }
      const ys = [lo, ...profile.filter(k => k > 1).map(k => sideY(k, z))].filter(y => y >= lo).sort((a, b) => a - b);
      line(ys.map(y => [sideX(z, y) + (lod ? 0.005 : 0.0025), y, z]), lod ? 0.009 : 0.0038, [1, 0, 0]);      // (wider in the plainer body: a thin line breaks into dashes without smoothing)
    }
    for (const z of s.handles) { const y = belt(z) - 0.15, x = sideX(z, y); B.pair([sideX(z - 0.13, y - 0.02) + 0.003, y - 0.02, z - 0.13], [sideX(z + 0.07, y - 0.02) + 0.003, y - 0.02, z + 0.07], [sideX(z + 0.07, y + 0.035) + 0.003, y + 0.035, z + 0.07], [sideX(z - 0.13, y + 0.035) + 0.003, y + 0.035, z - 0.13], "gap", [1, 0, 0]); for (const sx of [1, -1]) B.box(sx * (x + 0.024), y, z - 0.03, 0.03, 0.03, 0.18, "paint", [0.8, 0.94, 0]); }
    if (s.gate) {                                              // a tailgate or barn doors: a line round the panel, a handle
      const y0 = s.R[0][3] + 0.012, y1 = s.R[0][7] - 0.01, x = hw * 0.8, z = s.R[1][4] - 0.006;
      for (const sx of [1, -1]) face(sx * x - 0.005, sx * x + 0.005, y0, y1, z, -1, "gap");
      face(-x, x, y0 - 0.005, y0 + 0.005, z, -1, "gap");
      if (s.split) face(-0.005, 0.005, y0, 1.86, z, -1, "gap"); else { face(-0.13, 0.13, y1 - 0.13, y1 - 0.06, z, -1, "trim"); }
    } else if (s.kind === 0 && lod === 0) {
      const edge = s.lid || (s.lampR[2] || 50) - 5, back = (k, f) => { const p = at(k, { k: "R", f }); return [p[0], p[1], p[2] - 0.003]; };
      const strip = (P, dx, dy) => { for (let i = 0; i + 1 < P.length; i++) { const [a, b] = [P[i], P[i + 1]]; B.pair([a[0] - dx, a[1] - dy, a[2]], [a[0] + dx, a[1] + dy, a[2]], [b[0] + dx, b[1] + dy, b[2]], [b[0] - dx, b[1] - dy, b[2]], "gap", [0.2, 0, -1]); } };
      strip(rows.filter(k => k >= 3.55).map(k => back(k, edge)), 0.0035, 0);
      tailParts(s, B, at, rows, cols);
    }
    if (lod === 0) grille(s, B, at);
    if (s.kind === 0 && lod === 0) {
      // Along the sill under the doors, where the bumpers meet the wings, the filler flap (on the right), a chrome line under the windows.
      const flat = (z0, z1, y0, y1, m, o, one) => { const n = Math.max(1, Math.round((z1 - z0) / 0.45)), on = (z, y) => { const p = y(z); return [sideX(z, p) + o, p, z]; }; for (let i = 0; i < n; i++) { const a = lerp(z0, z1, i / n), b = lerp(z0, z1, (i + 1) / n), q = [on(a, y0), on(b, y0), on(b, y1), on(a, y1)]; one ? B.quad(...q.map(v => [-v[0], v[1], v[2]]), m, [-1, 0, 0]) : B.pair(...q, m, [1, 0, 0]); } };
      const [aR, aF] = s.axles, ys = z => sideY(1, z) + 0.024;
      flat(aR + R + 0.03, s.seams[0], z => ys(z) - 0.003, z => ys(z) + 0.004, "gap", 0.003);
      const fz = aR + 0.1, fy = belt(fz) - 0.17, f = 0.056; for (const [a, b, c, d] of [[fz - f, fz + f, fy - f, fy - f + 0.006], [fz - f, fz + f, fy + f - 0.006, fy + f], [fz - f, fz - f + 0.006, fy - f, fy + f], [fz + f - 0.006, fz + f, fy - f, fy + f]]) if (fy - f > s.r + R + 0.02) flat(a, b, () => c, () => d, "gap", 0.006, true);
      if (s.bright) for (let i = 0; i + 1 < houseCols.length; i++) { const a = houseCols[i], b = houseCols[i + 1]; if (a.k === b.k && a.k !== "S" || !"sdp".includes(tagOf(a, b))) continue; const p = [wall(a, 0.012, 0.004), wall(b, 0.012, 0.004), wall(b, 0.045, 0.004), wall(a, 0.045, 0.004)]; B.pair(...p, "metal", outOf(p[0])); }
    }
    mirrors(s, B, belt, sideX, lod);
    if (s.spoiler) {
      const cs = houseCols.filter(c => c.k === "R" && c.f <= s.back + 0.01), reach = f => s.spoiler * (1 - 0.75 * (f / s.back) ** 4), tip = (c, dy) => { const [x, y, z] = edgePt(c, edgeRows[0]); return [x * 0.985, y - 0.012 + dy, z - reach(c.f)]; };
      const at4 = c => [edgePt(c, edgeRows[1]), tip(c, 0), tip(c, -0.024 + 0.014 * (c.f / s.back) ** 4), wall(c, 0.95, 0.002)];
      for (let i = 0; i + 1 < cs.length; i++) { const a = at4(cs[i]), b = at4(cs[i + 1]); B.pair(a[0], b[0], b[1], a[1], "paint", [0, 1, -0.2]); B.pair(a[1], b[1], b[2], a[2], "paint", [0, 0, -1]); B.pair(a[2], b[2], b[3], a[3], "seal", [0, -1, 0]); }
      const e = at4(cs[cs.length - 1]); B.pair(...e, "paint", [1, 0, 0]);
      const m = tip({ k: "R", f: 0 }, -0.012); face(-0.15, 0.15, m[1] - 0.007, m[1] + 0.007, m[2] - 0.003, -1, "brake");
    } else if (s.back && s.kind !== 2) { const y = wall({ k: "R", f: 0 }, Math.min(1, gv + 0.05)); face(-0.17, 0.17, y[1] - 0.012, y[1] + 0.012, y[2] - 0.012, -1, "brake"); }
    if (lod === 0 && s.kind !== 2) {
      // Wipers: an arm and a blade along the glass (k: which glass; f, v: places on it, f to either side of the middle). And the black well they park in.
      const on = (k, f, v, o) => { const p = wall({ k, f: Math.abs(f) }, v, o); return [Math.sign(f) * p[0], p[1], p[2]]; };
      const rod = (k, f0, v0, f1, v1, w, o) => { const a = on(k, f0, v0, o), b = on(k, f1, v1, o), d = k === "F" ? 1 : -1, up = p => [p[0], p[1] + w, p[2] - d * w * 0.4], dn = p => [p[0], p[1] - w * 0.3, p[2] - d * 0.02]; B.quad(a, b, up(b), up(a), "seal", [0, 0.5, d]); B.quad(dn(a), dn(b), b, a, "seal", [0, -1, d * 0.3]); };
      if (s.wiper) { rod("R", 0, 0.09, 13, 0.19, 0.014, 0.018); rod("R", 3, 0.17, 33, 0.2, 0.009, 0.012); }
      if (!s.truck) { for (const [f0, f1] of [[-38, 4], [9, 46]]) { rod("F", f0, 0.1, f1, 0.1, 0.009, 0.014); rod("F", (f0 + f1) / 2, 0.1, f0 < 0 ? f1 + 8 : f1 - 3, 0.012, 0.015, 0.02); }
        for (let i = 0; i + 1 < houseCols.length; i++) { const a = houseCols[i], b = houseCols[i + 1]; if (a.k !== "F" || b.k !== "F" || a.f > s.screen + 1) continue; const u = wall(a, 0), v = wall(b, 0), o = p => { const e = edgeAt(p[2] + 0.05); return [p[0] * 1.02, deckY(p[0], p[2] + 0.05, e[0], e[1]) + 0.004, p[2] + 0.05]; }; B.pair([u[0], u[1] + 0.024, u[2]], [v[0], v[1] + 0.024, v[2]], o(v), o(u), "seal", [0, 1, 0.3]); } }
    }
    if (s.rails) for (const sx of [1, -1]) { const a = lerp(H1.jr, H1.jf, 0.02), b = lerp(H1.jr, H1.jf, 1), x = H1.w - 0.05; B.box(sx * x, roofY(x, (a + b) / 2) - 0.005, (a + b) / 2, 0.03, 0.042, b - a, "trim", [0.8, 0.96, 0]); }
    if (s.fin && lod === 0) { const z = H1.jr + 0.1; B.box(0, roofY(0, z) - 0.005, z, 0.045, 0.055, 0.16, "paint", [0.4, 0.35, -0.04]); }
    if (s.taxi) { const z = (H1.jr + H1.jf) / 2, y = roofY(0, z); B.box(0, y - 0.01, z, 0.84, 0.04, 0.3, "trim"); B.box(0, y + 0.03, z, 0.76, 0.15, 0.24, "taxi", [0.94, 0.7, 0]); }
    if (s.truck) truckBox(s, B, lod);
    if (s.kind === 2) busParts(s, B, G, lod, wall);
    if (lod === 0 && s.kind !== 2) cabin(s, B, belt);
  } else if (s.truck) truckBox(s, B, lod);
  return { body: B.geometry(-L / 2), glass: G ? G.geometry(-L / 2) : null };
}

// The edges round a patch of cells: those that only one of them has.
function edgesOf(qs) {
  const edges = new Map(), key = (a, b) => [a, b].map(p => p.map(v => Math.round(v * 2000)).join()).sort().join("|");
  for (const q of qs) for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4], k = key(a, b); edges.has(k) ? edges.set(k, null) : edges.set(k, [a, b]); }
  return [...edges.values()].filter(Boolean);
}

// Lamps set back behind their lenses: a housing, and in it a strip and two projectors (front), or glowing strips with a brake
// light, an indicator and a reversing light (rear). `cells`: columns of the ring's cells, bottom to top. The lens sits a little in from the paint,
// a dark line round it.
function lamps(s, B, G, cells) {
  const set = (cs, depth, wallM, d, lens) => {
    if (!cs.length) return null;
    const back = p => { const nx = p[0] / (s.W / 2), k = Math.min(1, Math.abs(nx) ** 6); return [p[0] - depth * k, p[1], p[2] - d * depth * (1 - k * 0.6)]; }, sunk = p => { const b = back(p); return p.map((v, i) => lerp(v, b[i], 0.1)); };
    const all = cs.flat(), c = [0, 1, 2].map(k => all.reduce((t, q) => t + (q[0][k] + q[2][k]) / 2, 0) / all.length);
    for (const [a, b] of edgesOf(all)) { const o = [c[0] - (a[0] + b[0]) / 2, c[1] - (a[1] + b[1]) / 2, 0], a1 = sunk(a), b1 = sunk(b); B.pair(a, b, b1, a1, "gap", o); B.pair(a1, b1, back(b), back(a), wallM, o); }
    const whole = cs.map(c => [c[0][0], c[0][1], c[c.length - 1][2], c[c.length - 1][3]]);
    cs.forEach((c, i) => c.forEach((q, r) => G.pair(...q.map(sunk), lens(i, r, cs.length), q.out)));
    for (const q of whole) B.pair(...q.map(back), wallM, [0.3, 0, d]);
    return { back, whole };
  };
  const strip = (q, back, v0, v1, out, m, d) => { const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), f = (a, b, t) => { const p = mix(a, b, t), r = back(p); return mix(r, p, out); }; B.pair(f(q[0], q[3], v0), f(q[1], q[2], v0), f(q[1], q[2], v1), f(q[0], q[3], v1), m, [0.3, 0, d]); };
  const F = set(cells.lampF, 0.055, "bowl", 1, () => "lens");
  if (F) {
    const qs = F.whole.sort((a, b) => b[0][0] - a[0][0]);                                              // outermost first
    qs.forEach((q, i) => strip(q, F.back, 0.06, 0.24, 0.55, i === 0 ? "turn" : "beam", 1));
    const xs = qs.flatMap(q => q.map(p => p[0])), y0 = Math.min(...qs.flatMap(q => q.map(p => p[1]))), y1 = Math.max(...qs.flatMap(q => q.map(p => p[1]))), x0 = Math.min(...xs), x1 = Math.max(...xs), r = Math.min(0.036, (y1 - y0) * 0.27);
    for (const t of [0.3, 0.62]) { const x = x0 + (x1 - x0) * t, near = qs.reduce((a, q) => (Math.abs((q[0][0] + q[1][0]) / 2 - x) < Math.abs((a[0][0] + a[1][0]) / 2 - x) ? q : a)), z = (near[0][2] + near[1][2]) / 2 - 0.035, y = y0 + (y1 - y0) * 0.62; for (const sx of [1, -1]) { B.disc([sx * x, y, z], r * 1.25, "metal", 1, 12); B.disc([sx * x, y, z + 0.006], r, "ball", 1, 12); } }
  }
  // Innermost first. A tall lamp has the reversing light and the indicator along its foot; a wide one, at its inner end.
  const tall = s.lampR?.[0] === 3.55, inner = cells.lampR.sort((a, b) => a[0][0][0] - b[0][0][0] || b[0][0][2] * -1 + a[0][0][2]);
  const Rr = set(inner, 0.045, "tailBowl", -1, (i, r, n) => ((tall ? r === 0 && i < n * 0.5 : i < n * 0.2) ? "smoke" : "redLens"));
  if (Rr) {
    const qs = Rr.whole, n = qs.length, put = (q, v0, v1, m, out = 0.5) => strip(q, Rr.back, v0, v1, out, m, -1);
    qs.forEach((q, i) => {
      const u = (i + 0.5) / n;
      if (tall) { put(q, 0.05, 0.34, u < 0.5 ? "reverse" : "turn", 0.35); put(q, 0.44, 0.53, "tailBar", 0.7); put(q, 0.58, 0.8, "brake", 0.35); put(q, 0.85, 0.94, "tailBar", 0.7); }
      else { put(q, 0.08, 0.24, "tailBar", 0.7); put(q, 0.34, 0.72, u < 0.2 ? "reverse" : u < 0.38 ? "turn" : "brake", 0.35); put(q, 0.8, 0.92, u < 0.2 ? "reverse" : "tailBar", 0.7); }
    });
  }
}

// A plate's marks: two rows of blocks in place of letters, so it looks like a plate and says nothing.
function marks(B, y, z, d) {
  const M = [[1, 0.6, 0.5], [0.7, 1, 0.34], [1, 1, 0.66], [0.55, 0.95, 0.42], [1, 0.75, 0.3], [0.8, 0.8, 0.6]];      // widths of the lower and upper block, and where they part
  M.forEach(([lo, hi, at], i) => { const x = (i - 2.5) * 0.047 + (i < 3 ? -0.012 : 0.012), y0 = y - 0.032, ym = y0 + 0.064 * at, b = (a, c, w) => B.quad([x - w, a, z], [x + w, a, z], [x + w, c, z], [x - w, c, z], "mark", [0, 0, d]); b(y0, ym - 0.002, 0.015 * lo); b(ym + 0.002, y0 + 0.064, 0.015 * hi); });
}
// The plate in its pocket: the paint folded in round it, the plate on the back of it.
function pocket(s, B, qs) {
  const all = qs.flat(), z1 = Math.max(...all.map(p => p[2])) + 0.032, y0 = Math.min(...all.map(p => p[1])), y1 = Math.max(...all.map(p => p[1])), my = (y0 + y1) / 2, back = p => [p[0] * 0.93, my + (p[1] - my) * 0.9, z1];
  for (const [a, b] of edgesOf(qs)) if (a[0] > 1e-5 || b[0] > 1e-5) B.pair(a, b, back(b), back(a), "paint", [-(a[0] + b[0]) / 2 * (Math.abs(a[0] - b[0]) < 0.02 ? 1 : 0), my - (a[1] + b[1]) / 2, 0]);
  for (const q of qs) B.pair(...q.map(back), "paint", [0, 0, -1]);
  const y = y0 + 0.024, h = 0.118, f = (x, a, b, z, m) => B.quad([-x, a, z], [x, a, z], [x, b, z], [-x, b, z], m, [0, 0, -1]);
  f(0.194, y - 0.008, y + h + 0.008, z1 - 0.006, "gap"); f(0.186, y, y + h, z1 - 0.01, "plate"); marks(B, y + h / 2, z1 - 0.0125, -1);
}
// What else is on a car's tail: the strip over the plate, and the reflectors low in the bumper.
function tailParts(s, B, at, rows) {
  const on = (y, f, o) => { let a = at(rows[0], { k: "R", f }); for (const k of rows.slice(1)) { const b = at(k, { k: "R", f }); if (b[1] >= y) return [lerp(a[0], b[0], (y - a[1]) / (b[1] - a[1] || 1)) + o * Math.min(0.3, a[0]), y, lerp(a[2], b[2], (y - a[1]) / (b[1] - a[1] || 1)) - o]; a = b; } return a; };
  const fAt = x => Math.asin(clamp(x / (s.W / 2 - 0.02), 0, 1) ** (s.n[0] / 2)) * 180 / Math.PI;
  const [m, w, y0, y1] = s.bar, n = 4;
  for (let i = 0; i < n; i++) {
    const [f, g] = [fAt(w * i / n), fAt(w * (i + 1) / n)], o = 0.014, q = [on(y0, f, o), on(y0, g, o), on(y1, g, o), on(y1, f, o)], r = [on(y0, f, -0.03), on(y0, g, -0.03), on(y1, g, -0.002), on(y1, f, -0.002)];
    B.pair(...q, m, [0, 0, -1]); B.pair(q[3], q[2], r[2], r[3], m, [0, 1, 0]); B.pair(q[0], q[1], r[1], r[0], "gap", [0, -1, 0]);
    if (i === n - 1) B.pair(q[1], q[2], r[2], r[1], m, [1, 0, 0]);
  }
  const y = s.R[0][2] + 0.03; for (const [f, g] of [[48, 52], [52, 56]]) B.pair(on(y, f, 0.012), on(y, g, 0.012), on(y + 0.02, g, 0.012), on(y + 0.02, f, 0.012), "reflector", [0.3, 0, -1]);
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
      B.blob([sx * x, y, z], [0.112 * big, 0.074 * big, 0.066], s.kind === 1 ? "trim" : "paint", 12, 7, 0.022);
      const w = 0.092 * big, h = 0.057 * big, e = i => { const a = i / 10 * 2 * Math.PI, r = (Math.abs(Math.cos(a)) ** 3 + Math.abs(Math.sin(a)) ** 3) ** (-1 / 3); return [sx * x + w * r * Math.cos(a), y + h * r * Math.sin(a), z - 0.026]; };
      for (let i = 0; i < 10; i++) B.tri([sx * x, y, z - 0.026], e(i + 1), e(i), "glass");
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
