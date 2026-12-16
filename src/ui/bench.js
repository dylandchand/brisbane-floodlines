// The stutter benchmark. From a fresh load (?bench, or __bench() in the console once the first flood is ready) it
// flies to eight places across the tile, runs the flood story stop by stop, and walks in at a CBD junction, each
// part a segment of render/prof.js; then prints one block: frame gaps (median, p90, p99, max, frames over 33 and
// 50 ms), pipelines added, shader builds and draws per part. ?bench=story,flights,walk picks the order.
// Only a fresh load means anything: shaders built once stay built, so a second run of the same parts is smooth.
import * as THREE from "three/webgpu";
import { params } from "../render/engine.js";
import { PROF, profMark, profReport, segments, gapStats, nextFrame, driven, slow, frameNo } from "../render/prof.js";
import { flyToView, arriving } from "./arrival.js";
import { orbitPose, inFlight } from "../camera/tour.js";
import { walkAt } from "./walkhud.js";
import { walker, stick } from "../camera/walk.js";
import { loading } from "./loader.js";
import { app } from "./panels.js";
import * as world from "../world/index.js";

const $ = id => document.getElementById(id);
const raf = nextFrame;
const frames = async n => { for (let k = 0; k < n; k++) await raf(); };
const until = async (ok, max = 20000) => { for (let k = 0; k < max && !ok(); k++) await raf(); };
const V = (x, z) => new THREE.Vector3(x, 0, z);

// Across the tile (world metres; local = world + (1000, 1050)): the mall, Kangaroo Point, South Bank, the Botanic
// Gardens, West End, the Turbot Street viaduct, the river at Queen's Wharf, then home.
const FLIGHTS = [
  ["Queen Street Mall", () => orbitPose(V(-60, -300), 200, 40, 250)],
  ["Kangaroo Point", () => orbitPose(V(700, 200), 300, 30, 200)],
  ["South Bank", () => orbitPose(V(-430, 525), 30, 35, 220)],
  ["Botanic Gardens", () => orbitPose(V(402, 417), 120, 40, 260)],
  ["West End", () => orbitPose(V(-862, 242), 250, 35, 220)],
  ["Turbot Street", () => orbitPose(V(116, -734), 180, 40, 220)],
  ["Queen's Wharf", () => orbitPose(V(-100, 150), 200, 25, 300)],
  ["home", () => world.framePose()],
];

async function fly(name, pose) {
  profMark("fly " + name);
  let done = false;
  flyToView(pose, () => { done = true; });
  await until(() => done);
  await frames(30);                      // what loads after landing (kerb skin, close trees) counts too
}

async function flights() { for (const [n, p] of FLIGHTS) await fly(n, p()); }

// The flood story through the Tour button, stop by stop: each stop's flight, then the recording playing on to it.
async function story() {
  profMark("story start");
  $("tourBtn").click();
  await until(() => !$("tour").hidden && $("tourNav").querySelector(".main"));
  $("tourNav").querySelector(".main").click();        // Start the story
  for (let k = 1; k < 20; k++) {
    profMark(`story stop ${k + 1}`);
    await frames(2);
    await until(() => !inFlight() && !app.playing);
    await frames(30);
    const next = [...$("tourNav").querySelectorAll("button")].find(b => b.textContent === "Next");
    if (!next) break;
    next.click();
  }
  const own = [...$("tourNav").querySelectorAll("button")].find(b => b.textContent.startsWith("Explore"));
  own?.click();
  await frames(10);
}

// Walk in at the signalised junction on Edward Street, walk ahead for five seconds, and back out.
async function walk() {
  profMark("walk in");
  walkAt(167, -345);
  await until(() => walker.active && !walker.flying);
  await frames(30);
  profMark("walking");
  stick.y = 1;
  await frames(300);
  stick.y = 0;
  profMark("walk out");
  $("walkExit").click();
  await until(() => !walker.active);
  await frames(60);
}

const PARTS = { flights, story, walk };
let running = false;
export async function bench(order = params.get("bench") || "flights,story,walk") {
  if (running) return;
  running = true;
  await nextFrame();                     // the page has started (and the loading card with it)
  await until(() => !loading());
  const choice = document.querySelector('#welcome:not([hidden]) [data-view="full"]');
  choice?.click();                       // a first visit: the full view
  await until(() => !arriving());
  const from = frameNo();
  profMark("opening view");
  await frames(120);
  for (const p of order.split(",")) await PARTS[p.trim()]?.();
  profMark(null);
  const all = gapStats(segments.flatMap(s => s.gaps));
  const text = `Benchmark (${order}), ${new Date().toISOString()}, ${innerWidth} × ${innerHeight}, ${driven ? `background page, ${driven} frames driven back to back (the rest the page's own)` : "page shown"}\n`
    + `All parts: ${all.n} frames, median ${all.median.toFixed(1)} ms, p99 ${all.p99.toFixed(1)}, max ${all.max.toFixed(1)}, ${all.over33} over 33 ms, ${all.over50} over 50 ms\n` + profReport(false)
    + "\nSlowest frames (ms: the parts of the loop over 2 ms; builds):\n" + slow.filter(f => f.f >= from).sort((a, b) => b.ms - a.ms).slice(0, 10).map(f => `  ${f.ms.toFixed(0)}: ${Object.entries(f.laps).filter(([, v]) => v > 2).map(([k, v]) => `${k} ${v}`).join(", ")}${f.upMB > 0.05 ? `; uploads ${f.upMB} MB` : ""}${f.builds.length ? `; ${f.builds.length} builds` : ""}`).join("\n");
  console.log(text);
  window.__benchResult = text;
  running = false;
  return text;
}
if (PROF) window.__bench = bench;
if (params.has("bench")) bench();
