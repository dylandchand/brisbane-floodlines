// The way in: a menu over a picture of what each choice leads to, the short films, and their player. On a computer the 3D city gets ready behind
// it, with its progress at the foot, so nobody waits at a loading screen to choose. On a phone or tablet the films come first and the city is
// fetched only when somebody asks for it. The city's menu button brings this back over the map, where it was left.
// Three pages, "menu", "films" and "film", each a step in the browser's own history, so the back button and the back swipe work.
import "./front.css";
import { FILMS, lengthOf } from "./films.js";
import { front } from "./state.js";

const still = matchMedia("(prefers-reduced-motion: reduce)"), tall = matchMedia("(max-aspect-ratio: 1/1)");
const pic = (id, small) => `front/${id}-${small ? "small" : tall.matches ? "tall" : "wide"}.webp`;
const icon = { play: '<path d="M7 4.5v15l12.5-7.5z"/>', pause: '<path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z"/>', back: '<path d="M15 5l-7 7 7 7"/>', next: '<path d="M9 5l7 7-7 7"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>', cube: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9"/>' };
const svg = (k, solid) => `<svg viewBox="0 0 24 24" aria-hidden="true"${solid ? ' class="solid"' : ""}>${icon[k]}</svg>`;
const total = Math.round(FILMS.reduce((s, f) => s + f.secs, 0) / 60);

// The choices, in order: what each is called, one line on it, and the picture behind it. `phone`: its place on a phone, 0 for the big button.
const WAYS = {
  back: { t: "Back to where you were", d: "The city is as you left it", pic: "open" },
  story: { t: "Follow the 2011 flood", d: "A three-minute story, from the first wet street to the peak", pic: "stand" },
  films: { t: "Watch short films", d: `${FILMS.length} films, about ${total} minutes in all`, pic: "albert" },
  walk: { t: "Walk the streets", d: "Stand in the city as the water comes up", pic: "mall" },
  map: { t: "Explore the map", d: "Pick a flood, press Play and look anywhere", pic: "peak" },
};
const PHONE = {
  back: WAYS.back,
  play: { t: "Watch the flood", d: `${FILMS.length} short films, about ${total} minutes`, pic: "stand" },
  films: { t: "Choose a film", d: "", pic: "stand" },
  city: { t: "Open the 3D city", d: "Slower to start and uses more data. Best on a computer", pic: "stand" },
};

let root = null, load = null, lazy = false, page = "menu", at = 0, doors = null, resume = null, from = null, ready = false;
const $ = s => root.querySelector(s), $$ = s => [...root.querySelectorAll(s)];
const byId = id => document.getElementById(id);

export function openFront(o) {
  ({ load, lazy } = o);
  root = document.createElement("section");
  root.id = "front"; root.className = "fr"; root.setAttribute("aria-label", "Brisbane Floodlines");
  document.body.append(root);
  document.body.classList.add("fronted");
  history.replaceState({ front: "menu" }, "");
  addEventListener("popstate", e => { if (front.up) show(e.state?.front || "menu", e.state?.at || 0); });
  addEventListener("keydown", keys);
  build();
  show("menu");
  if (!lazy) begin();
}
// The 3D city's code and files, and what the foot of the menu says about them.
let asked = null;
function begin() {
  if (import.meta.env.DEV && /[?&]nocity\b/.test(location.search)) return foot("Getting the 3D city ready, about 8 s left", 0.4);   // dev only: the menu by itself, to look at
  return asked ||= (watch(), load().then(d => (doors = d)).catch(e => { ready = false; foot("The 3D city couldn't start in this browser. The films still play.", 0); throw e; }));
}
function foot(words, share) { const f = $(".fr-load"); if (!f) return; f.hidden = !words; f.querySelector("span").textContent = words; f.querySelector("i").style.transform = `scaleX(${share})`; }
function watch() {
  const say = () => {
    if (!front.up) return;
    if (!byId("ldStage") || byId("ldStage").classList.contains("ready")) { ready = true; foot("The 3D city is ready", 1); return; }
    const pc = parseInt(byId("loadPct")?.textContent) || 0, left = byId("loadLeft")?.textContent;
    foot(`Getting the 3D city ready${left ? `, ${left}` : ""}`, pc / 100);
    setTimeout(say, 250);
  };
  say();
}

// ---------- pages ----------
function build() {
  root.innerHTML = `<div class="fr-back" aria-hidden="true"><img alt=""><img alt=""></div><video class="fr-video" muted playsinline disablepictureinpicture hidden></video><div class="fr-shade" aria-hidden="true"></div>
  <div class="fr-page fr-menu" data-p="menu">
    <header><h1>Brisbane Floodlines</h1><p>The 1974, 2011 and 2022 floods, replayed street by street on a 3D model of the city.</p></header>
    <nav aria-label="Where to start"></nav>
    <footer><div class="fr-load" role="status" hidden><span></span><b><i></i></b></div>
      <p class="fr-small"><button data-way="about">About and limits</button><button data-way="full">The full model</button></p></footer>
    <p class="fr-cap"></p>
  </div>
  <div class="fr-page fr-films" data-p="films" hidden>
    <header><button class="fr-round" data-do="menu" aria-label="Back to the menu">${svg("back")}</button><div><h2 tabindex="-1">Short films</h2><p>Each is a moment from the model. Watch it, or go and stand there.</p></div></header>
    <ul>${FILMS.map((f, k) => `<li><button data-film="${k}"><span class="fr-thumb"><img src="${pic(f.id, true)}" alt="" loading="lazy"><i>${svg("play", true)}</i><em>${f.secs} s</em></span><b>${f.title}</b><small>${f.when}</small></button></li>`).join("")}</ul>
  </div>
  <div class="fr-page fr-film" data-p="film" hidden>
    <div class="fr-segs" aria-hidden="true">${FILMS.map(() => "<b><i></i></b>").join("")}</div>
    <div class="fr-bar"><p><b></b><span></span></p><button class="fr-round" data-do="films" aria-label="Close the film">${svg("close")}</button></div>
    <button class="fr-tap l" data-do="prev" tabindex="-1" aria-hidden="true"></button><button class="fr-tap r" data-do="next" tabindex="-1" aria-hidden="true"></button>
    <div class="fr-words"><h2 tabindex="-1"></h2><p aria-live="polite"></p>
      <div class="fr-ctl"><button class="fr-round" data-do="prev" aria-label="The film before">${svg("back")}</button><button class="fr-round big" data-do="pause" aria-label="Pause">${svg("pause", true)}</button><button class="fr-round" data-do="next" aria-label="The next film">${svg("next")}</button><button class="fr-go" data-do="there">${svg("cube")}<span>Go there in 3D</span></button></div></div>
  </div>`;
  menu();
  root.addEventListener("click", click);
  for (const e of ["pointerover", "focusin"]) root.addEventListener(e, v => { const b = v.target.closest("nav [data-way]"); if (b && !(e === "pointerover" && v.pointerType === "touch")) light(b.dataset.way); });
  tall.addEventListener("change", () => { shown = ""; back(picture()); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && page === "film") hold(true); });
}
const ways = () => { const w = { ...(lazy ? PHONE : WAYS) }; if (!front.used) delete w.back; return w; };
let lit = "";
function menu() {
  const w = ways(), first = Object.keys(w)[0];
  $(".fr-menu nav").innerHTML = Object.entries(w).map(([k, { t, d }]) => `<button class="fr-way${k === first ? " main" : ""}" data-way="${k}">${lazy && k === "play" ? svg("play", true) : ""}<span><b>${t}</b>${d ? `<small>${d}</small>` : ""}</span></button>`).join("");
  lit = ""; light(first);
}
function light(k) {
  if (k === lit) return; lit = k;
  for (const b of $$("nav [data-way]")) b.classList.toggle("on", b.dataset.way === k);
  back(ways()[k]?.pic);
}
const CAP = Object.fromEntries(FILMS.map(f => [f.id, f.when])); CAP.mall = "Queen Street Mall, 12 January 2011";
const picture = () => (page === "film" ? FILMS[at].id : ways()[lit]?.pic);

// The picture behind, changed by a slow fade between two layers; the one showing drifts a little.
let layer = 0, shown = "";
function back(id) {
  if (!id || id === shown) return; shown = id;
  const l = $$(".fr-back img"), a = l[layer ^= 1], b = l[layer ^ 1], put = () => { if (shown !== id) return; a.classList.remove("on"); void a.offsetWidth; a.classList.add("on"); b.classList.remove("on"); };
  a.onload = put; a.src = pic(id); if (a.complete && a.naturalWidth) put();
  $(".fr-cap").textContent = CAP[id] ? `From the model: ${CAP[id]}` : "";
}

function show(p, k = 0) {
  const was = page; page = p; root.dataset.page = p;
  for (const e of $$(".fr-page")) e.hidden = e.dataset.p !== p;
  if (p === "film") play(k); else { stopFilm(); back(picture()); }
  const to = p === "menu" ? $("nav .on") : p === "films" ? (was === "film" ? $(`[data-film="${at}"]`) : $(".fr-films h2")) : $(".fr-film h2");
  to?.focus({ preventScroll: p !== "films" });
}
function go(p, k = 0) { if (p === page && k === at) return; history[p === "film" && page === "film" ? "replaceState" : "pushState"]({ front: p, at: k }, ""); show(p, k); }

// ---------- the player ----------
let film = null, spent = 0, last = 0, held = false, raf = 0;
function play(k) {
  at = k; film = FILMS[k]; spent = 0; last = 0; held = false; root.classList.remove("held", "ended");
  $(".fr-bar b").textContent = `${k + 1} of ${FILMS.length}`; $(".fr-bar span").textContent = film.when;
  $(".fr-film h2").textContent = film.title; $(".fr-words p").textContent = film.lines[0];
  $$(".fr-segs i").forEach((s, n) => { s.style.transform = `scaleX(${n < k ? 1 : 0})`; });
  back(film.id); drawHold();
  const v = $(".fr-video"); v.hidden = !film.video;
  if (film.video) { v.poster = pic(film.id); v.src = film.video[tall.matches ? "tall" : "wide"]; v.play().catch(() => hold(true)); } else { v.pause(); v.removeAttribute("src"); }
  if (FILMS[k + 1]) new Image().src = pic(FILMS[k + 1].id);
  cancelAnimationFrame(raf); raf = requestAnimationFrame(tick);
}
function tick(t) {
  if (page !== "film" || !front.up) return;
  raf = requestAnimationFrame(tick);
  if (last && !held) spent += Math.min(0.1, (t - last) / 1000);
  last = t;
  const v = $(".fr-video"), d = film.video && v.duration ? v.duration : film.secs, s = film.video ? v.currentTime : spent, f = Math.min(1, s / d);
  $$(".fr-segs i")[at].style.transform = `scaleX(${f.toFixed(4)})`;
  const line = film.lines[Math.min(film.lines.length - 1, Math.floor(f * film.lines.length))], p = $(".fr-words p"); if (p.textContent !== line) p.textContent = line;
  if (f >= 1 && !held) { if (at + 1 < FILMS.length) go("film", at + 1); else { root.classList.add("ended"); hold(true); } }
}
function hold(on) { held = on; const v = $(".fr-video"); if (film?.video) on ? v.pause() : v.play().catch(() => {}); if (!on && spent >= (film?.secs ?? 0) && !film?.video) { spent = 0; } root.classList.toggle("held", on); drawHold(); }
function drawHold() { const b = $('[data-do="pause"]'); b.setAttribute("aria-label", held ? "Play" : "Pause"); b.innerHTML = svg(held ? "play" : "pause", true); }
function stopFilm() { cancelAnimationFrame(raf); $(".fr-video").pause(); }

// ---------- choosing ----------
function click(e) {
  const b = e.target.closest("button"); if (!b) return;
  const { way, film: k, do: act } = b.dataset;
  if (k != null) return go("film", +k);
  if (act === "menu") return page === "menu" || history.back();
  if (act === "films") return go("films");
  if (act === "pause") return hold(!held);
  if (act === "next") return at + 1 < FILMS.length ? go("film", at + 1) : go("films");
  if (act === "prev") return at > 0 ? go("film", at - 1) : play(0);
  if (act === "there") return into("moment", film.go);
  if (way === "films") return go("films");
  if (way === "play") return go("film", 0);
  if (way === "back") return close();
  if (way === "city") return into("map");
  if (way) into(way);
}
function keys(e) {
  if (!front.up || e.altKey || e.ctrlKey || e.metaKey) return;
  const k = e.key;
  if (page === "film") {
    if (k === " " && e.target.closest?.("button")) return;
    if (k === " ") hold(!held); else if (k === "ArrowRight") click({ target: $('[data-do="next"]') }); else if (k === "ArrowLeft") click({ target: $('[data-do="prev"]') }); else if (k === "Escape") go("films"); else return;
  } else if (k === "Escape") { if (page === "films") history.back(); else if (front.used) close(); else return; }
  else if (/^Arrow(Down|Up|Left|Right)$/.test(k)) {
    const l = $$(page === "menu" ? "nav .fr-way" : "[data-film]"), n = l.indexOf(document.activeElement), across = page === "films" ? Math.max(1, l.filter(x => x.offsetTop === l[0].offsetTop).length) : 1;
    const step = k === "ArrowDown" ? across : k === "ArrowUp" ? -across : k === "ArrowRight" ? 1 : -1;
    l[Math.max(0, Math.min(l.length - 1, n < 0 ? 0 : n + step))]?.focus();
  } else return;
  e.preventDefault(); e.stopImmediatePropagation();
}
// Into the city: what was picked is handed over once its code is here, and this page fades off it (or off its loading card).
async function into(way, spot) {
  begin();
  if (way === "about") { await asked; close(); byId("aboutLink")?.click(); return; }
  close(); front.used = true;
  (await asked).enter(way, spot);
}
function close() {
  if (!front.up) return;
  front.up = false; stopFilm(); resume?.(); resume = null;
  document.body.classList.remove("fronted"); root.classList.add("gone");
  setTimeout(() => { if (!front.up) root.hidden = true; }, 500);
  from?.focus?.({ preventScroll: true });
}
// The city's own menu button (index.html #toMenu).
export function reopen(btn) {
  if (front.up) return;
  from = btn; front.up = front.used = true; resume = doors?.pause();
  root.hidden = false; void root.offsetWidth; root.classList.remove("gone"); document.body.classList.add("fronted");
  menu(); history.pushState({ front: "menu" }, ""); show("menu"); foot("", 0);
}
document.addEventListener("click", e => { const b = e.target.closest("#toMenu"); if (b) reopen(b); });
