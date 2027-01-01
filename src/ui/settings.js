// Display and sound settings: quality level, tilt-shift, sound and volume, and on foot the head's movement, the mouse's
// speed and the width of the view (the last two not where the pointer is a finger). All but sound are remembered in
// localStorage. Sound starts off and only the visitor turns it on (the sound button, Settings, or More in the simple
// view): nothing on the page starts making noise by itself, walking in included.
import { settings, setQuality, renderLevel, quality } from "../render/engine.js";
import { setSound, setVolume, soundOn, updateSound } from "../audio/sound.js";
import { setPhoto } from "../world/index.js";
import { feel, setWalkFeel } from "../camera/walk.js";

const $ = id => document.getElementById(id);
const KEY = "flood-a-street:settings";        // the project's old name; kept so saved settings survive the rename

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
// bob only once the visitor has set it: kept with every save, it would have outlived a later change of the system's own
// "reduce motion", which decides until then (walk.js).
let bobSet = false;
function save() {
  try { localStorage.setItem(KEY, JSON.stringify({ quality: settings.quality, tilt: settings.tilt, drape: settings.photo, clock: settings.clock, weather: settings.weather, silt: settings.silt, bob: bobSet ? feel.bob : undefined, mouse: +$("mouseSpd").value, view: +$("viewW").value, volume: +$("vol").value })); } catch { /* private mode */ }
}
// On foot, from the two sliders. Each step of the mouse's is an eighth faster or slower, to a third or three times; the middle is 1.
function showFeel() {
  const m = +$("mouseSpd").value, v = +$("viewW").value, normal = +$("viewW").defaultValue, say = (d, less, more) => (d < 0 ? less : d ? more : "normal");
  feel.mouse = 3 ** (m / 9); feel.fov = v;
  $("mouseO").textContent = say(m, "slower", "faster"); $("viewO").textContent = say(v - normal, "narrower", "wider");
}

function showQuality() {
  for (const b of $("qualSeg").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.q === settings.quality));
  $("qualO").textContent = settings.quality === "auto" ? `now ${renderLevel()}` : "";
}

function sound(on) {
  setSound(on);
  $("soundChk").checked = on;
  $("soundBtn").setAttribute("aria-pressed", String(on));
}
export const toggleSound = () => sound(!soundOn());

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
  if (typeof saved.bob === "boolean") { bobSet = true; setWalkFeel(saved.bob); }   // else on, unless reduced motion (walk.js)
  if (Number.isFinite(saved.mouse)) $("mouseSpd").value = saved.mouse;   // (a slider keeps what it is given within its ends)
  if (Number.isFinite(saved.view)) $("viewW").value = saved.view;
  showFeel();
  $("bobChk").checked = feel.bob; $("bobBreath").hidden = quality === "low";   // (no breath there: walk.js)
  $("clockChk").checked = settings.clock;
  $("weatherChk").checked = settings.weather;
  $("siltChk").checked = settings.silt;
  $("photoChk").checked = settings.photo;
  if (typeof saved.volume === "number") { $("vol").value = saved.volume; setVolume(saved.volume); }
  $("tiltChk").checked = settings.tilt;

  $("setBtn").addEventListener("click", () => open($("settings").hidden));
  $("setClose").addEventListener("click", () => open(false));
  $("soundBtn").addEventListener("click", () => sound(!soundOn()));
  $("qualSeg").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    setQuality(b.dataset.q); showQuality(); save();
  });
  $("tiltChk").addEventListener("change", e => { settings.tilt = e.target.checked; save(); });
  $("clockChk").addEventListener("change", e => { settings.clock = e.target.checked; save(); });
  $("weatherChk").addEventListener("change", e => { settings.weather = e.target.checked; save(); });
  $("siltChk").addEventListener("change", e => { settings.silt = e.target.checked; save(); });
  $("bobChk").addEventListener("change", e => { bobSet = true; setWalkFeel(e.target.checked); save(); });
  for (const id of ["mouseSpd", "viewW"]) $(id).addEventListener("input", () => { showFeel(); save(); });
  $("photoChk").addEventListener("change", e => { setPhoto(e.target.checked); save(); });
  $("soundChk").addEventListener("change", e => sound(e.target.checked));
  $("vol").addEventListener("input", e => { setVolume(+e.target.value); if (!soundOn() && +e.target.value > 0) sound(true); save(); });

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
