// The About drawer (index.html #drawer): what this is, its limits, its data, what changed. Kept free of the 3D city, so the way in's menu can open it
// before the city has loaded, or on a phone that never asks for it (front/front.js).
import { drawChanges } from "./changes.js";

const $ = id => document.getElementById(id);
let lastFocus = null, wired = false;
export function openDrawer(hash) {
  wireDrawer();
  lastFocus = document.activeElement;
  $("drawer").hidden = $("scrim").hidden = false;
  $("menuBtn").setAttribute("aria-expanded", "true");
  $("drawerClose").focus({ preventScroll: true });   // focusing the close button had scrolled the drawer back to the top
  if (hash) document.querySelector(hash)?.scrollIntoView({ block: "start" });
}
export function closeDrawer() {
  if ($("drawer").hidden) return;
  $("drawer").hidden = $("scrim").hidden = true;
  $("menuBtn").setAttribute("aria-expanded", "false");
  lastFocus?.focus();
}
export const drawerOpen = () => !$("drawer").hidden;
export function wireDrawer() {
  if (wired) return;
  wired = true;
  drawChanges();
  $("drawerClose").addEventListener("click", closeDrawer);
  $("scrim").addEventListener("click", closeDrawer);
  addEventListener("keydown", e => { if (e.key === "Escape") closeDrawer(); });
  for (const a of document.querySelectorAll(".drawer-nav a")) a.addEventListener("click", e => {
    e.preventDefault();
    document.querySelector(a.getAttribute("href"))?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}
