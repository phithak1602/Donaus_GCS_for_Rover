// ตรวจเร็ว: นับ "ขา" ที่ตัดผ่านสิ่งกีดขวาง (ไม่ต้องสุ่มจุดตามเส้น -> เร็วกว่ามาก)
import * as turf from '@turf/turf';
import { generatePath } from '../src/lib/pathPlanner.js';
import { simplifyPath, buildKeepOut } from '../src/lib/simplify.js';
const ROUNDS=Number(process.argv[2])||200;
let seed=Number(process.argv[3])||31337;
const rnd=()=>{seed=(seed*1664525+1013904223)%4294967296;return seed/4294967296;};
const between=(a,b)=>a+rnd()*(b-a), pick=a=>a[Math.floor(rnd()*a.length)];
const BASE=[18.81,98.955], offset=(x,y)=>[BASE[0]+y/110946,BASE[1]+x/105000];
const mkPoly=(cx,cy,r,n)=>{const p=[];for(let i=0;i<n;i++){const a=(i/n)*Math.PI*2+between(-0.15,0.15);const rr=r*between(0.65,1);p.push(offset(cx+Math.cos(a)*rr,cy+Math.sin(a)*rr));}return p;};
const closeRing=c=>{const r=[...c],f=r[0],l=r[r.length-1];if(Math.abs(f[0]-l[0])>1e-9||Math.abs(f[1]-l[1])>1e-9)r.push(f);return r.map(p=>[p[1],p[0]]);};
function badLegs(pts,polys){
  if(pts.length<2||!polys.length)return 0;
  const idx=polys.map(p=>({p,bb:turf.bbox(p)}));
  let bad=0;
  for(let i=0;i<pts.length-1;i++){
    const a=[pts[i][1],pts[i][0]],b=[pts[i+1][1],pts[i+1][0]];
    const mnx=Math.min(a[0],b[0]),mxx=Math.max(a[0],b[0]),mny=Math.min(a[1],b[1]),mxy=Math.max(a[1],b[1]);
    for(const{p,bb}of idx){
      if(mxx<bb[0]||mnx>bb[2]||mxy<bb[1]||mny>bb[3])continue;
      const mid=turf.point([(a[0]+b[0])/2,(a[1]+b[1])/2]);
      if(turf.booleanPointInPolygon(mid,p)||turf.lineIntersect(turf.lineString([a,b]),p).features.length>0){bad++;break;}
    }
  }
  return bad;
}
let rawBad=0,simBad=0,ok=0,maxMs=0;
const failed=[];
for(let round=1;round<=ROUNDS;round++){
  const cfg={fieldRadius:between(20,160),vertices:Math.floor(between(3,9)),obstacleCount:Math.floor(between(0,6)),
    sweepSpacing:between(0.8,6),sweepAngle:Math.floor(between(0,180)),sweepDirection:pick(['horizontal','vertical']),
    sweepStartH:pick(['top','bottom']),sweepStartV:pick(['left','right']),tolerance:between(0.05,0.4),minLegLength:between(0.4,2.5)};
  const P=mkPoly(0,0,cfg.fieldRadius,cfg.vertices); const obs=[];
  for(let i=0;i<cfg.obstacleCount;i++){const r=cfg.fieldRadius*between(0.04,0.18);const d=cfg.fieldRadius*between(0,0.5);const a=between(0,Math.PI*2);
    obs.push(mkPoly(Math.cos(a)*d,Math.sin(a)*d,r,Math.floor(between(3,10))));}
  const t=Date.now();
  let g,s;
  try{ g=generatePath({savedLine:[],savedPolygon:P,obstacles:obs,...cfg});
    if(g.waypoints.length<3)continue;
    s=simplifyPath(g.waypoints,{tolerance:cfg.tolerance,minLegLength:cfg.minLegLength,keepOut:buildKeepOut(obs,0.3)});
  }catch(e){failed.push(`รอบ ${round}: throw ${e.message}`);continue;}
  maxMs=Math.max(maxMs,Date.now()-t); ok++;
  const polys=obs.map(o=>turf.polygon([closeRing(o)]));
  const br=badLegs(g.waypoints,polys), bs=badLegs(s.points,polys);
  if(br>0){rawBad++;failed.push(`รอบ ${round}: เส้นทางดิบมี ${br} ขาทะลุ`);}
  if(bs>0){simBad++;failed.push(`รอบ ${round}: หลังลดจุดมี ${bs} ขาทะลุ`);}
}
console.log(`seed ${process.argv[3]||31337}: สำเร็จ ${ok}/${ROUNDS} | เส้นทางดิบทะลุ ${rawBad} รอบ | หลังลดจุดทะลุ ${simBad} รอบ | ช้าสุด ${maxMs}ms`);
failed.slice(0,6).forEach(f=>console.log('   ',f));
process.exit(rawBad+simBad+failed.filter(f=>f.includes('throw')).length?1:0);
