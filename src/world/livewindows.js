// What moves in the windows after dark, on the walls near enough for the full facade (city.js): a television in some of the flats, a lamp switched
// off or on now and then, and here and there an office tube on its way out. Only where the building still has its power (power.js). Drawn for the
// life it gives the street, by a rule: which rooms had anyone in them isn't known. `?nolive` leaves it all out, with the stuttering street lamps,
// hazard lights and rings over the drains (lampfail.js, vehicles.js, wake.js), to compare. Where less motion is asked for, everything holds still.
import { vec3, vec2, float, floor, step, smoothstep, mix, sin, time, uniform } from "three/tsl";
import { params } from "../render/engine.js";

export const still = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
export const lively = () => !params.has("nolive") && !still.matches;
const FILM = import.meta.env.DEV && params.has("film");
export const uTv = uniform(0.07), uCandle = uniform(0);                      // the share of flats with a television on; films only: of those without power, with a candle

// `keep`: how much of its light a lit upper window holds now; `glow`: light a dark one gives. `id` the pane, `bid` the building.
export function liveWindows({ hash, id, bid, upper, isFlats, powered, fy, wx }) {
  const h = k => hash(id.mul(k).add(bid.mul(1.3)).add(k)), t = time.mul(lively() ? 1 : 0).toVar();
  // One lit room in seven is switched off and on again, each in its own time (35 to 105 s).
  const turn = floor(t.div(h(9.7).mul(70).add(35)).add(h(2.9).mul(9))), switched = step(0.86, h(7.1)).mul(step(0.5, hash(turn.mul(1.3).add(id))).oneMinus());
  // A tube with a bad starter: a second and a half of stutter, then steady for a while. Offices, one lit pane in thirty.
  const spell = step(0.68, hash(floor(t.div(1.5)).add(id.mul(3.7)))), dip = step(0.55, hash(floor(t.mul(6)).add(id))).mul(0.75), tube = step(0.967, h(5.9)).mul(isFlats.oneMinus()).mul(spell).mul(dip);
  // A television: a new picture every half second or so, trembling a little inside each, blue more often than not.
  const cut = floor(t.mul(h(3.3).mul(1.3).add(1.4)).add(h(2.1).mul(40))).toVar(), pic = hash(cut.add(id.mul(1.7))).mul(0.85).add(0.15), warm = step(0.72, hash(cut.mul(2.3).add(id)));
  let glow = mix(vec3(0.35, 0.56, 1), vec3(1, 0.8, 0.62), warm).mul(pic).mul(sin(t.mul(23).add(id)).mul(0.06).add(1)).mul(0.3).mul(step(h(4.7), uTv)).mul(powered);
  if (FILM) {   // a candle low in the pane: a small warm pool that leans and dips
    const w = sin(t.mul(9.1).add(id)).mul(0.5).add(sin(t.mul(5.3).add(id.mul(2.1))).mul(0.5)), d = vec2(wx.sub(h(6.1).mul(0.5).add(0.25).add(w.mul(0.012))), fy.sub(0.3).mul(0.9)).length();
    glow = glow.add(step(h(8.3), uCandle).mul(powered.oneMinus()).mul(vec3(1, 0.5, 0.14)).mul(w.mul(0.16).add(0.84)).mul(smoothstep(0, 0.5, d).oneMinus().pow(3).mul(0.16).add(0.006)));
  }
  return { keep: mix(float(1), switched.oneMinus().mul(tube.oneMinus()), upper), glow: glow.mul(isFlats).mul(upper) };
}
