// The one speech bubble, over the head of whoever world/people.js picked (`speech`): an icon for what is happening,
// or one of a few plain lines about the water. Pinned to the speaker like the map labels (ui/labels.js), it fades
// in, follows them for its few seconds and fades out. Lines are also read out to screen readers (a live region).
// A line from someone out of view stays at the screen's edge on their side. Icons are drawn here as SVG, in ink.
import * as THREE from "three/webgpu";
import { camera } from "../render/engine.js";
import { speech } from "../world/people.js";

const svg = body => `<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICONS = {
  // a raised hand
  hand: svg(`<path d="M7 10.5V5.2a1.15 1.15 0 0 1 2.3 0v4.6M9.3 9.6V3.9a1.15 1.15 0 0 1 2.3 0v5.7M11.6 9.6V4.8a1.15 1.15 0 0 1 2.3 0v5.6M13.9 10.2V7.4a1.15 1.15 0 0 1 2.3 0v4.4a6 6 0 0 1-6 6h-.6a5.2 5.2 0 0 1-4.2-2.2l-2.1-3a1.15 1.15 0 0 1 1.8-1.4L7 12.6"/>`),
  // a start: an exclamation mark
  bump: svg(`<path d="M10 3.5v8.5"/><circle cx="10" cy="16" r="1.1" fill="currentColor" stroke="none"/>`),
  // a phone held up to film
  photo: svg(`<rect x="2.5" y="6" width="15" height="10" rx="2"/><circle cx="10" cy="11" r="2.7"/><path d="M7 6l1.2-2h3.6L13 6"/>`),
  // the water
  water: svg(`<path d="M2.5 8c1.25-1.3 2.5-1.3 3.75 0s2.5 1.3 3.75 0 2.5-1.3 3.75 0 2.5 1.3 3.75 0M2.5 13c1.25-1.3 2.5-1.3 3.75 0s2.5 1.3 3.75 0 2.5-1.3 3.75 0 2.5 1.3 3.75 0"/>`),
  // a cup of coffee
  cup: svg(`<path d="M3.5 8.5h10v4.2a4 4 0 0 1-4 4h-2a4 4 0 0 1-4-4z"/><path d="M13.5 9.5h1.2a2 2 0 0 1 0 4h-1.4"/><path d="M7 2.8c-.8 1 .8 1.6 0 2.8M10 2.8c-.8 1 .8 1.6 0 2.8"/>`),
  // rain from a cloud
  rain: svg(`<path d="M5.5 11.5a3.2 3.2 0 0 1 .4-6.4A4.4 4.4 0 0 1 14.4 6a2.8 2.8 0 0 1 .3 5.5z"/><path d="M7 14l-.8 2M10.5 14l-.8 2M14 14l-.8 2"/>`),
};
const HEAD = 1.75, LIFT = 0.42;               // m: a figure's height at scale 1, and the bubble's gap above the head
let el, live, seq = -1;
const v = new THREE.Vector3(), w = new THREE.Vector3();

export function initBubble() {
  el = document.createElement("div");
  el.className = "bubble"; el.setAttribute("aria-hidden", "true");
  document.getElementById("view").after(el);
  live = document.createElement("div");
  live.className = "sr-only"; live.setAttribute("aria-live", "polite");
  document.body.append(live);
}

export function updateBubble() {
  if (!el) return;
  const p = speech.p, t = performance.now() / 1000;
  if (!p || t > speech.t1) { el.classList.remove("on"); return; }
  if (speech.seq !== seq) {
    seq = speech.seq;
    el.classList.toggle("line", !!speech.text);
    if (speech.text) { el.textContent = speech.text; live.textContent = speech.text; }
    else el.innerHTML = ICONS[speech.icon] || "";
  }
  // Over the head: lower when sitting; children are shorter.
  v.set(p.x, (p.y || 0) + (HEAD - 0.5 * (p.sitAmt || 0)) * (p.look?.[3] || 1) + LIFT, p.z);
  w.copy(v).applyMatrix4(camera.matrixWorldInverse);           // camera space: x right, z behind
  v.project(camera);
  const off = w.z > 0 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1;
  // An icon from someone out of view isn't shown; a line is, at the edge on their side, so it can still be read.
  if (off && !speech.text) { el.classList.remove("on"); return; }
  const bw = el.offsetWidth / 2 + 10, bh = el.offsetHeight + 16;
  let x = (v.x + 1) / 2 * innerWidth, y = (1 - v.y) / 2 * innerHeight;
  if (off) { x = w.x < 0 ? 0 : innerWidth; y = innerHeight * 0.45; }      // out of view: mid-height, on their side
  x = Math.min(innerWidth - bw, Math.max(bw, x)); y = Math.min(innerHeight * 0.8, Math.max(bh + 60, y));
  el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
  el.classList.toggle("on", t < speech.t1 - 0.3);
}
