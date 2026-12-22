// Where the named bridges' own piers meet the ground, for the walker to bump into (camera/solids.js), as bridges.js
// `landPiers` does for the plain ones. Each bridge keeps its own list, begun afresh when it is built, so a rebuild
// doesn't add them twice. An outline is flat [x, z, …] in world metres.
const lists = new Map();
export const feet = bridge => {
  const list = []; lists.set(bridge, list);
  // A pier's foot at (x, z), the deck running (dx, dz) (unit): `along` it and `across` it in metres; round (or, with
  // four sides, a diamond, as bridgekit.js `pier` draws it) with `sides`, else a rectangle.
  return (x, z, dx, dz, along, across, sides = 0) => {
    const u = along / 2, v = across / 2, out = [];
    const c = sides ? Array.from({ length: sides }, (_, i) => { const t = i / sides * Math.PI * 2; return [Math.cos(t) * u, Math.sin(t) * v]; }) : [[-u, -v], [u, -v], [u, v], [-u, v]];
    for (const [a, b] of c) out.push(x + dx * a - dz * b, z + dz * a + dx * b);
    list.push(out);
  };
};
export const handPiers = () => [...lists.values()].flat();
export const pierCount = () => { let n = 0; for (const l of lists.values()) n += l.length; return n; };
