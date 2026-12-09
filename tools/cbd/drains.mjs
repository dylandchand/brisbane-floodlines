// Brisbane City Council's stormwater network on the CBD tile: nodes (pits and pipe joints) and pipes, with
// invert levels filled in where the records have none, outlets joined to the river, and the backflow valves
// near Margaret Street. Read from data-raw/cbd/drains-*.geojson (fetch.mjs drains), used by build.mjs.
//
// Records (Council open data, "Stormwater - * - Existing", EPSG:7856):
//   pipes      polylines drawn from upstream to downstream; DIAMETER "375 MM", WIDTH for box sections,
//              USIL / DSIL invert levels (m AHD; 0 or 999 mean unknown), depth to invert at each end
//   gullies    street inlets: grate size "900 * 600" (mm), kerb lintel length (m), IL, DEPTH
//   manholes, junctions, outlets (end structures): IL, SL, DEPTH
// Kept: drain and gully-connection pipes. Left out: roof-water pipes (building connections, and buildings are
// walls in the model), foul-water pipes and rising mains, retired assets, and pipes more than half over the
// river or with both ends more than 20 m out over it or off the tile (drainage hung under bridge decks). Nodes standing in river cells take the nearest land's ground.
//
// Levels. Council's surface levels agree with the LiDAR (median difference 0.00 m), so inverts are m AHD.
// Each node's invert, in order of preference:
//   0  its own structure's IL
//   1  the lowest invert recorded on a pipe end that meets it
//   2  ground minus a recorded depth (the structure's DEPTH, or a pipe's depth to invert at that end)
//   3  interpolated along the network from known nodes (weighted by pipe length), no higher than minimum cover
//   4  ground minus minimum cover, where a connected group has no known level at all
// Minimum cover is 0.6 m over the largest pipe at the node. A recorded level more than 12 m below the ground,
// or above it, is treated as unknown.
//
// Splits: where a pipe end or a structure sits partway along another pipe, that pipe is split there.
// Street and field gullies with no mapped lead are joined to the nearest node within LEAD_R by an assumed
// 225 mm pipe (sized = 2 in drains.json; 1 = size recorded, 0 = size defaulted by pipe type).
// Outlets are end structures and dangling pipe ends within 15 m of a river cell; each is joined to its nearest
// river cell within 40 m. Pipes leaving the tile end at a closed node on the edge.
// Valves: Council lists 66 backflow devices at 16 river locations (map dated December 2020); one location,
// "Margaret Street, CBD", is in the tile. The map draws only a rough area, so outlets on the CBD bank within
// VALVE_R of where Margaret Street meets the river are given a one-way valve.
import fs from "fs";
import { AREA, NX, NY } from "./area.mjs";

const R = AREA.DX, CHANNEL = 1;
export const NODE = { JOINT: 0, GULLY: 1, MANHOLE: 2, JUNCTION: 3, OUTLET: 4, EDGE: 5 };
export const VALVE_R = 300, LEAD_R = 10;

const known = v => typeof v === "number" && v !== 0 && v !== 999 && v > -8 && v < 80;
const mm = s => { const m = /([\d.]+)\s*MM/i.exec(s || ""); return m ? +m[1] / 1000 : 0; };

export function buildDrains({ raw, ground, kind, margaret }) {
  const read = f => JSON.parse(fs.readFileSync(new URL(`drains-${f}.geojson`, raw))).features;
  const loc = ([e, n]) => [e - AREA.E0, AREA.N0 + AREA.H - n];
  const inTile = ([x, y]) => x >= 0 && y >= 0 && x < AREA.W && y < AREA.H;
  const cellAt = ([x, y]) => { const i = Math.floor(x / R), j = Math.floor(y / R); return i >= 0 && j >= 0 && i < NX && j < NY ? j * NX + i : -1; };
  const log = [];

  // ---- Pipes ----
  const all = read("pipes"), pipes = [];
  let bridge = 0;
  // Share of a polyline's length over river cells: drainage hung under a bridge deck, not in the ground.
  const overRiver = c => {
    let wet = 0, tot = 0;
    for (let i = 1; i < c.length; i++) {
      const L = Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]), n = Math.max(1, Math.ceil(L / 2.5));
      for (let s = 0; s < n; s++) { const q = cellAt([c[i - 1][0] + (c[i][0] - c[i - 1][0]) * (s + 0.5) / n, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * (s + 0.5) / n]); tot += L / n; if (q >= 0 && kind[q] === CHANNEL) wet += L / n; }
    }
    return tot > 20 ? wet / tot : 0;
  };
  // A point over the river more than 20 m from any land cell (mid-span on a bridge).
  const offshore = ([x, y]) => {
    const c = cellAt([x, y]); if (c < 0 || kind[c] !== CHANNEL) return false;
    const i0 = Math.floor(x / R), j0 = Math.floor(y / R), s = Math.ceil(20 / R);
    for (let j = j0 - s; j <= j0 + s; j++) for (let i = i0 - s; i <= i0 + s; i++) if (i >= 0 && j >= 0 && i < NX && j < NY && kind[j * NX + i] !== CHANNEL && Math.hypot(i - i0, j - j0) * R <= 20) return false;
    return true;
  };
  for (const f of all) {
    const p = f.properties;
    if (p.RETIRED === "YES" || /FOUL|RISING|ROOF/.test(p.PIPETYPE || "")) continue;
    const g = f.geometry, c = (g.type === "MultiLineString" ? g.coordinates.flat() : g.coordinates).map(loc);
    if (c.length < 2 || (!inTile(c[0]) && !inTile(c[c.length - 1]))) continue;
    if (overRiver(c) > 0.5 || (offshore(c[0]) || offshore(c[c.length - 1])) && [c[0], c[c.length - 1]].every(e => offshore(e) || !inTile(e))) { bridge++; continue; }
    const box = /BOX/.test(p.PIPESHAPE || "") && mm(p.WIDTH) > 0;
    let d = mm(p.DIAMETER), dSrc = "record";
    if (!d) { d = /GULLY/.test(p.PIPETYPE) ? 0.225 : 0.375; dSrc = "default"; }
    pipes.push({ c, d, w: box ? mm(p.WIDTH) : 0, dSrc, type: p.PIPETYPE, us: known(p.USIL) ? p.USIL : null, ds: known(p.DSIL) ? p.DSIL : null,
      usDepth: p.UPSTREAMDEPTHINVERT > 0 && p.UPSTREAMDEPTHINVERT < 12 ? p.UPSTREAMDEPTHINVERT : null,
      dsDepth: p.DOWNSTREAMDEPTHINVERT > 0 && p.DOWNSTREAMDEPTHINVERT < 12 ? p.DOWNSTREAMDEPTHINVERT : null });
  }
  log.push(`drains: ${pipes.length} of ${all.length} pipes kept (drain and gully connection; roof water, foul water, rising mains, retired, and ${bridge} over the river under bridge decks left out)`);

  // ---- Structures ----
  const structs = [];
  for (const [layer, type] of [["junctions", NODE.JUNCTION], ["gullies", NODE.GULLY], ["manholes", NODE.MANHOLE], ["outlets", NODE.OUTLET]])
    for (const f of read(layer)) if (f.properties.RETIRED !== "YES") { const [x, y] = loc(f.geometry.coordinates); structs.push({ type, p: f.properties, x, y }); }

  // ---- Splits: a pipe that joins another partway along it (a T-junction), or a structure standing on a pipe that
  // runs straight through it, splits that pipe there. Pipe ends within 0.5 m of another pipe count, and
  // structures within 1 m of a pipe that has no end within 1.5 m of them. ----
  const segIdx = new Map(), sk = (x, y) => `${Math.floor(x / 10)},${Math.floor(y / 10)}`;
  pipes.forEach((p, k) => { for (let i = 1; i < p.c.length; i++) { const [ax, ay] = p.c[i - 1], [bx, by] = p.c[i]; const cells = new Set([sk(ax, ay), sk(bx, by), sk((ax + bx) / 2, (ay + by) / 2)]); for (const c of cells) (segIdx.get(c) || segIdx.set(c, []).get(c)).push([k, i]); } });
  const chain = p => { const s = [0]; for (let i = 1; i < p.c.length; i++) s.push(s[i - 1] + Math.hypot(p.c[i][0] - p.c[i - 1][0], p.c[i][1] - p.c[i - 1][1])); return s; };
  pipes.forEach(p => { p.s = chain(p); p.cuts = []; });
  const onPipe = (x, y, tol, skip) => {
    let best = null;
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (const [k, i] of segIdx.get(`${Math.floor(x / 10) + di},${Math.floor(y / 10) + dj}`) || []) {
      if (skip.has(k)) continue;
      const p = pipes[k], [ax, ay] = p.c[i - 1], [bx, by] = p.c[i], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)), d = Math.hypot(ax + t * dx - x, ay + t * dy - y);
      const at = p.s[i - 1] + t * (p.s[i] - p.s[i - 1]), L = p.s[p.s.length - 1];
      if (d < tol && at > 0.5 && at < L - 0.5 && (!best || d < best.d)) best = { k, at, d, pt: [ax + t * dx, ay + t * dy] };
    }
    return best;
  };
  const endsNear = (x, y, r) => pipes.some(p => Math.hypot(p.c[0][0] - x, p.c[0][1] - y) < r || Math.hypot(p.c[p.c.length - 1][0] - x, p.c[p.c.length - 1][1] - y) < r);
  let tees = 0, through = 0;
  pipes.forEach((p, k) => { for (const e of [p.c[0], p.c[p.c.length - 1]]) { const hit = onPipe(e[0], e[1], 0.5, new Set([k])); if (hit) { pipes[hit.k].cuts.push({ at: hit.at, pt: e }); tees++; } } });
  for (const st of structs) { if (endsNear(st.x, st.y, 1.5)) continue; const hit = onPipe(st.x, st.y, 1, new Set()); if (hit) { pipes[hit.k].cuts.push({ at: hit.at, pt: [st.x, st.y] }); through++; } }
  const split = [];
  for (const p of pipes) {
    if (!p.cuts.length) { split.push(p); continue; }
    const L = p.s[p.s.length - 1], cuts = p.cuts.sort((a, b) => a.at - b.at).filter((c, i, a) => !i || c.at - a[i - 1].at > 0.5);
    const lerp = at => (p.us != null && p.ds != null ? p.us + (p.ds - p.us) * at / L : null);
    let from = 0, start = p.c[0], i = 1;
    for (const [n, cut] of [...cuts, { at: L, pt: p.c[p.c.length - 1] }].entries()) {
      const c = [start]; while (i < p.c.length && p.s[i] < cut.at - 1e-6) c.push(p.c[i++]);
      c.push(cut.pt);
      split.push({ ...p, c, us: from === 0 ? p.us : lerp(from), ds: n === cuts.length ? p.ds : lerp(cut.at),
        usDepth: from === 0 ? p.usDepth : null, dsDepth: n === cuts.length ? p.dsDepth : null, cuts: undefined, s: undefined });
      from = cut.at; start = cut.pt;
    }
  }
  pipes.length = 0; pipes.push(...split);
  log.push(`drains: split pipes at ${tees} T-junctions and under ${through} structures standing on a through pipe; ${pipes.length} pipe lengths`);

  // ---- Nodes: pipe end points snapped to 0.5 m, then the nearest structure within 1.5 m ----
  const key = ([x, y]) => `${Math.round(x * 2)},${Math.round(y * 2)}`;
  const nodes = [], byKey = new Map();
  const nodeFor = p => { const k = key(p); let n = byKey.get(k); if (n == null) { n = nodes.length; byKey.set(k, n); nodes.push({ x: p[0], y: p[1], type: NODE.JOINT, pipes: [] }); } return n; };
  for (const [k, p] of pipes.entries()) { p.a = nodeFor(p.c[0]); p.b = nodeFor(p.c[p.c.length - 1]); nodes[p.a].pipes.push(k); nodes[p.b].pipes.push(k); }
  const bucket = new Map(), bk = (x, y) => `${Math.floor(x / 10)},${Math.floor(y / 10)}`;
  nodes.forEach((n, k) => { const b = bk(n.x, n.y); (bucket.get(b) || bucket.set(b, []).get(b)).push(k); });
  const near = (x, y, r) => {
    let best = -1, bd = r;
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (const k of bucket.get(`${Math.floor(x / 10) + di},${Math.floor(y / 10) + dj}`) || []) {
      const d = Math.hypot(nodes[k].x - x, nodes[k].y - y); if (d < bd) { bd = d; best = k; }
    }
    return best;
  };
  const RANK = { [NODE.OUTLET]: 4, [NODE.MANHOLE]: 3, [NODE.GULLY]: 2, [NODE.JUNCTION]: 1, [NODE.JOINT]: 0 };
  let placed = 0, loose = 0, leads = 0;
  const looseGullies = [];
  for (const st of structs) {
    const { type, p, x, y } = st, k = near(x, y, 1.5);
    if (k < 0) { if (inTile([x, y])) { loose++; if (type === NODE.GULLY && !/ROOF/.test(p.SUBTYPECD || "")) looseGullies.push(st); } continue; }
    place(nodes[k], st); placed++;
  }
  // Street and field gullies whose lead to the main pipe isn't mapped: joined to the nearest node within
  // LEAD_R by an assumed 225 mm pipe.
  for (const st of looseGullies) {
    const k = near(st.x, st.y, LEAD_R);
    if (k < 0 || !inTile([nodes[k].x, nodes[k].y])) continue;
    const n = nodes.length; nodes.push({ x: st.x, y: st.y, type: NODE.JOINT, pipes: [] }); place(nodes[n], st);
    pipes.push({ c: [[st.x, st.y], [nodes[k].x, nodes[k].y]], d: 0.225, w: 0, dSrc: "assumed", type: "GULLY CONNECT", us: null, ds: null, usDepth: null, dsDepth: null, a: n, b: k });
    nodes[n].pipes.push(pipes.length - 1); nodes[k].pipes.push(pipes.length - 1); leads++;
  }
  log.push(`drains: ${nodes.length} nodes; ${placed} structures placed on pipe ends; ${leads} of ${loose} loose ones joined by an assumed lead (gullies within ${LEAD_R} m), the rest left out`);

  function place(n, { type, p }) {
    if (RANK[type] >= RANK[n.type]) n.type = type;
    if (known(p.IL)) n.il = n.il == null ? p.IL : Math.min(n.il, p.IL);
    if (p.DEPTH > 0 && p.DEPTH < 12) n.depth = p.DEPTH;
    if (type === NODE.GULLY) {
      const g = /(\d+)\s*\*\s*(\d+)/.exec(p.INLETSIZE || ""), lintel = p.LINTELLENGTH > 0 && p.LINTELLENGTH < 10 ? p.LINTELLENGTH : 0;
      n.grate = g ? +(g[1] * g[2] / 1e6).toFixed(3) : null; n.lintel = lintel || null;
    }
  }

  // ---- Ground at each node, and the edge ----
  for (const n of nodes) {
    n.cell = cellAt([n.x, n.y]);
    if (n.cell < 0) { n.type = NODE.EDGE; const i = Math.min(NX - 1, Math.max(0, Math.floor(n.x / R))), j = Math.min(NY - 1, Math.max(0, Math.floor(n.y / R))); n.cell = j * NX + i; }
    n.ground = kind[n.cell] === CHANNEL ? landNear(n.cell) : ground[n.cell];
    n.dmax = Math.max(...n.pipes.map(k => pipes[k].d));
  }
  function landNear(c0) {
    const i0 = c0 % NX, j0 = (c0 / NX) | 0;
    for (let r = 1; r < 20; r++) { let best = null, bd = Infinity; for (let j = j0 - r; j <= j0 + r; j++) for (let i = i0 - r; i <= i0 + r; i++) { if (i < 0 || j < 0 || i >= NX || j >= NY) continue; const c = j * NX + i; if (kind[c] === CHANNEL) continue; const d = (i - i0) ** 2 + (j - j0) ** 2; if (d < bd) { bd = d; best = ground[c]; } } if (best != null) return best; }
    return ground[c0];
  }
  const plausible = (n, v) => v != null && v <= n.ground + 0.05 && v >= n.ground - 12;

  // ---- Inverts ----
  for (const [k, n] of nodes.entries()) {
    const ends = n.pipes.map(q => (pipes[q].a === k ? pipes[q].us : pipes[q].ds)).filter(v => plausible(n, v));
    const depths = [n.depth, ...n.pipes.map(q => (pipes[q].a === k ? pipes[q].usDepth : pipes[q].dsDepth))].filter(v => v != null);
    if (plausible(n, n.il)) { n.inv = n.il; n.src = 0; }
    else if (ends.length) { n.inv = Math.min(...ends); n.src = 1; }
    else if (depths.length) { n.inv = n.ground - Math.max(...depths); n.src = 2; }
  }
  // Relax unknown nodes toward the length-weighted mean of their neighbours, known nodes fixed.
  const free = nodes.map((n, k) => (n.inv == null ? k : -1)).filter(k => k >= 0);
  for (const k of free) nodes[k].inv = null;
  for (let it = 0; it < 400; it++) {
    let moved = 0;
    for (const k of free) {
      let s = 0, w = 0;
      for (const q of nodes[k].pipes) { const o = nodes[pipes[q].a === k ? pipes[q].b : pipes[q].a]; if (o.inv == null) continue; const wt = 1 / Math.max(1, Math.hypot(o.x - nodes[k].x, o.y - nodes[k].y)); s += o.inv * wt; w += wt; }
      if (!w) continue;
      const v = s / w; if (nodes[k].inv == null || Math.abs(v - nodes[k].inv) > 1e-4) moved++;
      nodes[k].inv = v;
    }
    if (!moved) break;
  }
  for (const k of free) {
    const n = nodes[k], cap = n.ground - 0.6 - n.dmax;
    if (n.inv == null) { n.inv = cap; n.src = 4; } else { n.inv = Math.min(n.inv, cap); n.src = 3; }
  }
  // Pipe end inverts: the pipe's own record where plausible, else its node's.
  for (const p of pipes) {
    const A = nodes[p.a], B = nodes[p.b];
    p.ia = plausible(A, p.us) ? p.us : A.inv; p.ib = plausible(B, p.ds) ? p.ds : B.inv;
    p.len = 0; for (let i = 1; i < p.c.length; i++) p.len += Math.hypot(p.c[i][0] - p.c[i - 1][0], p.c[i][1] - p.c[i - 1][1]);
  }

  // ---- Outlets: joined to the nearest river cell ----
  const riverNear = (x, y, r) => {
    let best = -1, bd = r;
    const i0 = Math.floor(x / R), j0 = Math.floor(y / R), s = Math.ceil(r / R);
    for (let j = j0 - s; j <= j0 + s; j++) for (let i = i0 - s; i <= i0 + s; i++) {
      if (i < 0 || j < 0 || i >= NX || j >= NY || kind[j * NX + i] !== CHANNEL) continue;
      const d = Math.hypot((i + 0.5) * R - x, (j + 0.5) * R - y); if (d < bd) { bd = d; best = j * NX + i; }
    }
    return best;
  };
  let outlets = 0, deadOutlets = 0;
  for (const n of nodes) {
    n.river = -1;
    if (n.type === NODE.EDGE) continue;
    const dangling = n.pipes.length === 1 && riverNear(n.x, n.y, 15) >= 0;
    if (n.type === NODE.OUTLET || dangling) {
      n.river = riverNear(n.x, n.y, 40);
      if (n.river >= 0) { n.type = NODE.OUTLET; outlets++; } else if (n.type === NODE.OUTLET) { n.type = NODE.JOINT; deadOutlets++; }
    }
  }
  log.push(`drains: ${outlets} outlets joined to the river; ${deadOutlets} end structures with no river within 40 m (closed)`);

  // ---- Valves: CBD-bank outlets near Margaret Street's river end ----
  const sameBank = (x0, y0, x1, y1) => {
    const L = Math.hypot(x1 - x0, y1 - y0), n = Math.ceil(L / 2.5);
    for (let s = 1; s < n; s++) { const c = cellAt([x0 + (x1 - x0) * s / n, y0 + (y1 - y0) * s / n]); if (c >= 0 && kind[c] === CHANNEL) return false; }
    return true;
  };
  let valves = 0;
  for (const n of nodes) {
    n.valve = n.type === NODE.OUTLET && Math.hypot(n.x - margaret[0], n.y - margaret[1]) < VALVE_R && sameBank(n.x, n.y, margaret[0], margaret[1]);
    if (n.valve) valves++;
  }
  log.push(`drains: ${valves} outlets with a backflow valve (within ${VALVE_R} m of Margaret Street's river end, same bank)`);

  // ---- Report ----
  const srcCount = [0, 0, 0, 0, 0]; for (const n of nodes) srcCount[n.src]++;
  const typeCount = {}; for (const n of nodes) { const t = Object.keys(NODE).find(k => NODE[k] === n.type); typeCount[t] = (typeCount[t] || 0) + 1; }
  log.push(`drains: node types ${Object.entries(typeCount).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(", ")}`);
  log.push(`drains: node inverts from own record ${srcCount[0]}, pipe records ${srcCount[1]}, recorded depth ${srcCount[2]}, interpolated ${srcCount[3]}, cover only ${srcCount[4]}`);
  log.push(`drains: pipe sizes recorded ${pipes.filter(p => p.dSrc === "record").length}, defaulted ${pipes.filter(p => p.dSrc === "default").length}, assumed leads ${pipes.filter(p => p.dSrc === "assumed").length}; total length ${(pipes.reduce((s, p) => s + p.len, 0) / 1000).toFixed(1)} km`);
  // Connected groups, and how many reach an outlet.
  const par = nodes.map((_, k) => k), find = k => (par[k] === k ? k : (par[k] = find(par[k])));
  for (const p of pipes) par[find(p.a)] = find(p.b);
  const groups = new Map(); nodes.forEach((n, k) => { const r = find(k); const g = groups.get(r) || groups.set(r, { n: 0, out: false, gullies: 0 }).get(r); g.n++; if (n.type === NODE.OUTLET) g.out = true; if (n.type === NODE.GULLY) g.gullies++; });
  const gs = [...groups.values()], gul = gs.reduce((s, g) => s + g.gullies, 0), gulOut = gs.filter(g => g.out).reduce((s, g) => s + g.gullies, 0);
  log.push(`drains: ${gs.length} connected groups, ${gs.filter(g => g.out).length} reaching an outlet; ${gulOut} of ${gul} gullies drain to the river`);

  // ---- Shipped form: columns ----
  const r2 = v => Math.round(v * 100) / 100, r1 = v => Math.round(v * 10) / 10;
  const json = {
    nodes: {
      x: nodes.map(n => r1(n.x)), y: nodes.map(n => r1(n.y)), cell: nodes.map(n => n.cell), type: nodes.map(n => n.type),
      invert: nodes.map(n => r2(n.inv)), ground: nodes.map(n => r2(n.ground)), levelFrom: nodes.map(n => n.src),
      river: nodes.map(n => n.river), valve: nodes.map(n => (n.valve ? 1 : 0)),
      grate: nodes.map(n => n.grate ?? 0), lintel: nodes.map(n => n.lintel ?? 0),
    },
    pipes: {
      a: pipes.map(p => p.a), b: pipes.map(p => p.b), d: pipes.map(p => r2(p.d)), w: pipes.map(p => r2(p.w)),
      len: pipes.map(p => r1(p.len)), ia: pipes.map(p => r2(p.ia)), ib: pipes.map(p => r2(p.ib)),
      gully: pipes.map(p => (/GULLY/.test(p.type) ? 1 : 0)), sized: pipes.map(p => ({ record: 1, default: 0, assumed: 2 })[p.dSrc]),
      line: pipes.map(p => p.c.flatMap(q => q.map(r1))),
    },
    types: NODE, levelFrom: ["own record", "pipe record", "recorded depth", "interpolated", "cover only"],
    valves: { near: margaret.map(r1), radius: VALVE_R, source: "Brisbane City Council, backflow device locations map (December 2020): location 5, Margaret Street, CBD" },
  };
  return { json, log, nodes, pipes };
}
