// ?costs (with ?boot's line): what each part of the scene costs a frame on this device. Once the first flood is
// ready and the loading stage has gone, it holds the camera's frame rate up (no resting, render/main.js), then for
// each part hides it for 3 s and counts the frames drawn, and shows the frame rate with each part hidden on the
// yellow line: the part whose hiding gains most is what the device spends its frames on. Hidden by the world's
// build steps (world/index.js tags each step's scene objects with userData.part). Touching the map spoils it: the
// camera must stay still. Diagnostic only.
import { params, scene, renderer, scenePass, diag } from "./engine.js";
import { boot } from "./boot.js";
import { shadowHold } from "./sky.js";
import { stageShowing } from "../ui/loader.js";

const PARTS = [
  ["all", []],
  ["buildings", ["buildings", "landmarks"]],
  ["ground", ["ground"]],
  ["water", ["water", "river"]],
  ["trees", ["trees"]],
  ["streets", ["streets", "street life"]],
  ["SouthBank+bridges", ["South Bank", "bridges"]],
  ["backdrop", ["plinth, backdrop, pipes"]],
  ["shadows", "shadows"],
  ["all", []],
  // Then what doesn't depend on what is drawn: half the pixels, nothing but the sky, no anti-aliasing, and straight to
  // the screen without the scene pass and the grade (the last rebuilds the shaders for the screen, so it waits longer).
  ["half px", "px"],
  ["empty", "empty"],
  ["no MSAA", "msaa"],
  ["no post", "direct"],
];
const wait = ms => new Promise(r => setTimeout(r, ms));
async function fps(ms) { const n0 = boot.drawn || 0, t0 = performance.now(); await wait(ms); return ((boot.drawn || 0) - n0) / ((performance.now() - t0) / 1000); }

async function run() {
  while (!boot.done || stageShowing()) await wait(500);
  await wait(4000);
  boot.costing = true;
  const out = [];
  try {
    for (const [label, parts] of PARTS) {
      boot.costs = `costs (keep still): ${out.join(" · ")}${out.length ? " · " : ""}${label}…`;
      const hidden = [], pr = renderer.getPixelRatio(), rt = scenePass()?.renderTarget, samples = rt?.samples;
      let settle = 800;
      if (parts === "shadows") shadowHold.on = true;
      else if (parts === "px") renderer.setPixelRatio(pr / 2);
      else if (parts === "msaa" && rt) { rt.samples = 0; rt.dispose(); }
      else if (parts === "direct") { diag.direct = true; settle = 6000; }
      else for (const o of scene.children) if ((parts === "empty" ? !!o.userData.part : parts.includes(o.userData.part)) && o.visible) { o.visible = false; hidden.push(o); }
      await wait(settle);
      const f = await fps(2500);
      for (const o of hidden) o.visible = true;
      shadowHold.on = false; diag.direct = false;
      if (renderer.getPixelRatio() !== pr) renderer.setPixelRatio(pr);
      if (rt && rt.samples !== samples) { rt.samples = samples; rt.dispose(); }
      out.push(`${label === "all" || (typeof parts === "string" && parts !== "shadows") ? label : "−" + label} ${f.toFixed(0)}`);
    }
    boot.costs = `fps ${out.join(" · ")}`;
  } finally { boot.costing = false; }
}
if (params.has("costs")) run();
