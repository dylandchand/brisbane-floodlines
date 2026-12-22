// The view check: twelve views, taken the same way every time and set beside the last accepted set, so a merge can't
// quietly break something nobody was looking at (black roofs, a missing tree, a card off the screen).
//
//   npm run views -- [--url http://localhost:5173] [--only mall-day,story] [--accept]
//
// Needs a dev server at --url (it uses the page's development handles). Pictures go to data-raw/views/new/, the
// accepted set is data-raw/views/accepted/ (both outside git), and data-raw/views/compare.jpg puts them side by side,
// accepted on the left. The number for each view is how different the two are (mean of 255): under about 6 is people,
// traffic and trees moving; look at anything above that, and look at the sheet anyway. --accept makes the new set the
// accepted one. Exits 1 when a view fails to load or the page logs an error.
import fs from "node:fs"; import path from "node:path"; import sharp from "sharp"; import { open, sleep } from "./browser.mjs";

const arg = n => { const i = process.argv.indexOf("--" + n); return i < 0 ? null : process.argv[i + 1]; };
const url = arg("url") || "http://localhost:5173", only = arg("only")?.split(","), OUT = "data-raw/views";
const PEAK22 = "2022-02-28T09:20", SUN11 = "2011-01-12T14:30";
// map: [x, z, distance, elevation, azimuth] as in a shared link; walk: [x, z, yaw]
const SETS = [
  { load: { flood: 2022 }, views: [
    { name: "map-peak", at: PEAK22, map: [-60, -40, 1850, 34, -42] },
    { name: "map-night", at: "2022-02-28T02:00", map: [50, -280, 800, 40, -30] },
    { name: "mall-rain", at: "2022-02-27T11:00", walk: [-70, -280, 2.4] },
    { name: "street-night", at: "2022-02-28T02:00", walk: [167, -345, 0.75] },
    { name: "flooded-park-night", at: "2022-02-28T02:00", walk: [-622, 127, 3.4] },
    { name: "south-bank", at: "2022-02-28T15:00", walk: [-430, 525, 0.7] },
  ] },
  { load: { flood: 2011 }, views: [
    { name: "map-sun", at: SUN11, map: [-60, -40, 1850, 34, -42] },
    { name: "roofs-sun", at: SUN11, map: [-500, 250, 420, 48, 20] },
    { name: "flooded-street-sun", at: SUN11, walk: [-862, 242, -0.9] },
    { name: "building-card", at: SUN11, map: [-820, 200, 260, 50, 0], tap: true },
  ] },
  { load: { flood: 2022, phone: true }, views: [
    { name: "phone-map", at: PEAK22, map: [-560, 480, 2100, 34, -42] },
    { name: "phone-street", at: PEAK22, walk: [-862, 242, -0.9] },
  ] },
];

// Runs in the page: go to a moment and a place, and wait for the picture to settle.
const go = v => `(async () => {
  const F = window.__flood, { sim, walk, hud, tour, app } = F, v = ${JSON.stringify(v)};
  if (walk.walker.active) hud.leaveWalk();
  for (let i = 0; i < 100 && walk.swooping(); i++) await new Promise(r => setTimeout(r, 100));   // the climb back out moves the camera until it lands
  document.querySelector("#inspect:not([hidden]) button[aria-label^=Close]")?.click();
  await sim.seek((Date.parse(v.at + ":00+10:00") - app.replay.clock0) / 1000);
  if (v.map) {
    const [x, z, d, el, az] = v.map, t = F.controls.target.clone().set(x, 4, z), p = tour.orbitPose(t, az, el, d);
    F.camera.position.copy(p.pos); F.controls.target.copy(p.target);
  } else { hud.walkAt(v.walk[0], v.walk[1], v.walk[2], false); walk.walker.yaw = v.walk[2]; }
  return true;
})()`;

fs.mkdirSync(OUT + "/new", { recursive: true });
let bad = 0; const names = [];
await Promise.all(SETS.map(async set => {
  const views = set.views.filter(v => !only || only.includes(v.name)); if (!views.length) return;
  const { flood, phone } = set.load, q = "?novideo&quality=" + (phone ? "low" : "high");
  const p = await open({ url: `${url}/${q}#flood=${flood}&at=${views[0].at}&council=0`, phone });
  try {
    if (!await p.ready(150)) { console.log("FAILED to load", flood, phone ? "phone" : ""); bad++; return; }
    await p.ev(`(document.getElementById("navHelp").hidden=true,window.__flood.setQuality("${phone ? "low" : "high"}"),1)`);   // one level throughout, so a busy card doesn't change the picture
    if (!phone) await p.until("!!window.__boot.steps.some(s=>/street ready|full facade ready/.test(s[0]))", 60);
    for (const v of views) {
      await p.ev(go(v)); await sleep(v.walk ? 6500 : 3500);
      if (v.tap) { const x = p.w * 0.5, y = p.h * 0.5; await p.mouse("mousePressed", x, y); await p.mouse("mouseReleased", x, y); await sleep(2500); }
      await p.shot(`${OUT}/new/${v.name}.jpg`); names.push(v.name);
    }
    const errs = p.errors(); if (errs.length) { bad++; console.log("page errors:", flood, phone ? "phone" : "", errs.slice(0, 5)); }
  } catch (e) { bad++; console.log("FAILED", flood, phone ? "phone" : "", e.message); } finally { await p.close(); }
}));

const order = SETS.flatMap(s => s.views).filter(v => names.includes(v.name)), cells = [], W = 640, H = 400;
let y = 0;
for (const v of order) {
  const now = `${OUT}/new/${v.name}.jpg`, was = `${OUT}/accepted/${v.name}.jpg`, fit = f => sharp(f).resize(W, H, { fit: "contain", background: "#111" });
  let d = "new view";
  if (fs.existsSync(was)) {
    const [a, b] = await Promise.all([was, now].map(f => sharp(f).resize(360, 225, { fit: "fill" }).removeAlpha().raw().toBuffer()));
    let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); d = (s / a.length).toFixed(1);
    cells.push({ input: await fit(was).toBuffer(), left: 0, top: y });
  }
  cells.push({ input: await fit(now).toBuffer(), left: W + 8, top: y });
  cells.push({ input: Buffer.from(`<svg width="420" height="26"><rect width="420" height="26" fill="#000a"/><text x="8" y="18" font-family="Arial" font-size="15" fill="#fff">${v.name}: ${d}</text></svg>`), left: 0, top: y });
  console.log(v.name.padEnd(20), d); y += H + 8;
}
if (y) await sharp({ create: { width: W * 2 + 8, height: y, channels: 3, background: "#000" } }).composite(cells).jpeg({ quality: 82 }).toFile(OUT + "/compare.jpg");
if (process.argv.includes("--accept") && !bad) { fs.mkdirSync(OUT + "/accepted", { recursive: true }); for (const n of names) { const to = `${OUT}/accepted/${n}.jpg`; fs.rmSync(to, { force: true, maxRetries: 5, retryDelay: 200 }); fs.copyFileSync(`${OUT}/new/${n}.jpg`, to); } console.log("accepted", names.length); }
process.exitCode = bad ? 1 : 0;
