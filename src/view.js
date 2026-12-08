// 3D view: three.js r128 (global THREE from the classic script tags in index.html).
// Ground mesh, water mesh coloured by depth, houses as boxes, and the probe pin. Reads S, never writes it.
import { S, KIND, houseWet } from "./solver.js";
import { HOUSE_H } from "./terrain.js";

const T = window.THREE;
const hex = s => new T.Color(s);

const LAND = [[0, hex("#7c7a62")], [2.5, hex("#b4c49c")], [6, hex("#d2d1ad")], [12, hex("#ddd1b0")], [30, hex("#b3a685")]];
const ROAD = hex("#ece8dc"), LEVEE = hex("#a8551b"), WET = hex("#d6127e");
const ROOF = [hex("#8f99a3"), hex("#b98a6c"), hex("#a7aeb4")];
// Depth ramp; the legend in index.html uses the same five colours.
const RAMP = [[0, hex("#cfeaf3")], [0.3, hex("#8cc6e3")], [1, hex("#4a97cf")], [2, hex("#2161a8")], [3, hex("#0e3770")]];

let el, renderer, scene, cam, controls, hemi, sun;
let terrain, water, houses, pin, tPos, tCol, wPos, wCol;
let vex = 3, zlo = 0, zhi = 30;
const tmp = new T.Color(), m4 = new T.Matrix4(), q0 = new T.Quaternion(), v3 = new T.Vector3(), s3 = new T.Vector3();

// Ground under each cell: house cells are drawn at ground level, with a box on top.
const ground = c => S.kind[c] === KIND.ROOF ? S.z[c] - HOUSE_H : S.z[c];
const cellX = i => (i - (S.NX - 1) / 2) * S.DX;
const cellZ = j => (j - (S.NY - 1) / 2) * S.DX;

function ramp(stops, x, out) {
  for (let n = 1; n < stops.length; n++) {
    if (x <= stops[n][0] || n === stops.length - 1) {
      const a = stops[n - 1], b = stops[n], t = Math.max(0, Math.min(1, (x - a[0]) / (b[0] - a[0])));
      out.copy(a[1]).lerp(b[1], t);
      return;
    }
  }
}

function landCol(c, out) {
  const k = S.kind[c];
  if (k === KIND.ROAD) return out.copy(ROAD);
  if (k === KIND.LEVEE) return out.copy(LEVEE);
  // Real DEMs are stretched onto the same palette so their relief reads the same way.
  const e = S.proc ? ground(c) : (S.z[c] - zlo) / (zhi - zlo || 1) * 30;
  ramp(LAND, e, out);
}

export function initView(container) {
  el = container;
  renderer = new T.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  el.prepend(renderer.domElement);
  scene = new T.Scene();
  cam = new T.PerspectiveCamera(42, 1, 1, 20000);
  controls = new T.OrbitControls(cam, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.47;
  hemi = new T.HemisphereLight(0xffffff, 0x8a8470, 0.6);
  sun = new T.DirectionalLight(0xffffff, 0.62);
  sun.position.set(-600, 700, -400);
  scene.add(hemi, sun);

  new MutationObserver(theme).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", theme);
  new ResizeObserver(() => {
    const w = el.clientWidth, h = el.clientHeight;
    renderer.setSize(w, h, false);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
  }).observe(el);
  theme();
}

export const canvas = () => renderer.domElement;
export const setOrbit = on => { controls.enabled = on; };

function grid() {
  const { NX, NY } = S, pos = new Float32Array(NX * NY * 3), idx = [];
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const c = (j * NX + i) * 3; pos[c] = cellX(i); pos[c + 2] = cellZ(j); }
  for (let j = 0; j < NY - 1; j++) for (let i = 0; i < NX - 1; i++) { const a = j * NX + i, b = a + 1, c = a + NX, d = c + 1; idx.push(a, c, b, b, c, d); }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.BufferAttribute(pos, 3));
  g.setAttribute("color", new T.BufferAttribute(new Float32Array(NX * NY * 3), 3));
  g.setIndex(idx);
  return g;
}

// Rebuild everything for new terrain (sample or DEM) and frame the camera on it.
export function build(probe) {
  for (const m of [terrain, water, houses]) if (m) { scene.remove(m); m.geometry.dispose(); }
  terrain = new T.Mesh(grid(), new T.MeshLambertMaterial({ vertexColors: true }));
  water = new T.Mesh(grid(), new T.MeshPhongMaterial({ vertexColors: true, transparent: true, opacity: 0.86, shininess: 70, specular: 0x445566 }));
  tPos = terrain.geometry.attributes.position; tCol = terrain.geometry.attributes.color;
  wPos = water.geometry.attributes.position; wCol = water.geometry.attributes.color;
  scene.add(terrain, water);

  houses = null;
  if (S.houses.length) {
    const box = new T.BoxGeometry(1, 1, 1);
    box.translate(0, 0.5, 0);
    houses = new T.InstancedMesh(box, new T.MeshLambertMaterial({ color: 0xffffff }), S.houses.length);
    for (let k = 0; k < S.houses.length; k++) houses.setColorAt(k, ROOF[k % 3]);
    scene.add(houses);
  }

  zlo = Infinity; zhi = -Infinity;
  for (const v of S.z) { if (v < zlo) zlo = v; if (v > zhi) zhi = v; }

  if (!pin) { pin = new T.Mesh(new T.CylinderGeometry(1, 1, 1, 12), new T.MeshLambertMaterial({ color: 0xd6127e })); scene.add(pin); }
  const span = Math.max(S.NX, S.NY) * S.DX;
  pin.scale.set(span * 0.004, span * 0.07, span * 0.004);
  cam.position.set(span * 0.5, span * 0.62, span * 0.78);
  cam.far = span * 20;
  cam.updateProjectionMatrix();
  controls.target.set(0, focusY(), 0);
  scene.fog = new T.Fog(skyCol(), span * 1.4, span * 4);

  paintTerrain();
  updateWater();
  placePin(probe);
}

const focusY = () => (S.proc ? 4 : (zlo + zhi) / 2) * vex;

export function paintTerrain() {
  const n = S.NX * S.NY, p = tPos.array, col = tCol.array;
  for (let c = 0; c < n; c++) {
    p[c * 3 + 1] = ground(c) * vex;
    landCol(c, tmp);
    col[c * 3] = tmp.r; col[c * 3 + 1] = tmp.g; col[c * 3 + 2] = tmp.b;
  }
  tPos.needsUpdate = true; tCol.needsUpdate = true;
  terrain.geometry.computeVertexNormals();
  placeHouses();
}

function placeHouses() {
  if (!houses) return;
  const w = 3 * S.DX * 0.86;
  S.houses.forEach((hs, k) => {
    const c = hs.j * S.NX + hs.i;
    v3.set(cellX(hs.i), ground(c) * vex, cellZ(hs.j));
    s3.set(w, HOUSE_H * vex, w);
    houses.setMatrixAt(k, m4.compose(v3, q0, s3));
  });
  houses.instanceMatrix.needsUpdate = true;
}

// Roofs turn magenta when the house has water at the door.
export function updateHouses() {
  if (!houses) return;
  S.houses.forEach((hs, k) => houses.setColorAt(k, houseWet(hs) ? WET : ROOF[k % 3]));
  houses.instanceColor.needsUpdate = true;
}

export function updateWater() {
  const n = S.NX * S.NY, h = S.h, p = wPos.array, col = wCol.array;
  for (let c = 0; c < n; c++) {
    const d = h[c], g = ground(c);
    if (d > 0.02) { p[c * 3 + 1] = (g + d) * vex; ramp(RAMP, d, tmp); }
    else { p[c * 3 + 1] = (g - 0.6) * vex; tmp.setRGB(0.8, 0.9, 0.95); }   // dry: tucked under the ground
    col[c * 3] = tmp.r; col[c * 3 + 1] = tmp.g; col[c * 3 + 2] = tmp.b;
  }
  wPos.needsUpdate = true; wCol.needsUpdate = true;
  water.geometry.computeVertexNormals();
}

export function placePin(probe) {
  const c = probe.j * S.NX + probe.i;
  pin.position.set(cellX(probe.i), (ground(c) + S.h[c]) * vex + pin.scale.y / 2, cellZ(probe.j));
}

export function setVex(v, probe) {
  vex = v;
  paintTerrain();
  updateWater();
  placePin(probe);
  controls.target.y = focusY();
}

function skyCol() { return new T.Color(getComputedStyle(el).backgroundColor || "#dcebf0"); }

// Follow the page theme: sky and fog match the view's background, and light drops a little on dark pages.
export function theme() {
  const sky = skyCol(), dark = sky.r + sky.g + sky.b < 1.2;
  scene.background = sky;
  if (scene.fog) scene.fog.color = sky;
  hemi.intensity = dark ? 0.5 : 0.6;
  sun.intensity = dark ? 0.52 : 0.62;
}

export function render() { controls.update(); renderer.render(scene, cam); }

const ray = new T.Raycaster(), ndc = new T.Vector2();
export function cellAt(e) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, cam);
  const hit = ray.intersectObject(terrain)[0];
  if (!hit) return null;
  const i = Math.round(hit.point.x / S.DX + (S.NX - 1) / 2), j = Math.round(hit.point.z / S.DX + (S.NY - 1) / 2);
  return i >= 0 && j >= 0 && i < S.NX && j < S.NY ? { i, j } : null;
}
