// Building the city in short pieces. A builder that takes long is written as a generator (`cityPieces`, `bridgePieces`…) with a
// `yield` wherever it can be left half done, mostly once round a loop. `whole` runs one straight through, `paced` gives the page a
// turn every SLICE ms: whole steps of up to a second each had held the menu still, the mouse unanswered, for most of the first
// seven seconds. The order of the work is the same either way, so the seeded draws, and the city, are too.
// Only while the way in's menu is up is there anybody to answer: for a link to a moment the turns are few, as each costs a little.
// A piece may yield a name: a step is done (world/index.js), and `between` runs then.
import { front } from "../front/state.js";

export function whole(pieces) { for (;;) { const r = pieces.next(); if (r.done) return r.value; } }

const SLICE = () => (front.up ? 40 : 200);
// A turn (below): whatever waits (the mouse, a frame) goes first. While the mouse is moving, a frame is drawn before the work goes on, so
// what it lit up is on the screen; otherwise the work follows on at once (a timer would add 4 ms each time).
let moved = -1e9, line = null;
const waiting = [];
const next = () => new Promise(r => { waiting.push(r); line.port2.postMessage(0); });
const frame = () => new Promise(r => { let k = false; const go = () => { if (!k) { k = true; r(); } }; requestAnimationFrame(() => setTimeout(go)); setTimeout(go, 100); });   // (a hidden page draws no frames)
// One turn for the page.
export function turn() {
  if (!line) {
    line = new MessageChannel(); line.port1.onmessage = () => waiting.shift()?.();
    addEventListener("pointermove", () => { moved = performance.now(); }, { capture: true, passive: true });
  }
  return performance.now() - moved < 200 ? frame() : next();
}
export async function paced(pieces, between) {
  let t = performance.now();
  for (;;) {
    const r = pieces.next();
    if (r.done) return r.value;
    if (r.value) await between(r.value);
    else if (performance.now() - t < SLICE()) continue;
    else await turn();
    t = performance.now();
  }
}

// Sums the first walk needs once (4 to 11 ms each): done in spare moments when street level is in (prepare.js), not as the walker sets off. Each is
// worked out where it is needed all the same if that hasn't come to it.
export const sums = [];
export const doAhead = f => sums.push(f);
