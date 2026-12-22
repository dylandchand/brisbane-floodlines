// Café life for people.js: which outdoor tables are in use, when shops are open, and when somebody comes out to serve. The
// tables are the ones OpenStreetMap's outdoor seating puts there (footpath.json); no table is added for anyone. Who sits at
// them, the hours kept and the staff are made up, drawn for the look: cafés from early to mid-afternoon, dining rooms from
// before lunch to late, bars into the night, other shops through the day.
//
// Empty tables are part of the story. Nobody sits, serves or goes in where the building has lost power (power.js: water at its
// door), nor at a table with floodwater within a few metres, and there are fewer the higher the river stands.
import { S } from "../sim/solver.js";
import { rng } from "./layout.js";
import { powerOffAt } from "./power.js";

const HOURS = { cafe: [6.5, 15.5], dining: [11.25, 22], bar: [12, 24.5], kiosk: [7, 16.5], shop: [8.75, 17.75] };
const BAR = /\b(bar|pub|hotel|tavern|brew\w*|lounge|saloon|arms|bier\w*|alehouse|wine|beer\w*)\b/i;
// Places where you order at the counter: nobody carries a tray out.
const COUNTER = /hungry jack|mcdonald|kfc|subway|guzman|grill'?d|nando|domino|boost|gelat|donut|doughnut|sushi|bagel|ben & jerry|starbucks|gong cha|juice|kebab|zambrero|oporto|red rooster|burger|froyo|yo-chi|yomg|pops|poke|oakberry|milksha|jian cha|mixue|wuta|krispy|banh mi|booth/i;
export const isBar = name => BAR.test(name || "") && !/burrito/i.test(name);
// Share of tables in use by hour (Brisbane time), made up: breakfast, lunch and dinner.
const EAT_H = [0, 0, 0, 0, 0, 0.05, 0.25, 0.6, 0.8, 0.5, 0.35, 0.6, 1, 0.9, 0.45, 0.3, 0.3, 0.45, 0.75, 0.9, 0.7, 0.45, 0.25, 0.1];
const REACH = 60, STAFF_REACH = 26;                      // m: a table belongs to the nearest eating place this near; staff walk out this far

let venues = [], tables = [], kiosks = [];
// `doors`: people.js's, a shop's with its front ({ kind, name }); `tbls`: { x, z, seats, awning }; `stalls`: the malls' kiosks.
export function buildCafes(doors, tbls, stalls) {
  const r = rng(60411), eat = doors.filter(d => d.front?.name && (d.front.kind === 3 || d.front.kind === 4)), of = new Map();
  tables = tbls; kiosks = stalls; venues = [];
  for (const d of eat) {
    const kind = isBar(d.front.name) ? "bar" : d.front.kind === 3 ? "cafe" : "dining", late = (r() - 0.5) * 1.2, v = { kind, door: d, from: HOURS[kind][0] + late, to: HOURS[kind][1] + (r() - 0.5) * 1.4, tables: [], busy: 0, next: 0 };
    of.set(d, v);
  }
  for (const t of tables) {
    let best = null, bd = REACH * REACH;
    for (const [d, v] of of) { const e = (d.x - t.x) ** 2 + (d.z - t.z) ** 2; if (e < bd) { bd = e; best = v; } }
    t.at = best; t.wetAt = -1e9; t.wet = false;
    if (best) { if (!best.tables.length) venues.push(best); best.tables.push(t); }
  }
}
const within = (h, a, b) => (h >= a && h < b) || h + 24 < b;
// Has the building behind this door still got power?
export const lit = d => !powerOffAt(d.x - d.nx * 1.5, d.z - d.nz * 1.5) && !powerOffAt(d.x - d.nx * 3, d.z - d.nz * 3);
// Would anyone be let in at this door at hour h (0 to 24)? Offices and flats keep their own hours.
export function doorOpen(d, h) {
  if (!lit(d)) return false;
  if (!d.shop) return true;
  const k = d.front?.kind, w = k === 3 ? HOURS.cafe : k === 4 ? (isBar(d.front.name) ? HOURS.bar : HOURS.dining) : HOURS.shop;
  return within(h, w[0], w[1]);
}
// Fewer out as the river rises, as with the walkers, but not none.
const calm = () => { const x = Math.max(0, Math.min(1, ((S.stage ?? 0) - 1.8) / 1.6)); return 1 - 0.62 * x * x * (3 - 2 * x); };
// Floodwater at the table or within 6 m of it, looked at every couple of seconds. `waterAt(x, z)`: as drawn, m.
function wetNear(t, now, waterAt) {
  if (now - t.wetAt < 2 && now >= t.wetAt) return t.wet;
  t.wetAt = now; t.wet = waterAt(t.x, t.z) > 0.01;
  for (let k = 0; k < 12 && !t.wet; k++) { const a = k * Math.PI / 6, r = k % 2 ? 6 : 3.2; t.wet = waterAt(t.x + Math.sin(a) * r, t.z + Math.cos(a) * r) > 0.02; }
  return t.wet;
}
// The share of a table's time it is in use now, 0 to 1. `c`: { h: the hour, t: seconds, raining, waterAt }.
export function tableWant(t, c) {
  const v = t.at;
  if (v ? !within(c.h, v.from, v.to) || !lit(v.door) : !within(c.h, HOURS.cafe[0], HOURS.dining[1])) return 0;
  if (wetNear(t, c.t, c.waterAt)) return 0;
  const eat = EAT_H[Math.floor(c.h) % 24], busy = v?.kind === "bar" ? Math.max(eat * 0.6, c.h > 16 ? 0.8 : 0.3) : eat;
  return busy * calm() * (c.raining ? (t.awning ? 0.7 : 0.3) : 1);
}
export const kioskWant = (k, c) => within(c.h, ...HOURS.kiosk) && !wetNear(k, c.t, c.waterAt) ? EAT_H[Math.floor(c.h) % 24] * calm() : 0;
// Outside a café's door for a takeaway: mornings mostly.
export const takeWant = (d, c) => within(c.h, ...HOURS.cafe) && lit(d) && c.waterAt(d.x + d.nx * 2, d.z + d.nz * 2) < 0.01 ? (c.h < 10.5 ? 0.6 : 0.25) * calm() : 0;

// Somebody to come out with a tray? A place near (x, z), open, with a table in use that can be walked to straight from its door:
// { door, tbl, x, z (where to stand) } or null. `clear(x0, z0, x1, z1)`: nothing in the way; `room(x, z)`: m inside the footpath.
export function toServe(x, z, r, c, clear, room) {
  for (const v of venues) {
    const d = v.door;
    if (v.busy || c.t < v.next || (d.x - x) ** 2 + (d.z - z) ** 2 > r * r) continue;
    v.next = c.t + 5 + Math.random() * 6;
    if (COUNTER.test(d.front.name) || !within(c.h, v.from, v.to) || !lit(d)) continue;
    const used = v.tables.filter(t => t.seats.some(s => s.taken?.stage === 2) && (t.x - d.x) ** 2 + (t.z - d.z) ** 2 < STAFF_REACH ** 2);
    if (!used.length || Math.random() < 0.3) continue;
    const t = used[Math.floor(Math.random() * used.length)], fx = d.x + d.nx * 1.1, fz = d.z + d.nz * 1.1;
    let best = null, bd = Infinity;
    for (let k = 0; k < 12; k++) {
      const a = k * Math.PI / 6, sx = t.x + Math.sin(a) * 1.4, sz = t.z + Math.cos(a) * 1.4, e = (sx - fx) ** 2 + (sz - fz) ** 2;
      if (e < bd && room(sx, sz) > 0.05 && c.waterAt(sx, sz) < 0.01 && !t.seats.some(s => (s.ax - sx) ** 2 + (s.az - sz) ** 2 < 0.3) && clear(fx, fz, sx, sz)) { bd = e; best = { v, door: d, tbl: t, x: sx, z: sz }; }
    }
    if (!best) { v.next = c.t + 40; continue; }
    v.busy = 1; v.next = c.t + 14 + Math.random() * 25;
    return best;
  }
  return null;
}
export const served = v => { v.busy = 0; };
export const cafeState = () => ({ tables: tables.length, tied: tables.filter(t => t.at).length, places: venues.length, kinds: venues.reduce((a, v) => (a[v.kind] = (a[v.kind] || 0) + 1, a), {}), serving: venues.filter(v => v.busy).length, kiosks: kiosks.length,
  near: tables.filter(t => t.at && (t.at.door.x - t.x) ** 2 + (t.at.door.z - t.z) ** 2 < STAFF_REACH ** 2).length });
