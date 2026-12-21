// Today's shops, cafes, bars and banks of the CBD tile: one list joined from three open sources, and which wall of which
// building each street-level one opens on. Run after cbd:build, like cbd:roofs: `npm run cbd:shops`
// (cbd:build writes plain names with no fronts, which aren't drawn).
//
//   data-raw/cbd/osm.xml                    OpenStreetMap (ODbL): 735 shops, cafes, bars and the like, most of them surveyed
//                                           in the last two years. The best positions: each is a point inside its shop.
//   data-raw/cbd/shops/food-permits.json    Brisbane City Council "Food Safety Permits" (CC BY 4.0): who is trading, at
//                                           which address and shop number. No positions. (Phone numbers and ratings are
//                                           never read here.)
//   data-raw/cbd/shops/addresses.json       the State's address points (CC BY 4.0): where a street number is.
//
// Writes
//   data-raw/cbd/shops/list.json            every place found, with its sources, address, storey and confidence (not shipped)
//   public/data/cbd/buildings.json `sn`     only the ones sure enough to hang a sign: [x, y, name, kind, run, s0, s1] per
//                                           building: the shop's point, its KIND (shopnames.mjs), and its front as run
//                                           `run` of the building's walls (src/world/shopwalls.js) from s0 to s1 metres.
//
// How sure (0 to 1) is a rule, not a probability: see `rate`. Signs need SURE; anything under it is in the list only, and
// its shopfront keeps a generic word (src/world/shopfronts.js).
import fs from "fs";
import { fileURLToPath } from "url";
import { AREA, toLocal } from "./area.mjs";
import { readOsm, wayCoords } from "./osm.mjs";
import { pointInRings } from "./raster.mjs";
import { SHOPLIKE, KIND, shopKind, cleanName } from "./shopnames.mjs";
import { wallRuns } from "../../src/world/shopwalls.js";

const RAW = new URL("../../data-raw/cbd/", import.meta.url), OUT = new URL("../../public/data/cbd/", import.meta.url);
export const SURE = 0.7;
// Found closed, moved or elsewhere in the check against public listings (data-raw/cbd/shops/check.csv), by OSM element.
const GONE = { n4469635306: "closed", n1546571353: "moved", n12816558534: "in another building" };
const TODAY = "2026-12-22";                                            // the sources' date: ages are counted from it
const r1 = v => Math.round(v * 10) / 10;

// ---- Names ----
const SMALL = new Set(["a", "and", "at", "by", "for", "in", "of", "on", "the", "to", "de", "la", "le", "du", "n"]);
const KEEP = new Set(["KFC", "YHA", "QUT", "BWS", "IGA", "NAB", "ANZ", "SQ", "LR", "BBQ", "LAB", "EMC", "AJ", "DVD", "CBD", "JMT", "OG", "HT", "ABC", "MOS", "MYX", "O'"]);
const titled = s => s.split(" ").map((w, i) => {
  if (KEEP.has(w)) return w;
  const l = w.toLowerCase();
  return i && SMALL.has(l) ? l : l.replace(/(^|[-'’&(.])([a-z])/g, (m, a, c) => a === "'" && l.length - l.indexOf(m) <= 2 ? m : a + c.toUpperCase());
}).join(" ");
const PLACE = "brisbane city centre|brisbane city|brisbane cbd|brisbane one|brisbane qtr|brisbane quarter|brisbane myer|brisbane|cbd|queen st mall|queen street mall|on the mall|south ?bank parklands|south ?bank|south brisbane|"
  + "myer centre|mcb|macarthur central|macarthur chambers|macarthur|queens ?plaza|post office square|riverside|west end|mater hill|southpoint|howard smith wharves|"
  + "(?:queen|adelaide|edward|george|albert|elizabeth|charlotte|mary|margaret|ann|creek|eagle|grey|turbot|roma|wharf|felix|melbourne|merivale|hope|fish|north)(?: (?:street|st|lane|quay|q))?";
// A permit's business name as its sign would say it: the trading name, without the company, the branch and the store's number.
export function signText(raw) {
  let s = raw.replace(/\s+/g, " ").trim();
  const ta = s.match(/(?:\bt\/?as\b|\bt\/a\b|trading as)\s*(.+?)\)?$/i);
  if (ta) s = ta[1];
  s = s.replace(/^(.*?)\s*\((the)\)$/i, "The $1").replace(/\s*-?\s*rego.*$/i, "").replace(/\s*\([^)]*\)\s*/g, " ").replace(/\b(7-eleven)\s+\d+\w?$/i, "7-Eleven");
  s = s.replace(/^.*?\bpty\.? ltd\.?\s+(?!atf)(?=\w{4})/i, "").replace(/\s+pty ltd atf.*$/i, "");
  s = s.replace(/[\s,.-]+(pty\.?|p\/l|ltd\.?|limited|atf .*|australia pty.*)(\s+(ltd|limited)\.?)?$/i, "").replace(/\s+by bg$/i, "").replace(/\b\d{3,4}$/, "").trim();
  // "Sushi on Turbot" is the name; "Subway Adelaide St" is a branch: keep the street where cutting it leaves a joining word or little.
  for (let i = 0; i < 2; i++) {
    const cut = s.replace(new RegExp(`(?:\\s*[-,@|]\\s*|\\s+)(?:${PLACE})$`, "i"), "").replace(/\s+\d{2,4}$/, "").trim();
    if (cut.length > 3 && !/(^|\s)(on|at|of|the|in|n|and|&|for|la|le|by)$/i.test(cut) && !/^(cafe|the|hotel|sushi|bar|city|royal|grey|saint)$/i.test(cut)) s = cut;
  }
  s = s.replace(/[\s,.:–-]+$/, "").replace(/ ' /g, "'").replace(/' s\b/, "'s");
  if (s === s.toUpperCase() || s === s.toLowerCase()) s = titled(s);
  return cleanName(s);
}
// For matching: letters and digits only, without filler words.
const FILL = /\b(the|pty|ltd|limited|restaurant|restaurants|cafe|café|bar|kitchen|grill|and|coffee|espresso|co|company|brisbane|city|cbd|queensland|qld|australia|shop|store|hotel|japanese|korean|thai|on|at|by|food|foods|house|st|street)\b/g;
const plain = s => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’`.]/g, "").replace(/&|\+/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const core = s => { const p = plain(s), c = p.replace(FILL, " ").replace(/\s+/g, " ").trim(); return (c.length > 2 ? c : p).replace(/ /g, ""); };
const grams = s => { const g = new Map(); for (let i = 0; i < s.length - 1; i++) { const k = s.slice(i, i + 2); g.set(k, (g.get(k) || 0) + 1); } return g; };
export function alike(a, b) {
  const p = core(a), q = core(b);
  if (!p || !q) return 0;
  if (p === q) return 1;
  const [s, l] = p.length < q.length ? [p, q] : [q, p];
  if (s.length >= 4 && l.startsWith(s)) return 0.92;
  if (s.length >= 6 && l.includes(s)) return 0.88;
  const A = grams(p), B = grams(q); let n = 0;
  for (const [k, v] of A) n += Math.min(v, B.get(k) || 0);
  return 2 * n / (p.length + q.length - 2);
}

// ---- Addresses ----
const TYPES = { st: "Street", street: "Street", steet: "Street", rd: "Road", road: "Road", tce: "Terrace", terrace: "Terrace", ave: "Avenue", lane: "Lane", ln: "Lane", quay: "Quay", blvd: "Boulevard", boulevard: "Boulevard", mall: "Street", s: "Street" };
const streetOf = (n, t) => { const name = titled(n.trim()).replace(/^Queens$/, "Queen").replace(/^Russel$/, "Russell"); return `${name} ${TYPES[t.toLowerCase()] || t}`; };
export const plainStreet = s => s.replace(/\s+Mall$/, "").replace(/\bSt$/, "Street").replace(/^Queens Street$/, "Queen Street");
const ADDR = /(\d+)\s?([A-Z]{1,2})?(?:\s*(?:-|–|to)\s*(\d+)[A-Z]?)?\s+((?:[A-Za-z']+\s){0,2}?[A-Za-z']+)\s+(street|steet|st|road|rd|terrace|tce|lane|ln|quay|boulevard|blvd|s)\b\.?/gi;
// "Shop 29/117 Adelaide St", "S64, 91 Queen Street (Uptown)", "Promenade Level, Riparian Plaza | 73 Eagle Street" →
// { unit, at: [{ no, to, street }], storey: "ground" | "up" | "below" | "inside" | null (not said) }
export function parseAddress(line1, line2) {
  const text = [line1, line2].filter(Boolean).join(", ").replace(/\s+/g, " ");
  const at = [];
  let first = -1;
  // "2/160 Roma St": the unit goes before the street is looked for, so its number isn't read as part of the street's.
  for (const m of text.replace(/\//g, " / ").matchAll(ADDR)) {
    if (/^(level|lvl|floor|shop|the|and|of)$/i.test(m[4])) continue;
    at.push({ no: +m[1], suf: (m[2] || "").toUpperCase(), to: m[3] ? +m[3] : null, street: streetOf(m[4], m[5]) });
    if (first < 0) first = m.index;
  }
  const t = " " + text.toLowerCase() + " ";
  const um = text.match(/\b(?:shops?|store|suite|unit|tenancy|ten|retail|lease|kiosk|lot|cafe|s|t|u)\s*\.?\s*([a-z]{0,3}\d+[a-z]{0,2}|[a-h](?=[\s,/]))\b/i) || text.match(/(?:^|[\s,])([a-z]{0,3}\d+[a-z]?)\s*\/\s*\d+/i);
  const unit = um ? um[1].toUpperCase() : null;
  const lv = t.match(/\b(?:level|levels|lvl|lv|floor|podium level|podium|pod lvl|pod)\s*\.?\s*(\d+)/) || t.match(/\bl(\d{1,2})\b/) || t.match(/\b(\d+)(?:st|nd|rd|th)?\s+(?:lvl|floor|flr)\b/);
  const gnd = /ground|\bgrd\b|\bgnd\b/.test(t) && !/lower|low ground/.test(t);
  let storey = null;
  if (/basement|lower\s*gr|low ground|\blg\b|\blg[ -]?\d|\blgb\b|klg/.test(t)) storey = "below";
  else if ((lv && +lv[1] >= 1 && !gnd) || /mezzanine|rooftop|upper plaza|\bul\d/.test(t)) storey = "up";
  else if (/food\s?c(our)?r?t|foodcrt|arcade|\bkiosk\b|foyer|lobby|atrium|\blvl a\b|\blevel a\b|\blvl e\b|\bke?0\d|\bk0\d|hospital|\bqut\b/.test(t)) storey = "inside";
  else if (/ground|\bgrd\b|\bgnd\b|\bg\d{1,2}\b/.test(t)) storey = "ground";
  return { unit, at, storey };
}

// ---- Geometry: buildings, their walls, and the street each wall looks onto ----
const seg = (x, y, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0; return [Math.hypot(x - ax - dx * t, y - ay - dy * t), t]; };
function cross(px, py, dx, dy, ax, ay, bx, by) {                       // distance along the ray to the segment, or Infinity
  const ex = bx - ax, ey = by - ay, den = dx * ey - dy * ex;
  if (Math.abs(den) < 1e-9) return Infinity;
  const qx = ax - px, qy = ay - py, t = (qx * ey - qy * ex) / den, s = (qx * dy - qy * dx) / den;
  return t >= 0 && s >= 0 && s <= 1 ? t : Infinity;
}
class Grid {                                                            // segments by 20 m squares
  constructor() { this.m = new Map(); }
  add(ax, ay, bx, by, v) {
    for (let i = Math.floor(Math.min(ax, bx) / 20); i <= Math.floor(Math.max(ax, bx) / 20); i++) for (let j = Math.floor(Math.min(ay, by) / 20); j <= Math.floor(Math.max(ay, by) / 20); j++) {
      const k = i * 4096 + j; (this.m.get(k) || this.m.set(k, []).get(k)).push([ax, ay, bx, by, v]);
    }
  }
  near(x, y, r) {
    const out = new Set();
    for (let i = Math.floor((x - r) / 20); i <= Math.floor((x + r) / 20); i++) for (let j = Math.floor((y - r) / 20); j <= Math.floor((y + r) / 20); j++) for (const s of this.m.get(i * 4096 + j) || []) out.add(s);
    return out;
  }
}
// Not streets a shop opens on: roads for through traffic, and ways over or under the ground.
const OFF = /^(motorway|trunk|construction|proposed|corridor|platform|cycleway)/;

export function buildCity(osm, bs) {
  const solid = b => b.of == null && !b.hidden && !b.open && (b.mh || 0) <= 2;
  const walls = new Grid(), streets = new Grid();
  const area = bs.map(b => { const r = b.rings[0]; let a = 0; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; a += r[i] * r[j + 1] - r[j] * r[i + 1]; } return Math.abs(a) / 2; });
  bs.forEach((b, k) => {
    if (!solid(b)) return;
    for (const r of b.rings.slice(0, b.n || 1)) for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; walls.add(r[i], r[i + 1], r[j], r[j + 1], k); }
  });
  for (const w of osm.ways.values()) {
    const t = w.tags;
    if (!t.highway || !t.name || OFF.test(t.highway) || t.area === "yes" || t.bridge || t.tunnel || t.indoor === "yes" || t.covered === "yes" || +t.layer > 0) continue;
    const c = wayCoords(osm, w); if (!c) continue;
    const p = c.map(q => toLocal(...q));
    for (let i = 1; i < p.length; i++) streets.add(...p[i - 1], ...p[i], plainStreet(t.name));
  }
  // The named street a point on a wall looks onto: the first one straight ahead (or up to 35° to a side) within 45 m with no
  // other building in the way (a pavilion standing in the mall or a square, under 400 m², doesn't count if nothing else is found).
  const facing = (x, y, nx, ny) => look(x, y, nx, ny, 0) || look(x, y, nx, ny, 400);
  const look = (x, y, nx, ny, small) => {
    let best = null;
    for (const a of [0, 0.3, -0.3, 0.6, -0.6]) {
      const dx = nx * Math.cos(a) - ny * Math.sin(a), dy = nx * Math.sin(a) + ny * Math.cos(a), px = x + nx * 0.3, py = y + ny * 0.3;
      let stop = 45;
      for (const s of walls.near(px + dx * 22, py + dy * 22, 24)) if (area[s[4]] >= small) stop = Math.min(stop, cross(px, py, dx, dy, ...s));
      for (const s of streets.near(px + dx * 22, py + dy * 22, 24)) { const d = cross(px, py, dx, dy, ...s); if (d < stop) { stop = d; best = { street: s[4], d }; } }
      if (best) return best;
    }
    return null;
  };
  const fronts = new Map();
  // Inside another building as drawn: outlines share walls, and a few overlap.
  const boxes = bs.map(b => { const r = b.rings[0], X = r.filter((_, i) => !(i & 1)), Y = r.filter((_, i) => i & 1); return [Math.min(...X), Math.max(...X), Math.min(...Y), Math.max(...Y)]; });
  const covered = (k, x, y) => boxes.some((q, j) => j !== k && x > q[0] && x < q[1] && y > q[2] && y < q[3] && solid(bs[j]) && pointInRings(x, y, bs[j].rings));
  // The building's walls of 3 m or more as [{ r, len, ..., pts: [{ s, x, y, street, d }] }], sampled every metre.
  const frontsOf = k => {
    if (fronts.has(k)) return fronts.get(k);
    const out = [];
    wallRuns(bs[k]).forEach((w, r) => {
      const len = Math.hypot(w.bx - w.ax, w.by - w.ay);
      if (len < 3) return;
      const n = Math.max(3, Math.round(len)), pts = [];
      for (let i = 0; i < n; i++) {
        const s = (i + 0.5) / n * len, x = w.ax + (w.bx - w.ax) * s / len, y = w.ay + (w.by - w.ay) * s / len, f = facing(x, y, w.nx, w.ny);
        // Built against a neighbour: no front there.
        let shut = covered(k, x + w.nx * 0.2, y + w.ny * 0.2) || covered(k, x + w.nx * 1.2, y + w.ny * 1.2);
        for (const q of walls.near(x + w.nx * 1.5, y + w.ny * 1.5, 2)) if (q[4] !== k && cross(x + w.nx * 0.05, y + w.ny * 0.05, w.nx, w.ny, ...q) < 1.5) shut = true;
        pts.push({ s, x, y, street: shut ? null : f?.street ?? null, open: !shut, d: f?.d });
      }
      out.push({ r, len, nx: w.nx, ny: w.ny, pts });
    });
    fronts.set(k, out);
    return out;
  };
  const inside = (k, x, y) => pointInRings(x, y, bs[k].rings);
  const at = (x, y) => { let p = -1; for (let k = 0; k < bs.length; k++) if (solid(bs[k]) && inside(k, x, y)) { if (!bs[k].part) return k; if (p < 0) p = k; } return p; };
  const nearest = (x, y, r, ok = () => true) => { let best = -1, bd = r; for (const s of walls.near(x, y, r)) { const [d] = seg(x, y, ...s); if (d < bd && ok(s[4])) { bd = d; best = s[4]; } } return best; };
  // The building an address stands for: the one round its point, else the nearest within 30 m with a wall on that street.
  const homeFor = (x, y, street) => { const k = at(x, y); return k >= 0 ? k : nearest(x, y, 30, k => frontsOf(k).some(f => f.pts.some(p => p.street === street))); };
  return { bs, solid, walls, streets, facing, frontsOf, at, nearest, homeFor };
}

// ---- Reading the sources ----
const days = d => d ? (Date.parse(TODAY) - Date.parse(d)) / 864e5 : 1e5;
// OSM's own dates (the reader keeps none): the last edit of each element.
function osmDates(path) {
  const m = new Map();
  for (const l of fs.readFileSync(path, "utf8").split("\n")) { const q = l.match(/<(node|way) id="(\d+)".*? timestamp="(\d{4}-\d\d-\d\d)/); if (q) m.set(q[1][0] + q[2], q[3]); }
  return m;
}
const FOODY = t => ["restaurant", "cafe", "fast_food", "ice_cream", "food_court"].includes(t.amenity) || ["bakery", "pastry", "coffee", "deli", "tea"].includes(t.shop);
export function osmPlaces(osm, dates) {
  const out = [];
  const take = (id, t, x, y, area) => {
    if (!(t.shop || SHOPLIKE.includes(t.amenity)) || t.shop === "mall" || t.shop === "vacant" || t.shop === "ticket" || t.shop === "car" || t.shop === "solicitor") return;
    const name = t.name || t.brand;
    if (!name || x < 0 || y < 0 || x > AREA.W || y > AREA.H) return;
    const edit = dates.get(id), check = [t.check_date, t["check_date:opening_hours"], t["survey:date"]].filter(d => /^\d{4}-\d\d-\d\d/.test(d || "")).sort().pop();
    const lv = t.level != null ? parseFloat(t.level) : null;
    out.push({ id, name: cleanName(name), full: name, kind: shopKind(t), x: r1(x), y: r1(y), area, food: FOODY(t), bar: ["bar", "pub", "nightclub"].includes(t.amenity), brand: !!t["brand:wikidata"], seen: [edit, check].filter(Boolean).sort().pop(), check,
      no: t["addr:housenumber"], street: t["addr:street"] && plainStreet(t["addr:street"]), unit: t["addr:unit"], tag: t.shop || t.amenity,
      storey: lv == null || Number.isNaN(lv) ? (t.indoor === "yes" ? "inside" : null) : lv < 0 ? "below" : lv >= 1 ? "up" : "ground" });
  };
  for (const [id, t] of osm.nodeTags) take("n" + id, t, ...toLocal(...osm.nodes.get(id)), false);
  for (const w of osm.ways.values()) {
    if (!(w.tags.shop || SHOPLIKE.includes(w.tags.amenity))) continue;
    const c = wayCoords(osm, w); if (!c) continue;
    const p = c.map(q => toLocal(...q)), n = p.length;
    take("w" + w.id, w.tags, p.reduce((s, q) => s + q[0], 0) / n, p.reduce((s, q) => s + q[1], 0) / n, true);
  }
  return out;
}

const SUBURBS = /^(brisbane city|brisbane|south brisbane|kangaroo point|spring hill|fortitude valley|west end)$/i;
const FOODKIND = p => /bakery|takeaway/i.test(p.join()) && !/cafe\/rest/i.test(p.join()) ? KIND.cafe : /food shop|delicatessen/i.test(p.join()) && !/cafe\/rest/i.test(p.join()) ? KIND.shelves : KIND.dining;
export function permitPlaces(rows) {
  const out = [];
  for (const r of rows) {
    if (!SUBURBS.test(r.business_address_suburb || "")) continue;
    const kinds = r.permit_name, text = `${r.business_name} ${r.business_address_line_1} ${r.business_address_line_2 || ""}`;
    if (!kinds.some(k => /cafe|takeaway|bakery|food shop|delicatessen|fruit/i.test(k))) continue;
    if (/food stall|mobile food|markets?\s*(&|and)|marktes|showgrounds|\brego\b|food truck/i.test(text) || kinds.every(k => /stall|mobile|caterer/i.test(k))) continue;
    const a = parseAddress(r.business_address_line_1, r.business_address_line_2);
    const name = signText(r.business_name);
    // A company, not a sign: kept only to confirm a shop another source names.
    const company = /\b(pty|p\/l|ltd|limited|holdings|corporation|trust)\b/i.test(r.business_name) && !/\bt\/?as?\b|trading as/i.test(r.business_name);
    const staff = /kitchen level|staff|not open to|\bclub(?! sandwich)\b|\bpantry\b.*hospital|receiving|cold rooms|early learning|child ?care|school|college|church|hospital|congregation|club lodge|\bkpmg\b|\bbdo\b|corrs|hopgood|marsh &|conference centre|dispense|banquet|room service|catering|sports bar - /i.test(text);
    out.push({ name, full: r.business_name, company, staff, kind: guessKind(name, kinds), ...a, address: [r.business_address_line_1, r.business_address_line_2].filter(x => x && x !== "-").join(", "), suburb: r.business_address_suburb });
  }
  return out;
}
const guessKind = (name, kinds) => /sushi|kebab|bagel|burger|bakery|bake|coffee|espresso|cafe|café|gelato|juice|tea\b|donut|cookie|roll|bowl|acai|subway|kfc|mcdonald|hungry|yo-chi|froyo|salad|sandwich|carvery/i.test(name) ? KIND.cafe
  : /7-eleven|woolworths|coles|iga|mart|nightowl|foodworks|ezymart/i.test(name) ? KIND.shelves : /bar|restaurant|dining|kitchen|hotel|tavern|noodle|ramen|grill|bistro/i.test(name) ? KIND.dining : FOODKIND(kinds);

// Where a street number is: the State's address points (the parcel's middle), by street. A number inside a range, or
// between two neighbours on the same side no more than 8 apart, counts too.
export function addressBook(rows) {
  const by = new Map();
  for (const a of rows) {
    if (!a.street_number || !a.street_full) continue;
    const m = a.street_number.match(/^(\d+)([A-Z]?)(?:-(\d+))?/); if (!m) continue;
    const key = plainStreet(a.street_full), e = { no: +m[1], suf: m[2], to: m[3] ? +m[3] : null, x: a.E - AREA.E0, y: AREA.N0 + AREA.H - a.N, prop: a.property_name };
    (by.get(key) || by.set(key, []).get(key)).push(e);
  }
  return ({ no, suf = "", to, street }) => {
    const l = by.get(street); if (!l) return null;
    const exact = l.filter(e => e.no === no && e.suf === suf), hit = exact.length ? exact : l.filter(e => e.no === no || e.to && no >= e.no && no <= e.to && (no - e.no) % 2 === 0 || to && e.no > no && e.no <= to);
    if (hit.length) return { x: hit[0].x, y: hit[0].y, exact: true, prop: hit.find(e => e.prop)?.prop };
    const near = l.filter(e => (e.no - no) % 2 === 0 && Math.abs(e.no - no) <= 8).sort((a, b) => Math.abs(a.no - no) - Math.abs(b.no - no))[0];
    return near ? { x: near.x, y: near.y, exact: false, prop: near.prop } : null;
  };
}

// ---- Joining ----
// OSM's place and a permit are the same shop when their names agree and the permit's address is in the same building or
// close by. Best pairs first, each used once.
export function join(osm, permits, book, city) {
  for (const p of permits) {
    for (const a of p.at) { const q = book(a); if (q) { p.pos = q; p.addr = a; break; } }
    if (p.pos) p.home = city.homeFor(p.pos.x, p.pos.y, p.addr.street);
  }
  const pairs = [];
  osm.forEach((o, i) => permits.forEach((p, j) => {
    const s = Math.max(alike(o.name, p.name), alike(o.full, p.name), alike(o.name, p.full));
    if (s < 0.72) return;
    const d = p.pos ? Math.hypot(o.x - p.pos.x, o.y - p.pos.y) : 200, same = p.home >= 0 && p.home === o.home;
    if (!p.pos && (p.at.length || s < 0.9)) return;                    // its address is somewhere else, or it has none and the name only resembles
    if (!same && p.pos && d > (o.brand ? 45 : s > 0.9 ? 110 : 70) && !(d < 150 && s > 0.9 && o.street === p.addr.street && parseInt(o.no) === p.addr.no)) return;
    pairs.push([s + (same ? 0.5 : 0) - d / 400 - (o.food ? 0 : 0.2), i, j]);
  }));
  pairs.sort((a, b) => b[0] - a[0]);
  const used = new Set();
  for (const [, i, j] of pairs) { if (osm[i].permit || used.has(j)) continue; osm[i].permit = permits[j]; used.add(j); }
  return permits.filter((p, j) => !used.has(j));
}

// Shopping centres and arcades: their shops open on the inside unless one is mapped right behind a street wall.
const CENTRE = /arcade|macarthur central|uptown|queens ?plaza|wintergarden|post office square|queen adelaide building|170 queen|brisbane quarter|central station|riverside centre|myer/i;
export function centres(osm, city) {
  const out = new Set();
  city.bs.forEach((b, k) => { if (city.solid(b) && CENTRE.test(b.name || "")) out.add(k); });
  for (const w of osm.ways.values()) {
    if (w.tags.shop !== "mall") continue;
    const c = wayCoords(osm, w); if (!c) continue;
    const ring = c.flatMap(q => toLocal(...q));
    city.bs.forEach((b, k) => { if (!city.solid(b)) return; const r = b.rings[0]; let x = 0, y = 0; for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; } if (pointInRings(x / r.length * 2, y / r.length * 2, [ring])) out.add(k); });
  }
  return out;
}

// How sure we are a place is trading where it is said to be, 0 to 1, from what the sources say and how fresh they are.
export function rate(q, exact) {
  const age = days(q.seen);
  // Surveyed, and on Council's list of this week: in the same building, near it (a parkland's or a tower's pavilions share one
  // address point), or, when the address belongs to another building outright, one of the two is wrong.
  if (q.osm && q.permit) return q.permit.home === q.home ? 0.95 : exact(q.permit) ? 0.6 : 0.85;
  if (q.osm) {
    // A food business not on Council's list has most likely closed or changed its name, unless someone saw it lately.
    if (q.food) return age < 120 ? 0.8 : age < 400 ? 0.6 : 0.35;
    if (q.bar) return age < 180 ? 0.8 : age < 400 ? 0.7 : 0.4;          // bars without a kitchen need no food permit, but they turn over fast
    return age < 400 ? 0.85 : age < 800 ? (q.brand ? 0.8 : 0.7) : age < 1100 ? (q.brand ? 0.7 : 0.6) : 0.3;
  }
  return 0.75;                                                         // on Council's list only: trading, at an address
}

// ---- Which wall ----
// The stretch of the building's walls a place opens on: on its address's street where the building has a wall there within
// reach of its point, else the nearest wall on any named street, else the nearest open wall. → { f, s, d, street } or null
export function wallFor(city, k, x, y, street, reach) {
  let best = null;
  const look = (test, lim) => { for (const f of city.frontsOf(k)) for (const p of f.pts) { if (!test(p)) continue; const d = Math.hypot(x - p.x, y - p.y); if (d < lim && (!best || d < best.d)) best = { f, s: p.s, d, street: p.street }; } };
  if (street) look(p => p.street === street, reach + 12);
  const named = best;
  best = null; look(p => p.street, reach);
  // The address's street, unless the point sits right behind another street's wall and well away from that one.
  if (named && !(best && best.d < 6 && named.d > best.d + 14)) return { ...named, named: true };
  if (!best) look(p => p.open, Math.min(reach, 8));
  return best && { ...best, named: false };
}

const WIDE = { supermarket: 14, department_store: 24, cinema: 10, bank: 9, pub: 9, mall: 0 };
// Fronts along one run of wall, from the places' middles: each up to its kind's width, split at the middle between
// neighbours; where two stand closer than 3.6 m the less sure one (then the one deeper in the building) goes.
export function widths(list, len) {
  list.sort((a, b) => a.s - b.s);
  const MIN = 3.6, dropped = [];
  for (;;) {
    list.forEach((q, i) => {
      const w = q.wide || 7.5, lo = i ? (list[i - 1].s + q.s) / 2 : 0.2, hi = i < list.length - 1 ? (list[i + 1].s + q.s) / 2 : len - 0.2;
      let a = Math.max(lo, q.s - w / 2), b = Math.min(hi, q.s + w / 2);
      if (b - a < w) { if (a === lo) b = Math.min(hi, a + w); else a = Math.max(lo, b - w); }
      q.a = a; q.b = b;
    });
    const bad = list.filter(q => q.b - q.a < Math.min(MIN, len - 0.5));
    if (!bad.length) return dropped;
    // Of the tightest and its neighbours, the least sure goes.
    const t = bad.reduce((m, q) => q.b - q.a < m.b - m.a ? q : m), i = list.indexOf(t);
    const out = [list[i - 1], t, list[i + 1]].filter(q => q && Math.abs(q.s - t.s) < MIN * 2).sort((a, b) => a.sure - b.sure || b.d - a.d)[0];
    list.splice(list.indexOf(out), 1); dropped.push(out);
  }
}

// Places known only from a permit: the address says which building and which street, not where along it. So they go only
// where that leaves little doubt: a front on that street of 24 m or less in all, at most two such places to put there, and
// room left between the shops the map does place (4 m or more), in the order of their shop numbers.
function fillGaps(wait, runs, city) {
  const at = new Map();
  for (const q of wait) { const k = q.home + "|" + q.street; (at.get(k) || at.set(k, []).get(k)).push(q); }
  for (const l of at.values()) {
    const { home, street } = l[0], fs2 = city.frontsOf(home).map(f => ({ f, on: f.pts.filter(p => p.street === street) })).filter(x => x.on.length);
    const wide = fs2.reduce((s, { f, on }) => s + on.length * f.len / f.pts.length, 0);
    for (const q of l) q.front = r1(wide);
    if (wide > 24 || l.length > 2) { for (const q of l) { q.sure = 0.5; q.out = "not sure enough"; } continue; }
    const gaps = [];
    for (const { f, on } of fs2) {
      const lo = Math.max(0.2, on[0].s - 0.5), hi = Math.min(f.len - 0.2, on[on.length - 1].s + 0.5);
      let a = lo;
      for (const q of (runs.get(home * 1000 + f.r) || []).filter(q => !q.out).sort((a, b) => a.a - b.a)) { if (q.a - a >= 4) gaps.push([a, Math.min(q.a, hi), f]); a = Math.max(a, q.b); }
      if (hi - a >= 4) gaps.push([a, hi, f]);
    }
    l.sort((a, b) => parseInt(a.unit || 0) - parseInt(b.unit || 0));
    l.forEach((q, i) => {
      gaps.sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]));
      const g = gaps[0], left = l.length - i;
      if (!g || g[1] - g[0] < 4) { q.out = "no room on the wall"; return; }
      const w = Math.min(7.5, g[1] - g[0] >= 4 * left ? (g[1] - g[0]) / left : g[1] - g[0]), m = left > 1 ? g[0] + w / 2 : (g[0] + g[1]) / 2;
      q.a = m - w / 2; q.b = m + w / 2; q.s = m; q.d = 0; q.wall = { f: g[2], s: m, d: 0, street, named: true };
      q.sure = wide <= 14 ? 0.8 : 0.72;
      g[0] = q.b;
      const key = home * 1000 + g[2].r; (runs.get(key) || runs.set(key, []).get(key)).push(q);
    });
  }
}

export function build() {
  const osm = readOsm(new URL("osm.xml", RAW)), bs = JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)));
  const rows = f => Object.values(JSON.parse(fs.readFileSync(new URL("shops/" + f, RAW))));
  const city = buildCity(osm, bs), book = addressBook(rows("addresses.json")), malls = centres(osm, city);
  const places = osmPlaces(osm, osmDates(new URL("osm.xml", RAW)));
  for (const o of places) { o.osm = true; o.home = city.at(o.x, o.y); if (o.home < 0) o.home = city.nearest(o.x, o.y, 5); }
  // The same shop mapped twice (a point and its building's outline, or two points): keep the later one.
  for (const a of places) for (const b of places) if (a !== b && !a.twin && !b.twin && a.home === b.home && alike(a.name, b.name) > 0.85 && Math.hypot(a.x - b.x, a.y - b.y) < 25) (a.area && !b.area || a.area === b.area && a.seen < b.seen ? a : b).twin = true;
  const osmList = places.filter(o => !o.twin), permits = permitPlaces(rows("food-permits.json"));
  const rest = join(osmList, permits, book, city), all = [];
  for (const o of osmList) all.push(o);
  for (const p of rest) {
    if (p.company || p.staff || !p.pos || p.home < 0) { all.push({ ...p, permitOnly: true, x: p.pos?.x, y: p.pos?.y, out: p.company ? "company name only" : p.staff ? "not open to the street" : "address not in the tile" }); continue; }
    all.push({ ...p, permitOnly: true, x: r1(p.pos.x), y: r1(p.pos.y), street: p.addr.street, no: p.addr.no + p.addr.suf });
  }
  const tile = q => q.x >= 0 && q.y >= 0 && q.x <= AREA.W && q.y <= AREA.H;
  const list = all.filter(q => q.x == null || tile(q));
  // Storey: what the map says, else what the permit's address says; a permit-only place in a centre is inside it.
  for (const q of list) {
    const p = q.permit;
    if (p) { q.street ||= p.addr?.street; q.no ||= p.addr && p.addr.no + p.addr.suf; q.unit ||= p.unit; }
    q.centre = malls.has(q.home) || CENTRE.test(q.permitOnly ? q.address : "") || q.permitOnly && q.no === "270" && q.street === "Queen Street";
    if (!q.storey && p?.storey) q.storey = p.storey;
    if (q.permitOnly && q.centre && q.storey !== "up" && q.storey !== "below") q.storey = "inside";
    // The map gives it a street number that belongs to another building, and Council's list doesn't settle it.
    const num = q.osm && !q.permit && parseInt(q.no), spot = num && q.street ? book({ no: num, suf: (q.no.match(/[A-Z]/i) || [""])[0].toUpperCase(), street: q.street }) : null;
    const astray = spot?.exact && q.home >= 0 && city.at(spot.x, spot.y) >= 0 && city.at(spot.x, spot.y) !== q.home;
    q.sure = rate(q, p => p.pos && city.at(p.pos.x, p.pos.y) >= 0) - (astray ? 0.3 : 0);
  }
  // Walls.
  const LAND = landmarkSet(bs), runs = new Map(), wait = [];
  for (const q of list) {
    if (q.out) continue;
    if (GONE[q.id]) { q.out = "found " + GONE[q.id] + " when checked"; continue; }
    if (q.home < 0) { q.out = "stands clear of any building"; continue; }
    if (q.storey === "up") { q.out = "upstairs"; continue; }
    if (q.storey === "below" ) { q.out = "below the street"; continue; }
    if (LAND.has(q.home)) { q.out = "in a hand-made landmark (no shopfronts)"; continue; }
    const reach = q.permitOnly || q.area ? 60 : q.centre || q.storey === "inside" ? 8 : 16;
    const w = wallFor(city, q.home, q.x, q.y, q.street, reach);
    if (!w) { q.out = q.centre || q.storey === "inside" ? "inside a centre or arcade" : "too far from a street wall"; continue; }
    if (q.centre && !w.street || q.storey === "inside" && w.d > 6) { q.out = "inside a centre or arcade"; continue; }
    // On a wall that looks onto no street, though its own street runs right by: that front is hidden (outlines overlap as drawn).
    if (!w.street && q.street && [...city.streets.near(q.x, q.y, 25)].some(g => g[4] === q.street && seg(q.x, q.y, ...g)[0] < 25)) { q.out = "its street front is hidden"; continue; }
    if (q.permitOnly) { if (w.named) wait.push(q); else q.out = "no wall on its street"; continue; }
    if (q.area) { const pts = w.f.pts.filter(p => p.street === w.street); w.s = pts.reduce((s, p) => s + p.s, 0) / pts.length; }
    else if (!w.street) q.sure -= 0.1;                                 // on a wall that looks onto no named street
    else if (q.street && !w.named) q.sure -= 0.05;
    q.wall = w; q.s = w.s; q.d = w.d; q.wide = WIDE[q.tag] || 0;
    if (q.sure < SURE) { q.out = "not sure enough"; continue; }
    const key = q.home * 1000 + w.f.r;
    (runs.get(key) || runs.set(key, []).get(key)).push(q);
  }
  for (const l of runs.values()) for (const q of widths(l, l[0].wall.f.len)) q.out = "no room on the wall";
  fillGaps(wait, runs, city);
  return { list, city, bs, osmList, permits };
}
// landmarks.js draws these by hand, without shopfronts: the same outlines by name (its SPECS).
function landmarkSet(bs) {
  const src = fs.readFileSync(new URL("../../src/world/landmarks.js", import.meta.url), "utf8"), out = new Set(), names = new Set();
  for (const m of src.slice(src.indexOf("const SPECS"), src.indexOf("];", src.indexOf("const SPECS"))).matchAll(/(?:name: |with: \[|, )"([^"]+)"/g)) names.add(m[1]);
  bs.forEach((b, k) => { if (names.has(b.name) && b.of == null) out.add(k); });
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { list, bs, osmList, permits } = build();
  const put = list.filter(q => !q.out), why = {};
  for (const q of list) if (q.out) why[q.out] = (why[q.out] || 0) + 1;
  console.log(`${osmList.length} places on the map, ${permits.length} food permits; ${osmList.filter(o => o.permit).length} in both; ${list.length} in the list`);
  console.log(`${put.length} on a shopfront (${put.filter(q => q.osm && q.permit).length} from both, ${put.filter(q => q.osm && !q.permit).length} from the map, ${put.filter(q => q.permitOnly).length} from permits), ${new Set(put.map(q => q.home)).size} buildings`);
  console.log(why);
  const full = list.map(q => ({ name: q.name, kind: q.kind, x: q.x, y: q.y, building: q.home, address: q.permit?.address || (q.permitOnly ? q.address : [q.unit, q.no, q.street].filter(Boolean).join(" ")) || null, unit: q.unit || null, storey: q.out ? q.storey || null : "street", centre: q.centre || undefined,
    sources: [q.osm && "osm:" + q.id, (q.permit || q.permitOnly) && "council permit"].filter(Boolean), seen: q.seen, sure: Math.round((q.sure ?? 0) * 100) / 100, front: q.out ? undefined : { run: q.wall.f.r, s0: r1(q.a), s1: r1(q.b), street: q.wall.street, back: r1(q.d) }, out: q.out }));
  fs.writeFileSync(new URL("shops/list.json", RAW), JSON.stringify(full, null, 0).replace(/},{"name"/g, '},\n{"name"'));
  if (!process.argv.includes("--dry")) {
    for (const b of bs) delete b.sn;
    for (const q of put) (bs[q.home].sn ||= []).push([q.x, q.y, q.name, q.kind, q.wall.f.r, r1(q.a), r1(q.b)]);
    fs.writeFileSync(new URL("buildings.json", OUT), JSON.stringify(bs));
    console.log(`wrote buildings.json (${(fs.statSync(new URL("buildings.json", OUT)).size / 1024).toFixed(0)} KB)`);
  }
}
