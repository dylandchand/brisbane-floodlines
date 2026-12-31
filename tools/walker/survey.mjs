// The whole city in pictures, square by square, so that no part of it goes unlooked at because chance never
// sent the walker there. node tools/walker/survey.mjs [--foot] [--half 1|2] [--at 2011-01-12T14:30] [--turn 0..3] [--cell 250] [--port N]
//
//   (plain)  from the air: every square of 250 m, looked at from the side `turn` gives
//   --foot   standing: in every square of 200 m that has a street, the footpath nearest its middle, looking along the
//            street and at its houses; `turn` picks the side of the street and the way
//   --half   every second square, so that two can go at once
//
// It measures one thing: a picture taken on foot whose lower half is too dark to make out, or burnt white. For the rest its pictures are laid out on sheets (sheet-1.jpg …), each with its place under it, for somebody to look through;
// what they see goes in seen.json beside them, as for a walk (report.mjs). Page errors are written down.
import fs from "node:fs"; import path from "node:path"; import { execFileSync } from "node:child_process"; import sharp from "sharp";
import { createServer } from "vite"; import { open, sleep } from "../views/browser.mjs"; import { keep } from "./keep.mjs";

const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i < 0 ? d : process.argv[i + 1]; };
const G = process.cwd(), now = new Date(), two = n => String(n).padStart(2, "0"), t0 = Date.now(), FOOT = process.argv.includes("--foot"), HALF = +arg("half", 0), TURN = +arg("turn", 0), AT = arg("at", "2011-01-12T14:30"), YEAR = AT.slice(0, 4), CELL = +arg("cell", FOOT ? 200 : 250), PORT = +arg("port", 5194);
const RUN = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`, OUT = path.join("data-raw/walker", `${RUN}-${FOOT ? "foot" : "air"}${HALF || ""}`); fs.mkdirSync(OUT, { recursive: true });
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();

// Runs in the page: the squares, and in each the place to stand (world metres) and the way to face.
const SPOTS = `(async()=>{const [{kerbAt},{edgeOf},{city},L,{S},{streetNear}]=await Promise.all(["world/kerb","world/indoors","world/city","world/layout","sim/solver","ui/places"].map(m=>import("/src/"+m+".js"))),W=S.NX*S.DX/2,H=S.NY*S.DX/2,out=[];
for(let j=0,z0=-H;z0<H;z0+=${CELL},j++)for(let i=0,x0=-W;x0<W;x0+=${CELL},i++){const cx=Math.min(W-8,x0+${CELL / 2}),cz=Math.min(H-8,z0+${CELL / 2});if(${HALF}&&(i+j)%2!==${HALF}-1)continue;
if(!${FOOT}){out.push({x:cx,z:cz});continue}
let best=null,bd=1e9;for(let z=z0+4;z<Math.min(H-8,z0+${CELL});z+=2)for(let x=x0+4;x<Math.min(W-8,x0+${CELL});x+=2){const k=kerbAt(x,z);if(k===null||k<1.4||k>3.2)continue;const d=Math.hypot(x-cx,z-cz);if(d>=bd)continue;const c=L.cellAt(x,z);if(c<0||S.kind[c]===1||S.h[c]>0.6||L.slopeAt(x,z)>L.STEEP)continue;if(city.data.buildings.some(b=>!b.hidden&&Math.abs(b.rings[0][0]-W-x)<120&&Math.abs(b.rings[0][1]-H-z)<120&&edgeOf(x+W,z+H,b.rings[0])<1))continue;best=[x,z];bd=d}
if(!best)continue;const [x,z]=best,e=1.5,gx=(kerbAt(x+e,z)??0)-(kerbAt(x-e,z)??0),gz=(kerbAt(x,z+e)??0)-(kerbAt(x,z-e)??0),l=Math.hypot(gx,gz)||1,ax=gx/l,az=gz/l,s=${TURN % 2 ? -1 : 1},t=${TURN > 1 ? -0.5 : 0.5};
const fx=-az*s+ax*t,fz=ax*s+az*t;out.push({x,z,yaw:Math.atan2(-fx,-fz),n:String(streetNear(x,z,40)?.n??streetNear(x,z,40)??"")})}return out})()`;

const main = path.dirname(path.resolve(execFileSync("git", ["rev-parse", "--git-common-dir"], { encoding: "utf8" }).trim()));
const srv = await createServer({ root: G, cacheDir: path.join(G, ".claude", ".vite-walker"), logLevel: "error", server: { port: PORT, strictPort: true, hmr: false, watch: null, fs: { allow: [G, main] } } }); await srv.listen();
const found = [], stops = []; let p;
try {
  p = await open({ url: `http://localhost:${PORT}/?novideo&quality=high#flood=${YEAR}&at=${AT}&council=0`, w: 1280, h: 720, limit: 290 });
  if (!await p.ready(120) || !await p.until("!!window.__boot.steps.some(s=>/street ready/.test(s[0]))", 60)) throw new Error("the city wasn't ready");
  await p.ev(`(async()=>{const E=await import("/src/render/engine.js"),s=document.createElement("style");s.textContent="body *{visibility:hidden!important}";document.head.append(s);E.renderer.domElement.style.setProperty("visibility","visible","important");return 1})()`);
  const spots = await p.ev(SPOTS); console.log(`${spots.length} squares`);
  for (const [i, s] of spots.entries()) {
    const f = `${FOOT ? "foot" : "air"}-${two(i + 1)}.jpg`, x = Math.round(s.x), z = Math.round(s.z);
    if (FOOT) { await p.ev(`(()=>{const F=window.__flood,w=F.walk.walker;if(w.active){w.x=${s.x};w.z=${s.z};w.yaw=${s.yaw};w.pitch=0}else F.hud.walkAt(${s.x},${s.z},${s.yaw},false,null);return 1})()`); await sleep(i ? 2300 : 6000); }
    else { await p.ev(`(async()=>{const L=await import("/src/world/layout.js"),F=window.__flood,t=F.controls.target.clone().set(${s.x},Math.max(2,L.groundAt(${s.x},${s.z}))+8,${s.z}),q=F.tour.orbitPose(t,${40 + TURN * 90},40,${CELL * 1.15});F.camera.position.copy(q.pos);F.controls.target.copy(q.target);return 1})()`); await sleep(i ? 1100 : 3000); }
    await p.shot(`${OUT}/${f}`);
    // The street itself (the lower half): by day under 45 of 255 is gloom, at night under 14 is black; a quarter of it over 250 is burnt out.
    if (FOOT) {
      const { data } = await sharp(`${OUT}/${f}`).extract({ left: 0, top: 360, width: 1280, height: 360 }).resize(160, 45).greyscale().raw().toBuffer({ resolveWithObject: true }), hour = +AT.slice(11, 13), day = hour >= 6 && hour < 18;
      const mean = Math.round(data.reduce((a, v) => a + v, 0) / data.length), burnt = Math.round(100 * data.filter(v => v > 250).length / data.length), w = { name: s.n || "a street", x, z, at: AT, flood: +YEAR, foot: true, shot: f };
      if (mean < (day ? 45 : 14)) found.push({ key: `survey|too dark|${day ? "day" : "night"}|${Math.round(x / 10)},${Math.round(z / 10)}`, kind: "too dark", score: 2, much: day ? 45 - mean : 14 - mean, text: `The street is hard to make out at ${AT.slice(11)}: ${mean} of 255`, ...w });
      if (burnt > 25) found.push({ key: `survey|burnt out|${Math.round(x / 10)},${Math.round(z / 10)}`, kind: "burnt out", score: 2, much: burnt, text: `${burnt}% of the street is burnt white`, ...w });
    }
    stops.push({ flood: +YEAR, at: AT, x, z, name: s.n || "from the air", foot: FOOT || undefined, link: `#flood=${YEAR}&at=${AT}&view=${x},${z},${FOOT ? 60 : Math.round(CELL * 1.15)},40,${40 + TURN * 90}&council=0`, shots: [f] });
  }
  for (const e of p.errors()) found.push({ key: "survey|page error|" + e.slice(0, 40), kind: "page error", score: 3, text: e.slice(0, 220), name: "the survey", x: 0, z: 0 });
} finally { await p?.close(); await srv.close(); }
const C = 3, R = 3, W = 840, H = 472; for (let q = 0; q * C * R < stops.length; q++) {
  const c = []; for (const [i, s] of stops.slice(q * C * R, (q + 1) * C * R).entries()) { const left = i % C * (W + 6), top = Math.floor(i / C) * (H + 6); c.push({ input: await sharp(fs.readFileSync(`${OUT}/${s.shots[0]}`)).resize(W, H, { fit: "cover" }).toBuffer(), left, top }, { input: Buffer.from(`<svg width="${W}" height="24"><rect width="${W}" height="24" fill="#000a"/><text x="6" y="17" font-family="Arial" font-size="15" fill="#fff">${s.shots[0].slice(0, -4)}   ${s.name.replace(/&/g, "&amp;")}   (${s.x}, ${s.z})</text></svg>`), left, top }); }
  await sharp({ create: { width: C * (W + 6), height: R * (H + 6), channels: 3, background: "#222" } }).composite(c).jpeg({ quality: 82 }).toFile(`${OUT}/sheet-${q + 1}.jpg`);
}
await keep({ out: OUT, run: path.basename(OUT), commit, t0, stops, found, sheets: false }); process.exit(0);
