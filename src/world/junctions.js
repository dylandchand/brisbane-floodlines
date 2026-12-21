// Junctions laid out by hand, where the survey and OpenStreetMap don't join up into something that reads.
// Pure data and geometry (no three.js), shared by tools/cbd/build.mjs (the ground) and bridges.js (walls, decks).
//
// Behind Central Station (local metres, x east, y south from the tile's north-west corner): the Turbot Street
// viaduct crosses from the south-west to land at street level by Creek Street. Below it, Creek Street and Wickham
// Terrace rise from Ann Street on two bridges over the rail cutting, then run under the viaduct on the deck over the
// rail tunnel and come up to street level on the far side (Creek Street north, Wickham Terrace west); the upper
// Wickham Terrace joins the viaduct from the west. The 2019 survey kept the viaduct's deck as ground, the 2014 one
// shows the cutting and a building site beside Creek Street, and 5 m cells blur 9 m steps into lumpy slopes. So
// here the ground under the viaduct is laid level with the two lower roads (`fill`), a square at Ann Street at its
// own level, and every step of more than 2.5 m inside `box` is drawn as a retaining wall (bridges.js). Heights
// follow the measured decks (decks.json) and roads; the shapes are a design, not a survey. The fill is above
// 13 m AHD, far over any flood, so the flood model is unchanged.

export const JUNCTIONS = [{
  name: "Turbot Street, Creek Street and Wickham Terrace",
  box: [1045, 185, 1135, 300],                    // x0, y0, x1, y1: retaining walls are drawn for steps inside
  // The lower roads' centrelines with their heights (m AHD), from Ann Street north.
  roads: [
    [[1102, 280, 18.6], [1103, 255, 20.2], [1106, 234, 21.4], [1108, 220, 22.2], [1110, 205, 22.6], [1113, 188, 23.0]],   // Creek Street
    [[1102, 280, 18.6], [1094, 257, 20.2], [1090, 243, 21.0], [1087, 236, 21.7], [1080, 228, 22.6], [1072, 222, 23.4]],   // Wickham Terrace
  ],
  fill: [
    // Under the viaduct, over the rail tunnel: level with the nearest point of the lower roads (this takes in the
    // building site beside Creek Street, 13 m deep in 2014).
    { level: "roads", poly: [[1052, 213], [1083, 213], [1083, 211], [1101, 211], [1108, 196], [1112, 188], [1124, 188],
      [1124, 197], [1130, 198], [1130, 241], [1094, 241], [1052, 240]] },
    // The open rail cutting under the two bridges and the viaduct's west end: a level floor.
    { level: 13.5, floor: true, poly: [[1052, 233], [1072, 232], [1085, 237], [1093, 242], [1112, 242], [1112, 273], [1052, 273]] },
    // Ann Street's junction with the two bridges: the cutting's edge had smeared into it.
    { level: 18.2, poly: [[1093, 273], [1111, 273], [1111, 291], [1093, 291]] },
  ],
}];

const segNear = (pts, x, y) => {
  let best = Infinity, z = null;
  for (let k = 1; k < pts.length; k++) {
    const [ax, ay, az] = pts[k - 1], [bx, by, bz] = pts[k], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
    const d = Math.hypot(ax + t * dx - x, ay + t * dy - y);
    if (d < best) { best = d; z = az + (bz - az) * t; }
  }
  return [best, z];
};
export function inPoly(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// The hand-laid ground level at a point (local metres), or null where no fill covers it.
export function fillLevel(x, y) {
  for (const j of JUNCTIONS) for (const f of j.fill) {
    if (!inPoly(f.poly, x, y)) continue;
    if (typeof f.level === "number") return f.level;
    let best = Infinity, z = null;
    for (const r of j.roads) { const [d, h] = segNear(r, x, y); if (d < best) { best = d; z = h; } }
    return z;
  }
  return null;
}
// The hand-laid street level at a point: the same, but not on a floor laid under bridges.
export function streetLevel(x, y) {
  for (const j of JUNCTIONS) for (const f of j.fill) if (inPoly(f.poly, x, y)) return f.floor ? null : fillLevel(x, y);
  return null;
}
export const inJunctionBox = (x, y) => JUNCTIONS.some(({ box: [x0, y0, x1, y1] }) => x >= x0 && x <= x1 && y >= y0 && y <= y1);

// Raised walkway levels laid by hand: inside `poly`, footways and footbridges (bridges.js) stand at `level` (m AHD),
// at least `width` wide, their free ends don't drop to the ground, and a footbridge running in eases to the level
// over `ease` metres outside.
//
// Queen's Wharf: the Neville Bonner Bridge (2024) lands "from the retail and restaurant level" of the resort (Queen's
// Wharf Brisbane, 2020) and crosses over the Riverside Expressway (Wikipedia), and OpenStreetMap joins its end to a
// ring of raised walkways round the Star Grand's two towers (along their river side, between them and the podium,
// and on past the Residences to William Street). All were built after the 2019 LiDAR, whose returns there are the
// expressway's (about 12.2 m at the crossing), so the level is reasoned, not measured: 5.5 m clear over the
// expressway's deck plus 1.3 m of structure, 19 m.
export const LEVELS = [{
  name: "Queen's Wharf: the Neville Bonner Bridge's landing and the walkway ring round the Star Grand",
  level: 19.0, width: 6, ease: 80,
  poly: [[812, 1160], [1020, 1160], [1020, 1340], [812, 1340]],
}];
export const levelAt = (x, y) => LEVELS.find(l => inPoly(l.poly, x, y)) || null;

// Walkway pieces dropped by hand (bridges.js): a bridge way under 60 m with an end within 3 m of one of these points
// (local metres) isn't drawn or walked on.
// Victoria Bridge, South Brisbane end: a 44 m footway OSM maps from the bridge's upstream footpath out over the
// riverbank, whose far end stands 7.5 m up in the air (a lift or stair landing the map doesn't carry on from).
export const DROP_ENDS = [[390, 1127]];

// Stairs laid by hand (bridges.js): from the end of a raised walkway at `at` (local metres) down to the ground, a
// flight of 0.17 m risers and 0.3 m treads between side walls, carrying on the walkway's line where the ground
// allows (else turned up to 90° either way), `w` wide. Where they are and how they run is a design: the real stairs,
// lifts and escalators aren't mapped.
// Queen's Wharf: the walkway level (19 m, LEVELS above) reaches the streets only by lifts, escalators and stairs that
// OpenStreetMap doesn't carry, so it was an island reached only from the Neville Bonner Bridge. Two flights down:
// at its north end to William Street by the Treasury (about 1.7 m), and from the ring south of the Star Grand west
// down to the open ground between the towers and the Riverside Expressway (about 14 m, at 1 in 1.6). Its other two
// ends run into the Star Grand's buildings, as the real walkways do.
// `dir` (local, optional): the flight's heading; else it carries on from the walkway's end. `rise`: per tread.
export const HAND_STAIRS = [
  { at: [944, 1173], w: 4 },
  { at: [900, 1283], w: 3, dir: [-1, 0], rise: 0.18, tread: 0.25 },
];
