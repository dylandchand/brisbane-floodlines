// Things photographs of the flooded centre on the morning of 13 January 2011 show standing in the street and no map we use has, put in by
// hand. The corner is the photographs'; where on its footpath each stands is a guess, and so is that it still stood there in other years.
// Added to the footpath's and the kit's lists before anything is built from them, at their ends, so nothing else moves and what is
// drawn, what stops the walker, what people walk round and what parts the water all follow.
//
// World metres (x east, z south). A bench: its middle and the way its seat runs, its front to the right of that; nobody sits on it, so the
// people elsewhere keep their seats. The boxes and the panel are plain: no lettering and no badge.
import { lanePosts } from "./fishlane.js";

const BENCHES = [
  [228.25, 29.65, -0.75, 0.66],             // Albert and Margaret Streets, the north corner, in the deepest water: tilted, one end afloat (afloat.js, whose draw goes by the place)
  [161.9, -22.7, -0.66, -0.75],            // Albert and Mary Streets, before the bank of sandbags
];
const BINS = [[225.95, 31.7], [226.45, 31.25], [165.0, -19.2], [165.45, -18.7]];
const BOXES = [                            // [kit.js's kind, x, z, the way its front faces, its own number]
  [4, 224.55, 32.85, 0.849, 0], [4, 224.0, 33.35, 0.849, 1],   // Albert and Margaret Streets: a red post box and a yellow one beside the bench
  [10, 372.9, -436.0, 0.835, 0],           // Eagle Street by Charlotte Street: a panel on the footpath
];
const BOLLARDS = [[388.4, -77.3], [390.8, -74.6], [393.2, -71.9], [377.1, -78.2], [373.3, -75.1]];   // under the Port Office Hotel's awning

// The Treasury Hotel's awning along Elizabeth Street, of which the 2019 LiDAR's map has only the corner (mainwalk/treasuryhotel.js draws it): it keeps the rain off.
const AWNINGS = [[3.6, -163.4, -71.9, -149.6, -84.6, 0.676, 0.737, 3]];

export function addSeen(footpath, kit, meta) {
  const ox = meta.width / 2, oz = meta.height / 2;
  if (footpath) {
    (footpath.furniture ||= []).push(...BENCHES.map(([x, z, ux, uz]) => [x + ox, z + oz, ux, uz, 3]), ...BINS.map(([x, z]) => [x + ox, z + oz, 1, 0, 2]));
    (footpath.bollards ||= []).push(...BOLLARDS.flatMap(([x, z]) => [x + ox, z + oz]));
    footpath.timber = footpath.bollards.length;                                    // from here on they are Fish Lane's, of timber
    (footpath.awnings ||= []).push(...AWNINGS.map(([h, x0, z0, x1, z1, ...rest]) => [h, x0 + ox, z0 + oz, x1 + ox, z1 + oz, ...rest]));
    footpath.bollards.push(...lanePosts.flatMap(([x, z]) => [x + ox, z + oz]));
  }
  if (kit) for (const [k, x, z, a, p] of BOXES) kit.items.push(k, x + ox, z + oz, a, p);
}
