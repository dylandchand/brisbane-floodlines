// The way in: a menu over a picture of what each choice opens, the short films, and their player. On a computer the 3D city gets ready behind it,
// with its progress at the foot, so nobody waits at a loading screen to choose. On a phone or tablet a story of five films comes first, and the city
// is fetched only when somebody asks for it, after a note on what it costs. The city's menu button brings this back over the map, where it was left.
// Pages: "menu", "films", "film" and "city" (the phone's note). Each is a step in the browser's own history, and so is going into the city
// ({ city: true }), so the back button and the back swipe undo the last thing that looked like a new page; going from film to film isn't one. Until the films are made (films.js MADE) it says pictures, and they move slowly.
import "./front.css";
import { FILMS, MADE } from "./films.js";
import { openDrawer, drawerOpen } from "../ui/drawer.js";
import { front } from "./state.js";

const still = matchMedia("(prefers-reduced-motion: reduce)"), tall = matchMedia("(max-aspect-ratio: 1/1)");
// Four cuts of each picture: small for the gallery, tall for upright screens, wide for its film, and menu, with its subject to the right, clear of the words.
const pic = (id, small) => { const cut = small ? "small" : tall.matches ? "tall" : page === "menu" && id !== "stand" && id !== "drain" ? "menu" : "wide"; return `front/${id}-${cut}${big(id, cut) ? "-big.avif" : ".webp"}`; };   // (what "stand" and "drain" show already sits right of the menu's words)
// 1600 across is soft on a big monitor: those get the same pictures at 2560, unless the browser can't read them (`noBig`).
let noBig = false;
const big = (id, cut) => !noBig && /wide|menu/.test(cut) && !(id === "peak" && cut === "menu") && innerWidth * devicePixelRatio > 1700 && !navigator.connection?.saveData;
const icon = { play: '<path d="M7 4.5v15l12.5-7.5z"/>', pause: '<path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z"/>', again: '<path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5M7 3v4h4"/>', back: '<path d="M15 5l-7 7 7 7"/>', next: '<path d="M9 5l7 7-7 7"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>', cube: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9"/>' };
const svg = (k, solid) => `<svg viewBox="0 0 24 24" aria-hidden="true"${solid ? ' class="solid"' : ""}>${icon[k]}</svg>`;
const STORY = FILMS.map((f, k) => (f.story ? k : -1)).filter(k => k >= 0), ALL = FILMS.map((_, k) => k);
const mins = l => { const s = l.reduce((t, k) => t + FILMS[k].secs, 0), m = Math.round(s / 30) / 2; return m === 1 ? "1 minute" : `${Math.floor(m) || ""}${m % 1 ? "½" : ""} minutes`; };
const NUM = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"], Num = n => NUM[n][0].toUpperCase() + NUM[n].slice(1);
const YEARS = "The 1974, 2011 and 2022 floods, replayed on a 3D model of the city centre.";

// The choices, in order: what each is called, one line on it, and the picture of what it opens.
const PC = {
  back: { t: "Carry on", d: "", pic: "city" },             // (the city itself, paused where it was left: see `live`)
  story: { t: "Follow the 2011 flood", d: "Start here. A guided story, about three minutes", pic: "stand" },
  films: { t: MADE ? "Watch short films" : "See it in pictures", d: `${Num(FILMS.length)} ${MADE ? "films" : "moments"}, about 20 seconds each. Nothing to steer`, pic: "albert" },
  walk: { t: "Walk the streets", d: "At street level, with water on the road. You steer", pic: "port" },
  map: { t: "Replay 1974, 2011 or 2022", d: "From above. Pick a flood and press Play", pic: "open" },
  find: { t: "Find a street or building", d: "How deep the water got, in the city centre and South Brisbane", pic: "drain" },
};
const PHONE = {
  back: { ...PC.back, pic: "peak" },
  play: { t: MADE ? "Watch the 2011 flood" : "See the 2011 flood", d: `${Num(STORY.length)} ${MADE ? "films" : "moments"}, ${mins(STORY)}`, pic: "stand" },
  films: { t: MADE ? "All films" : "All pictures", pic: "stand" },
  city: { t: "Open the 3D city", pic: "stand" },
  find: { t: PC.find.t, pic: "stand" },
};

let root = null, load = null, lazy = false, want = null, page = "menu", doors = null, resume = null, from = null, asked = null;
const $ = s => root.querySelector(s), $$ = s => [...root.querySelectorAll(s)], byId = id => document.getElementById(id);

export function openFront(o) {
  ({ load, lazy } = o);
  addEventListener("popstate", e => {
    const s = e.state;
    if (s?.city) return close();
    if (!s?.front) return;                                     // somebody else's step (an address typed in)
    if (!front.up) raise();
    show(s.front, s);
  });
  if (o.direct) { history.replaceState({ city: true }, ""); front.used = true; asked = load().then(d => (doors = d)); return; }   // a link to a moment: the menu waits behind its button
  make();
  front.up = front.menu = true;
  history.replaceState({ front: "menu" }, "");
  show("menu");
  if (!lazy) begin();
}
function make() {
  root = document.createElement("section");
  root.id = "front"; root.className = lazy ? "fr phone" : "fr"; root.setAttribute("aria-label", "Brisbane Floodlines, where to start");
  document.body.append(root);
  document.body.classList.add("fronted");
  addEventListener("keydown", keys);
  build();
}

// ---------- the 3D city, getting ready behind ----------
function begin() {
  if (import.meta.env.DEV && /[?&]nocity\b/.test(location.search)) { foot("Getting the 3D city ready", 0.4); return asked ||= Promise.resolve(doors = { enter: (...a) => (window.__entered = a), pause: () => () => {}, where: () => "2011 flood, 13 January, 4:00 am" }); }   // dev only: the menu by itself, to look at and test
  if (!asked) failed = false;
  return asked ||= (watch(), load().then(d => (doors = d)).catch(e => { asked = null; failed = true; foot(""); tell(LOST); throw e; }));
}
const LOST = `The 3D city couldn't start here. The ${MADE ? "films" : "pictures"} still work, or try again.`;
let failed = false;
const tell = t => { const e = $(".fr-say"); if (e) e.textContent = t; };                     // read out by screen readers, and shown: only what matters once
function foot(words, share = 0) { const f = $(".fr-load"); f.hidden = !words; f.querySelector("span").textContent = words; f.querySelector("em").textContent = share > 0 && share < 1 ? `${Math.round(share * 100)}%` : ""; f.querySelector("i").style.transform = `scaleX(${share})`; }
function watch() {
  const say = () => {
    if (!front.up || failed) return;
    const s = byId("ldStage");
    if (!s || s.classList.contains("ready")) { foot(""); tell("The 3D city is ready"); return; }
    foot("Getting the 3D city ready", Math.max(0.01, (parseInt(byId("loadPct")?.textContent) || 0) / 100));
    setTimeout(say, 250);
  };
  say();
}

// ---------- the pages ----------
function build() {
  const seg = "<b><i></i></b>";
  root.innerHTML = `<div class="fr-back" aria-hidden="true"><div class="fr-pics"></div><video muted playsinline disablepictureinpicture hidden></video></div><div class="fr-shade menu" aria-hidden="true"></div><div class="fr-shade films" aria-hidden="true"></div><div class="fr-shade film" aria-hidden="true"></div>
  <div class="fr-page fr-menu" data-p="menu"><div class="fr-in">
    <header><h1>Brisbane Floodlines</h1><p>${YEARS}</p></header>
    <nav aria-label="Where to start"></nav>
    <footer><div class="fr-load" hidden><p><span></span><em></em></p><b><i></i></b></div><p class="fr-say" role="status"></p>
      <p class="fr-small"><button data-way="about">About and limits</button>${lazy ? "" : '<button data-way="full">Full controls</button>'}<span>A model, not a forecast or a property report.</span></p></footer>
    </div><p class="fr-cap"><span></span><button data-do="still"></button></p>
  </div>
  <div class="fr-page fr-films" data-p="films" hidden>
    <header><button class="fr-round" data-do="menu" aria-label="Back to the menu">${svg("back")}</button><div><h2 tabindex="-1">${MADE ? "Short films" : "The flood in pictures"}</h2><p>Each is a moment from the model, and you can go and stand there. From above the water is coloured blue so you can see it; in the street it is brown.</p></div></header>
    <ul>${FILMS.map((f, k) => `<li><button data-film="${k}"><span class="fr-thumb"><img src="${pic(f.id, true)}" alt="" loading="lazy"></span><b>${f.title}</b><small>${f.when}</small><small class="fr-len">${svg("play", true)}${f.secs} seconds</small></button></li>`).join("")}</ul>
  </div>
  <div class="fr-page fr-film" data-p="film" hidden>
    <div class="fr-top"><div class="fr-segs" aria-hidden="true">${seg}</div><p><b></b><span></span></p><button class="fr-round" data-do="shut" aria-label="Close">${svg("close")}</button></div>
    <button class="fr-tap" data-do="pause" tabindex="-1" aria-hidden="true"></button>
    <div class="fr-in"><h2 tabindex="-1"></h2><p class="fr-line" aria-live="polite"></p>
      <div class="fr-ctl"><button class="fr-round" data-do="prev" aria-label="Back">${svg("back")}</button><button class="fr-round big" data-do="pause"></button><button class="fr-round" data-do="next" aria-label="Next">${svg("next")}</button><button class="fr-go" data-do="there">${svg("cube")}<span>${lazy ? "See this in 3D" : "Go there in 3D"}</span></button></div></div>
  </div>
  <div class="fr-page fr-city" data-p="city" hidden><div class="fr-in" role="dialog" aria-label="Open the 3D city?">
    <h2 tabindex="-1">Open the 3D city?</h2><p>You can move around the city yourself. It downloads about 10 MB, may take a minute or more to open on a phone, and uses more battery. It is easier on a computer.</p>
    <nav><button class="fr-way main" data-do="open"><span><b>Open the 3D city</b></span></button><button class="fr-way" data-do="shut"><span><b>Not now</b></span></button><button class="fr-way" data-do="copy"><span><b>Copy a link for my computer</b></span></button></nav></div>
  </div>`;
  menu();
  root.addEventListener("click", click);
  // The box round the chosen line is for the keyboard: put away once the mouse moves, back at the next key.
  // The words answer at once; the picture a moment later, so running down the list doesn't set off every picture on the way.
  // (Moves, not "over": a menu that opened under a resting mouse took the line it lay on for a choice.)
  for (const e of ["pointermove", "focusin"]) root.addEventListener(e, v => {
    if (v.pointerType === "touch") return;
    if (v.pointerType) root.classList.add("mouse");
    const b = v.target.closest(".fr-menu nav [data-way]");
    if (b) light(b.dataset.way, v.pointerType ? 50 : 0);
  }, { passive: true });
  const fit = () => { mark(); if (page === "menu" && shown) back(picture());   // (a window made larger takes the sharper picture)
    const i = $(`[data-p="${page}"] .fr-in`); if (i) root.style.setProperty("--cut", `${Math.round(i.getBoundingClientRect().top)}px`); };   // phones: the picture ends where the words begin
  new ResizeObserver(fit).observe(root); for (const i of $$(".fr-in")) new ResizeObserver(fit).observe(i);
  tall.addEventListener("change", () => { shown = ""; back(picture()); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && page === "film") hold(true); });
  calm(still.matches);
}
const ways = () => { const w = { ...(lazy ? PHONE : PC) }; if (!front.used) delete w.back; return w; };
let lit = "";
function menu() {
  const w = ways(), first = Object.keys(w)[0];
  if (w.back) w.back.d = doors?.where() || "The city is as you left it";
  $(".fr-menu nav").innerHTML = Object.entries(w).map(([k, { t, d }]) => `<button class="fr-way${k === first ? " main" : ""}" data-way="${k}">${lazy && k === "play" ? svg("play", true) : ""}<span><b>${t}</b>${d ? `<small>${d}</small>` : ""}</span></button>`).join("");
  $(".fr-menu nav").insertAdjacentHTML("beforeend", '<i class="fr-mark" aria-hidden="true"></i>');
  lit = ""; light(first);
}
let soon = 0;
function light(k, wait = 0) {
  if (k === lit || !ways()[k]) return; lit = k;
  for (const b of $$(".fr-menu nav [data-way]")) b.classList.toggle("on", b.dataset.way === k);
  mark(); clearTimeout(soon);
  if (page === "menu") wait ? soon = setTimeout(() => { if (page === "menu") back(picture()); }, wait) : back(picture());
}
// The short rule beside the choice in hand: one for the list, which glides from line to line.
function mark() { const b = $(".fr-menu nav .on"), m = $(".fr-mark"); if (b?.offsetHeight && m) m.style.transform = `translateY(${b.offsetTop + (b.offsetHeight - m.offsetHeight) / 2}px)`; }
// The picture's slow drift, and the button that stops it.
let calmed = false;
function calm(on) { calmed = on; root.classList.toggle("calm", on); const b = $('[data-do="still"]'); b.textContent = on ? "Move the picture" : "Stop the picture"; b.hidden = still.matches || shown === "city"; }

// The picture behind. Each has a layer of its own, fetched and decoded beforehand, and the one wanted fades in over whatever is showing, from
// however far that had got. So the page's dark never shows through, and a change of mind halfway turns round instead of waiting its turn.
const CAP = Object.fromEntries(FILMS.map(f => [f.id, f.when]));
const live = () => !lazy && !!doors && front.used && !byId("ldStage");      // the city stands behind, to be seen where no picture covers it
const picture = () => { const id = page === "film" || page === "city" && film ? film.id : ways()[lit]?.pic; return id === "city" && !live() ? "peak" : id; };
const layers = new Map();   // address: its <img>
let pile = [], shown = "";  // the ones on show, from the bottom up; the one wanted
function layer(src) {
  let i = layers.get(src);
  if (!i) {
    i = new Image(); i.alt = ""; i.decoding = "async"; i.fetchPriority = "high"; i.src = src;
    layers.set(src, i); $(".fr-pics").append(i);
    i.addEventListener("transitionend", e => { if (e.propertyName === "opacity") settle(i); });
  }
  return i;
}
const ready = i => i.decode().then(() => (i.ready = true));
const forget = (src, i) => { i.remove(); layers.delete(src); };
function back(id) {
  if (!id) return;
  const src = id === "city" ? id : pic(id);
  root.classList.toggle("live", live());
  if (src === shown) return; shown = src;
  $(".fr-cap span").textContent = CAP[id] ? `Drawn by the model: ${CAP[id]}.${id === "open" ? " Pink roofs: water at the door." : ""}` : "";
  calm(calmed);
  if (id === "city") return lift(null);
  const i = layer(src); if (!lazy) ahead();
  if (i.ready) return lift(i);
  ready(i).then(() => { if (shown === src) lift(i); }, () => { if (i.naturalWidth) return; const again = !noBig && /avif$/.test(src); forget(src, i); if (again) noBig = true; if (shown === src) { shown = ""; if (again) back(id); } });
}
// Puts one on show: on top if it is new, or by taking off what lies over it.
function lift(i) {
  let n = i ? pile.indexOf(i) : -1;
  if (i && n < 0) { i.classList.toggle("first", !pile.length && !live()); i.classList.add("up"); n = pile.push(i) - 1; i.style.zIndex = n; void i.offsetWidth; }
  if (i) i.classList.add("on");
  for (const p of pile.slice(n + 1)) p.classList.remove("on");
}
const off = l => { for (const p of l) p.classList.remove("up", "on", "first"); };
// One has finished: gone, or solid, and then nothing under it is needed.
function settle(i) {
  const n = pile.indexOf(i); if (n < 0) return;
  off(i.classList.contains("on") ? pile.splice(0, n) : pile.splice(n, 1));
  pile.forEach((p, k) => (p.style.zIndex = k));
  for (const [s, p] of layers) if (layers.size > (lazy ? 3 : 14) && !pile.includes(p) && s !== shown) forget(s, p);
}
// The other choices' pictures, asked for right behind the first: about half a megabyte.
let fetched = false;
function ahead() { if (fetched || navigator.connection?.saveData) return; fetched = true; for (const w of Object.values(PC)) if (w.pic !== "city") ready(layer(pic(w.pic))).catch(() => {}); }
function show(p, s) {
  const was = page; page = p; root.dataset.page = p;
  for (const e of $$(".fr-page")) e.hidden = e.dataset.p !== p;
  if (p === "film") { if (was !== "city") play(s?.at ?? 0, s?.story); else hold(true); } else { stop(); if (p !== "city") { film = null; back(picture()); } }
  const to = p === "menu" ? $(`[data-way="${was === "films" ? "films" : was === "city" ? "city" : lit}"]`) : p === "films" ? (was === "film" && !s?.top ? $(`[data-film="${at}"]`) : $(".fr-films h2")) : $(`[data-p="${p}"] h2`);
  to?.focus({ preventScroll: p !== "films" });
  if (s?.top) $(".fr-films").scrollTop = 0;
}
function go(p, s = {}) { history.pushState({ front: p, ...s }, ""); show(p, s); }

// ---------- the player ----------
// `list` is what is being played: the five of the story, one after another, or all of them, one at a time, from the gallery.
let film = null, at = 0, list = ALL, spent = 0, last = 0, held = false, raf = 0, story = false;
const clips = new Map();
// A film is fetched whole and played from memory: the host doesn't serve parts of files, which an iPhone asks for. Two are kept at most.
function clip(f) {
  const u = f.video[tall.matches ? "tall" : "wide"];
  if (!clips.has(u)) { clips.set(u, fetch(u).then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); }).then(b => URL.createObjectURL(b))); if (clips.size > 2) { const [k, v] = clips.entries().next().value; clips.delete(k); v.then(URL.revokeObjectURL, () => {}); } }
  return clips.get(u);
}
function play(k, asStory = story) {
  at = k; story = !!asStory; list = story ? STORY : ALL; film = FILMS[k]; spent = 0; last = 0; held = false;
  const n = list.indexOf(k), v = $("video"), me = film, segs = $(".fr-segs");
  segs.innerHTML = (story ? list : [k]).map(() => "<b><i></i></b>").join("");
  [...segs.querySelectorAll("i")].forEach((s, i) => { s.style.transform = `scaleX(${story && i < n ? 1 : 0})`; });
  $(".fr-top p b").textContent = `${n + 1} of ${list.length}`; $(".fr-top p span").textContent = film.when;
  $(".fr-film h2").textContent = film.title; line(0);
  $('.fr-ctl [data-do="prev"]').disabled = n === 0;
  $('.fr-ctl [data-do="next"]').disabled = !story && n === list.length - 1;
  back(film.id); v.hidden = true; v.pause();
  if (film.video) clip(film).then(u => { if (film !== me || page !== "film") return; v.src = u; v.hidden = false; if (!held) v.play().catch(() => hold(true)); if (!navigator.connection?.saveData) { const nx = FILMS[list[n + 1]]; if (nx?.video) clip(nx); } }, () => {});
  const nx = FILMS[list[n + 1]]; if (nx) ready(layer(pic(nx.id))).catch(() => {});
  hold(still.matches);
  cancelAnimationFrame(raf); raf = requestAnimationFrame(tick);
}
const line = f => { const t = film.lines[Math.min(film.lines.length - 1, Math.floor(f * film.lines.length))], p = $(".fr-line"); if (still.matches) p.textContent = film.lines.join(" "); else if (p.textContent !== t) p.textContent = t; };
function tick(t) {
  if (page !== "film" || !front.up) return;
  raf = requestAnimationFrame(tick);
  if (last && !held && (!film.video || $("video").hidden === false)) spent += Math.min(0.1, (t - last) / 1000);
  last = t;
  const v = $("video"), d = film.video && v.duration ? v.duration : film.secs, f = Math.min(1, (film.video ? v.currentTime : spent) / d);
  $$(".fr-segs i")[story ? list.indexOf(at) : 0].style.transform = `scaleX(${f.toFixed(4)})`;
  line(f);
  if (f >= 1 && !held) { if (story && list.indexOf(at) + 1 < list.length) step(1); else hold(true, true); }
}
function step(d) {
  const n = list.indexOf(at) + d;
  if (n < 0) return play(at);
  if (n >= list.length) return story ? replace("films") : null;                               // after the last of the story: all of them
  history.replaceState({ front: "film", at: list[n], story }, ""); play(list[n]);
}
const replace = p => { history.replaceState({ front: p }, ""); show(p, { top: true }); };   // (from its top, not at the film just seen: a phone landed halfway down)
let over = false;
function hold(on, end = false) {
  held = on; const v = $("video"), was = over; over = end;
  if (!on && was) { spent = 0; v.currentTime = 0; }
  if (film?.video && !v.hidden) on ? v.pause() : v.play().catch(() => hold(true));
  root.classList.toggle("held", on);
  const b = $(".fr-round.big"); b.setAttribute("aria-label", end ? "Play again" : on ? "Play" : "Pause"); b.innerHTML = svg(end ? "again" : on ? "play" : "pause", !end);
}
function stop() { cancelAnimationFrame(raf); $("video").pause(); }

// ---------- choosing ----------
function click(e) { const b = e.target.closest("button"); if (b && !b.disabled) act(b.dataset, b); }
function act({ way, film: k, do: what }, b) {
  if (k != null) return go("film", { at: +k, story: false });
  switch (what) {
    case "menu": case "shut": return history.back();
    case "pause": return hold(!held);
    case "next": return step(1);
    case "prev": return step(-1);
    case "still": return calm(!calmed);
    case "there": want = ["moment", film.go]; return lazy && !doors ? (hold(true), go("city")) : into(...want);
    case "open": return into(...(want || ["map"]));
    case "copy": return copy(b);
  }
  switch (way) {
    case undefined: return;
    case "films": return go("films");
    case "play": return go("film", { at: STORY[0], story: true });
    case "back": return carry();
    case "about": return openDrawer();
    default: want = [way === "city" ? "map" : way]; return lazy && !doors ? go("city") : into(...want);
  }
}
async function copy(b) {
  const g = film?.go, u = new URL(location.pathname, location.href);
  if (g?.view) u.hash = `flood=${g.flood}&at=${g.at}&view=${g.view.join(",")}&council=0`;
  let ok = true; try { await navigator.clipboard.writeText(u.href); } catch { ok = false; }
  b.querySelector("b").textContent = ok ? "Link copied" : "Couldn't copy the link";
}
function keys(e) {
  if (!front.up || drawerOpen() || e.altKey || e.ctrlKey || e.metaKey) return;
  root.classList.remove("mouse");
  const k = e.key;
  if (page === "film") {
    if (k === " " && e.target.closest?.("button")) return;
    if (k === " ") hold(!held); else if (k === "ArrowRight") step(1); else if (k === "ArrowLeft") step(-1); else if (k === "Escape") history.back(); else return;
  } else if (k === "Escape") { if (page !== "menu") history.back(); else if (front.used) carry(); else return; }
  else if (/^Arrow(Down|Up|Left|Right)$/.test(k)) {
    const l = $$(page === "films" ? "[data-film]" : `[data-p="${page}"] .fr-way`), n = l.indexOf(document.activeElement);
    if (!l.length) return;
    const across = page === "films" ? Math.max(1, l.filter(x => x.getBoundingClientRect().top === l[0].getBoundingClientRect().top).length) : 1;
    const to = n < 0 ? 0 : n + (k === "ArrowDown" ? across : k === "ArrowUp" ? -across : k === "ArrowRight" ? 1 : -1);
    (page === "films" ? l[Math.max(0, Math.min(l.length - 1, to))] : l[(to + l.length) % l.length]).focus();   // the menu goes round, the gallery stops at its ends
  } else return;
  e.preventDefault(); e.stopImmediatePropagation();
}
// Into the city: this page fades off it, or off its loading card, and what was picked is handed over once its code is here.
async function into(way, spot) {
  front.chose = lazy;
  begin();
  history[page === "city" ? "replaceState" : "pushState"]({ city: true }, "");
  close(); front.used = true;
  try { (await asked).enter(way, spot); } catch { if (!front.up) { raise(); if (!doors) front.used = false; menu(); history.replaceState({ front: "menu" }, ""); show("menu"); } foot(""); tell(LOST); }
}
function close() {
  if (!front.up) return;
  front.up = false; stop(); resume?.(); resume = null;
  document.body.classList.remove("fronted"); root.classList.add("gone");
  setTimeout(() => { if (!front.up) root.hidden = true; }, 500);
  from?.focus?.({ preventScroll: true });
}
// Back to the city as it was left.
function carry() { history.pushState({ city: true }, ""); close(); }
// The menu over the city again: its own Menu buttons (.to-menu in index.html), or the browser's Back.
function raise() {
  if (!root) make();
  front.up = front.used = true; resume = doors?.pause(); film = null;
  root.hidden = false; void root.offsetWidth; root.classList.remove("gone"); document.body.classList.add("fronted");
  if (byId("ldStage")) watch(); else { foot(""); tell(""); }
  off(pile); pile = []; shown = "";     // (nothing left over from last time: the city is what lies behind)
  menu();
}
document.addEventListener("click", e => { const b = e.target.closest(".to-menu"); if (!b || front.up) return; from = b; raise(); history.pushState({ front: "menu" }, ""); show("menu"); });
