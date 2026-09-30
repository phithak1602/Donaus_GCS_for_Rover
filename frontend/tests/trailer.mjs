// ตรวจโมดูลขบวนรถ+พ่วง (lib/trailer.js)
//
// รันตรง ๆ ด้วย node ได้เลย ไม่ต้อง bundle เพราะ trailer.js กับ geo.js
// เป็นฟังก์ชันบริสุทธิ์ที่ไม่พึ่ง turf หรือ React
//
//   node tests/trailer.mjs
//
// สิ่งที่ตรวจ
//   1. เรขาคณิตพื้นฐาน (จุดในรูป / เส้นตัดกัน / รูปซ้อนกัน)
//   2. ตัวเลขรูปทรงขบวน เทียบกับที่คำนวณมือไว้
//   3. ★ สูตรปิด vs ตัวจำลอง — ขับวนกลมจริงแล้วต้องได้มุมพับตรงกับสูตร
//   4. รายงานสภาวะชั่วครู่ตอนเข้าโค้ง (สูตรปิดมองไม่เห็น)
//   5. รายงานผลกับแปลงงานจริงในเครื่อง

import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  TRAILER_DEFAULTS, trainGeometry,
  steadyHitchAngleDeg, minTurnRadius, offTracking,
  runTrain, checkTrainCollisions, analyzeCorners, sweptOutline,
  pointInPoly, segIntersect, polysIntersect, polyInsidePoly, bodyRect, trailerWheels,
} from '../src/lib/trailer.js';
import { distanceM, makeLocalFrame } from '../src/lib/geo.js';
import { allFields } from './fields.mjs';

/** ตัวตรวจแบบเดิม: นับ "ขา" ที่เส้นกึ่งกลางตัดผ่านสิ่งกีดขวาง
 *
 * เขียนซ้ำที่นี่ด้วยตรรกะเดียวกับ simplify.countObstacleCrossings()
 * เพื่อเทียบกับตัวตรวจใหม่แบบขาต่อขาได้ตรง ๆ โดยไม่ต้องดึง turf เข้ามา
 */
function centerlineLegs(points, obstacles) {
  if (!points || points.length < 2 || !obstacles?.length) return 0;
  const frame = makeLocalFrame(points[0]);
  const xy = points.map((p) => frame.toXY(p));
  const polys = obstacles.filter((o) => o && o.length >= 3).map((o) => o.map((p) => frame.toXY(p)));
  let n = 0;
  for (let i = 0; i < xy.length - 1; i++) {
    const a = xy[i];
    const b = xy[i + 1];
    for (const poly of polys) {
      let hit = pointInPoly([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], poly);
      for (let j = 0; j < poly.length && !hit; j++) {
        hit = segIntersect(a, b, poly[j], poly[(j + 1) % poly.length]);
      }
      if (hit) { n += 1; break; }
    }
  }
  return n;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MISSIONS = path.resolve(HERE, '../../backend/missions');

let pass = 0;
const fails = [];

const ok = (name, cond, extra = '') => {
  if (cond) pass++;
  else fails.push(`${name}${extra ? ' — ' + extra : ''}`);
};
const near = (name, got, want, tol) =>
  ok(name, Math.abs(got - want) <= tol, `ได้ ${got} คาดว่า ${want} (คลาด ${Math.abs(got - want).toFixed(4)} > ${tol})`);

const f2 = (n) => (Number.isFinite(n) ? n.toFixed(2) : '—');
const f1 = (n) => (Number.isFinite(n) ? n.toFixed(1) : '—');

// ===========================================================================
console.log('\n=== 1. เรขาคณิตพื้นฐาน ===');
// ===========================================================================
const sq = [[0, 0], [4, 0], [4, 4], [0, 4]];
ok('จุดในสี่เหลี่ยม', pointInPoly([2, 2], sq));
ok('จุดนอกสี่เหลี่ยม', !pointInPoly([5, 2], sq));
ok('เส้นตัดกัน', segIntersect([0, 0], [4, 4], [0, 4], [4, 0]));
ok('เส้นไม่ตัดกัน', !segIntersect([0, 0], [1, 1], [3, 3], [4, 4]));
ok('รูปซ้อนกัน', polysIntersect(sq, [[2, 2], [6, 2], [6, 6], [2, 6]]));
ok('รูปไม่ซ้อนกัน', !polysIntersect(sq, [[9, 9], [10, 9], [10, 10], [9, 10]]));
ok('รูปเล็กอยู่ในรูปใหญ่ = ซ้อนกัน', polysIntersect([[1, 1], [2, 1], [2, 2], [1, 2]], sq));
ok('รูปเล็กอยู่ในรูปใหญ่ทั้งดุ้น', polyInsidePoly([[1, 1], [2, 1], [2, 2], [1, 2]], sq));
ok('รูปโผล่ออกนอก', !polyInsidePoly([[3, 3], [5, 3], [5, 5], [3, 5]], sq));

// รูปเว้า (ตัว L) — เคสที่ SAT ใช้ไม่ได้ ต้องใช้ตัวตรวจทั่วไป
const L = [[0, 0], [6, 0], [6, 2], [2, 2], [2, 6], [0, 6]];
ok('จุดในซอกของรูปเว้า = อยู่นอก', !pointInPoly([4, 4], L));
ok('จุดในเนื้อของรูปเว้า', pointInPoly([1, 4], L));
ok('รูปในซอกเว้า ไม่นับว่าชน', !polysIntersect([[3, 3], [5, 3], [5, 5], [3, 5]], L));

const r = bodyRect([0, 0], [1, 0], 2, 1, 0.5);
near('bodyRect หน้า-ซ้าย x', r[0][0], 2, 1e-9);
near('bodyRect หน้า-ซ้าย y', r[0][1], 0.5, 1e-9);
near('bodyRect หลัง-ขวา x', r[2][0], -1, 1e-9);
near('bodyRect หลัง-ขวา y', r[2][1], -0.5, 1e-9);

// ===========================================================================
console.log('=== 2. รูปทรงขบวนจากค่าที่วัดมาจริง ===');
// ===========================================================================
const geo = trainGeometry();
const C = TRAILER_DEFAULTS;

near('RTK -> ท้ายรถ', geo.rtkToRear, 0.50, 1e-9);
near('คานลากยื่นพ้นท้ายรถ', geo.hitchBeyondRover, 0.30, 1e-9);
near('เพลาพ่วง -> หน้าพ่วง', geo.axleToFront, 1.55, 1e-9);
near('หน้าพ่วงเทียบจุดต่อ (ติดลบ = ล้ำหน้า)', geo.trailerFrontFromHitch, -0.15, 1e-9);
near('ช่องว่างท้ายรถ-หน้าพ่วง ตอนตรง', geo.gapStraight, 0.15, 1e-9);
near('RTK -> ท้ายพ่วง', geo.trainLength, 2.25, 1e-9);
near('หน้ารถ -> ท้ายพ่วง', geo.totalLength, 2.95, 1e-9);
near('ระยะวิ่งเลยปลายแถว', geo.overrun, 2.25, 1e-9);
ok('ระยะเอื้อมครอบคลุมทั้งขบวน', geo.reach >= geo.trainLength, `reach=${f2(geo.reach)}`);

console.log(`   มุมพับที่วัดจากรถจริง      = ${f1(geo.measuredJackknifeDeg)}°`);
console.log(`   มุมพับที่คำนวณจากแปลน      = ${f1(geo.geometricJackknifeDeg)}°  (ต่างกันเพราะอยู่คนละระดับความสูง)`);
console.log(`   มุมพับที่ยอมให้ใช้จริง      = ${f1(geo.practicalGammaDeg)}°`);
console.log(`   รัศมีต่ำสุดสัมบูรณ์        = ${f2(geo.absMinRadius)} ม.`);
console.log(`   รัศมีที่แนะนำ              = ${f2(geo.recommendedRadius)} ม.`);
console.log(`   ระยะห่างแถวที่แนะนำ        = ${f2(geo.rowSpacing)} ม.`);
console.log(`   ต้องเว้นแถวตอนกลับหัวแถว   = ${geo.skipRows} แถว`);
console.log(`   แถบขอบที่ต้องกันไว้        = ${f2(geo.headland)} ม.`);
geo.warnings.forEach((w) => console.log(`   ! ${w}`));

// ตรึงค่าไว้กันการถอยหลัง — ถ้าตัวเลขนี้เปลี่ยน แปลว่ามีอะไรในโมเดลเปลี่ยนไป
near('ค่าที่วัดจากรถจริงถูกใช้เป็นหลัก', geo.jackknifeDeg, 80, 0.01);
near('ค่าที่คำนวณจากแปลนยังเก็บไว้เทียบได้', geo.geometricJackknifeDeg, 16.1, 0.1);
ok('ระบบเตือนว่าค่าที่วัดกับที่คำนวณต่างกันมาก',
  geo.warnings.some((w) => w.includes('คนละระดับความสูง')), geo.warnings.join(' | '));
ok('เพดานมุมพับตอนใช้งานคุมไว้ที่ 40°', Math.abs(geo.practicalGammaDeg - 40) < 0.01, `${geo.practicalGammaDeg}`);
ok('รัศมีที่แนะนำอยู่ในระยะที่ใช้งานได้จริง',
  geo.recommendedRadius > 2 && geo.recommendedRadius < 4, f2(geo.recommendedRadius));

// ถ้ายังไม่ได้วัดจากรถจริง ต้องเตือนและกลับไปใช้ค่าที่คำนวณ
{
  const noMeasure = trainGeometry({ measuredJackknifeDeg: null });
  near('ไม่ได้วัดจริง -> ใช้ค่าที่คำนวณจากแปลน', noMeasure.jackknifeDeg, 16.1, 0.1);
  ok('ไม่ได้วัดจริง -> เตือนให้ไปวัด',
    noMeasure.warnings.some((w) => w.includes('ยังไม่ได้ใส่มุมพับที่วัด')));
}

// ตรวจว่าที่มุมชน พ่วงกับรถแตะกันจริง และก่อนหน้านั้นยังไม่แตะ
{
  const g = geo.geometricJackknifeDeg;
  const at = (deg) => {
    const rtkToRear = C.roverL - C.rtkFromFront;
    const hb = C.hitchBack - rtkToRear;
    const rear = -hb;
    const rover = [[rear - C.roverL, C.roverW / 2], [rear, C.roverW / 2], [rear, -C.roverW / 2], [rear - C.roverL, -C.roverW / 2]];
    const uF = C.drawbar - (C.trailerL - C.axleToRear);
    const uR = C.drawbar + C.axleToRear;
    const rad = (deg * Math.PI) / 180;
    const cg = Math.cos(rad); const sg = Math.sin(rad);
    const pt = (u, w) => [u * cg - w * sg, u * sg + w * cg];
    const tw = C.trailerW / 2;
    return polysIntersect([pt(uF, tw), pt(uF, -tw), pt(uR, -tw), pt(uR, tw)], rover);
  };
  ok('ต่ำกว่ามุมชนตามแปลน 0.2° ยังไม่ชน', !at(g - 0.2));
  ok('เกินมุมชนตามแปลน 0.2° ชนแล้ว', at(g + 0.2));
}

// ===========================================================================
console.log('=== 3. สูตรปิด vs ตัวจำลอง (ขับวนกลมจริง) ===');
// ===========================================================================
//
// นี่คือการตรวจที่สำคัญที่สุดของไฟล์นี้
// ถ้าสองอย่างนี้ไม่ตรงกัน แปลว่ามีอันหนึ่งผิด และเราจะไม่รู้ว่าอันไหน

/** สร้างเส้นทางวงกลมบนระนาบ XY */
function circleXY(radius, turns = 3, stepDeg = 1) {
  const pts = [];
  const n = Math.round((360 * turns) / stepDeg);
  for (let i = 0; i <= n; i++) {
    const a = (i * stepDeg * Math.PI) / 180;
    pts.push([radius * Math.cos(a), radius * Math.sin(a)]);
  }
  return pts;
}

/** ขับวนกลมจนเข้าสภาวะคงตัว คืนมุมพับกับรัศมีที่เพลาพ่วงวิ่ง */
function driveCircle(R, stepDeg) {
  let hitch = 0;
  let axle = 0;
  runTrain(circleXY(R, 3, stepDeg), geo, {
    step: 0.05,
    onStep: (st) => {
      hitch = Math.abs(st.hitchDeg);
      axle = Math.hypot(st.axle[0], st.axle[1]);
    },
  });
  return { hitch, axle };
}

// เส้นทางที่ป้อนให้ตัวจำลองเป็น "รูปหลายเหลี่ยม" ที่ประกบวงกลม ไม่ใช่วงกลมจริง
// จึงมีค่าคลาดเชิงตัวเลขคงเหลืออยู่เสมอ ต้องพิสูจน์ว่ามันลู่เข้าหาศูนย์
// ไม่ใช่ตั้งค่าเผื่อให้ผ่าน ๆ ไป
console.log('   ก) การลู่เข้า: ลดขนาดขั้นครึ่งหนึ่ง ค่าคลาดต้องลดครึ่งหนึ่ง (R=5)');
{
  const target = steadyHitchAngleDeg(5, C.drawbar, C.hitchBack);
  const errs = [];
  for (const sd of [1, 0.5, 0.25, 0.125]) {
    const e = Math.abs(driveCircle(5, sd).hitch - target);
    errs.push(e);
    console.log(`      ขั้น ${String(sd).padStart(5)}° -> คลาด ${e.toFixed(4)}°`);
  }
  for (let i = 1; i < errs.length; i++) {
    const ratio = errs[i - 1] / errs[i];
    ok(`ลดขั้นครึ่งหนึ่งแล้วคลาดลดครึ่งหนึ่ง (รอบ ${i})`, ratio > 1.8 && ratio < 2.2, `อัตราส่วน ${ratio.toFixed(2)}`);
  }
  ok('ค่าคลาดที่ขั้นละเอียดสุดเล็กมาก', errs[errs.length - 1] < 0.12, `${errs[errs.length - 1].toFixed(4)}°`);
}

console.log('   ข) เทียบทีละรัศมี (ขั้น 0.1°)');
console.log('       R (ม.) | สูตรปิด | ตัวจำลอง | ต่าง  | กินเข้าใน');
console.log('      --------+---------+----------+-------+----------');
for (const R of [3.5, 4, 5, 6, 8, 12, 20]) {
  const formula = steadyHitchAngleDeg(R, C.drawbar, C.hitchBack);
  const { hitch, axle } = driveCircle(R, 0.1);
  const cut = R - axle;                          // กินเข้าในที่วัดจากการจำลอง
  const cutFormula = offTracking(R, C.drawbar, C.hitchBack);
  console.log(
    `       ${R.toString().padStart(6)} | ${formula.toFixed(2).padStart(6)}° | ` +
    `${hitch.toFixed(2).padStart(7)}° | ${Math.abs(hitch - formula).toFixed(3).padStart(5)} | ` +
    `${cut.toFixed(3)} ม. (สูตร ${cutFormula.toFixed(3)})`
  );
  near(`มุมพับที่ R=${R} สูตรตรงกับจำลอง`, hitch, formula, 0.12);
  near(`กินเข้าในที่ R=${R} สูตรตรงกับจำลอง`, cut, cutFormula, 0.01);
}

near('minTurnRadius ผกผันถูกต้อง',
  steadyHitchAngleDeg(minTurnRadius(C.drawbar, 30, C.hitchBack), C.drawbar, C.hitchBack), 30, 0.01);
near('absMinRadius ให้มุมพับเท่ามุมชนพอดี',
  steadyHitchAngleDeg(geo.absMinRadius, C.drawbar, C.hitchBack), geo.jackknifeDeg, 0.05);

// เทียบกับสูตรตำราที่ละเลยคานยื่นท้าย เพื่อให้เห็นว่าต่างกันแค่ไหน
{
  const naive = (Math.asin(C.drawbar / 3.5) * 180) / Math.PI;
  const real = steadyHitchAngleDeg(3.5, C.drawbar, C.hitchBack);
  console.log(`   สูตรตำรา asin(L/R) ที่ R=3.5 ให้ ${naive.toFixed(1)}° แต่ของจริง ${real.toFixed(1)}° (ต่ำกว่าความจริง ${(real - naive).toFixed(1)}°)`);
  ok('คานยื่นท้ายทำให้มุมพับมากขึ้นจริง', real > naive + 5);
}

// ===========================================================================
console.log('=== 4. สภาวะชั่วครู่ตอนเข้าโค้ง (สิ่งที่สูตรปิดมองไม่เห็น) ===');
// ===========================================================================
//
// เข้าโค้งจากทางตรง มุมพับจะ "พุ่งเกิน" ค่าคงตัวชั่วขณะหนึ่ง
// ต้องรู้ค่านี้ ไม่งั้นจะเลือกรัศมีโดยดูแต่สภาวะคงตัวแล้วชนตอนเข้าโค้งจริง

function straightArcStraight(R, sweepDeg = 180, straight = 15, stepDeg = 0.5) {
  const pts = [[-straight, 0]];
  for (let d = 0; d <= sweepDeg; d += stepDeg) {
    const a = (d * Math.PI) / 180;
    pts.push([R * Math.sin(a), R - R * Math.cos(a)]);   // เริ่มที่ (0,0) วิ่งไปทาง +x แล้วเลี้ยวซ้าย
  }
  const a = (sweepDeg * Math.PI) / 180;
  const end = [R * Math.sin(a), R - R * Math.cos(a)];
  pts.push([end[0] + Math.cos(a) * straight, end[1] + Math.sin(a) * straight]);
  return pts;
}

console.log('    R (ม.) | คงตัว  | สูงสุดจริง | พุ่งเกิน | เผื่อถึงจุดชน');
console.log('   --------+--------+------------+----------+---------------');
const radiusRows = [];
for (const R of [3.5, 4.0, 4.5, 5.0, 6.0, 7.0]) {
  const steady = steadyHitchAngleDeg(R, C.drawbar, C.hitchBack);
  const res = runTrain(straightArcStraight(R), geo, { step: 0.05 });
  const peak = res.maxHitchDeg;
  const margin = geo.jackknifeDeg - peak;
  radiusRows.push({ R, steady, peak, margin });
  const flag = margin < 0 ? ' ชน!' : margin < 8 ? ' เสี่ยง' : ' ok';
  console.log(
    `    ${R.toFixed(1).padStart(6)} | ${steady.toFixed(1).padStart(5)}° | ` +
    `${peak.toFixed(1).padStart(9)}° | ${(peak - steady).toFixed(1).padStart(7)}° | ` +
    `${margin.toFixed(1).padStart(6)}°${flag}`
  );
}
ok('เข้าโค้งแล้วมุมพับพุ่งเกินค่าคงตัวจริง', radiusRows.every((r) => r.peak >= r.steady - 0.01));
ok('การพุ่งเกินเล็กแต่ไม่เป็นศูนย์', radiusRows.every((r) => r.peak - r.steady > 0.1 && r.peak - r.steady < 3));
const safeR = radiusRows.find((r) => r.margin >= 10);
console.log(`   -> รัศมีต่ำสุดที่เผื่อถึงจุดชนได้ 10° คือ ${safeR ? f1(safeR.R) + ' ม.' : 'มากกว่า 7 ม. (รูปทรงปัจจุบันแคบเกินไป)'}`);

// ===========================================================================
console.log('\n=== 5. เลือกรัศมีวงเลี้ยว (มุมชนจากรถจริง 80°) ===');
// ===========================================================================
{
  console.log('     R (ม.) | มุมพับ | เผื่อถึงจุดชน | พ่วงกินเข้าใน | แถบขอบ | เว้นแถว');
  console.log('    --------+--------+---------------+---------------+--------+---------');
  const rows5 = [];
  for (const R of [2.5, 3.0, 3.2, 3.5, 4.0, 5.0, 6.0]) {
    const g = trainGeometry({ turnRadius: R });
    const gamma = g.hitchAngleAtPlan;
    rows5.push({ R, gamma });
    const flag = gamma > C.maxOperatingGammaDeg ? ' เกินเพดาน' : '';
    console.log(
      `    ${R.toFixed(1).padStart(6)}  | ${gamma.toFixed(1).padStart(5)}° | ` +
      `${(geo.jackknifeDeg - gamma).toFixed(1).padStart(12)}° | ` +
      `${(g.offTrackingAtPlan.toFixed(3) + ' ม.').padStart(13)} | ` +
      `${(f2(g.headland) + ' ม.').padStart(6)} | ${String(g.skipRows).padStart(6)}${flag}`
    );
  }
  console.log(`    -> รัศมีที่ระบบแนะนำ: ${f2(geo.recommendedRadius)} ม. ` +
    `(มุมพับ ${f1(C.maxOperatingGammaDeg)}° = เพดานตอนใช้งาน เผื่อถึงจุดชนอีก ${f1(geo.jackknifeDeg - C.maxOperatingGammaDeg)}°)`);

  ok('รัศมียิ่งใหญ่ มุมพับยิ่งน้อย', rows5.every((r, i) => i === 0 || r.gamma < rows5[i - 1].gamma));
  ok('ที่รัศมีแนะนำ มุมพับไม่เกินเพดาน',
    trainGeometry({ turnRadius: geo.recommendedRadius }).hitchAngleAtPlan <= C.maxOperatingGammaDeg + 0.01);
  ok('ทุกรัศมีในตารางยังห่างจุดชนอย่างน้อย 20°',
    rows5.every((r) => geo.jackknifeDeg - r.gamma > 20));
}

// ===========================================================================
console.log('\n=== 6. วิเคราะห์มุมของเส้นทาง ===');
// ===========================================================================
{
  // เส้นทางรูปตัว U ระยะห่างแถว 1.35 ม. — แบบที่ระบบเดิมสร้าง
  const base = [18.81, 98.955];
  const off = (dx, dy) => [base[0] + dy / 110946, base[1] + dx / 105000];
  const u = [off(0, 0), off(50, 0), off(50, 1.35), off(0, 1.35)];
  const a = analyzeCorners(u, { radius: 3.5, pivotAngleDeg: 60 });
  ok('จับมุม 90 องศาได้', a.corners === 2 && a.maxTurnDeg > 89 && a.maxTurnDeg < 91, `corners=${a.corners} max=${f1(a.maxTurnDeg)}`);
  ok('รู้ว่าเป็นมุมที่ต้อง pivot', a.pivotCorners === 2);
  ok('รู้ว่าใส่ส่วนโค้ง R=3.5 ไม่ได้ (ขา 1.35 ม. สั้นเกิน)', a.unfilletable === 2, `unfilletable=${a.unfilletable}`);

  const straight = [off(0, 0), off(50, 0), off(100, 0)];
  const b = analyzeCorners(straight, { radius: 3.5 });
  ok('เส้นตรงไม่มีมุมที่มีปัญหา', b.unfilletable === 0 && b.pivotCorners === 0);
}

// ===========================================================================
console.log('=== 7. ตรวจการชนด้วยรูปร่างจริง ===');
// ===========================================================================
{
  const base = [18.81, 98.955];
  const off = (dx, dy) => [base[0] + dy / 110946, base[1] + dx / 105000];
  const boxAt = (cx, cy, w, h) => [off(cx - w / 2, cy - h / 2), off(cx + w / 2, cy - h / 2), off(cx + w / 2, cy + h / 2), off(cx - w / 2, cy + h / 2)];

  // วิ่งตรงผ่านสิ่งกีดขวางที่อยู่ห่างจากเส้นกึ่งกลาง 0.9 ม.
  // เส้นกึ่งกลางไม่ชน แต่ขบวนกว้าง 1.5 ม. (ครึ่ง = 0.75) + สิ่งกีดขวางกว้าง 1 ม. (ครึ่ง = 0.5) -> ชน
  const pathA = [off(0, 0), off(40, 0)];
  const obsSide = [boxAt(20, 0.9, 1, 1)];
  const rA = checkTrainCollisions(pathA, geo, { obstacles: obsSide, step: 0.2 });
  ok('จับได้ว่าขบวนกว้างเบียดสิ่งกีดขวางที่เส้นกึ่งกลางเฉียดไป', rA.obstacleHits > 0, `hits=${rA.obstacleHits}`);

  // สิ่งกีดขวางเดียวกันแต่ห่าง 3 ม. -> ต้องไม่ชน
  const rB = checkTrainCollisions(pathA, geo, { obstacles: [boxAt(20, 3.0, 1, 1)], step: 0.2 });
  ok('สิ่งกีดขวางที่อยู่ไกลพอ ไม่นับว่าชน', rB.obstacleHits === 0, `hits=${rB.obstacleHits}`);

  // ไม่มีสิ่งกีดขวาง วิ่งตรง -> มุมพับต้องเป็นศูนย์
  const rC = checkTrainCollisions(pathA, geo, { obstacles: [], step: 0.2 });
  ok('วิ่งตรงแล้วพ่วงไม่พับ', rC.maxHitchDeg < 0.01 && rC.jackknifeSteps === 0, `max=${rC.maxHitchDeg}`);

  // หมุนกลับตัว 180 องศาอยู่กับที่ -> ต้องจับได้ว่าพ่วงพับ
  const pivot = [off(0, 0), off(20, 0), off(20, 1.35), off(0, 1.35)];
  const rD = checkTrainCollisions(pivot, geo, { obstacles: [], step: 0.2 });
  ok('จับได้ว่าเส้นทางแบบเดิมทำให้พ่วงพับ', rD.jackknifeSteps > 0, `jackknife steps=${rD.jackknifeSteps}, max=${f1(rD.maxHitchDeg)}°`);
  console.log(`   เส้นทางกลับหัวแถวแบบเดิม: มุมพับสูงสุด ${f1(rD.maxHitchDeg)}° (ขีดจำกัด ${f1(geo.jackknifeDeg)}°)`);

  // ออกนอกขอบเขต
  // ขอบเขตต้องยาวคลุมทั้งขบวนด้วย ไม่ใช่แค่ช่วงที่บอร์ด RTK วิ่ง
  // (ตอนเริ่มต้น ท้ายพ่วงอยู่หลังจุดเริ่ม 2.25 ม.)
  const bound = boxAt(20, 0, 54, 2.0);   // ทางเดินกว้าง 2 ม. แต่ขบวนกว้าง 1.5 ม. -> เข้าได้พอดี
  const rE = checkTrainCollisions(pathA, geo, { obstacles: [], boundary: bound, step: 0.2 });
  const narrow = boxAt(20, 0, 54, 1.2);  // แคบกว่าขบวน -> ต้องออกนอก
  const rF = checkTrainCollisions(pathA, geo, { obstacles: [], boundary: narrow, step: 0.2 });
  ok('ทางกว้างพอ ไม่แจ้งว่าออกนอกขอบเขต', rE.boundaryHits === 0, `hits=${rE.boundaryHits}`);
  ok('ทางแคบกว่าขบวน แจ้งว่าออกนอกขอบเขต', rF.boundaryHits > 0, `hits=${rF.boundaryHits}`);

  const outline = sweptOutline(pathA, geo, { step: 0.5, maxFootprints: 20 });
  ok('sweptOutline คืนเส้นทางเพลาพ่วง', outline.axlePath.length > 10);
  ok('sweptOutline จำกัดจำนวนรูปขบวนได้', outline.footprints.length <= 21, `${outline.footprints.length}`);
  ok('รูปขบวนมีมุมครบ 4 มุม', outline.footprints[0].trailer.length === 4);
  {
    const fp = outline.footprints[0].trailer;
    near('ความกว้างของรูปพ่วงตรงกับที่ตั้งไว้', distanceM(fp[0], fp[1]), C.trailerW, 0.02);
    near('ความยาวของรูปพ่วงตรงกับที่ตั้งไว้', distanceM(fp[0], fp[3]), C.trailerL, 0.02);
    const rv = outline.footprints[0].rover;
    near('ความกว้างของรูปรถตรงกับที่ตั้งไว้', distanceM(rv[0], rv[1]), C.roverW, 0.02);
    near('ความยาวของรูปรถตรงกับที่ตั้งไว้', distanceM(rv[0], rv[3]), C.roverL, 0.02);
  }
}

// ===========================================================================
console.log('\n=== 8. แปลงงานจริงในเครื่อง ===');
// ===========================================================================
console.log('   (เส้นทางเหล่านี้สร้างด้วยระบบเดิมที่ยังไม่รู้จักพ่วง)\n');

let files = [];
try {
  files = allFields().map((f) => f.name);
} catch (e) {
  console.log(`   อ่านโฟลเดอร์ ${MISSIONS} ไม่ได้: ${e.message}`);
}

const rows = [];
for (const file of files) {
  let data;
  try {
    data = (allFields().find((f) => f.name === file) || {}).data;
  } catch (e) {
    continue;
  }
  const wps = data.generatedWaypoints || [];
  if (wps.length < 3) continue;

  const t0 = Date.now();
  const corners = analyzeCorners(wps, { radius: C.turnRadius, pivotAngleDeg: 60 });
  const hit = checkTrainCollisions(wps, geo, {
    obstacles: data.obstacles || [],
    boundary: (data.savedPolygon || []).length >= 3 ? data.savedPolygon : null,
    step: 0.3,
    maxTurnDeg: 5,
    maxReports: 5,
  });
  rows.push({
    name: file.replace(/\.json$/, ''),
    wps: wps.length,
    legs: wps.length - 1,
    pivot: corners.pivotCorners,
    unfil: corners.unfilletable,
    old: centerlineLegs(wps, data.obstacles || []),
    obs: hit.obstacleLegs,
    bnd: hit.boundaryLegs,
    jack: hit.jackknifeLegs,
    maxHitch: hit.maxHitchDeg,
    ms: Date.now() - t0,
  });
}

const pad = (s, n) => String(s).padEnd(n);
const padL = (s, n) => String(s).padStart(n);
console.log('   ทุกตัวเลขนับเป็น "ขา" ของเส้นทาง เทียบกันได้ตรง ๆ\n');
console.log(`   ${pad('แปลง', 28)} ${padL('ขา', 5)} ${padL('pivot', 6)} ${padL('โค้งไม่ลง', 9)} ${padL('พ่วงพับ', 8)} | ${padL('ตรวจเดิม', 8)} ${padL('ตรวจใหม่', 8)} ${padL('ออกนอก', 7)}`);
console.log(`   ${'-'.repeat(28)} ${'-'.repeat(5)} ${'-'.repeat(6)} ${'-'.repeat(9)} ${'-'.repeat(8)} + ${'-'.repeat(8)} ${'-'.repeat(8)} ${'-'.repeat(7)}`);
for (const r of rows) {
  console.log(`   ${pad(r.name.slice(0, 28), 28)} ${padL(r.legs, 5)} ${padL(r.pivot, 6)} ${padL(r.unfil, 9)} ${padL(r.jack, 8)} | ${padL(r.old, 8)} ${padL(r.obs, 8)} ${padL(r.bnd, 7)}`);
}

if (rows.length) {
  const tot = rows.reduce((a, r) => ({
    wps: a.wps + r.wps, legs: a.legs + r.legs, pivot: a.pivot + r.pivot, unfil: a.unfil + r.unfil,
    old: a.old + r.old, obs: a.obs + r.obs, bnd: a.bnd + r.bnd, jack: a.jack + r.jack,
  }), { wps: 0, legs: 0, pivot: 0, unfil: 0, old: 0, obs: 0, bnd: 0, jack: 0 });
  console.log(`\n   รวม ${rows.length} แปลง / ${tot.wps} จุด / ${tot.legs} ขา`);
  console.log(`     มุมที่ต้องหยุดหมุนอยู่กับที่ (pivot)          : ${tot.pivot} มุม`);
  console.log(`     มุมที่ใส่ส่วนโค้ง ${f2(C.turnRadius)} ม. ลงไปไม่ได้          : ${tot.unfil} มุม`);
  console.log(`     ขาที่พ่วงพับเกินขีดจำกัด                    : ${tot.jack} ขา`);
  console.log(`     ขาที่ชนสิ่งกีดขวาง — ตัวตรวจเดิม (เส้นกึ่งกลาง) : ${tot.old} ขา`);
  console.log(`     ขาที่ชนสิ่งกีดขวาง — ตัวตรวจใหม่ (ทั้งขบวน)     : ${tot.obs} ขา`);
  console.log(`     ขาที่ขบวนออกนอกขอบเขต                       : ${tot.bnd} ขา`);
  ok('ตัวตรวจใหม่เห็นการชนมากกว่าตัวตรวจเดิมเสมอ',
    rows.every((r) => r.obs >= r.old), rows.filter((r) => r.obs < r.old).map((r) => r.name).join(', '));
  ok('ตัวตรวจใหม่จับการชนที่ตัวตรวจเดิมมองไม่เห็น', tot.obs > tot.old, `เดิม ${tot.old} ใหม่ ${tot.obs}`);
  ok('แปลงจริงประมวลผลได้ครบทุกแปลง', rows.length >= 5, `ได้ ${rows.length}`);
  ok('ตรวจพบว่าเส้นทางเดิมใช้กับพ่วงไม่ได้ (ตามที่คาด)', tot.pivot > 0 && tot.jack > 0);
  ok('ตรวจแปลงใหญ่สุดเสร็จในเวลาที่ยอมรับได้', Math.max(...rows.map((r) => r.ms)) < 1000,
    `ช้าสุด ${Math.max(...rows.map((r) => r.ms))} ms`);

  // ข้อมูลสำหรับวาดบนแผนที่ต้องไม่ระเบิด ไม่งั้นเบราว์เซอร์ค้างตอนเปิดหน้า
  const biggest = files
    .map((f) => (allFields().find((x) => x.name === f) || {}).data || null)
    .filter((d) => d && (d.generatedWaypoints || []).length > 1000)
    .sort((a, b) => b.generatedWaypoints.length - a.generatedWaypoints.length)[0];
  if (biggest) {
    const t = Date.now();
    const o = sweptOutline(biggest.generatedWaypoints, geo, { step: 0.5, maxFootprints: 200, maxTracePoints: 4000 });
    const ms = Date.now() - t;
    console.log(`\n   ข้อมูลวาดแผนที่ของแปลงใหญ่สุด (${biggest.generatedWaypoints.length} จุด): ` +
      `ร่องรอย ${o.axlePath.length} จุด · รูปขบวน ${o.footprints.length} รูป · ${ms} ms`);
    ok('ร่องรอยถูกจำกัดจำนวนจุด', o.axlePath.length <= 4200, `${o.axlePath.length}`);
    ok('รูปขบวนถูกจำกัดจำนวน', o.footprints.length <= 210, `${o.footprints.length}`);
    ok('สร้างข้อมูลวาดแผนที่ทันใจ', ms < 1500, `${ms} ms`);
  }
}

// ===========================================================================
// ★ ล้อพ่วงสองข้าง — ใช้วาดร่องรอยตอนจำลอง
// ===========================================================================
console.log('\n--- ตำแหน่งล้อพ่วง ---');
{
  const W = 1.5;
  const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;

  // หันไปทางตะวันออก (ψ = 0) ล้อต้องอยู่เหนือ-ใต้ของเพลา ห่างข้างละครึ่งความกว้าง
  {
    const w = trailerWheels([10, 20], 0, W);
    ok('หันตะวันออก — ล้อซ้ายอยู่ทางเหนือ',
      near(w.left[0], 10) && near(w.left[1], 20 + W / 2), JSON.stringify(w.left));
    ok('หันตะวันออก — ล้อขวาอยู่ทางใต้',
      near(w.right[0], 10) && near(w.right[1], 20 - W / 2), JSON.stringify(w.right));
  }
  // หันไปทางเหนือ (ψ = 90°) ล้อต้องอยู่ตะวันตก-ตะวันออก
  {
    const w = trailerWheels([0, 0], Math.PI / 2, W);
    ok('หันเหนือ — ล้อซ้ายอยู่ทางตะวันตก', near(w.left[0], -W / 2, 1e-12) && near(w.left[1], 0, 1e-12));
    ok('หันเหนือ — ล้อขวาอยู่ทางตะวันออก', near(w.right[0], W / 2, 1e-12) && near(w.right[1], 0, 1e-12));
  }
  // ระยะระหว่างล้อต้องเท่าความกว้างพ่วงเสมอ ไม่ว่าหันทางไหน
  {
    let worst = 0;
    for (let d = 0; d < 360; d += 7) {
      const w = trailerWheels([3, -4], (d * Math.PI) / 180, W);
      worst = Math.max(worst, Math.abs(Math.hypot(w.left[0] - w.right[0], w.left[1] - w.right[1]) - W));
    }
    ok('ระยะระหว่างล้อ = ความกว้างพ่วง ทุกทิศ', worst < 1e-9, `คลาดสูงสุด ${worst.toExponential(1)}`);
  }
  // ล้อต้องตรงกับมุมของตัวถังพ่วงที่แนวเพลาพอดี (ใช้แกนตั้งฉากชุดเดียวกัน)
  {
    const psi = 0.7;
    const u = [Math.cos(psi), Math.sin(psi)];
    const rect = bodyRect([5, 5], u, 0, 0, W / 2);   // สี่เหลี่ยมแบนที่แนวเพลา
    const w = trailerWheels([5, 5], psi, W);
    ok('ล้อตรงกับริมตัวถังพ่วงที่แนวเพลา',
      near(rect[0][0], w.left[0], 1e-9) && near(rect[0][1], w.left[1], 1e-9)
      && near(rect[1][0], w.right[0], 1e-9) && near(rect[1][1], w.right[1], 1e-9));
  }
  ok('ความกว้าง 0 = ล้อทับกันที่เพลา', (() => {
    const w = trailerWheels([1, 2], 1.1, 0);
    return near(w.left[0], 1) && near(w.left[1], 2) && near(w.right[0], 1) && near(w.right[1], 2);
  })());
}

console.log('\n--- ล้อด้านในตัดเข้าโค้ง (off-tracking) ---');
{
  // ขับเป็นรูปตัวยู แล้วดูว่าตอนกลับตัว ล้อด้านในเข้าใกล้ศูนย์กลางโค้งกว่าเพลา
  const geo = trainGeometry();
  const W = geo.cfg.trailerW;
  const R = 4;
  const path = [];
  for (let x = -30; x <= 0; x += 0.5) path.push([x, R]);
  for (let a = 90; a >= -90; a -= 3) {
    path.push([R * Math.cos((a * Math.PI) / 180), R * Math.sin((a * Math.PI) / 180)]);
  }
  for (let x = 0; x >= -30; x -= 0.5) path.push([x, -R]);

  let minAxle = Infinity;
  let minWheel = Infinity;
  let maxWheel = 0;
  runTrain(path, geo, {
    step: 0.25,
    maxTurnDeg: 5,
    onStep: (st) => {
      // วัดเฉพาะตอนอยู่ในโค้ง — ช่วงเส้นตรงยาว 30 ม. อยู่ห่างศูนย์กลางมาก
      // ถ้ารวมเข้ามาด้วย ตัวเลข "กวาดออกไกลสุด" จะกลายเป็นความยาวเส้นตรง
      // แล้วเกณฑ์จะผ่านง่ายเกินจริงจนตรวจอะไรไม่ได้เลย
      if (st.axle[0] < -1) return;
      const w = trailerWheels(st.axle, st.psi, W);
      const d = (q) => Math.hypot(q[0], q[1]);
      minAxle = Math.min(minAxle, d(st.axle));
      minWheel = Math.min(minWheel, d(w.left), d(w.right));
      maxWheel = Math.max(maxWheel, d(w.left), d(w.right));
    },
  });
  console.log(`     ในโค้ง: เพลาเข้าใกล้ศูนย์กลางสุด ${minAxle.toFixed(2)} ม. · `
    + `ล้อเข้าใกล้สุด ${minWheel.toFixed(2)} ม. · ล้อกวาดออกไกลสุด ${maxWheel.toFixed(2)} ม.`);
  // ล้อด้านในต้องตัดเข้าลึกกว่าเพลาราวครึ่งความกว้างพ่วง
  ok('ล้อด้านในตัดเข้าลึกกว่าเพลาประมาณครึ่งความกว้างพ่วง',
    Math.abs((minAxle - minWheel) - W / 2) < 0.15,
    `ลึกกว่า ${(minAxle - minWheel).toFixed(2)} ม. · ครึ่งความกว้าง ${(W / 2).toFixed(2)} ม.`);
  ok('ล้อด้านนอกกวาดออกกว้างกว่ารัศมีเส้นทาง', maxWheel > R + 0.2,
    `${maxWheel.toFixed(2)} ม. vs รัศมีเส้นทาง ${R} ม.`);
  ok('แถบที่ล้อกินในโค้งกว้างไม่น้อยกว่าความกว้างพ่วง', maxWheel - minWheel >= W - 1e-6,
    `กิน ${(maxWheel - minWheel).toFixed(2)} ม. · พ่วงกว้าง ${W} ม.`);
}

console.log('\n--- ล้อทับสิ่งกีดขวาง ---');
{
  // ก้อนวางไว้ "ข้างใน" โค้ง ตรงที่เพลายังไม่ทับแต่ล้อด้านในทับ
  const geo = trainGeometry();
  const W = geo.cfg.trailerW;
  const R = 5;
  const path = [];
  for (let x = -25; x <= 0; x += 0.5) path.push([x, R]);
  for (let a = 90; a >= -90; a -= 3) {
    path.push([R * Math.cos((a * Math.PI) / 180), R * Math.sin((a * Math.PI) / 180)]);
  }
  for (let x = 0; x >= -25; x -= 0.5) path.push([x, -R]);

  const box = (cx, cy, r) => [[cx - r, cy - r], [cx + r, cy - r], [cx + r, cy + r], [cx - r, cy + r]];
  const count = (obs) => {
    let axleHit = 0;
    let wheelHit = 0;
    runTrain(path, geo, {
      step: 0.25,
      maxTurnDeg: 5,
      onStep: (st) => {
        const w = trailerWheels(st.axle, st.psi, W);
        if (pointInPoly(st.axle, obs)) axleHit += 1;
        if (pointInPoly(w.left, obs) || pointInPoly(w.right, obs)) wheelHit += 1;
      },
    });
    return { axleHit, wheelHit };
  };

  // ก้อนเล็กชิดด้านในโค้ง — เพลาผ่านไปได้ แต่ล้อด้านในเฉี่ยว
  const inner = count(box(R - W / 2 - 0.2, 0, 0.5));
  console.log(`     ก้อนด้านในโค้ง: เพลาทับ ${inner.axleHit} ก้าว · ล้อทับ ${inner.wheelHit} ก้าว`);
  ok('ก้อนที่ล้อด้านในเฉี่ยว ต้องจับได้ แม้เพลาไม่ทับ',
    inner.wheelHit > 0 && inner.wheelHit > inner.axleHit,
    `เพลา ${inner.axleHit} · ล้อ ${inner.wheelHit}`);

  // ก้อนไกลจากเส้นทาง ต้องไม่แจ้งอะไรเลย
  const far = count(box(0, 40, 2));
  ok('ก้อนที่อยู่ไกล ต้องไม่นับว่าโดน', far.wheelHit === 0 && far.axleHit === 0,
    `เพลา ${far.axleHit} · ล้อ ${far.wheelHit}`);
}


// ===========================================================================
console.log('\n=== 11. จุดเตือนบนแผนที่ต้องเป็นของจริง (drive: board) ===');
// ===========================================================================
//
// อาการที่ผู้ใช้เจอ: "บางจุดไม่ได้มีปัญหาอะไร แต่ขึ้นจุดสีแดง"
//
// ที่มา: ตัวตรวจเดิมเดินด้วยแบบจำลองกรณีเลวร้ายสุด ซึ่ง "หมุนอยู่กับที่ทุก waypoint"
// รวมจุดที่บอร์ดวิ่งผ่านเฉย ๆ  ทุกการหมุนปลอมทำให้มุมพับพุ่งขึ้นชั่วขณะ
// แล้วถูกนับว่าพ่วงพับ ทั้งที่ของจริงไม่เกิด (วัดกับแปลงจริง: 192 -> 22 ก้าว)
{
  const gg = trainGeometry();
  const F2 = makeLocalFrame([18.8, 98.97]);
  const at2 = (x, y) => F2.toLatLng([x, y]);

  // ---- เส้นทางที่ขบวนวิ่งได้สบาย: กลับหัวแถวด้วยโค้งรัศมีที่แนะนำ ----
  const RR = gg.recommendedRadius;
  const smooth = [at2(0, 0), at2(25, 0)];
  const steps2 = Math.ceil((Math.PI * RR) / 0.5);
  for (let i = 1; i <= steps2; i += 1) {
    const a = -Math.PI / 2 + (Math.PI * i) / steps2;
    smooth.push(at2(25 + RR * Math.cos(a), RR + RR * Math.sin(a)));
  }
  smooth.push(at2(0, 2 * RR));

  const worst = checkTrainCollisions(smooth, gg, { obstacles: [], step: 0.3 });
  const board = checkTrainCollisions(smooth, gg, { obstacles: [], step: 0.3, drive: 'board' });
  console.log(`     โค้งที่ขบวนวิ่งไหว: แบบเดิมเตือน ${worst.jackknifeLegs} ช่วง`
    + ` · วิ่งจริง ${board.jackknifeLegs} ช่วง`
    + ` (มุมพับ ${f1(worst.maxHitchDeg)}° -> ${f1(board.maxHitchDeg)}°)`);
  ok('โค้งที่ขบวนวิ่งไหว ต้องไม่มีจุดเตือนเลย',
    board.jackknifeLegs === 0 && board.hitPoints.length === 0,
    `${board.jackknifeLegs} ช่วง · ${board.hitPoints.length} จุด`);
  ok('แบบเดิมเตือนเกินจริงกว่าเสมอ', worst.maxHitchDeg >= board.maxHitchDeg,
    `${f1(worst.maxHitchDeg)} vs ${f1(board.maxHitchDeg)}`);

  // ---- เส้นทางที่พับจริง: หักฉาก 90° ซึ่งบอร์ดต้องหยุดหมุน ----
  const sharp = [at2(0, 0), at2(20, 0), at2(20, 20)];
  const sharpBoard = checkTrainCollisions(sharp, gg, { obstacles: [], step: 0.3, drive: 'board' });
  ok('มุมฉากที่พ่วงพับจริง ต้องยังเตือน (ไม่ใช่เงียบไปเลย)',
    sharpBoard.jackknifeLegs > 0 && sharpBoard.hitPoints.length > 0,
    `${sharpBoard.jackknifeLegs} ช่วง · ${sharpBoard.hitPoints.length} จุด`);
  ok('จุดเตือนบอกได้ว่าเป็นเรื่องอะไร',
    sharpBoard.hitPoints.every((h) => h.kind && h.latlng && h.detail));

  // ---- จุดเตือนต้องเป็นหนึ่งจุดต่อหนึ่งช่วง ไม่ใช่จุดละก้าว ----
  const spread = sharpBoard.hitPoints.filter((h) => h.kind === 'jackknife');
  let tooClose = 0;
  for (let i = 1; i < spread.length; i += 1) {
    if (distanceM(spread[i - 1].latlng, spread[i].latlng) < 2.5) tooClose += 1;
  }
  console.log(`     มุมฉาก 90°: จุดเตือนพ่วงพับ ${spread.length} จุด · ซ้อนกันเอง ${tooClose} จุด`);
  ok('ไม่มีจุดเตือนซ้อนกันเป็นพรืด', tooClose === 0, `${tooClose} จุด`);

  // ---- ชนสิ่งกีดขวางจริง ต้องยังจับได้ ----
  const blocked = [at2(0, 0), at2(30, 0)];
  const rock = [at2(15, -1), at2(17, -1), at2(17, 1), at2(15, 1)];
  const hitRes = checkTrainCollisions(blocked, gg, { obstacles: [rock], step: 0.3, drive: 'board' });
  ok('ก้อนขวางกลางเส้นทาง ต้องยังจับได้', hitRes.obstacleLegs > 0, `${hitRes.obstacleLegs} ช่วง`);
  const farRock = [at2(15, 30), at2(17, 30), at2(17, 32), at2(15, 32)];
  ok('ก้อนที่อยู่ไกล ต้องไม่เตือน',
    checkTrainCollisions(blocked, gg, { obstacles: [farRock], step: 0.3, drive: 'board' }).obstacleLegs === 0);
}

// ===========================================================================
console.log('\n=== 12. ต่อสายเข้าหน้าโหมดพ่วง ===');
// ===========================================================================
{
  const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');
  const cfgSrc = strip(readFileSync(path.resolve(HERE, '../src/hooks/useTrailerConfig.js'), 'utf8'));
  ok('ตัวตรวจของหน้าโหมดพ่วงใช้การวิ่งจริง', /drive: 'board'/.test(cfgSrc));
  ok('ส่งค่านำทางของบอร์ดเข้าไปด้วย', /nav: nav \|\| undefined/.test(cfgSrc));
  const pageSrc = strip(readFileSync(path.resolve(HERE, '../src/pages/TrailerPlannerPage.jsx'), 'utf8'));
  ok('หน้าโหมดพ่วงส่งค่านำทางให้ตัวตรวจ', /useTrailerConfig\(/.test(pageSrc) && /boardNav/.test(pageSrc));
  ok('จุดเตือนแยกสีตามเรื่อง', /pt\.kind === 'boundary'/.test(pageSrc));
}

// ===========================================================================
console.log(`\n${'='.repeat(70)}`);
console.log(`ผ่าน ${pass} / ล้มเหลว ${fails.length}`);
fails.forEach((f) => console.log('   ✗ ' + f));
console.log('='.repeat(70) + '\n');
process.exit(fails.length ? 1 : 0);
