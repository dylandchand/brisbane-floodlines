// What stands between the way in (front.js, which a phone loads by itself) and the 3D city (main.js and all it brings): the menu calls these once
// the city's code is here. Anything picked before the city is ready waits for it.
import { S } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { app, playEvent, setPlaying } from "../ui/panels.js";
import { startWith, isSimple } from "../ui/mode.js";
import { arriving, flyToView } from "../ui/arrival.js";
import { orbitPose } from "../camera/tour.js";
import { walkAt, isWalking } from "../ui/walkhud.js";
import { wantStreet } from "../world/prepare.js";
import { groundAt } from "../world/layout.js";
import { compareWith } from "../ui/scorecard.js";
import * as THREE from "three/webgpu";

const $ = id => document.getElementById(id), body = document.body.classList, BNE = 10 * 3600e3;
const until = ok => new Promise(res => { const t = () => (ok() ? res() : setTimeout(t, 120)); t(); });
const landed = () => app.replay && sim.recording && !arriving() && !body.contains("loading") && !$("ldStage");
export const opened = () => !!landed();
// Where "Walk the streets" puts you: Queen Street Mall, which stayed dry, on the afternoon of 12 January 2011.
const MALL = { flood: 2011, at: "2011-01-12T14:30", eye: [-70, -280, 1.7], look: [-20, -323, 2.4] };

// The flood and moment, then on foot or in the air.
async function goTo({ flood, at, view, eye, look }) {
  if (app.replayYear !== flood || !sim.recording) { await playEvent(flood); await until(() => sim.recording && String(sim.recording.header.event) === String(flood)); }
  compareWith(0); setPlaying(false);
  await sim.seek((Date.parse(at + ":00Z") - BNE - sim.recording.header.clock0) / 1000);
  if (eye) { wantStreet(); walkAt(eye[0], eye[1], Math.atan2(eye[0] - look[0], eye[1] - look[1]), false); }
  else { const [x, z, d, el, az] = view; flyToView(orbitPose(new THREE.Vector3(x, groundAt(x, z), z), az, el, d)); }
}
// Out of a story or off the street, so the next choice starts from the map.
function leave() { if (body.contains("touring")) $("tourClose").click(); if (isWalking()) $("walkExit").click(); }

let turn = 0;
export async function enter(way, go) {
  const me = ++turn;
  if (!landed()) {                                       // the first load is still under way: the loading card says what comes next
    startWith(way === "story" ? "story" : way === "full" ? "full" : "simple");
    if (way === "walk" || way === "moment") { await until(landed); if (me === turn) await goTo(go || MALL); }
    return;
  }
  leave();
  if (way === "story") $("sStory").click();
  else if (way === "full") $("sFull").click();
  else { if (!isSimple()) $("toSimple").click(); if (way !== "map") await goTo(go || MALL); }
}
export const pause = () => { const was = app.playing; setPlaying(false); return () => setPlaying(was); };
export const scene = () => S.scene;
