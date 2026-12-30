// What stands between the way in (front.js, which a phone loads by itself) and the 3D city (main.js and all it brings): the menu calls these once
// the city's code is here. Anything picked before the city is ready waits for it.
import { sim } from "../sim/client.js";
import { app, playEvent, setPlaying } from "../ui/panels.js";
import { startWith, isSimple } from "../ui/mode.js";
import { pickedEarly } from "../ui/loader.js";
import { clock12 } from "../ui/when.js";
import { arriving, flyToView } from "../ui/arrival.js";
import { orbitPose } from "../camera/tour.js";
import { walkAt, isWalking } from "../ui/walkhud.js";
import { swooping } from "../camera/walk.js";
import { wantStreet } from "../world/prepare.js";
import { groundAt } from "../world/layout.js";
import { compareWith } from "../ui/scorecard.js";
import { openPlaces } from "../ui/places.js";
import { followStory } from "../ui/tour.js";
import { WALK } from "./films.js";
import { front } from "./state.js";
import * as THREE from "three/webgpu";

const $ = id => document.getElementById(id), body = document.body.classList, BNE = 10 * 3600e3;
const until = ok => new Promise(res => { const t = () => (ok() ? res() : setTimeout(t, 120)); t(); });
const landed = () => app.replay && sim.recording && !arriving() && !body.contains("loading") && !$("ldStage");
export const opened = () => !!landed();
// The menu covers the city, so nothing is lost by getting street level ready at full speed behind it: whoever picks a walk or
// the story then arrives on finished streets.
until(landed).then(() => { if (front.up) wantStreet(); });
// The flood and moment, then on foot or in the air.
async function goTo({ flood, at, view, eye, look }) {
  if (app.replayYear !== flood || !sim.recording) { await playEvent(flood); await until(() => sim.recording && String(sim.recording.header.event) === String(flood)); }
  compareWith(0); setPlaying(false);
  await sim.seek((Date.parse(at + ":00Z") - BNE - sim.recording.header.clock0) / 1000);
  if (eye) { wantStreet(); walkAt(eye[0], eye[1], Math.atan2(eye[0] - look[0], eye[1] - look[1]), false); }
  else { const [x, z, d, el, az] = view; flyToView(orbitPose(new THREE.Vector3(x, groundAt(x, z), z), az, el, d)); }
}
// Out of a story or off the street, so the next choice starts from the map.
async function leave(toStreet) {
  if (body.contains("touring")) $("tourClose").click();
  if (isWalking() && !toStreet) { $("walkExit").click(); await until(() => !isWalking() && !swooping()); }
}

let turn = 0, begun = false, first = null;
export async function enter(way, go) {
  const me = ++turn;
  if (!begun) {                                          // the first choice answers the page's own question, whether or not the city has loaded; its loading card says what comes next
    begun = true;
    first = startWith(way === "story" ? "story" : way === "full" ? "full" : "simple");
    if (way !== "story" && way !== "full") { pickedEarly(way === "map" ? "simple" : way); await until(landed); await first; if (me === turn) await on(way, go); }   // (first: it sets the clock to the opening moment, and going on beside it lost the race for the clock nine times in ten)
    return;
  }
  await until(landed); await first; if (me !== turn) return;
  const spot = go || (way === "walk" ? WALK : null);
  await leave(!!spot?.eye);
  if (way === "story") followStory(2011);                // (the flood the menu names; the map's own button tells the one on screen)
  else if (way === "full") $("sFull").click();
  else { if (!isSimple()) $("toSimple").click(); await on(way, go); }
}
const on = (way, go) => (way === "find" ? openPlaces(true) : way === "map" ? null : goTo(go || WALK));
export const pause = () => { const was = app.playing; setPlaying(false); return () => setPlaying(was); };
// What "Carry on" goes back to: "2011 flood, 13 January, 4 am".
export function where() {
  const r = sim.recording; if (!r) return "The city is as you left it";
  const d = new Date(r.header.clock0 + sim.playTime * 1000 + BNE);
  return `${r.header.event} flood, ${d.getUTCDate()} ${["January", "February"][d.getUTCMonth()] || ""}, ${clock12(d)}`;
}
