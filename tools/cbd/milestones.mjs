// Milestones for the timeline, read from the saved recordings (public/data/cbd/replay-<year>.bin, made by
// npm run cbd:record), so they describe exactly what the page plays. For every 10-minute frame: buildings with
// water at the door (a ring cell deeper than 0.15 m, as houseWet) and open land under more than 5 cm (as the
// scorecard). Then the moments worth marking:
//   first    the first building back from the river (no ring cell within 25 m of the held river) with water
//            at the door: the moment water gets inland. Riverside buildings get wet from the first frames, as
//            the banks start filled to 2 m.
//   road     the first main road (primary, secondary or trunk in OSM) under more than 15 cm along 15 m of it
//   rise     the fastest rise: the most buildings newly wet over an hour
//   most     the most buildings with water at the door at once
//   dry      the last of them clear of water, if that happens before the recording ends
//   drain    the first time water stands on 0.5 ha or more of land with no wet surface path to the river: it
//            came up through the stormwater drains (or rain, but these runs have none)
// Marks carry `at`, a spot in local metres (x east, y south from the tile's north-west corner) for the guided
// story's camera. Each event also gets `missed`: the largest patch Council mapped wet that the model never
// wetted over the whole recording, for the story's last stop.
// The gauge peak is in the recording's header already. Writes public/data/cbd/milestones.json (a few KB).
// What-if recordings (SCENARIOS in terrain.js) get the same, keyed by scenario ("2022-sea80"), without `missed`
// (Council never mapped them).
// Also writes public/data/cbd/spots.bin, every flood at every spot for the inspect card: per recording, each
// cell's deepest water (a depth code, replay.js DEPTH) and the first frame it stood over 5 cm deep (Uint16,
// 0xFFFF never). Format: "FLSP", Uint32 header length, header JSON { NX, NY, keys: [{ key, clock0, step,
// frames, at }] }, then one gzip blob per key (Uint8[N] peak codes, then Uint16[N] first frames).
// Run: npm run cbd:milestones (about a minute), after cbd:record.
import fs from "fs";
import zlib from "zlib";
import { S, KIND } from "../../src/sim/solver.js";
import { loadCbd, SCENARIOS } from "../../src/sim/terrain.js";
import { EVENTS, peakSurface } from "../../src/sim/validate.js";
import { openReplay, DEPTH } from "../../src/sim/replay.js";

const D = new URL("../../public/data/cbd/", import.meta.url);
const read = f => JSON.parse(fs.readFileSync(new URL(f, D)));
const bin = fs.readFileSync(new URL("grid.bin", D));
loadCbd(read("meta.json"), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length), read("buildings.json"), read("drains.json"));
const places = read("places.json");
const N = S.NX * S.NY;
const nearRiver = new Uint8Array(N);
for (const c of S.held) {
  const i = c % S.NX, j = (c / S.NX) | 0;
  for (let dj = -5; dj <= 5; dj++) for (let di = -5; di <= 5; di++) {
    const ii = i + di, jj = j + dj;
    if (ii >= 0 && jj >= 0 && ii < S.NX && jj < S.NY && di * di + dj * dj <= 25) nearRiver[jj * S.NX + ii] = 1;
  }
}
const inland = new Set(S.houses.filter(hs => !hs.ring.some(c => nearRiver[c])));

// Main roads sampled every 5 m along their lines, as cell indices (no river or building cells).
const roads = places.streets.filter(s => s.r >= 3).map(s => {
  const cells = [];
  for (let k = 2; k < s.p.length; k += 2) {
    const ax = s.p[k - 2], ay = s.p[k - 1], bx = s.p[k], by = s.p[k + 1], n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 5));
    for (let q = 0; q < n; q++) {
      const x = ax + (bx - ax) * q / n, y = ay + (by - ay) * q / n, i = Math.floor(x / S.DX), j = Math.floor(y / S.DX);
      if (i < 0 || j < 0 || i >= S.NX || j >= S.NY) continue;
      const c = j * S.NX + i;
      if (S.kind[c] !== KIND.CHANNEL && S.kind[c] !== KIND.BUILDING && cells.at(-1) !== c) cells.push(c);
    }
  }
  return { n: s.n, cells };
});

// Where a spot is, in words: the nearest park or named area within 350 m, else the nearest suburb.
const where = (x, y) => {
  let best = null, bd = 350 * 350;
  for (const a of places.areas) { const d = (a.x - x) ** 2 + (a.y - y) ** 2; if (d < bd) { bd = d; best = "near " + a.n; } }
  if (best) return best;
  bd = Infinity;
  for (const sb of places.suburbs) { const d = (sb.x - x) ** 2 + (sb.y - y) ** 2; if (d < bd) { bd = d; best = sb.n; } }
  return best;
};
const cx = c => ((c % S.NX) + 0.5) * S.DX, cy = c => (((c / S.NX) | 0) + 0.5) * S.DX;
const hx = hs => (hs.i + 0.5) * S.DX, hy = hs => (hs.j + 0.5) * S.DX;
const isHeld = new Uint8Array(N);
for (const c of S.held) isHeld[c] = 1;
// Connected patches of cells passing `ok` (4-way), each as a list of cells; skips cells in `skip`.
function patches(ok, skip) {
  const seen = new Uint8Array(N), out = [], stack = [];
  for (let c0 = 0; c0 < N; c0++) {
    if (seen[c0] || !ok(c0) || (skip && skip[c0])) continue;
    const cells = [];
    seen[c0] = 1; stack.push(c0);
    while (stack.length) {
      const c = stack.pop(); cells.push(c);
      const i = c % S.NX;
      for (const n of [c - S.NX, c + S.NX, i > 0 ? c - 1 : -1, i < S.NX - 1 ? c + 1 : -1]) {
        if (n < 0 || n >= N || seen[n] || !ok(n) || (skip && skip[n])) continue;
        seen[n] = 1; stack.push(n);
      }
    }
    out.push(cells);
  }
  return out;
}
const centre = cells => {
  // the cell of the patch nearest its centroid, so the spot lands inside it
  const mx = cells.reduce((a, c) => a + cx(c), 0) / cells.length, my = cells.reduce((a, c) => a + cy(c), 0) / cells.length;
  let best = cells[0], bd = Infinity;
  for (const c of cells) { const d = (cx(c) - mx) ** 2 + (cy(c) - my) ** 2; if (d < bd) { bd = d; best = c; } }
  return [Math.round(cx(best)), Math.round(cy(best))];
};
const open = c => S.kind[c] !== KIND.BUILDING && S.kind[c] !== KIND.CHANNEL && !isHeld[c];

const local = ms => new Date(ms + 10 * 3600e3).toISOString().slice(5, 16).replace("T", " ");
const out = { note: "Made by tools/cbd/milestones.mjs from the recordings. t: seconds into the recording. wet: buildings with water at the door, land: open land under water (0.1 ha), one per 10-minute frame.", events: {} };

const spots = [];
const jobs = [...EVENTS.map(ev => ({ ev, key: String(ev.year) })), ...SCENARIOS.map(sc => ({ ev: EVENTS.find(e => e.year === sc.year), key: sc.key, sc }))];
for (const { ev, key, sc } of jobs) {
  const file = new URL(`replay-${key}.bin`, D);
  if (!fs.existsSync(file)) { console.log(`${key}: no recording`); continue; }
  const r = await openReplay(fs.readFileSync(file), b => new Uint8Array(zlib.gunzipSync(b)), 2);
  const { header: hd, cells } = r, at = new Int32Array(N).fill(-1);
  cells.forEach((c, i) => { at[c] = i; });
  const depth = (d, c) => (at[c] < 0 ? 0 : DEPTH[d[at[c]]]);
  const wet = [], land = [], firstWet = new Map(), first = new Uint16Array(N).fill(0xffff);
  let road = null, drain = null;
  for (let k = 0; k < hd.frames; k++) {
    await r.ready(k);
    const d = r.frame(k).d;
    for (let i = 0; i < cells.length; i++) if (first[cells[i]] === 0xffff && DEPTH[d[i]] > 0.05) first[cells[i]] = k;
    let nw = 0;
    for (const hs of S.houses) {
      if (!hs.ring.some(c => depth(d, c) > 0.15)) continue;
      nw++;
      if (!firstWet.has(hs)) firstWet.set(hs, k);
    }
    let nl = 0;
    for (let i = 0; i < cells.length; i++) { const c = cells[i]; if (S.kind[c] !== KIND.BUILDING && DEPTH[d[i]] > 0.05) nl++; }
    wet.push(nw); land.push(Math.round(nl * S.DX * S.DX / 1e3));
    if (!road) for (const rd of roads) {
      let run = 0;
      let at = -1;
      for (const c of rd.cells) { run = depth(d, c) > 0.15 ? run + 1 : 0; if (run >= 3) { at = c; break; } }
      if (run >= 3) { road = { k, n: rd.n, c: at }; break; }
    }
    if (!drain) {
      // wet land joined to the river over wet cells; whatever wet land is left came another way
      const wetC = c => isHeld[c] || (open(c) && depth(d, c) > 0.05);
      const linked = new Uint8Array(N);
      for (const pc of patches(wetC)) if (pc.some(c => isHeld[c])) for (const c of pc) linked[c] = 1;
      const big = patches(c => open(c) && depth(d, c) > 0.05, linked).sort((a, b) => b.length - a.length)[0];
      if (big && big.length * S.DX * S.DX >= 5000) drain = { k, at: centre(big), ha: big.length * S.DX * S.DX / 1e4 };
    }
  }
  const T = k => k * hd.step, marks = [];
  const back = [...firstWet].filter(([hs]) => inland.has(hs)), k1 = back.length ? Math.min(...back.map(([, k]) => k)) : -1;
  if (k1 >= 0) {
    const named = back.filter(([, k]) => k === k1).map(([hs]) => hs.name).filter(Boolean);
    const hs = back.find(([h, k]) => k === k1 && h.name)?.[0] || back.find(([, k]) => k === k1)[0];
    marks.push({ kind: "first", t: T(k1), label: "Water reaches buildings back from the river", detail: named[0] || null, at: [Math.round(hx(hs)), Math.round(hy(hs))] });
  }
  const hour = Math.round(3600 / hd.step);
  let kr = -1, rise = 0;
  for (let k = hour; k < wet.length; k++) if (wet[k] - wet[k - hour] > rise) { rise = wet[k] - wet[k - hour]; kr = k; }
  if (rise >= 5) {
    // the spot: the newly wet building with the most other newly wet ones within 150 m
    const fresh = [...firstWet].filter(([, k]) => k > kr - hour && k <= kr).map(([h]) => h);
    const near = h => fresh.filter(o => (hx(o) - hx(h)) ** 2 + (hy(o) - hy(h)) ** 2 < 150 * 150).length;
    const hub = fresh.reduce((a, h) => (near(h) > near(a) ? h : a), fresh[0]);
    marks.push({ kind: "rise", t: T(kr - hour), label: "Fastest rise", detail: `${rise} more buildings wet in an hour`, at: [Math.round(hx(hub)), Math.round(hy(hub))], where: where(hx(hub), hy(hub)) });
  }
  if (road) marks.push({ kind: "road", t: T(road.k), label: "First main road under water", detail: road.n, at: [Math.round(cx(road.c)), Math.round(cy(road.c))] });
  if (drain) marks.push({ kind: "drain", t: T(drain.k), label: "Water comes up through the drains", detail: where(...drain.at), at: drain.at });
  const most = Math.max(...wet), km = wet.indexOf(most);
  if (most > 0) marks.push({ kind: "most", t: T(km), label: "Most buildings wet", detail: `${most} at once` });
  const kd = wet.findIndex((v, k) => k > km && v === 0);
  if (kd > 0) marks.push({ kind: "dry", t: T(kd), label: "Last building clear", detail: null });
  marks.sort((a, b) => a.t - b.t);
  // Council mapped it, the model never wetted it: the biggest such patch of open land
  const bit = { 2022: 1, 2011: 2, 1974: 4 }[ev.year], peak = r.peakTo(hd.frames - 1);
  const peakAll = new Uint8Array(N);
  cells.forEach((c, i) => { peakAll[c] = peak[i]; });
  spots.push({ key, clock0: hd.clock0, step: hd.step, frames: hd.frames, blob: zlib.gzipSync(Buffer.concat([Buffer.from(peakAll.buffer), Buffer.from(first.buffer)]), { level: 9 }) });
  const dryEver = c => open(c) && (S.floods[c] & bit) && (at[c] < 0 || DEPTH[peak[at[c]]] <= 0.05);
  const gap = sc ? null : patches(dryEver).sort((a, b) => b.length - a.length)[0];
  // why: "above" when most of it stands above the river's peak beside it (as validate.js splits misses), else "cut"
  const top = peakSurface(ev.peak);
  const above = gap ? gap.filter(c => S.z0[c] >= top[c]).length : 0;
  const missed = gap ? { at: centre(gap), ha: +(gap.length * S.DX * S.DX / 1e4).toFixed(2), where: where(...centre(gap)), why: above * 2 > gap.length ? "above" : "cut" } : null;
  out.events[key] = { frames: hd.frames, step: hd.step, wet, land, start: wet[0], marks, missed };
  console.log(`${key}: ${hd.frames} frames, peak at ${local(hd.clock0 + hd.peak * 1000)}; most wet ${most}`);
  for (const m of marks) console.log(`  ${local(hd.clock0 + m.t * 1000)}  ${m.label}${m.detail ? `: ${m.detail}` : ""}${m.at ? `  at ${m.at}` : ""}`);
  if (missed) console.log(`  missed: ${missed.ha} ha ${missed.where} at ${missed.at} (${missed.why})`);
}
fs.writeFileSync(new URL("milestones.json", D), JSON.stringify(out));
{
  let at = 0;
  const keys = spots.map(sp => { const k = { key: sp.key, clock0: sp.clock0, step: sp.step, frames: sp.frames, at, len: sp.blob.length }; at += sp.blob.length; return k; });
  const head = Buffer.from(JSON.stringify({ NX: S.NX, NY: S.NY, keys })), len = Buffer.alloc(4);
  len.writeUInt32LE(head.length);
  fs.writeFileSync(new URL("spots.bin", D), Buffer.concat([Buffer.from("FLSP"), len, head, ...spots.map(sp => sp.blob)]));
  console.log(`wrote public/data/cbd/spots.bin (${(fs.statSync(new URL("spots.bin", D)).size / 1e3).toFixed(0)} KB, ${keys.map(k => k.key).join(", ")})`);
}
console.log(`wrote public/data/cbd/milestones.json (${(fs.statSync(new URL("milestones.json", D)).size / 1e3).toFixed(1)} KB)`);
