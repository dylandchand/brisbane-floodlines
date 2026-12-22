// Lights along Queen's Wharf's riverside after dark. The resort's river frontage (the Star Grand, its podium, Rosewood
// and Dorsett, the Residences) had no lamps of its own: the street lamps (props.js) stand along roads, so after dark
// the walls and floodwater there were near black, and Watching the water rise at the Star Grand at 1974's peak
// (01:20 29 Jan) showed a black wall. Queen's Wharf's public realm is lit at night (its riverside walk and plazas);
// which fittings stand where isn't published, so this is a rule: a slim pole 3 m out from each wall that faces the
// river (a march out from it meets the river before another building), every 12 m, and along the bank within 60 m of the
// resort every 15 m; kept off roads, buildings, the river and other lamps. They go into the night light map with
// the street lamps (index.js), which lights the ground, the floodwater and the walls' solid parts round them, and wet
// paving mirrors them. Glass walls stay dark beside them (lamplight passes into the unlit rooms). Drawing only.
import * as THREE from "three/webgpu";
import { lampOn } from "./nightlight.js";
import { color, uv, vec3, float, floor, fract, step, max, smoothstep, mix, positionWorld, normalWorld, cameraPosition, distance } from "three/tsl";
import { S, KIND } from "../sim/solver.js";
import { standAt, kerbAt } from "./kerb.js";
import { deckOver } from "./bridges.js";
import { uNight } from "../render/sky.js";
import { powerOff } from "./power.js";
import { city } from "./city.js";
import { lamps as streetLamps } from "./props.js";
import { hideBeyond, forgetFar, SMALL } from "./farview.js";

const NAMES = ["Rosewood and Dorsett", "Queen's Wharf Residences", "The Star Grand", "Queen's Wharf"];
const OUT = 3, EVERY = 12, POLE = 5.0, APART = 9;

export let wharfLamps = [];                               // [x, headY, z, groundY, strength] for the night light map
let group = null;

function inRing(x, y, r) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// The Star Grand's lower floors lit after dark: its casino, bars and restaurants keep late hours, and its bronze glass
// with the city's pattern of lit floors (city.js, about one in eight) left the riverside facade black. A shell 6 cm
// outside the glass from the ground to LIT_TOP, drawn only at night: 3.6 m storeys (as landmarks.js), 1.8 m bays,
// most panes lit warm, a dark slab edge at each floor. Which floors are lit is a guess. Cut out by day.
const LIT_TOP = 30, STOREY = 3.6, BAY = 1.8;
function litMaterial() {
  const u = uv().x, v = uv().y, row = floor(v.div(STOREY)), bay = floor(u.div(BAY));
  const hash = x => { const q = fract(x.mul(0.1031)); const r = q.mul(q.add(33.33)); return fract(r.mul(r.add(r))); };
  const fy = fract(v.div(STOREY)), fx = fract(u.div(BAY));
  const pane = smoothstep(0.0, 0.03, fx).mul(smoothstep(0.97, 1.0, fx).oneMinus()).mul(smoothstep(0.12, 0.16, fy)).mul(smoothstep(0.93, 0.97, fy).oneMinus());
  // about four panes in five lit, and above the bottom two floors one floor in seven dark (a closed room, plant)
  const on = step(0.22, hash(row.mul(7.31).add(bay.mul(0.73)).add(3.1))).mul(max(step(0.14, hash(row.mul(2.17).add(11.3))), step(row, 1.5)));
  const warm = mix(vec3(1.0, 0.74, 0.46), vec3(1.0, 0.86, 0.66), hash(bay.mul(1.7).add(row.mul(5.3))));
  // a room seen through the glass: brightest under its ceiling (a line of downlights just below the slab), the
  // floor and furniture darker
  const room = smoothstep(0.2, 0.85, fy).mul(0.55).add(0.3).add(smoothstep(0.84, 0.88, fy).mul(smoothstep(0.9, 0.93, fy).oneMinus()).mul(0.6));
  const fade = smoothstep(500, 900, distance(positionWorld, cameraPosition)).oneMinus();   // the city's own far glow takes over
  // Solid where a lit pane is, cut out elsewhere (and wholly by day): see-through, it lost to the facade drawn after it.
  const m = new THREE.MeshBasicNodeMaterial({ alphaTest: 0.5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  m.colorNode = warm.mul(room).mul(mix(float(0.5), float(0.75), hash(row.add(bay.mul(3.3)))));
  m.opacityNode = pane.mul(on).mul(uNight).mul(fade).mul(powerOff(positionWorld, normalWorld).oneMinus());   // dark once the flood is at its doors
  return m;
}
function litShell(b, ox, oz) {
  const r = b.rings[0], pos = [], uvs = [];
  let area = 0; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) area += r[j] * r[i + 1] - r[i] * r[j + 1];
  const turn = area > 0 ? -1 : 1, base = b.base ?? 0;
  let along = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const ax = r[j], ay = r[j + 1], bx = r[i], by = r[i + 1], L = Math.hypot(bx - ax, by - ay);
    if (L < 0.2) continue;
    const nx = -(by - ay) / L * turn * 0.06, ny = (bx - ax) / L * turn * 0.06;
    const A = [ax + nx - ox, ay + ny - oz], B = [bx + nx - ox, by + ny - oz], y0 = base, y1 = base + LIT_TOP;
    pos.push(A[0], y0, A[1], B[0], y0, B[1], B[0], y1, B[1], A[0], y0, A[1], B[0], y1, B[1], A[0], y1, A[1]);
    uvs.push(along, 0, along + L, 0, along + L, LIT_TOP, along, 0, along + L, LIT_TOP, along, LIT_TOP);
    along += L;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  return g;
}

export function buildWharf(scene) {
  if (group) { scene.remove(group); group.traverse(o => o.geometry?.dispose()); group = null; }
  forgetFar(o => o.userData.far === "wharf");
  wharfLamps = [];
  const bs = city.data?.buildings, m = city.data?.meta;
  if (S.scene !== "cbd" || !bs || !m) return;
  const ox = m.width / 2, oz = m.height / 2;
  const cellKind = (x, y) => {
    const i = Math.floor(x / S.DX), j = Math.floor(y / S.DX);
    return i < 0 || j < 0 || i >= S.NX || j >= S.NY ? -1 : S.kind[j * S.NX + i];
  };
  const wharf = bs.filter(b => !b.part && NAMES.includes(b.name) && b.rings?.[0]);
  const blocked = (x, y) => bs.some(b => !b.part && b.rings?.[0] && inRing(x, y, b.rings[0]));
  // Does a march out from (x, y) along (nx, ny) meet the river before a building? (The expressway's deck between
  // the resort and the river isn't a building cell.)
  const facesRiver = (x, y, nx, ny) => {
    for (let d = 0; d < 160; d += 2.5) {
      const k = cellKind(x + nx * d, y + ny * d);
      if (k === KIND.CHANNEL) return true;
      if (k === KIND.BUILDING || k < 0) return false;
    }
    return false;
  };
  const near = (x, z) => [...streetLamps, ...wharfLamps].some(l => Math.hypot(l[0] - x, l[2] - z) < APART);
  for (const b of wharf) {
    const r = b.rings[0];
    let area = 0; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) area += r[j] * r[i + 1] - r[i] * r[j + 1];
    const turn = area > 0 ? -1 : 1;                        // which side of each edge is outside (y runs south)
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const ax = r[j], ay = r[j + 1], bx = r[i], by = r[i + 1], L = Math.hypot(bx - ax, by - ay);
      if (L < 4) continue;
      const tx = (bx - ax) / L, ty = (by - ay) / L, nx = -ty * turn, ny = tx * turn;
      for (let s = Math.min(L / 2, EVERY / 2); s < L; s += EVERY) {
        const x = ax + tx * s + nx * OUT, y = ay + ty * s + ny * OUT, X = x - ox, Z = y - oz;
        const k = cellKind(x, y);
        if (k === KIND.CHANNEL || k < 0 || blocked(x, y)) continue;   // the outlines, not the 5 m building cells
        const kb = kerbAt(X, Z); if (kb != null && kb < 0.5) continue;      // not on a road
        if (!facesRiver(x, y, nx, ny) || near(X, Z)) continue;
        const g = standAt(X, Z), over = deckOver(X, Z);
        if (over != null && over < g + POLE + 0.6) continue;                // not up into a deck
        wharfLamps.push([X, g + POLE - 0.15, Z, g, 1]);
      }
    }
  }
  // Along the bank in front of the resort (its riverwalk is a boardwalk over the water, which the ground doesn't
  // carry): open land cells beside the river within 60 m of the resort, a lamp 2 m in from the bank, 15 m apart.
  const box = wharf.reduce((a, b) => { const r = b.rings[0]; for (let i = 0; i < r.length; i += 2) { a[0] = Math.min(a[0], r[i]); a[1] = Math.min(a[1], r[i + 1]); a[2] = Math.max(a[2], r[i]); a[3] = Math.max(a[3], r[i + 1]); } return a; }, [1e9, 1e9, -1e9, -1e9]);
  const D = S.DX, bank = [];
  for (let y = box[1] - 60; y <= box[3] + 60; y += D) for (let x = box[0] - 60; x <= box[2] + 60; x += D) {
    const cx = (Math.floor(x / D) + 0.5) * D, cy = (Math.floor(y / D) + 0.5) * D, k = cellKind(cx, cy);
    if (k === KIND.CHANNEL || k === KIND.BUILDING || k < 0) continue;
    let rx = 0, ry = 0;                                     // toward the river, from the channel cells beside it
    for (const [dx, dy] of [[D, 0], [-D, 0], [0, D], [0, -D]]) if (cellKind(cx + dx, cy + dy) === KIND.CHANNEL) { rx += dx; ry += dy; }
    if (!rx && !ry) continue;
    const L = Math.hypot(rx, ry);
    bank.push([cx - rx / L * 2, cy - ry / L * 2]);
  }
  for (const [x, y] of bank) {
    const X = x - ox, Z = y - oz;
    if (cellKind(x, y) === KIND.CHANNEL || blocked(x, y)) continue;
    const kb = kerbAt(X, Z); if (kb != null && kb < 0.5) continue;
    if ([...streetLamps, ...wharfLamps].some(l => Math.hypot(l[0] - X, l[2] - Z) < 15)) continue;
    const g = standAt(X, Z), over = deckOver(X, Z);
    if (over != null && over < g + POLE + 0.6) continue;
    wharfLamps.push([X, g + POLE - 0.15, Z, g, 1]);
  }
  group = new THREE.Group(); group.name = "wharf-lights";
  const lit = litMaterial();
  for (const b of wharf) if (b.name === "The Star Grand") {
    const shell = new THREE.Mesh(litShell(b, ox, oz), lit);
    shell.name = "star-grand-lit-floors";
    group.add(shell);
  }
  scene.add(group);
  if (!wharfLamps.length) return;
  const n = wharfLamps.length, o = new THREE.Object3D();
  const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.07, POLE, 8).translate(0, POLE / 2, 0),
    new THREE.MeshStandardNodeMaterial({ color: 0x3b3a36, roughness: 0.5, metalness: 0.5 }), n);
  const lensMat = new THREE.MeshStandardNodeMaterial({ color: 0x2c2c2a, roughness: 0.4 });
  lensMat.emissiveNode = color(0xfff0d4).mul(uNight.mul(2.2)).mul(lampOn(positionWorld));
  const head = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.12, 0.42, 12).translate(0, POLE + 0.05, 0), lensMat, n);
  wharfLamps.forEach(([x, , z, g], i) => {
    o.position.set(x, g, z); o.updateMatrix();
    pole.setMatrixAt(i, o.matrix); head.setMatrixAt(i, o.matrix);
  });
  for (const mesh of [pole, head]) {
    mesh.castShadow = mesh === pole; mesh.receiveShadow = true; mesh.computeBoundingSphere();
    mesh.userData.far = "wharf"; hideBeyond(mesh, SMALL);
    group.add(mesh);
  }
}
