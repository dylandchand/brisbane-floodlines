// Map furniture around the model controls, in the manner of a web map: the about drawer, the folding panel
// (a bottom sheet on phones), the legend's home, zoom buttons, a compass that resets the view, and dropping
// an elevation file anywhere on the page.
import { camera, controls } from "../render/engine.js";
import * as world from "../world/index.js";
import { loadFile, showSample } from "./panels.js";
import { flyHome } from "./arrival.js";
import { more as moreCard } from "./mode.js";
import { drawChanges } from "./changes.js";

const $ = id => document.getElementById(id);
const narrow = matchMedia("(max-width: 1180px)"), phone = matchMedia("(max-width: 720px)");

// ---------- drawer ----------
let lastFocus = null;
function openDrawer(hash) {
  lastFocus = document.activeElement;
  $("drawer").hidden = $("scrim").hidden = false;
  $("menuBtn").setAttribute("aria-expanded", "true");
  $("drawerClose").focus({ preventScroll: true });   // focusing the close button had scrolled the drawer back to the top
  if (hash) document.querySelector(hash)?.scrollIntoView({ block: "start" });
}
function closeDrawer() {
  if ($("drawer").hidden) return;
  $("drawer").hidden = $("scrim").hidden = true;
  $("menuBtn").setAttribute("aria-expanded", "false");
  lastFocus?.focus();
}

// ---------- panel fold ----------
export function setFold(folded) {
  $("panel").classList.toggle("folded", folded);
  $("foldBtn").setAttribute("aria-expanded", String(!folded));
  $("foldBtn").setAttribute("aria-label", folded ? "Show controls" : "Hide controls");
}

// The legend sits on the map when there's room, otherwise inside the panel.
function placeLegend() { $(narrow.matches ? "legSlotPanel" : "legSlotMap").append($("legend")); }

// ---------- zoom ----------
let zoomAnim = 0;
function zoom(factor) {
  cancelAnimationFrame(zoomAnim);
  const t = controls.target, off = camera.position.clone().sub(t), d0 = off.length();
  const d1 = Math.min(controls.maxDistance, Math.max(controls.minDistance, d0 * factor));
  off.normalize();
  const start = performance.now();
  const step = now => {
    const k = Math.min(1, (now - start) / 260), e = 1 - (1 - k) ** 3;
    camera.position.copy(t).addScaledVector(off, d0 + (d1 - d0) * e);
    if (k < 1) zoomAnim = requestAnimationFrame(step);
  };
  zoomAnim = requestAnimationFrame(step);
}

// ---------- file drop anywhere ----------
const simpleView = () => document.body.classList.contains("simple");
async function load(f) { if (await loadFile(f)) closeDrawer(); }

function wireDrop() {
  let depth = 0;
  const hasFiles = e => [...(e.dataTransfer?.types || [])].includes("Files");
  addEventListener("dragenter", e => { if (hasFiles(e) && !simpleView()) { depth++; $("veil").hidden = false; } });
  addEventListener("dragleave", e => { if (hasFiles(e) && --depth <= 0) { depth = 0; $("veil").hidden = true; } });
  addEventListener("dragover", e => { if (hasFiles(e)) e.preventDefault(); });
  addEventListener("drop", e => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; $("veil").hidden = true; $("drop").classList.remove("over");
    if (simpleView()) return;                   // the simple view shows the CBD only
    const f = e.dataTransfer.files[0];
    if (f) load(f);
  });
  const drop = $("drop");
  drop.addEventListener("dragover", () => drop.classList.add("over"));
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  $("file").addEventListener("change", e => { const f = e.target.files[0]; if (f) load(f); });
  $("backSample").addEventListener("click", () => { showSample(); closeDrawer(); });
}

export function initHud() {
  drawChanges();
  $("menuBtn").addEventListener("click", () => openDrawer());
  $("aboutLink").addEventListener("click", () => openDrawer("#lim"));
  $("creditLink").addEventListener("click", () => openDrawer("#data"));
  $("drawerClose").addEventListener("click", closeDrawer);
  $("scrim").addEventListener("click", closeDrawer);
  addEventListener("keydown", e => { if (e.key === "Escape") closeDrawer(); });
  for (const a of document.querySelectorAll(".drawer-nav a")) a.addEventListener("click", e => {
    e.preventDefault();
    document.querySelector(a.getAttribute("href"))?.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  $("foldBtn").addEventListener("click", () => setFold(!$("panel").classList.contains("folded")));
  setFold(phone.matches);                       // phones start with the map in view
  phone.addEventListener("change", e => setFold(e.matches));
  swipeSheet();

  placeLegend();
  narrow.addEventListener("change", placeLegend);

  // On phones the tools and compass float just above the bottom sheet, wherever its edge is (the panel in the full
  // view, the time bar in the simple one; the other is hidden and measures 0). Everywhere, the simple view's time
  // bar and top card publish their heights, so what floats near them keeps clear.
  const root = document.documentElement.style, measure = new ResizeObserver(() => {
    root.setProperty("--sheet-h", phone.matches ? Math.max($("panel").offsetHeight, $("deskBar").offsetHeight) + "px" : "0px");
    root.setProperty("--bar-h", $("deskBar").offsetHeight + "px");
    root.setProperty("--top-h", $("deskTop").offsetHeight + "px");
    root.setProperty("--tour-h", $("tour").offsetHeight + "px");   // the story card: on phones the map credit sits above it
  });
  for (const id of ["panel", "deskBar", "deskTop", "tour"]) measure.observe($(id));

  $("zoomIn").addEventListener("click", () => zoom(0.7));
  $("zoomOut").addEventListener("click", () => zoom(1 / 0.7));
  $("compass").addEventListener("click", flyHome);
  // Phones keep only walking and the compass on the map; the rest of the column opens from "more".
  const more = open => { $("moreBtn").setAttribute("aria-expanded", String(open)); document.querySelector(".mapctl").classList.toggle("open", open); };
  $("moreBtn").addEventListener("click", () => more($("moreBtn").getAttribute("aria-expanded") !== "true"));
  $("view").addEventListener("pointerdown", () => { moreCard(false); more(false); });

  // The simple view's compass and zoom wait until the map has first been moved: before that there is nothing to put
  // back (desk.css; the keyboard reaches them all along). A click on a building doesn't count, nor a drag on foot.
  const moved = () => document.body.classList.add("moved"), cv = $("view");
  let from = null;
  cv.addEventListener("pointerdown", e => { from = document.body.classList.contains("walking") ? null : [e.clientX, e.clientY]; });
  cv.addEventListener("pointermove", e => { if (from && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 8) { from = null; moved(); } });
  for (const k of ["pointerup", "pointercancel"]) addEventListener(k, () => { from = null; });
  cv.addEventListener("wheel", () => { if (!document.body.classList.contains("walking")) moved(); }, { passive: true });

  wireDrop();
}

// Phones: a swipe up on the bottom sheet unfolds it and a swipe down folds it, as map apps' sheets do (the chevron
// still works). Touch events, passive, so the sheet's own scrolling is untouched: a swipe down folds only when it
// started with the sheet scrolled to its top, and a swipe that starts on the timeline, a slider or a field is theirs.
function swipeSheet() {
  const panel = $("panel");
  let y0 = null, x0 = 0, top0 = 0, t0 = 0;
  panel.addEventListener("touchstart", e => {
    y0 = null;
    if (!phone.matches || e.touches.length !== 1 || e.target.closest("input, textarea, select, .timeline, [role=slider]")) return;
    y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; top0 = panel.scrollTop; t0 = performance.now();
  }, { passive: true });
  panel.addEventListener("touchend", e => {
    if (y0 === null) return;
    const t = e.changedTouches[0], dy = t.clientY - y0, dx = t.clientX - x0, folded = panel.classList.contains("folded");
    y0 = null;
    if (Math.abs(dy) < 40 || Math.abs(dx) > Math.abs(dy) * 0.7 || performance.now() - t0 > 800) return;
    if (dy < 0 && folded) setFold(false);
    else if (dy > 0 && !folded && top0 <= 0 && panel.scrollTop <= 0) setFold(true);
  }, { passive: true });
}

// Once a frame: turn the compass needle so it points to map north (−z).
let lastAz = NaN;
export function updateHud() {
  const az = Math.round(controls.getAzimuthalAngle() * 573) / 10;   // degrees, to a tenth
  if (az !== lastAz) { lastAz = az; $("needle").style.transform = `rotate(${az}deg)`; }
}
