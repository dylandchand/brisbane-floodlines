// Traffic signals, street name signs, parking signs and bollards for the CBD's streets, for drawing only
// (src/world/streetlife.js; the model never sees them). Called by footpath.mjs, which writes them into
// footpath.json beside the awnings and bus stops:
//
//   signals   poles: [x, y, arm length, arm ux, uy, ...heads], each head five numbers [type, facing fx, fy, group,
//             phase]: type 1 a three-aspect vehicle head on the pole, 2 one at the end of a mast arm over the lanes,
//             3 a pedestrian lantern (with a push button on the pole). The head faces (fx, fy). Heads of one
//             junction share a group (its signals cycle together); phase 0 or 1 is the road axis it belongs to.
//             A vehicle head shows green while its phase runs; a pedestrian lantern shows walk while the other
//             phase runs (traffic on the road it crosses is held). Where OSM maps the signals: highway=
//             traffic_signals nodes with a direction, at the stop line (features.json roads' `sl`), and
//             crossing=traffic_signals crossings (features.json crossings of kind 2). A primary pole stands at
//             the kerb to the left of each stop line, a secondary across the junction to the right; approaches
//             of three or more lanes get a mast arm. Posts stand 0.8 m behind the kerb (Council's BSD-4201). Poles within 2 m
//             are one pole. Pole positions are placed,
//             not surveyed.
//   slines    the stop lines with their group and phase, for traffic: [road index in features.json, arc length,
//             direction (1 with the way, −1 against), group, phase].
//   names     street name blades at junctions of two named roads: [x, y, road A ux, uy, road B ux, uy, name A,
//             name B, on a signal pole 0/1], at a corner behind both kerbs.
//   psigns    Council's parking signs (Parking_Sign_locations, CC BY 4.0): [x, y, along the kerb tx, ty, ...plates],
//             plates top first, at most three, each a design × 4 + an arrow (0 none, 1 left, 2 right, 3 both
//             ways); pdesigns lists the designs (see `design`); signs within 0.8 m share a pole. Moved to
//             0.5 m behind the drawn kerb where Council's point is on the road or far behind it.
//   bollards  [x, y, ...] from OSM barrier=bollard nodes, and every 1.5 m along barrier=bollard ways.
import fs from "fs";
import { AREA, toLocal } from "./area.mjs";
import { carriageway } from "./roads.mjs";

const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
const DRIVE = new Set(["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street",
  "service", "busway", "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"]);
const isDrive = t => DRIVE.has(t.highway) && !(t.highway === "service" && t.service && t.service !== "alley")
  && !((t.tunnel && t.tunnel !== "no") || +t.layer < 0 || t.covered === "yes") && t.area !== "yes"
  && !(t.bridge && t.bridge !== "no");
const ABBR = { Street: "St", Road: "Rd", Terrace: "Tce", Lane: "La", Avenue: "Ave", Parade: "Pde", Place: "Pl",
  Boulevard: "Blvd", Highway: "Hwy", Drive: "Dr", Esplanade: "Esp", Crescent: "Cres", Court: "Ct", Square: "Sq" };
const short = n => n.replace(/\b(\w+)$/, w => ABBR[w] ?? w);

// The point and unit direction at arc length s along a flat polyline.
function at(p, s) {
  let a = 0;
  for (let k = 2; k < p.length; k += 2) {
    const L = Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]);
    if (s <= a + L || k === p.length - 2) {
      const u = L ? Math.max(0, Math.min(1, (s - a) / L)) : 0, dx = (p[k] - p[k - 2]) / (L || 1), dy = (p[k + 1] - p[k - 1]) / (L || 1);
      return [p[k - 2] + u * (p[k] - p[k - 2]), p[k - 1] + u * (p[k + 1] - p[k - 1]), dx, dy];
    }
    a += L;
  }
  return null;
}

export function streetLife({ osm, features, signsPath, kerbXY, toRoad, settle, built, inTile }) {
  const builtAt = (x, y) => built[Math.floor(y) * AREA.W + Math.floor(x)];
  const ok = q => q && inTile(q[0], q[1]) && !builtAt(q[0], q[1]);

  // ---- junctions (features.json roads' `j` cuts), grouped where they lie within 25 m: dual carriageways ----
  const J = [];                                  // [x, y, half length, group]
  for (const rd of features.roads) if (rd.j) for (let k = 0; k < rd.j.length; k += 2) {
    const q = at(rd.p, rd.j[k]); if (q) J.push([q[0], q[1], rd.j[k + 1], -1]);
  }
  const parent = J.map((_, i) => i), find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
  const JB = new Map(), jkey = (x, y) => `${Math.floor(x / 25)},${Math.floor(y / 25)}`;
  J.forEach((j, i) => { const k = jkey(j[0], j[1]); (JB.get(k) || JB.set(k, []).get(k)).push(i); });
  const nearJ = (x, y, rad, f) => {
    const bi = Math.floor(x / 25), bj = Math.floor(y / 25);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const i of JB.get(`${bi + a},${bj + b}`) || [])
      if (Math.hypot(J[i][0] - x, J[i][1] - y) < rad) f(i);
  };
  const used = new Set();
  // ---- stop lines: which junction each faces, its group and phase ----
  const SL = [];                                 // { ri, s, dir, x, y, tx, ty, jx, jy, jh, j }
  features.roads.forEach((rd, ri) => {
    if (!rd.sl) return;
    for (let k = 0; k < rd.sl.length; k += 2) {
      const s = rd.sl[k], dir = rd.sl[k + 1], q = at(rd.p, s); if (!q) continue;
      let best = -1, bd = Infinity;
      if (rd.j) for (let m = 0; m < rd.j.length; m += 2) {
        const ahead = (rd.j[m] - s) * dir;
        if (ahead > -3 && ahead < 45 && ahead < bd) { bd = ahead; best = m; }
      }
      let jx, jy, jh, j = -1;
      if (best >= 0) { const p = at(rd.p, rd.j[best]); jx = p[0]; jy = p[1]; jh = rd.j[best + 1]; }
      else { jx = q[0] + q[2] * dir * 12; jy = q[1] + q[3] * dir * 12; jh = 8; }
      let jd = Infinity; nearJ(jx, jy, 45, i => { const d = Math.hypot(J[i][0] - jx, J[i][1] - jy); if (d < jd) { jd = d; j = i; } });
      SL.push({ ri, s, dir, x: q[0], y: q[1], tx: q[2] * dir, ty: q[3] * dir, jx, jy, jh, j, rd });
    }
  });
  // Junctions that stop lines face, joined to the others within 25 m.
  for (const l of SL) if (l.j >= 0) used.add(l.j);
  for (const i of used) nearJ(J[i][0], J[i][1], 25, m => { if (used.has(m)) parent[find(m)] = find(i); });
  const gid = new Map(), groupOf = i => { const r = find(i); if (!gid.has(r)) gid.set(r, gid.size); return gid.get(r); };
  const ref = new Map();                         // group → reference axis
  const phaseOf = (g, tx, ty) => {
    if (!ref.has(g)) ref.set(g, [tx, ty]);
    const [rx, ry] = ref.get(g); return Math.abs(tx * rx + ty * ry) >= 0.6 ? 0 : 1;
  };
  let lone = 100000;
  for (const l of SL) { l.g = l.j >= 0 ? groupOf(l.j) : lone++; l.ph = phaseOf(l.g, l.tx, l.ty); }

  // ---- poles ----
  const poles = [];                              // { x, y, arm, ax, ay, heads: [] }
  const PB = new Map(), pkey = (x, y) => `${Math.floor(x / 10)},${Math.floor(y / 10)}`;
  const poleAt = (x, y, merge = 2) => {
    const bi = Math.floor(x / 10), bj = Math.floor(y / 10);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const p of PB.get(`${bi + a},${bj + b}`) || [])
      if (Math.hypot(p.x - x, p.y - y) < merge) return p;
    const p = { x, y, arm: 0, ax: 0, ay: 0, heads: [] };
    (PB.get(pkey(x, y)) || PB.set(pkey(x, y), []).get(pkey(x, y))).push(p); poles.push(p);
    return p;
  };
  const kerbPoint = (x, y, behind) => { const q = settle(x, y, behind); return ok(q) ? q : null; };
  let nArms = 0;
  for (const l of SL) {
    const { rd, tx, ty } = l, hk = rd.k / 2, lx = ty, ly = -tx;             // left of travel (x east, y south)
    const lanes = rd.o ? rd.l : l.dir > 0 ? (rd.f ?? Math.ceil(rd.l / 2)) : rd.l - (rd.f ?? Math.floor(rd.l / 2));
    // Primary: the left kerb, a metre past the stop line.
    const a = kerbPoint(l.x + tx + lx * (hk + 0.8), l.y + ty + ly * (hk + 0.8), 0.8);
    if (a) {
      const p = poleAt(a[0], a[1]);
      p.heads.push(1, -tx, -ty, l.g, l.ph);
      if (lanes >= 3 && !p.arm) {
        const u = toRoad(a[0], a[1]);
        if (u) { p.arm = r1(Math.min(7, lanes * 3.2 * 0.55)); p.ax = u[0]; p.ay = u[1]; p.heads.push(2, -tx, -ty, l.g, l.ph); nArms++; }
      }
    }
    // Secondary: across the junction, at the kerb to the right.
    const fx = l.jx + tx * (l.jh + 2.5), fy = l.jy + ty * (l.jh + 2.5);
    const b = kerbPoint(fx - lx * (hk + 0.8), fy - ly * (hk + 0.8), 0.8);
    if (b && Math.hypot(b[0] - l.x, b[1] - l.y) < 70) poleAt(b[0], b[1]).heads.push(1, -tx, -ty, l.g, l.ph);
  }
  // Pedestrian lanterns at both ends of each signal crossing, on the side away from the junction it serves.
  let nPed = 0;
  for (const [cx, cy, dx, dy, k, kind] of features.crossings) {
    if (kind !== 2) continue;
    let g = -1, gd = Infinity; nearJ(cx, cy, 40, i => { if (!used.has(i)) return; const d = Math.hypot(J[i][0] - cx, J[i][1] - cy); if (d < gd) { gd = d; g = i; } });
    const grp = g >= 0 ? groupOf(g) : lone++, ph = phaseOf(grp, dx, dy);
    const away = g >= 0 && ((J[g][0] - cx) * dx + (J[g][1] - cy) * dy) > 0 ? -1 : 1;
    const nx = -dy, ny = dx;
    for (const s of [-1, 1]) {
      const q = kerbPoint(cx + nx * s * (k / 2 + 0.8) + dx * away * 1.8, cy + ny * s * (k / 2 + 0.8) + dy * away * 1.8, 0.8);
      if (!q) continue;
      // On the nearest signal post within 3.5 m (a lantern on its own post beside one read as clutter), else its own.
      poleAt(q[0], q[1], 3.5).heads.push(3, -nx * s, -ny * s, grp, ph); nPed++;
    }
  }
  const signals = poles.filter(p => p.heads.length).map(p => [r1(p.x), r1(p.y), p.arm, r2(p.ax), r2(p.ay), ...p.heads.map((v, i) => i % 5 === 1 || i % 5 === 2 ? r2(v) : v)]);
  const slines = SL.map(l => [l.ri, l.s, l.dir, l.g, l.ph]);

  // ---- street name blades at junctions of two named roads ----
  const atNode = new Map();
  for (const w of osm.ways.values()) {
    const t = w.tags; if (!isDrive(t) || !t.name) continue;
    const n = w.nds.length;
    w.nds.forEach((id, i) => {
      for (const o of [i - 1, i + 1]) if (o >= 0 && o < n) {
        const A = osm.nodes.get(id), B = osm.nodes.get(w.nds[o]); if (!A || !B) continue;
        const [x0, y0] = toLocal(...A), [x1, y1] = toLocal(...B), L = Math.hypot(x1 - x0, y1 - y0); if (L < 0.5) continue;
        (atNode.get(id) || atNode.set(id, []).get(id)).push({ name: t.name, x: x0, y: y0, ux: (x1 - x0) / L, uy: (y1 - y0) / L, hk: carriageway(t).k / 2 });
      }
    });
  }
  const names = [], seen = [];
  const hash = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
  for (const [id, list] of atNode) {
    // Two names meeting at an angle (not one road changing its name as it runs on).
    let A = null, B = null;
    for (const a of list) { B = list.find(e => e.name !== a.name && Math.abs(e.ux * a.ux + e.uy * a.uy) < 0.85); if (B) { A = a; break; } }
    if (!B) continue;
    const { x, y } = A; if (!inTile(x, y)) continue;
    const pair = [A.name, B.name].sort().join("|");
    if (seen.some(s => s[2] === pair && Math.hypot(s[0] - x, s[1] - y) < 30)) continue;
    const corners = [[1, 1], [1, -1], [-1, 1], [-1, -1]], h = hash(id);
    let put = null;
    for (let c = 0; c < 4 && !put; c++) {
      const [sa, sb] = corners[(c + h) % 4];
      const px = x + A.ux * sa * (B.hk + 1.2) + B.ux * sb * (A.hk + 1.2), py = y + A.uy * sa * (B.hk + 1.2) + B.uy * sb * (A.hk + 1.2);
      const q = kerbPoint(px, py, 0.8);
      if (q && Math.hypot(q[0] - x, q[1] - y) < Math.max(A.hk, B.hk) + 8) put = q;
    }
    if (!put) continue;
    seen.push([x, y, pair]);
    // On a signal pole if one stands within 4 m.
    let onPole = 0;
    for (const p of poles) if (p.heads.length && Math.hypot(p.x - put[0], p.y - put[1]) < 4) { put = [p.x, p.y]; onPole = 1; break; }
    names.push([r1(put[0]), r1(put[1]), r2(A.ux), r2(A.uy), r2(B.ux), r2(B.uy), short(A.name), short(B.name), onPole]);
  }

  // ---- Council's parking signs ----
  const psigns = [], pdesigns = [], designKey = new Map();
  // Each plate's design from Council's restriction type: [colour (0 red, 1 green, 2 blue), symbol (0 none,
  // 1 no stopping, 2 no parking, 3 wheelchair), big text, lines of small text, hours (1: "Specified Times", which
  // the data doesn't give, so the plate shows an hours line it can't spell out)].
  const design = (type) => {
    const T = type.trim(), up = T.toUpperCase();
    const times = /specified times/i.test(T) ? 1 : 0;
    const except = (/police/i.test(T) && "POLICE VEHICLES") || (/authorised/i.test(T) && "AUTHORISED VEHICLES") || (/bcc vehicle/i.test(T) && "COUNCIL VEHICLES") || (/ambulance/i.test(T) && "AMBULANCES") || null;
    let d;
    if (/^no stopping vehicle no/i.test(T)) d = [0, 1, "", ["NO STOPPING", "RESERVED", "VEHICLE ONLY"], 0];
    else if (/^no stopping/i.test(T)) d = [0, 1, "", except ? ["NO STOPPING", except, "EXCEPTED"] : ["NO STOPPING"], times];
    else if (/^no parking/i.test(T)) d = [0, 2, "", ["NO PARKING"], times];
    else if (/^mail zone/i.test(T)) d = [0, 0, "", ["MAIL ZONE"], 0];
    else if (/^end c$/i.test(T)) d = [0, 0, "", ["END", "CLEARWAY"], 0];
    else if (/tow away/i.test(T)) d = [0, 0, "", ["TOW AWAY", "AREA"], 0];
    else if (/^clearway/i.test(T)) d = [0, 0, "", /all times/i.test(T) ? ["CLEARWAY", "ALL TIMES"] : ["CLEARWAY"], /all times/i.test(T) ? 0 : 1];
    else if (/^bus zone/i.test(T)) d = [0, 0, "", ["BUS", "ZONE"], 0];
    else if (/^taxi zone/i.test(T)) d = [0, 0, "", ["TAXI", "ZONE"], 0];
    else if (/^works zone/i.test(T)) d = [0, 0, "", ["WORKS ZONE", "CONSTRUCTION", "VEHICLES"], 0];
    else if (/^loading zone/i.test(T)) {
      const l = ["LOADING", "ZONE"];
      if (/passenger/i.test(T)) l.push("PASSENGERS 2 MIN");
      if (/commercial/i.test(T)) l.push("COMMERCIAL 20 MIN");
      d = [0, 0, "", l, 0];
    } else if (/^accessible/i.test(T)) d = [2, 3, "", [], 0];
    else if (/^motorcycle/i.test(T)) d = [1, 0, "P", ["MOTOR BIKES", "ONLY"], 0];
    else if (/^(\d+P|1\/[24]P)\s+(meter|pay by app|parallel|angle)/i.test(T)) {
      const [, big, kind] = T.match(/^(\d+P|1\/[24]P)\s+(meter|pay by app|parallel|angle)/i);
      d = [1, 0, big.toUpperCase(), /meter/i.test(kind) ? ["METER"] : /app/i.test(kind) ? ["PAY BY APP"] : /angle/i.test(kind) ? ["ANGLE", "PARKING"] : [], 0];
    } else if (/^P (\d+) Minute/i.test(T)) d = [1, 0, "P", [`${T.match(/^P (\d+)/i)[1]} MIN`], 0];
    else if (/^P \(no limit\)/i.test(T)) d = [1, 0, "P", [], 0];
    else if (/traffic area|traffic parking control/i.test(T)) {
      const words = up.replace(/.*\((.*)\).*/, "$1").replace(/ PARKING CONTROL/, "").split(/\s+/), l = [];
      for (const w of words) { if (l.length && (l[l.length - 1] + " " + w).length <= 12) l[l.length - 1] += " " + w; else l.push(w); }
      d = [1, 0, "", l.slice(0, 4), 0];
    } else d = [0, 0, "", [up.slice(0, 14)], 0];
    const key = JSON.stringify(d);
    if (!designKey.has(key)) { designKey.set(key, pdesigns.length); pdesigns.push(d); }
    return designKey.get(key);
  };
  // Arrows as the reader sees them: 0 none, 1 left, 2 right, 3 both ways.
  const ARROW = { Left: 1, Right: 2, "Bi-Directional": 3 };
  if (fs.existsSync(signsPath)) {
    const F = JSON.parse(fs.readFileSync(signsPath)).features.filter(f => f.properties.ASSETLIFECYCLE === "In Service" && !f.properties.SIGNTEMPORARY);
    const pts = F.map(f => {
      const [e, n] = f.geometry.coordinates, d = design(f.properties.PARKINGRESTRICTIONTYPE || "");
      return { x: e - AREA.E0, y: AREA.N0 + AREA.H - n, d, c: pdesigns[d][0], code: d * 4 + (ARROW[(f.properties.SIGNDIRECTION || "").trim()] || 0) };
    }).filter(p => inTile(p.x, p.y));
    // Signs within 0.8 m are one pole; restrictive plates go on top.
    const done = new Uint8Array(pts.length), B2 = new Map(), bk = (x, y) => `${Math.floor(x)},${Math.floor(y)}`;
    pts.forEach((p, i) => { const k = bk(p.x, p.y); (B2.get(k) || B2.set(k, []).get(k)).push(i); });
    let moved = 0, dropped = 0;
    for (let i = 0; i < pts.length; i++) {
      if (done[i]) continue;
      const grp = [];
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const m of B2.get(`${Math.floor(pts[i].x) + a},${Math.floor(pts[i].y) + b}`) || [])
        if (!done[m] && Math.hypot(pts[m].x - pts[i].x, pts[m].y - pts[i].y) < 0.8) { done[m] = 1; grp.push(pts[m]); }
      let x = grp.reduce((s, p) => s + p.x, 0) / grp.length, y = grp.reduce((s, p) => s + p.y, 0) / grp.length;
      const d = kerbXY(x, y);
      if (!(d >= 0.2 && d <= 1.5)) {
        // Moved to 0.5 m behind the kerb; failing that (no clear kerb nearby), left where it is if it is behind one.
        const q = settle(x, y, 0.5);
        if (ok(q)) { [x, y] = q; moved++; } else if (!(d >= 0.2 && d <= 6)) { dropped++; (psigns.why ||= []).push(r1(d)); continue; }
      }
      if (builtAt(x, y)) { dropped++; continue; }
      const u = toRoad(x, y) || toRoad(Math.round(x), Math.round(y) + 1); if (!u) { dropped++; continue; }
      // One plate per design and arrow, restrictive (red) on top, at most three.
      const plates = [...new Map(grp.map(p => [p.code, p])).values()].sort((a, b) => a.c - b.c || a.code - b.code).slice(0, 3).map(p => p.code);
      psigns.push([r1(x), r1(y), r2(-u[1]), r2(u[0]), ...plates]);
    }
    psigns.stats = { signs: pts.length, moved, dropped };
  }

  // ---- bollards ----
  const bollards = [];
  const addB = (x, y) => { if (inTile(x, y) && !builtAt(x, y)) bollards.push(r1(x), r1(y)); };
  for (const [id, t] of osm.nodeTags) if (t.barrier === "bollard") { const ll = osm.nodes.get(id); if (ll) addB(...toLocal(...ll)); }
  let nWay = 0;
  for (const w of osm.ways.values()) if (w.tags.barrier === "bollard") {
    const p = w.nds.map(id => osm.nodes.get(id)).filter(Boolean).map(ll => toLocal(...ll));
    for (let k = 1; k < p.length; k++) {
      const L = Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]);
      for (let s = 0; s < L; s += 1.5) { addB(p[k - 1][0] + (p[k][0] - p[k - 1][0]) * s / L, p[k - 1][1] + (p[k][1] - p[k - 1][1]) * s / L); nWay++; }
    }
  }

  // ---- road signs from OSM: speed limits, one way, no entry ----
  // OSM maps no traffic_sign nodes in the tile, so the signs follow from the ways' own tags, by simple rules:
  //   speed limit  where a way with a `maxspeed` is entered at a node (its start, and its end too if two-way) where
  //                another road meets with a different limit (a change of limit along a road, or a turn in from a
  //                road with another limit): a plate 12 m in (past the junction), at the kerb on the driver's left,
  //                facing the traffic. None closer than 60 m to another of the same limit facing the same way.
  //   one way      at each node of a one-way road where another road meets it at an angle: a post at the corner past
  //                the junction with two plates back to back, along the one-way road, arrows pointing with its flow.
  //   no entry     at the end of a one-way road that meets a junction (and doesn't run on as another one-way way):
  //                a plate on each kerb a few metres in, facing the junction.
  // rsigns: [x, y, facing fx, fy, kind, value] with kind 1 speed (value km/h), 2 one way (value 1: the arrow points
  // to the reader's right, 0 left), 3 no entry. Placed, not surveyed.
  const anyDrive = t => DRIVE.has(t.highway) && !(t.highway === "service" && t.service && t.service !== "alley")
    && !((t.tunnel && t.tunnel !== "no") || +t.layer < 0 || t.covered === "yes") && t.area !== "yes";
  const at2 = new Map();                         // node → [{ w, i }]: the drive ways through it
  for (const w of osm.ways.values()) if (anyDrive(w.tags)) w.nds.forEach((id, i) => (at2.get(id) || at2.set(id, []).get(id)).push({ w, i }));
  const xy = id => { const ll = osm.nodes.get(id); return ll ? toLocal(...ll) : null; };
  // Unit direction leaving node i of w toward i + s (s ±1), from up to 15 m along the way.
  const dirFrom = (w, i, s) => {
    const a = xy(w.nds[i]); if (!a) return null;
    for (let k = i + s; k >= 0 && k < w.nds.length; k += s) {
      const b = xy(w.nds[k]); if (!b) return null;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L > 15 || k + s < 0 || k + s >= w.nds.length) return L > 0.5 ? [(b[0] - a[0]) / L, (b[1] - a[1]) / L] : null;
    }
    return null;
  };
  // A point d m along w from node i toward i + s (or the way's last point).
  const along = (w, i, s, d) => {
    let a = xy(w.nds[i]), run = 0;
    for (let k = i + s; k >= 0 && k < w.nds.length; k += s) {
      const b = xy(w.nds[k]); if (!b) return null;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (run + L >= d) { const u = (d - run) / L; return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, (b[0] - a[0]) / L, (b[1] - a[1]) / L]; }
      run += L; a = b;
    }
    return null;
  };
  const wayLen = w => { let L = 0; for (let k = 1; k < w.nds.length; k++) { const a = xy(w.nds[k - 1]), b = xy(w.nds[k]); if (a && b) L += Math.hypot(b[0] - a[0], b[1] - a[1]); } return L; };
  const speed = t => { const v = parseInt(t.maxspeed); return v > 0 && v <= 110 ? v : 0; };
  const oneway = t => t.oneway === "yes" && t.junction !== "roundabout" && !/motorway/.test(t.highway);
  // The other roads meeting at a node, each with the direction it leaves the node.
  const others = (id, w) => {
    const out = [];
    for (const e of at2.get(id) || []) {
      if (e.w === w) continue;
      for (const s of [1, -1]) { const d = dirFrom(e.w, e.i, s); if (d) out.push({ w: e.w, d, s, i: e.i }); }
    }
    return out;
  };
  const rsigns = [], spot = (x, y, fx, fy, kind, value) => rsigns.push([r1(x), r1(y), r2(fx), r2(fy), kind, value]);
  // A one-way plate's flow: its arrow points to the reader's right (value 1) or left; the reader's right is (fy, −fx).
  const flowOf = s => s[5] ? [s[3], -s[2]] : [-s[3], s[2]];
  const nearSign = (x, y, kind, value, fx, fy, rad) => rsigns.some(s => s[4] === kind && s[5] === value && s[2] * fx + s[3] * fy > 0.7 && Math.hypot(s[0] - x, s[1] - y) < rad);
  const kerbSide = (x, y, tx, ty, hk, side) => kerbPoint(x + ty * side * (hk + 0.8), y - tx * side * (hk + 0.8), 0.8);   // side 1: left of (tx, ty)
  let nSpeed = 0, nOne = 0, nNo = 0;
  for (const w of osm.ways.values()) {
    const t = w.tags; if (!isDrive(t) || t.highway === "service") continue;
    const n = w.nds.length, hk = carriageway(t).k / 2, len = wayLen(w);
    // Speed limits, at the start (with the way) and, two-way, the end (against it).
    const v = speed(t);
    if (v && len > 30) for (const [i, s] of oneway(t) || t.junction === "roundabout" ? [[0, 1]] : [[0, 1], [n - 1, -1]]) {
      const o = others(w.nds[i], w);
      if (!o.some(e => speed(e.w.tags) && speed(e.w.tags) !== v)) continue;
      const half = Math.max(0, ...o.map(e => carriageway(e.w.tags).k / 2));
      const q = along(w, i, s, Math.min(len * 0.5, half + 12)); if (!q) continue;
      const [x, y, tx, ty] = q;
      if (nearSign(x, y, 1, v, -tx, -ty, 60)) continue;
      const k = kerbSide(x, y, tx, ty, hk, 1); if (!k) continue;
      spot(k[0], k[1], -tx, -ty, 1, v); nSpeed++;
    }
    if (!oneway(t)) continue;
    // One way: at each node where another road meets at an angle, at the corner past it on the flow's left.
    for (let i = 0; i < n; i++) {
      const id = w.nds[i], o = others(id, w); if (!o.length) continue;
      const f = dirFrom(w, i, i < n - 1 ? 1 : -1); if (!f) continue;
      const fl = i < n - 1 ? f : [-f[0], -f[1]];                      // the flow leaving (or reaching) the node
      const cross = o.filter(e => Math.abs(e.d[0] * fl[0] + e.d[1] * fl[1]) < 0.8 && !(e.w.tags.name && e.w.tags.name === t.name));
      if (!cross.length) continue;
      const half = Math.max(...cross.map(e => carriageway(e.w.tags).k / 2));
      const q = i < n - 1 ? along(w, i, 1, half + 1.5) : null;
      const p = q || (() => { const c = xy(id); return c && [c[0] - fl[0] * (half + 1.5), c[1] - fl[1] * (half + 1.5)]; })();
      if (!p) continue;
      // Whichever corner has a footpath, left of the flow first.
      const k = kerbSide(p[0], p[1], fl[0], fl[1], hk, 1) || kerbSide(p[0], p[1], fl[0], fl[1], hk, -1); if (!k) continue;
      // None within 8 m, nor one within 15 m pointing the same way along the same road.
      if (rsigns.some(s => s[4] === 2 && Math.hypot(s[0] - k[0], s[1] - k[1]) < 8)) continue;
      if (rsigns.some(s => s[4] === 2 && Math.hypot(s[0] - k[0], s[1] - k[1]) < 15 && flowOf(s)[0] * fl[0] + flowOf(s)[1] * fl[1] > 0.7)) continue;
      // Two plates back to back, facing either way across the one-way road. Seen from in front of a plate facing
      // (nx, ny), the reader looks along (−nx, −ny), whose right is (ny, −nx).
      for (const sg of [1, -1]) {
        const nx = -fl[1] * sg, ny = fl[0] * sg;
        spot(k[0], k[1], nx, ny, 2, fl[0] * ny + fl[1] * -nx > 0 ? 1 : 0);
      }
      nOne++;
    }
    // No entry where the one-way road ends at a junction it doesn't run on through as another one-way way.
    const id = w.nds[n - 1], o = others(id, w), into = dirFrom(w, n - 1, -1);
    if (o.length && into) {
      const fl = [-into[0], -into[1]];
      const onward = o.some(e => e.s === 1 && e.i === 0 && oneway(e.w.tags) && e.d[0] * fl[0] + e.d[1] * fl[1] > 0.7);
      const runs = o.some(e => oneway(e.w.tags) && e.d[0] * fl[0] + e.d[1] * fl[1] > 0.7);
      if (!onward && !runs && o.some(e => Math.abs(e.d[0] * fl[0] + e.d[1] * fl[1]) < 0.8)) {
        const half = Math.max(...o.map(e => carriageway(e.w.tags).k / 2));
        const q = along(w, n - 1, -1, Math.min(len * 0.5, half + 3));
        if (q) for (const side of [1, -1]) {
          const k = kerbSide(q[0], q[1], fl[0], fl[1], hk, side); if (!k) continue;
          if (nearSign(k[0], k[1], 3, 0, fl[0], fl[1], 15)) continue;   // one facing the junction is enough
          spot(k[0], k[1], fl[0], fl[1], 3, 0); nNo++;
        }
      }
    }
  }

  // ---- turn arrows from OSM turn:lanes, for streets.js (paint) and traffic.js (lane choice) ----
  // turns: [road index in features.json, direction (1 with the way, −1 against), then per lane from the left of the
  // travel direction a bit mask: 1 left, 2 through, 4 right, 8 a merge, 0 none]. The way is matched to features.json
  // by its rounded end points and length; a lane count that doesn't match the road's lanes that way is left out.
  const BIT = { left: 1, slight_left: 1, sharp_left: 1, through: 2, right: 4, slight_right: 4, sharp_right: 4, merge_to_left: 8, merge_to_right: 8 };
  const lanesBits = s => s.split("|").map(l => l.split(";").reduce((b, k) => b | (BIT[k.trim()] || 0), 0));
  const rkey = p => `${p[0]},${p[1]},${p[p.length - 2]},${p[p.length - 1]},${p.length}`;
  const roadAt = new Map(); features.roads.forEach((rd, ri) => roadAt.set(rkey(rd.p), ri));
  const turns = []; let nTurnWays = 0, nSkip = 0;
  for (const w of osm.ways.values()) {
    const t = w.tags; if (!isDrive(t) || !Object.keys(t).some(k => k.startsWith("turn:lanes"))) continue;
    const c = w.nds.map(id => osm.nodes.get(id)); if (c.some(q => !q)) continue;
    let p = []; for (const ll of c) p.push(...toLocal(...ll));
    if (p[0] === p[p.length - 2] && p[1] === p[p.length - 1]) p.length -= 2;
    const ri = roadAt.get(rkey(p.map(r1))); if (ri == null) { nSkip++; continue; }
    const rd = features.roads[ri], fwd = rd.o ? rd.l : rd.f ?? Math.ceil(rd.l / 2), lanes = { 1: fwd, [-1]: rd.o ? 0 : rd.l - fwd };
    const want = rd.o ? [[1, t["turn:lanes"] ?? t["turn:lanes:forward"]]] : [[1, t["turn:lanes:forward"]], [-1, t["turn:lanes:backward"]]];
    let used = false;
    for (const [dir, s] of want) {
      if (!s) continue;
      const bits = lanesBits(s);
      if (bits.length !== lanes[dir] || !bits.some(b => b & 7)) { nSkip++; continue; }
      turns.push([ri, dir, ...bits]); used = true;
    }
    if (used) nTurnWays++;
  }

  // ---- fewer posts: plates share posts, and say a thing once ----
  // A corner had gathered a speed sign, a one-way post, two no-entry plates, parking plates and bare-looking signal
  // posts within a few metres, each on its own post. So:
  //   1. A parking plate is dropped where a kept plate of the same design and arrow faces the same way within 15 m
  //      (a pole left with none goes).
  //   2. A parking pole within 3.5 m of a signal post or a street-name post moves its plates onto that post, and then a
  //      road sign post (a speed limit, a one-way pair, a no entry) within 3.5 m of a signal, name or parking post
  //      does the same, each plate still turned to its own traffic. Plates go from 2.1 m up wherever the post has
  //      room: nothing already on it faces within 70° at that height (a signal head, a lantern, a blade, plates).
  //      A signal post's top is its lantern, so plates fit under it; a pedestrian post or a parking post may be
  //      raised to 3.8 m. What can't fit keeps its own post.
  // mounts: [host kind (0 signals, 1 names, 2 psigns), host index, bottom height, own x, own y (its old post, used if
  // the host isn't drawn), plate type (0 parking, 1 road), then parking: along the kerb tx, ty, plate code, 0; road:
  // facing fx, fy, kind, value].
  const PLATE = 0.47, ROADH = { 1: 0.6, 2: 0.25, 3: 0.65 }, MAXTOP = 3.8, NEAR = 3.5, WIDE = 1.22;
  const headingOfPlate = (tx, ty) => { const c = Math.cos(0.61), sn = Math.sin(0.61); return Math.atan2(c * ty + sn * tx, c * -tx + sn * ty); };
  const dAng = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const postCount = () => signals.length + names.filter(n => !n[8]).length + psigns.length + new Set(rsigns.map(r => r[0] + "," + r[1])).size;
  const before = { posts: postCount(), signals: signals.length, names: names.filter(n => !n[8]).length, psigns: psigns.length, rposts: new Set(rsigns.map(r => r[0] + "," + r[1])).size };
  // 1. Parking plates said twice.
  {
    const kept = [];                                     // [x, y, tx, ty, code]
    let dropped = 0;
    for (let i = 0; i < psigns.length; i++) {
      const p = psigns[i], plates = p.slice(4).filter(code => {
        const dup = kept.some(k => k[4] === code && k[2] * p[2] + k[3] * p[3] > 0.7 && Math.hypot(k[0] - p[0], k[1] - p[1]) < 15);
        if (dup) dropped++; else kept.push([p[0], p[1], p[2], p[3], code]);
        return !dup;
      });
      psigns[i] = plates.length ? [...p.slice(0, 4), ...plates] : null;
    }
    for (let i = psigns.length; i--;) if (!psigns[i]) psigns.splice(i, 1);
    if (psigns.stats) psigns.stats.repeated = dropped;
  }
  // Hosts: what is already on each post, as [heading, bottom, top] (heading null: all round).
  const hosts = [];
  signals.forEach((sg, i) => {
    const occ = [], used = [], veh = sg.slice(5).some((v, k) => k % 5 === 0 && v !== 3);
    for (let k = 5; k < sg.length; k += 5) {
      const [type, fx, fy] = sg.slice(k, k + 3), h = Math.atan2(fx, fy);
      if (type === 2) continue;
      let lift = 0; for (const [uh, ut] of used) if (dAng(uh, h) < 0.6 && (ut === 3) === (type === 3)) lift += type === 3 ? 0.6 : -0.95;
      used.push([h, type]);
      occ.push(type === 1 ? [h, 3.08 + lift, 4.2 + lift] : [h, 2.15 + lift, 2.8 + lift]);
    }
    hosts.push({ kind: 0, i, x: sg[0], y: sg[1], occ, top: veh ? 4.1 : MAXTOP });
  });
  names.forEach((n, i) => {
    if (n[8]) return;
    hosts.push({ kind: 1, i, x: n[0], y: n[1], occ: [[null, 2.7, 3.3]], top: 3.3 });
  });
  const HB = new Map(), hk = (x, y) => `${Math.floor(x / 8)},${Math.floor(y / 8)}`;
  const addHost = h => (HB.get(hk(h.x, h.y)) || HB.set(hk(h.x, h.y), []).get(hk(h.x, h.y))).push(h);
  hosts.forEach(addHost);
  const nearHosts = (x, y, kinds) => {
    const out = [], bi = Math.floor(x / 8), bj = Math.floor(y / 8);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const h of HB.get(`${bi + a},${bj + b}`) || [])
      if (kinds.includes(h.kind) && !h.gone && Math.hypot(h.x - x, h.y - y) < NEAR) out.push(h);
    return out.sort((p, q) => Math.hypot(p.x - x, p.y - y) - Math.hypot(q.x - x, q.y - y));
  };
  // The lowest bottom from 2.1 m at which a block `hgt` tall with these headings fits on the host, or -1.
  const fit = (h, headings, hgt) => {
    for (let y = 2.1; y + hgt <= h.top + 1e-6; y += 0.05) {
      if (!h.occ.some(([oh, b, t]) => y < t && y + hgt > b && (oh === null || headings.some(q => dAng(q, oh) < WIDE)))) return y;
    }
    return -1;
  };
  const mounts = [];
  // 2a. Parking poles onto signal and name posts.
  const keepP = [], movedP = [];
  for (const p of psigns) {
    const plates = p.slice(4), hd = headingOfPlate(p[2], p[3]), hgt = plates.length * PLATE - 0.02;
    let done = false;
    for (const h of nearHosts(p[0], p[1], [0, 1])) {
      const y = fit(h, [hd], hgt); if (y < 0) continue;
      h.occ.push([hd, y, y + hgt]);
      plates.forEach((code, n) => movedP.push([h, y + (plates.length - 1 - n) * PLATE, p[0], p[1], 0, p[2], p[3], code, 0]));
      done = true; break;
    }
    if (!done) keepP.push(p);
  }
  psigns.length = 0; psigns.push(...keepP);
  psigns.forEach((p, i) => {
    const hd = headingOfPlate(p[2], p[3]), n = p.length - 4;
    const h = { kind: 2, i, x: p[0], y: p[1], occ: [[hd, 2.1, 2.1 + n * PLATE]], top: MAXTOP };
    hosts.push(h); addHost(h);
  });
  // 2b. Road sign posts onto signal, name and parking posts.
  const rposts = new Map();
  for (const r of rsigns) { const k = r[0] + "," + r[1]; (rposts.get(k) || rposts.set(k, []).get(k)).push(r); }
  const keepR = [], movedR = [];
  for (const list of rposts.values()) {
    const [x, y] = list[0], hgt = Math.max(...list.map(r => ROADH[r[4]])), hds = list.map(r => Math.atan2(r[2], r[3]));
    let done = false;
    for (const h of nearHosts(x, y, [0, 1, 2])) {
      const b = fit(h, hds, hgt); if (b < 0) continue;
      hds.forEach(q => h.occ.push([q, b, b + hgt]));
      for (const r of list) movedR.push([h, b + (hgt - ROADH[r[4]]), x, y, 1, r[2], r[3], r[4], r[5]]);
      done = true; break;
    }
    if (!done) keepR.push(...list);
  }
  rsigns.length = 0; rsigns.push(...keepR);
  for (const [h, ...m] of [...movedP, ...movedR]) mounts.push([h.kind, h.i, r2(m[0]), ...m.slice(1)]);
  const after = { posts: postCount(), signals: signals.length, names: names.filter(n => !n[8]).length, psigns: psigns.length, rposts: new Set(rsigns.map(r => r[0] + "," + r[1])).size };
  console.log(`posts: ${before.posts} → ${after.posts} (signals ${before.signals}, names ${before.names}, parking ${before.psigns} → ${after.psigns}, road signs ${before.rposts} → ${after.rposts}); ${psigns.stats?.repeated ?? 0} parking plates said twice dropped; ${movedP.length} parking and ${movedR.length} road plates on shared posts`);

  const heads = signals.reduce((n, s) => n + (s.length - 5) / 5, 0);
  console.log(`road signs: ${nSpeed} speed limits, ${nOne} one-way posts (two plates each), ${nNo} no entry`);
  console.log(`turn lanes: ${turns.length} approaches on ${nTurnWays} ways (${nSkip} left out: unmatched or lanes don't agree)`);
  console.log(`signals: ${signals.length} poles, ${heads} heads (${nArms} mast arms, ${nPed} pedestrian lanterns), ${SL.length} stop lines in ${gid.size} junction groups`);
  console.log(`street names: ${names.length} junction signs (${names.filter(n => n[8]).length} on signal poles)`);
  if (psigns.why && process.env.WHY) { const h = {}; for (const d of psigns.why) { const k = d !== d ? "nan" : d < -4 ? "<-4" : d < 0 ? "road" : d < 6 ? "0-6" : ">6"; h[k] = (h[k] || 0) + 1; } console.log(h); }
  if (psigns.stats) console.log(`parking signs: ${psigns.stats.signs} signs on ${psigns.length} poles (${psigns.stats.moved} moved to the footpath, ${psigns.stats.dropped} dropped)`);
  console.log(`bollards: ${bollards.length / 2} (${nWay} along ways)`);
  if (pdesigns.length) console.log(`parking plates: ${pdesigns.length} designs`);
  return { signals, slines, names, psigns, pdesigns, bollards, rsigns, mounts, turns };
}
