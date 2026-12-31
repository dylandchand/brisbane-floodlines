// The walker's other half: goes over the whole city at once, by its numbers instead of by eye. One page is opened, the city built, and
// everything standing in it is asked the questions the walker's finds have taught: node tools/walker/scan.mjs [--shots 12] [--port N]
//
//   drawn twice     two roofs at one height over the same ground (they show through each other)
//   held by nothing an open roof with no post and no wall near it, or a part of a building with nothing under it
//   on a slope      benches, bins, stops, signals, kiosks and people on ground too steep to stand on
//   inside a wall   trunks, posts, benches, bins and cars standing in a building
//   through a roof  lamp posts under an open roof lower than they are
//   in the road     benches, bins and trunks on the carriageway
//   in one another  two parked cars in one place
//   the wrong shop  a sign whose words don't suit the room behind it
//   names           a street's name twice in one part of the screen, or names over names, in 24 views from the air
//
// --plant puts one fault of each kind into the page first, and says which it missed (exits 1): run it after changing a question.
//
// When somebody finds a new kind of fault, add its question here, and its plant. Out: as walk.mjs (keep.mjs), with a picture of the worst.
import fs from "node:fs"; import path from "node:path"; import { execFileSync } from "node:child_process";
import { createServer } from "vite"; import { open, sleep } from "../views/browser.mjs"; import { keep } from "./keep.mjs";

const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i < 0 ? d : process.argv[i + 1]; };
const G = process.cwd(), now = new Date(), two = n => String(n).padStart(2, "0"), PORT = +arg("port", 5191), SHOTS = +arg("shots", 12), t0 = Date.now();
const RUN = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`, OUT = path.join("data-raw/walker", process.argv.includes("--plant") ? "planted" : RUN); fs.mkdirSync(OUT, { recursive: true });
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();

// One of each, near the middle of the city: a tower twice, a high open roof, a part in the air, and things where they can't be.
const PLANTED = `(async()=>{const [{city},P,V,L,K]=await Promise.all(["city","props","vehicles","layout","kerb"].map(m=>import("/src/world/"+m+".js")));const d=city.data,B=d.buildings,F=d.footpath,ox=d.meta.width/2,oz=d.meta.height/2;
const k=B.findIndex(b=>!b.hidden&&!b.part&&!b.withParts&&!b.open&&b.h>30&&b.h<60&&b.rings.length===1),t=B[k],c=t.rings[0];B.push({...t,of:undefined,name:"planted twin"});
const sq=(x,y,s)=>[[x,y,x+s,y,x+s,y+s,x,y+s]];let spot=null,road=null,steep=null;for(let x=-600;x<600;x+=7)for(let z=-600;z<600;z+=7){const q=K.kerbAt(x,z);if(!road&&q!==null&&q<-2.5)road=[x,z];if(!steep&&L.slopeAt(x,z)>L.STEEP*1.5)steep=[x,z];if(!spot&&q!==null&&q>3&&!B.some(b=>Math.hypot(b.rings[0][0]-x-ox,b.rings[0][1]-z-oz)<45))spot=[x,z]}
B.push({h:20,base:5,src:"lidar",open:1,rings:sq(spot[0]+ox,spot[1]+oz,8)},{h:20,mh:12,base:5,src:"lidar",part:1,rings:sq(spot[0]+ox+12,spot[1]+oz,8)});
let mx=0,my=0;for(let i=0;i<c.length;i+=2){mx+=c[i]*2/c.length;my+=c[i+1]*2/c.length}P.obstacles.push([spot[0]+4,spot[1]-16,0.1]);B.push({h:5,base:5,src:"lidar",open:1,rings:sq(spot[0]+ox,spot[1]+oz-20,8)});P.obstacles.push([mx-ox,my-oz,0.1],[road[0],road[1],0.3]);F.furniture.push([steep[0]+ox,steep[1]+oz,1,0,1]);
const car=V.vehicles().find(c=>!c.mover&&!c.lane&&c.x!=null);V.vehicles().push({...car});B[k].sn=[...(B[k].sn||[]),[mx,my,"Planted Chemist",5]];return {spot,road,steep,k}})()`, KINDS = ["drawn twice", "held by nothing", "on a slope", "inside a wall", "through a roof", "in the road", "in one another", "the wrong shop", "names"], PLANT = process.argv.includes("--plant");
// Runs in the page. World metres; → [[kind, score, text, x, z, height over the ground]].
const SCAN = `(async()=>{
const [{city},L,K,P,{canopyPosts},V,PP,{LANDMARKS},{handCut},{inFlat}]=await Promise.all(["city","layout","kerb","props","canopies","vehicles","people","landmarks","mainwalk/index","shopwalls"].map(m=>import("/src/world/"+m+".js")));
const d=city.data,B=d.buildings,F=d.footpath,ox=d.meta.width/2,oz=d.meta.height/2,out=[],say=(...a)=>out.push(a);
const box=B.map(b=>{let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;for(const r of b.rings.slice(0,b.n||1))for(let i=0;i<r.length;i+=2){x0=Math.min(x0,r[i]);x1=Math.max(x1,r[i]);y0=Math.min(y0,r[i+1]);y1=Math.max(y1,r[i+1])}return[x0,y0,x1,y1]});
const holds=(b,x,y)=>{const n=b.n||1;let on=false;for(let i=0;i<b.rings.length;i++)if(inFlat(x,y,b.rings[i])){if(i>=n)return false;on=true}return on};
const drawn=k=>!B[k].hidden,hand=k=>LANDMARKS.has(k)||handCut(k)!=null,top=b=>b.base+b.h,name=k=>B[k].name||(B[k].of!=null&&B[B[k].of].name)||"a building without a name";
const cells=new Map();box.forEach((q,k)=>{if(drawn(k))for(let i=q[0]>>5;i<=q[2]>>5;i++)for(let j=q[1]>>5;j<=q[3]>>5;j++){const c=i*1000+j;(cells.get(c)||cells.set(c,[]).get(c)).push(k)}});
const at=(x,y)=>(cells.get((x>>5)*1000+(y>>5))||[]).filter(k=>x>=box[k][0]&&x<=box[k][2]&&y>=box[k][1]&&y<=box[k][3]&&holds(B[k],x,y));
const points=k=>{const[x0,y0,x1,y1]=box[k],s=Math.max(1,Math.max(x1-x0,y1-y0)/24),l=[];for(let x=x0+s/2;x<x1;x+=s)for(let y=y0+s/2;y<y1;y+=s)if(holds(B[k],x,y))l.push([x,y]);l.s=s*s;return l};
const mid=k=>[(box[k][0]+box[k][2])/2-ox,(box[k][1]+box[k][3])/2-oz];
// the edge of a ring, m away
const off=(x,y,r)=>{let m=1e9;for(let i=0,j=r.length-2;i<r.length;j=i,i+=2){const ex=r[i]-r[j],ey=r[i+1]-r[j+1],t=Math.max(0,Math.min(1,((x-r[j])*ex+(y-r[j+1])*ey)/(ex*ex+ey*ey||1e-9)));m=Math.min(m,Math.hypot(x-r[j]-ex*t,y-r[j+1]-ey*t))}return m};
const pairs=new Set();
B.forEach((b,k)=>{ if(!drawn(k)||hand(k))return; const pts=points(k),area=pts.length*pts.s,with_=new Map();let under=0;
  for(const[x,y]of pts){let held=!(b.mh>1);for(const u of at(x,y)){if(u===k)continue;const U=B[u];if(!hand(u)&&Math.abs(top(U)-top(b))<0.25)with_.set(u,(with_.get(u)||0)+1);if(!held&&!U.open&&U.base+(U.mh||0)<b.base+b.mh&&top(U)>b.base+b.mh-2)held=true;if(!held&&U.open&&Math.abs(top(U)-b.base-b.mh)<2)held=true}if(held)under++}
  for(const[u,n]of with_){const key=Math.min(u,k)+"-"+Math.max(u,k);if(n*pts.s>40&&!pairs.has(key)){pairs.add(key);say("drawn twice",2,"two roofs at one height over the same "+Math.round(n*pts.s)+" m²: "+name(k)+" ("+k+") and "+name(u)+" ("+u+")",...mid(k),top(b))}}
  const touch=()=>{const r=b.rings[0];let n=0;for(let i=0;i<r.length;i+=2)if(B.some((U,u)=>u!==k&&drawn(u)&&!U.open&&!(U.mh>b.mh)&&r[i]>box[u][0]-1&&r[i]<box[u][2]+1&&r[i+1]>box[u][1]-1&&r[i+1]<box[u][3]+1&&off(r[i],r[i+1],U.rings[0])<1))n++;return n>1};
  if(b.mh>1&&!b.over&&!b.open&&pts.length&&under/pts.length<0.2&&area>15&&!(b.of!=null&&LANDMARKS.has(b.of))&&!touch())say("held by nothing",2,"part of "+name(k)+" ("+k+") starts "+b.mh+" m up with nothing under it",...mid(k),b.h);
  if(b.open&&b.h>2.5){const r=b.rings[0];let ok=canopyPosts.some(([x,z])=>holds(b,x+ox,z+oz));for(let i=0;i<r.length&&!ok;i+=2)for(const u of at(r[i]+0.01,r[i+1]))if(u!==k&&!B[u].open)ok=true;if(!ok)B.forEach((U,u)=>{if(ok||U.open||!drawn(u)||box[u][0]>box[k][2]+1||box[u][2]<box[k][0]-1||box[u][1]>box[k][3]+1||box[u][3]<box[k][1]-1)return;for(let i=0;i<r.length;i+=2)if(off(r[i],r[i+1],U.rings[0])<1.2)ok=true;const q=U.rings[0];for(let i=0;i<q.length;i+=2)if(holds(b,q[i],q[i+1]))ok=true});if(!ok)say("held by nothing",2,"an open roof ("+k+", "+Math.round(area)+" m², "+b.h+" m up) with no post under it and no wall near it",...mid(k),b.h)}
});
// everything standing on the ground
const things=[];const add=(what,x,z,r=0)=>things.push([what,x,z,r]);
for(const f of F.furniture||[])add(f[4]===2?"a bin":"a bench",f[0]-ox,f[1]-oz);for(const s of F.stops||[])add("a bus stop",s[0]-ox,s[1]-oz);for(const s of F.signals||[])add("a traffic signal",s[0]-ox,s[1]-oz);
for(const p of F.plaza||[])if(p[0]===1||p[0]===4)add("a kiosk or table",p[1]-ox,p[2]-oz);for(const o of P.obstacles)add(o[2]===0.1?"a lamp post":"a tree",o[0],o[1],o[2]);for(const c of canopyPosts)add("a roof's post",c[0],c[1]);
const cars=V.vehicles().filter(c=>!c.mover&&!c.lane&&c.x!=null);for(const c of cars)add("a parked car",c.x,c.z);
for(const p of PP.peopleList())if(p.x!=null)add("a person",p.x,p.z);
const S=(await import("/src/sim/solver.js")).S;
for(const[w,x,z]of things){ if(!L.inTile(x,z,8))continue;
  const s=L.slopeAt(x,z),tree=w==="a tree",k=K.kerbAt(x,z);
  if(!tree&&!/post|signal/.test(w)&&s>(w==="a parked car"?0.55:L.STEEP))say("on a slope",2,w+" stands on ground that climbs "+Math.round(s*100)+" cm a metre",x,z,2);
  const u=at(x+ox,z+oz).find(q=>!B[q].open&&!(B[q].mh>2)&&off(x+ox,z+oz,B[q].rings[0])>(w==="a parked car"?1.2:0.4)&&top(B[q])>L.groundAt(x,z)+1.5);
  if(u!=null)say("inside a wall",tree||w==="a parked car"?2:1,w+" stands inside "+name(u)+" ("+u+")",x,z,3);
  if(w==="a lamp post"){const r=B.find((b,q)=>b.open&&!b.hidden&&b.h<7.3&&box[q][0]<x+ox&&box[q][2]>x+ox&&box[q][1]<z+oz&&box[q][3]>z+oz&&holds(b,x+ox,z+oz));if(r)say("through a roof",2,"a lamp post comes up through an open roof ("+B.indexOf(r)+")",x,z,r.h)}
  if((tree||w==="a bench"||w==="a bin")&&k!==null&&k<-0.8)say("in the road",tree?2:1,w+" stands "+(-k).toFixed(1)+" m out on the road",x,z,2)}
for(let i=0;i<cars.length;i++)for(let j=i+1;j<cars.length;j++)if(Math.abs(cars[i].x-cars[j].x)<2&&Math.hypot(cars[i].x-cars[j].x,cars[i].z-cars[j].z)<1.5)say("in one another",2,"two parked cars stand in one place",cars[i].x,cars[i].z,2);
// shops: the words against the room (tools/cbd/shopnames.mjs KIND)
const WORDS=[[/chemist|pharmac|newsagen|convenien|grocer|bottle|liquor|supermarket|7-eleven|nightowl/i,[2],"shelves"],[/\\bcaf[eé]\\b|coffee|espresso|baker/i,[3,4],"a café"],[/restaurant|sushi|pizz|grill|\\bpub\\b|tavern|ramen|kitchen/i,[3,4],"tables"],[/(?<!south )\\bbank\\b|travel|barber|\\bhair\\b|\\bnails?\\b|optic|massage|real estate/i,[5],"a counter and desks"]];
B.forEach((b,k)=>{for(const s of b.sn||[]){const nm=s.find(v=>typeof v==="string"),kd=s[s.indexOf(nm)+1];for(const[re,ok,room]of WORDS)if(nm&&re.test(nm)&&typeof kd==="number"&&kd&&!ok.includes(kd)){say("the wrong shop",1,"“"+nm+"” doesn't have "+room+" behind its window (kind "+kd+")",s[0]-ox,s[1]-oz,3);break}}});
return {out,counted:{buildings:B.length,things:things.length,cars:cars.length}}})()`;
// Names on the map, as they are on the screen now.
const NAMES = `(()=>{const l=[...document.querySelectorAll(".lbl")].filter(e=>e.style.display!=="none"&&e.offsetParent).map(e=>{const r=e.getBoundingClientRect();return{t:e.textContent,k:e.className,x:r.x+r.width/2,y:r.y+r.height/2,r}}),bad=[];
for(let i=0;i<l.length;i++)for(let j=i+1;j<l.length;j++){const a=l[i],b=l[j],dx=Math.min(a.r.right,b.r.right)-Math.max(a.r.left,b.r.left),dy=Math.min(a.r.bottom,b.r.bottom)-Math.max(a.r.top,b.r.top);
if(a.t===b.t&&Math.hypot(a.x-b.x,a.y-b.y)<360)bad.push("“"+a.t+"” is written twice, "+Math.round(Math.hypot(a.x-b.x,a.y-b.y))+" px apart");
else if(dx>4&&dy>4)bad.push("“"+a.t+"” and “"+b.t+"” lie over each other");else if(/suburb|area/.test(a.k)&&/suburb|area/.test(b.k)&&dx>4&&dy>-14)bad.push("“"+a.t+"” and “"+b.t+"” all but touch")}return bad})()`;

const main = path.dirname(path.resolve(execFileSync("git", ["rev-parse", "--git-common-dir"], { encoding: "utf8" }).trim()));
const srv = await createServer({ root: G, cacheDir: path.join(G, ".claude", ".vite-walker"), logLevel: "error", server: { port: PORT, strictPort: true, hmr: false, watch: null, fs: { allow: [G, main] } } }); await srv.listen();
const found = [], stops = [], at = "2011-01-12T14:30"; let p;
const find = (kind, score, text, w) => { const key = ["scan", kind, `${Math.round(w.x / 10)},${Math.round(w.z / 10)}`, text.replace(/\d+/g, "").slice(0, 24)].join("|"); if (!found.some(f => f.key === key)) found.push({ key, kind, score, text, ...w }); };
try {
  p = await open({ url: `http://localhost:${PORT}/?novideo&quality=high#flood=2011&at=${at}&council=0`, w: 1600, h: 900, limit: 280 });
  if (!await p.ready(120) || !await p.until("!!window.__boot.steps.some(s=>/street ready/.test(s[0]))", 60)) throw new Error("the city wasn't ready");
  await p.ev(`(document.getElementById("navHelp").hidden=true,1)`);
  if (PLANT) console.log(await p.ev(PLANTED));
  const { out, counted } = await p.ev(SCAN); console.log(counted);
  for (const [kind, score, text, x, z, h] of out) find(kind, score, text, { name: "the whole city", x: Math.round(x), z: Math.round(z), h: Math.round(h), at, flood: 2011, link: `#flood=2011&at=${at}&view=${Math.round(x)},${Math.round(z)},${Math.round(90 + h * 2)},35,40&council=0` });
  const fly = (x, z, dist, el, az, y = 4) => p.ev(`(async()=>{const L=await import("/src/world/layout.js"),F=window.__flood,t=F.controls.target.clone().set(${x},L.groundAt(${x},${z})+${y},${z}),q=F.tour.orbitPose(t,${az},${el},${dist});F.camera.position.copy(q.pos);F.controls.target.copy(q.target);return 1})()`);
  for (let i = 0; i < 24; i++) {
    const x = [-500, 0, 500][i % 3], z = [-500, 300][(i / 3 | 0) % 2], az = [0, 90, 180, 270][i / 6 | 0], dist = [650, 1100, 1700][(i + (i / 6 | 0)) % 3], el = dist > 1000 ? 40 : 24;
    await fly(x, z, dist, el, az); await sleep(450);
    if (PLANT) await p.ev(`(()=>{const e=[...document.querySelectorAll(".lbl")].find(e=>e.style.display!=="none"&&e.offsetParent);if(e){const c=e.cloneNode(true);c.style.marginLeft="30px";e.after(c)}return 1})()`);
    const l = await p.ev(NAMES); if (l.length) { const f = `names-${i + 1}.jpg`; await p.shot(`${OUT}/${f}`); const w = { name: "from the air", at, flood: 2011, x, z, link: `#flood=2011&at=${at}&view=${x},${z},${dist},${el},${az}&council=0` }; stops.push({ ...w, shots: [f] }); for (const t of l) find("names", 1, t, { ...w, shot: f }); }
  }
  // A picture of the worst, no more than three of a kind.
  const n = {}; for (const f of [...found].filter(f => f.kind !== "names").sort((a, b) => b.score - a.score)) { if ((n[f.kind] = (n[f.kind] || 0) + 1) > 3 || stops.length >= SHOTS + 6) continue; const s = `${f.kind.replace(/ /g, "-")}-${n[f.kind]}.jpg`; await fly(f.x, f.z, 40 + f.h * 1.6, 34, 40, f.h * 0.8); await sleep(1600); await p.shot(`${OUT}/${s}`); f.shot = s; stops.push({ name: f.text.slice(0, 80), at, flood: 2011, x: f.x, z: f.z, shots: [s] }); }
  for (const e of p.errors()) find("page error", 3, e.slice(0, 220), { name: "the scan", x: 0, z: 0 });
} finally { await p?.close(); await srv.close(); }
const kinds = {}; for (const f of found) kinds[f.kind] = (kinds[f.kind] || 0) + 1; console.log(kinds);
if (PLANT) { const missed = KINDS.filter(k => !kinds[k]); console.log(missed.length ? "MISSED: " + missed.join(", ") : `caught all ${KINDS.length} planted kinds`); process.exit(missed.length ? 1 : 0); }
await keep({ out: OUT, run: RUN, commit, t0, stops, found }); process.exit(0);
