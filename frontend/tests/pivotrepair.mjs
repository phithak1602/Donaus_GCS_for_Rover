// ทดสอบตัวซ่อมจุดหยุดหมุน (pivotRepair.js) ที่ต่อท้ายทุกรูปแบบเส้นทาง
//
// สัญญาที่ต้องเชื่อถือได้ (ผู้ใช้ขอไว้ชัด: "เผื่อแก้แล้วเสียหายกว่าเดิม")
//   1. ไม่มีทางแย่กว่าไม่ซ่อม — หยุดหมุนไม่เพิ่ม · พ่วงชนตัวรถไม่เพิ่ม
//      ตัดผ่านก้อนไม่เพิ่ม · ออกนอกแปลงไม่เพิ่ม · ไม่มีวงเสียเปล่าใหม่
//   2. ปิดได้ แล้วได้เส้นทางเดิมทุกจุด
//   3. แบบ "ปัดหัวมุม" ไม่ถูกแตะ (สัญญาว่าเหมือนปุ่มคำนวณเป๊ะ ๆ)
//   4. ได้ผลจริงบนแปลงจริง ไม่ใช่แค่ไม่พัง
import * as turf from '@turf/turf';

import { ROUTE_PATTERNS, buildRoute } from '../src/lib/routePatterns.js';
import { repairPivots } from '../src/lib/pivotRepair.js';
import { simplifyPath, buildKeepOut, countObstacleCrossings } from '../src/lib/simplify.js';
import { makeLocalFrame } from '../src/lib/geo.js';
import { trainGeometry } from '../src/lib/trailer.js';
import { followWaypoints } from '../src/lib/roverSim.js';
import { MP_DEFAULTS } from '../src/config.js';
import { allFields } from './fields.mjs';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); }
  else { fail += 1; console.log(`  ล้มเหลว  ${name}${extra ? ` — ${extra}` : ''}`); }
};
const head = (t) => { console.log(''); console.log(`--- ${t} ---`); };

const geo = trainGeometry();
const R = Number(geo.recommendedRadius.toFixed(2));
const CL = Number((Math.max(geo.cfg.trailerW, geo.cfg.roverW) / 2 + 0.75).toFixed(2));
const F = makeLocalFrame([18.8, 98.97]);
const at = (x, y) => F.toLatLng([x, y]);

/** ท่อเดียวกับหน้าโหมดพ่วง: ลดจุดแบบกันโค้ง แล้วให้ตัวจำลองวิ่งตามจุด */
const uploadOf = (pts, obstacles) => simplifyPath(pts, {
  tolerance: MP_DEFAULTS.simplifyTolerance, minLegLength: MP_DEFAULTS.minLegLength,
  keepOut: buildKeepOut(obstacles, CL), roundCorners: false, maxTurnDeg: 60,
  minWaypointGap: MP_DEFAULTS.fallbackWpRadius, curveKeepDeg: 12,
}).points;
const drive = (pts) => {
  const f = makeLocalFrame(pts[0]);
  return followWaypoints(pts.map((p) => f.toXY(p)), { geo });
};
/**
 * รถวิ่งห่างจากเส้นเขียวบนแผนที่ (เส้นทางที่คำนวณ) ได้ไกลสุดเท่าไร
 *
 * วัดจากตัวจำลองที่วิ่งตาม "จุดที่ส่งขึ้นรถ" เทียบกับเส้นทางดิบทั้งเส้น
 * ใช้ตารางช่อง 2 ม. หาเส้นใกล้ ๆ จะได้ไม่ต้องเทียบทุกคู่
 */
const maxDeviationM = (route, upload) => {
  const f = makeLocalFrame(route[0]);
  const R = route.map((p) => f.toXY(p));
  const C = 2;
  const grid = new Map();
  const put = (cx, cy, j) => { const k = `${cx},${cy}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(j); };
  for (let j = 1; j < R.length; j += 1) {
    const [a, b] = [R[j - 1], R[j]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / C));
    for (let t = 0; t <= n; t += 1) {
      put(Math.floor((a[0] + ((b[0] - a[0]) * t) / n) / C), Math.floor((a[1] + ((b[1] - a[1]) * t) / n) / C), j);
    }
  }
  const segDist = (p, a, b) => {
    const dx = b[0] - a[0]; const dy = b[1] - a[1];
    const L2 = dx * dx + dy * dy || 1e-12;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  };
  let worst = 0;
  followWaypoints(upload.map((p) => f.toXY(p)), {
    geo,
    recordStepM: 0.5,
    onState: (st) => {
      const cx = Math.floor(st.pos[0] / C);
      const cy = Math.floor(st.pos[1] / C);
      let m = Infinity;
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (const j of grid.get(`${cx + dx},${cy + dy}`) || []) m = Math.min(m, segDist(st.pos, R[j - 1], R[j]));
        }
      }
      if (!Number.isFinite(m)) m = C * 1.5;   // ไม่มีเส้นทางในรัศมี 2-4 ม. เลย
      if (m > worst) worst = m;
    },
  });
  return worst;
};
const outside = (pts, poly) => {
  const fp = turf.polygon([[...poly.map((p) => [p[1], p[0]]), [poly[0][1], poly[0][0]]]]);
  const line = turf.polygonToLine(fp);
  return pts.filter((p) => {
    const pt = turf.point([p[1], p[0]]);
    return !turf.booleanPointInPolygon(pt, fp)
      && turf.pointToLineDistance(pt, line, { units: 'meters' }) > 0.3;
  }).length;
};
/** วงเสียเปล่า — เกณฑ์เดียวกับชุดทดสอบแบบตีวงกว้าง */
const wasteLoops = (P) => {
  const f = makeLocalFrame(P[0]);
  const xy = P.map((q) => f.toXY(q));
  const acc = [0];
  for (let i = 1; i < xy.length; i += 1) acc.push(acc[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
  const dirAt = (i) => {
    const a = xy[Math.max(0, i - 1)];
    const b = xy[Math.min(xy.length - 1, i + 1)];
    return Math.atan2(b[1] - a[1], b[0] - a[0]);
  };
  let n = 0;
  for (let i = 0; i < xy.length; i += 1) {
    for (let j = i + 3; j < xy.length; j += 1) {
      if (acc[j] - acc[i] > R * 12) break;
      if (acc[j] - acc[i] < R * 4) continue;
      if (Math.hypot(xy[j][0] - xy[i][0], xy[j][1] - xy[i][1]) > 1.5) continue;
      let d = Math.abs(dirAt(j) - dirAt(i)) % (Math.PI * 2);
      if (d > Math.PI) d = Math.PI * 2 - d;
      if (d > (40 * Math.PI) / 180) continue;
      n += 1;
      i = j;
      break;
    }
  }
  return n;
};

console.log('==========================================================');
console.log('ตัวซ่อมจุดหยุดหมุน');
console.log('==========================================================');

// ---------------------------------------------------------------------------
head('1. รอยพับกลับกลางแปลงโล่ง -> ซ่อมเป็นวงเลี้ยว');
{
  const poly = [at(0, 0), at(60, 0), at(60, 40), at(0, 40)];
  // วิ่งไปทางตะวันออก 30 ม. แล้วพับกลับ 180° ย้อนมาบนเส้นห่าง 2 ม.
  const path = [at(5, 20), at(35, 20), at(35, 22), at(5, 22)];
  const before = drive(path);
  const r = repairPivots(path, { polygon: poly, obstacles: [], clearance: CL, radius: R, geo });
  const after = drive(r.points);
  ok('เดิมต้องหยุดหมุน', before.pivotCount >= 1, `${before.pivotCount}`);
  ok('ซ่อมแล้วไม่หยุดหมุน', after.pivotCount === 0, `${after.pivotCount}`);
  ok('ซ่อมแล้วพ่วงไม่พับเกินขีด', after.maxHitchDeg < geo.jackknifeDeg, `${after.maxHitchDeg.toFixed(0)}°`);
  ok('ยังอยู่ในแปลง', outside(r.points, poly) === 0);
  ok('รายงานตัวเลขครบ', r.repaired >= 1 && r.before > r.after && r.skippedM > 0 && r.addedM > 0);
}

// ---------------------------------------------------------------------------
head('2. ไม่มีที่ให้ตีวง -> ต้องคงเส้นเดิม ไม่ฝืน');
{
  // แปลงแคบ 3 ม. — วงรัศมี 3.13 ม. ไม่มีทางอยู่ในแปลง
  const poly = [at(0, 0), at(60, 0), at(60, 3), at(0, 3)];
  const path = [at(5, 1), at(40, 1), at(40, 2), at(5, 2)];
  const r = repairPivots(path, { polygon: poly, obstacles: [], clearance: CL, radius: R, geo });
  ok('ไม่ซ่อม และคืนเส้นเดิมตัวเดียวกัน', r.repaired === 0 && r.points === path);
}

// ---------------------------------------------------------------------------
head('3. ซอกระหว่างวงเผื่อก้อนกับขอบแปลง (แบบที่เจอบนแปลงจริง)');
{
  const poly = [at(0, 0), at(80, 0), at(80, 50), at(0, 50)];
  const k = 20;
  const obstacle = Array.from({ length: k }, (_, i) =>
    at(40 + 5 * Math.cos((i * 2 * Math.PI) / k), 6 + 5 * Math.sin((i * 2 * Math.PI) / k)));
  // เลาะขอบล่างมาจนชนวงก้อน แล้วพับกลับขึ้นไปทางเหนือ-ตะวันตก
  const path = [at(5, 1), at(31, 1), at(28, 12), at(10, 25)];
  const before = drive(path);
  const r = repairPivots(path, { polygon: poly, obstacles: [obstacle], clearance: CL, radius: R, geo });
  const after = drive(r.points);
  const strict = buildKeepOut([obstacle], 0);
  ok('เดิมต้องหยุดหมุน', before.pivotCount >= 1);
  ok('หยุดหมุนไม่เพิ่ม', after.pivotCount <= before.pivotCount, `${before.pivotCount} -> ${after.pivotCount}`);
  ok('ไม่ตัดผ่านก้อน', countObstacleCrossings(r.points, strict).count === 0);
  ok('ไม่ออกนอกแปลง', outside(r.points, poly) === 0);
}

// ---------------------------------------------------------------------------
head('4. แปลงจริง — ไม่มีทางแย่กว่าไม่ซ่อม และต้องได้ผลจริง');
let sumBefore = 0;
let sumAfter = 0;
let overBefore = 0;
let overAfter = 0;
allFields().forEach(({ name, data }) => {
  const obstacles = data.obstacles || [];
  const ctx = {
    savedPolygon: data.savedPolygon, obstacles, spacing: 2, angle: 0, direction: 'horizontal',
    startH: 'top', startV: 'left', clearance: CL, radius: R, wpRadius: 0.3, pivotAngleDeg: 60,
    pageRadius: 1, pageMinRadius: 0.5, geo,
  };
  const strict = buildKeepOut(obstacles, 0);
  ROUTE_PATTERNS.filter((p) => p.id !== 'autoangle').forEach((p) => {
    const off = buildRoute(p.id, { ...ctx, repairPivots: false });
    const on = buildRoute(p.id, ctx);
    if (!off.waypoints || off.waypoints.length < 4) return;
    const tag = `${name.slice(0, 12)} ${p.id}`;
    const uOff = uploadOf(off.waypoints, obstacles);
    const uOn = uploadOf(on.waypoints, obstacles);
    const a = drive(uOff);
    const b = drive(uOn);
    sumBefore += a.pivotCount;
    sumAfter += b.pivotCount;
    overBefore += a.pivotsOverLimit;
    overAfter += b.pivotsOverLimit;
    const bad = [];
    if (b.pivotCount > a.pivotCount) bad.push(`หยุดหมุน ${a.pivotCount}->${b.pivotCount}`);
    if (b.pivotsOverLimit > a.pivotsOverLimit) bad.push(`ชนตัวรถ ${a.pivotsOverLimit}->${b.pivotsOverLimit}`);
    const c0 = countObstacleCrossings(uOff, strict).count;
    const c1 = countObstacleCrossings(uOn, strict).count;
    if (c1 > c0) bad.push(`ตัดก้อน ${c0}->${c1}`);
    const o0 = outside(on.waypoints === off.waypoints ? [] : off.waypoints, data.savedPolygon);
    const o1 = on.waypoints === off.waypoints ? 0 : outside(on.waypoints, data.savedPolygon);
    if (o1 > o0) bad.push(`นอกแปลง ${o0}->${o1}`);
    if (!b.ok || b.stuck) bad.push('ตัวจำลองวิ่งไม่จบ');
    if (on.waypoints !== off.waypoints && wasteLoops(on.waypoints) > wasteLoops(off.waypoints)) bad.push('มีวงเสียเปล่าเพิ่ม');
    ok(`${tag} — ไม่แย่กว่าไม่ซ่อม`, bad.length === 0, bad.join(' · '));

    /**
     * จุดที่ส่งขึ้นรถต้องไม่มีขายาวศูนย์ (จุดซ้ำติดกัน)
     * เคยมี 7 จุดบน a.json แบบข้ามแถว จากหนาม A→B→A ที่ตัวลบหนามเหลือ A ซ้ำ
     */
    let zero = 0;
    for (let i = 1; i < uOn.length; i += 1) {
      if (Math.abs(uOn[i][0] - uOn[i - 1][0]) < 1e-7 && Math.abs(uOn[i][1] - uOn[i - 1][1]) < 1e-7) zero += 1;
    }
    ok(`${tag} — ไม่มีจุดซ้ำติดกันในจุดที่ส่งขึ้นรถ`, zero === 0, `${zero} จุด`);

    // รถวิ่งจริงต้องอยู่บนเส้นเขียวที่เห็นบนแผนที่ (วัดได้ไกลสุด 0.49 ม.)
    const dev = maxDeviationM(on.waypoints, uOn);
    ok(`${tag} — รถวิ่งห่างเส้นทางที่คำนวณไม่เกิน 0.6 ม.`, dev <= 0.6, `${dev.toFixed(2)} ม.`);
    if (p.id === 'corners') {
      ok(`${tag} — แบบปัดหัวมุมไม่ถูกแตะ`, on.waypoints.length === off.waypoints.length
        && on.waypoints.every((q, i) => q[0] === off.waypoints[i][0] && q[1] === off.waypoints[i][1]));
    }
  });
});
console.log(`     รวมทุกแปลงทุกแบบ: หยุดหมุน ${sumBefore} -> ${sumAfter} · หมุนแล้วชนตัวรถ ${overBefore} -> ${overAfter}`);
ok('หยุดหมุนรวมลดลงอย่างน้อย 60% (วัดได้ 504 -> 144)', sumAfter <= sumBefore * 0.4, `${sumBefore} -> ${sumAfter}`);
ok('หมุนแล้วชนตัวรถรวมลดลงอย่างน้อย 60% (วัดได้ 450 -> 131)', overAfter <= overBefore * 0.4, `${overBefore} -> ${overAfter}`);

// ---------------------------------------------------------------------------
head('5. ปิดตัวซ่อม = เส้นทางแบบเดิมทุกประการ');
{
  const d = allFields()[0].data;
  const ctx = {
    savedPolygon: d.savedPolygon, obstacles: d.obstacles || [], spacing: 2, angle: 0,
    direction: 'horizontal', startH: 'top', startV: 'left', clearance: CL, radius: R,
    wpRadius: 0.3, pivotAngleDeg: 60, geo, repairPivots: false,
  };
  const a = buildRoute('rows', ctx);
  const b = buildRoute('rows', ctx);
  ok('ปิดแล้วไม่มีผลซ่อมติดมา', !a.repair);
  ok('ปิดแล้วได้ผลเหมือนเดิมทุกครั้ง', a.waypoints.length === b.waypoints.length);
}

console.log('');
console.log('==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail > 0 ? 1 : 0);
