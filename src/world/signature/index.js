// Named river bridges drawn by hand over the decks bridges.js lays: each module exports
//   match(names: Set<string>) → whether a drawn segment belongs to it (its OSM names, e.g. "Bradfield Highway"), and
//   build(ctx) → { parts: BufferGeometry[], clear: [[x, y, r], ...], floors?, blocks?, roofs? }
// where ctx = { segs (the matching segments), all (every drawn segment), ox, oz, hx, hz (tile centre and half size,
// local metres), groundY(x, y) (drawn ground height at a local point) }. A segment is { names, kind, w, xs, ys, s,
// Y, deck, hw, wet, N } (see bridgekit.js `along`). `clear` lists circles (local metres) where bridges.js draws none of
// its generic piers; a module may set a segment's `wall[side][k]` (0 left, 1 right; 1 = parapet) to 0 to open a
// parapet. `floors` and `blocks` are level quads for the walker, { x: [4], z: [4], y: [4], under } in world metres: a
// platform drawn beside a deck that can be stood on, and something that stops you (walkDeck, camera/decks.js).
// `roofs` are discs under a shade canopy, [x, z, radius, underside] in world metres: rain stops there (cover.js).
// build runs once per bridge with all its segments (twin carriageways, footways).
// The kit for drawing is bridgekit.js. Scenery only: the flood model never sees bridges.
import * as nevilleBonner from "./nevillebonner.js";
import * as story from "./story.js";
import * as kangarooPoint from "./kangaroopoint.js";
import * as captainCook from "./captaincook.js";
import * as victoria from "./victoria.js";
import * as goodwill from "./goodwill.js";
import * as kurilpa from "./kurilpa.js";
import * as riverside from "./riverside.js";

export const SIGNATURES = [nevilleBonner, story, kangarooPoint, captainCook, victoria, goodwill, kurilpa, riverside];
