// The scan's questions about roads (scan.mjs): could a car drive here, and is there something at the edge where the ground stops? The rules are those
// roads are built by, with room to spare, so that what breaks one is a fault in the drawing and not a steep street (Brisbane has those):
//   a leaning road   more than 12 cm in a metre from side to side, within the road's own width
//   a road too steep more than 25 cm in a metre along it
//   a bumpy road     a hump or a dip of more than 35 cm within 16 m
//   a wall across a road   a wall or a fence over the middle of it
//   an open drop     1.2 m or more straight down within 6 m of a road's edge, and nothing there to stop a car or a person
//   a step onto a bridge   a deck's end that stands more than 25 cm off what it leads to
//   a bridge too low       a deck with less than 3 m of air over a road that runs under it
//   a pit or a heap in a footpath   a metre behind the kerb the ground stands 60 cm or more off what it does 8 m either way, measured from the road
//   a road into a bank     a road that ends where the ground ahead climbs 2 m or more, with no tunnel's front there and no other road to go on to
// One finding for each 30 m of trouble, the worst of it. `ROADS` runs in the page after SCAN's own part, with its say(kind, score, text, x, z, h, how
// much); `PLANT` puts one of each in (a page can't bend its ground, so the plants bend what the questions read).
export const KINDS = ["a leaning road", "a road too steep", "a bumpy road", "a wall across a road", "an open drop", "a step onto a bridge", "a bridge too low", "a pit or a heap in a footpath", "a road into a bank"];
export const PLANT = `(()=>{window.__plantRoads={ground:[]};return 1})()`;
export const ROADS = `
const [D,BR,SO]=await Promise.all([import("/src/camera/decks.js"),import("/src/world/bridges.js"),import("/src/camera/solids.js")]),plant=window.__plantRoads;
const bent=(x,z)=>{let y=0;for(const g of plant?.ground||[])if(Math.hypot(x-g.x,z-g.z)<g.r)y+=g.f(x-g.x,z-g.z);return y},heights=(x,z)=>L.groundAt(x,z)+bent(x,z),stand=(x,z)=>K.standAt(x,z)+bent(x,z);
const shut=(x,z)=>{const o={x,z};SO.pushOffSolids(o,0.1);return Math.hypot(o.x-x,o.z-z)>0.01},pct=v=>Math.round(Math.abs(v)*100),worst=[],mark=(kind,score,text,x,z,h,much)=>{const w=worst.find(w=>w[0]===kind&&Math.hypot(w[3]-x,w[4]-z)<30);if(!w)worst.push([kind,score,text,x,z,h,much]);else if(much>w[6]){w[1]=score;w[2]=text;w[3]=x;w[4]=z;w[6]=much}};
const lines=d.features.roads.map(r=>{const p=r.p,P=[];let s=0;for(let i=0;i+3<p.length;i+=2){const ex=p[i+2]-p[i],ey=p[i+3]-p[i+1],l=Math.hypot(ex,ey);if(l<0.01)continue;for(let t=0;t<l;t+=2)P.push({x:p[i]+ex*t/l-ox,z:p[i+1]+ey*t/l-oz,ux:ex/l,uz:ey/l,t:s+t});s+=l}return{P,c:r.c,w:Math.max(1.5,(r.k||r.w||6)/2),n:r.n||r.name||{service:"a lane",busway:"the busway",motorway:"the expressway"}[r.c]||"a road"}});
let far;if(plant){const q=lines.flatMap(r=>r.P.filter((_,i)=>i>10&&i<r.P.length-10).map(a=>({...a,w:r.w}))).filter(a=>a.w>3&&L.inTile(a.x,a.z,60)&&(K.kerbAt(a.x,a.z)??9)<-2.5&&L.slopeAt(a.x,a.z)<0.04);far=n=>q[Math.floor(q.length*(n+0.5)/5)];
 const a=far(0),b=far(1),c=far(2),e=far(3);plant.ground.push({...a,r:6,f:(x,z)=>(-a.uz*x+a.ux*z)*0.3},{...b,r:14,f:(x,z)=>(b.ux*x+b.uz*z)*0.4},{...c,r:3,f:()=>0.8});plant.ground.push({...e,r:e.w+9,f:(x,z)=>Math.hypot(x,z)>e.w+1.5?-3:0});const m=BR.bridgeRoads.findIndex(R=>R&&R.y.length>4&&R.y[0]!=null&&L.inTile(R.p[0]-ox,R.p[1]-oz,40));plant.step=m;plant.low=q.find(a=>!D.deckTopsAt(a.x,a.z).length);
 const u=far(1.5),s=u.w+1;plant.ground.push({x:u.x-u.uz*s,z:u.z+u.ux*s,r:2.5,f:()=>-1.2})}
const ends=[];for(const r of lines)if(r.P.length>3)for(const[a,b]of[[r.P[0],r.P[2]],[r.P.at(-1),r.P.at(-3)]]){const l=Math.hypot(a.x-b.x,a.z-b.z)||1;if(L.inTile(a.x,a.z,16)&&!D.deckTopsAt(a.x,a.z).length&&!lines.some(q=>q!==r&&q.P.some(p=>Math.hypot(p.x-a.x,p.z-a.z)<5)))ends.push({r,x:a.x,z:a.z,ux:(a.x-b.x)/l,uz:(a.z-b.z)/l})}
if(plant){const e=ends.find(e=>!at(e.x+e.ux*6+ox,e.z+e.uz*6+oz).length&&!(L.ledges.mouths||[]).some(m=>Math.hypot(m.x-ox-e.x,m.y-oz-e.z)<12));if(e)plant.ground.push({x:e.x+e.ux*8,z:e.z+e.uz*8,r:6,f:()=>4})}
for(const e of ends){if((L.ledges.mouths||[]).some(m=>Math.hypot(m.x-ox-e.x,m.y-oz-e.z)<12))continue;const h=heights(e.x,e.z);let v=0;for(let u=2;u<=8;u+=1){const x=e.x+e.ux*u,z=e.z+e.uz*u;if(!L.inTile(x,z,4)||at(x+ox,z+oz).length)break;v=Math.max(v,heights(x,z)-h)}if(v>2)mark("a road into a bank",v>3?2:1,e.r.n+" ends in a bank "+v.toFixed(1)+" m high",e.x,e.z,2,v)}
for(const r of lines){if(r.c==="motorway"||r.c==="trunk"||r.c==="busway")continue;for(const s of[1,-1]){const q=r.P.map((a,i)=>{const x=a.x-a.uz*s*(r.w+1),z=a.z+a.ux*s*(r.w+1),k=L.inTile(x,z,8)?K.kerbAt(x,z):null;return k===null||k<0.4||k>2.2||D.deckTopsAt(x,z).length||at(x+ox,z+oz).length||shut(x,z)?null:{x,z,v:stand(x,z)-heights(a.x,a.z)}});
 q.forEach((a,i)=>{const b=q[i+4],c=q[i-4];if(!a||!b||!c||Math.abs(b.v-c.v)>0.5)return;const v=a.v-(b.v+c.v)/2;if(Math.abs(v)>0.6)mark("a pit or a heap in a footpath",Math.abs(v)>1?2:1,"the footpath of "+r.n+" has a "+(v>0?"heap":"pit")+" of "+pct(v)+" cm",a.x,a.z,1,Math.abs(v))})}}
const edges=[...(d.edges.walls||[]).filter(w=>w.k!==5),...(d.edges.fences||[])].map(w=>{const s=w.t===undefined?2:3,l=[];for(let i=0;i+s+1<w.p.length;i+=s)l.push([w.p[i]-ox,w.p[i+1]-oz,w.p[i+s]-ox,w.p[i+s+1]-oz]);return{...w,l,b:[Math.min(...l.map(e=>Math.min(e[0],e[2])))-3,Math.min(...l.map(e=>Math.min(e[1],e[3])))-3,Math.max(...l.map(e=>Math.max(e[0],e[2])))+3,Math.max(...l.map(e=>Math.max(e[1],e[3])))+3]}});
if(plant){const a=far(4);edges.push({t:1,l:[[a.x-a.uz*4,a.z+a.ux*4,a.x+a.uz*4,a.z-a.ux*4]],b:[a.x-9,a.z-9,a.x+9,a.z+9]})}
const over=(w,a)=>{if(a.x<w.b[0]||a.x>w.b[2]||a.z<w.b[1]||a.z>w.b[3])return false;for(const[x0,z0,x1,z1]of w.l){const s=(x0-a.x)*a.uz-(z0-a.z)*a.ux,t=(x1-a.x)*a.uz-(z1-a.z)*a.ux;if(s*t>0)continue;const u=s/(s-t||1e-9),g=(x0+(x1-x0)*u-a.x)*a.ux+(z0+(z1-z0)*u-a.z)*a.uz;if(g>=0&&g<4)return true}return false};
for(const r of lines){const q=r.P.map(a=>{if(!L.inTile(a.x,a.z,12))return null;const k=K.kerbAt(a.x,a.z);if(k===null||k>-1)return null;const h=heights(a.x,a.z),w=Math.min(r.w-0.8,8);let l=0,m=0;
  const goes=(s,e)=>e<w&&(K.kerbAt(a.x-a.uz*s*(e+0.5),a.z+a.ux*s*(e+0.5))??9)<-0.8&&!shut(a.x-a.uz*s*(e+0.5),a.z+a.ux*s*(e+0.5));while(goes(1,l))l+=0.5;while(goes(-1,m))m+=0.5;
  return{...a,h,lean:l+m>2?(heights(a.x-a.uz*l,a.z+a.ux*l)-heights(a.x+a.uz*m,a.z-a.ux*m))/(l+m):0}});
 q.forEach((a,i)=>{if(!a||D.deckTopsAt(a.x,a.z).some(t=>Math.abs(t.y-a.h)<2))return;const b=q[i+4],c=q[i-4];
  if(Math.abs(a.lean)>0.12)mark("a leaning road",Math.abs(a.lean)>0.25?2:1,r.n+" leans "+pct(a.lean)+" cm in a metre to one side",a.x,a.z,2,Math.abs(a.lean));
  if(b&&c){const g=(b.h-c.h)/(b.t-c.t),u=a.h-(b.h+c.h)/2;if(Math.abs(g)>0.25)mark("a road too steep",2,r.n+" climbs "+pct(g)+" cm in a metre",a.x,a.z,2,Math.abs(g));if(Math.abs(u)>0.35)mark("a bumpy road",Math.abs(u)>0.6?2:1,r.n+" has a "+(u>0?"hump":"dip")+" of "+pct(u)+" cm",a.x,a.z,2,Math.abs(u))}
  if(a.lean!==0||i%2)for(const w of edges){const e=over(w,a);if(e){mark("a wall across a road",2,(w.s!==undefined&&w.t===undefined?"a fence":"a wall")+" stands across "+r.n,a.x,a.z,2,1);break}}
  if(i%2)return;
  for(const s of[1,-1]){const nx=-a.uz*s,nz=a.ux*s;let y=stand(a.x+nx*(r.w-1),a.z+nz*(r.w-1));
   for(let e=r.w-0.5;e<r.w+6;e+=0.5){const x=a.x+nx*e,z=a.z+nz*e;if(!L.inTile(x,z,8)||at(x+ox,z+oz).length)break;const o={x,z};SO.pushOffSolids(o,0.3);if(Math.hypot(o.x-x,o.z-z)>0.01||D.deckTopsAt(x,z).length)break;
    const g=stand(x,z);if(y-g>0.6&&y-Math.min(g,stand(x+nx,z+nz))>1.2){const v=y-Math.min(g,stand(x+nx,z+nz));mark("an open drop",v>2?2:1,"beside "+r.n+" the ground drops "+v.toFixed(1)+" m with nothing at the edge",x,z,2,v);break}y=g}}})}
BR.bridgeRoads.forEach((R,i)=>{if(!R)return;const n=R.y.length,b=d.features.bridges[i],nm=b.name||"a bridge without a name";
 for(const[k,m]of[[0,1],[n-1,n-2]]){let y=R.y[k];if(y==null||n<3)continue;if(plant?.step===i&&!k)y+=1;const x=R.p[2*k]-ox,z=R.p[2*k+1]-oz,l=Math.hypot(R.p[2*k]-R.p[2*m],R.p[2*k+1]-R.p[2*m+1])||1,dx=(R.p[2*k]-R.p[2*m])/l,dz=(R.p[2*k+1]-R.p[2*m+1])/l;if(!L.inTile(x,z,14))continue;
  if(BR.bridgeRoads.some((Q,j)=>{if(!Q||j===i)return false;for(let q=0;q<Q.y.length;q++)if(Q.y[q]!=null&&Math.abs(Q.y[q]-y)<0.4&&Math.hypot(Q.p[2*q]-R.p[2*k],Q.p[2*q+1]-R.p[2*k+1])<5)return true;return false}))continue;const v=Math.max(...[[1,0.12],[3,0.36],[6,0.7]].map(([t,ok])=>Math.abs(D.surfaceAt(x+dx*t,z+dz*t,y).y-y)-ok));if(v>0.25)mark("a step onto a bridge",v>0.6?2:1,nm+" ends "+pct(v)+" cm off what it leads to",x,z,2,v)}});
for(const r of lines)for(let i=0;i<r.P.length;i+=2){const a=r.P[i];if(!L.inTile(a.x,a.z,12))continue;const g=L.groundAt(a.x,a.z),l=D.deckTopsAt(a.x,a.z).map(t=>t.y);if(plant?.low&&Math.hypot(a.x-plant.low.x,a.z-plant.low.z)<3)l.push(g+3);for(const y of l){const c=y-1.4-g;if(y>g+1.2&&c<3)mark("a bridge too low",c<2?2:1,"a bridge leaves "+Math.max(0,c).toFixed(1)+" m of air over "+r.n,a.x,a.z,3,3-c)}}
for(const w of worst)say(...w);`;
