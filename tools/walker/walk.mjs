// The site walker: goes round the site by itself and writes down what looks wrong. It reports; it changes nothing.
//
//   node tools/walker/walk.mjs [--beat streets] [--seed 20261230] [--spots 5] [--flights 3] [--only doors,2011] [--site https://…]
//
// Several walkers, each with a beat of its own, one after another (one browser at a time, through the queue every test browser uses:
// tools/views/browser.mjs). Without --beat: the menu, the streets and the air, as one round.
//   menu     every choice on the opening menu, pressed with the mouse, on a computer and on a phone. With --site, at that
//            address (the live one) and nothing else.
//   streets  in each of the three floods, --spots places on foot; air: --flights views from the air; at moments of its own choosing.
//            --part city, south, north or east keeps to one part of the tile. The seed (the date, when left out) settles them all, so a run can be repeated exactly.
//   story    each flood's story from its first card to its last, by its own buttons. Always the same stops, so each picture is set
//            beside the last run's (data-raw/walker/story/) and one that has changed is said.
//   replay   each flood played from its start: the clock runs, the water comes, nothing stops, and the time bar goes where it is pressed.
//   phone    the map and the streets of each flood on a phone's screen.
// (The sixth, scan.mjs, asks the whole city's numbers instead of looking.) At every stop it uses the site as a visitor would (walks, turns, drags, zooms, presses) and measures what came of it:
// page errors, long pauses, a drag or a press that did nothing, being shut in, a picture too dark to read or with nothing
// in it, a depth card that disagrees with the model, words cut off or off the screen. How things look it can't judge:
// it leaves two pictures a stop, on sheets, for whoever reads them (.claude/agents/site-walker.md).
//
// --plant goes to one place on foot and one in the air with faults put into the page on purpose, and says which of them it
// caught (exits 1 when it missed one): run it after changing a check. Nothing of it is kept in known.json.
//
// Out (not in git): data-raw/walker/<run>/ with findings.json, sheet-*.jpg and every picture; and data-raw/walker/known.json,
// which remembers each finding by kind and place, so that one met again counts up and isn't told as new. Then
// tools/walker/report.mjs writes the page to read.
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import { execFileSync } from "node:child_process";
import { createServer } from "vite"; import sharp from "sharp"; import { open, sleep, others } from "../views/browser.mjs"; import { keep } from "./keep.mjs";

const arg = (n, d = null) => { const i = process.argv.indexOf("--" + n); return i < 0 ? d : process.argv[i + 1]; };
const G = process.cwd(), now = new Date(), two = n => String(n).padStart(2, "0"), day = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
const SITE = arg("site"), SEED = +arg("seed", day), PLANT = process.argv.includes("--plant"), SPOTS = PLANT ? 1 : +arg("spots", 5), FLIGHTS = PLANT ? 1 : +arg("flights", 3), PORT = +arg("port", 5190), only = PLANT ? ["2011"] : arg("only")?.split(",");
const BEAT = PLANT ? "round" : arg("beat", "round"), BEATS = { round: ["menu", "streets", "air"], all: ["menu", "streets", "air", "story", "replay", "phone"] }, does = n => (BEATS[BEAT] || BEAT.split(",")).includes(n);
const PART = { city: [-450, -650, 650, 150], south: [-1000, 0, -150, 1050], north: [-1000, -1050, 1000, -500], east: [350, -300, 1000, 1050] }[arg("part", "")] || [-1000, -1050, 1000, 1050];
const wants = n => only ? only.includes(n) : SITE ? n === "doors" : true;
const RUN = `${day}-${two(now.getHours())}${two(now.getMinutes())}`, OUT = path.join("data-raw/walker", PLANT ? "planted" : RUN); fs.mkdirSync(OUT, { recursive: true });
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();

// What counts as wrong. Set from the first runs: high enough that nothing here is an everyday thing.
// (stuck: the share of the way that wading at that depth should have taken it)
const LIMIT = { pause: 200, dark: 14, flat: 5, busy: 0.75, stuck: 0.35, small: 10.5 };

let seed = SEED >>> 0; const rnd = () => { seed = seed + 0x6d2b79f5 >>> 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const found = [], stops = [];
// where: { flood, at, x, z, name, link }. One finding a kind and place (25 m) a run.
function find(kind, score, text, where = {}, more = {}) {
  const key = [kind, where.flood ?? "", where.x == null ? where.name ?? "" : `${Math.round(where.x / 25)},${Math.round(where.z / 25)}`].join("|");
  if (found.some(f => f.key === key)) return;
  found.push({ key, kind, score, text, ...where, ...more }); console.log(`  ${score}  ${kind}: ${text} ${where.name ? "(" + where.name + ")" : ""}`);
}

// How busy the whole computer was between two looks, 0 … 1: a pause while it is busy says nothing about the site.
// Another browser on the same graphics card counts as all of it: two walkers at once found five pauses that neither met alone (31 Dec 2026).
const ticks = () => os.cpus().reduce((s, c) => { const t = Object.values(c.times).reduce((a, b) => a + b); return [s[0] + t - c.times.idle, s[1] + t]; }, [0, 0]).concat(others());
const load = (a, b) => a[2] || b[2] ? 1 : (b[0] - a[0]) / Math.max(1, b[1] - a[1]);

async function look(file) {        // the middle's brightness and how much it varies, 0 … 255, away from the cards
  const { width: w, height: h } = await sharp(file).metadata();
  const d = [...await sharp(file).extract({ left: Math.round(w * 0.05), top: Math.round(h * 0.3), width: Math.round(w * 0.9), height: Math.round(h * 0.42) }).resize(180, 60, { fit: "fill" }).greyscale().raw().toBuffer()].sort((a, b) => a - b);
  const q = s => d[Math.floor((d.length - 1) * s)]; return { mid: q(0.5), low: q(0.1), spread: q(0.95) - q(0.05) };
}
const KEYS = { w: ["w", "KeyW", 87], q: ["q", "KeyQ", 81], Escape: ["Escape", "Escape", 27] };
async function key(p, k, ms) {
  const [name, code, n] = KEYS[k], o = { key: name, code, windowsVirtualKeyCode: n };
  await p.send("Input.dispatchKeyEvent", { type: "keyDown", ...o }); await sleep(ms); await p.send("Input.dispatchKeyEvent", { type: "keyUp", ...o });
}
async function drag(p, x, y, dx, dy) {
  await p.mouse("mousePressed", x, y); for (let i = 1; i <= 12; i++) { await p.mouse("mouseMoved", x + dx * i / 12, y + dy * i / 12); await sleep(16); }
  await p.mouse("mouseReleased", x + dx, y + dy);
}
const top = (p, x, y) => p.ev(`(()=>{const e=document.elementFromPoint(${x},${y});return e?e.tagName+(e.id?"#"+e.id:"")+(typeof e.className==="string"&&e.className?"."+e.className.split(" ")[0]:""):"nothing"})()`);

// Put into every page: the pauses between frames, and the words that don't fit.
const HELP = `(()=>{const W=window.__walker={gaps:[],on:false};let t=0;const f=n=>{if(W.on&&t)W.gaps.push(n-t);t=n;requestAnimationFrame(f)};requestAnimationFrame(f);
W.start=()=>{W.gaps=[];t=0;W.on=true;return 1};W.stop=()=>{W.on=false;return Math.round(Math.max(0,...W.gaps))};
W.words=()=>{const bad=[];for(const e of document.querySelectorAll("button,a,b,span,p,h1,h2,h3,small,label,li")){
  if(![...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()))continue;const s=getComputedStyle(e);if(s.visibility==="hidden"||+s.opacity<0.1||e.closest("[hidden],[aria-hidden=true],.sr,details:not([open])"))continue;
  if(!e.checkVisibility?.({opacityProperty:true,visibilityProperty:true}))continue;const r=e.getBoundingClientRect();if(r.width<4||r.height<4)continue;const at=document.elementFromPoint(Math.min(innerWidth-1,Math.max(0,r.x+r.width/2)),Math.min(innerHeight-1,Math.max(0,r.y+r.height/2)));
  if(!at||!(at===e||e.contains(at)||at.contains(e)))continue;const t=e.textContent.trim().slice(0,50);
  let roll=false;for(let q=e.parentElement;q;q=q.parentElement)if(/auto|scroll/.test(getComputedStyle(q).overflowY+getComputedStyle(q).overflowX)&&(q.scrollHeight>q.clientHeight+2||q.scrollWidth>q.clientWidth+2))roll=true;
  if(!roll&&(r.left<-2||r.right>innerWidth+2||r.top<-2||r.bottom>innerHeight+2))bad.push(["off the screen",t]);
  else if(s.overflow!=="visible"&&s.textOverflow!=="ellipsis"&&e.scrollWidth>e.clientWidth+2)bad.push(["cut off",t]);
  if(parseFloat(s.fontSize)<${LIMIT.small})bad.push(["smaller than "+${LIMIT.small}+" px",t]);}return bad.slice(0,6)}})()`;
// The planted faults: an error, a page that stops for 0.4 s, feet that don't move, a dark sheet over everything that takes
// every press, and words cut off.
const FAULTS = `setTimeout(()=>{console.error("planted");setInterval(()=>{const e=performance.now()+400;while(performance.now()<e);window.__flood.walk.walker.held=true},1500);
const d=document.createElement("div");d.style.cssText="position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.97)";d.innerHTML='<p style="position:absolute;left:300px;top:300px;width:60px;overflow:hidden;white-space:nowrap;font-size:16px;color:#000">planted words that do not fit</p>';document.body.append(d)},0);1`;
const EXPECT = ["page error", "pause", "shut in", "drag", "zoom", "press", "dark", "words cut off"];
async function words(p, where) { for (const [how, t] of await p.ev("window.__walker.words()")) find("words " + how, 1, `“${t}” is ${how}`, where); }
function errors(p, where, seen) { for (const e of p.errors()) if (!seen.has(e)) { seen.add(e); find("page error", 3, e.slice(0, 220), where); } }

// ---- doors ----
async function doors(base, phone) {
  const at = phone ? "phone" : "computer", ways = phone ? ["film", "films", "city", "find"] : ["story", "films", "walk", "replay", "find"];
  let list = null;
  for (let k = 0; k < (list ? list.length : 1); k++) {
    const seen = new Set(); let p, where = { name: `menu, ${at}` };
    try {
      p = await open({ url: base + "/?novideo", phone, w: 1600, h: 900, limit: 150, before: HELP });
      if (!await p.until(`!!document.querySelector(".fr-menu nav [data-way]")`, 30)) { find("menu", 3, `the opening menu didn't come up on a ${at}`, where); return; }
      if (!phone && !await p.until("!!window.__boot?.done", 110)) { find("opening", 3, "the city wasn't ready after 110 s", where); return; }
      await sleep(1200);
      if (!list) {
        list = await p.ev(`[...document.querySelectorAll(".fr-menu nav [data-way]")].filter(b=>b.offsetParent).map(b=>[b.dataset.way,b.innerText.split("\\n")[0].trim()])`);
        for (const w of list) if (!w[1]) find("menu", 2, `a choice without words (${w[0]})`, where);
        await words(p, where); await p.shot(`${OUT}/menu-${at}.jpg`); stops.push({ ...where, shots: [`menu-${at}.jpg`] });
      }
      const [way, label] = list[k]; where = { name: `menu, ${at}: ${label}` };
      const r = await p.ev(`(()=>{const r=document.querySelector('.fr-menu nav [data-way="${way}"]').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
      const was = await p.ev(STATE); await p.mouse("mousePressed", ...r); await p.mouse("mouseReleased", ...r);
      let is = was; for (let i = 0; i < 40 && is === was; i++) { await sleep(250); is = await p.ev(STATE); }
      if (is === was) find("press", 3, `“${label}” did nothing for 10 s`, where);
      await sleep(3500); await words(p, where); const f = `door-${at}-${way}.jpg`; await p.shot(`${OUT}/${f}`); stops.push({ ...where, shots: [f] });
    } catch (e) { find("the walker", 1, `couldn't finish here: ${e.message}`.slice(0, 200), where); } finally { if (p) { errors(p, where, seen); await p.close(); } }
  }
}
const STATE = `[document.body.className,location.hash,...[...document.querySelectorAll(".fr-page")].map(e=>e.hidden),...["placeCard","inspect","tourCard"].map(i=>document.getElementById(i)?.hidden)].join("|")`;

// ---- wander ----
// Places on foot: half of them with water you can stand in at that moment, where there is any.
const PLACE = (wet, a, b) => `(async()=>{const {S,KIND}=await import("/src/sim/solver.js"),{streetNear,placeNear}=await import("/src/ui/places.js"),F=window.__flood,ok=[];
for(let j=12;j<S.NY-12;j++)for(let i=12;i<S.NX-12;i++){const c=j*S.NX+i,k=S.kind[c],h=S.h[c];if((k===KIND.ROAD||k===KIND.GROUND||(k===KIND.PARK&&(i+j)%4===0))&&(${wet}?h>0.08&&h<1:h<0.02)&&(i+0.5-S.NX/2)*S.DX>${PART[0]}&&(j+0.5-S.NY/2)*S.DX>${PART[1]}&&(i+0.5-S.NX/2)*S.DX<${PART[2]}&&(j+0.5-S.NY/2)*S.DX<${PART[3]})ok.push(c)}
if(!ok.length)return null;const c=ok[Math.floor(${a}*ok.length)],x=(c%S.NX+0.5-S.NX/2)*S.DX,z=(Math.floor(c/S.NX)+0.5-S.NY/2)*S.DX;
F.hud.walkAt(x,z,${b}*6.283,false,null);return {x:Math.round(x),z:Math.round(z),name:String(streetNear(x,z,40)?.n??streetNear(x,z,40)??placeNear(x,z)??"")}})()`;
const HERE = `(()=>{const F=window.__flood,w=F.walk.walker,S=F.S,i=Math.floor(w.x/S.DX+S.NX/2),j=Math.floor(w.z/S.DX+S.NY/2);return {on:w.active,x:w.x,z:w.z,yaw:w.yaw,depth:w.depth,swim:w.swimming,deck:w.deck!=null,h:S.h[j*S.NX+i],eye:F.camera.position.y-w.feet,card:document.getElementById("gDepth").textContent,flow:document.getElementById("gFlow").textContent}})()`;
const seek = t => `(async()=>{const F=window.__flood,R=F.sim.recording;if(F.walk.walker.active)F.hud.leaveWalk();for(let i=0;i<60&&F.walk.swooping();i++)await new Promise(r=>setTimeout(r,100));document.querySelector("#inspect:not([hidden]) button[aria-label^=Close]")?.click();const T=Math.round(${t}*R.duration/600)*600;await F.sim.seek(T);return new Date(R.header.clock0+T*1000+36e6).toISOString().slice(0,16)})()`;   // t: 0 … 1 of the recording → the moment, Brisbane time
// How far walking (or wading, or swimming) should go in a time there (camera/walk.js: 1.4 m/s, less as it deepens).
const reach = (h, s) => (h.swim ? 0.7 : 1.4 * (h.depth > 0.05 ? Math.max(0.2, 1 - h.depth / 1.1) : 1)) * s;

async function wander(base, flood) {
  const when = () => 0.04 + rnd() * 0.94, seen = new Set();
  // (all drawn before anything is opened, so that one slow page can't move the rest)
  const feet = Array.from({ length: SPOTS }, (_, i) => ({ t: when(), wet: i % 2 === 0, a: rnd(), b: rnd() })), air = Array.from({ length: FLIGHTS }, () => ({ t: when(), x: rnd() * 1500 - 750, z: rnd() * 1500 - 750, d: 220 + rnd() * rnd() * 1500, el: 18 + rnd() * 45, az: rnd() * 360 - 180, px: 0.35 + rnd() * 0.45, py: 0.35 + rnd() * 0.3 }));
  let p, where = { flood, name: `opening the ${flood} flood` };
  try {
    p = await open({ url: `${base}/?novideo&quality=high#flood=${flood}&council=0`, w: 1600, h: 900, limit: 290, before: HELP });
    if (!await p.ready(120)) { find("opening", 3, "the city wasn't ready after 120 s", where); return; }
    await p.until("!!window.__boot.steps.some(s=>/street ready/.test(s[0]))", 60);
    await p.ev(`(document.getElementById("navHelp").hidden=true,1)`); errors(p, where, seen); if (PLANT) await p.ev(FAULTS);
    for (const [n, s] of does("streets") ? feet.entries() : []) {
      const at0 = await p.ev(seek(s.t)), at = await p.ev(PLACE(s.wet, s.a, s.b)) || await p.ev(PLACE(false, s.a, s.b)); if (!at) continue;
      where = { flood, at: at0, x: at.x, z: at.z, name: at.name || "a street without a name", foot: true }; await sleep(n ? 2600 : 6000);
      const h0 = await p.ev(HERE), id = `${flood}-foot-${n + 1}`, shots = [`${id}-a.jpg`, `${id}-b.jpg`];
      if (!h0.on) { find("walk", 3, "standing here didn't start a walk", where); continue; }
      where.link = `#flood=${flood}&at=${where.at}&view=${at.x},${at.z},220,50,0&council=0`;
      await p.shot(`${OUT}/${shots[0]}`); const l0 = ticks();
      // Walk: forward for a second, and if shut in, a quarter turn and again.
      await p.ev("window.__walker.start()"); let went = 0, from = h0;
      for (let k = 0; k < 4 && went < LIMIT.stuck; k++) { if (k) await key(p, "q", 900); await key(p, "w", 1500); await sleep(150); const h = await p.ev(HERE); went = Math.max(went, Math.hypot(h.x - from.x, h.z - from.z) / reach(from, 1.5)); from = h; }
      if (went < LIMIT.stuck) find("shut in", 2, `can't walk away in any of four directions (${Math.round(went * 100)}% of the way at best)`, where);
      const y0 = (await p.ev(HERE)).yaw; await drag(p, 800, 430, 330, 0); await sleep(500); const h1 = await p.ev(HERE);
      if (Math.abs(h1.yaw - y0) < 0.05) find("drag", 3, `dragging to look round did nothing (on top there: ${await top(p, 800, 430)})`, where);
      const gap = await p.ev("window.__walker.stop()"), busy = load(l0, ticks());
      if (gap > LIMIT.pause && busy < LIMIT.busy) find("pause", 2, `the picture stood still for ${(gap / 1000).toFixed(2)} s while walking (computer ${Math.round(busy * 100)}% busy)`, where, { gap, busy });
      // The card against the model, on level ground (a deck, a kerb or the sway at a cell's edge puts it off by a little).
      const dry = /Dry/.test(h1.card); if (!h1.deck && (dry ? h1.h > 0.35 : h1.h <= 0 && h1.depth > 0.35)) find("depth", 2, `the card says “${h1.card}”, the model has ${h1.h.toFixed(2)} m there`, where);
      if (!h1.swim && (h1.eye < 1.2 || h1.eye > 2)) find("eye height", 2, `the eye is ${h1.eye.toFixed(2)} m over the feet`, where);
      await sleep(600); await p.shot(`${OUT}/${shots[1]}`);
      for (const f of shots) { const v = await look(`${OUT}/${f}`); if (v.mid < LIMIT.dark && v.spread < 60) find("dark", 2, `too dark to make out (middle ${v.mid} of 255)`, where, { shot: f }); else if (v.spread < LIMIT.flat) find("nothing in view", 1, `the picture is one flat colour (a wall right in front?)`, where, { shot: f }); }
      await words(p, where); errors(p, where, seen); stops.push({ ...where, card: `${h1.card}, ${h1.flow}`, gap, shots });
    }
    for (const [n, s] of does("air") ? air.entries() : []) {
      const at0 = await p.ev(seek(s.t)); where = { flood, at: at0, x: Math.round(s.x), z: Math.round(s.z), name: "from the air", link: `#flood=${flood}&at=${at0}&view=${[s.x, s.z, s.d, s.el, s.az].map(v => Math.round(v)).join(",")}&council=0` };
      await p.ev(`(()=>{const F=window.__flood,t=F.controls.target.clone().set(${s.x},4,${s.z}),q=F.tour.orbitPose(t,${s.az},${s.el},${s.d});F.camera.position.copy(q.pos);F.controls.target.copy(q.target);return 1})()`); await sleep(2500);
      const id = `${flood}-air-${n + 1}`, shots = [`${id}.jpg`], cam = () => p.ev("window.__flood.camera.position.toArray()"), far = (u, v) => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]), X = Math.round(1600 * s.px), Y = Math.round(900 * s.py);
      await p.shot(`${OUT}/${shots[0]}`); const l0 = ticks(); await p.ev("window.__walker.start()");
      let c0 = await cam(); const over = await top(p, X, Y); await drag(p, X, Y, 160, 30); await sleep(400); let c1 = await cam();
      if (far(c0, c1) < 0.5) find("drag", 3, `dragging the map did nothing (on top there: ${over})`, where);
      await p.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: X, y: Y, deltaX: 0, deltaY: -240 }); await sleep(900); c0 = await cam();
      if (far(c0, c1) < 0.5 && s.d > 260) find("zoom", 3, `the wheel did nothing (on top there: ${over})`, where);
      const gap = await p.ev("window.__walker.stop()"), busy = load(l0, ticks());
      if (gap > LIMIT.pause && busy < LIMIT.busy) find("pause", 2, `the picture stood still for ${(gap / 1000).toFixed(2)} s while the map moved (computer ${Math.round(busy * 100)}% busy)`, where, { gap, busy });
      await p.mouse("mousePressed", X, Y); await p.mouse("mouseReleased", X, Y);
      if (!await p.until(`!document.getElementById("inspect").hidden`, 4)) find("press", 2, `pressing the map opened no card (on top there: ${over})`, where);
      await sleep(700); shots.push(`${id}-card.jpg`); await p.shot(`${OUT}/${shots[1]}`); await words(p, where); await key(p, "Escape", 60);
      const v = await look(`${OUT}/${shots[0]}`); if (v.mid < LIMIT.dark && v.spread < 60) find("dark", 2, `too dark to make out (middle ${v.mid} of 255)`, where, { shot: shots[0] });
      errors(p, where, seen); stops.push({ ...where, gap, shots });
    }
  } catch (e) { find("the walker", 1, `couldn't go on: ${e.message}`.slice(0, 200), where); } finally { if (p) { errors(p, where, seen); await p.close(); } }
}

// ---- the story ----
const press = (p, sel, text) => p.ev(`(()=>{const b=[...document.querySelectorAll(${JSON.stringify(sel)})].find(b=>b.offsetParent&&${text ? `b.textContent.trim()===${JSON.stringify(text)}` : "true"});if(!b)return false;b.click();return true})()`);
const small = f => sharp(fs.readFileSync(f)).resize(64, 36, { fit: "fill" }).blur(1).greyscale().raw().toBuffer();
async function story(base, flood) {
  const seen = new Set(), LAST = "data-raw/walker/story"; let p, where = { flood, name: `the ${flood} story` }; fs.mkdirSync(LAST, { recursive: true });
  try {
    p = await open({ url: `${base}/?novideo&quality=high#flood=${flood}&council=0`, w: 1600, h: 900, limit: 290, before: HELP });
    if (!await p.ready(120)) { find("opening", 3, "the city wasn't ready after 120 s", where); return; }
    await p.until("!!window.__boot.steps.some(s=>/street ready/.test(s[0]))", 60);
    if (!await p.ev(`(async()=>!!await window.__storyOpen(${flood},0))()`)) { find("story", 3, "the story didn't open", where); return; }
    const total = await p.ev(`+document.getElementById("tourStep").textContent.split(" of ")[1]`);
    for (let k = 1; k <= total; k++) {
      if (k > 1 && !await press(p, "#tourNav .btn.main")) { find("story", 3, `no way on from stop ${k - 1}`, where); break; }
      await p.ev("window.__walker.start()"); const l0 = ticks(); await sleep(1500);
      const still = await p.until(`!document.getElementById("tour").classList.contains("playing")`, 45), gap = await p.ev("window.__walker.stop()"), busy = load(l0, ticks()); await sleep(1200);
      const card = await p.ev(`(()=>{const F=window.__flood,R=F.sim.recording;return {step:document.getElementById("tourStep").textContent,title:document.getElementById("tourTitle").textContent,body:document.getElementById("tourBody").textContent,at:new Date(R.header.clock0+F.sim.playTime*1000+36e6).toISOString().slice(0,16)}})()`);
      where = { flood, at: card.at, name: `story stop ${k}: ${card.title}` }; const f = `story-${flood}-${two(k)}.jpg`; await p.shot(`${OUT}/${f}`);
      if (!still) find("story", 2, "the stop never came to rest in 45 s", where);
      if (!card.step.startsWith(`${k} of`)) find("story", 3, `the button led to “${card.step}”, not stop ${k}`, where);
      if (card.body.length < 20 || /undefined|NaN|null/.test(card.title + card.body)) find("story", 3, `the card's words are wrong: “${card.body.slice(0, 80)}”`, where);
      if (gap > LIMIT.pause * 1.5 && busy < LIMIT.busy) find("pause", 2, `the picture stood still for ${(gap / 1000).toFixed(2)} s on the way there (computer ${Math.round(busy * 100)}% busy)`, where, { gap, busy });
      const v = await look(`${OUT}/${f}`); if (v.mid < LIMIT.dark && v.spread < 60) find("dark", 2, `too dark to make out (middle ${v.mid} of 255)`, where, { shot: f });
      if (fs.existsSync(`${LAST}/${f}`)) { const [a, b] = await Promise.all([small(`${LAST}/${f}`), small(`${OUT}/${f}`)]); let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]) / a.length; if (d > 9) find("changed", 1, `looks different from the last run (${d.toFixed(0)} of 255 on average)`, where, { shot: f }); }
      fs.copyFileSync(`${OUT}/${f}`, `${LAST}/${f}`); await words(p, where); errors(p, where, seen); stops.push({ ...where, gap, shots: [f] });
    }
  } catch (e) { find("the walker", 1, `couldn't go on: ${e.message}`.slice(0, 200), where); } finally { if (p) { errors(p, where, seen); await p.close(); } }
}

// ---- the replay ----
async function replay(base, flood) {
  const seen = new Set(), NOW = `(()=>{const F=window.__flood,R=F.sim.recording;let w=0;const S=F.S;for(let i=0;i<S.h.length;i+=7)if(S.h[i]>0.05)w++;return {t:F.sim.playTime,of:R.duration,on:F.app.playing,wet:w,at:new Date(R.header.clock0+F.sim.playTime*1000+36e6).toISOString().slice(0,16)}})()`; let p, where = { flood, name: `playing the ${flood} flood` };
  try {
    p = await open({ url: `${base}/?novideo&quality=high#flood=${flood}&council=0`, w: 1600, h: 900, limit: 200, before: HELP });
    if (!await p.ready(120)) { find("opening", 3, "the city wasn't ready after 120 s", where); return; }
    await p.until("!!window.__boot.steps.some(s=>/street ready/.test(s[0]))", 60); await p.ev(`(document.getElementById("navHelp").hidden=true,window.__flood.sim.seek(0))`); await sleep(800);
    if (!(await p.ev(NOW)).on && !await press(p, "#sPlay")) find("replay", 3, "there is no Play button to press", where);
    const first = await p.ev(NOW); let was = first, most = 0;
    for (let k = 1; k <= 8; k++) {
      await p.ev("window.__walker.start()"); const l0 = ticks(); await sleep(4000); const gap = await p.ev("window.__walker.stop()"), busy = load(l0, ticks()), is = await p.ev(NOW); most = Math.max(most, is.wet);
      where = { flood, at: is.at, name: `playing the ${flood} flood` };
      if (is.t <= was.t && is.t < is.of - 60) find("replay", 3, "the clock stood still while it played", where);
      if (gap > LIMIT.pause && busy < LIMIT.busy) find("pause", 2, `the picture stood still for ${(gap / 1000).toFixed(2)} s while the flood played (computer ${Math.round(busy * 100)}% busy)`, where, { gap, busy });
      if (k % 3 === 1) { const f = `replay-${flood}-${k}.jpg`; await p.shot(`${OUT}/${f}`); stops.push({ ...where, gap, shots: [f] }); await words(p, where); }
      was = is;
    }
    // Two thirds along the time bar, by the mouse: near the peak, with more water than at the start.
    const r = await p.ev(`(()=>{const e=[...document.querySelectorAll("canvas,svg,[role=slider]")].filter(e=>e.offsetParent!==null||e instanceof SVGElement).map(e=>[e,e.getBoundingClientRect()]).find(([e,r])=>r.width>300&&r.height>8&&r.height<90&&r.top>innerHeight-170);return e?[e[1].x+e[1].width*0.66,e[1].y+e[1].height*0.6]:null})()`);
    if (!r) find("replay", 2, "no time bar was found to press", where);
    else { await p.mouse("mousePressed", ...r); await p.mouse("mouseReleased", ...r); await sleep(2500); const is = await p.ev(NOW); where = { flood, at: is.at, name: `the time bar, ${flood}` };
      if (Math.abs(is.t / is.of - 0.66) > 0.12) find("replay", 2, `the time bar pressed at two thirds went to ${Math.round(is.t / is.of * 100)}%`, where);
      if (is.wet <= first.wet) find("replay", 3, "no more water there than at the start", where);
      const f = `replay-${flood}-bar.jpg`; await p.shot(`${OUT}/${f}`); stops.push({ ...where, shots: [f] }); }
  } catch (e) { find("the walker", 1, `couldn't go on: ${e.message}`.slice(0, 200), where); } finally { if (p) { errors(p, where, seen); await p.close(); } }
}

// ---- on a phone ----
async function pocket(base, flood) {
  const seen = new Set(), at = Array.from({ length: 3 }, (_, i) => ({ t: 0.2 + rnd() * 0.7, wet: i % 2 === 0, a: rnd(), b: rnd(), x: rnd() * 900 - 450, z: rnd() * 900 - 450, d: 300 + rnd() * 900, az: rnd() * 360 - 180 })); let p, where = { flood, name: `the ${flood} flood on a phone` };
  try {
    p = await open({ url: `${base}/?novideo#flood=${flood}&council=0`, phone: true, limit: 280, before: HELP });
    if (!await p.ready(120)) { find("opening", 3, "the city wasn't ready after 120 s on a phone", where); return; }
    await p.until("!!window.__boot.steps.some(s=>/street ready/.test(s[0]))", 60); await p.ev(`(document.getElementById("navHelp").hidden=true,1)`);
    for (const [n, s] of at.entries()) {
      const time = await p.ev(seek(s.t)); where = { flood, at: time, x: Math.round(s.x), z: Math.round(s.z), name: "from the air, phone", link: `#flood=${flood}&at=${time}&view=${[s.x, s.z, s.d, 32, s.az].map(Math.round).join(",")}&council=0` };
      await p.ev(`(()=>{const F=window.__flood,t=F.controls.target.clone().set(${s.x},4,${s.z}),q=F.tour.orbitPose(t,${s.az},32,${s.d});F.camera.position.copy(q.pos);F.controls.target.copy(q.target);return 1})()`); await sleep(2500);
      let f = `phone-${flood}-air-${n + 1}.jpg`; await p.shot(`${OUT}/${f}`); await words(p, where); stops.push({ ...where, shots: [f] });
      const spot = await p.ev(PLACE(s.wet, s.a, s.b)) || await p.ev(PLACE(false, s.a, s.b)); if (!spot) continue; await sleep(5000);
      where = { flood, at: time, x: spot.x, z: spot.z, name: `${spot.name || "a street without a name"}, phone`, foot: true, link: `#flood=${flood}&at=${time}&view=${spot.x},${spot.z},220,50,0&council=0` }; const h = await p.ev(HERE);
      if (!h.on) { find("walk", 3, "standing here didn't start a walk", where); continue; }
      f = `phone-${flood}-foot-${n + 1}.jpg`; await p.shot(`${OUT}/${f}`); const v = await look(`${OUT}/${f}`); if (v.mid < LIMIT.dark && v.spread < 60) find("dark", 2, `too dark to make out (middle ${v.mid} of 255)`, where, { shot: f });
      await words(p, where); errors(p, where, seen); stops.push({ ...where, card: h.card, shots: [f] });
    }
  } catch (e) { find("the walker", 1, `couldn't go on: ${e.message}`.slice(0, 200), where); } finally { if (p) { errors(p, where, seen); await p.close(); } }
}

// ---- the run ----
const t0 = Date.now(); let srv = null, base = SITE?.replace(/\/$/, "");
if (!base) {
  const main = path.dirname(path.resolve(execFileSync("git", ["rev-parse", "--git-common-dir"], { encoding: "utf8" }).trim()));
  srv = await createServer({ root: G, cacheDir: path.join(G, ".claude", ".vite-walker"), logLevel: "error", server: { port: PORT, strictPort: true, hmr: false, watch: null, fs: { allow: [G, main] } } });
  await srv.listen(); base = `http://localhost:${PORT}`;
}
console.log(`The walker: ${SITE || "this folder's code, " + commit}, seed ${SEED}`);
if (wants("doors") && does("menu")) { await doors(base, false); await doors(base, true); }
const rounds = [[wander, does("streets") || does("air")], [story, does("story")], [replay, does("replay")], [pocket, does("phone")]];
if (!SITE) for (const [go, on] of rounds) if (on) for (const f of [2011, 2022, 1974]) if (wants(String(f))) await go(base, f);
await srv?.close();

if (PLANT) {
  const missed = EXPECT.filter(k => !found.some(f => f.kind === k));
  console.log(missed.length ? "MISSED: " + missed.join(", ") : `caught all ${EXPECT.length} planted kinds of fault`); process.exit(missed.length ? 1 : 0);
}

await keep({ out: OUT, run: RUN, commit, site: SITE, seed: SEED, t0, stops, found });
process.exit(0);
