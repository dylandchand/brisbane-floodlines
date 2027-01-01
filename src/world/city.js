// CBD buildings: real OpenStreetMap footprints extruded to their heights (OSM height tag, else levels × 3.5 m,
// else a two-storey guess; tools/cbd/build.mjs records which). Towers mapped as building:part pieces are drawn
// from their parts. Facades are painted by type (see styleFor and facadeMaterial); balconies on flats are
// instanced boxes. Everything else is merged into one mesh with per-vertex colours, so ~1,300 buildings cost a
// single draw call. Drawn at true height whatever the vertical exaggeration; only the base follows the ground.
// The flow model never sees these meshes: it treats the footprint cells as solid walls.
import * as THREE from "three/webgpu";
import { mergeGeometries, toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";
import { Fn, If, length, attribute, positionLocal, positionWorld, normalWorld, normalWorldGeometry, normalView, cameraPosition, cameraViewMatrix, uniform, vec2, vec3, vec4, float, fract, floor, step, smoothstep, mix, dot, abs, max, min, mod, clamp, fwidth, dFdx, dFdy, texture, sin, cos, atan } from "three/tsl";
import { S, houseWet } from "../sim/solver.js";
import { W, rng, pickFrom, evenAt } from "./layout.js";
import { standAt } from "./kerb.js";
import { cutPassages } from "./passages.js";
import { postsUnder, postGeometry, canopyPosts } from "./canopies.js";
import { hourNow, uNight, uMapLook } from "../render/sky.js";
import { quality, scene, params, WALLS_AT } from "../render/engine.js";
import { reflectGlass, onProbeDraw } from "../render/probe.js";
import { bidOf, steady, nightLightAt, lampRGB, lampWall } from "./nightlight.js";
import { powerOff } from "./power.js";
import { liveWindows } from "./livewindows.js";
import { LOOK, uLook } from "../look/block.js";
import { photoSurface, materialsOn, LAYER } from "../look/materials.js";
import { surfaceDepthAt, uRainWet } from "../water/field.js";
import { floodLinePaint, paintColour, mudColour, NIGHT_GLOW } from "./highwater.js";
import { LANDMARKS } from "./landmarks.js";
import { handStyle, handCut } from "./mainwalk/index.js";
import { placeShops, wallSpans, shopAttrs, shopFrontage, onFront, nameAtlas, inFlat, frontAt, underSlabs, PIER, DOORS, TRANSOM } from "./shopfronts.js";
import { findTwins, setBack, hiddenTo } from "./twinwalls.js";
import { buildShopDetail, FRAMES, RISERS, SIGNS } from "./shopdetail.js";
import { buildFacadeParts, openAt, insetRing, sinkFar, sinkAttr, blocks, RELIEF_BLOCK } from "./facadeparts.js";
import { uLens, hideBeyond, forgetFar } from "./farview.js";
import { releaseLater } from "../render/release.js";
import { whole } from "./pace.js";

const C = s => new THREE.Color(s);
const GLASS = ["#6f8593", "#7c8f99", "#5f7480", "#8b9aa0", "#73817f", "#9aa29c"].map(C);
const CONCRETE = ["#d6cfbf", "#c9bea8", "#ddd6c8", "#b9b09d", "#c2b193", "#cfc2a6", "#a9a49a"].map(C);
const BRICK = ["#b98a6e", "#c49a7c", "#a9785e"].map(C);
// Old buildings: Brisbane and Helidon sandstone, painted render, and red-brown face brick.
const SANDSTONE = ["#cdb38a", "#c4a77c", "#d5bf98", "#bca07a", "#d0b791"].map(C);
const RENDER = ["#e4dccb", "#ddd2ba", "#e8e2d4", "#d6ccb6", "#e0d4b4"].map(C);
const REDBRICK = ["#9a5a3f", "#a5674b", "#8c5039", "#a8705a"].map(C);
const RESIDENT = ["#e6e3dc", "#dcd8ce", "#ece9e2", "#cfcac0", "#d8d0c0", "#c9c6c0", "#e2dccf"].map(C);
const POST = C("#7d8488");
const ROOF = C("#a5a197"), ROOF_TALL = C("#8e8c86");
const SINK = 4;                                  // walls continue this far below the base, hiding slope gaps
// Facade styles (the `facade` attribute's third value): plain walls, curtain-wall glass, punched windows, brick,
// heritage masonry (stone, render or brick, tall storeys, arched or vertical windows, string courses and a cornice),
// apartments (floor-to-ceiling glass behind balconies), and open car-park decks.
const FACADE = { plain: -1, glass: 0, punched: 1, brick: 2, heritage: 3, flats: 4, carpark: 5 };
const STOREY = { [-1]: 3.5, 0: 3.8, 1: 3.6, 2: 3.3, 3: 4.4, 4: 3.1, 5: 3.0 };   // default storey heights, m
const FLAG = { shop: 1, arched: 2, ashlar: 4, coursing: 8, crown: 16 };   // crown: a lit line round the parapet at night
// The ground storey stands taller than the rest: offices and shops by 30%, old buildings and flats by 12%.
const groundStorey = (style, storey) => storey * (style >= FACADE.brick && style <= FACADE.flats ? 1.12 : 1.3);
const parapetOf = style => style === FACADE.heritage ? 1.6 : 1.1;

const WET = C("#d6127e");
let mesh = null, data = null, roofs = new Map(), shown = new Map();   // building index → roof vertex ranges; wet state shown
let frontage = [];                               // ground storeys' walls whose windows light up (nightlight.js)
export const city = { get data() { return data; }, get mesh() { return mesh; }, get frontage() { return frontage; } };
export function setCityData(d) { data = d?.buildings ? { ...d, buildings: cutPassages(d.buildings, d.meta.width / 2, d.meta.height / 2) } : d; tiersOf = null; }

// Split a building's rings into shapes: outer rings, each with the holes that fall inside it.
function shapesOf(b, ox, oz) {
  const n = b.n || 1, toV = r => { const v = []; for (let k = 0; k < r.length; k += 2) v.push(new THREE.Vector2(r[k] - ox, -(r[k + 1] - oz))); return v; };
  const shapes = b.rings.slice(0, n).map(r => new THREE.Shape(toV(r)));
  for (const r of b.rings.slice(n)) {
    const p = new THREE.Vector2(r[0] - ox, -(r[1] - oz));
    const home = shapes.find(s => THREE.ShapeUtils.area(s.getPoints()) && pointIn(p, s.getPoints())) || shapes[0];
    home.holes.push(new THREE.Path(toV(r)));
  }
  return shapes;
}
function pointIn(p, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++)
    if ((pts[i].y > p.y) !== (pts[j].y > p.y) && p.x < pts[i].x + (pts[j].x - pts[i].x) * (p.y - pts[i].y) / (pts[j].y - pts[i].y)) c = !c;
  return c;
}

// A building's look. Where tools/cbd/build.mjs has facts about this building itself (`wc` wall colour, `mat`
// material, `gs` glass share, `win` window rhythm [bay, width share, height share], `st` storey height, `lv` levels,
// `bal` balcony depth or 0 for none; each measured or read, see build.mjs `facadeFacts`), they decide; where it has
// none, its type does, from what OSM and Council say it is (use, levels, material, colour, heritage, year, shops) and
// its height: plausible by type, not a likeness. A tower tier (tools/cbd/roofs.mjs) takes its outline's facts. Old:
// on a heritage or character site and built before 1940 as far as anyone records, under 34 m (or slender: a clock
// tower or spire), and not a tier rising over 34 m.
// → { wall, style, storey, flags, doorW, gs, bay, ww, wh, bal }
function styleFor(b, r) {
  if (handStyle(b)) return { ...handStyle(b) };        // hand-made above its ground storey (mainwalk/index.js)
  const o = b.of != null ? data.buildings[b.of] : b, use = o.use;
  const area = Math.abs(THREE.ShapeUtils.area(flatPts(b.rings[0])));
  const out = (wall, style, flags = 0, doorW = 2.4) => {
    const lv = b.of != null ? o.lv : b.lv, ref = b.of != null ? o.top || o.h : b.h;
    const storey = o.st || (lv ? Math.min(5.5, Math.max(2.8, (ref - parapetOf(style)) / lv)) : STOREY[style]);
    const c = o.wc ? measuredColour(o.wc) : o.col ? colourOf(o.col, wall) : wall;
    return { wall: c, style, storey, flags, doorW, ...rhythm(style, o), bal: o.bal ?? (style === FACADE.flats ? undefined : 0) };
  };
  if (b.open) return out(pickFrom(r, CONCRETE), FACADE.plain, 0, 0);
  const old = (o.her && !(o.yr >= 1940)) || o.yr < 1940;
  if (old && (b.h < 34 || area < 300)) {
    const m = o.mat, civic = use === "civ";
    const kind = m === "brick" ? "brick" : m === "stone" || m === "sandstone" ? "stone" : m === "plaster" || m === "render" ? "render"
      : civic ? (r() < 0.75 ? "stone" : "brick") : (x => x < 0.42 ? "stone" : x < 0.72 ? "render" : "brick")(r());
    const wall = pickFrom(r, kind === "stone" ? SANDSTONE : kind === "render" ? RENDER : REDBRICK);
    const flags = (civic || r() < 0.45 ? FLAG.arched : 0) | (kind === "stone" ? FLAG.ashlar : 0) | (kind === "brick" ? FLAG.coursing : 0) | shopFlag(b, o, r);
    return out(wall, FACADE.heritage, flags, 1.8);
  }
  if (use === "park") return out(pickFrom(r, CONCRETE), FACADE.carpark, 0, 0);
  const flats = use === "res" || (use === "hotel" && r() < 0.5);
  // Curtain-wall glass: by the building's measured glass share where known (0.6 and up), else OSM glass, or 45 m
  // and up. A tower known to be mostly solid gets punched windows sized to its share instead. Flats stay flats (their
  // sliders are sized to the share).
  const glassy = o.gs != null ? o.gs >= 0.6 && !flats : o.mat === "glass" || (b.h >= 45 && !flats);
  if (glassy) return out(pickFrom(r, GLASS), FACADE.glass, shopFlag(b, o, r));
  if (flats && b.h >= 10) return out(pickFrom(r, RESIDENT), FACADE.flats, shopFlag(b, o, r), 1.8);
  if (o.mat === "brick" || (o.gs == null && b.h < 14 && r() < 0.25)) return out(pickFrom(r, BRICK), FACADE.brick, 0, 1.2);
  return out(pickFrom(r, flats ? RESIDENT : CONCRETE), FACADE.punched, flats ? 0 : shopFlag(b, o, r));
}
// Window rhythm by style, as the shader draws it when nothing is known of the building: bay (m), window width as a
// share of the bay, window height as a share of the storey, and the glass share that the windows' far tone stands
// for (the average a facade fades to with distance). A measured `win` replaces the first three; a measured glass
// share alone scales the window to match it (width and height alike).
const RHYTHM = { [-1]: [3.2, 0.6, 0.52, 0], 0: [1.6, 0.92, 0.75, 0.68], 1: [3.2, 0.6, 0.52, 0.42], 2: [2.6, 0.4, 0.52, 0.42],
  3: [3, 0.4, 0.56, 0.3], 4: [3, 0.8, 0.82, 0.62], 5: [8, 0.92, 0.54, 0.42] };
export function rhythm(style, o) {
  let [bay, ww, wh, gs] = RHYTHM[style];
  if (style === FACADE.plain || style === FACADE.heritage) return { gs: o.gs ?? gs, bay, ww, wh };
  if (o.win) { [bay, ww, wh] = o.win; gs = o.gs ?? ww * wh; }
  else if (o.gs != null) {
    const k = Math.sqrt(o.gs / (ww * wh));
    ww = Math.min(0.96, Math.max(0.15, ww * k)); wh = Math.min(HEAD[style] - 0.03, Math.max(0.2, wh * k)); gs = o.gs;
  }
  return { gs, bay, ww, wh };
}
// The top of an upper-storey window, as a share of the storey, by style (the sill is this less the height share).
const HEAD = { [-1]: 0.84, 0: 0.95, 1: 0.84, 2: 0.84, 3: 0.8, 4: 0.86, 5: 0.92 };
// A wall colour read off a photo: lifted a little and a fifth of the way to a neutral grey, as roofs are (a photo
// holds shade and haze that the scene's own light adds again).
function measuredColour(hex) {
  try { return new THREE.Color(hex).offsetHSL(0, 0, 0.03).lerp(C("#b8b4ac"), 0.2); } catch { return C("#c9c4b8"); }
}
// Shopfronts where OSM maps shops, cafes or the like inside, or calls it retail; on a fifth of the other low offices
// and unknowns (OSM maps the CBD's shops unevenly).
function shopFlag(b, o, r) {
  if ((b.mh || 0) > 2) return 0;
  if (o.shop || o.use === "ret") return FLAG.shop;
  return (!o.use || o.use === "off") && b.h < 40 && r() < 0.2 ? FLAG.shop : 0;
}
// OSM's building:colour, half way toward the palette's choice. Named colours are pure web hues (a tower tagged
// "blue" stood out royal blue from across the city), so the common ones are read as cladding tones instead.
const NAMED = { blue: "#4d6a88", green: "#5c7658", orange: "#b5713f", yellow: "#c4a650", red: "#94463a", white: "#e6e3dc", black: "#2b2d30", grey: "#8c8f92", gray: "#8c8f92", silver: "#b4b7ba", brown: "#7a5a44", beige: "#d6c9ad" };
function colourOf(s, wall) {
  const k = s.trim().toLowerCase();
  try { return new THREE.Color(NAMED[k] || k).lerp(wall, 0.5); } catch { return wall; }
}
const flatPts = r => { const v = []; for (let k = 0; k < r.length; k += 2) v.push(new THREE.Vector2(r[k], r[k + 1])); return v; };

// Windows from afar. A pulse from a to b repeating every 1 in x, averaged over a pixel's width w (in periods) by its
// running integral: the exact share of the pixel the window covers, so the rhythm of floors and mullions stays as
// a soft pattern however small, and settles to its average (b − a) once w passes a period, without shimmer. Each
// axis eases to its average from w 0.5 to 1 as well (the pixel's footprint isn't a box along the wall), so floor
// lines outlast mullions, as they are taller than bays are wide. → the wall's share of glass at this pixel, from the
// glass share gs (the far tone it had) give or take the pattern.
const pulseSum = (x, a, b) => floor(x).mul(b.sub(a)).add(clamp(fract(x), a, b).sub(a));
const boxPulse = (x, a, b, w) => pulseSum(x.add(w.mul(0.5)), a, b).sub(pulseSum(x.sub(w.mul(0.5)), a, b)).div(w);
function farWindows({ f, gU, winTop, winH, winW, gs }) {
  const wy = max(fwidth(f), 0.001), wx = max(fwidth(gU), 0.001);
  const ya = winTop.sub(winH), xa = winW.mul(-0.5).add(0.5), xb = winW.mul(0.5).add(0.5);
  const fy = mix(winH, boxPulse(f, ya, winTop, wy), smoothstep(0.5, 1, wy).oneMinus());
  const fx = mix(winW, boxPulse(gU, xa, xb, wx), smoothstep(0.5, 1, wx).oneMinus());
  return clamp(gs.add(fy.mul(fx)).sub(winH.mul(winW)), 0, 1);
}

// Wet roofs. paintCity marks a roof with water at the door by writing its colour less 2 (WET_SHIFT), so the roof's
// own colour survives under the mark: the shaders take it back (wetDecode) and lay pink over the roof as it is drawn
// (photo, rule texture, the landmark's colour), keeping its light and dark (wetPink), so a big roof reads as a pink
// roof with its plant, pool and trees, not a flat magenta slab. Strong enough to read as pink from 2 km.
const SHEEN = +(params.get("sheen") ?? 0.5) || 0;   // the far glass's sky sheen, scaled (?sheen=1 to compare with the first, stronger try)
const WET_SHIFT = 2;
const PINK_EASE = 0.08, PINK_MIX = 0.8;          // how far toward pale rose, and how much of the roof stays under the pink
const wetDecode = w => { const on = step(w.r, -0.5); return { on, wall: w.add(on.mul(WET_SHIFT)) }; };
// The pink is the legend's magenta eased a little toward pale rose (by day: after dark, in dim light, the full
// magenta, as the photo's light and dark would turn it grey); a roof of one even colour (a landmark's deck)
// gets a faint mottle of its own, metres across, so it isn't a flat slab either.
function wetPink(c, on) {
  const P = mix(vec3(WET.r, WET.g, WET.b), vec3(0.9, 0.75, 0.82), uNight.oneMinus().mul(PINK_EASE)), lum = dot(c, vec3(0.3, 0.59, 0.11));
  const q = positionWorld.xz.div(9), i = floor(q), f = fract(q), sm = f.mul(f).mul(f.mul(-2).add(3));
  const h = (x, y) => fract(sin(i.x.add(x).mul(127.1).add(i.y.add(y).mul(311.7))).mul(43758.5));
  const mottle = mix(mix(h(0, 0), h(1, 0), sm.x), mix(h(0, 1), h(1, 1), sm.x), sm.y).sub(0.5).mul(0.16).add(1);
  const tint = P.mul(clamp(lum.mul(2).add(0.5), 0.55, 1.25)).mul(mottle);   // the roof's light and dark, in pink
  return mix(c, tint, on.mul(uNight.mul(0.94 - PINK_MIX).add(PINK_MIX)));   // after dark nearer the full magenta, so it still reads
}
// Walls and roofs in the map's own light (render/sky.js): their colours a quarter richer, and what is pale (a white roof, a cream wall) up to
// 30% darker and a little warmer, so it shows its colour and its shadows rather than burning out. Nothing on foot (uMapLook 0).
const mapTone = c => {
  const l = dot(c, vec3(0.2126, 0.7152, 0.0722)), pale = smoothstep(0.22, 0.75, l);
  return mix(c, max(mix(vec3(l), c, 1.25), 0).mul(pale.mul(vec3(-0.27, -0.29, -0.33)).add(1)), uMapLook);
};
export const plainRoof = w => { const d = wetDecode(w); return wetPink(mapTone(d.wall), d.on); };

// With the pink roof goes a pink edge (chosen 22 Dec 2026; ?pinkedge=0 leaves it out): a band round the same
// building's walls, sitting on the water where it stands against them and on the building's ground where it doesn't.
// paintCity marks the walls as it marks the roofs, less 4 so the roofs' mark (less 2) stays its own. The band's foot is
// the water level; its height says nothing: 0.9 m, or about four pixels from farther off, so it can be seen, but at most
// a third of the wall over the water, or a low building seen from afar would look under water to its roof.
const EDGE = params.get("pinkedge") !== "0", EDGE_SHIFT = 4;
const edgeWalls = new Map();                     // building → its run of vertices in the city mesh, roof included
const edgeOn = w => step(w.r, -2.2), edgeWall = w => EDGE ? w.add(edgeOn(w).mul(EDGE_SHIFT)) : w;   // the mark on a wall; its colour without it
function pinkEdge(m, { w, p, side, cur, base, top }) {
  const level = max(cur.mul(W.vex), base), tall = max(min(cameraPosition.distance(p).mul(0.004), top.sub(level).div(3)), 0.9);
  const band = edgeOn(w).mul(side).mul(step(p.y, level.add(tall))).mul(step(level.sub(0.6), p.y)).toVar(), pink = vec3(WET.r, WET.g, WET.b);
  m.colorNode = mix(m.colorNode, pink, band);
  m.emissiveNode = mix(m.emissiveNode, pink.mul(0.22), band);
}
// The walls that go with roof run r of building k. The landmarks are one mesh of their own that wears the city's
// material, each one's walls standing between its roofs' run and the next one's; South Bank's buildings (southbank.js)
// have materials without the band, so they keep the pink roof alone.
const landmarkEnds = new WeakMap();
function wallsOf(k, r) {
  if (!EDGE) return null;
  if (!r.attr) return edgeWalls.get(k);
  if (scene.getObjectByName("landmarks")?.geometry.attributes.color !== r.attr) return null;
  let ends = landmarkEnds.get(r.attr);
  if (!ends) {
    const starts = [...new Set([...roofs.values()].filter(o => o.attr === r.attr).map(o => o.start))].sort((a, b) => a - b);
    landmarkEnds.set(r.attr, ends = new Map(starts.map((s, i) => [s, starts[i + 1] ?? r.attr.count])));
  }
  return { start: r.start, count: ends.get(r.start) - r.start };
}
const NO_ROOF = { start: 0, count: 0 };
// Mark or clear the walls (not the roof's own run). Safe to repeat: several outlines can share one landmark.
function markWalls(a, w, r, wet) {
  for (let v = w.start; v < w.start + w.count; v++) {
    if ((v >= r.start && v < r.start + r.count) || (a[v * 3] < -2.2) === wet) continue;
    for (let c = 0; c < 3; c++) a[v * 3 + c] += wet ? -EDGE_SHIFT : EDGE_SHIFT;
  }
}
// Console check: buildings painted wet now, and how many of them have an edge.
export const edgeState = () => { const on = [...shown].filter(e => e[1]).map(e => e[0]); return { wet: on.length, none: on.filter(b => !(drawnFor.get(b) || []).some(d => wallsOf(d, roofs.get(d))?.count)) }; };

// Facades are painted in the shader, so windows, doors and trim cost no geometry. Each vertex carries `facade` =
// (ground height, roof height, style) and `facade2` = (storey height, door position along the wall, door width,
// flags). Rows follow the storeys from the ground, the ground storey taller (groundStorey); a parapet stays solid.
// Upper floors by style: curtain-wall glass with mullions; punched windows; brick, narrower; heritage windows (tall,
// arched or square-headed, in painted frames with sills and glazing bars) between string courses under a cornice;
// flats' floor-to-ceiling glass (balconies are geometry, `balconies`); car-park decks. The ground storey: where there
// are shops, shopfronts with a door in each bay and a sign band; else a glazed lobby (offices, flats), heritage
// windows over rusticated stone, or windows. One door on the wall facing the street. Detail fades to its average
// tone with distance, before it can shimmer; masonry joints and glazing bars show only close up.
const TRIM = C("#ece3cd"), FRAME = C("#3b4045"), TIMBER = C("#5a3a26");
// Shop fascias, mostly dark or neutral (a street of saturated panels read as toy blocks), and lettering accents.
// (The colours are shopdetail.js's, whose fascias and frames stand over these close up.)
const INK = C("#efeae0"), INK_DARK = C("#1c1f22"), ACCENTS = ["#e2a417", "#c4262e", "#3a8fd0"].map(C);
// Phones' facade (the low tier, `?fullfacade` to compare): what reads from the map and little else. Walls in their own
// colours with rows of windows in the building's rhythm (facade3: bay, window width and height shares), going to their
// average tone once a window is a few pixels; the roofs as the full shader draws them (roofLook: the 2022 photo, wet
// roofs pink); the wet band where floodwater stands against a wall; after dark about one floor in eight lit, and a
// scatter of single windows, warm or (glass towers) cool. No shopfronts, signs, doors, floor bands, blinds, louvres,
// heritage trim, weathering or wall light: the full shader's per-pixel maths was about a third of an iPhone's frame
// from the map view (`?costs`, 19 Dec 2026), for detail under a pixel there.
// A phone's shopfront, on the walls shopfronts.js planned one for: the same place, width, floor, colours and name as on a computer,
// drawn flat: a low wall, panes with goods in them, a door, a fascia with its name. Worked out only where there is one. → rgb, and
// a: −1 no shop here, 0 solid, up to 1 glass, 2 lettering.
function phoneShop({ names, p, u, base, top, style, storey, side, bid, hash, isGlass }) {
  const street = attribute("street", "vec4"), front = attribute("shopn", "vec4"), v3 = c => vec3(c.r, c.g, c.b);
  const pick = (list, h) => list.slice(1).reduce((c, s, i) => mix(c, v3(s), step((i + 1) / list.length, h)), v3(list[0]));
  const old = step(1.5, style).mul(step(style, 4.5)), g0 = storey.mul(mix(float(1.3), float(1.12), old)), L = base.add(g0);
  const fw = front.z.sub(front.y), ys = p.y.sub(street.x), x = u.sub(front.y);
  const h0 = clamp(min(min(max(L.sub(street.x), 3.3), g0.add(1.2)), min(street.w.sub(street.x).div(0.95), top.sub(street.x).sub(0.4))), 2.6, 12);
  const dU = max(fwidth(u), 0.02).toVar(), dY = max(fwidth(p.y), 0.02).toVar();
  const lo = h0.mul(0.78), hi = h0.mul(0.95), packed = floor(front.x.add(0.5)), rest = mod(packed, 8192), nm = mod(rest, 1024);
  const sc = clamp(min(fw.sub(0.36).div(max(floor(packed.div(8192).add(1e-4)).div(60), 0.05).mul(7.8)), hi.sub(lo).mul(0.91 / 0.8)), 0.05, 1);
  const nx = float(0.5).sub(x.sub(fw.mul(0.5)).div(sc.mul(7.8))).toVar(), ny = float(0.5).add(ys.sub(lo.add(hi).mul(0.5)).div(sc.mul(0.8))).toVar();
  const dx = vec2(dFdx(nx), dFdx(ny)).toVar(), dy = vec2(dFdy(nx), dFdy(ny)).toVar();
  const letters = signName({ names, has: step(0.5, fw).mul(step(lo, ys)).mul(step(ys, hi)).mul(step(0.5, nm)), idx: nm.sub(1), x: nx, y: ny, dx, dy }).toVar();
  return Fn(() => {
    const o = vec4(0, 0, 0, -1).toVar();
    If(fw.greaterThan(0.5).and(ys.greaterThan(-0.6)).and(ys.lessThan(h0)).and(side.greaterThan(0.5)), () => {
      const span = (a, b, q, w) => smoothstep(a.sub(w), a, q).mul(smoothstep(b, b.add(w), q).oneMinus());
      const pk = floor(front.w.add(0.5)), fid = mod(mod(pk, 16384), 4096).toVar();
      const h = k => hash(fid.mul(k).add(bid).add(k)), headY = h0.mul(0.72);
      const sign = pick(SIGNS, hash(fid.sub(2048).mul(7.3).add(bid))).toVar(), frame = pick(FRAMES, h(4.3)), pale = step(0.4, dot(sign, vec3(0.3, 0.59, 0.11)));
      const doorX = mix(float(0.7), fw.sub(1.8).max(0.7), step(0.5, h(2.1))), door = span(doorX, doorX.add(1.1), x, dU);
      // Panes about 1.6 m wide between frames; over a low wall, but for the door.
      const n = max(floor(fw.sub(0.4).div(1.6).add(0.5)), 1), pw = fw.sub(0.4).div(n), q = x.sub(0.2).div(pw), px = fract(q).mul(pw);
      const bars = span(float(0.05), pw.sub(0.05), px, dU).mul(step(0.2, x)).mul(step(x, fw.sub(0.2)));
      const glass = max(bars.mul(span(float(0.45), headY, ys, dY)), door.mul(span(float(0.02), min(headY, 2.4), ys, dY))).mul(smoothstep(0.05, 0.6, dU).mul(0.3).oneMinus()).toVar();
      // The room behind: pale at the ceiling, dim at the floor, with a row of goods along the window in muted colours.
      const gx = x.add(sin(x.mul(2.7).add(fid)).mul(0.14)).mul(1.9), col = floor(gx), hg = hash(col.mul(5.7).add(fid)), goods = step(ys, hg.mul(hg).mul(1.1).add(0.55)).mul(step(0.3, hg)).mul(step(0.16, fract(gx))).mul(door.oneMinus()).mul(smoothstep(0.1, 0.3, dU).oneMinus());
      const lit = mix(float(0.45), float(1), step(0.34, h(3.7)));
      const inside = mix(vec3(0.07, 0.06, 0.05), vec3(0.22, 0.19, 0.15), smoothstep(0.3, 2.8, ys)).mul(lit);
      const h2 = hash(col.mul(3.3).add(fid)), thing = mix(vec3(0.05, 0.045, 0.04), vec3(0.24, 0.21, 0.17), h2).mul(mix(vec3(1), mix(vec3(1.25, 0.9, 0.75), vec3(0.8, 0.95, 1.2), step(0.5, h2)), 0.6));
      const solid = mix(frame, sign, step(lo, ys).mul(step(ys, hi)));
      const ink = mix(v3(INK), v3(INK_DARK), pale);
      o.assign(vec4(mix(mix(solid, mix(inside, thing, goods), glass), ink, letters), mix(glass, float(2), step(0.35, letters))));
    });
    return o;
  })().toVar();
}

function phoneFacade({ names = null } = {}) {
  const m = new THREE.MeshStandardNodeMaterial();
  const wallA = attribute("color", "vec3"), fa = attribute("facade", "vec3"), fb = attribute("facade2", "vec4"), fc = attribute("facade3", "vec4");
  const base = fa.x, top = fa.y, style = fa.z, storey = fb.x;
  const gs = fc.x, bayW = fc.y, winW = clamp(fc.z, 0.1, 0.96), winH = clamp(fc.w, 0.12, 0.84);
  const p = positionWorld, n = normalWorld;
  const rv = names ? reliefVars() : null;
  const wall = (names ? roofLook({ p, n, wall: edgeWall(wallA), fa, fb, fc, style, rv }) : plainRoof(edgeWall(wallA))).toVar();
  if (rv) useRelief(m, rv);
  const hash = x => { const q = fract(x.mul(0.1031)); const r = q.mul(q.add(33.33)); return fract(r.mul(r.add(r))); };
  const band = (lo, hi, x, dX) => { const w = max(dX, 0.03); return smoothstep(lo.sub(w), lo, x).mul(smoothstep(hi, hi.add(w), x).oneMinus()); };
  const side = smoothstep(0.2, 0.35, abs(n.y)).oneMinus();
  const u = dot(p.xz, vec2(n.z.negate(), n.x));
  const f = p.y.sub(base).div(storey), fy = fract(f), row = floor(f), dF = fwidth(f);
  const gU = u.div(bayW), dU = fwidth(gU);
  const isGlass = step(-0.5, style).mul(step(0.5, style).oneMinus());
  const winTop = mix(float(0.86), float(0.95), isGlass);
  const inWall = side.mul(step(-0.5, style)).mul(step(p.y, top.sub(1.1))).mul(step(base.add(0.5), p.y));
  const sharp = band(winTop.sub(winH), winTop, fy, dF).mul(band(winW.mul(-0.5).add(0.5), winW.mul(0.5).add(0.5), fract(gU), dU));
  const far = smoothstep(0.25, 0.6, max(dF, dU));                     // a window under a few pixels: its share of the wall
  const grid = mix(sharp, farWindows({ f, gU, winTop, winH, winW, gs }), far).mul(inWall);   // from afar the rows of floors, softly, round the wall's glass share (as the full shader)
  const pane = mix(vec3(0.13, 0.15, 0.17), wall.mul(0.42), isGlass);   // the full shader's panes: glass tinted by its wall
  const bid = floor(base.mul(10).add(0.5)).mul(13).add(floor(top.mul(10).add(0.5)).mul(7));
  const shop = names?.tex ? phoneShop({ names, p, u, base, top, style, storey, side, bid, hash, isGlass }) : null;
  const win = (shop ? grid.mul(step(-0.5, shop.a).oneMinus()) : grid).toVar();   // no windows of the grid's behind a shopfront
  const curD = surfaceDepthAt(p).toVar(), cur = curD.x, over = p.y.sub(cur.mul(W.vex));
  const wet = smoothstep(0.02, 0.4, over).oneMinus().mul(step(-0.6, over)).mul(step(-1.45, curD.y)).mul(side);   // (beside water only, as the full shader)
  const soaked = step(0.7, n.y).mul(uRainWet);                       // roofs and decks darken in rain
  // Past floods' lines on the walls (world/highwater.js), as the full shader draws them.
  const lines = floodLinePaint({ p, n, top, cur, side }).toVar(), paint = lines.x;
  const base0 = shop ? mix(mix(wall, pane, win), shop.rgb, step(-0.5, shop.a)).toVar() : mix(wall, pane, win), glassy = shop ? shop.a.clamp(0, 1).mul(step(shop.a, 1.5)).toVar() : float(0);
  m.colorNode = mix(mix(mix(base0, mudColour(), lines.z), base0.mul(0.35), lines.y), paintColour(), paint).mul(wet.mul(0.45).oneMinus()).mul(soaked.mul(0.32).oneMinus());
  const id = floor(gU).add(row.mul(131));
  const floorOn = step(0.88, hash(row.mul(3.7).add(bid)));
  const litOn = step(mix(float(0.955), float(0.12), floorOn), hash(id.mul(1.7).add(bid).add(3.1)));
  const cool = isGlass.mul(step(0.35, hash(bid.add(5.5))));
  const light = mix(vec3(1, 0.78, 0.5), vec3(0.82, 0.9, 1), cool);
  const on = powerOff(p, n).oneMinus();                               // flooded: its lights are out (power.js)
  // A shop's glass shows its lit room by day a little, after dark in full (two in three); its name is lit then.
  const room = shop ? shop.rgb.mul(glassy.mul(mix(float(0.5), float(2.2), uNight)).add(step(1.5, shop.a).mul(uNight).mul(0.5))).mul(on).mul(paint.max(lines.z).oneMinus()) : vec3(0);
  m.emissiveNode = light.mul(win).mul(mix(litOn.mul(0.35), float(0.03), far)).mul(on).mul(paint.oneMinus()).add(paintColour().mul(paint.mul(NIGHT_GLOW))).mul(uNight).add(room);
  m.roughnessNode = mix(mix(mix(float(0.82), float(0.2), win.max(glassy)), float(0.75), paint), float(0.9), lines.z).sub(soaked.mul(0.3));
  m.metalnessNode = mix(float(0.04), mix(float(0.2), float(0.5), isGlass), win).mul(paint.oneMinus()).mul(lines.z.oneMinus());
  m.userData.glassShare = win.mul(0.5).mul(paint.oneMinus());
  if (EDGE) pinkEdge(m, { w: wallA, p, side, cur, base, top });
  return m;
}

export function facadeMaterial({ names = null, lite = false } = {}) {
  const m = new THREE.MeshStandardNodeMaterial();
  // lite: the map view's version, without what only shows close up (rooms behind the glass, window reveals, wall grain,
  // shop glass seen into; all gone by 75–120 m), as the low tier draws it. Its shader is far smaller and compiles in a
  // fraction of the time, so the first view comes up sooner; the full one takes over near the ground (setFacadeDetail).
  const plain = lite || quality === "low";
  // Where plain leaves a term out it stands in a variable, not a bare literal: mix(1.0, 0.22, 0.0) of literals
  // alone is an abstract-typed expression, which Firefox's shader compiler refuses outside a constant (the whole
  // facade then failed to draw there).
  // `street` is a float on landmarks; on the city (names) a vec4 that also carries the shop-sign wall (shopAttrs),
  // since WebGPU allows only eight vertex buffers.
  const streetA = names ? attribute("street", "vec4") : null;
  const wallA = attribute("color", "vec3"), fa = attribute("facade", "vec3"), fb = attribute("facade2", "vec4"), street = names ? streetA.x : attribute("street", "float");
  const fc = attribute("facade3", "vec4");
  const base = fa.x, top = fa.y, style = fa.z, storey = fb.x, doorU = fb.y, flags = fb.w;
  const doorW = fb.z.mul(step(-0.5, style));                         // plant boxes carry their half sizes there (roofLook)
  const gs = fc.x, bayW = fc.y, winW0 = fc.z, winH0 = fc.w;             // glass share and window rhythm (styleFor, rhythm)
  // (The street look bends the walls' normals by a material's surface, so the pattern's frame is the wall's own.)
  const p = positionWorld, n = LOOK ? normalWorldGeometry : normalWorld, v3 = c => vec3(c.r, c.g, c.b);
  // The city's roofs (roofLook): the aerial photo where it shows the roof, else a roof's own texture by rule; louvres
  // on plant, fans on cooling towers. Landmarks keep their colours.
  const rv = names ? reliefVars() : null;
  let wall = names ? roofLook({ p, n, wall: edgeWall(wallA), fa, fb, fc, style, rv, near: !plain }) : plainRoof(edgeWall(wallA));
  // (The street look: glass towers' blue cladding nearer grey, as their panes are below; warm walls keep their colour.)
  if (LOOK) wall = mix(wall, vec3(0.97, 1, 1.02).mul(wall.dot(vec3(0.2126, 0.7152, 0.0722))), step(abs(style), 0.5).mul(step(abs(n.y), 0.3)).mul(smoothstep(0.0, 0.04, wall.b.sub(wall.r))).mul(uLook).mul(0.6));
  wall = wall.toVar();
  if (rv) useRelief(m, rv);
  // A band from lo to hi of a repeating coordinate x = fract(X), its edges softened by at least e and by one
  // pixel (dX = fwidth of the unwrapped X; fwidth of x itself jumps at the wrap), so window edges don't stair-step
  // or crawl at middle distance.
  const band = (lo, hi, x, dX, e = 0.03) => { const w = max(dX, e); return smoothstep(float(lo).sub(w), float(lo), x).mul(smoothstep(float(hi), float(hi).add(w), x).oneMinus()); };
  // Inside [lo, hi] of a plain coordinate in metres, edges softened by w.
  const span = (lo, hi, x, w) => smoothstep(lo.sub(w), lo, x).mul(smoothstep(hi, hi.add(w), x).oneMinus());
  // A hash of whole numbers, without sin(): sin of a large argument times 43758 turned the attributes' tiny
  // interpolation errors into per-pixel speckle in lit windows (Dave Hoskins' hash11, float-safe).
  const hash = x => { const q = fract(x.mul(0.1031)); const r = q.mul(q.add(33.33)); return fract(r.mul(r.add(r))); };
  const is = k => step(k - 0.5, style).mul(step(k + 0.5, style).oneMinus());
  const isGlass = is(0), isPunch = is(1), isBrick = is(2), isHer = is(3), isFlats = is(4), isPark = is(5);
  // Flags rounded first: interpolation leaves 10 as 9.99999, whose remainder by 2 is 1.99999, and speckled the shopfronts.
  // Over 32: the building's depth behind this wall, in half metres (shopAttrs), which bounds the rooms behind the glass.
  const flAll = floor(flags.add(0.5)), dq = floor(flAll.div(32).add(0.001)), fl = flAll.sub(dq.mul(32)), roomD = dq.mul(0.5);
  const shop = step(0.5, mod(fl, 2)), arched = step(1.5, mod(fl, 4)), ashlar = step(3.5, mod(fl, 8)), coursing = step(7.5, mod(fl, 16)), crown = step(15.5, fl);
  const side = smoothstep(0.2, 0.35, abs(n.y)).oneMinus();
  const u = dot(p.xz, vec2(n.z.negate(), n.x));                       // distance along the wall
  const dist = cameraPosition.sub(p).length();
  const fade = smoothstep(450, 1500, dist).oneMinus(), near = smoothstep(50, 120, dist).oneMinus();
  const close = smoothstep(35, 80, dist).oneMinus(), closest = smoothstep(8, 20, dist).oneMinus();
  // Storeys. `base` is the building's street level (at its door), and the first floor is level across the building
  // at L = base + g0; above it even storeys. The ground storey runs on each wall from the pavement beside it
  // (`street`, which slopes with the street along the wall) up to L, so doors and shopfronts stand on the footpath
  // instead of sinking into it on a slope. Its windows and doors are laid out over h0 (at most g0 + 1.2 m). Where the
  // street falls away below the door, the wall between the shopfront and L carries lower-ground storeys counted down
  // from L (whole ones only), as on a real building on a slope; where the street rises until under 2.4 m is left,
  // the ground storey is plain wall, and no storey's windows start below the pavement. ym: metres above this
  // storey's floor; sH: its height.
  const g0 = storey.mul(mix(float(1.3), float(1.12), isBrick.add(isHer).add(isFlats)));
  const yb = p.y.sub(base), L = base.add(g0), up1 = step(L, p.y), ys = p.y.sub(street);
  // A planned shopfront (`shopn`, shopfronts.js) always gets a front of its own, at least 3.3 m high whatever the slope, and low
  // enough under an awning (`street`.w) for its sign to be read from the street.
  const front = names ? attribute("shopn", "vec4") : vec4(0), planned = step(0.5, front.z.sub(front.y)).toVar();
  const lidH = names ? streetA.w.sub(street).div(0.95) : float(1e4);
  const h0 = mix(clamp(L.sub(street), 2.4, g0.add(1.2)), clamp(min(min(max(L.sub(street), 3.3), g0.add(1.2)), min(lidH, top.sub(street).sub(0.4))), 2.6, 12), planned);
  const groundOK = max(step(2.4, L.sub(street)), planned), inShop = step(ys, h0).mul(mix(up1.oneMinus(), float(1), planned));
  const fU = p.y.sub(L).div(storey).add(1), floorY = L.add(floor(fU).sub(1).mul(storey));
  const f = mix(fU, ys.div(h0), inShop), fy = fract(f), row = floor(f), dF = fwidth(f);
  const sH = mix(storey, h0, inShop), ym = fy.mul(sH), dY = max(dF.mul(sH), 0.02);
  const ground = step(0, ys).mul(inShop).mul(groundOK);
  const upper = inShop.oneMinus().mul(step(street.sub(0.5), floorY)).mul(max(up1.mul(planned.oneMinus()), step(street.add(h0).sub(0.01), floorY)));
  const parapet = mix(float(1.1), float(1.6), isHer), below = step(p.y, top.sub(parapet));
  // The building's seed from its base and roof heights, rounded to whole decimetres so every pixel agrees.
  const bid = floor(base.mul(10).add(0.5)).mul(13).add(floor(top.mul(10).add(0.5)).mul(7));
  const winTop = mix(mix(mix(float(0.84), float(0.95), isGlass), float(0.86), isFlats), float(0.92), isPark);

  // Floor bands on towers (26 m and up, six upper storeys or more; not old buildings or car parks), so a tower isn't
  // one grid repeated from the street to the roof. By rule, a choice per building (its seed), not any tower's own:
  // - a podium of one to three storeys: on glass towers either solid cladding (stone, granite, bronze or white
  //   precast) with smaller openings, or glazed from floor to floor; on punched towers larger windows in a cladding
  //   of their own; on apartment towers half the time a car-park podium behind louvred screens;
  // - a crown of the top one or two storeys: louvred plant, a glass lantern (glazed floor to floor) or a solid cap
  //   with small windows;
  // - a louvred plant floor part way up towers of 90 m and more (two on 170 m and more).
  // The window rhythm (measured or by type) is changed only on those storeys, and only within the distance the
  // facade's detail shows (`fade`), so the far tone stays as it was.
  const hgt = top.sub(base);
  const bh1 = hash(bid.add(1.7)), bh2 = hash(bid.mul(1.31).add(4.1)), bh3 = hash(bid.mul(0.73).add(8.9));
  // Rows count up from the first floor (row 1); the top row is the last whole storey under the parapet (a part storey
  // of three quarters or more counts).
  const fTop = top.sub(parapet).sub(L).div(storey).add(1), nUp = max(floor(fTop).sub(1).add(step(0.75, fract(fTop))), 1);
  const towerOK = smoothstep(26, 40, hgt).mul(step(5.5, nUp)).mul(step(-0.5, style)).mul(isHer.oneMinus()).mul(isPark.oneMinus()).mul(upper);
  const podium = step(0.5, row).mul(step(row, floor(bh1.mul(2.99)).add(1.5))).mul(towerOK);
  const crownRow = step(nUp.sub(step(0.55, bh2)).sub(0.5), row).mul(towerOK).mul(podium.oneMinus());
  const kLouv = step(bh3, 0.42), kLantern = step(0.42, bh3).mul(step(bh3, 0.72)), kCap = step(0.72, bh3);
  const pr1 = floor(nUp.mul(bh2.mul(0.2).add(0.36))), pr2 = floor(nUp.mul(bh1.mul(0.12).add(0.66)));
  const plantMid = step(abs(row.sub(pr1)), 0.5).mul(step(90, hgt)).add(step(abs(row.sub(pr2)), 0.5).mul(step(170, hgt))).mul(isGlass.add(isPunch)).mul(towerOK);
  const pGlassSolid = podium.mul(isGlass).mul(step(bh2, 0.55)), pGlassOpen = podium.mul(isGlass).mul(step(0.55, bh2));
  const pPunch = podium.mul(max(isPunch, isBrick)), pFlatsScreen = podium.mul(isFlats).mul(step(bh2, 0.5));
  const lantern = crownRow.mul(kLantern).mul(isGlass), cap = crownRow.mul(max(kCap, kLantern.mul(isFlats)));
  const louv = clamp(crownRow.mul(kLouv.add(kLantern.mul(isPunch.add(isBrick)))).add(plantMid).add(pFlatsScreen), 0, 1).mul(fade).toVar();
  const shrink = pGlassSolid.add(cap.mul(0.6)).mul(fade), fullH = max(pGlassOpen, lantern).mul(fade), grow = pPunch.mul(fade);
  const winW = clamp(winW0.mul(float(1).sub(shrink.mul(0.36)).add(grow.mul(0.25))), 0.1, 0.96).add(max(float(0.96).sub(winW0), 0).mul(fullH));
  const winH = clamp(winH0.mul(float(1).sub(shrink.mul(0.3)).add(grow.mul(0.2))), 0.12, winTop.sub(0.06)).add(max(winTop.sub(0.05).sub(winH0), 0).mul(fullH));
  const bandWall = pGlassSolid.add(pPunch.mul(step(0.5, bh3))).add(cap.mul(0.7)).add(pFlatsScreen).mul(towerOK).toVar();   // cladding of its own

  // Windows in bays (`facade3`: bay width, window width as a share of it, window height as a share of the storey),
  // their heads at a height by style: curtain-wall glass from sill to the next slab between mullions (by default
  // 1.6 m bays), punched windows (3.2 m; brick 2.6 m, narrower), flats' floor-to-ceiling sliders (3 m), car-park
  // decks between piers (8 m). The building's own rhythm where it is known (build.mjs facade facts).
  const gU = u.div(bayW), gcol = floor(gU), e = mix(float(0.03), float(0.02), isGlass);
  const bays = band(winTop.sub(winH), winTop, fy, dF, e).mul(band(winW.mul(-0.5).add(0.5), winW.mul(0.5).add(0.5), fract(gU), fwidth(gU), e));
  // Heritage: bays of about three quarters of a storey, each a window two fifths of the bay wide from a quarter of
  // the storey to four fifths, square-headed or with a half-round head.
  const hb = clamp(storey.mul(0.72), 2.6, 3.6), hU = u.div(hb), hcol = floor(hU), dH = max(fwidth(hU).mul(hb), 0.02);
  const xm = fract(hU).sub(0.5).mul(hb), ax = abs(xm);
  // (A window ends under the parapet, or isn't there: where a low wall cut a storey short, stone filled the top of each arch.)
  const hw = hb.mul(0.2), sill = sH.mul(0.24), head = min(sH.mul(0.8), top.sub(parapet).sub(p.y.sub(ym)).sub(0.1)), spring = head.sub(hw.mul(arched)), fits = step(1, head.sub(sill));
  const opening = g => {                                                // the opening grown by g metres all round
    const r = hw.add(g), lo = sill.sub(g), hi = spring.add(g.mul(arched.oneMinus()));
    const rect = smoothstep(r, r.add(dH), ax).oneMinus().mul(span(lo, hi, ym, dY));
    const arc = smoothstep(r, r.add(max(dH, dY)), vec2(xm, ym.sub(spring)).length()).oneMinus().mul(step(spring, ym)).mul(arched);
    return max(rect, arc).mul(fits);
  };
  const hwin = opening(float(0)), hframe = opening(float(0.1)).sub(hwin);
  const ledge = smoothstep(hw.add(0.2), hw.add(0.2).add(dH), ax).oneMinus().mul(span(sill.sub(0.26), sill.sub(0.1), ym, dY)).mul(fits);
  const midRail = sill.add(spring).mul(0.5);
  const bars = max(smoothstep(0.035, float(0.035).add(dH), ax).oneMinus(), smoothstep(0.035, float(0.035).add(dY), abs(ym.sub(midRail))).oneMinus()).mul(hwin).mul(near);
  // String courses over each floor line (heavier over the ground storey), a cornice under the parapet with a shadow
  // line beneath it, lighter pilasters between the bays, and a rusticated ground storey where there are no shops.
  const heavy = step(row, 1.5).mul(up1), course = smoothstep(mix(float(0.22), float(0.45), heavy), mix(float(0.22), float(0.45), heavy).add(dY), ym).oneMinus().mul(upper);
  const yt = top.sub(parapet).sub(p.y);                                 // metres under the parapet
  const cornice = smoothstep(0.6, float(0.6).add(dY), yt).oneMinus().mul(step(0, yt));
  const shadowLine = span(float(0.6), float(0.78), yt, dY);
  const pilaster = smoothstep(hb.mul(0.5).sub(0.32), hb.mul(0.5).sub(0.32).add(dH), ax);
  const rq = ym.div(0.45), groove = smoothstep(0.07, float(0.07).add(max(fwidth(rq), 0.02)), fract(rq)).oneMinus().mul(near);
  // Masonry close up: ashlar courses of 0.42 m with staggered joints every 0.95 m; brick courses of 86 mm.
  // Each fades out as its lines close to under about three pixels apart, before they can alias.
  const ac = yb.div(0.42), jx = fract(u.div(0.95).add(floor(ac).mul(0.5))), bc = yb.div(0.086);
  const joints = max(smoothstep(0.05, 0.09, fract(ac)).oneMinus(), smoothstep(0.02, 0.04, jx).oneMinus()).mul(ashlar).mul(close).mul(smoothstep(0.15, 0.3, fwidth(ac)).oneMinus());
  const bricks = smoothstep(0.1, 0.22, fract(bc)).oneMinus().mul(max(coursing, isBrick)).mul(closest).mul(smoothstep(0.15, 0.3, fwidth(bc)).oneMinus());
  // Ground storey: shopfronts, each with one entrance between panes of glass over a low wall, under a fascia with its name
  // (shopfronts.js lays them out: DOORS, doorSpan, signSpan); lobbies glazed in 2.4 m panels.
  // Fronts: planned ones of their own width (shopfronts.js: `shopn` = packed name, first and last u, packed id and
  // layout), else a grid of 8 m ones with a single door.
  const pk = floor(front.w.add(0.5)), pq = floor(pk.div(16384).add(1e-4)), pr = pk.sub(pq.mul(16384)), pt = floor(pr.div(4096).add(1e-4));
  const doorT = pt.mul(planned).toVar(), doorQ = mix(float(8), pq, planned);
  const fid = mix(floor(u.div(8)), pr.sub(pt.mul(4096)).sub(2048), planned).toVar(), fw = mix(float(8), front.z.sub(front.y), planned).toVar(), f0 = mix(fid.mul(8), front.y, planned).toVar();
  const dUs = fwidth(u), scol = mix(fid, fid.mul(2), planned);   // one column a front, so it is lit whole or not at all
  const byDoor = v => mix(mix(float(v[0]), float(v[1]), step(0.5, doorT)), mix(float(v[2]), float(v[3]), step(2.5, doorT)), step(1.5, doorT));
  const xf = u.sub(f0), doorW2 = byDoor(DOORS.width), dl = max(fw.sub(2 * PIER).sub(doorW2), 0).mul(doorQ).div(31).add(PIER).toVar(), dr = min(dl.add(doorW2), fw.sub(PIER)).toVar();
  const headY = max(sH.mul(0.72), min(float(2.15), sH.mul(0.83))).toVar(), signLo = max(sH.mul(0.78), headY.add(0.05)).toVar(), signHi = sH.mul(0.95).toVar();
  const sillY = byDoor(DOORS.sill).toVar(), paneW = byDoor(DOORS.pane), hasT = step(TRANSOM + 0.4, headY);
  // Glass across the front at x (m from its first u): panes between mullions either side of the entrance; shifted for the
  // window's depth (windowDepth). doorIn: the entrance's own opening.
  const wA = max(dUs, 0.012);
  const panes = x => { const seg = (a, b) => { const w = b.sub(a), k = max(floor(w.div(paneW).add(0.5)), 1), pw = w.div(k), q = fract(clamp(x.sub(a).div(pw), 0, k.sub(1e-3))).mul(pw);
      return span(float(0.035), pw.sub(0.035), q, wA).mul(step(a, x)).mul(step(x, b)).mul(step(0.3, w)); };
    return seg(float(PIER), dl).add(seg(dr, fw.sub(PIER))); };
  const doorIn = x => span(dl.add(0.05), dr.sub(0.05), x, wA);
  const yA = max(dY, 0.012), bar = span(float(TRANSOM - 0.03), float(TRANSOM + 0.03), ym, yA).mul(hasT);
  const shopDoor = doorIn(xf).mul(smoothstep(headY, headY.add(yA), ym).oneMinus());
  const shopWin = max(panes(xf).mul(span(sillY, headY, ym, yA)).mul(bar.oneMinus()), shopDoor);
  // The rest of the front, under its sign: the low wall under the glass and the frames, in the front's own colours.
  const joinery = span(float(PIER), fw.sub(PIER), xf, wA).mul(smoothstep(signLo, signLo.add(yA), ym).oneMinus()).mul(shop).mul(ground).mul(planned);
  const tcol = fid;
  const sign = span(signLo, signHi, ym, yA).mul(span(float(0.06), fw.sub(0.06), xf, wA)).mul(shop).mul(ground);
  const sh = hash(tcol.mul(7.3).add(bid)), sh2 = hash(tcol.mul(3.1).add(bid).add(17.7));
  const pick = (list, h) => list.slice(1).reduce((c, s, i) => mix(c, v3(s), step((i + 1) / list.length, h)), v3(list[0]));
  let signCol = pick(SIGNS, sh);
  const pale = step(0.4, dot(signCol, vec3(0.3, 0.59, 0.11)));
  const inkCol = mix(mix(v3(INK), v3(INK_DARK), pale), pick(ACCENTS, fract(sh2.mul(7))), step(0.72, sh2));
  const frameCol = pick(FRAMES, hash(tcol.mul(4.3).add(bid).add(2.9))), riserCol = pick(RISERS, hash(tcol.mul(9.7).add(bid).add(5.1)));
  // A shop's real name where the shop list is sure of it (shopfronts.js), centred on its fascia at the lettering's own width and
  // shrunk only if that doesn't fit, read left to right from the street (u runs to a viewer's left), from a canvas atlas
  // (nameAtlas) with its own mipmaps, so it settles to an even tone with distance instead of crawling. `front.x` packs the
  // name's index + 1, + 1024 × the shop's kind (for the room behind its glass), + 8192 × the lettering's width in 60ths.
  let letters = float(0), kind = float(0);
  let nm = null, nmW = null;
  if (names) {
    const packed = floor(front.x.add(0.5)), rest = mod(packed, 8192);
    nmW = floor(packed.div(8192).add(1e-4)).div(60);
    kind = floor(rest.div(1024).add(0.001));
    nm = rest.sub(kind.mul(1024));
  }
  // The shop's kind for every fascia: as mapped, else by chance, as shopRoom picks it for the room behind (the same
  // hash of the same room: its front's id, the ground storey's row), so the word over the door matches what's inside.
  const hk = hash(tcol.mul(17.3).add(row.mul(31.7)).add(bid).mul(0.731).add(55.1));
  const kindAll = mix(float(1).add(step(0.18, hk)).add(step(0.34, hk)).add(step(0.56, hk)).add(step(0.70, hk)).add(step(0.82, hk)), kind, step(0.5, kind)).toVar();
  if (names?.tex) {
    // A front whose shop isn't known carries a plain word for its kind instead (nameAtlas's GENERIC, chosen in placeShops).
    // Off a planned front (a wall under 3 m) the fascia stays plain.
    const wide = fw.sub(0.36), sc = clamp(min(wide.div(max(nmW, 0.05).mul(7.8)), signHi.sub(signLo).mul(0.91 / 0.8)), 0.05, 1);
    const nx = float(0.5).sub(xf.sub(fw.mul(0.5)).div(sc.mul(7.8))), ny = float(0.5).add(ym.sub(signLo.add(signHi).mul(0.5)).div(sc.mul(0.8)));
    letters = signName({ names, has: step(0.5, sign).mul(step(0.5, nm)), idx: nm.sub(1), x: nx, y: ny, dx: vec2(dFdx(nx), dFdx(ny)), dy: vec2(dFdy(nx), dFdy(ny)) }).mul(sign);
  }
  // A front that says nothing (shopfronts.js QUIET): three in five in one colour, fascia and all; most with roller blinds part way down, a
  // little differently each side of the door, or frosted film to above head height with a clear line through it.
  let blinds = float(0), frost = float(0), bare = float(0);   // (bare: no cards hung in a window that is covered)
  if (nm && !plain) {
    const quiet = step(nm, 0.5).mul(planned).mul(shop).mul(ground), qs = hash(tcol.mul(5.7).add(bid).add(31.1)), glassOnly = quiet.mul(doorIn(xf).oneMinus());
    signCol = mix(signCol, frameCol, quiet.mul(step(hash(tcol.mul(8.9).add(bid).add(12.3)), 0.6))).toVar();
    bare = quiet.mul(step(qs, 0.74));
    const foot = mix(headY, sillY, hash(tcol.mul(2.3).add(step(dr, xf).mul(7.1)).add(bid)).mul(0.5).add(0.28));
    blinds = smoothstep(foot, foot.add(yA), ym).mul(step(qs, 0.38)).mul(glassOnly).toVar();
    frost = smoothstep(float(1.78), yA.add(1.78), ym).oneMinus().mul(span(float(1.38), float(1.44), ym, yA).oneMinus()).mul(step(0.38, qs)).mul(step(qs, 0.74)).mul(glassOnly).toVar();
  }
  const bU = u.div(2.4), lobby = band(0.03, 0.9, fy, dF).mul(band(0.03, 0.97, fract(bU), fwidth(bU)));
  const groundWin = mix(lobby.mul(isGlass.add(isPunch).add(isFlats)).add(bays.mul(isBrick.add(isPark))).add(hwin.mul(isHer)), shopWin, shop);
  const upperWin = mix(bays, hwin, isHer);
  // Window depth: the glass stands back from the wall's face (windowDepth), so close up each opening shows its
  // sides and the sun's shadows in it. Faded out by 75 m, where a reveal is a pixel or two across. Not on the low tier.
  const depthOn = smoothstep(30, 75, dist).oneMinus().mul(side).mul(step(-0.5, style));
  const dep = plain ? vec4(1, 1, 1, 0) : windowDepth({ p, n, fy, ym, sH, upper, ground, shop, isGlass, isPunch, isBrick, isHer, isFlats, isPark,
    gU, dGU: fwidth(gU), bayW, winW, winTop, winH, e, hU, hb, hw, dH, sill, head, dY, bU, dBU: fwidth(bU), dF,
    xf, headY, sillY, dl, dr, fw, paneW, hasT, band, span, show: depthOn }).toVar();
  // The entrance: set back into the shop (doorway), with its frames, handles and mat.
  const entry = plain || !names ? null : doorway({ p, n, xf, ym, dl, dr, headY, type: doorT, hasT, frame: frameCol, seed: hash(tcol.mul(6.1).add(bid).add(4.4)), span,
    show: smoothstep(32, 48, dist).oneMinus().mul(shopDoor).mul(shop).mul(ground).mul(side) }).toVar();
  // The front door: on the wall facing the street (tools/cbd/build.mjs), 2.7 m high (old buildings 3.3 m), in a frame,
  // with a transom; no window within half a metre of it.
  const du = abs(u.sub(doorU)), dw = doorW.mul(0.5), dU = max(fwidth(u), 0.02), dh = min(mix(float(2.7), float(3.3), isHer), mix(h0.sub(0.4), h0.mul(0.75), planned));   // under the sign on a shopfront
  const doorAt = g => smoothstep(dw.add(g), dw.add(g).add(dU), du).oneMinus().mul(smoothstep(dh.add(g), dh.add(g).add(dY), ys).oneMinus()).mul(step(0, ys)).mul(step(0.1, doorW)).mul(groundOK);
  const door = doorAt(float(0)), clear = doorAt(float(0.5));
  const doorFrame = max(doorAt(float(0.15)).sub(door), door.mul(span(dh.sub(0.75), dh.sub(0.65), ys, dY)));
  // Corners: within a pier's width of the end of a straight wall of 8 m or more (shopAttrs' wall ends; the city mesh
  // only), punched, brick and apartment walls are solid (0.8–1.6 m by building), old buildings carry quoins (long and
  // short blocks in turn, 0.42 m courses) and curtain walls a corner mullion. Not on runs under 8 m, so a tower
  // drawn as a polygon round a curve keeps its windows.
  let pier = float(0), quoin = float(0), cornerMul = float(0);
  if (names) {
    const sw = streetA.yz, cd = min(u.sub(sw.x), sw.y.sub(u)), aU = max(fwidth(u), 0.01);
    const runOK = step(8, sw.y.sub(sw.x)).mul(step(-0.2, cd)).mul(side).mul(fade);
    const pw = mix(float(0.8), float(1.6), bh2), qw = mix(float(0.42), float(0.78), step(0.5, fract(floor(yb.div(0.42)).mul(0.5))));
    pier = runOK.mul(smoothstep(pw, pw.add(aU), cd).oneMinus()).mul(isPunch.add(isBrick).add(isFlats)).mul(upper).toVar();
    quoin = runOK.mul(smoothstep(qw, qw.add(aU), cd).oneMinus()).mul(isHer).mul(up1).toVar();
    cornerMul = runOK.mul(smoothstep(0.12, aU.add(0.12), cd).oneMinus()).mul(isGlass).mul(upper).mul(below).toVar();
  }
  const raw = upperWin.mul(upper).mul(louv.oneMinus()).mul(max(max(pier, quoin), cornerMul).oneMinus()).add(groundWin.mul(ground)).mul(clear.oneMinus());
  // The far tone: as much pane as the wall has glass, but in the building's rhythm of floors and mullions, averaged
  // over each pixel (farWindows), so towers keep their floors as a soft pattern out to 3 km and more instead of
  // turning to one flat tone past 1,500 m. The ground storey keeps the plain share.
  const avg = mix(gs, farWindows({ f, gU, winTop, winH: clamp(winH0, 0.12, winTop.sub(0.06)), winW: clamp(winW0, 0.1, 0.96), gs }), upper);
  const winOpen = mix(avg, raw, fade).mul(side).mul(below).mul(step(-0.5, style)).mul(step(street, p.y));
  const win = winOpen.mul(dep.x).mul(entry ? entry.w.oneMinus() : float(1)).toVar(), reveal = winOpen.mul(dep.x.oneMinus());   // glass seen, and the opening's sides
  // Each pane a slightly different tone (blinds, lights, reflections).
  const colId = mix(mix(gcol, hcol, isHer), scol, ground.mul(shop));
  const id = row.mul(37).add(colId.mul(11));
  const tone0 = hash(id).mul(0.45).add(0.75);
  // Upper panes, each its own (by rule): blinds part-way down in offices (how many and how far down by floor, as
  // tenants differ, and by pane), curtains at the sides of flats' sliders (now and then drawn across), now and then a
  // window left open (a dark gap into the room), and on curtain walls a slow drift of tint across the wall with a
  // little per pane (no two panels of real glazing reflect quite alike). Within the facade's detail distance (fade).
  const pid = id.add(bid.mul(1.9)), hp1 = hash(pid.mul(1.3).add(0.7)), hp2 = hash(pid.mul(2.9).add(5.3)), hp3 = hash(pid.mul(4.1).add(2.3));
  const tenant = hash(row.mul(5.1).add(bid.mul(0.7)).add(2.2));
  const wx = mix(fract(gU).sub(float(0.5).sub(winW.mul(0.5))).div(winW), xm.add(hw).div(hw.mul(2)), isHer);
  const wy = mix(fy.sub(winTop.sub(winH)).div(winH), ym.sub(sill).div(head.sub(sill)), isHer);
  const aW = max(fwidth(wy), 0.01), aX = max(fwidth(wx), 0.01);
  // Blinds by floor: about a third of floors keep most of theirs down, to a height of their own give or take a little
  // by pane; elsewhere one pane in twenty-five.
  const drop = clamp(fract(tenant.mul(7.3)).mul(0.7).add(0.22).add(hp2.sub(0.5).mul(0.14)), 0.1, 1);
  const blind = step(hp1, mix(float(0.04), float(0.85), step(0.66, tenant))).mul(smoothstep(float(1).sub(drop), float(1).sub(drop).add(aW), wy))
    .mul(isGlass.add(isPunch).add(isBrick).add(isHer.mul(0.6))).mul(upper).mul(fade).mul(louv.oneMinus()).toVar();
  const cwd = hp2.mul(0.18).add(0.1);
  const curtain = max(max(smoothstep(cwd, cwd.add(aX), wx).oneMinus(), smoothstep(float(1).sub(cwd).sub(aX), float(1).sub(cwd), wx)), step(0.88, hp1))
    .mul(step(0.25, hp3)).mul(isFlats).mul(upper).mul(fade).toVar();
  const opened = step(0.975, hash(pid.mul(3.7).add(1.1))).mul(mix(step(0.5, wx), step(wx, 0.5), step(0.5, hp3)))
    .mul(isGlass.oneMinus()).mul(isPark.oneMinus()).mul(upper).mul(fade).mul(louv.oneMinus()).toVar();
  const vnoise = (x, y) => {                                            // value noise, 0–1, by building
    const ix = floor(x), iy = floor(y), fx = fract(x), fy2 = fract(y), sx = fx.mul(fx).mul(fx.mul(-2).add(3)), sy = fy2.mul(fy2).mul(fy2.mul(-2).add(3));
    const h = (a, b) => hash(ix.add(a).add(iy.add(b).mul(57.13)).add(bid.mul(0.37)));
    return mix(mix(h(0, 0), h(1, 0), sx), mix(h(0, 1), h(1, 1), sx), sy);
  };
  const glassy = max(isGlass, smoothstep(0.55, 0.85, gs)).mul(upper).mul(fade);
  const tone = mix(tone0, tone0.mul(0.4).add(0.6), glassy);              // curtain-wall panels differ less than windows do
  const tintD = mix(vec3(0.92, 1, 1.07), vec3(1.07, 1, 0.92), vnoise(u.div(13), p.y.div(17))).mul(vnoise(u.div(5.3), p.y.div(7.1).add(3.3)).mul(0.22).add(0.89));
  const glassTint = wall.mul(0.42), paneDark = vec3(0.13, 0.15, 0.17);
  const blindCol = mix(vec3(0.5, 0.48, 0.43), vec3(0.36, 0.37, 0.39), step(0.83, tenant)).mul(mix(float(1), float(0.42), isGlass));
  const curtainCol = mix(mix(vec3(0.62, 0.59, 0.52), vec3(0.42, 0.44, 0.46), step(0.5, hp3)), vec3(0.5, 0.4, 0.3), step(0.85, hp3));
  const paneC = mix(mix(mix(mix(paneDark, glassTint, isGlass), vec3(0.15, 0.19, 0.22), isFlats).mul(tone).mul(mix(vec3(1), tintD, glassy)), blindCol, blind), curtainCol, curtain);
  // From afar each tower's glass a shade of its own (lighter or darker, a little cooler or warmer, by building), as
  // real glazing differs from tower to tower, so the skyline isn't one tone. Not near the street (afar).
  const afar = smoothstep(350, 1100, dist).toVar(), gh = hash(bid.add(21.7)), gh2 = hash(bid.mul(1.7).add(3.9));
  const glassVar = mix(vec3(1), mix(vec3(0.93, 0.99, 1.1), vec3(1.08, 1, 0.9), step(0.55, gh2)).mul(gh.mul(0.5).add(0.78)), afar.mul(max(isGlass, smoothstep(0.55, 0.85, gs))));
  // (The street look's glass is nearer grey: the drawn tint, over a blue sky's reflection, read as navy paint.)
  const paneT = LOOK ? mix(paneC, vec3(0.96, 1, 1.01).mul(paneC.dot(vec3(0.2126, 0.7152, 0.0722))), uLook.mul(0.7)) : paneC;
  const pane = mix(paneT.mul(glassVar), vec3(0.03, 0.027, 0.024), opened).mul(mix(float(1), float(0.35), isPark)).mul(mix(float(1), float(0.7), shopDoor.mul(ground).mul(shop)));
  // Trim on old buildings: cream render on brick and render, a paler stone on stone.
  const her = isHer.mul(fade).mul(side), trim = mix(v3(TRIM), wall.mul(1.18), ashlar.mul(0.6));
  const trimMask = max(max(hframe, ledge), max(course.mul(0.8), cornice)).mul(her).mul(clear.oneMinus());
  // Wall grain by material close up (wallGrain): stone blocks and bricks each their own tone, render patched,
  // concrete in panels with board marks and stains under the sills, cladding panels on curtain walls, and soot
  // streaks down from the parapet. Not on the low tier.
  const grain = plain ? float(1).toVar() : wallGrain({ p, u, yb, ym, fy, sH, row, yt, bid, gU, bayW, winTop, winH, winW, upper, ground, shop,
    isGlass, isPunch, isBrick, isHer, isFlats, isPark, ashlar, coursing, ac, jx, bc, dist, px: max(fwidth(u), fwidth(p.y)), hash, band });
  // The street look: the wall's material from photographs (look/materials.js) in place of the drawn blocks and bricks.
  const photoK = LOOK && !plain ? uLook.mul(side).mul(step(-0.5, style)).mul(isGlass.mul(0.75).oneMinus()).mul(smoothstep(70, 130, dist).oneMinus()).mul(trimMask.mul(0.7).oneMinus()).toVar() : null;
  const photoWall = photoK ? photoSurface({ uv: vec2(u, yb), seed: bid,
    // Brick and old stone where the building is known or drawn as such; render on flats and old rendered buildings and half
    // the offices; board-marked concrete on the other half and on car parks.
    layer: mix(mix(mix(float(LAYER.formed), float(LAYER.plaster), max(isPunch.mul(step(0.5, bh2)), isFlats.add(isHer))), float(LAYER.brick), max(coursing, isBrick)), float(LAYER.sandstone), ashlar).add(0.01).floor(),
    k: photoK }) : null;
  const drawn = photoWall ? photoK.mul(materialsOn).mul(max(max(coursing, isBrick), ashlar)).mul(mix(float(0.85), float(0.3), ashlar)).oneMinus() : float(1).toVar();
  let col = wall.mul(mix(float(1), grain, drawn.mul(0.6).add(0.4))).mul(joints.mul(0.12).add(bricks.mul(0.16)).mul(side).mul(drawn).oneMinus())
    .mul(pilaster.mul(her).mul(0.05).add(1)).mul(groove.mul(ground).mul(shop.oneMinus()).mul(her).mul(0.2).oneMinus());
  col = mix(col, trim, trimMask);
  col = mix(col, col.mul(0.55), shadowLine.mul(her));
  // Floor bands' own cladding: a podium in granite, stone, bronze or white precast (by building), a cap a shade
  // lighter than the tower; expressed floor slabs on half the punched, brick and apartment walls; quoins at old
  // buildings' corners; and weathering: streaks under the sills (some windows more than others), a darker parapet with
  // a drip line under its coping, and soot down the top few metres. Within the facade's detail distance (fade).
  const podCol = mix(mix(mix(vec3(0.075, 0.075, 0.08), vec3(0.5, 0.46, 0.39), step(0.3, bh3)), vec3(0.11, 0.095, 0.08), step(0.55, bh3)), vec3(0.6, 0.58, 0.54), step(0.8, bh3));
  col = mix(col, mix(podCol, wall.mul(1.18), cap).mul(grain), bandWall.mul(fade).mul(side));
  // Solid walls (punched, glass share under 0.4) always show their slabs, and the joints of their cladding panels
  // every two bays: lines 3 cm wide, widened to a pixel and dimmed to match far off, so they hold their tone.
  const solid = smoothstep(0.32, 0.42, gs).oneMinus().mul(isPunch);
  const slab = span(float(0), float(0.32), ym, dY).mul(max(step(0.5, hash(bid.add(6.6))), solid)).mul(isPunch.add(isBrick).add(isFlats)).mul(upper).mul(fade).mul(side);
  col = col.mul(slab.mul(mix(float(-0.13), float(0.1), step(0.5, bh1))).add(1));
  const pjU = u.div(bayW.mul(2)), pjW = max(fwidth(pjU).mul(bayW.mul(2)), 0.03);
  const pj = smoothstep(pjW.mul(0.5), pjW, abs(fract(pjU).sub(0.5)).sub(0.5).negate().mul(bayW.mul(2))).oneMinus().mul(float(0.03).div(pjW));
  col = col.mul(pj.mul(solid).mul(upper).mul(side).mul(fade).mul(0.3).oneMinus());
  col = mix(col, trim.mul(mix(float(0.96), float(1.04), step(0.5, fract(floor(yb.div(0.42)).mul(0.5))))), quoin);
  const su1 = u.div(0.35), sv = mix(hash(floor(su1).add(bid)), hash(floor(su1).add(1).add(bid)), smoothstep(0, 1, fract(su1)));
  const underS = winTop.sub(winH).sub(fy).mul(sH);                       // metres under this storey's sill
  const streak = band(float(0.46).sub(winW.mul(0.5)), float(0.54).add(winW.mul(0.5)), fract(gU), fwidth(gU), 0.06)
    .mul(step(0, underS)).mul(smoothstep(0, mix(float(1.2), float(2.8), hp2), underS).oneMinus()).mul(sv.mul(0.7).add(0.3)).mul(hp3.mul(0.6).add(0.4))
    .mul(isPunch.add(isBrick).add(isFlats.mul(0.5)).add(isPark.mul(0.6))).mul(upper).mul(louv.oneMinus()).mul(pier.oneMinus());
  const para = step(yt, 0).mul(isHer.oneMinus()), drip = span(float(0.14), float(0.3), top.sub(p.y), dY).mul(para);
  const soot = smoothstep(0, 3.5, yt).oneMinus().mul(step(0, yt)).mul(sv.mul(0.6).add(0.4));
  col = col.mul(float(1).sub(streak.mul(0.13).add(para.mul(0.08)).add(drip.mul(0.22)).add(soot.mul(0.07)).mul(fade).mul(side)));
  if (photoWall) col = col.mul(mix(photoWall.tone, vec3(1), ashlar.mul(0.45)));
  // A sill's shadow on the wall below it; the opening's sides (the wall's own material, or the frame on glass walls,
  // flats and shopfronts); the glass, darker where the head and jambs shade it.
  col = col.mul(dep.w.mul(0.42).oneMinus());
  col = mix(col, mix(wall, v3(FRAME).mul(1.6), max(max(isGlass, isFlats), ground.mul(shop))).mul(dep.y), reveal);
  // Shop and lobby glass close up is glass you see into: what shows through it is the room behind (its light, in
  // the emissive), so the pane itself goes nearly black and mirrors little (glassShare, metalness below), fading
  // back to the painted pane by 35 m, where the far average tone takes over as before. Front doors other than old
  // timber ones are glass too, into the same room. Not on the low tier, which draws no rooms.
  // Floodwater has been at this building's door: its power is off (power.js), nothing in it is lit or open.
  const powered = powerOff(p, n).oneMinus().toVar();
  const seeIn = plain ? float(0).toVar() : smoothstep(20, 35, dist).oneMinus().mul(ground).mul(max(shop, isGlass.add(isPunch).add(isFlats))).mul(step(-0.5, style)).mul(powered).toVar();
  // Glass mirrors by the angle it is seen at: 16% of the street head-on, 42% at 60°, 73% at 75° (`mir`; a pane's own is 8, 16 and 40%, but the
  // rooms are drawn nearly as bright as the street, which by day is ten times brighter). At night a third of that. Never more light than comes in.
  // So looking straight in the room shows, and looking along a shopfront the sky and the houses opposite lie over it.
  const f1 = float(1).sub(abs(dot(cameraPosition.sub(p).normalize(), n))).toVar(), f2 = f1.mul(f1), f5 = f2.mul(f2).mul(f1).toVar();
  const slant = smoothstep(0.15, 0.6, f1).mul(seeIn).toVar(), mir = f2.mul(1.05).add(0.16).min(0.85).mul(uNight.mul(-0.65).add(1)).toVar(), through = float(1).sub(mir.add(uNight.oneMinus().mul(0.12)).mul(seeIn)).toVar();
  const glassDoor = (quality === "low" ? float(0) : door.mul(isHer.oneMinus()).mul(ground).mul(fade).mul(side)).toVar(), winR = max(win, glassDoor).toVar();
  col = mix(col, mix(frameCol, riserCol, smoothstep(sillY, sillY.add(yA), ym).oneMinus().mul(doorIn(xf).oneMinus())), joinery.mul(fade).mul(side).mul(winOpen.oneMinus()));
  if (entry) col = mix(col, entry.xyz, entry.w);
  const paneSeen = pane.mul(mix(float(1), float(0.22), seeIn));
  col = mix(col, paneSeen.mul(dep.z), win);
  const covered = max(blinds, frost).mul(win).toVar();
  if (!plain) col = mix(col, mix(vec3(0.5, 0.53, 0.53), pick([C("#b9b1a0"), C("#8d8f90"), C("#cfccc4"), C("#5c5b58")], hash(tcol.mul(6.7).add(bid).add(2.2))).mul(hash(floor(ym.div(0.05))).mul(0.05).add(0.95)), blinds).mul(dep.z.mul(0.5).add(0.5)), covered);
  col = mix(col, trim, bars.mul(her).mul(ground.mul(shop).oneMinus()));   // (a shopfront has its own frames)
  // Louvres across the louvred storeys (plant floors, car-park screens): blades 0.17 m apart in aluminium grey with
  // dark gaps, between slim posts at the bays; an even tone once a blade is under a few pixels.
  const lq = ym.div(0.17), blade = smoothstep(0.3, 0.55, fract(lq)).mul(smoothstep(0.88, 0.97, fract(lq)).oneMinus());
  const louvM = louv.mul(band(0.04, 0.96, fy, dF)).mul(band(0.015, 0.985, fract(gU), fwidth(gU))).mul(side).mul(below);
  const louvCol = mix(vec3(0.27, 0.28, 0.29), mix(vec3(0.08, 0.085, 0.09), vec3(0.42, 0.43, 0.44), blade), smoothstep(0.2, 0.45, fwidth(lq)).oneMinus());
  col = mix(col, louvCol, louvM);
  col = mix(col, wall.mul(0.7), cornerMul);
  col = mix(col, signCol, sign.mul(fade).mul(side));
  col = mix(col, inkCol, letters.mul(fade).mul(side));
  col = mix(col, mix(paneSeen.mul(0.8), v3(TIMBER), isHer), door.mul(fade).mul(side));
  col = mix(col, mix(v3(FRAME), trim, isHer), doorFrame.mul(fade).mul(side));
  // Past floods' lines (world/highwater.js): each real flood's highest water beside this wall, painted along it in
  // cream with its year stencilled above, as Brisbane marks its floods; the flood playing shows as water instead.
  const curD = surfaceDepthAt(p).toVar(), cur = curD.x;
  const lines = floodLinePaint({ p, n, top, cur, side }).toVar(), paint = lines.x;
  col = mix(mix(mix(col, mudColour(), lines.z), col.mul(0.35), lines.y), paintColour(), paint);   // the flood's mud under the lines
  col = col.toVar();                              // used by the colour and the night light on walls: computed once
  // Where floodwater stands against a wall, the wall above it is wet and darker for a band that soaks up and
  // splashes, with a faint silt line at the top. Built at the current height exaggeration (a rebuild follows it).
  const over = p.y.sub(cur.mul(W.vex));
  // Beside water only: away from it the surface lies 1.5 m under the ground, and a wall that reaches down there (on a slope, a
  // retaining wall) showed that hidden level as a dark band.
  const beside = step(-1.45, curD.y).mul(side);
  const wet = smoothstep(0.02, 0.4, over).oneMinus().mul(step(-0.6, over)).mul(beside);
  const silt = smoothstep(0.3, 0.36, over).mul(smoothstep(0.36, 0.42, over).oneMinus()).mul(beside);
  // Contact shade at the foot of a wall, over its first metre above the pavement (grime, and the light the street
  // and wall hide from each other). Desktop's ambient occlusion already darkens the corner, so it is light there;
  // phones have no AO pass and get more.
  const foot = smoothstep(0, 1, ys).oneMinus().mul(side).mul(quality === "low" ? 0.32 : 0.14);
  const soaked = step(0.7, n.y).mul(uRainWet);     // roofs, decks and hand-laid paving darken in rain, as the ground does
  m.colorNode = mix(col.mul(wet.mul(0.45).oneMinus()).mul(foot.oneMinus()).mul(soaked.mul(0.32).oneMinus()), vec3(0.32, 0.27, 0.19), silt.mul(0.35));
  // After dark: offices light whole floors (cleaners, late work), about one floor in eight, most of its windows,
  // plus a scatter of single windows; half the shopfronts. Glass towers mostly cool fluorescent, the rest warm.
  // Each building gets its own pattern (seeded by its base and roof heights). Far off, a faint average glow. Signs
  // and lobbies glow too; car parks stay dark inside.
  // Lamps and lit shopfronts light the walls beside them (the night light map, a metre out from the wall): lamps up
  // the first few storeys, a shop's own light round its frame and sign. Steps and paving laid by hand at their own street level
  // (`street`) take it as the ground beside them does.
  const nl = nightLightAt(p.xz.add(n.xz.mul(0.8)));
  const laid = step(0.7, n.y).mul(smoothstep(0.3, 1, ys).oneMinus());
  const wallLit = col.mul(win.oneMinus()).mul(max(side, laid)).mul(step(street.sub(0.2), p.y)).mul(
    lampRGB(1, 0.76, 0.5).mul(nl.lamp).mul(smoothstep(2, 13, ys).oneMinus()).add(vec3(1, 0.86, 0.68).mul(nl.shop).mul(smoothstep(0.5, 4.5, ys).oneMinus()).mul(0.6))).mul(lampWall);
  // Floodlit heritage: about three heritage buildings in five (and every landmark drawn in the heritage style) are
  // washed with warm light from fittings at their feet after dark, brightest low down and between the bays, fading
  // up the wall. A rule: which buildings Council floodlights isn't published.
  const lit = isHer.mul(step(hash(bid.add(13.1)), 0.6));
  // (Not where the measure along the wall outruns the pixels: round a column it races hundreds of metres, and the Convention Centre's
  // round posts came out striped like timber.)
  const pool = cos(hU.mul(Math.PI * 2)).mul(smoothstep(0.7, 1.6, dH).oneMinus().mul(0.3)).add(0.7);
  const floodLit = col.mul(win.oneMinus()).mul(side).mul(lit).mul(smoothstep(-0.2, 0.8, ys)).mul(
    smoothstep(0, 24, ys).oneMinus().mul(0.75).add(0.12)).mul(pool).mul(vec3(1, 0.82, 0.62)).mul(0.34);
  const floorOn = step(0.88, hash(row.mul(3.7).add(bid)));
  const paneOn = step(mix(float(0.955), float(0.12), floorOn), hash(id.mul(1.7).add(bid).add(3.1)));
  // A lobby is lit as one, all of a building's together (by bay, dark strips cut through one room).
  const gid = id.mul(ground.mul(shop.oneMinus()).mul(isGlass.add(isPunch).add(isFlats)).min(1).oneMinus());
  const live = plain || params.has("nolive") ? null : liveWindows({ hash, id, bid, upper, isFlats, powered, fy, wx }), held = mix(paneOn, step(0.5, hash(gid.add(bid.mul(2.3)))), ground).mul(isPark.mul(0.7).oneMinus()).mul(powered);
  const litOn = (live ? held.mul(live.keep) : held).toVar();
  const cool = isGlass.mul(step(0.35, hash(bid.add(5.5))));
  const light = mix(mix(vec3(1, 0.78, 0.5), vec3(0.82, 0.9, 1), cool), vec3(1, 0.9, 0.76), ground.mul(shop).mul(0.6)).mul(hash(gid.mul(2.9).add(bid)).mul(0.5).add(0.75));
  // Close up, a lit window shows a room behind it (interior mapping, roomsBehind), fading to the even glow by 120 m
  // or once a pixel spans 20 cm up the wall, before its edges could crawl. (Along the wall a pixel grows huge at a
  // slant, where the room's side wall is what shows, so that isn't the test.)
  const roomOn = plain ? float(0).toVar() : smoothstep(0.08, 0.2, dY).oneMinus().mul(near);
  // By day the shops are open (every shop on a front of its own, nine in ten of the rest): the room behind the shopfront glass shows, lit by its own
  // lights under the street's reflection, so a shopping street doesn't read as shut; office and apartment lobbies
  // too, dimmer. Far off, an even warm tone.
  // A shop closed for the night, or a lobby with its main lights off, keeps a dim light on (security lights, the
  // fridges), so its glass isn't a black slab.
  const closedShop = ground.mul(max(shop, isGlass.add(isPunch).add(isFlats))).mul(litOn.oneMinus()).mul(powered).toVar();
  const openDay = ground.mul(max(shop.mul(max(planned, step(0.1, hash(tcol.mul(5.1).add(bid).add(8.8))))), shop.oneMinus().mul(isGlass.add(isPunch).add(isFlats)).mul(0.55))).mul(uNight.oneMinus()).mul(powered).toVar();
  // By day, through upper windows: the lit offices behind the glass (seven floors in ten, by tenant; not behind
  // blinds) and the rooms behind open windows, dimly, as the street sees them under the glass's reflection (less at
  // a slant, where the glass mirrors more: Schlick's term on the facade's normal). Within 70 m the room itself
  // (roomsBehind), farther an even glow that keeps lit floors a touch lighter than the rest.
  const dayUp = upper.mul(max(step(0.3, tenant).mul(blind.oneMinus()).mul(isFlats.oneMinus()).mul(isPark.oneMinus()).mul(louv.oneMinus()), opened))
    .mul(float(1).sub(f5)).mul(uNight.oneMinus()).mul(fade).mul(powered).toVar();
  // (Behind a blind or frosted film the room is only its light, dim through cloth.)
  const room = plain ? vec3(1)
    : mix(float(1), mix(vec3(0.5, 0.52, 0.5), vec3(0.2, 0.17, 0.12), blinds), covered).mul(through).mul(mix(roomsBehind({ p, n, bare: bare.toVar(), open: max(litOn.mul(uNight), openDay).clamp(0, 1), kind: kindAll, fid, f0, fw, dl, dr, inset: byDoor(DOORS.recess), depth: roomD.toVar(), u: u.toVar(), ym: ym.toVar(), sH: sH.toVar(), row: row.toVar(), bid: bid.toVar(), ground: ground.toVar(), shop: shop.toVar(), isHer, isFlats, isGlass, isPunch, isBrick, isPark, hb: hb.toVar(), band, span, hash, show: roomOn.mul(winR).mul(max(max(litOn, closedShop).mul(uNight), step(0.001, max(openDay, dayUp.mul(smoothstep(45, 70, dist).oneMinus()))))).toVar() }), vec3(0.8), covered));
  // A lit crown (FLAG.crown, towers of 60 m and up, articulate): a line of light round the top of the parapet, cool
  // white, pale blue or amber by building. Seen from across the city, so it isn't faded with the facade's detail;
  // instead it widens to at least a pixel and a half far off, dimmed to keep its brightness, so it can't break up.
  // Glass from afar: a little of the sky's light in the panes (the reflection of a bright sky and haze that the
  // scene's dim fill leaves out from a distance), more on faces toward the sun and more on some towers than others,
  // so curtain walls read as glass, not dark paint. By day; faint after dark. Drawn for the look.
  const sunXZ = vec2(uSun.x, uSun.z), toSun = dot(n.xz, sunXZ.div(max(sunXZ.length(), 0.01))).mul(0.25).add(0.75);
  const sheen = vec3(0.36, 0.41, 0.47).mul(winR).mul(afar).mul(max(isGlass, smoothstep(0.55, 0.85, gs))).mul(side).mul(upper)
    .mul(hash(bid.add(3.3)).pow(1.6).mul(0.16).add(0.015)).mul(toSun).mul(uNight.mul(0.85).oneMinus()).mul(SHEEN);
  const cw = max(float(0.35), dY.mul(1.5)), crownLine = span(top.sub(0.2).sub(cw), top.sub(0.2), p.y, dY.mul(0.5)).mul(crown).mul(side).mul(float(0.35).div(cw));
  const ch = hash(bid.add(9.7)), crownCol = mix(mix(vec3(0.9, 0.95, 1), vec3(0.45, 0.7, 1), step(0.6, ch)), vec3(1, 0.72, 0.4), step(0.8, ch));
  m.emissiveNode = light.mul(winR).mul(mix(vec3(0.016).mul(powered), room.mul(litOn.mul(mix(float(0.32), float(0.5), ground)).add(closedShop.mul(0.07))), fade))   // linear light: 0.1 already reads clearly
    .add(signCol.mul(sign).mul(0.1).add(inkCol.mul(letters).mul(0.7)).add(vec3(1, 0.8, 0.55).mul(door).mul(isHer).mul(0.1)).mul(fade).mul(side).mul(powered))
    .add(wallLit)
    .add(floodLit.mul(fade.mul(0.6).add(0.4)).mul(powered))
    .add(crownCol.mul(crownLine).mul(1.6).mul(powered))
    .add(live ? live.glow.mul(winR) : vec3(0))
    .mul(uNight)
    .add(vec3(1, 0.93, 0.82).mul(room).mul(winR).mul(openDay).mul(mix(float(DAY_SHOP()), float(DAY_SHOP() * 1.4), seeIn)))
    .add(vec3(0.92, 0.96, 1).mul(room).mul(winR).mul(dayUp).mul(mix(float(0.035), float(0.09), opened)))
    .add(sheen)
    .mul(lines.z.mul(0.85).oneMinus()).mul(paint.oneMinus()).add(paintColour().mul(paint.mul(NIGHT_GLOW)).mul(uNight));   // paint over a lit window hides it
  m.roughnessNode = mix(mix(mix(float(0.82), float(0.18), winR), float(0.5), sign), float(0.75), paint);
  if (photoWall) {
    const bare = winR.oneMinus().mul(sign.oneMinus()).mul(paint.oneMinus()).toVar(), s = photoWall.n.mul(bare).mul(0.8);
    m.roughnessNode = mix(m.roughnessNode, photoWall.rough.max(0.45), photoWall.k.mul(bare));
    const flat = m.normalNode ?? normalView;
    m.normalNode = flat.add(cameraViewMatrix.mul(vec4(vec3(n.z.negate(), 0, n.x).mul(s.x).add(vec3(0, 1, 0).mul(s.y)), 0)).xyz).normalize();
  }
  m.metalnessNode = mix(float(0.04), mix(mix(float(0.2), float(0.55), isGlass), float(0), max(max(seeIn, covered), max(max(blind, curtain).mul(0.7), opened))), winR).mul(paint.oneMinus()).mul(lines.z.oneMinus());
  m.roughnessNode = mix(m.roughnessNode, float(0.9), lines.z).sub(soaked.mul(0.3));
  // How much of this pixel is glass that mirrors the street, 0–1: panes on curtain walls (and on any wall whose
  // measured glass share is high) fully, other panes half, walls and signs not. The street's reflection (the lighting
  // work, render/probe.js reflectGlass) reads it; anything that changes which walls are glass should set it here.
  const glassShare = winR.mul(mix(float(0.5), float(1), max(isGlass, smoothstep(0.55, 0.85, gs)))).mul(sign.oneMinus()).mul(mix(float(1), float(0.3), seeIn)).max(slant.mul(winR)).mul(sign.oneMinus()).mul(opened.oneMinus()).mul(lines.z.oneMinus()).mul(paint.oneMinus()).toVar();
  m.userData.glassShare = glassShare; if (!plain) m.userData.glassNear = seeIn;
  // Glass beyond the street probe's reach (render/probe.js): each pane tilted a fraction of a degree its own way, and
  // curtain-wall panels bowed a little (pillowing), so reflections break at the mullions as real glazing does; and the
  // towers round it mirrored at a slant from a skyline drawn by rule (probe.js neighbours), seeded by this building.
  // The tilt goes once a pane is under about six pixels (it would sparkle), the skyline past 900–1,800 m.
  const tiltOK = smoothstep(0.12, 0.3, mix(fwidth(gU), fwidth(hU), isHer)).oneMinus().mul(upper).mul(fade);
  const ta = hp3.sub(0.5).mul(0.014).add(wx.sub(0.5).mul(0.03).mul(isGlass)), tb = hash(pid.mul(6.7).add(9.1)).sub(0.5).mul(0.01).add(wy.sub(0.5).mul(0.02).mul(isGlass));
  const bend = vec3(n.z.negate().mul(ta), tb, n.x.mul(ta)).mul(tiltOK).toVar();
  const cityW = winR.mul(seeIn.oneMinus()).mul(opened.oneMinus()).mul(smoothstep(900, 1800, dist).oneMinus()).toVar();
  if (EDGE) pinkEdge(m, { w: wallA, p, side, cur, base, top });
  return reflectGlass(m, glassShare, { bend, city: cityW, seed: bid, ground: base, near: seeIn, both: mix(float(1), mir.div(f5.mul(0.5).add(0.036)), seeIn) });
}

// ---- Roofs ----
// The 2022 aerial photo on the roofs (tools/cbd/roofphoto.mjs: roofphoto.webp, 0.5 m over the whole tile, alpha on
// roofs only; 1 m on the low tier), sampled at a roof fragment's own position, so no per-building attribute is
// needed. Loaded after the first flood (loadRoofPhoto); until then a blank stands in with the same type and filters,
// so swapping it in builds no new shader. CC BY-NC 4.0, © State of Queensland, like the ground photo.
const blankRoof = new THREE.DataTexture(new Uint8Array(4), 1, 1);
Object.assign(blankRoof, { colorSpace: THREE.SRGBColorSpace, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, flipY: false, needsUpdate: true });
const roofPhoto = texture(blankRoof);
const uRoofTile = uniform(new THREE.Vector4(1000, 1050, 1 / 2000, 1 / 2100));   // ox, oz, 1/width, 1/height (m)
const uRoofOn = uniform(0);
let roofLoad = null;
export function loadRoofPhoto(dir) {
  roofLoad ||= (async () => {
    // phones: 2 m (tools/cbd/phonemaps.mjs; 5.6 MB on the GPU against 22 MB at 1 m); ?fullmaps the 1 m copy, to compare
    const r = await fetch(dir + (quality !== "low" ? "roofphoto.webp" : params.has("fullmaps") ? "roofphoto-low.webp" : "roofphoto-2m.webp"));
    if (!r.ok) throw new Error(r.status);
    // Not premultiplied: the colours under alpha 0 spread past each roof, so mipmaps don't fade roofs into black.
    const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
    const tex = new THREE.Texture(bmp);
    Object.assign(tex, { colorSpace: THREE.SRGBColorSpace, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, flipY: false, anisotropy: 4, needsUpdate: true });
    roofPhoto.value = tex;
    uRoofOn.value = 1;
    // The LiDAR relief (tools/cbd/roofrelief.mjs), 2 m on phones. Linear, not colour.
    const rr = await fetch(dir + (quality !== "low" ? "roofrelief.webp" : "roofrelief-2m.webp"));
    if (rr.ok) {
      const rb = await createImageBitmap(await rr.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
      const rt = new THREE.Texture(rb);
      Object.assign(rt, { colorSpace: THREE.NoColorSpace, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, flipY: false, anisotropy: 4, needsUpdate: true });
      roofRelief.value = rt;
      uReliefOn.value = 1;
    }
  })().catch(e => { roofLoad = null; console.warn("roof photo not loaded:", e); });
  return roofLoad;
}

// What stands on the roofs, from the 2019 LiDAR at 0.5 m (tools/cbd/roofrelief.mjs; roofrelief.webp, 2 m on phones):
// RG the surface's normal (x, z), B its ambient occlusion, A its height above the drawn cap as 128 + 5 cm steps
// from −0.45 m (0 off the roofs it serves; never low on a roof, where the browser's premultiplying would spoil RGB). A blank (flat, open, no roof) until it loads, the same format, so swapping it in
// builds no new shader. roofLook samples it on flat roof caps only: the normal and occlusion light the photo as the
// roof's own relief (air-conditioning units, skylights, ducts, upstands, plant under 2.5 m: GEO_MIN, which isn't drawn
// as boxes), and near the camera the photo shifts by each point's height (parallax) and the surface is marched toward
// the sun or moon for small shadows. Plant 2.5 m and taller stays geometry (measuredPlant) and is flat in the relief.
const blankRelief = new THREE.DataTexture(new Uint8Array([128, 128, 255, 0]), 1, 1);
Object.assign(blankRelief, { colorSpace: THREE.NoColorSpace, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, flipY: false, needsUpdate: true });
const roofRelief = texture(blankRelief), uReliefOn = uniform(0);
const GEO_MIN = 2.5;                                   // as tools/cbd/roofrelief.mjs
// The relief's results, set in roofLook's branch (variables of the fragment shader) and read by the lighting.
const reliefVars = () => ({ n: vec3(0, 1, 0).toVar(), on: float(0).toVar(), sun: float(1).toVar(), ao: float(1).toVar() });
function useRelief(m, rv) {
  m.normalNode = mix(normalView, cameraViewMatrix.mul(vec4(rv.n, 0)).xyz, rv.on).normalize();
  m.aoNode = mix(float(1), rv.ao, rv.on);
  m.receivedShadowNode = Fn(([sh]) => sh.mul(mix(float(1), rv.sun, rv.on)));
}
// facade3 on roof faces (buildCity): x −2 on a roof cap or a shaped roof's upper faces (y: the building's main wall
// direction, rad), −1 on a parapet's coping; on plant boxes (style −2 measured, −3 made up) the box's centre (x, z,
// world m), its angle and 1 where it is a cooling tower with fans, with its half length and width in facade2.y, z.
const ROOF_CAP = -2, COPING = -1, PLANT = { measured: -2, made: -3 };
// Only roof caps and plant run it (If): the walls, most of the facade's pixels, skip the photo and the rules. So the
// derivatives are taken first (WGSL allows them only in uniform control flow), and the inputs made variables, so
// nothing first built inside the branch is used outside it.
function roofLook({ p: p0, n: n0, wall: w0, fa: fa0, fb: fb0, fc: fc0, style: s0, rv = null, near = false }) {
  return Fn(() => {
    const wd = wetDecode(w0), wetOn = wd.on.toVar();
    const p = p0.toVar(), n = n0.toVar(), wall = wd.wall.toVar(), fa = fa0.toVar(), fb = fb0.toVar(), fc = fc0.toVar(), style = s0.toVar();
    const plant = step(style, -1.5).toVar(), cap = step(fc.x, -1.5).mul(plant.oneMinus()).toVar();
    const uv = vec2(p.x.add(uRoofTile.x).mul(uRoofTile.z), p.z.add(uRoofTile.y).mul(uRoofTile.w)).toVar();
    const dUx = dFdx(uv).toVar(), dUy = dFdy(uv).toVar(), fw = fwidth(p).toVar();
    const out = wall.toVar();
    If(max(cap, plant).greaterThan(0.5), () => {
      const up = smoothstep(0.3, 0.55, n.y), side = smoothstep(0.2, 0.35, abs(n.y)).oneMinus();
      const madeUp = step(style, -2.5);
      const hash = x => { const q = fract(x.mul(0.1031)); const r = q.mul(q.add(33.33)); return fract(r.mul(r.add(r))); };
      // The relief: near the camera (under 450 m, the desktop's full facade) the photo is shifted by the height of what
      // stands at each point (damped steps of parallax, to 1.2 m: it stands up as the eye moves), then the normal and
      // occlusion are read there; within 900 m the small shadows march 8 m toward the light over the relief's heights
      // (each relative to its own roof's cap; a neighbour's tower is the shadow map's).
      const relOn = cap.mul(up).mul(uReliefOn).toVar(), uvR = uv.toVar();
      if (rv) {
        const rel = q => roofRelief.sample(vec2(q.x.add(uRoofTile.x).mul(uRoofTile.z), q.y.add(uRoofTile.y).mul(uRoofTile.w))).level(0).a;
        const relH = a => a.mul(255).sub(128).mul(0.05).sub(0.45).mul(step(127.5 / 255, a));   // 128 + 5 cm steps from −0.45 m; under 128 off the roof (0)
        if (near) {
          const dist = cameraPosition.sub(p).length(), pl = smoothstep(250, 450, dist).oneMinus().mul(relOn).toVar();
          const sh = smoothstep(700, 900, dist).oneMinus().mul(relOn).mul(step(0.02, uSun.y)).toVar();
          If(sh.greaterThan(0.001), () => {
            const xz = p.xz.toVar();
            // Parallax only to 1.2 m, each step taken half way: at a chimney's sharp side the full steps bounced between
            // its top and the roof beside it and drew a ring of photo round it.
            If(pl.greaterThan(0.001), () => {
              const V = p.sub(cameraPosition).normalize(), vy = min(V.y, -0.2);
              for (let k = 0; k < 4; k++) xz.assign(mix(xz, p.xz.add(V.xz.mul(clamp(relH(rel(xz)), -0.45, 1.2).div(vy)).mul(pl)), 0.5));
              uvR.assign(vec2(xz.x.add(uRoofTile.x).mul(uRoofTile.z), xz.y.add(uRoofTile.y).mul(uRoofTile.w)));
            });
            const L = uSun, horiz = L.xz.normalize(), tanE = L.y.div(max(L.xz.length(), 0.05)), h0 = relH(rel(xz)).add(0.12);
            const occ = float(0).toVar();
            for (const sd of [0.5, 1, 1.6, 2.4, 3.4, 4.6, 6, 8]) occ.assign(max(occ, smoothstep(-0.05, 0.25, relH(rel(xz.add(horiz.mul(sd)))).sub(h0.add(tanE.mul(sd))))));
            rv.sun.assign(mix(float(1), occ.oneMinus(), sh));
          });
        }
        const rr = roofRelief.sample(uvR).grad(dUx, dUy);
        const on = relOn.mul(smoothstep(100 / 255, 128 / 255, rr.a));
        const nx = rr.r.mul(2).sub(1), nz = rr.g.mul(2).sub(1);
        rv.n.assign(vec3(nx, max(float(1).sub(nx.mul(nx)).sub(nz.mul(nz)), 0.02).sqrt(), nz).normalize());
        rv.ao.assign(rr.b);
        rv.on.assign(on);
      }
      const ph = roofPhoto.sample(uvR).grad(dUx, dUy);
      // Pale membranes picked up the sky in the photo: take the blue cast out, as roofColour does for the survey colours.
      const pl = dot(ph.rgb, vec3(0.3, 0.59, 0.11)), cool = clamp(ph.b.sub(ph.r.add(ph.g).mul(0.5)).mul(8), 0, 0.7);
      // Where a tower stood over it the photo is all but black: that is the shade of one winter noon, not the roof, so a plain grey there.
      const photo = mix(mix(ph.rgb, vec3(pl), cool), vec3(0.17, 0.165, 0.155), smoothstep(0.012, 0.06, pl).oneMinus().mul(0.8));
      const share = smoothstep(0.3, 0.7, ph.a).mul(up).mul(max(cap, plant.mul(madeUp.oneMinus()))).mul(uRoofOn);
      // A roof the photo can't serve: sheets of membrane with lapped seams every 1.8 m, or ribbed metal decking (one roof
      // in three), along the building's main wall, and a broad patchy tone (weathering, repairs). Each fades to its
      // average before it is a few pixels across (pixel sizes from fw, the world position's).
      const dist = cameraPosition.sub(p).length();
      const ang = fc.y, ca = cos(ang), sa = sin(ang), aca = abs(ca), asa = abs(sa);
      const ra = p.x.mul(ca).add(p.z.mul(sa)), rb = p.z.mul(ca).sub(p.x.mul(sa));
      const bid = floor(fa.x.mul(10).add(0.5)).mul(13).add(floor(fa.y.mul(10).add(0.5)).mul(7));
      const metal = step(0.67, hash(bid.add(41.3)));
      const sq = rb.div(1.8), fwSq = aca.mul(fw.z).add(asa.mul(fw.x)).div(1.8);
      const seam = smoothstep(0.03, 0.07, fract(sq)).oneMinus().mul(smoothstep(0.08, 0.2, fwSq).oneMinus());
      const rq = ra.div(0.32), fwRq = aca.mul(fw.x).add(asa.mul(fw.z)).div(0.32);
      const rib = smoothstep(0.35, 0.5, abs(fract(rq).sub(0.5))).mul(smoothstep(0.12, 0.3, fwRq).oneMinus());
      const cellV = (sc, o) => { const q = p.xz.div(sc).add(o), i = floor(q), f = fract(q), u = f.mul(f).mul(f.mul(-2).add(3));
        const h = (dx, dy) => hash(i.x.add(dx).mul(127.1).add(i.y.add(dy).mul(311.7)).add(bid));
        return mix(mix(h(0, 0), h(1, 0), u.x), mix(h(0, 1), h(1, 1), u.x), u.y); };
      const ruleOn = cap.mul(up).mul(share.oneMinus()).mul(smoothstep(500, 900, dist).oneMinus());
      const patch = cellV(7, 0.37).mul(0.7).add(cellV(2.3, 5.1).mul(0.3)).sub(0.5).mul(0.16).add(1);
      const rule = mix(float(1).sub(seam.mul(0.06)).add(seam.mul(0.05).mul(step(0.5, fract(sq.mul(0.5))))), float(1).sub(rib.mul(0.14)), metal).mul(patch);
      const c = mix(wall, photo, share).mul(mix(float(1), rule, ruleOn)).toVar();
      if (rv) c.mulAssign(mix(float(1), rv.ao, rv.on.mul(0.75)));
      // Plant: louvred sides (slats every 0.14 m, a frame post every 1.8 m, a pale capping), and on cooling towers' tops a
      // grid of fans about 3 m apart: a dark opening behind a guard with blades and a hub, in a pale rim.
      If(plant.greaterThan(0.5), () => {
        const sl = p.y.div(0.14), dSl = fw.y.div(0.14), slat = smoothstep(0.55, 0.7, fract(sl)).mul(smoothstep(0.2, 0.45, dSl).oneMinus());
        const uu = dot(p.xz, vec2(n.z.negate(), n.x)).div(1.8), fwU = abs(n.z).mul(fw.x).add(abs(n.x).mul(fw.z)).div(1.8);
        const post = smoothstep(0.03, 0.06, abs(fract(uu).sub(0.5)).mul(-1).add(0.5)).oneMinus().mul(smoothstep(0.1, 0.3, fwU).oneMinus());
        const capBand = smoothstep(0.12, 0.16, fa.y.sub(p.y)).oneMinus();
        // A measured box's sides in the photo's colour round it (its top, as the photo shows it, averaged over about
        // 8 m by a coarse mipmap), a shade darker than its top: a box in one flat grey read as a cube dropped on.
        const under = roofPhoto.sample(vec2(fc.x.add(uRoofTile.x).mul(uRoofTile.z), fc.y.add(uRoofTile.y).mul(uRoofTile.w))).level(4);
        const sideCol = mix(under.rgb, vec3(dot(under.rgb, vec3(0.3, 0.59, 0.11))), 0.35).mul(0.82);
        c.assign(mix(c, sideCol, side.mul(smoothstep(0.3, 0.7, under.a)).mul(madeUp.oneMinus()).mul(uRoofOn)));
        const louvre = float(1).sub(slat.mul(0.32)).sub(smoothstep(0.2, 0.45, dSl).mul(0.1)).sub(post.mul(0.25)).add(capBand.mul(0.18));
        c.mulAssign(mix(float(1), louvre, side));
        const fanOn = step(0.5, fc.w).mul(up).mul(share.oneMinus());
        If(fanOn.greaterThan(0.01), () => {
          const hu = fb.y, hv = fb.z, dx = p.x.sub(fc.x), dz = p.z.sub(fc.y), fa_ = fc.z, cf = cos(fa_), sf = sin(fa_);
          const lx = dx.mul(cf).add(dz.mul(sf)), lz = dz.mul(cf).sub(dx.mul(sf));
          const nxF = max(floor(hu.mul(2).div(3)), 1), nzF = max(floor(hv.mul(2).div(3)), 1), cw = hu.mul(2).div(nxF), cd = hv.mul(2).div(nzF);
          const ix = clamp(floor(lx.add(hu).div(cw)), 0, nxF.sub(1)), iz = clamp(floor(lz.add(hv).div(cd)), 0, nzF.sub(1));
          const fx = lx.add(hu).sub(ix.add(0.5).mul(cw)), fz = lz.add(hv).sub(iz.add(0.5).mul(cd)), r = vec2(fx, fz).length();
          const R = min(cw, cd).mul(0.4), dR = max(fw.x.add(fw.z).mul(0.7), 0.005);
          const hole = smoothstep(R.sub(dR), R, r).oneMinus(), rim = smoothstep(R.add(0.12), R.add(0.12).add(dR), r).oneMinus().sub(hole);
          const hub = smoothstep(R.mul(0.22).sub(dR), R.mul(0.22), r).oneMinus();
          const blades = sin(atan(fz, fx).mul(5).add(hash(ix.add(iz.mul(7)).add(bid)).mul(6.28))).mul(0.5).add(0.5).mul(smoothstep(0.02, 0.06, dR).oneMinus());
          const fan = vec3(0.1, 0.105, 0.11).add(vec3(0.12).mul(blades)).mul(max(hole.sub(hub), 0)).add(vec3(0.42).mul(hub));
          const fo = fanOn.mul(smoothstep(0.03, 0.12, dR).oneMinus());
          c.assign(mix(c, fan, hole.mul(fo)).mul(rim.mul(0.18).mul(fo).add(1)));
        });
      });
      out.assign(c);
    });
    // Water at the door (paintCity): pink over the roof as drawn, photo and all.
    return wetPink(mapTone(out), wetOn);
  })();
}

// The light's direction (toward the sun, or the moon after dark), from the scene's shadow-casting directional
// light, read each frame: the window reveals' sun and shadow (windowDepth).
let sunLight = null;
const uSun = uniform(new THREE.Vector3(0, 1, 0)).onRenderUpdate(() => {
  if (!sunLight || !sunLight.parent) { sunLight = null; scene.traverse(o => { if (!sunLight && o.isDirectionalLight && o.castShadow) sunLight = o; }); }
  if (!sunLight) return undefined;
  return uSun.value.copy(sunLight.position).sub(sunLight.target.position).normalize();
});

// Window depth, by parallax: the glass stands back from the wall's face by d (curtain walls 7 cm, flats 12, punched
// windows 18, brick 22, old buildings 25, car-park decks 30; shopfronts and lobbies 6, nearly flush in their
// aluminium frames, so at a slant the jambs don't hide the shop), so a view ray entering an opening meets the glass
// d further in, displaced along the wall by d × its slant. Where that point falls outside the
// opening, the ray has met one of the opening's sides first: a jamb (on the far side), the head (looking up) or the
// sill (looking down). Every window pattern in facadeMaterial is a band across the wall times a band up it, so the
// test is the two bands shifted (U along the wall, Y up it, each a mix over the window kinds by where the pixel is).
// Light: a jamb facing the sun is lit, the far one shaded, the head dark and the sill pale; the head and jambs shade
// the glass when the sun is on the wall (the glass point traced back toward the sun must leave through the opening),
// and a sill 6 cm proud (old buildings' ledges 12) casts a shadow on the wall below. Drawn for the look, at no
// building's real depth. → vec4(share of the opening that is glass seen, the reveal's shade, the shade on the glass,
// the sill's shadow), (1, 1, 1, 0) where `show` is 0.
function windowDepth(o) {   // (shopfronts' panes are laid out as in facadeMaterial: `panes`)
  const { band, span } = o;
  return Fn(() => {
    const k = {};
    for (const key of ["fy", "ym", "sH", "upper", "ground", "shop", "isGlass", "isPunch", "isBrick", "isHer", "isFlats", "isPark", "gU", "dGU", "bayW",
      "winW", "winTop", "winH", "e", "hU", "hb", "hw", "dH", "sill", "head", "dY", "bU", "dBU", "dF", "xf", "headY", "sillY", "dl", "dr", "fw", "paneW", "hasT", "show"]) k[key] = o[key].toVar();
    const V = o.p.sub(cameraPosition).normalize().toVar(), nx = o.n.x.toVar(), nz = o.n.z.toVar();
    const out = vec4(1, 1, 1, 0).toVar();
    If(k.show.greaterThan(0.002), () => {
      const notShop = k.shop.oneMinus(), gr = k.ground;
      const wb = k.upper.mul(k.isHer.oneMinus()).add(gr.mul(notShop).mul(k.isBrick.add(k.isPark)));
      const wh = k.isHer.mul(k.upper.add(gr.mul(notShop))), ws = gr.mul(k.shop), wl = gr.mul(notShop).mul(k.isGlass.add(k.isPunch).add(k.isFlats));
      const inDoor = span(k.dl, k.dr, k.xf, float(0.02)).toVar();
      const seg = (x, a, b) => { const w = b.sub(a), q = max(floor(w.div(k.paneW).add(0.5)), 1), pw = w.div(q); return span(float(0.035), pw.sub(0.035), fract(clamp(x.sub(a).div(pw), 0, q.sub(1e-3))).mul(pw), k.dH).mul(step(a, x)).mul(step(x, b)); };
      const shopU = x => max(seg(x, float(PIER), k.dl).add(seg(x, k.dr, k.fw.sub(PIER))), inDoor);
      const shopY = y => max(span(k.sillY, k.headY, y, k.dY).mul(span(float(TRANSOM - 0.03), float(TRANSOM + 0.03), y, k.dY).mul(k.hasT).oneMinus()), inDoor);
      const U = s => band(k.winW.mul(-0.5).add(0.5), k.winW.mul(0.5).add(0.5), fract(k.gU.add(s.div(k.bayW))), k.dGU, k.e).mul(wb)
        .add(smoothstep(k.hw, k.hw.add(k.dH), abs(fract(k.hU.add(s.div(k.hb))).sub(0.5).mul(k.hb))).oneMinus().mul(wh))
        .add(shopU(k.xf.add(s)).mul(ws))
        .add(band(0.03, 0.97, fract(k.bU.add(s.div(2.4))), k.dBU).mul(wl));
      const Y = s => { const f = k.fy.add(s.div(k.sH));
        return band(k.winTop.sub(k.winH), k.winTop, f, k.dF, k.e).mul(wb).add(span(k.sill, k.head, k.ym.add(s), k.dY).mul(wh))
          .add(shopY(k.ym.add(s)).mul(ws)).add(band(0.03, 0.9, f, k.dF).mul(wl)); };
      const d = wb.mul(k.isGlass.mul(0.07).add(k.isPunch.mul(0.18)).add(k.isBrick.mul(0.22)).add(k.isFlats.mul(0.12)).add(k.isPark.mul(0.3)))
        .add(wh.mul(0.25)).add(ws.mul(0.06)).add(wl.mul(0.06));
      // The view ray in the wall's frame: along it (u), up, and into the wall.
      const vu = V.x.mul(nz.negate()).add(V.z.mul(nx)), vy = V.y, vz = max(V.x.mul(nx).add(V.z.mul(nz)).negate(), 0.18);
      const su = clamp(vu.div(vz).mul(d), -1, 1), sy = clamp(vy.div(vz).mul(d), -1, 1);
      const inU = U(su), glass = inU.mul(Y(sy));
      // The light in the same frame; `sunOn` where it falls on this wall by day.
      const L = uSun, lu = L.x.mul(nz.negate()).add(L.z.mul(nx)), ly = L.y, lz = L.x.mul(nx).add(L.z.mul(nz));
      const sunOn = smoothstep(0.02, 0.15, lz).mul(uNight.oneMinus()), kz = max(lz, 0.08);
      const jamb = mix(float(0.58), float(0.95), step(0, vu.mul(lu).negate()).mul(sunOn));
      const rev = mix(jamb, mix(float(0.95), float(0.45), step(0, vy)), inU);
      const tu = clamp(lu.div(kz), -4, 4), tv = clamp(ly.div(kz), -4, 4);
      const lit = U(su.add(tu.mul(d))).mul(Y(sy.add(tv.mul(d))));
      const pr = mix(float(0.06), float(0.12), k.isHer), sillOn = k.upper.mul(k.isPunch.add(k.isBrick).add(k.isHer));
      const below = Y(max(tv, 0).mul(pr)).mul(Y(float(0)).oneMinus()).mul(U(tu.mul(pr)));
      out.assign(vec4(mix(float(1), glass, k.show), mix(float(1), rev, k.show), mix(float(1), float(0.55), lit.oneMinus().mul(sunOn).mul(k.show)),
        below.mul(sillOn).mul(sunOn).mul(k.show)));
    });
    return out;
  })();
}

// Wall grain by material, close up: a multiplier on the wall's colour, about 1 on average, each feature fading to
// nothing before it is a few pixels across (`px`: a pixel's size on the wall, m), and all of it by 90 m. Stone:
// each ashlar block its own tone. Brick: each brick, now and then a darker one. Render (old buildings neither stone
// nor brick, and flats): blotches of patching and a fine mottle. Concrete (punched offices, plain walls, car parks):
// precast panels two bays wide and a storey high with dark joints, board marks on car parks and plain walls, and a
// stain under each sill. Curtain walls: the spandrels as cladding panels with joints. Every wall: a broad unevenness
// and soot streaks running down a few metres from the parapet. For the look, not any building's real surface.
function wallGrain(o) {
  const { hash, band } = o;
  return Fn(() => {
    const k = {};
    for (const key of ["u", "yb", "ym", "fy", "sH", "row", "yt", "bid", "gU", "bayW", "winTop", "winH", "winW", "upper", "ground", "shop", "isGlass",
      "isPunch", "isBrick", "isHer", "isFlats", "isPark", "ashlar", "coursing", "ac", "jx", "bc", "dist", "px"]) k[key] = o[key].toVar();
    const out = float(1).toVar();
    If(k.dist.lessThan(90), () => {
      const px = k.px, vis = size => smoothstep(px.mul(2), px.mul(5), float(size));   // a feature of this size shows
      const vn = (x, y) => {                                                       // value noise, 0–1
        const ix = floor(x), iy = floor(y), fx = fract(x), fy = fract(y), sx = fx.mul(fx).mul(fx.mul(-2).add(3)), sy = fy.mul(fy).mul(fy.mul(-2).add(3));
        const h = (a, b) => hash(ix.add(a).add(iy.add(b).mul(57.13)).add(k.bid.mul(0.37)));
        return mix(mix(h(0, 0), h(1, 0), sx), mix(h(0, 1), h(1, 1), sx), sy);
      };
      const u = k.u, y = k.yb;
      const stone = k.ashlar, brick = max(k.coursing, k.isBrick), conc = k.isPunch.add(k.isPark).mul(k.isHer.oneMinus());
      const render = k.isHer.mul(stone.oneMinus()).mul(brick.oneMinus()).add(k.isFlats), clad = k.isGlass;
      let g = vn(u.div(4.5), y.div(3.5)).sub(0.5).mul(0.07).mul(vis(2));
      // Soot from the parapet: streaks 0.3–1 m wide, strongest at the top and gone 5 m down.
      g = g.sub(vn(u.div(0.7), float(3.7)).mul(smoothstep(0, 5, k.yt).oneMinus()).mul(step(0, k.yt)).mul(0.1).mul(vis(0.4)));
      // Stone blocks and bricks, each their own tone.
      const block = hash(floor(k.ac).mul(17.3).add(floor(u.div(0.95).add(floor(k.ac).mul(0.5)))).add(k.bid));
      g = g.add(block.sub(0.5).mul(0.11).mul(stone).mul(vis(0.4)));
      const course = floor(k.bc), bk = hash(course.mul(131.7).add(floor(u.div(0.23).add(course.mul(0.5)))).add(k.bid.mul(1.3)));
      g = g.add(bk.sub(0.5).mul(0.13).sub(step(0.93, bk).mul(0.1)).mul(brick).mul(vis(0.09)));
      // Render: patches a little lighter where it was made good, and a fine mottle.
      g = g.add(smoothstep(0.6, 0.64, vn(u.div(1.7), y.div(1.3))).mul(0.045).add(vn(u.div(0.3), y.div(0.3)).sub(0.5).mul(0.05).mul(vis(0.12))).mul(render).mul(vis(0.5)));
      // Concrete: panels two bays by a storey, each its own tone, with dark joints; board marks; stains under sills.
      const pU = k.u.div(k.bayW.mul(2)), pan = hash(floor(pU).mul(7.7).add(k.row.mul(19.1)).add(k.bid));
      const pJ = max(smoothstep(0.012, 0.025, k.ym).oneMinus(), smoothstep(0.008, 0.02, fract(pU).sub(0.5).abs().sub(0.5).negate().mul(k.bayW.mul(2))).oneMinus());
      g = g.add(pan.sub(0.5).mul(0.06).sub(pJ.mul(0.18).mul(vis(0.05))).mul(conc).mul(vis(1)));
      const board = vn(u.div(2.5), y.div(0.15)).sub(0.5).mul(0.06).sub(smoothstep(0.02, 0.05, fract(y.div(0.15))).oneMinus().mul(0.03));
      g = g.add(board.mul(k.isPark).mul(vis(0.15)));
      const sillAt = k.winTop.sub(k.winH), under = sillAt.sub(k.fy).mul(k.sH);   // metres under this storey's sill
      const col = band(k.winW.mul(-0.5).add(0.5), k.winW.mul(0.5).add(0.5), fract(k.gU), px.div(k.bayW), 0.02);
      const stain = vn(u.div(0.18), k.row.mul(3.3)).mul(smoothstep(0, 1.4, under).oneMinus()).mul(step(0, under)).mul(col).mul(k.upper);
      g = g.sub(stain.mul(0.14).mul(k.isPunch.add(k.isBrick).mul(k.isHer.oneMinus())).mul(vis(0.15)));
      // Cladding on curtain walls: panels a bay by a storey, joints at the floor line and half way up the spandrel.
      const cJ = max(smoothstep(0.01, 0.02, k.ym).oneMinus(), smoothstep(0.01, 0.025, abs(k.ym.sub(k.sH.mul(k.winTop.sub(k.winH).mul(0.5))))).oneMinus());
      g = g.add(hash(floor(k.gU).mul(3.3).add(k.row.mul(11.7)).add(k.bid)).sub(0.5).mul(0.05).sub(cJ.mul(0.15).mul(vis(0.03))).mul(clad).mul(vis(0.8)));
      out.assign(float(1).add(g.mul(smoothstep(60, 90, k.dist).oneMinus())));
    });
    return out;
  })();
}

// The letters of a shop's name on its fascia, 0–1, from the name atlas (nameAtlas): three names to a cell, one in
// each colour channel. Sampled only on named fascias, with gradients taken outside the branch (`dx`, `dy`: the
// derivatives of x and y), so mipmapping holds across the cells' edges.
function signName(o) {
  const { tex, cols, rows } = o.names;
  return Fn(() => {
    const has = o.has.toVar(), x = o.x.toVar(), y = o.y.toVar(), idx = o.idx.toVar();
    const dx = o.dx.div(vec2(cols, rows)).toVar(), dy = o.dy.div(vec2(cols, rows)).toVar();
    const out = float(0).toVar();
    If(has.greaterThan(0.5), () => {
      const layer = mod(idx, 3), cell = floor(idx.div(3).add(0.01)), c = mod(cell, cols), r = floor(cell.div(cols).add(0.001));
      const uv = vec2(c.add(clamp(x, 0, 1)).div(cols), float(1).sub(r.add(1).sub(clamp(y, 0, 1)).div(rows)));
      const t = texture(tex, uv).grad(dx, dy);
      const m = dot(t.rgb, vec3(step(layer, 0.5), step(0.5, layer).mul(step(layer, 1.5)), step(1.5, layer)));
      out.assign(m.mul(step(0, x)).mul(step(x, 1)).mul(step(0, y)).mul(step(y, 1)));
    });
    return out;
  })();
}

// A shop's entrance, set back from the wall's face by its kind (shopfronts.js DOORS): the view ray is traced into the
// recess, and meets its sides, its floor (a mat before the door), its ceiling, or the doors themselves: framed leaves with
// pull handles, a kick rail and a transom; the glass in them is left to the room behind (roomsBehind, whose rays run on
// along the same line). Kind 2 stands open, its leaves slid to the sides. → vec4(colour, how much of the pixel is one of
// these solid parts). Nobody's real door: made up from the shop's kind and width.
function doorway(o) {
  const { span } = o;
  return Fn(() => {
    const V = o.p.sub(cameraPosition).normalize().toVar(), pix = max(length(fwidth(V)), 1e-4).toVar(), d0 = o.p.sub(cameraPosition).length().toVar();
    const nx = o.n.x.toVar(), nz = o.n.z.toVar(), x = o.xf.sub(o.dl).toVar(), W = o.dr.sub(o.dl).toVar(), y = o.ym.toVar(), H = o.headY.toVar(), ty = o.type.toVar(), hasT = o.hasT.toVar();
    const frame = o.frame.toVar(), seed = o.seed.toVar(), show = o.show.toVar(), out = vec4(0).toVar();
    If(show.greaterThan(0.01), () => {
      const du = V.x.mul(nz.negate()).add(V.z.mul(nx)).toVar(), dy = V.y.toVar(), dz = max(V.x.mul(nx).add(V.z.mul(nz)).negate(), 0.02).toVar();
      const R = mix(mix(float(DOORS.recess[0]), float(DOORS.recess[1]), step(0.5, ty)), mix(float(DOORS.recess[2]), float(DOORS.recess[3]), step(2.5, ty)), step(1.5, ty)).toVar();
      const tz = R.div(dz), sx = step(0, du), sy = step(0, dy);
      const tx = sx.mul(W).sub(x).div(du.add(sx.mul(2e-4).sub(1e-4))), tv = sy.mul(H).sub(y).div(dy.add(sy.mul(2e-4).sub(1e-4)));
      const t = min(tz, min(tx, tv)).toVar(), a = max(pix.mul(d0.add(t)).mul(1.2), 0.003).toVar();
      const hx = x.add(du.mul(t)).toVar(), hy = y.add(dy.mul(t)).toVar(), hz = dz.mul(t).toVar(), deep = clamp(hz.div(1.1), 0, 1).toVar();
      const onBack = step(tz, min(tx, tv).add(1e-4)).toVar(), onFlat = step(tv, tx).mul(onBack.oneMinus()).toVar();
      // The recess: sides in the frame's colour with a pale reveal, a pale ceiling with a downlight, a floor of tile
      // and, before the door, a dark mat.
      const lit = mix(float(0.92), float(0.5), deep);
      const mat = span(float(0.12), W.sub(0.12), hx, a).mul(span(R.sub(0.75).max(0.06), R.sub(0.04), hz, a)).mul(step(0.3, R));
      const flo = mix(vec3(0.3, 0.29, 0.27), vec3(0.045, 0.045, 0.05), mat).mul(lit);
      const lamp = smoothstep(0.07, a.add(0.07), vec2(hx.sub(W.mul(0.5)), hz.sub(R.mul(0.5))).length()).oneMinus().mul(step(0.3, R));
      const ceil = mix(vec3(0.62, 0.6, 0.56).mul(lit), vec3(1, 0.94, 0.82), lamp);
      const wallS = mix(frame, vec3(0.5, 0.48, 0.45), 0.3).mul(lit);
      const shell = mix(wallS, mix(flo, ceil, sy), onFlat);
      // The doors, on the plane R in. A leaf's own coordinate runs from its hinge (0) to its meeting edge (lw).
      const two = step(0.5, ty).mul(step(ty, 1.5)).toVar(), open = step(1.5, ty).mul(step(ty, 2.5)).toVar(), wood = step(2.5, ty).toVar();
      const doorH = mix(H, min(H, float(TRANSOM)), hasT).toVar();
      const side = step(hx, W.mul(0.5)), fromEdge = min(hx, W.sub(hx)).toVar();
      const lw = mix(mix(W, W.mul(0.5), two), float(0.62), open).toVar();
      const lx = mix(mix(hx, W.sub(hx), step(0.5, seed)), fromEdge, max(two, open)).toVar();   // single doors hang either way
      const stile = mix(float(0.06), float(0.11), wood).toVar();
      const leaf = step(lx, lw).toVar(), up = step(hy, doorH).toVar();
      const rim = max(max(smoothstep(stile, stile.add(a), lx).oneMinus(), smoothstep(lw.sub(stile).sub(a), lw.sub(stile), lx)),
        max(smoothstep(stile.mul(1.8), stile.mul(1.8).add(a), hy).oneMinus(), smoothstep(doorH.sub(stile).sub(a), doorH.sub(stile), hy)));
      const mid = span(float(0.92), float(1.02), hy, a).mul(wood), panel = smoothstep(0.92, a.add(0.92), hy).oneMinus().mul(wood);
      const seam = span(lw.sub(0.006), lw.add(0.02), lx, max(a, 0.004)).mul(max(two, step(0.5, lw.sub(W).abs().negate())));   // the gap where two leaves meet
      const head = max(span(doorH.sub(0.03), doorH.add(0.05), hy, a), smoothstep(H.sub(0.06), H.sub(0.06).add(a), hy)).mul(hasT);   // the transom's bars
      const solid = max(max(max(rim, mid), panel).mul(leaf).mul(up), head).toVar();
      const groove = panel.mul(span(float(0.13), float(0.16), lx, a).add(span(lw.sub(0.16), lw.sub(0.13), lx, a)).add(span(float(0.24), float(0.27), hy, a)).add(span(float(0.84), float(0.87), hy, a)).min(1));
      const dc = mix(frame, frame.mul(0.55), max(seam.mul(up), groove)).mul(mix(float(1), float(0.72), smoothstep(0, 1.05, R)));
      // Pull handles: a bright vertical bar near the meeting edge; and a small card on the glass beside it.
      const hw = lw.sub(stile).sub(0.05), pull = span(hw.sub(0.014), hw.add(0.014), lx, a).mul(span(float(0.85), float(1.45), hy, a)).mul(open.oneMinus()).mul(leaf);
      const card = span(hw.sub(0.3), hw.sub(0.12), lx, a).mul(span(float(1.42), float(1.66), hy, a)).mul(leaf).mul(open.oneMinus()).mul(step(hx, W.mul(mix(float(1), float(0.5), two)))).mul(step(0.55, fract(seed.mul(7.3))));
      const lines = span(float(0.3), float(0.62), fract(hy.div(0.035)), a.div(0.035)).mul(span(hw.sub(0.28), hw.sub(0.15), lx, a)).mul(smoothstep(0.006, 0.02, a).oneMinus()).mul(0.6);
      const back = mix(mix(dc, mix(vec3(0.82, 0.81, 0.78), vec3(0.12), lines), card), vec3(0.62, 0.63, 0.64), pull);
      const mBack = max(max(solid, card), pull);
      out.assign(vec4(mix(shell, back, onBack), mix(float(1), mBack, onBack).mul(show)));
    });
    return out;
  })();
}

// The room behind a lit window, by interior mapping: no geometry, the view ray is traced through a box behind the
// glass and the face it meets is shaded. Rooms are cells along the wall (offices 4.8–6.4 m, flats 6 m, a shop its front's width,
// a lobby 9.6 m), a storey high and 5–12 m deep, each its own by a hash: lit ceilings (office panels on a 2.4 m grid,
// a pendant in homes), paler walls near the ceiling, a darker floor deeper in, and in front of the back wall what
// stands in a room: desks with a monitor's glow, a sofa back, a lobby's reception desk; now and then a person; blinds
// part-drawn in offices and curtains in homes, on the glass. Shops are furnished by their kind (shopRoom). A
// brightness multiplier on the window's own light (about 1 on average, so it fades into the even glow without a
// step). For the look only.
const DAY_SHOP = () => quality === "low" ? 0.16 : 0.2;   // how bright an open shop's interior shows by day (linear emissive; the low tier's flat glow as before)
const DESK = C("#3a3631");
function roomsBehind(o) {
  const { p, n, ym, sH, row, bid, ground, shop, isHer, isFlats, isGlass, isPunch, isBrick, isPark, hb, band, span, hash, show } = o;
  return Fn(() => {
    const v3 = c => vec3(c.r, c.g, c.b);
    // Everything taken from outside the branch is fixed here first, and the size of a pixel (radians), since
    // derivatives can't be taken inside it.
    const V = p.sub(cameraPosition).normalize().toVar(), pix = max(length(fwidth(V)), 1e-4).toVar(), d0 = p.sub(cameraPosition).length().toVar();
    const u = o.u.toVar(), y0in = ym.toVar(), sHv = sH.toVar(), rowV = row.toVar(), bidV = bid.toVar(), gr = ground.toVar(), sp = shop.toVar();
    const her = isHer.toVar(), fl = isFlats.toVar(), gl = isGlass.toVar(), pu = isPunch.toVar(), br = isBrick.toVar(), pk = isPark.toVar(), hbv = hb.toVar();
    const nx = n.x.toVar(), nz = n.z.toVar(), kindIn = o.kind.toVar(), openIn = step(0.3, o.open).toVar(), dB = o.depth.toVar(), fid = o.fid.toVar(), f0 = o.f0.toVar(), fw = o.fw.toVar(), dl = o.dl.toVar(), dr = o.dr.toVar(), inset = o.inset.toVar(), bare = o.bare.toVar();
    const out = vec3(1).toVar(), showV = show.toVar();
    If(showV.greaterThan(0.002), () => {
      const dx = V.x.mul(nz.negate()).add(V.z.mul(nx)).toVar(), dy = V.y.toVar(), dz = max(V.x.mul(nx).add(V.z.mul(nz)).negate(), 0.02).toVar();
      const kShop = gr.mul(sp).toVar(), kHome = max(fl, her).mul(gr.oneMinus()).toVar(), kOffice = kHome.oneMinus().toVar(), lobby = gr.mul(sp.oneMinus()).toVar();
      const upW = gl.mul(4.8).add(pu.mul(6.4)).add(br.mul(5.2)).add(her.mul(hbv.mul(2))).add(fl.mul(6)).add(pk.mul(8));
      const W = max(mix(upW, mix(float(9.6), fw, sp), gr), 3).toVar();      // plain walls (no style) get 3 m: no NaN
      const cell = mix(floor(u.div(W)), fid, kShop).toVar(), x0 = mix(u.sub(cell.mul(W)), u.sub(f0), kShop).toVar();   // a shop's room is its front's width
      const rid = cell.mul(17.3).add(rowV.mul(31.7)).add(bidV).toVar();
      const h1 = hash(rid).toVar(), h2 = hash(rid.add(41.3)).toVar(), h3 = hash(rid.mul(1.37).add(7.9)).toVar(), h4 = hash(rid.mul(2.11).add(3.3)).toVar();
      const H = sHv.mul(0.96).toVar(), y0 = min(y0in, H.sub(0.02)).toVar();
      // No deeper than the building behind this wall (less a back wall's thickness), where shopAttrs measured it: a
      // kiosk shows a kiosk, not a hall.
      const D0 = mix(mix(float(8).add(h2.mul(4)), float(5).add(h2.mul(2)), kHome), mix(float(9), float(8).add(h2.mul(4)), sp), gr);
      const D = mix(D0, clamp(dB.sub(0.3), 1.2, D0), step(0.25, dB)).toVar();
      // The ray from the glass (x0, y0, 0) into the box [0, W] × [0, H] × [0, D].
      const sx = step(0, dx), sy = step(0, dy).toVar();
      const tx = min(sx.mul(W).sub(x0).div(dx.add(sx.mul(2e-4).sub(1e-4))), 60);
      const ty = min(sy.mul(H).sub(y0).div(dy.add(sy.mul(2e-4).sub(1e-4))), 60);
      const tz = min(D.div(dz), 60);
      const tw = min(tx, tz), t = min(tw, ty).toVar();
      const hx = x0.add(dx.mul(t)).toVar(), hy = y0.add(dy.mul(t)).toVar(), hz = dz.mul(t).toVar();
      // A pixel's width (m) at the hit point, at a slant: the width every edge inside the room is softened by.
      const aa = max(pix.mul(d0.add(t)).mul(1.5), 0.004).toVar();
      const soft = (d, a) => smoothstep(a.negate(), a, d);
      const onY = soft(tw.sub(ty), aa.mul(4)).toVar(), onZ = soft(tx.sub(tz), aa.mul(4)).toVar();   // a ceiling or floor nearer; the back wall nearer than a side
      const deep = hz.div(D).toVar(), vf = mix(float(0.5), float(1), clamp(hy.div(H), 0, 1)).mul(mix(float(1), float(0.7), deep)).toVar();
      const col = vec3(0).toVar();
      If(kShop.greaterThan(0.5), () => {
        col.assign(shopRoom({ bare, x0, y0, dx, dy, dz, W, H, D, t, hx, hy, hz, sy, onY, onZ, deep, vf, aa, pix, d0, rid, h1, h2, h3, h4, kind: kindIn, dl, dr, inset, open: openIn, band, span, hash }));
      }).Else(() => {
        // Ceiling and floor.
        const cX = hx.div(2.4), cZ = hz.div(2.4), a24 = aa.div(2.4);
        const panel = band(0.3, 0.7, fract(cX.add(h1)), a24).mul(band(0.38, 0.62, fract(cZ), a24));
        const pend = smoothstep(0, 1.1, vec2(hx.sub(W.mul(0.5)), hz.sub(D.mul(0.4))).length()).oneMinus();
        // A lobby: downlights on a 1.6 m grid, a floor of large stone tiles whose joints show close up.
        const down = smoothstep(0.08, aa.add(0.08), vec2(fract(hx.div(1.6)).sub(0.5).mul(1.6), fract(hz.div(1.6)).sub(0.5).mul(1.6)).length()).oneMinus();
        const fit = panel.mul(kOffice).mul(step(0.12, h4)).mul(lobby.oneMinus()).add(pend.mul(kHome)).add(down.mul(lobby).mul(1.6));
        const ceil = fit.mul(3).add(mix(float(0.7), float(0.62), lobby));
        const tile = band(0.012, 0.988, fract(hx.div(1.2)), aa.div(1.2)).mul(band(0.012, 0.988, fract(hz.div(1.2)), aa.div(1.2)));
        const floorTint = mix(mix(vec3(0.42, 0.44, 0.48), vec3(0.62, 0.45, 0.3), kHome), vec3(0.72, 0.7, 0.66).mul(mix(float(0.78), float(1), tile)), lobby);
        const flo = floorTint.mul(mix(float(1), float(0.55), deep)).mul(0.8);
        const surf = mix(vec3(ceil), flo, sy.oneMinus());
        // Walls, a warm or cool white by room; on the back wall a door or the lift core in offices, a picture in homes.
        const wallT = mix(vec3(0.95, 0.9, 0.8), mix(vec3(0.85, 0.88, 0.9), vec3(0.8, 0.86, 0.78), step(0.7, h3)), step(0.45, h3));
        const dl = W.mul(h1.mul(0.5).add(0.2));
        const doorM = span(dl, dl.add(1), hx, aa).mul(smoothstep(2.1, aa.add(2.1), hy).oneMinus()).mul(kOffice).mul(lobby.oneMinus());
        const pic = span(W.mul(0.38), W.mul(0.62), hx, aa).mul(span(float(1.3), float(1.9), hy, aa)).mul(kHome).mul(step(0.4, h4));
        const wallC = wallT.mul(mix(float(0.55), float(0.7), onZ)).mul(vf).toVar();
        wallC.assign(mix(wallC, wallC.mul(0.45), max(doorM, pic.mul(0.6)).mul(onZ)));
        // A lobby's back wall: a feature finish (stone, timber or dark panelling) and the lifts, two or three pairs
        // of steel doors with a seam down the middle, a frame and a lit indicator over each.
        If(lobby.greaterThan(0.5), () => {
          const feat = mix(mix(vec3(0.74, 0.68, 0.58), vec3(0.46, 0.33, 0.22), step(0.45, h3)), vec3(0.2, 0.21, 0.22), step(0.8, h3));
          wallC.assign(mix(wallC, feat.mul(vf), onZ));
          const nL = mix(float(2), float(3), step(0.5, h4)), lx = hx.sub(W.mul(0.5)).div(1.8).add(nL.mul(0.5)), li = floor(lx), lf = fract(lx).sub(0.5).mul(1.8);
          const inL = step(0, li).mul(step(li, nL.sub(1))).mul(onZ).mul(step(1.6, W.sub(nL.mul(1.8))));
          const frame = span(float(-0.62), float(0.62), lf, aa).mul(span(float(0), float(2.42), hy, aa));
          const leaf = span(float(-0.55), float(0.55), lf, aa).mul(span(float(0), float(2.35), hy, aa));
          const seam = span(float(-0.012), float(0.012), lf, max(aa, 0.006)).mul(leaf).mul(smoothstep(0.012, 0.04, aa).oneMinus());
          const lamp = smoothstep(0.05, aa.add(0.05), vec2(lf, hy.sub(2.6)).length()).oneMinus();
          const steel = vec3(0.6, 0.61, 0.63).mul(mix(float(0.85), float(1.08), smoothstep(0, 2.35, hy)));
          wallC.assign(mix(wallC, vec3(0.16).mul(vf), frame.mul(inL)));
          wallC.assign(mix(wallC, steel.mul(vf).mul(seam.mul(0.6).oneMinus()), leaf.mul(inL)));
          wallC.assign(mix(wallC, vec3(1.4, 1.15, 0.8), lamp.mul(inL)));
        });
        col.assign(mix(wallC, surf, onY));
        // What stands in the room, as a plane across it: desks (with a monitor's glow), a sofa back; in a lobby a
        // reception desk of pale stone in the middle third.
        const zd = min(mix(mix(float(1.3).add(h1.mul(1.4)), float(3).add(h1.mul(2)), lobby), float(1.6).add(h2.mul(1.2)), kHome), max(D.mul(0.55), 0.5));
        const td = zd.div(dz), yd = y0.add(dy.mul(td)), xd = x0.add(dx.mul(td)), aD = max(pix.mul(d0.add(td)).mul(1.5), 0.004);
        const fH = mix(mix(float(0.75), float(1.1), lobby), float(0.85), kHome);
        const inRoom = step(td, t).mul(span(mix(W.mul(0.1), W.mul(0.36), lobby), mix(W.mul(0.9), W.mul(0.64), lobby), xd, aD));
        const furn = inRoom.mul(smoothstep(fH, fH.add(aD), yd).oneMinus()).mul(step(0, yd)).mul(step(0.2, h2));
        const furnC = mix(v3(DESK).mul(mix(float(0.35), float(0.6), smoothstep(fH.sub(0.06), fH, yd))), vec3(0.62, 0.6, 0.56).mul(mix(float(0.8), float(1), smoothstep(fH.sub(0.06), fH, yd))), lobby);
        col.assign(mix(col, furnC, furn));
        const mU = xd.div(1.6), mon = band(0.3, 0.7, fract(mU.add(h3)), aD.div(1.6)).mul(span(fH.add(0.08), fH.add(0.42), yd, aD))
          .mul(inRoom).mul(kOffice).mul(lobby.oneMinus()).mul(step(0.35, h3));
        col.assign(mix(col, vec3(0.55, 0.75, 1.3), mon));
        // Someone in about one lit room in eight: a figure on a plane between the furniture and the back wall.
        const zp = zd.add(0.7).add(h4.mul(max(D.sub(zd).sub(1.2), 0))), tp = zp.div(dz), yp = y0.add(dy.mul(tp)), xp = x0.add(dx.mul(tp));
        const xc = W.mul(h2.mul(0.5).add(0.25)), aP = max(pix.mul(d0.add(tp)).mul(1.5), 0.004);
        // (An outline with legs, a waist and sloping shoulders, in a shirt and dark trousers: as a block with a ball on it, it read as a bollard.)
        const ax = abs(xp.sub(xc)).toVar(), sho = clamp(yp.sub(1.26).div(0.2), 0, 1);
        const wide = mix(mix(float(0.13), float(0.165), smoothstep(0, 0.85, yp)), float(0.215), smoothstep(0.95, 1.25, yp)).mul(sho.mul(sho).mul(0.72).oneMinus());
        const torso = smoothstep(wide, wide.add(aP), ax).oneMinus().mul(span(float(0), float(1.46), yp, aP)).mul(max(smoothstep(0.012, aP.add(0.03), ax), step(0.76, yp)));
        const headM = smoothstep(1, aP.mul(9).add(1), vec2(ax.div(0.085), yp.sub(1.585).div(0.12)).length()).oneMinus();
        const dress = mix(vec3(0.075, 0.08, 0.1), mix(vec3(0.46, 0.48, 0.52), vec3(0.13, 0.17, 0.25), step(0.5, fract(h4.mul(37.3)))), smoothstep(0.88, aP.add(0.89), yp));
        const personC = mix(dress, mix(vec3(0.36, 0.25, 0.19), vec3(0.07, 0.055, 0.045), smoothstep(1.62, aP.add(1.63), yp)), step(1.46, yp));
        const person = max(torso, headM).mul(step(tp, t)).mul(step(mix(float(0.87), float(0.5), lobby), h4)).mul(step(zp, D));
        col.assign(mix(col, personC, person.mul(max(step(tp, td), furn.oneMinus()))));
        // A lobby's planters near the glass: a dark pot with a leafy plant, at one side or both.
        If(lobby.greaterThan(0.5), () => {
          const zq = min(float(0.9).add(h2.mul(0.5)), D.mul(0.4)), tq = zq.div(dz), yq = y0.add(dy.mul(tq)), xq = x0.add(dx.mul(tq)), aQ = max(pix.mul(d0.add(tq)).mul(1.5), 0.004);
          const reach = min(float(1.5), W.mul(0.3));   // clear of the side wall, which cut their leaves off in a straight line
          const pl = s2 => {
            const lq = xq.sub(s2 < 0.5 ? reach : W.sub(reach)), pot = span(float(-0.32), float(0.32), lq, aQ).mul(span(float(0), float(0.6), yq, aQ));
            // Long leaves fanned out of the pot and bending over with their length, a darker row behind. (A lobed blob read as a cloud.)
            const by = yq.sub(0.5).max(0.001), rq = vec2(lq, by).length(), up = atan(lq, by), bent = up.mul(rq.mul(rq).mul(0.25).oneMinus());
            const blades = (gap, shift, long) => { const f = bent.div(gap).add(shift), id = hash(floor(f).add(rid).add(s2 * 9)), q = rq.div(id.mul(0.35).add(long));
              return { m: smoothstep(-1, 1, sin(q.min(1).mul(Math.PI)).mul(0.075).sub(abs(fract(f).sub(0.5)).mul(gap).mul(rq)).div(aQ)).mul(step(q, 1)), k: id.mul(0.45).add(0.6) }; };
            const A = blades(0.3, s2, 1.15), B = blades(0.23, s2 + 0.4, 0.95), leaves = max(A.m, B.m).mul(step(0.5, yq));
            const g = vec3(0.15, 0.27, 0.12).mul(mix(B.k.mul(0.55), A.k, A.m));
            return { m: max(pot, leaves), c: mix(g, vec3(0.2, 0.2, 0.21), pot) };
          };
          const L1 = pl(0.1), L2 = pl(0.9), both = step(0.4, h3), first = step(0.5, h1);
          const m1 = L1.m.mul(max(first, both)), m2 = L2.m.mul(max(first.oneMinus(), both));
          const near = step(tq, t).mul(max(step(tq, td), furn.oneMinus()));
          col.assign(mix(col, L1.c, m1.mul(near)));
          col.assign(mix(col, L2.c, m2.mul(near)));
        });
        // On the glass: office blinds part-way down (not in lobbies); curtains drawn to the sides in homes (now and then right across).
        const a0 = max(pix.mul(d0).mul(1.5), 0.004);
        const bl = H.mul(h1.mul(0.4).add(0.55));
        const blind = step(0.5, h2).mul(smoothstep(bl, bl.add(a0), y0)).mul(kOffice).mul(lobby.oneMinus());
        const cw = W.mul(h3.mul(0.22).add(0.08));
        const curtain = max(max(smoothstep(cw, cw.add(a0), x0).oneMinus(), smoothstep(W.sub(cw).sub(a0), W.sub(cw), x0)), step(0.82, h1)).mul(kHome);
        col.assign(mix(col, vec3(0.78, 0.74, 0.68), blind));
        col.assign(mix(col, mix(vec3(0.95, 0.8, 0.6), vec3(0.7, 0.75, 0.85), step(0.6, h4)).mul(0.75), curtain));
      });
      out.assign(mix(vec3(1), col.mul(1.15), showV));
    });
    return out;
  })();
}

// A shop's room, furnished by its kind: OSM's shop or amenity tag where a named shop hangs its sign on this fascia
// (tools/cbd/shopnames.mjs KIND, carried in `shopn`), else one by chance, weighted roughly as the mapped shops are.
//   1 clothes: garments hanging on rails along the walls and on free-standing racks in rows, a mannequin or two at
//     the window, track spots overhead;
//   2 shelves (convenience stores, chemists, bottle shops, newsagents): shelving round the walls and gondolas
//     running back from the window, their ends and sides stocked, product facings in runs of one colour;
//   3 café: a counter at the back with a lit cabinet and a coffee machine, a menu board over it, small tables with
//     chairs in rows, some taken, pendants;
//   4 dining (restaurants, bars, pubs): tables in rows, some with white cloths, some taken, warm dim light, dark
//     timber, now and then a bar at the back with bottles on its shelves;
//   5 desks (banks, agents, services): a counter in the brand's colour at the back, desks with chairs, a banner at
//     the window, ceiling panels;
//   6 display (everything else): display tables with goods on them, sparse wall shelves, a counter with the till.
// Goods and clothes in muted colours (a run of one product or garment shares a colour), and every pattern settles to
// its average once a pixel inside the room grows past a few centimetres, so nothing crawls. Each thing is a plane
// (across the room, or running back from the glass for the gondolas) traced along the view ray; the nearest hit wins.
const MUTED = ["#7a3d35", "#a8853f", "#3e5a78", "#58704f", "#d8d2c4", "#5b4a66", "#2e3236", "#8a8c8e", "#a47a5a", "#e6e3dc", "#6d7f86", "#9c6b4e"].map(C);
const BRAND = ["#1f3d73", "#8c1d1d", "#0d5f66", "#c9971a", "#1b6a3e", "#3a3f45"].map(C);
const SKIN = ["#e0b89a", "#c69274", "#8d5f45", "#5c3b2a"].map(C);
// Whether cafés, dining rooms and bars, and the other shops are trading at the hour shown (about cafelife.js's hours).
const uTrading = uniform(new THREE.Vector3(1, 1, 1)).onRenderUpdate(() => {
  const h = hourNow(), on = (a, b) => (h >= a && h < b ? 1 : 0);
  return tradeV.set(on(6.5, 15.75), on(11.25, 22.5), on(8.75, 18));
}), tradeV = new THREE.Vector3();
function shopRoom(o) {
  const { bare, x0, y0, dx, dy, dz, W, H, D, t, hx, hy, hz, sy, onY, onZ, deep, vf, aa, pix, d0, rid, h1, h2, h3, h4, dl, dr, inset, open: openAll, band, span, hash } = o;
  const v3 = c => vec3(c.r, c.g, c.b), f = v => typeof v === "number" ? float(v) : v;
  const sp = (lo, hi, x, w) => span(f(lo), f(hi), x, w);
  const pickC = (list, h) => list.slice(1).reduce((c, s, i) => mix(c, v3(s), step((i + 1) / list.length, h)), v3(list[0]));
  const muted = h => mix(pickC(MUTED, h), vec3(0.45), 0.18);
  const smooth = a => smoothstep(0.012, 0.04, a);                    // 0 sharp … 1 a pixel too wide for the detail
  // The kind: as mapped, else by chance (clothes 18%, shelves 16%, café 22%, dining 14%, desks 12%, display 18%).
  const hk = hash(rid.mul(0.731).add(55.1));
  const byChance = float(1).add(step(0.18, hk)).add(step(0.34, hk)).add(step(0.56, hk)).add(step(0.70, hk)).add(step(0.82, hk));
  const kind = mix(byChance, o.kind, step(0.5, o.kind)).toVar();
  const is = k => step(abs(kind.sub(k)), 0.5);
  const kC = is(1).toVar(), kS = is(2).toVar(), kF = is(3).toVar(), kR = is(4).toVar(), kD = is(5).toVar(), kG = is(6).toVar();
  // Nobody sits in a café at two in the morning, or browses in a closed shop.
  const trading = kF.mul(uTrading.x).add(kR.mul(uTrading.y)).add(kF.add(kR).min(1).oneMinus().mul(uTrading.z)), open = openAll.mul(trading);
  const eat = kF.add(kR).toVar();
  // The shell. Floors: pale timber (clothes), pale vinyl (shelves, display), terrazzo or timber (café), dark timber
  // (dining), grey carpet (desks).
  const floorC = vec3(0.62, 0.5, 0.38).mul(kC).add(vec3(0.76, 0.75, 0.71).mul(kS.add(kG))).add(mix(vec3(0.7, 0.66, 0.6), vec3(0.5, 0.38, 0.27), step(0.5, h3)).mul(kF))
    .add(vec3(0.34, 0.24, 0.16).mul(kR)).add(vec3(0.42, 0.44, 0.47).mul(kD));
  const flo = floorC.mul(mix(float(1), float(0.6), deep)).mul(0.85);
  // Ceilings: track spots (clothes), long strips (shelves, display), pendants over the tables (café, dining), panels (desks).
  const spots = smoothstep(0.09, aa.add(0.09), vec2(fract(hx.div(1.3)).sub(0.5).mul(1.3), fract(hz.div(1.6)).sub(0.5).mul(1.6)).length()).oneMinus();
  const strip = band(0.45, 0.55, fract(hz.div(1.8)), aa.div(1.8)).mul(sp(0.5, W.sub(0.5), hx, aa));
  const pend = smoothstep(0.16, aa.add(0.16), vec2(fract(hx.div(1.8)).sub(0.5).mul(1.8), fract(hz.div(2)).sub(0.5).mul(2)).length()).oneMinus();
  const panel = band(0.3, 0.7, fract(hx.div(2.4)), aa.div(2.4)).mul(band(0.38, 0.62, fract(hz.div(2.4)), aa.div(2.4)));
  const fit = spots.mul(kC).add(strip.mul(kS.add(kG))).add(pend.mul(eat)).add(panel.mul(kD));
  const ceilBase = mix(float(0.78), mix(float(0.55), float(0.28), kR), eat);
  const ceil = vec3(ceilBase).add(vec3(1, 0.95, 0.85).mul(fit).mul(mix(float(1.8), float(2.6), eat)));
  // Walls: white, a café's feature colour over a timber dado, dining's warm plaster over dark panelling, the brand's band in a bank.
  const feature = mix(mix(vec3(0.62, 0.68, 0.58), vec3(0.72, 0.52, 0.42), step(0.4, h4)), vec3(0.86, 0.82, 0.74), step(0.75, h4));
  const wallT = mix(mix(vec3(0.9, 0.89, 0.86), feature, kF), vec3(0.62, 0.48, 0.36), kR);
  const dado = sp(-1, mix(float(1.0), float(1.2), kR), hy, aa).mul(eat);
  const wallC = mix(wallT, mix(vec3(0.42, 0.3, 0.2), vec3(0.24, 0.16, 0.1), kR), dado).mul(mix(float(0.62), float(0.75), onZ)).mul(vf).toVar();
  const brand = pickC(BRAND, h1).toVar();
  wallC.assign(mix(wallC, brand.mul(vf), sp(2.2, 2.75, hy, aa).mul(kD).mul(onZ)));
  // Wall stock: hanging clothes, shelving to 2.1 m, a dark menu board in cafés, bottles behind a bar, sparse display shelves.
  const along = mix(hz, hx, onZ).toVar();
  If(kC.greaterThan(0.5), () => {
    wallC.assign(mix(wallC, garments(along, hy, 1.8, rid, aa).mul(vf), garmentsMask(along, hy, 1.8, aa)));
    wallC.assign(mix(wallC, garments(along.add(17.3), hy, 0.95, rid, aa).mul(vf), garmentsMask(along, hy, 0.95, aa).mul(step(0.4, h2))));
  }).ElseIf(kS.greaterThan(0.5), () => {
    wallC.assign(mix(wallC, goods(along, hy, rid.add(3.3), aa).mul(vf), sp(0, 2.1, hy, aa)));
  }).ElseIf(kF.greaterThan(0.5), () => {
    const board = sp(W.mul(0.2), W.mul(0.8), hx, aa).mul(sp(2.15, 2.85, hy, aa)).mul(onZ);
    const lines = band(0.2, 0.5, fract(hy.div(0.12)), aa.div(0.12)).mul(band(0.05, 0.85, fract(hx.div(1.3)), aa.div(1.3))).mul(smooth(aa).oneMinus()).mul(0.5);
    wallC.assign(mix(wallC, mix(vec3(0.1, 0.11, 0.1), vec3(0.8), lines), board));
    const cups = band(0.15, 0.85, fract(along.div(0.12)), aa.div(0.12)).mul(sp(1.45, 1.58, hy, aa)).mul(sp(W.mul(0.25), W.mul(0.75), hx, aa)).mul(onZ);
    wallC.assign(mix(wallC, vec3(0.88, 0.86, 0.82).mul(vf), mix(cups, cups.mul(0.6), smooth(aa))));
  }).ElseIf(kR.greaterThan(0.5), () => {
    const bar = step(0.6, h3).mul(onZ);
    wallC.assign(mix(wallC, bottles(along, hy, rid, aa).mul(vf), sp(1.2, 2.3, hy, aa).mul(bar)));
  }).ElseIf(kG.greaterThan(0.5), () => {
    const bay = fract(along.div(1.2)), shelfY = hy.sub(0.9).div(0.42);
    const it = band(0.2, 0.42, bay, aa.div(1.2)).add(band(0.58, 0.74, bay, aa.div(1.2))).mul(sp(0.03, 0.22, fract(shelfY).mul(0.42), aa)).mul(sp(0, 3, shelfY, aa));
    const shelfL = band(0, 0.07, fract(shelfY), aa.div(0.42)).mul(sp(0, 3.05, shelfY, aa));
    wallC.assign(mix(wallC, muted(hash(floor(along.div(1.2)).add(floor(shelfY).mul(3.1)).add(rid))).mul(vf), mix(it, it.mul(0.35), smooth(aa))));
    wallC.assign(mix(wallC, vec3(0.3).mul(vf), shelfL));
  });
  const col = mix(wallC, mix(ceil, flo, sy.oneMinus()), onY).toVar(), tHit = t.toVar();
  // A plane across the room at depth z: where the ray meets it, and a pixel's width there.
  const plane = z => { const tz = f(z).div(dz); return { t: tz, x: x0.add(dx.mul(tz)), y: y0.add(dy.mul(tz)), a: max(pix.mul(d0.add(tz)).mul(1.5), 0.004), z: f(z) }; };
  // Paint c where m, if nearer than what's there; deeper things a little dimmer.
  const put = (m, c, tc, z) => {
    // Nothing stands in the entrance's recess: what is nearer than its doors isn't there for a ray through it.
    const k = m.mul(step(tc, tHit)).mul(step(0, tc)).mul(max(step(inset.add(0.1), f(z)), max(step(x0, dl), step(dr, x0))));
    col.assign(mix(col, c.mul(mix(float(1), float(0.7), clamp(f(z).div(D), 0, 1))), k));
    tHit.assign(mix(tHit, tc, step(0.5, k)));
  };
  const inside = P => sp(0.15, W.sub(0.15), P.x, P.a);
  const inWindow = P => inside(P).mul(max(step(P.x, dl.sub(0.2)), step(dr.add(0.2), P.x)));   // clear of the entrance: the window display's place
  If(kC.greaterThan(0.5), () => {
    // Racks in rows: 1.5 m long, on a 2.2 m spacing, garments hanging from a rail at 1.45 m.
    for (const [z0, s] of [[2.1, 1.1], [4.0, 2.7], [5.9, 4.3]]) {
      const P = plane(f(z0).add(h1.mul(0.5)));
      const c2 = floor(P.x.add(h2.mul(2)).div(2.2)), lx = P.x.add(h2.mul(2)).sub(c2.add(0.5).mul(2.2));
      const there = step(0.25, hash(c2.mul(3.7).add(rid).add(s))).mul(inside(P)).mul(step(f(z0).add(1), D));
      const rail = sp(-0.78, 0.78, lx, P.a).mul(sp(1.42, 1.46, P.y, P.a)).add(sp(-0.8, -0.76, lx, P.a).add(sp(0.76, 0.8, lx, P.a)).mul(sp(0, 1.46, P.y, P.a)));
      const g = garmentsMask(P.x, P.y, 1.42, P.a).mul(sp(-0.74, 0.74, lx, P.a));
      const c = mix(vec3(0.5), garments(P.x.add(f(s).mul(9.1)), P.y, 1.42, rid.add(s), P.a), step(0.5, g));
      put(max(min(rail, 1), g).mul(there), c, P.t, P.z);
    }
    // Mannequins in the window, on a low platform: each in a top and trousers or a dress.
    const P = plane(0.62), c2 = floor(P.x.div(1.15)), lx = P.x.sub(c2.add(0.5).mul(1.15)), y = P.y.sub(0.16), mh = hash(c2.mul(4.7).add(rid).add(2.7)).toVar();
    const waist = mix(float(0.19), float(0.13), smoothstep(0, 0.22, abs(y.sub(1.08)).oneMinus().sub(0.78))), hem = smoothstep(0.55, 1.05, y).oneMinus().mul(0.13).add(waist), dress = step(0.62, mh);
    const legs = sp(-0.14, -0.03, lx, P.a).add(sp(0.03, 0.14, lx, P.a)).mul(sp(0, 0.95, y, P.a));
    const top = smoothstep(waist, waist.add(P.a), abs(lx)).oneMinus().mul(sp(0.92, 1.46, y, P.a)), skirt = smoothstep(hem, hem.add(P.a), abs(lx)).oneMinus().mul(sp(0.55, 0.95, y, P.a)).mul(dress);
    const arms = sp(0.17, 0.225, abs(lx), P.a).mul(sp(0.82, 1.42, y, P.a)), neck = sp(-0.04, 0.04, lx, P.a).mul(sp(1.44, 1.56, y, P.a));
    const head = smoothstep(0.09, P.a.add(0.09), vec2(lx, y.sub(1.62).mul(0.8)).length()).oneMinus(), skin = vec3(0.8, 0.78, 0.74), wear = muted(mh);
    const c = mix(mix(mix(skin, mix(muted(fract(mh.mul(7.3))).mul(0.7), skin, dress), legs), skin, arms.mul(step(0.4, fract(mh.mul(3.1)))).add(neck).add(head).min(1)), wear, max(top, skirt));
    const mx = c2.add(0.5).mul(1.15), clearOf = max(step(mx, dl.sub(0.75)), step(dr.add(0.75), mx));   // none beside the door, where the cards on the glass are
    put(min(legs.add(top).add(skirt).add(arms).add(neck).add(head), 1).mul(step(0.3, mh)).mul(clearOf).mul(inWindow(P)), mix(c, wear, arms.mul(step(fract(mh.mul(3.1)), 0.4))), P.t, P.z);
    const Pp = plane(0.3);
    put(sp(0, 0.16, Pp.y, Pp.a).mul(inWindow(Pp)), vec3(0.6, 0.58, 0.54), Pp.t, Pp.z);
  }).ElseIf(kS.greaterThan(0.5), () => {
    // Gondolas running back from the window, 0.9 m thick and 1.55 m high, their sides and ends stocked; a checkout at the front.
    const z1 = float(1.7), z2 = D.sub(1.3), sgn = step(0, dx).mul(2).sub(1);
    for (const xs of [0.25, 0.5, 0.75]) {
      const xp = W.mul(xs), xf = xp.sub(sgn.mul(0.45)), ts = xf.sub(x0).div(dx.add(sgn.mul(1e-4)));
      const zs = dz.mul(ts), ys = y0.add(dy.mul(ts)), as = max(pix.mul(d0.add(ts)).mul(1.5), 0.004);
      put(step(0.05, ts).mul(sp(z1, z2, zs, as)).mul(sp(0, 1.55, ys, as)), goods(zs.add(xs * 31), ys, rid.add(xs * 7), as), ts, zs);
      const P = plane(z1);
      put(sp(xp.sub(0.45), xp.add(0.45), P.x, P.a).mul(sp(0, 1.55, P.y, P.a)), goods(P.x.add(xs * 13), P.y, rid.add(xs * 5), P.a), P.t, P.z);
    }
    // A low stand of stock in the window.
    const Pw = plane(0.5), low = inWindow(Pw).mul(step(0.3, h3));
    put(low.mul(sp(0, 0.92, Pw.y, Pw.a)), goods(Pw.x.add(5.3), Pw.y.mul(1.25), rid.add(8.1), Pw.a), Pw.t, Pw.z);
    const P = plane(0.8);
    const counter = sp(W.sub(1.9), W.sub(0.3), P.x, P.a).mul(sp(0, 1.0, P.y, P.a)).mul(step(0.35, h4));
    put(counter, mix(vec3(0.3, 0.31, 0.33), vec3(0.8), sp(0.94, 1.0, P.y, P.a)), P.t, P.z);
  }).ElseIf(eat.greaterThan(0.5), () => {
    // Tables in rows with chairs, some taken; a café's counter at the back (a lit cabinet of food, a coffee machine),
    // a bar now and then in dining.
    const Pc = plane(D.sub(mix(float(2.2), float(1.8), kR)));
    const cx0 = W.mul(0.12), cx1 = W.sub(0.4), bar = max(kF, step(0.6, h3));
    const counter = sp(cx0, cx1, Pc.x, Pc.a).mul(sp(0, mix(float(1.05), float(1.12), kR), Pc.y, Pc.a)).mul(bar);
    const front = mix(mix(mix(vec3(0.45, 0.32, 0.22), vec3(0.82, 0.8, 0.76), step(0.35, h2)), vec3(0.2, 0.3, 0.26), step(0.75, h2)), vec3(0.22, 0.14, 0.09), kR);
    const cab = sp(cx0.add(0.3), cx0.add(1.9), Pc.x, Pc.a).mul(sp(0.55, 1.32, Pc.y, Pc.a)).mul(kF);
    const food = band(0.15, 0.85, fract(Pc.x.div(0.16)), Pc.a.div(0.16)).mul(sp(0.62, 0.7, Pc.y, Pc.a).add(sp(0.92, 1.0, Pc.y, Pc.a))).mul(cab);
    const machine = sp(cx1.sub(1.4), cx1.sub(0.8), Pc.x, Pc.a).mul(sp(1.05, 1.5, Pc.y, Pc.a)).mul(kF);
    const cC = mix(mix(mix(front, vec3(0.85, 0.83, 0.8), sp(0.99, 1.2, Pc.y, Pc.a)), vec3(1.15, 1.05, 0.9), cab), vec3(0.72, 0.5, 0.3), mix(food, food.mul(0.5), smooth(Pc.a)));
    put(max(counter, machine), mix(cC, vec3(0.62, 0.63, 0.64), machine), Pc.t, Pc.z);
    // A bench along a café's window with stools at it.
    const Pw = plane(0.42), st = fract(Pw.x.div(0.72)).sub(0.5).mul(0.72), low = inWindow(Pw).mul(kF).mul(step(0.25, h3));
    const benchM = sp(0.96, 1.01, Pw.y, Pw.a), stool = sp(-0.16, 0.16, st, Pw.a).mul(sp(0.66, 0.7, Pw.y, Pw.a)).add(sp(0.1, 0.13, abs(st), Pw.a).mul(sp(0, 0.66, Pw.y, Pw.a))).add(sp(-0.12, 0.12, st, Pw.a).mul(sp(0.24, 0.26, Pw.y, Pw.a)));
    put(min(benchM.add(stool), 1).mul(low), mix(vec3(0.13, 0.12, 0.11), vec3(0.5, 0.36, 0.23), max(benchM, sp(0.66, 0.7, Pw.y, Pw.a))), Pw.t, Pw.z);
    for (const [z0, s] of [[1.3, 2.1], [3.3, 3.7], [5.3, 5.9]]) {
      const P = plane(f(z0).add(h1.mul(0.4)));
      const spc = mix(float(1.8), float(2.1), kR), off = h2.mul(spc).add(f(s));
      const c2 = floor(P.x.sub(off).div(spc)), lx = P.x.sub(off).sub(c2.add(0.5).mul(spc)), th = hash(c2.mul(3.7).add(rid).add(s));
      const there = step(0.2, th).mul(inside(P)).mul(step(f(z0).add(1.2), D.sub(mix(float(2.2), float(1.8), kR).mul(bar))));
      const half = mix(float(0.33), float(0.42), kR), cloth = kR.mul(step(0.4, hash(th.add(1.3))));
      const top = sp(half.negate(), half, lx, P.a).mul(sp(mix(float(0.71), float(0.45), cloth), 0.755, P.y, P.a));
      const leg = sp(-0.03, 0.03, lx, P.a).mul(sp(0, 0.71, P.y, P.a)).add(sp(-0.2, 0.2, lx, P.a).mul(sp(0, 0.025, P.y, P.a)));
      const cs = half.add(0.25);
      const chair = s2 => { const lc = lx.sub(cs.mul(s2));
        return sp(-0.2, 0.2, lc, P.a).mul(sp(0.43, 0.47, P.y, P.a)).add(sp(-0.19, -0.16, lc, P.a).add(sp(0.16, 0.19, lc, P.a)).mul(sp(0, 0.45, P.y, P.a)))
          .add(sp(s2 * 0.16 - 0.02, s2 * 0.16 + 0.02, lc, P.a).mul(sp(0.45, 0.9, P.y, P.a))); };
      const chairs = min(chair(-1).add(chair(1)), 1);
      const who = step(0.5, hash(th.add(7.7))).mul(open), side = step(0.5, hash(th.add(2.2))).mul(2).sub(1), lp = lx.sub(cs.mul(side).mul(0.92));
      const wide = mix(float(0.18), float(0.05), smoothstep(1.02, 1.2, P.y).pow(2)), torso = smoothstep(wide, wide.add(P.a), abs(lp)).oneMinus().mul(sp(0.47, 1.26, P.y, P.a)), head = smoothstep(0.09, P.a.add(0.09), vec2(lp, P.y.sub(1.34).mul(0.85)).length()).oneMinus();
      const hair = smoothstep(1.36, P.a.add(1.36), P.y.add(abs(lp).mul(0.5)));
      const person = min(torso.add(head), 1).mul(who);
      const tableC = mix(mix(vec3(0.62, 0.5, 0.36), vec3(0.85, 0.84, 0.8), step(0.6, hash(th.add(4.4)))), vec3(0.9, 0.89, 0.86), cloth);
      const chairC = mix(vec3(0.16, 0.15, 0.14), vec3(0.4, 0.28, 0.18), step(0.5, h4));
      const c = mix(mix(mix(chairC, mix(muted(hash(th.add(9.1))), mix(pickC(SKIN, hash(th.add(3.9))), mix(vec3(0.07, 0.055, 0.05), vec3(0.4, 0.27, 0.15), step(0.7, hash(th.add(6.1)))), hair), head), person), tableC, top), vec3(0.2), leg.mul(top.oneMinus()));
      put(min(chairs.add(person).add(top).add(leg), 1).mul(there), c, P.t, P.z);
    }
  }).ElseIf(kD.greaterThan(0.5), () => {
    // A counter in the brand's colour at the back, desks with chairs, a banner at the window.
    const Pc = plane(D.sub(2.6));
    const counter = sp(0.8, W.sub(0.8), Pc.x, Pc.a).mul(sp(0, 1.08, Pc.y, Pc.a));
    put(counter, mix(vec3(0.86, 0.85, 0.82), brand, sp(0.8, 0.95, Pc.y, Pc.a)), Pc.t, Pc.z);
    const P = plane(f(2.3).add(h1.mul(0.6)));
    const c2 = floor(P.x.div(3.2)), lx = P.x.sub(c2.add(0.5).mul(3.2)), there = step(0.2, hash(c2.add(rid))).mul(inside(P));
    const desk = sp(-0.75, 0.75, lx, P.a).mul(sp(0.72, 0.76, P.y, P.a)).add(sp(-0.72, 0.72, lx, P.a).mul(sp(0.25, 0.72, P.y, P.a)));
    const mon = sp(0.02, 0.48, lx, P.a).mul(sp(0.86, 1.2, P.y, P.a));
    put(min(desk.add(mon), 1).mul(there), mix(mix(vec3(0.58), vec3(0.8, 0.76, 0.7), sp(0.71, 0.77, P.y, P.a)), vec3(0.12), mon), P.t, P.z);
    const Pq = plane(P.z.sub(0.6));
    const q2 = floor(Pq.x.div(3.2)), lq = Pq.x.sub(q2.add(0.5).mul(3.2)), chairs = sp(-0.45, -0.05, lq, Pq.a).mul(sp(0.45, 1.0, Pq.y, Pq.a)).add(sp(-0.27, -0.23, lq, Pq.a).mul(sp(0, 0.45, Pq.y, Pq.a)));
    put(min(chairs, 1).mul(step(0.2, hash(q2.add(rid)))).mul(inside(Pq)), vec3(0.18, 0.19, 0.21), Pq.t, Pq.z);
    // Cards hung in the window in two rows, each a picture over a few lines.
    const Pw = plane(0.3), cx = Pw.x.div(0.5), qx = fract(cx).sub(0.5).mul(0.5), cy = Pw.y.sub(1.0).div(0.48), qy = fract(cy).mul(0.48), ch = hash(floor(cx).mul(3.3).add(floor(cy).mul(7.9)).add(rid));
    const card = sp(-0.17, 0.17, qx, Pw.a).mul(sp(0.02, 0.44, qy, Pw.a)).mul(sp(0, 2, cy, Pw.a)).mul(step(0.12, ch)), pic = sp(-0.14, 0.14, qx, Pw.a).mul(sp(0.19, 0.41, qy, Pw.a));
    const words = band(0.3, 0.6, fract(qy.div(0.045)), Pw.a.div(0.045)).mul(sp(-0.14, 0.09, qx, Pw.a)).mul(sp(0.045, 0.17, qy, Pw.a)).mul(smooth(Pw.a).oneMinus());
    put(card.mul(inWindow(Pw)).mul(step(0.35, h2)).mul(bare.oneMinus()), mix(mix(vec3(0.9), vec3(0.4), words), mix(muted(ch), vec3(0.55, 0.62, 0.68), smoothstep(0.3, 0.32, qy)), pic), Pw.t, Pw.z);
    const Pb = plane(0.8), bx = W.mul(mix(float(0.12), float(0.82), step(0.5, h3)));
    const banner = sp(bx.sub(0.3), bx.add(0.3), Pb.x, Pb.a).mul(sp(0, 2.0, Pb.y, Pb.a));
    put(banner, mix(brand, vec3(0.92), sp(1.3, 1.55, Pb.y, Pb.a)), Pb.t, Pb.z);
  }).Else(() => {
    // In the window, plinths of different heights with a thing on each; behind, display tables with goods on them, and a
    // counter with the till.
    const Pw = plane(0.5), pc = floor(Pw.x.div(0.62)), px = Pw.x.sub(pc.add(0.5).mul(0.62)), ph = hash(pc.mul(5.9).add(rid).add(1.9)), top = ph.mul(0.5).add(0.45), kind2 = fract(ph.mul(11.3));
    const plinth = sp(-0.19, 0.19, px, Pw.a).mul(smoothstep(top, top.add(Pw.a), Pw.y).oneMinus()), rad = mix(float(0.13), float(0.05).add(sin(Pw.y.sub(top).mul(16)).mul(0.03)), step(0.5, kind2));
    const thing = smoothstep(rad, rad.add(Pw.a), abs(px)).oneMinus().mul(sp(top, top.add(kind2.mul(0.18).add(0.14)), Pw.y, Pw.a));
    put(max(plinth, thing).mul(inWindow(Pw)).mul(step(0.2, ph)), mix(mix(vec3(0.86, 0.84, 0.8), vec3(0.2, 0.2, 0.21), step(0.6, h2)), muted(kind2), thing), Pw.t, Pw.z);
    for (const [z0, s] of [[2.0, 1.3], [4.4, 2.9]]) {
      const P = plane(f(z0).add(h1.mul(0.4)));
      const c2 = floor(P.x.add(f(s)).div(2.8)), lx = P.x.add(f(s)).sub(c2.add(0.5).mul(2.8)), th = hash(c2.mul(2.3).add(rid).add(s));
      const there = step(0.15, th).mul(inside(P)).mul(step(f(z0).add(1.2), D));
      const tableM = sp(-0.7, 0.7, lx, P.a).mul(sp(0.82, 0.86, P.y, P.a)).add(sp(-0.6, 0.6, lx, P.a).mul(sp(0, 0.82, P.y, P.a)));
      const ic = floor(lx.div(0.28)), ih = hash(ic.add(th.mul(17))), iw = ih.mul(0.05).add(0.05);
      const item = sp(iw.negate(), iw, fract(lx.div(0.28)).sub(0.5).mul(0.28), P.a).mul(sp(0.86, ih.mul(0.2).add(0.92), P.y, P.a)).mul(sp(-0.6, 0.6, lx, P.a)).mul(step(0.25, ih));
      const tc = mix(vec3(0.84, 0.82, 0.78), vec3(0.55, 0.42, 0.3), step(0.5, th));
      put(min(tableM.add(mix(item, item.mul(0.4), smooth(P.a))), 1).mul(there), mix(tc.mul(mix(float(0.75), float(1), sp(0.8, 0.9, P.y, P.a))), muted(ih), item), P.t, P.z);
    }
    const P = plane(D.sub(1.8));
    put(sp(W.mul(0.55), W.sub(0.4), P.x, P.a).mul(sp(0, 1.0, P.y, P.a)), mix(vec3(0.24, 0.24, 0.26), vec3(0.85), sp(0.95, 1.0, P.y, P.a)), P.t, P.z);
  });
  // A shopper standing in about one shop in three (not in dining rooms: those people sit).
  const zp = f(2.4).add(h2.mul(max(D.sub(4.2), 0))), P = plane(zp), xc = W.mul(h3.mul(0.6).add(0.2)), lp = P.x.sub(xc);
  const legs = sp(-0.15, -0.03, lp, P.a).add(sp(0.03, 0.15, lp, P.a)).mul(sp(0, 0.88, P.y, P.a));
  const wide = mix(float(0.21), float(0.06), smoothstep(1.3, 1.48, P.y).pow(2)), torso = smoothstep(wide, wide.add(P.a), abs(lp)).oneMinus().mul(sp(0.86, 1.54, P.y, P.a)), head = smoothstep(0.1, P.a.add(0.1), vec2(lp, P.y.sub(1.62).mul(0.85)).length()).oneMinus();
  const pc = mix(mix(vec3(0.2, 0.22, 0.28), muted(hash(rid.add(66.6))), torso), mix(pickC(SKIN, hash(rid.add(12.1))), vec3(0.08, 0.06, 0.05), smoothstep(1.65, P.a.add(1.65), P.y.add(abs(lp).mul(0.5)))), head);
  put(min(legs.add(torso).add(head), 1).mul(step(0.66, h4)).mul(kR.oneMinus()).mul(open), pc, P.t, P.z);
  // How bright by kind: dining dim and warm, cafés a little dim, stores bright.
  // (closed after dark: the lights left on low)
  return col.mul(trading.oneMinus().mul(uNight).mul(0.45).oneMinus()).mul(kR.mul(0.7).add(kF.mul(0.92)).add(kC.add(kD).mul(1.02)).add(kS.add(kG).mul(1.08)));
}
// Hanging garments seen edge-on along a rail at height `top`: 5.5 cm each, in runs of one colour (one line in its
// sizes), lengths by run; settling to the run's colour once a pixel spans a few centimetres.
function garmentsMask(along, y, top, a) {
  const run = floor(along.div(0.5)), len = hash11(run.mul(1.7).add(top * 3)).mul(0.35).add(0.55);
  return smoothstep(float(top).sub(len).sub(a), float(top).sub(len), y).mul(smoothstep(float(top), float(top).add(a), y).oneMinus());
}
function garments(along, y, top, seed, a) {
  const run = floor(along.div(0.5)), g = fract(along.div(0.055));
  const c = mix(pickMuted(hash11(run.mul(2.3).add(seed))), vec3(0.45), 0.15);
  const edge = smoothstep(0.0, 0.18, g).mul(smoothstep(0.82, 1, g).oneMinus()), fold = mix(mix(float(0.55), float(1), edge), float(0.85), smoothstep(0.012, 0.04, a));
  return c.mul(fold).mul(hash11(floor(along.div(0.055)).add(seed)).mul(0.16).add(0.88));
}
// Shelving to 2.1 m: shelves every 0.4 m with a dark price rail, product facings in runs of one colour (a run 0.45 m,
// each item 8–18 cm wide and a share of the shelf high, some with a pale label), dark gaps behind; even from afar.
function goods(along, y, seed, a) {
  const yy = y.sub(0.12).div(0.4), si = floor(yy), sy = fract(yy), run = floor(along.div(0.45)), gs = hash11(run.mul(1.3).add(si.mul(7.7)).add(seed));
  const cw = fract(gs.mul(13.1)).mul(0.15).add(0.09), ix = fract(along.div(cw)), ih = gs.mul(0.4).add(0.4);
  const item = smoothstep(0.06, float(0.06).add(a.div(cw)), ix).mul(smoothstep(0.94, float(0.94).add(a.div(cw)), ix).oneMinus())
    .mul(smoothstep(0.08, 0.1, sy)).mul(smoothstep(ih, ih.add(a.div(0.4)), sy).oneMinus());
  // Three runs in five are pale packets with a coloured label, as most groceries and medicines are: all in deep colours they read as books.
  const pale = step(0.4, fract(gs.mul(3.7))), hue = mix(pickMuted(gs), vec3(0.45), 0.12), c = mix(hue, vec3(0.74, 0.73, 0.7), pale.mul(0.8));
  const label = smoothstep(0.35, 0.37, sy.div(ih)).mul(smoothstep(0.62, 0.64, sy.div(ih)).oneMinus()).mul(step(0.3, fract(gs.mul(7.3))));
  const detail = mix(mix(vec3(0.16, 0.16, 0.17), mix(c, mix(vec3(0.88, 0.86, 0.8), hue, pale), label.mul(0.75)), item), vec3(0.33, 0.34, 0.36), smoothstep(0.06, 0.08, sy).oneMinus());
  // Past the size where single items show: the shelves still do, as rows of small mixed goods with a dark gap over each; whole runs
  // in one colour read as a patchwork quilt from across the street.
  const bit = hash11(floor(along.div(0.15)).add(si.mul(5.3)).add(seed)), blur = smoothstep(0.03, 0.12, a), gap = smoothstep(ih.sub(0.1), ih.add(0.12), sy), rail = smoothstep(0.05, 0.14, sy).oneMinus();
  const mixed = mix(vec3(0.27, 0.255, 0.24), c.mul(bit.mul(0.7).add(0.55)), blur.oneMinus().mul(0.3).add(0.12));
  const far = mix(mix(mixed, vec3(0.12), gap.mul(0.8)), vec3(0.34, 0.34, 0.35), rail.mul(0.7)).toVar();
  return mix(detail, mix(far, vec3(0.215, 0.205, 0.195), smoothstep(0.1, 0.25, a)), smoothstep(0.012, 0.04, a));
}
// Bottles on the shelves behind a bar: 1.2–2.3 m, three shelves, narrow amber, green and clear shapes.
function bottles(along, y, seed, a) {
  const yy = y.sub(1.2).div(0.37), sy = fract(yy), bx = fract(along.div(0.09)), bi = floor(along.div(0.09)), h = hash11(bi.add(floor(yy).mul(5.1)).add(seed));
  const neck = mix(float(0.18), float(0.08), smoothstep(0.55, 0.62, sy));
  const body = smoothstep(neck, neck.add(0.04), abs(bx.sub(0.5))).oneMinus().mul(smoothstep(0.05, 0.07, sy)).mul(smoothstep(0.8, 0.82, sy).oneMinus()).mul(step(0.2, h));
  const c = mix(mix(vec3(0.55, 0.32, 0.12), vec3(0.18, 0.35, 0.2), step(0.45, h)), vec3(0.7, 0.72, 0.7), step(0.8, h));
  const detail = mix(vec3(0.12, 0.09, 0.07), c, body);
  return mix(mix(detail, vec3(0.3, 0.22, 0.14), smoothstep(0.012, 0.04, a)), vec3(0.3, 0.22, 0.16), smoothstep(0.05, 0.06, sy).oneMinus());
}
const hash11 = x => { const q = fract(x.mul(0.1031)); const r = q.mul(q.add(33.33)); return fract(r.mul(r.add(r))); };
const pickMuted = h => MUTED.slice(1).reduce((c, s, i) => mix(c, vec3(s.r, s.g, s.b), step((i + 1) / MUTED.length, h)), vec3(MUTED[0].r, MUTED[0].g, MUTED[0].b));

// Facade relief by type, drawn by facadeparts.js: a likeness of no building in particular, but the kinds of facade a
// city of this age has, so its towers aren't all smooth boxes. Each outline's choice is seeded by its own index (its
// tiers share it) and drawn from its own generator, so the other choices (styleFor, balconies, the roof kit) don't move.
//   Curtain-wall towers (20 m and up) with no measured window rhythm: two in five get vertical fins at the mullions
//   (every bay or every second, 0.14–0.26 m wide and 0.35–0.75 m deep, pale aluminium, dark or bronze); about three
//   in ten get spandrel bands standing 0.1–0.22 m proud at each floor (the painted glass shortened to 60% of the
//   storey to match); the rest stay flush. One whose measured rhythm is ribbons (wide, short windows) gets bands.
//   Offices with punched windows (12 m and up, no measured rhythm): nearly half become ribbon windows, 1.5 m panes
//   94% of the bay wide between spandrels in the wall colour standing 8–18 cm proud.
//   Towers of 45 m and up (glass, punched or flats): half get a louvred plant screen round the top of the roof, set in
//   1.2–2.7 m from the edge and 3.2–5.8 m tall (only on the piece nothing stands over). Of 60 m and up, about a third
//   get a lit crown at night (FLAG.crown; and their screen washed with light).
// May change st's window rhythm (ribbons, banded glass) and flags (crown). → { fin, band, screen, lit }
const FIN = ["#d4d6d3", "#c5c9c8", "#3d4347", "#4a4f53", "#7d6c58"].map(C);
const BAND = ["#e2e0da", "#d6d4cc", "#c9c6bd", "#3f454a", "#5b6166"].map(C);
const SCREENS = ["#9ea3a6", "#8a8f92", "#b4b6b3", "#5d6367"].map(C);
const pickAt = (list, x) => list[Math.min(list.length - 1, Math.floor(x * list.length))];
function articulate(b, k, st) {
  const o = b.of != null ? data.buildings[b.of] : b, r = rng(9001 + (b.of ?? k) * 131);
  const kind = r(), look = r(), size = r(), every = r(), scr = r(), lit = r(), sc = r(), a = {};
  if (b.open || b.hidden) return a;
  const office = !o.use || o.use === "off" || o.use === "edu" || o.use === "civ";
  if (st.style === FACADE.glass && b.h >= 20) {
    const ribbons = o.win && o.win[1] >= 0.85 && o.win[2] <= 0.65;
    if (ribbons || (!o.win && kind >= 0.4 && kind < 0.7)) {
      a.band = { d: 0.1 + size * 0.12, col: pickAt(BAND, look) };
      if (!o.win) { st.wh = 0.6; if (o.gs == null) st.gs = st.ww * st.wh; }
    } else if (!o.win && kind < 0.4) a.fin = { every: every < 0.55 ? 1 : 2, w: 0.14 + size * 0.12, d: 0.35 + size * 0.4, col: pickAt(FIN, look) };
  } else if (st.style === FACADE.punched && office && !o.win && b.h >= 12 && kind < 0.45) {
    st.bay = 1.5; st.ww = 0.94; st.wh = o.gs != null ? Math.min(0.7, Math.max(0.3, o.gs / 0.94)) : 0.46; st.gs = st.ww * st.wh;
    a.band = { d: 0.08 + size * 0.1, col: st.wall.clone().offsetHSL(0, 0, 0.04) };
  }
  if (b.h >= 45 && scr < 0.5 && (st.style === FACADE.glass || st.style === FACADE.punched || st.style === FACADE.flats))
    a.screen = { inset: 1.2 + sc * 1.5, h: 3.2 + sc * 2.6, col: pickAt(SCREENS, look) };
  if (b.h >= 60 && lit < 0.35) { st.flags |= FLAG.crown; a.lit = 1; }
  return a;
}
// The relief's boxes for one piece (world metres), laid out as the facade shader lays out its storeys and bays, so
// bands cover the painted spandrels and fins stand on the mullions: storeys from the first floor at ref + g0, bays at
// whole multiples of the bay along the wall (u = dot(xz, (−nz, nx)), as the shader measures it). Not on the ground
// storey, and only above whatever stands within 2 m of the wall (a party wall, a podium), as balconies.
const MAX_RELIEF = 60000;
function relief(b, k, st, a, ref, ground, top, shaped, feet, out, deck = top) {
  if (!a.fin && !a.band && !a.screen) return;
  const ox = data.meta.width / 2, oz = data.meta.height / 2, S_ = st.storey, L0 = ref + groundStorey(st.style, S_), lid = top - parapetOf(st.style);
  const head = HEAD[st.style], foot = ground + (b.mh || 0) + 0.3;
  for (const ring of (a.fin || a.band) ? b.rings.slice(0, b.n || 1) : []) {
    const m = ring.length / 2;
    for (let e = 0; e < m; e++) {
      const ax = ring[2 * e], ay = ring[2 * e + 1], bx = ring[2 * ((e + 1) % m)], by = ring[2 * ((e + 1) % m) + 1], len = Math.hypot(bx - ax, by - ay);
      if (len < 3 || out.fins.length + out.bands.length > MAX_RELIEF) continue;
      const ux = (bx - ax) / len, uy = (by - ay) / len, mx = (ax + bx) / 2, my = (ay + by) / 2;
      let nx = uy, ny = -ux;
      if (inFlat(mx + nx * 0.3, my + ny * 0.3, ring)) { nx = -nx; ny = -ny; }
      let block = -Infinity;
      for (const t of [0.15, 0.5, 0.85]) block = Math.max(block, feet.topAt(ax + (bx - ax) * t + nx * 2, ay + (by - ay) * t + ny * 2, k));
      const y0 = Math.max(L0, foot, block + 0.3, hiddenTo(k, nx, ny, mx - ox, my - oz));   // (above a wall that hides this one too)
      if (y0 > lid - 1) continue;
      const X0 = ax - ox, Z0 = ay - oz, X1 = bx - ox, Z1 = by - oz;
      if (a.band) {
        const { d, col: c } = a.band;
        for (let j = 0; ; j++) {
          let yb = L0 + (j - 1) * S_ + head * S_, yt = L0 + j * S_ + (head - st.wh) * S_;
          if (yb >= lid) break;
          yb = Math.max(yb, y0);
          if (yt >= lid - 0.05) yt = top;                   // the last runs on up the parapet
          if (yt - yb < 0.15) continue;
          out.bands.push([mx - ox, my - oz, ux, uy, nx, ny, len + 2 * d, yb, yt, d, c.r, c.g, c.b]);
        }
      }
      if (a.fin) {
        const { every, w, d, col: c } = a.fin, step = st.bay * every;
        const uA = -ny * X0 + nx * Z0, uB = -ny * X1 + nx * Z1, lo = Math.min(uA, uB) + 0.4, hi = Math.max(uA, uB) - 0.4;
        for (let i = Math.ceil(lo / step); i * step <= hi; i++) {
          const f = (i * step - uA) / (uB - uA);
          out.fins.push([X0 + (X1 - X0) * f, Z0 + (Z1 - Z0) * f, ux, uy, nx, ny, y0, top + 0.3, w, d, c.r, c.g, c.b]);
        }
      }
    }
  }
  if (a.screen && !shaped) {
    const ring = b.rings[0];
    let cx = 0, cy = 0, A = 0;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) { const cr = ring[j] * ring[i + 1] - ring[i] * ring[j + 1]; A += cr; cx += (ring[j] + ring[i]) * cr; cy += (ring[j + 1] + ring[i + 1]) * cr; }
    if (Math.abs(A) / 2 < 150) return;
    cx /= 3 * A; cy /= 3 * A;
    if (feet.topAt(cx, cy, k) > top - 0.5) return;              // something stands over it: not the top
    const inner = insetRing(ring, a.screen.inset, inFlat);
    if (!inner) return;
    const n = inner.length / 2, { h, col: c } = a.screen;
    for (let i = 0; i < n; i++) {
      const x0 = inner[2 * i], y0 = inner[2 * i + 1], x1 = inner[2 * ((i + 1) % n)], y1 = inner[2 * ((i + 1) % n) + 1], len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 0.3) continue;
      const ux = (x1 - x0) / len, uy = (y1 - y0) / len, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
      let nx = uy, ny = -ux;
      if (inFlat(mx + nx * 0.3, my + ny * 0.3, inner)) { nx = -nx; ny = -ny; }
      out.screens.push([mx - ox, my - oz, ux, uy, nx, ny, len + 0.16, deck, top + h, c.r, c.g, c.b, a.lit ? 1 : 0]);
    }
  }
}

// Pale grey for small air-conditioning units. (Until 21 Dec 2026 roofs the LiDAR didn't measure flat got plant made
// up by rule here, roofKit: a plant room and lift overrun on towers, units at random spots, now and then a tank. They
// didn't match the photo under them and read as random cubes; the photo and the LiDAR relief carry those roofs now.)
const UNIT = C("#d9d7d0");
// Roof shapes from the LiDAR (tools/cbd/roofshapes.mjs; roofshapes.bin, gzip inflated by the loader): per
// building, the eave its walls stop at and a mesh of its roof surface (clipped to the footprint, with a skirt down
// to the eave along the walls: gable ends, a dome's drum, a parapet), and for parts or tiers standing on such a
// roof a lower floor. → { roofs: Map(k → { eave, x0, y0, verts, idx, roofTris }), floors: Map(k → mh) }
export function parseRoofShapes(buf) {
  const dv = new DataView(buf.buffer || buf, buf.byteOffset || 0), roofs = new Map(), floors = new Map();
  if (String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)) !== "FLRS" || dv.getUint32(4, true) !== 2) return null;
  let o = 12;
  for (let n = dv.getUint32(8, true); n > 0; n--) {
    const k = dv.getUint16(o, true), kind = dv.getUint8(o + 2); o += 3;
    if (kind === 2) { floors.set(k, dv.getFloat32(o, true)); o += 4; continue; }
    const eave = dv.getFloat32(o, true), x0 = dv.getFloat32(o + 4, true), y0 = dv.getFloat32(o + 8, true);
    const nv = dv.getUint32(o + 12, true), nt = dv.getUint32(o + 16, true), counts = [0, 1].map(i => dv.getUint32(o + 20 + 4 * i, true)); o += 28;
    const verts = new Uint16Array(nv * 3); for (let i = 0; i < nv * 3; i++, o += 2) verts[i] = dv.getUint16(o, true);
    const big = nv > 65535, idx = new Uint32Array(nt * 3);
    for (let i = 0; i < nt * 3; i++) { idx[i] = big ? dv.getUint32(o, true) : dv.getUint16(o, true); o += big ? 4 : 2; }
    roofs.set(k, { eave, x0, y0, verts, idx, counts });
  }
  return { roofs, floors };
}

// An extrusion without its top cap (a shaped roof stands there instead). Caps are group 0, sides group 1.
function withoutTopCap(g, topY) {
  const P = g.attributes.position.array, cap = g.groups.find(x => x.materialIndex === 0);
  if (!cap) return g;
  const keep = [];
  for (let v = cap.start; v < cap.start + cap.count; v += 3) if (![0, 1, 2].every(i => Math.abs(P[(v + i) * 3 + 1] - topY) < 1e-3)) keep.push(v);
  const n = g.attributes.position.count - cap.count + keep.length * 3, out = new THREE.BufferGeometry();
  for (const name of Object.keys(g.attributes)) {
    const a = g.attributes[name], w = a.itemSize, arr = new Float32Array(n * w);
    let o = 0;
    for (const v of keep) { arr.set(a.array.subarray(v * w, (v + 3) * w), o); o += 3 * w; }
    for (let v = 0; v < g.attributes.position.count; v++) if (v < cap.start || v >= cap.start + cap.count) { arr.set(a.array.subarray(v * w, (v + 1) * w), o); o += w; }
    out.setAttribute(name, new THREE.BufferAttribute(arr, w));
  }
  out.addGroup(0, keep.length * 3, 0); out.addGroup(keep.length * 3, n - keep.length * 3, 1);
  g.dispose();
  return out;
}

// A shaped roof as triangles: the faces looking up first (roof colour; these turn pink when the
// building is wet, userData.up of them), then steep faces and the skirt (wall colour).
function shapedRoof(sh, ground, ox, oz, roof, wall) {
  const { verts: V, idx: I, x0, y0 } = sh, nt = I.length / 3, at = i => [x0 + V[i * 3] / 100 - ox, ground + V[i * 3 + 2] / 100, y0 + V[i * 3 + 1] / 100 - oz];
  const up = [], steep = [];
  for (let t = 0; t < nt; t++) {
    const a = at(I[t * 3]), b = at(I[t * 3 + 1]), c = at(I[t * 3 + 2]);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, L = Math.hypot(nx, ny, nz) || 1;
    (t < sh.counts[0] && ny / L > 0.3 ? up : steep).push([a, b, c, nx / L, ny / L, nz / L]);
  }
  const all = [...up, ...steep], n = all.length * 3, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  all.forEach((T, t) => {
    const c = t < up.length ? roof : wall;
    for (let i = 0; i < 3; i++) { const o = (t * 3 + i) * 3; pos.set(T[i], o); nor[o] = T[3]; nor[o + 1] = T[4]; nor[o + 2] = T[5]; col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b; }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  // Smooth across gentle bends (a dome, a saddle), sharp at ridges, hips and steps.
  const out = toCreasedNormals(g, 0.55);
  out.userData.up = up.length * 3;
  return out;
}

// What stands on a flat roof as the LiDAR saw it (tools/cbd/roofplant.mjs): boxes squared to the building, from the
// drawn roof up to their measured tops. A block of 150 m² or more and 3 m or more tall is a setback storey or a plant
// room clad like the building, so it takes the building's facade; the rest are plant, a tone darker than the roof (the
// small ones the pale grey of air-conditioning units). On a tower with a plant screen (articulate), blocks 2.5 m or
// more tall are wrapped in louvres instead of standing bare. Returns [{ g, top, tone, col, styled, style, frame }].
// A traced outline (local metres, x east, y south) as a prism from y0 to y1, its faces as a box's (non-indexed, uv).
function prism(ring, ox, oz, y0, y1) {
  const pts = [];
  for (let i = 0; i < ring.length; i += 2) pts.push(new THREE.Vector2(ring[i] - ox, -(ring[i + 1] - oz)));
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: y1 - y0, bevelEnabled: false, curveSegments: 1 });
  g.rotateX(-Math.PI / 2);                                        // shape (x, −z) to the ground plane, extruded up
  g.translate(0, y0, 0);
  const ng = g.index ? g.toNonIndexed() : g;
  ng.clearGroups();
  return ng;
}
function measuredPlant(b, [lid, boxes, shapes = []], ox, oz, top, wall, st, art, rel) {
  const out = [], base = b.base * W.vex;
  const traced = new Map(shapes.map(sh => [sh[0], sh]));         // boxes drawn as their 0.5 m outlines (roofplant.mjs)
  boxes.forEach(([x, y, hu, hv, ang, h], bi) => {
    if (h < GEO_MIN) return;                                      // in the relief (roofrelief.mjs flattens only the rest)
    const sh = traced.get(bi);
    const t = base + lid + (sh ? sh[2] : h), hh = t - top;
    if (hh < 0.4) return;
    let g;
    if (sh) {
      g = prism(sh[1], ox, oz, top, t);
      if (sh[3] && sh[4] > sh[2] + 0.5) {                         // a lift overrun or tank standing on it
        const tu = base + lid + sh[4], gu = prism(sh[3], ox, oz, t - 0.05, tu);
        g = mergeGeometries([g, gu]);
      }
    } else {
      g = new THREE.BoxGeometry(hu * 2, hh, hv * 2).toNonIndexed();
      g.rotateY(-ang);
      g.translate(x - ox, top + hh / 2, y - oz);
    }
    const area = 4 * hu * hv, styled = area >= 150 && hh >= 3 && st.style !== FACADE.plain;
    // Fans only where a source shows a cooling tower: none yet (the 0.5 m roof photo doesn't resolve fans reliably;
    // half these boxes used to get fans by chance). roofLook still draws them for a box whose frame says so.
    const fan = 0;
    out.push({ g, top: sh && sh[3] ? base + lid + Math.max(sh[2], sh[4]) : t, tone: styled ? 1 : hh >= 2 ? 0.86 : 1,
      col: styled ? wall : hh < 2 && area < 12 ? UNIT : null, styled, style: PLANT.measured, frame: [x, y, ang, hu, hv, fan] });
    if (art.screen && hh >= 2.5 && !styled && !sh) {
      const c = art.screen.col, cs = Math.cos(ang), sn = Math.sin(ang);
      for (const [su, sv, L] of [[1, 0, hv], [-1, 0, hv], [0, 1, hu], [0, -1, hu]]) {
        const nx = su * cs - sv * sn, ny = su * sn + sv * cs, d = su ? hu : hv;       // out of this face (local x, y)
        rel.screens.push([x - ox + nx * d, y - oz + ny * d, -ny, nx, nx, ny, 2 * L + 0.32, top, t + 0.3, c.r, c.g, c.b, art.lit ? 1 : 0]);
      }
    }
  });
  return out;
}

// A plant box's frame for the shader (roofLook): its centre in world metres, angle and fans in facade3, its half
// length and width in facade2.y and z.
function plantFrame(g, [x, y, ang, hu, hv, fan], ox, oz) {
  const n = g.attributes.position.count, f2 = g.attributes.facade2.array, f3 = g.attributes.facade3.array;
  for (let v = 0; v < n; v++) { f2[v * 4 + 1] = hu; f2[v * 4 + 2] = hv; f3[v * 4] = x - ox; f3[v * 4 + 1] = y - oz; f3[v * 4 + 2] = ang; f3[v * 4 + 3] = fan; }
}
// Roof faces marked for roofLook: facade3 = (kind, the building's main wall direction, 0, 0).
// (A whole turn on for a small one: the walls' part of the shader divides by the same number, and near 0 the roof came out black.)
function roofMark(g, start, count, kind, a, upOnly = false) {
  const ang = a > 1 ? a : a + 2 * Math.PI;
  const f3 = g.attributes.facade3.array, N = g.attributes.normal.array;
  for (let v = start; v < start + count; v++) if (!upOnly || N[v * 3 + 1] > 0.9) { f3[v * 4] = kind; f3[v * 4 + 1] = ang; f3[v * 4 + 2] = 0; f3[v * 4 + 3] = 0; }
}
// The direction of a building's longest wall, as an angle in the ground plane (world x toward world z).
function mainAngle(b) {
  const r = b.rings[0]; let best = 0, ang = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const dx = r[i] - r[j], dy = r[i + 1] - r[j + 1], L = dx * dx + dy * dy;
    if (L > best) { best = L; ang = Math.atan2(dy, dx); }
  }
  return ang;
}
// A parapet round a flat roof: each outer ring and the same ring moved in by the coping's width w (insetRing), and
// round each courtyard its ring moved out into the roof. Null when an outer ring can't be moved in cleanly (a thin
// wing, a sharp notch, over 80 corners): that roof stays flush; a courtyard that can't is left without a rim.
function parapetRing(b, w) {
  const out = [], n = b.n || 1;
  for (const ring of b.rings.slice(0, n)) {
    const inner = insetRing(ring, w, inFlat);
    if (!inner) return null;
    out.push([ring, inner, false]);
  }
  for (const ring of b.rings.slice(n)) {
    const inner = insetRing(ring, -w, (x, y, r) => !inFlat(x, y, r));
    if (inner) out.push([ring, inner, true]);
  }
  return out;
}
// The parapet as triangles: its outer face from the roof up to the walls' top (it carries on the facade), a coping
// on top, darker than the wall (the dark rim the photo shows round nearly every roof), and its inner face down to
// the roof. userData.coping: [first vertex, count] of the coping.
function parapetGeometry(rings, ox, oz, y0, y1, wall) {
  const pos = [], nor = [], col = [], inner = wall.clone().multiplyScalar(0.8), cop = wall.clone().multiplyScalar(0.62);
  const tri = (A, B, C, N, c) => {
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
    const d = (uy * vz - uz * vy) * N[0] + (uz * vx - ux * vz) * N[1] + (ux * vy - uy * vx) * N[2];
    for (const P of d >= 0 ? [A, B, C] : [A, C, B]) { pos.push(...P); nor.push(...N); col.push(c.r, c.g, c.b); }
  };
  const quad = (A, B, C, D, N, c) => { tri(A, B, C, N, c); tri(A, C, D, N, c); };
  const faces = [], coping = [];
  for (const [o, i, hole] of rings) {
    const n = o.length / 2;
    for (let a = 0; a < n; a++) {
      const b = (a + 1) % n, ax = o[2 * a], ay = o[2 * a + 1], bx = o[2 * b], by = o[2 * b + 1], L = Math.hypot(bx - ax, by - ay);
      if (L < 1e-3) continue;
      let nx = (by - ay) / L, ny = -(bx - ax) / L;                  // outward, local metres
      if (inFlat((ax + bx) / 2 + nx * 0.05, (ay + by) / 2 + ny * 0.05, o) !== !!hole) { nx = -nx; ny = -ny; }   // round a courtyard, into it
      const P = (x, y, h) => [x - ox, h, y - oz];
      const ix = i[2 * a], iy = i[2 * a + 1], jx = i[2 * b], jy = i[2 * b + 1];
      faces.push(() => quad(P(ax, ay, y0), P(bx, by, y0), P(bx, by, y1), P(ax, ay, y1), [nx, 0, ny], wall));
      faces.push(() => quad(P(ix, iy, y0), P(jx, jy, y0), P(jx, jy, y1), P(ix, iy, y1), [-nx, 0, -ny], inner));
      coping.push(() => quad(P(ax, ay, y1), P(bx, by, y1), P(jx, jy, y1), P(ix, iy, y1), [0, 1, 0], cop));
    }
  }
  faces.forEach(f => f()); const c0 = pos.length / 3; coping.forEach(f => f());
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.userData.coping = [c0, pos.length / 3 - c0];
  return g;
}


// Roof colour: from the aerial photo survey where it could read one (median inside the footprint), else the
// default greys. Photo colours carry the day's light and haze, so they are lifted a little and pulled a third
// of the way toward the default, which keeps red tiles red and pale membranes pale without looking pasted on.
function roofColour(k, b) {
  const base = b.h >= 45 ? ROOF_TALL : ROOF, hex = data.survey?.roofs?.[b.of ?? k];   // a tower tier takes its outline's
  if (!hex) return base;
  // Pale roofs pick up the sky in the photo; take the blue cast out of anything cool-hued.
  const c = new THREE.Color(hex), hsl = c.getHSL({});
  if (hsl.h > 0.45 && hsl.h < 0.75) c.setHSL(hsl.h, Math.min(hsl.s, 0.06), hsl.l);
  return c.offsetHSL(0, 0.04, 0.05).lerp(base, 0.33);
}

let balconyGroup = null, atlas = null;
export const shopSigns = { placed: 0, dropped: 0, names: 0, at: [] };   // for console checks
// How high building k's walls are drawn, and its measured flat roof (roofplant.json) if it has one.
function wallsTo(k) {
  const b = data.buildings[k], cut = handCut(k), shape = cut == null && data.roofShapes?.roofs.get(k), lp = cut == null && !shape && data.roofPlant?.[k];
  let wallTop = shape ? shape.eave : b.h;
  if (lp && lp[1].length && lp[0] + Math.max(...lp[1].map(x => x[5])) >= b.h - 0.6) wallTop = Math.min(b.h, lp[0] + 0.9);
  return { lp, wallTop };
}
export const buildCity = (...a) => whole(cityPieces(...a));
export function* cityPieces(scene) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh = null; }
  if (balconyGroup) { scene.remove(balconyGroup); balconyGroup.children.forEach(c => c.geometry.dispose()); balconyGroup = null; }
  buildFacadeParts(scene, { fins: [], bands: [], screens: [] });
  buildShopDetail(scene, null);
  if (S.scene !== "cbd" || !data) return;
  const ox = data.meta.width / 2, oz = data.meta.height / 2, parts = [];
  uRoofTile.value.set(ox, oz, 1 / data.meta.width, 1 / data.meta.height);
  roofs = new Map(); shown = new Map(); frontage = []; canopyPosts.length = 0;
  const doors = doorIndex(ox, oz), feet = footIndex(), slabs = [], refs = new Map(), rel = { fins: [], bands: [], screens: [] };
  // Which buildings have shopfronts of their own (styleFor's rule, drawn again with the same seed), for the plain ones between the named.
  const shops = yield* placeShops(data.buildings, { ox, oz, skip: k => LANDMARKS.has(k), awnings: data.footpath?.awnings, fronted: k => !!(styleFor(data.buildings[k], rng(7001 + k * 131)).flags & FLAG.shop) });
  if (atlas) atlas.tex.dispose();
  yield;
  atlas = nameAtlas(shops.names, shops.runs, quality === "low" ? 0.5 : 1);
  Object.assign(shopSigns, { placed: shops.placed, dropped: shops.dropped, names: shops.names.length, at: shops.at });
  yield; findTwins(data.buildings, shops.runs, { ox, oz, top: k => data.buildings[k].base * W.vex + (LANDMARKS.has(k) ? data.buildings[k].h : handCut(k) ?? wallsTo(k).wallTop), fixed: k => LANDMARKS.has(k) });   // walls lying on another building's
  let offset = 0; yield;
  const one = (b, k) => {
    if (b.hidden || LANDMARKS.has(k)) return;   // landmarks.js draws those by hand
    const r = rng(7001 + k * 131), st = styleFor(b, r), art = articulate(b, k, st), wall = st.wall, roof = roofColour(k, b);
    // A roof shaped from the LiDAR (roofshapes.bin): the walls stop at its eave and the mesh stands on them. A part
    // or tier standing on such a roof may start lower (at that roof's eave), so it doesn't float over a pitch.
    const cut = handCut(k);                        // only the ground storey, up to this height: mainwalk/index.js draws the rest
    const shape = cut == null && data.roofShapes?.roofs.get(k), mh = data.roofShapes?.floors.get(k) ?? b.mh;
    const bottom = b.open ? Math.max(mh || 0, b.h - 0.6) : mh || 0, grounded = bottom === 0;
    // A flat roof measured from the LiDAR (roofplant.json): what stands on it, and the roof's own level, to which the
    // walls drop when that plant is what lifted the building's height (its 90th percentile) above the roof.
    const { lp, wallTop } = wallsTo(k);
    // A flat roof lies a parapet's height under the walls' top (parapetRing): the roof plant stands on it. A piece
    // standing on another reaches 1.5 m down into it, so no slit shows under it over the lowered roof below.
    const ang = mainAngle(b), par = cut == null && !shape && !b.open && wallTop - bottom >= 3 && parapetRing(b, wallTop >= 15 ? 0.35 : 0.25);
    const pd = !par ? 0 : lp && lp[0] < wallTop - 0.3 ? Math.min(1.4, Math.max(0.4, wallTop - lp[0])) : wallTop >= 15 ? 0.95 : wallTop >= 7 ? 0.7 : 0.45;
    const under = grounded || b.open ? 0 : Math.min(1.5, bottom);
    const depth = (cut ?? wallTop - pd) - bottom + under + (grounded ? SINK : 0);
    if (depth <= 0.2) return;
    let g;
    try { g = new THREE.ExtrudeGeometry(shapesOf(b, ox, oz), { depth, bevelEnabled: false, curveSegments: 1 }); }
    catch { return; }                               // a degenerate footprint: skip it rather than stop the build
    g.rotateX(-Math.PI / 2);
    g.translate(0, b.base * W.vex + bottom - under - (grounded ? SINK : 0), 0);
    if (shape) g = withoutTopCap(g, b.base * W.vex + wallTop);
    // Colour: caps (group 0) as roof, sides (group 1) as wall.
    const n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (const grp of g.groups) {
      const c = grp.materialIndex === 0 ? roof : wall;
      for (let v = grp.start; v < grp.start + grp.count; v++) { col[v * 3] = c.r; col[v * 3 + 1] = c.g; col[v * 3 + 2] = c.b; }
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const ground = b.base * W.vex, top = ground + wallTop;
    // The street level the storeys count from: at the door, else the middle of the levels round the walls; a tier
    // or raised part takes its outline's, so its floors line up with the podium's.
    const beside = grounded ? streetLevels(g) : null;
    let ref = refs.get(b.of ?? k);
    if (ref === undefined) {
      const d = data.buildings[b.of ?? k].door;
      ref = d ? besideOld(d[0] - ox, d[1] - oz, d[2], d[3]) : beside?.ends.length ? median(beside.ends) : ground;
      refs.set(b.of ?? k, ref);
    }
    g.setAttribute("facade", facadeAttr(n, ref, top, st.style));
    g.setAttribute("facade2", facade2Attr(g, st, grounded ? doors : null));
    g.setAttribute("facade3", facade3Attr(n, st));
    for (const grp of g.groups) if (grp.materialIndex === 0) roofMark(g, grp.start, grp.count, ROOF_CAP, ang);
    g.setAttribute("street", beside ? beside.attr : flatAttr(n, b.over ? ref - 12 : ref));   // (over a street: no lobby or shopfront on its lowest floor)
    const above = slabs.length;
    if ((st.style === FACADE.flats && st.bal !== 0) || st.bal > 0) balconies(b, k, st, ref, top, r, feet, slabs);
    if (grounded) underSlabs(shops.runs.get(k), slabs, above);
    shopAttrs(g, grounded ? shops.runs.get(k) : null, wallSpans(b, ox, oz));
    setBack(k, g);
    relief(b, k, st, art, ref, ground, top, !!shape || !!lp, feet, rel, top - pd);
    if (grounded && !b.open) addFrontage(b, st, ref, top, ox, oz, shops.runs.get(k));
    const cap = g.groups.find(grp => grp.materialIndex === 0);
    if (cap && !shape) roofs.set(k, { start: offset + cap.start, count: cap.count, col: roof });
    if (EDGE) edgeWalls.set(k, { start: offset, count: g.attributes.position.count });
    offset += g.attributes.position.count;               // shopAttrs may have cut the walls (caps come first and keep their places)
    g.clearGroups();
    delete g.attributes.uv;
    parts.push(g);
    if (par) {
      const pg = parapetGeometry(par, ox, oz, top - pd, top, wall);
      const pn = pg.attributes.position.count;
      setBack(k, pg);
      pg.setAttribute("facade", facadeAttr(pn, ref, top, st.style));
      pg.setAttribute("facade2", facade2Attr(pg, { storey: st.storey, flags: st.flags & ~FLAG.shop }, null));
      pg.setAttribute("facade3", facade3Attr(pn, st));
      roofMark(pg, pg.userData.coping[0], pg.userData.coping[1], COPING, ang);
      pg.setAttribute("street", flatAttr(pn, ref));
      parts.push(pg); offset += pn;
    }
    const posts = b.open ? postsUnder(b, data.buildings, { ox, oz, vex: W.vex }) : [];   // what holds an open roof up (canopies.js)
    if (posts.length) {
      const pg = postGeometry(posts, POST), pn = pg.attributes.position.count;
      pg.setAttribute("facade", facadeAttr(pn, ref, top, FACADE.plain));
      pg.setAttribute("facade2", facade2Attr(pg, { storey: STOREY[FACADE.plain], flags: 0 }, null));
      pg.setAttribute("facade3", facade3Attr(pn, rhythm(FACADE.plain, {})));
      pg.setAttribute("street", flatAttr(pn, ref));
      parts.push(pg); offset += pn;
      for (const p of posts) canopyPosts.push([p.x, p.z, p.r]);
    }
    if (shape) {
      const rg = shapedRoof(shape, ground, ox, oz, roof, wall);
      rg.setAttribute("facade", facadeAttr(rg.attributes.position.count, ref, top, FACADE.plain));
      rg.setAttribute("facade2", facade2Attr(rg, { storey: STOREY[FACADE.plain], flags: 0 }, null));
      rg.setAttribute("street", flatAttr(rg.attributes.position.count, ref));
      rg.setAttribute("facade3", facade3Attr(rg.attributes.position.count, rhythm(FACADE.plain, {})));
      roofMark(rg, 0, rg.userData.up, ROOF_CAP, ang);
      roofs.set(k, { start: offset, count: rg.userData.up, col: roof });
      offset += rg.attributes.position.count;
      parts.push(rg);
    }
    for (const plant of shape ? [] : lp ? measuredPlant(b, lp, ox, oz, top - pd, wall, st, art, rel) : []) {
      const pg = plant.g, pn = pg.attributes.position.count, pc = new Float32Array(pn * 3), c = (plant.col || roof).clone().multiplyScalar(plant.tone);
      for (let v = 0; v < pn; v++) { pc[v * 3] = c.r; pc[v * 3 + 1] = c.g; pc[v * 3 + 2] = c.b; }
      pg.setAttribute("color", new THREE.BufferAttribute(pc, 3));
      // A block big enough to be a setback storey takes the building's own facade; plant is plain.
      // Plant: louvred, with its box's frame for the fans on a cooling tower's top (roofLook).
      const ps = plant.styled ? st : { ...rhythm(FACADE.plain, {}), style: plant.style ?? FACADE.plain, storey: STOREY[FACADE.plain], flags: 0 };
      pg.setAttribute("facade", facadeAttr(pn, plant.styled ? ref : ground, plant.top, ps.style));
      pg.setAttribute("street", flatAttr(pn, plant.styled ? ref : ground));
      pg.setAttribute("facade2", facade2Attr(pg, { storey: ps.storey, flags: ps.flags & ~FLAG.shop }, null));
      pg.setAttribute("facade3", facade3Attr(pn, ps));
      if (plant.frame && !plant.styled) plantFrame(pg, plant.frame, ox, oz);
      else if (plant.styled) roofMark(pg, 0, pn, ROOF_CAP, ang, true);   // a setback storey's roof takes the photo too
      pg.clearGroups(); delete pg.attributes.uv;
      parts.push(pg); offset += pn;
    }
  };
  for (let k = 0; k < data.buildings.length; k++, yield) one(data.buildings[k], k);
  indexWalls(ox, oz); yield;
  if (!parts.length) return;
  for (const g of parts) if (!g.attributes.shopn) shopAttrs(g, null);   // roofs and plant: no signs (and street as a vec4)
  yield; const merged = mergeGeometries(parts); yield;
  for (const g of parts) g.dispose();
  // Two versions of the facade shader, shared by the city and the landmarks: the map view's (lite: nothing that only
  // shows within ~120 m) and the full one, which takes over near the ground once it has been compiled (setFacadeDetail).
  // The full shader is about four times the size and took ~4 s to compile on its own (Chrome, Dec 2026), so the first
  // view waits only for the lite one. The low tier draws the lite one always (it was already its version).
  facadeMats.map = quality === "low" && !params.has("fullfacade") ? phoneFacade({ names: atlas }) : facadeMaterial({ names: atlas, lite: true });
  facadeMats.full = quality === "low" ? facadeMats.map : facadeMaterial({ names: atlas });
  facadeUsers.clear(); facadeFull = false;   // new shaders: the full one is compiled again before it is drawn
  mesh = new THREE.Mesh(merged, facadeMats.map);
  useFacade(mesh);
  mesh.castShadow = mesh.receiveShadow = true; mesh.renderOrder = WALLS_AT;
  scene.add(mesh);
  releaseLater(merged, ["color"]);   // phones: the CPU copy goes once uploaded; colours stay for wet roofs (render/release.js)
  linkParts(); yield;
  balconyGroup = balconyMeshes(slabs); yield;
  if (balconyGroup) scene.add(balconyGroup);
  buildFacadeParts(scene, openAt(rel, data.doors?.carparks, ox, oz)); yield;
  fronts = shops.runs;
  buildShopDetail(scene, shops.runs, atlas);   // what stands out from the shopfronts, near the viewer
}
// The planned shopfront at a point of building k's wall (doors.js hangs street numbers clear of its sign), or null.
let fronts = null;
export const shopfrontAt = (nx, nz, x, z) => { for (const r of fronts?.values() || []) { const c = frontAt(r, nx, nz, x, z); if (c) return c; } return null; };

// The walls of a ground storey whose windows light up at night, for the light they throw on the pavement
// (nightlight.js): the cell width the facade shader lights them by (shops 8 m; otherwise the style's own
// window columns), how bright (shops 1, lobbies 0.6, small windows 0.35), and the building's seed.
function addFrontage(b, st, ref, top, ox, oz, runs = null) {
  if (runs) frontage.push(...shopFrontage(runs, bidOf(ref, top)));   // named fronts and the plain ones beside them, each lit whole
  const shop = st.flags & FLAG.shop, s = st.style;
  const cellW = shop ? 8 : s === FACADE.glass || s === FACADE.punched || s === FACADE.brick || s === FACADE.flats ? st.bay
    : s === FACADE.heritage ? Math.min(3.6, Math.max(2.6, st.storey * 0.72)) : 0;
  if (!cellW) return;
  const whole = !shop && (s === FACADE.glass || s === FACADE.punched || s === FACADE.flats);   // a lobby, lit as one
  const power = shop ? 1 : whole ? 0.6 : 0.35, bid = bidOf(ref, top);
  for (const ring of b.rings.slice(0, b.n || 1)) {
    const m = ring.length / 2;
    for (let e = 0; e < m; e++) {
      const ax = ring[2 * e], ay = ring[2 * e + 1], bx = ring[2 * ((e + 1) % m)], by = ring[2 * ((e + 1) % m) + 1], L = Math.hypot(bx - ax, by - ay);
      if (L < 1.5) continue;
      let nx = (by - ay) / L, ny = -(bx - ax) / L;
      if (inFlat((ax + bx) / 2 + nx * 0.3, (ay + by) / 2 + ny * 0.3, ring)) { nx = -nx; ny = -ny; }
      if (runs && onFront(runs, nx, ny, (ax + bx) / 2 - ox, (ay + by) / 2 - oz)) continue;
      frontage.push({ ax: ax - ox, az: ay - oz, bx: bx - ox, bz: by - oz, nx, nz: ny, cellW, bid, power, whole });
    }
  }
}

// Walls for walk mode: every footprint edge that reaches the ground, in 10 m buckets.
const BUCKET = 10;
let walls = null;
function indexWalls(ox, oz) {
  walls = { ox, oz, map: new Map(), rings: [], span: [] };
  data.buildings.forEach(b => {
    if (b.open || (b.mh || 0) > 2) return;                 // canopies and raised parts don't block a walker
    for (const r of b.rings.slice(0, b.n || 1)) {
      const id = walls.rings.length, ring = [];
      walls.span.push([(b.base ?? -Infinity) - 4, (b.base ?? 0) + (b.top ?? b.h ?? 0)]);   // from below the ground (walls reach 4 m under) to the roof
      for (let k = 0; k < r.length; k += 2) ring.push(r[k] - ox, r[k + 1] - oz);
      walls.rings.push(ring);
      for (let k = 0; k < ring.length; k += 2) {
        const m = (k + 2) % ring.length, x0 = ring[k], z0 = ring[k + 1], x1 = ring[m], z1 = ring[m + 1];
        for (let i = Math.floor(Math.min(x0, x1) / BUCKET); i <= Math.floor(Math.max(x0, x1) / BUCKET); i++)
          for (let j = Math.floor(Math.min(z0, z1) / BUCKET); j <= Math.floor(Math.max(z0, z1) / BUCKET); j++) {
            const key = i * 100003 + j;
            if (!walls.map.has(key)) walls.map.set(key, []);
            walls.map.get(key).push(x0, z0, x1, z1, id);
          }
      }
    }
  });
}

// Push a walker (p.x, p.z, radius r, in world metres) out of any building it overlaps. feet: the height they stand
// at; a building wholly below (a deck passing over a low roof) or above it doesn't count.
export function pushOut(p, r, feet = null) {
  if (!walls || S.scene !== "cbd") return;
  const i0 = Math.floor(p.x / BUCKET), j0 = Math.floor(p.z / BUCKET), near = new Set();
  let segs = [];
  for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) {
    const s = walls.map.get(i * 100003 + j);
    if (!s) continue;
    if (feet == null) { segs = segs.concat(s); continue; }
    for (let k = 0; k < s.length; k += 5) { const [lo, hi] = walls.span[s[k + 4]]; if (hi > feet + 0.5 && lo < feet + 1.9) segs.push(s[k], s[k + 1], s[k + 2], s[k + 3], s[k + 4]); }
  }
  if (!segs.length) return;
  const closest = () => {
    let best = null, bd = Infinity;
    for (let k = 0; k < segs.length; k += 5) {
      const x0 = segs[k], z0 = segs[k + 1], dx = segs[k + 2] - x0, dz = segs[k + 3] - z0;
      const t = Math.max(0, Math.min(1, ((p.x - x0) * dx + (p.z - z0) * dz) / (dx * dx + dz * dz || 1)));
      const cx = x0 + dx * t, cz = z0 + dz * t, d = Math.hypot(p.x - cx, p.z - cz);
      near.add(segs[k + 4]);
      if (d < bd) { bd = d; best = [cx, cz, d]; }
    }
    return best;
  };
  let c = closest();
  // Inside a footprint (placed there, or stepped through a corner): jump out across the nearest wall.
  const inside = [...near].some(id => {
    const g = walls.rings[id]; let a = false;
    for (let k = 0, m = g.length - 2; k < g.length; m = k, k += 2)
      if ((g[k + 1] > p.z) !== (g[m + 1] > p.z) && p.x < g[k] + (g[m] - g[k]) * (p.z - g[k + 1]) / (g[m + 1] - g[k + 1])) a = !a;
    return a;
  });
  if (inside) { const ux = (c[0] - p.x) / (c[2] || 1), uz = (c[1] - p.z) / (c[2] || 1); p.x = c[0] + ux * r * 1.05; p.z = c[1] + uz * r * 1.05; return; }
  for (let pass = 0; pass < 2 && c && c[2] < r; pass++) {
    const ux = (p.x - c[0]) / (c[2] || 1), uz = (p.z - c[1]) / (c[2] || 1);
    p.x = c[0] + ux * r; p.z = c[1] + uz * r;
    c = closest();
  }
}

// The pavement beside a wall as drawn (the ground, plus the raised footpath near the viewer, kerb.js), the higher
// of two points 0.4 and 1.5 m out from it.
const besideAt = (x, z, nx, nz) => Math.max(standAt(x + nx * 0.4, z + nz * 0.4), standAt(x + nx * 1.5, z + nz * 1.5));
// The same on the model's own ground, before footpaths were evened out (layout.js): a building's storeys and the seed of its pattern are
// measured from there, so evening the footpath changes how far down its ground storey reaches and nothing else about it.
const besideOld = (x, z, nx, nz) => { const a = x + nx * 0.4, b = z + nz * 0.4, c = x + nx * 1.5, d = z + nz * 1.5; return Math.max(standAt(a, b) - evenAt(a, b), standAt(c, d) - evenAt(c, d)); };
const median = v => v.slice().sort((a, b) => a - b)[v.length >> 1];
const flatAttr = (n, y) => new THREE.BufferAttribute(new Float32Array(n).fill(y), 1);
// `street` per vertex of a grounded piece: on each wall the level beside its two ends, joined by a straight line
// lifted over any rise between them (sampled every 2 m) and 3 cm more, so the ground storey (facadeMaterial)
// starts on the pavement all along the wall. The walls themselves still reach below the ground.
function streetLevels(g) {
  const n = g.attributes.position.count, a = new Float32Array(n), ends = [];
  const P = g.attributes.position.array, N = g.attributes.normal.array, side = g.groups.find(x => x.materialIndex === 1);
  let lo = Infinity;
  for (let v = 0; v < n; v++) lo = Math.min(lo, P[v * 3 + 1]);
  a.fill(lo);                                       // caps: below any pavement, so never ground storey
  const memo = new Map();
  for (let v = side ? side.start : 0; side && v + 2 < side.start + side.count; v += 3) {
    const nx = N[v * 3], nz = N[v * 3 + 2];
    if (Math.abs(N[v * 3 + 1]) > 0.5) continue;
    const pts = [];
    for (let i = v; i < v + 3; i++) {
      const x = P[i * 3], z = P[i * 3 + 2];
      if (!pts.some(q => Math.abs(q[0] - x) < 1e-3 && Math.abs(q[1] - z) < 1e-3)) pts.push([x, z]);
    }
    if (pts.length < 2) continue;
    pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const [[x0, z0], [x1, z1]] = pts, key = `${x0.toFixed(2)},${z0.toFixed(2)},${x1.toFixed(2)},${z1.toFixed(2)}`;
    let w = memo.get(key);
    if (!w) {
      const k = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 2)), along = at => {
        const s0 = at(x0, z0, nx, nz), s1 = at(x1, z1, nx, nz);
        let lift = 0;
        for (let i = 1; i < k; i++) { const t = i / k; lift = Math.max(lift, at(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, nx, nz) - (s0 + (s1 - s0) * t)); }
        return [s0 + lift + 0.03, s1 + lift + 0.03];
      };
      w = along(besideAt);
      memo.set(key, w);
      let off = false; for (let i = 0; i <= k && !off; i++) { const x = x0 + (x1 - x0) * i / k, z = z0 + (z1 - z0) * i / k; off = !!(evenAt(x + nx * 0.4, z + nz * 0.4) || evenAt(x + nx * 1.5, z + nz * 1.5)); }
      ends.push(...(off ? along(besideOld) : w));
    }
    for (let i = v; i < v + 3; i++) {
      const x = P[i * 3], z = P[i * 3 + 2];
      a[i] = (x - x0) ** 2 + (z - z0) ** 2 <= (x - x1) ** 2 + (z - z1) ** 2 ? w[0] : w[1];
    }
  }
  return { attr: new THREE.BufferAttribute(a, 1), ends };
}
// `facade3` = (glass share, bay width, window width share, window height share): styleFor's rhythm.
function facade3Attr(n, st) {
  const a = new Float32Array(n * 4);
  for (let v = 0; v < n; v++) { a[v * 4] = st.gs; a[v * 4 + 1] = st.bay; a[v * 4 + 2] = st.ww; a[v * 4 + 3] = st.wh; }
  return new THREE.BufferAttribute(a, 4);
}
function facadeAttr(n, ground, top, style) {
  ground = steady(ground); top = steady(top);
  const a = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) { a[v * 3] = ground; a[v * 3 + 1] = top; a[v * 3 + 2] = style; }
  return new THREE.BufferAttribute(a, 3);
}

// `facade2` = (storey height, door position along the wall, door width, flags). The door goes on the wall of a
// grounded piece that lies on the door's wall in buildings.json (`door`: the middle of the outline's wall facing the
// street, and its outward normal), so an outline drawn by its parts gets its door on the part standing there. The
// position along the wall is measured as the shader measures it, dot(xz, (−nz, nx)).
function facade2Attr(g, st, doors) {
  const n = g.attributes.position.count, a = new Float32Array(n * 4);
  for (let v = 0; v < n; v++) { a[v * 4] = st.storey; a[v * 4 + 3] = st.flags; }
  const side = doors && st.doorW && g.groups.find(x => x.materialIndex === 1);
  if (side) {
    const P = g.attributes.position.array, N = g.attributes.normal.array, w = st.doorW;
    for (let v = side.start; v + 2 < side.start + side.count; v += 3) {
      const nx = N[v * 3], nz = N[v * 3 + 2];
      if (Math.abs(N[v * 3 + 1]) > 0.5) continue;
      const cx = (P[v * 3] + P[v * 3 + 3] + P[v * 3 + 6]) / 3, cz = (P[v * 3 + 2] + P[v * 3 + 5] + P[v * 3 + 8]) / 3;
      for (const [dx, dz, dnx, dnz] of doors.near(cx, cz)) {
        if (dnx * nx + dnz * nz < 0.9 || Math.abs((dx - P[v * 3]) * nx + (dz - P[v * 3 + 2]) * nz) > 0.5) continue;
        const uOf = i => -nz * P[i * 3] + nx * P[i * 3 + 2], u0 = Math.min(uOf(v), uOf(v + 1), uOf(v + 2)), u1 = Math.max(uOf(v), uOf(v + 1), uOf(v + 2));
        const du = -nz * dx + nx * dz;
        if (du - w / 2 < u0 - 0.05 || du + w / 2 > u1 + 0.05) continue;
        for (let i = v; i < v + 3; i++) { a[i * 4 + 1] = du; a[i * 4 + 2] = w; }
        break;
      }
    }
  }
  return new THREE.BufferAttribute(a, 4);
}
function doorIndex(ox, oz) {
  const B = 20, map = new Map();
  data.buildings.forEach(b => {
    if (!b.door) return;
    const [x, y, nx, ny] = b.door, X = x - ox, Z = y - oz, key = Math.floor(X / B) * 100003 + Math.floor(Z / B);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push([X, Z, nx, ny]);
  });
  return { near(x, z) {
    const i0 = Math.floor(x / B), j0 = Math.floor(z / B), out = [];
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) { const s = map.get(i * 100003 + j); if (s) out.push(...s); }
    return out;
  } };
}

// Footprints (local metres) by 25 m bucket, with their roofs (world height), so a balcony doesn't stand inside a
// neighbour: `topAt(x, y, k)` is the highest roof over (x, y) of any building but k (or −∞).
function footIndex() {
  const B = 25, map = new Map();
  data.buildings.forEach((b, k) => {
    if (b.hidden || b.open) return;
    const r = b.rings[0]; let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
    const f = { k, r, top: b.base * W.vex + b.h, x0, x1, y0, y1 };
    for (let i = Math.floor(x0 / B); i <= Math.floor(x1 / B); i++) for (let j = Math.floor(y0 / B); j <= Math.floor(y1 / B); j++) {
      const key = i * 100003 + j; if (!map.has(key)) map.set(key, []); map.get(key).push(f);
    }
  });
  return { topAt(x, y, k) {
    let t = -Infinity;
    for (const f of map.get(Math.floor(x / B) * 100003 + Math.floor(y / B)) || [])
      if (f.k !== k && f.top > t && x >= f.x0 && x <= f.x1 && y >= f.y0 && y <= f.y1 && inFlat(x, y, f.r)) t = f.top;
    return t;
  } };
}

// Balconies on flats: a slab off the wall at every storey's floor line with a balustrade and a rail, along every free
// wall of 4 m or more (apartment blocks, OSM or Council `res`: every wall; hotels and the rest drawn as flats: half the
// blocks every wall, the others two walls in three), from the first floor (or the tier's own floor) to under the
// parapet, and only above whatever stands within 2 m of the wall (a party wall, a podium). Most blocks (two in three)
// have one balcony per flat, 3–5.5 m wide with 1–2.5 m of wall between, stacked up the wall; the rest run them along
// the whole wall. A third have a solid balustrade (a painted upstand) instead of glass. Slabs:
// [x, z, ux, uz, nx, nz, length, depth, y, solid] in world metres (u along the wall, n out of it).
const MAX_SLABS = 70000;
function balconies(b, k, st, ground, top, r, feet, slabs) {
  if (b.h < 10) return;
  const ox = data.meta.width / 2, oz = data.meta.height / 2, g0 = groundStorey(st.style, st.storey), lid = top - parapetOf(st.style);
  const res = (b.of != null ? data.buildings[b.of] : b).use === "res";
  const rd = 1.3 + r() * 0.5, all = r() < 0.5 || res, depth = st.bal > 0 ? st.bal : rd;   // a measured depth, else a guess
  const R = rng(9101 + (b.of ?? k) * 131), unitW = R() < 0.34 ? 0 : 3 + R() * 2.5, gap = 1 + R() * 1.5, solid = R() < 0.33 ? 1 : 0;
  for (const ring of b.rings.slice(0, b.n || 1)) {
    const m = ring.length / 2;
    for (let e = 0; e < m; e++) {
      const ax = ring[2 * e], ay = ring[2 * e + 1], bx = ring[2 * ((e + 1) % m)], by = ring[2 * ((e + 1) % m) + 1], L = Math.hypot(bx - ax, by - ay);
      const skip = !all && r() < 0.33;
      if (L < 4 || skip || slabs.length >= MAX_SLABS) continue;
      const ux = (bx - ax) / L, uy = (by - ay) / L, mx = (ax + bx) / 2, my = (ay + by) / 2;
      let nx = uy, ny = -ux;
      if (inFlat(mx + nx * 0.3, my + ny * 0.3, ring)) { nx = -nx; ny = -ny; }
      if (inFlat(mx + nx * (depth + 0.5), my + ny * (depth + 0.5), ring)) continue;        // another wing of its own in front
      let block = -Infinity;
      for (const t of [0.15, 0.5, 0.85]) block = Math.max(block, feet.topAt(ax + (bx - ax) * t + nx * 2, ay + (by - ay) * t + ny * 2, k));
      for (let y = ground + g0; y + 1.1 <= lid && slabs.length < MAX_SLABS; y += st.storey) {
        if (y < ground + (b.mh || 0) + 0.3 || y < block + 0.3) continue;
        const free = L - 1.2, n = unitW ? Math.floor((free + gap) / (unitW + gap)) : 0;
        if (n < 2) { slabs.push([mx - ox, my - oz, ux, uy, nx, ny, free, depth, y, solid]); continue; }
        const w = Math.min(unitW, (free - (n - 1) * gap) / n), span = n * w + (n - 1) * gap;
        for (let i = 0; i < n; i++) {
          const t = -span / 2 + i * (w + gap) + w / 2;
          slabs.push([mx - ox + ux * t, my - oz + uy * t, ux, uy, nx, ny, w, depth, y, solid]);
        }
      }
    }
  }
}
// Balconies as instanced boxes (slabs and rails; glass), sinking into the wall between 650 and 950 m from the eye
// (thin slabs would shimmer there, and the painted facade has faded to its average by then; sinking, not dithering,
// so the depth test still rejects what's hidden early). The eye is the last perspective camera to draw them (not the
// sun's shadow camera).
const uEye = uniform(new THREE.Vector3());
function balconyMeshes(slabs) {
  forgetFar(o => o.userData.far === "balcony");
  if (!slabs.length) return null;
  const near = smoothstep(650, 950, positionWorld.distance(uEye).div(uLens)).oneMinus(), far = smoothstep(650, 950, positionLocal.distance(uEye).div(uLens));
  const solid = new THREE.MeshStandardNodeMaterial({ color: 0xd9d6ce, roughness: 0.75 });
  solid.positionNode = sinkFar(far);
  const glass = reflectGlass(new THREE.MeshStandardNodeMaterial({ color: 0x9fb6bb, roughness: 0.08, metalness: 0.1, transparent: true, depthWrite: false }), 1);
  glass.opacityNode = near.mul(0.32);
  glass.positionNode = sinkFar(far);
  // In blocks (facadeparts.js `blocks`), so passes that can't see a block skip it.
  const grp = new THREE.Group(), box = new THREE.BoxGeometry(1, 1, 1);
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos = new THREE.Vector3(), sc = new THREE.Vector3();
  for (const list of blocks(slabs, s => [s[0], s[1]], RELIEF_BLOCK())) {
    const glazed = list.filter(s => !s[9]).length;
    const S = new THREE.InstancedMesh(box.clone(), solid, list.length * 2), G = glazed ? new THREE.InstancedMesh(box.clone(), glass, glazed) : null;
    const sinkS = [], sinkG = [];
    let g = 0;
    list.forEach(([x, z, ux, uz, nx, nz, len, depth, y, wall], i) => {
      q.setFromAxisAngle(up, Math.atan2(-uz, ux));
      S.setMatrixAt(2 * i, M.compose(pos.set(x + nx * depth / 2, y - 0.11, z + nz * depth / 2), q, sc.set(len, 0.22, depth)));
      sinkS.push([nx, nz, depth / 2, depth]);
      // A glass balustrade under a slim rail, or a solid upstand to rail height.
      if (wall) {
        S.setMatrixAt(2 * i + 1, M.compose(pos.set(x + nx * (depth - 0.06), y + 0.53, z + nz * (depth - 0.06)), q, sc.set(len, 1.06, 0.12)));
        sinkS.push([nx, nz, depth - 0.06, 0.12]);
      } else {
        S.setMatrixAt(2 * i + 1, M.compose(pos.set(x + nx * (depth - 0.03), y + 1.06, z + nz * (depth - 0.03)), q, sc.set(len, 0.06, 0.07)));
        sinkS.push([nx, nz, depth - 0.03, 0.07]);
        G.setMatrixAt(g++, M.compose(pos.set(x + nx * (depth - 0.03), y + 0.53, z + nz * (depth - 0.03)), q, sc.set(len, 1.0, 0.03)));
        sinkG.push([nx, nz, depth - 0.03, 0.03]);
      }
    });
    sinkAttr(S.geometry, sinkS);
    S.computeBoundingSphere();
    S.castShadow = S.receiveShadow = true;
    S.onBeforeRender = (r, s, cam) => { if (cam.isPerspectiveCamera) uEye.value.copy(cam.position); };
    S.userData.far = "balcony"; hideBeyond(S, 950, true);   // gone where they have sunk whole
    grp.add(S);
    if (G) {
      sinkAttr(G.geometry, sinkG);
      G.computeBoundingSphere();
      G.receiveShadow = true;
      G.onBeforeRender = S.onBeforeRender;
      G.userData.far = "balcony"; hideBeyond(G, 950, true);
      grp.add(G);
    }
  }
  return grp;
}

// A wet-count building whose outline is drawn by its parts lights up those parts' roofs; one drawn with its parts
// standing on it (withParts) lights its own roof and theirs; one split into tiers from the LiDAR
// (tools/cbd/roofs.mjs: parts with `of`, its index) lights its own roof and its tiers'. A building standing inside another's outline
// (`within`, tools/cbd/doubles.mjs) has no ground of its own in the model, so it can't be counted: it lights up with the one round it.
let drawnFor = new Map();
// A landmark (landmarks.js, its own mesh) registers its roof run here; `attr` is that mesh's colour attribute.
// The facade shaders in use (buildCity) and the meshes that draw with them (the city, the landmarks).
export const facadeMats = { map: null, full: null };
const facadeUsers = new Set();
let facadeFull = false;
export function useFacade(m) { facadeUsers.add(m); m.material = (facadeFull && facadeMats.full) || facadeMats.map; }
// Near the ground the full facade (rooms behind the glass, window reveals, wall grain); from the map the lite one.
export function setFacadeDetail(full) {
  if (full === facadeFull || !facadeMats.map) return;
  facadeFull = full;
  for (const m of facadeUsers) m.material = (full && facadeMats.full) || facadeMats.map;
}
export const facadeDetail = () => facadeFull;
// Reflections (the glass's probe, the walk water's mirror) draw the lite facade: its shader is a third the size, its
// detail (rooms, reveals, grain) is lost in a blurred reflection anyway, and the full one then compiles for the main
// pass only (world/warmup.js; each further target was another 4–5 s in Chrome).
let held = null;
export function reflectLite(on) {
  if (on) { if (held === null) { held = facadeFull; setFacadeDetail(false); } }
  else if (held !== null) { const h = held; held = null; setFacadeDetail(h); }
}
onProbeDraw(reflectLite);
export { shopAttrs };
export function addRoof(k, r, parts = false) { roofs.set(k, r); drawnFor.set(k, [k, ...(parts ? (drawnFor.get(k) || []).filter(d => d !== k) : [])]); shown.delete(k); }   // parts: keep the parts city.js draws on it
function linkParts() {
  drawnFor = new Map();
  const parts = [], tiers = new Map();
  data.buildings.forEach((b, k) => {
    if (!b.part || !roofs.has(k)) return;
    if (b.of == null) parts.push(k);
    else { if (!tiers.has(b.of)) tiers.set(b.of, []); tiers.get(b.of).push(k); }
  });
  data.buildings.forEach((b, k) => {
    if (!b.hidden && !b.withParts) { if (roofs.has(k)) drawnFor.set(k, [k, ...(tiers.get(k) || [])]); return; }
    const outer = b.rings.slice(0, b.n || 1).map(r => { const v = []; for (let i = 0; i < r.length; i += 2) v.push(new THREE.Vector2(r[i], r[i + 1])); return v; });
    const inside = parts.filter(p => { const r = data.buildings[p].rings[0], pt = new THREE.Vector2(r[0], r[1]); return outer.some(o => pointIn(pt, o)); });
    drawnFor.set(k, b.hidden ? inside : [...(roofs.has(k) ? [k] : []), ...inside]);
  });
  const counted = new Set(S.houses.map(h => h.b));
  data.buildings.forEach((b, k) => { if (b.within != null && !counted.has(k) && drawnFor.has(b.within)) drawnFor.get(b.within).push(...(drawnFor.get(k) || [])); });
}

// Building k's wall colour (linear) and glass share, as styled by buildCity: for the street look's bounced light.
export function wallColour(k) {
  const b = data.buildings[k], st = styleFor(b, rng(7001 + k * 131));
  return { wall: st.wall, glass: rhythm(st.style, b.of != null ? data.buildings[b.of] : b).gs || 0 };
}
// The building mapped inside building k's outline at local metres, or null: a tower in its block (buildings.json `within`).
export const towerIn = (k, x, y) => data.buildings.find(t => t.within === k && inFlat(x, y, t.rings[0])) || null;
// The drawn roof of building k (m above its base) at local metres (x east, y south): its highest tier there, or such a tower's.
let tiersOf = null;
export function topAt(k, x, y) {
  const bs = data.buildings, b = bs[k];
  if (!tiersOf) { tiersOf = new Map(); bs.forEach((t, i) => { const o = t.of ?? t.within; if (o != null) { if (!tiersOf.has(o)) tiersOf.set(o, []); tiersOf.get(o).push(i); } }); }
  let h = b.h;
  for (const i of tiersOf.get(k) || []) {
    const t = bs[i];
    const top = t.base + t.h - b.base; if (top > h && t.rings.slice(0, t.n || 1).some(r => inFlat(x, y, r))) h = top;
  }
  return h;
}
// Roofs of buildings with water at the door turn pink (a map annotation; walk mode turns it off): marked in the
// colour attribute (WET_SHIFT), drawn pink over the roof's own look by the shaders (wetPink).
export function paintCity(on) {
  if (!mesh) return;
  const col = mesh.geometry.attributes.color, a = col.array;
  let changed = false;
  for (const hs of S.houses) {
    const wet = on && houseWet(hs);
    if ((shown.get(hs.b) || false) === wet) continue;
    shown.set(hs.b, wet);
    for (const d of drawnFor.get(hs.b) || []) {
      const r = roofs.get(d), c = r.col, o = wet ? WET_SHIFT : 0, ra = r.attr ? r.attr.array : a;   // wet: the roof's colour less 2 (wetDecode)
      for (let v = r.start; v < r.start + r.count; v++) { ra[v * 3] = c.r - o; ra[v * 3 + 1] = c.g - o; ra[v * 3 + 2] = c.b - o; }
      if (r.attr) r.attr.needsUpdate = true;
      const walls = wallsOf(d, r);
      if (walls) markWalls(ra, walls, r, wet);
      if (EDGE && r.attr && edgeWalls.has(d)) markWalls(a, edgeWalls.get(d), NO_ROOF, wet);   // a hand-made building's ground storey is still in this mesh (mainwalk/index.js)
    }
    changed = true;
  }
  if (changed) col.needsUpdate = true;
}
