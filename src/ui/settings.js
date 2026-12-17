// Display and sound settings: quality level, tilt-shift, sound and volume. Quality, tilt-shift and volume are
// remembered in localStorage; sound always starts off, because browsers only allow audio after a click.
// Walking in turns sound on (the click that starts the walk lets the browser play it) unless the visitor turned
// it off this visit; leaving turns it off again if walking turned it on and nobody touched it since.
import { settings, setQuality, renderLevel } from "../render/engine.js";
import { setSound, setVolume, soundOn, updateSound } from "../audio/sound.js";
import { setPhoto } from "../world/index.js";

const $ = id => document.getElementById(id);
const KEY = "flood-a-street:settings";        // the project's old name; kept so saved settings survive the rename

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify({ quality: settings.quality, tilt: settings.tilt, drape: settings.photo, clock: settings.clock, weather: settings.weather, silt: settings.silt, volume: +$("vol").value })); } catch { /* private mode */ }
}

function showQuality() {
  for (const b of $("qualSeg").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.q === settings.quality));
  $("qualO").textContent = settings.quality === "auto" ? `now ${renderLevel()}` : "";
}

let chosen = null, auto = false;                   // the visitor's own last choice this visit; sound turned on by walking
function sound(on, byVisitor = true) {
  setSound(on);
  if (byVisitor) { chosen = on; auto = false; }
  $("soundChk").checked = on;
  $("soundBtn").setAttribute("aria-pressed", String(on));
}
export const toggleSound = () => sound(!soundOn());
export function walkSound(entering) {
  if (entering) { if (!soundOn() && chosen !== false) { sound(true, false); auto = true; } }
  else if (auto) { auto = false; sound(false, false); }
}

function open(show) {
  $("settings").hidden = !show;
  $("setBtn").setAttribute("aria-expanded", String(show));
  if (show) showQuality();
}

export function initSettings() {
  const saved = load();
  if (["auto", "high", "medium", "low", "lite"].includes(saved.quality)) setQuality(saved.quality);
  if (typeof saved.tilt === "boolean") settings.tilt = saved.tilt;
  if (typeof saved.drape === "boolean") setPhoto(saved.drape);
  if (typeof saved.clock === "boolean") settings.clock = saved.clock;
  if (typeof saved.weather === "boolean") settings.weather = saved.weather;
  if (typeof saved.silt === "boolean") settings.silt = saved.silt;
  $("clockChk").checked = settings.clock;
  $("weatherChk").checked = settings.weather;
  $("siltChk").checked = settings.silt;
  $("photoChk").checked = settings.photo;
  if (typeof saved.volume === "number") { $("vol").value = saved.volume; setVolume(saved.volume); }
  $("tiltChk").checked = settings.tilt;

  $("setBtn").addEventListener("click", () => open($("settings").hidden));
  $("soundBtn").addEventListener("click", () => sound(!soundOn()));
  $("qualSeg").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    setQuality(b.dataset.q); showQuality(); save();
  });
  $("tiltChk").addEventListener("change", e => { settings.tilt = e.target.checked; save(); });
  $("clockChk").addEventListener("change", e => { settings.clock = e.target.checked; save(); });
  $("weatherChk").addEventListener("change", e => { settings.weather = e.target.checked; save(); });
  $("siltChk").addEventListener("change", e => { settings.silt = e.target.checked; save(); });
  $("photoChk").addEventListener("change", e => { setPhoto(e.target.checked); save(); });
  $("soundChk").addEventListener("change", e => sound(e.target.checked));
  $("vol").addEventListener("input", e => { setVolume(+e.target.value); if (!soundOn() && +e.target.value > 0) sound(true); else auto = false; save(); });

  // Close on Escape or a click outside the card and its button.
  addEventListener("keydown", e => { if (e.key === "Escape" && !$("settings").hidden) open(false); });
  addEventListener("pointerdown", e => {
    if (!$("settings").hidden && !e.target.closest("#settings, #setBtn")) open(false);
  });
}

// Once a frame.
let clock = 0;
export function updateSettings(dt) {
  updateSound(dt);
  if ($("settings").hidden || (clock += dt) < 0.5) return;
  clock = 0;
  showQuality();   // auto may have stepped down
}
