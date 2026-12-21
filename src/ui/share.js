// A link to this moment: the flood, the time in it, the camera's view and Council's outline, in the URL hash,
//   #flood=2022&at=2022-02-28T09:10&view=-540,270,700,36,-40&council=1
// A what-if adds whatif=sea80 (its key after the year); another flood set beside it, beside=2011; a building's card
// open on it (the building card's Share, ui/sharecard.js), building=<index in buildings.json>.
// (at is Brisbane time; view is the target's x and z in world metres, the distance, the elevation and the
// azimuth in degrees, as camera/tour.js's orbitPose takes them). Opening such a link plays that flood's
// recording, lands the camera on the view and pauses at the moment. The share button copies one.
// Kept free of panels.js (which reads it while loading) so the two don't import each other.
import * as THREE from "three/webgpu";
import { camera, controls } from "../render/engine.js";
import { S } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { EVENTS } from "../sim/validate.js";
import { SCENARIOS } from "../sim/terrain.js";
import { groundAt } from "../world/layout.js";
import { orbitPose } from "../camera/tour.js";
import { comparingYear } from "./scorecard.js";
import { reachKey } from "../world/reach.js";

const $ = id => document.getElementById(id);
const BNE = 10 * 3600e3;                       // Brisbane, UTC+10, no daylight saving
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const deg = THREE.MathUtils.radToDeg;

// The link this page was opened with, until it has been applied: { year, whatif, at (ms), view, council } or null.
let shared = null;

export function readShare() {
  const q = new URLSearchParams(location.hash.slice(1));
  const year = +q.get("flood");
  if (!EVENTS.some(e => e.year === year)) return null;
  const at = Date.parse(`${q.get("at")}:00Z`) - BNE;
  const v = (q.get("view") || "").split(",").map(Number);
  const wi = `${year}-${q.get("whatif")}`;
  shared = {
    year, whatif: SCENARIOS.some(s => s.key === wi) ? wi : "",
    at: Number.isFinite(at) ? at : null,
    view: v.length === 5 && v.every(Number.isFinite) ? v : null,
    council: q.get("council") !== "0",
    beside: EVENTS.some(e => String(e.year) === q.get("beside")) ? q.get("beside") : "",
    building: /^\d+$/.test(q.get("building") || "") ? +q.get("building") : null,
  };
  return shared;
}
export const sharedLink = () => shared;
// The building the link opens the card on (its index in buildings.json), or null. Asking consumes it.
export function takeSharedBuilding() { const b = shared?.building ?? null; if (shared) shared.building = null; return b; }

// Seconds into recording r for the shared moment, or null if the link isn't for r. Asking consumes the time.
export function takeSharedTime(r) {
  if (!shared || shared.at === null || (r.header.key || String(r.header.event)) !== (shared.whatif || String(shared.year))) return null;
  const t = Math.max(0, Math.min(r.duration, (shared.at - r.header.clock0) / 1000));
  shared.at = null;
  return t;
}

// The shared view as a camera pose, once the ground is loaded.
export function sharedPose() {
  if (!shared?.view) return null;
  const [x, z, dist, el, az] = shared.view;
  return orbitPose(new THREE.Vector3(x, groundAt(x, z), z), az, el, dist);
}

function link(extra = {}) {
  const t = controls.target, off = camera.position.clone().sub(t), dist = off.length();
  const view = [Math.round(t.x), Math.round(t.z), Math.round(dist), deg(Math.asin(off.y / dist)).toFixed(1), deg(Math.atan2(off.x, off.z)).toFixed(1)];
  const q = new URLSearchParams();
  const r = sim.recording;
  let words = "this view";
  if (r) {
    const d = new Date(r.header.clock0 + sim.playTime * 1000 + BNE), iso = d.toISOString().slice(0, 16);
    q.set("flood", r.header.event);
    if (r.header.key) q.set("whatif", r.header.key.split("-").slice(1).join("-"));
    q.set("at", iso);
    words = `${r.header.key ? "the what-if of " : ""}the ${MON[d.getUTCMonth()]} ${r.header.event} flood at ${iso.slice(11)} on ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`;
  }
  q.set("view", view.join(","));
  if (r) q.set("council", comparingYear() ? "1" : "0");
  if (r && reachKey()) q.set("beside", reachKey());
  if (extra.building != null) q.set("building", extra.building);
  return { url: `${location.origin}${location.pathname}#${q.toString().replace(/%2C/g, ",").replace(/%3A/g, ":")}`, words };
}

// A link to this moment and view, with a building's card open (ui/sharecard.js): { url, words }.
export const shareLink = extra => link(extra);

async function share() {
  const { url, words } = link(), say = t => { $("status").textContent = t; };
  try {
    await navigator.clipboard.writeText(url);
    say(`Link copied: it opens ${words}, from this view.`);
  } catch {
    say(`Copy this link to share ${words}: ${url}`);   // clipboard refused (an insecure page, or permission)
  }
  setTimeout(() => { if ($("status").textContent.includes(url) || $("status").textContent.startsWith("Link copied")) say(""); }, 6000);
}

export function initShare() {
  $("shareBtn").addEventListener("click", share);
}

// Once a frame: only the CBD can be shared.
export function updateShare() {
  const b = $("shareBtn");
  if (b) b.hidden = S.scene !== "cbd";
}
