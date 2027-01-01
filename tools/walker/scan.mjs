// The walker's other half: goes over the whole city at once, by its numbers instead of by eye. One page is opened, the city built, and
// everything standing in it is asked the questions the walker's finds have taught: node tools/walker/scan.mjs [--beat greenery] [--look 30] [--port N]
//
//   drawn twice     two roofs at one height over the same ground (they show through each other)
//   held by nothing an open roof with no post and no wall near it, or a part of a building with nothing under it
//   on a slope      benches, bins, stops, signals, kiosks and people on ground too steep to stand on
//   inside a wall   trunks, posts, benches, bins and cars standing in a building
//   through a roof  lamp posts under an open roof lower than they are
//   in the road     benches, bins and trunks on the carriageway
//   in one another  two parked cars in one place
//   over the kerb   a trunk's foot or a big tree's root that reaches onto the road
//   a root in the air  a root whose end hangs over the ground, or lies deep in it
//   in the same spot   a trunk, post, bench or bin standing in another
//   in a doorway    a trunk, post, bench or bin right in front of a building's main door
//   a guessed height   a small building nobody measured, drawn tall
//   the wrong shop  a sign whose words don't suit the room behind it
//   roads           questions of their own: leaning, too steep, bumpy, an open drop, a step onto a bridge, a bridge too low, a pit in a footpath, a road into a bank (roads.mjs)
//   names           a street's name twice in one part of the screen, or names over names, in 24 views from the air
//
// NUMBERS ONLY POINT; THE PICTURE DECIDES. Many a thing that is a little off by its numbers looks right to somebody standing there, and mending it
// can spoil it. So each thing found is photographed from where a person would see it, at eye level (--look 30: how many, worst first and
// each kind in turn), on sheets (sheet-*.jpg). Whoever looks writes judged.json in the run's folder:
//   [{ "key": "<the finding's key>", "looks": "wrong" | "fine", "why": "in a few words" }]
// and runs scan.mjs --judge <run>. What looks fine is left alone and not raised again, unless it gets a quarter worse. Only what looks wrong
// is mended; then scan.mjs --again <run> photographs the same places from the same spots and lays each beside its first picture (pairs-*.jpg).
//
// --beat greenery | street | roads | buildings | names keeps to one kind of thing: several helpers, each with an eye for one.
//
// --plant puts one fault of each kind into the page first, and says which it missed (exits 1): run it after changing a question.
//
// When somebody finds a new kind of fault, add its question here, and its plant. Out: as walk.mjs (keep.mjs).
import fs from "node:fs"; import path from "node:path"; import { execFileSync } from "node:child_process";
import { createServer } from "vite"; import sharp from "sharp"; import { open, sleep } from "../views/browser.mjs"; import { keep } from "./keep.mjs"; import * as roads from "./roads.mjs";

const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i < 0 ? d : process.argv[i + 1]; };
const G = process.cwd(), now = new Date(), two = n => String(n).padStart(2, "0"), PORT = +arg("port", 5191), t0 = Date.now();
const RUN = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`, OUT = path.join("data-raw/walker", process.argv.includes("--plant") ? "planted" : RUN);
const BEAT = arg("beat", null), LOOK = +arg("look", 30), AGAIN = arg("again", null), JUDGE = arg("judge", null), KNOWN = "data-raw/walker/known.json", D = "data-raw/walker";
const beatOf = (kind, text) => kind === "names" ? "names" : roads.KINDS.includes(kind) ? "roads" : /^(drawn twice|held by nothing|the wrong shop|a guessed height)$/.test(kind) ? "buildings" : /tree|root|trunk/.test(text) ? "greenery" : "street";
// What somebody said of a run's pictures, kept with the finding.
if (JUDGE) {
  const known = JSON.parse(fs.readFileSync(KNOWN, "utf8")), found = JSON.parse(fs.readFileSync(`${D}/${JUDGE}/findings.json`, "utf8")).found, n = { wrong: 0, fine: 0 };
  for (const j of JSON.parse(fs.readFileSync(`${D}/${JUDGE}/judged.json`, "utf8"))) {
    const f = found.find(f => f.key === j.key); if (!f || !(j.looks in n)) { console.log("not in that run, or neither wrong nor fine:", j.key); continue; }
    known[j.key] = { ...known[j.key], looks: j.looks, why: j.why, much: f.much, judged: JUDGE }; n[j.looks]++;
  }
  fs.writeFileSync(KNOWN, JSON.stringify(known, null, 1)); console.log(`${n.wrong} look wrong, ${n.fine} look fine and are left alone`); process.exit(0);
}
fs.mkdirSync(OUT, { recursive: true });
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();

// One of each, near the middle of the city: a tower twice, a high open roof, a part in the air, and things where they can't be.
const PLANTED = `(async()=>{const [{city},P,V,L,K]=await Promise.all(["city","props","vehicles","layout","kerb"].map(m=>import("/src/world/"+m+".js")));const d=city.data,B=d.buildings,F=d.footpath,ox=d.meta.width/2,oz=d.meta.height/2;
const k=B.findIndex(b=>!b.hidden&&!b.part&&!b.withParts&&!b.open&&b.h>30&&b.h<60&&b.rings.length===1),t=B[k],c=t.rings[0];B.push({...t,of:undefined,name:"planted twin"});
const sq=(x,y,s)=>[[x,y,x+s,y,x+s,y+s,x,y+s]];let spot=null,road=null,steep=null;for(let x=-600;x<600;x+=7)for(let z=-600;z<600;z+=7){const q=K.kerbAt(x,z);if(!road&&q!==null&&q<-2.5)road=[x,z];if(!steep&&L.slopeAt(x,z)>L.STEEP*1.5)steep=[x,z];if(!spot&&q!==null&&q>3&&!B.some(b=>Math.hypot(b.rings[0][0]-x-ox,b.rings[0][1]-z-oz)<45))spot=[x,z]}
B.push({h:20,base:5,src:"lidar",open:1,rings:sq(spot[0]+ox,spot[1]+oz,8)},{h:20,mh:12,base:5,src:"lidar",part:1,rings:sq(spot[0]+ox+12,spot[1]+oz,8)});
let mx=0,my=0;for(let i=0;i<c.length;i+=2){mx+=c[i]*2/c.length;my+=c[i+1]*2/c.length}P.obstacles.push([spot[0]+4,spot[1]-16,0.1]);B.push({h:5,base:5,src:"lidar",open:1,rings:sq(spot[0]+ox,spot[1]+oz-20,8)});P.obstacles.push([mx-ox,my-oz,0.1],[road[0],road[1],0.3]);F.furniture.push([steep[0]+ox,steep[1]+oz,1,0,1]);
let edge=null;for(let x=-600;x<600&&!edge;x+=1.7)for(let z=-600;z<600&&!edge;z+=1.7){const q=K.kerbAt(x,z);if(q>0.3&&q<0.6)edge=[x,z]}
const y=L.groundAt(...edge);window.__plantFeet=[{x:edge[0],z:edge[1],y,form:"fig",r:1,roots:[]},{x:spot[0],z:spot[1],y:L.groundAt(...spot),form:"fig",r:0.1,roots:[[1,0,2,L.groundAt(spot[0]+2,spot[1])+1]]}];
const bench=F.furniture.find(f=>K.kerbAt(f[0]-ox,f[1]-oz)>0.5);P.obstacles.push([bench[0]-ox,bench[1]-oz,0.1]);B.push({h:9,base:5,src:"guess",rings:sq(spot[0]+ox-14,spot[1]+oz,5)});
const dr=B.find(b=>b.door&&!b.hidden).door;P.obstacles.push([dr[0]+dr[2]*0.6-ox,dr[1]+dr[3]*0.6-oz,0.1]);
const car=V.vehicles().find(c=>!c.mover&&!c.lane&&c.x!=null);V.vehicles().push({...car});B[k].sn=[...(B[k].sn||[]),[mx,my,"Planted Chemist",5]];return {spot,road,steep,k}})()`, KINDS = ["drawn twice", "held by nothing", "on a slope", "inside a wall", "through a roof", "in the road", "in one another", "over the kerb", "a root in the air", "in the same spot", "in a doorway", "a guessed height", "the wrong shop", "names", ...roads.KINDS], PLANT = process.argv.includes("--plant");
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
// where trees meet the ground, as drawn: say(kind, score, text, x, z, h, how much)
const feet=[...P.treeFeet(),...(window.__plantFeet||[])],cm=m=>Math.round(m*100)+" cm";
for(const t of feet){ if(!L.inTile(t.x,t.z,8))continue; const k=K.kerbAt(t.x,t.z);
  if(k!==null&&k>-0.8){let m=t.r-k,w="the foot of a tree's trunk";for(const[dx,dz,len]of t.roots)for(let s=0.3;s<=len;s+=0.1){const q=-K.kerbAt(t.x+dx*s,t.z+dz*s);if(q>m&&q<4){m=q;w="a big tree's root"}}if(m>0.12)say("over the kerb",m>0.5?2:1,w+" reaches "+cm(m)+" onto the road",t.x,t.z,2,m)}
  let u=0;for(const[dx,dz,len,y]of t.roots){const d=y-K.standAt(t.x+dx*len,t.z+dz*len);if(Math.abs(d)>Math.abs(u))u=d}
  if(Math.abs(u)>0.3)say("a root in the air",u>0?2:1,"a big tree's root ends "+cm(Math.abs(u))+(u>0?" over":" under")+" the ground",t.x,t.z,2,Math.abs(u))}
const RAD={"a bench":0.45,"a bin":0.3,"a bus stop":0.15,"a traffic signal":0.15,"a lamp post":0.1,"a kiosk or table":0.6},small=things.filter(t=>RAD[t[0]]).map(([w,x,z])=>[w,x,z,RAD[w]]).concat(feet.map(t=>["a tree",t.x,t.z,t.r/1.35]));
{const g=new Map(),key=(x,z)=>Math.floor(x/4)*10000+Math.floor(z/4);small.forEach((t,i)=>{const k=key(t[1],t[2]);(g.get(k)||g.set(k,[]).get(k)).push(i)});
small.forEach((a,i)=>{for(let p=-1;p<=1;p++)for(let q=-1;q<=1;q++)for(const j of g.get(key(a[1]+p*4,a[2]+q*4))||[]){if(j<=i)continue;const b=small[j],o=a[3]+b[3]-Math.hypot(a[1]-b[1],a[2]-b[2]);if(o>0.12&&!(a[0]===b[0]&&/tree|kiosk/.test(a[0])))say("in the same spot",o>0.3?2:1,a[0]+" and "+b[0]+" stand "+cm(o)+" into each other",a[1],a[2],2,o)}})}
B.forEach((b,k)=>{ if(!drawn(k)||hand(k))return;
  if(b.door){const[x,y,nx,ny]=b.door;for(const[w,tx,tz]of small){const dx=tx+ox-x,dy=tz+oz-y,a=dx*nx+dy*ny,c=Math.abs(dy*nx-dx*ny);if(a>0&&a<1.3&&c<0.6)say("in a doorway",1,w+" stands right in front of the main door of "+name(k)+" ("+k+")",tx,tz,2,1.3-a)}}
  const pts=b.src==="guess"&&!b.part&&!b.open&&b.h>6?points(k):[];const area=pts.length*pts.s;if(area&&area<150&&box[k][0]>2&&box[k][1]>2&&box[k][2]<2*ox-2&&box[k][3]<2*oz-2)say("a guessed height",1,name(k)+" ("+k+"), "+Math.round(area)+" m² of ground, is drawn "+b.h.toFixed(1)+" m tall on a guess",...mid(k),b.h,b.h)});
// shops: the words against the room (tools/cbd/shopnames.mjs KIND)
const WORDS=[[/chemist|pharmac|newsagen|convenien|grocer|bottle|liquor|supermarket|7-eleven|nightowl/i,[2],"shelves"],[/\\bcaf[eé]\\b|coffee|espresso|baker/i,[3,4],"a café"],[/restaurant|sushi|pizz|grill|\\bpub\\b|tavern|ramen|kitchen/i,[3,4],"tables"],[/(?<!south )\\bbank\\b|travel|barber|\\bhair\\b|\\bnails?\\b|optic|massage|real estate/i,[5],"a counter and desks"]];
B.forEach((b,k)=>{for(const s of b.sn||[]){const nm=s.find(v=>typeof v==="string"),kd=s[s.indexOf(nm)+1];for(const[re,ok,room]of WORDS)if(nm&&re.test(nm)&&typeof kd==="number"&&kd&&!ok.includes(kd)){say("the wrong shop",1,"“"+nm+"” doesn't have "+room+" behind its window (kind "+kd+")",s[0]-ox,s[1]-oz,3);break}}});
${roads.ROADS}
return {out,counted:{buildings:B.length,things:things.length,cars:cars.length}}})()`;
// Names on the map, as they are on the screen now.
const NAMES = `(()=>{const l=[...document.querySelectorAll(".lbl")].filter(e=>e.style.display!=="none"&&e.offsetParent).map(e=>{const r=e.getBoundingClientRect();return{t:e.textContent,k:e.className,x:r.x+r.width/2,y:r.y+r.height/2,r}}),bad=[];
for(let i=0;i<l.length;i++)for(let j=i+1;j<l.length;j++){const a=l[i],b=l[j],dx=Math.min(a.r.right,b.r.right)-Math.max(a.r.left,b.r.left),dy=Math.min(a.r.bottom,b.r.bottom)-Math.max(a.r.top,b.r.top);
if(a.t===b.t&&Math.hypot(a.x-b.x,a.y-b.y)<360)bad.push("“"+a.t+"” is written twice, "+Math.round(Math.hypot(a.x-b.x,a.y-b.y))+" px apart");
else if(dx>4&&dy>4)bad.push("“"+a.t+"” and “"+b.t+"” lie over each other");else if(/suburb|area/.test(a.k)&&/suburb|area/.test(b.k)&&dx>4&&dy>-14)bad.push("“"+a.t+"” and “"+b.t+"” all but touch")}return bad})()`;

const main = path.dirname(path.resolve(execFileSync("git", ["rev-parse", "--git-common-dir"], { encoding: "utf8" }).trim()));
const srv = await createServer({ root: G, cacheDir: path.join(G, ".claude", ".vite-walker"), logLevel: "error", server: { port: PORT, strictPort: true, hmr: false, watch: null, fs: { allow: [G, main] } } }); await srv.listen();
// Where to stand to see a thing as a person would: 4 to 12 m from a small one, farther from a building, on ground a person can stand on, no wall, trunk
// or post between; → { x, z, yaw, pitch } or null (nobody can see it from the street).
const STAND = `(async(tx,tz,h,big)=>{const [{city},L,K,P,{indoors,edgeOf},{S}]=await Promise.all(["world/city","world/layout","world/kerb","world/props","world/indoors","sim/solver"].map(m=>import("/src/"+m+".js")));
const B=city.data.buildings,ox=city.data.meta.width/2,oz=city.data.meta.height/2,near=P.obstacles.filter(o=>Math.hypot(o[0]-tx,o[1]-tz)<60),ty=L.groundAt(tx,tz)+Math.max(0.3,h*(big?0.6:0.2)),reach=big?14+h:0;let best=null,bs=1e9;
for(const d of big?[10+h*0.9,16+h*1.3,24+h*1.6]:[5.5,4,7.5,10,13])for(let i=0;i<24;i++){const a=i*Math.PI/12,x=tx+Math.cos(a)*d,z=tz+Math.sin(a)*d;if(!L.inTile(x,z,6))continue;const c=L.cellAt(x,z);if(c<0||S.kind[c]===1||S.h[c]>0.5||L.slopeAt(x,z)>L.STEEP||indoors(B,x+ox,z+oz,-0.3))continue;
const ey=K.standAt(x,z)+1.65;let bad=0;for(let s=0.6;s<d-(big?6:0.7);s+=0.4){const u=s/d,px=x+(tx-x)*u,pz=z+(tz-z)*u,py=ey+(ty-ey)*u;if(indoors(B,px+ox,pz+oz,0)||L.groundAt(px,pz)>py){bad=9;break}for(const o of near)if(Math.hypot(o[0]-px,o[1]-pz)<o[2]+0.25&&Math.hypot(o[0]-tx,o[1]-tz)>0.6){bad+=0.6;break}}
const k=K.kerbAt(x,z),sc=bad+Math.abs(d-(big?16+h:6))*0.15+(k!==null&&k<0?0:0.3);if(bad<9&&sc<bs){bs=sc;best={x,z,yaw:Math.atan2(x-tx,z-tz),pitch:Math.max(-0.9,Math.min(0.7,Math.atan2(ty-ey,d)))}}}return best})`;
const found = [], stops = [], at = arg("at", "2011-01-12T09:00"); let p;
const find = (kind, score, text, w) => { if (BEAT && kind !== "page error" && beatOf(kind, text) !== BEAT) return; const key = ["scan", kind, `${Math.round(w.x / 10)},${Math.round(w.z / 10)}`, text.replace(/\d+/g, "").slice(0, 24)].join("|"); if (!found.some(f => f.key === key)) found.push({ key, kind, score, text, ...w }); };
try {
  p = await open({ url: `http://localhost:${PORT}/?novideo&quality=high#flood=2011&at=${at}&council=0`, w: 1600, h: 900, limit: 290 });
  if (!await p.ready(120) || !await p.until("!!window.__boot.steps.some(s=>/street ready/.test(s[0]))", 60)) throw new Error("the city wasn't ready");
  await p.ev(`(document.getElementById("navHelp").hidden=true,1)`);
  const bare = () => p.ev(`(async()=>{const E=await import("/src/render/engine.js"),s=document.createElement("style");s.textContent="body *{visibility:hidden!important}";document.head.append(s);E.renderer.domElement.style.setProperty("visibility","visible","important");return 1})()`);
  let walking = false;
  const stand = async ({ x, z, yaw, pitch }, f) => {
    const face = `w.x=${x};w.z=${z};w.yaw=${yaw};w.pitch=${pitch}`;
    await p.ev(`(()=>{const F=window.__flood,w=F.walk.walker;if(w.active){${face}}else F.hud.walkAt(${x},${z},${yaw},false,null);return 1})()`); await sleep(walking ? 1900 : 6000);
    await p.ev(`(()=>{const w=window.__flood.walk.walker;${face};return 1})()`); await sleep(300); await p.shot(f); walking = true;
  };
  if (AGAIN) {
    // The same places from the same spots, each beside its first picture.
    const before = JSON.parse(fs.readFileSync(`${D}/${AGAIN}/findings.json`, "utf8")).found.filter(f => f.eye), W = 800, H = 450; await bare();
    for (const f of before) await stand(f.eye, `${OUT}/${f.shot}`);
    for (let k = 0; k * 4 < before.length; k++) {
      const cells = []; for (const [i, f] of before.slice(k * 4, k * 4 + 4).entries()) for (const [j, dir] of [`${D}/${AGAIN}`, OUT].entries()) cells.push({ input: await sharp(`${dir}/${f.shot}`).resize(W, H).toBuffer(), left: j * (W + 6), top: i * (H + 6) }, { input: Buffer.from(`<svg width="${W}" height="24"><rect width="${W}" height="24" fill="#000b"/><text x="8" y="17" font-family="Arial" font-size="14" fill="#fff">${(j ? "now" : "before") + ": " + f.text.replace(/[<&]/g, " ").slice(0, 100)}</text></svg>`), left: j * (W + 6), top: i * (H + 6) });
      await sharp({ create: { width: 2 * W + 6, height: 4 * (H + 6), channels: 3, background: "#000" } }).composite(cells).jpeg({ quality: 82 }).toFile(`${OUT}/pairs-${k + 1}.jpg`);
    }
    console.log(`${before.length} places again, ${Math.round((Date.now() - t0) / 1000)} s. ${OUT}; page errors: ${p.errors().length}`); await p.close(); await srv.close(); process.exit(0);
  }
  if (PLANT) console.log(await p.ev(roads.PLANT), await p.ev(PLANTED));
  const { out, counted } = await p.ev(SCAN); console.log(counted);
  for (const [kind, score, text, x, z, h, much] of out) find(kind, score, text, { name: "the whole city", much, px: x, pz: z, x: Math.round(x), z: Math.round(z), h: Math.round(h), at, flood: 2011, link: `#flood=2011&at=${at}&view=${Math.round(x)},${Math.round(z)},${Math.round(90 + h * 2)},35,40&council=0` });
  const fly = (x, z, dist, el, az, y = 4) => p.ev(`(async()=>{const L=await import("/src/world/layout.js"),F=window.__flood,t=F.controls.target.clone().set(${x},L.groundAt(${x},${z})+${y},${z}),q=F.tour.orbitPose(t,${az},${el},${dist});F.camera.position.copy(q.pos);F.controls.target.copy(q.target);return 1})()`);
  for (let i = 0; i < 24 && (!BEAT || BEAT === "names"); i++) {
    const x = [-500, 0, 500][i % 3], z = [-500, 300][(i / 3 | 0) % 2], az = [0, 90, 180, 270][i / 6 | 0], dist = [650, 1100, 1700][(i + (i / 6 | 0)) % 3], el = dist > 1000 ? 40 : 24;
    await fly(x, z, dist, el, az); await sleep(450);
    if (PLANT) await p.ev(`(()=>{const e=[...document.querySelectorAll(".lbl")].find(e=>e.style.display!=="none"&&e.offsetParent);if(e){const c=e.cloneNode(true);c.style.marginLeft="30px";e.after(c)}return 1})()`);
    const l = await p.ev(NAMES); if (l.length) { const f = `names-${i + 1}.jpg`; await p.shot(`${OUT}/${f}`); const w = { name: "from the air", at, flood: 2011, x, z, link: `#flood=2011&at=${at}&view=${x},${z},${dist},${el},${az}&council=0` }; stops.push({ ...w, shots: [f] }); for (const t of l) find("names", 1, t, { ...w, shot: f }); }
  }
  // What was looked at before and found to look right is left alone, unless it is a quarter worse than it was then.
  const known = fs.existsSync(KNOWN) ? JSON.parse(fs.readFileSync(KNOWN, "utf8")) : {}; let left = 0;
  if (!PLANT) for (let i = found.length - 1; i >= 0; i--) { const k = known[found[i].key]; if (k?.looks === "fine" && !((found[i].much ?? 0) > (k.much ?? 0) * 1.25 + 0.1)) { found.splice(i, 1); left++; } }
  if (left) console.log(`${left} left alone: looked at before, and they look right`);
  // The rest from where a person would see them, the worst of each kind in turn; from the air what nobody can see from the street.
  const kindsOf = Object.groupBy(found.filter(f => f.kind !== "names").sort((a, b) => b.score - a.score || (b.much ?? 0) - (a.much ?? 0)), f => f.kind), queue = [];
  for (let i = 0; queue.length < (PLANT ? 0 : LOOK) && Object.values(kindsOf).some(l => l[i]); i++) for (const l of Object.values(kindsOf)) if (l[i] && queue.length < LOOK) queue.push(l[i]);
  for (const [i, f] of queue.entries()) f.eye = await p.ev(`${STAND}(${f.px},${f.pz},${f.h},${beatOf(f.kind, f.text) === "buildings"})`), f.shot = `look-${two(i + 1)}.jpg`;
  if (queue.length) await bare();
  for (const f of queue.filter(f => !f.eye)) { await fly(f.x, f.z, 40 + f.h * 1.6, 34, 40, f.h * 0.8); await sleep(1600); await p.shot(`${OUT}/${f.shot}`); }
  for (const f of queue.filter(f => f.eye)) await stand(f.eye, `${OUT}/${f.shot}`);
  for (const f of queue) stops.push({ name: `${f.kind}: ${f.text}`.slice(0, 96), key: f.key, at: f.eye ? at : at + " from the air", flood: 2011, x: f.x, z: f.z, shots: [f.shot] });
  for (const e of p.errors()) find("page error", 3, e.slice(0, 220), { name: "the scan", x: 0, z: 0 });
} finally { await p?.close(); await srv.close(); }
const kinds = {}; for (const f of found) kinds[f.kind] = (kinds[f.kind] || 0) + 1; console.log(kinds);
if (PLANT) { const asked = KINDS.filter(k => !BEAT || kinds[k] || beatOf(k, "") === BEAT), missed = asked.filter(k => !kinds[k]); console.log(missed.length ? "MISSED: " + missed.join(", ") : `caught all ${asked.length} planted kinds`); process.exit(missed.length ? 1 : 0); }
await keep({ out: OUT, run: RUN, commit, t0, stops, found }); process.exit(0);
