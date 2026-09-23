// ==========================================
// เส้นทางต้องไม่หลุดออกนอกกรอบที่ผู้ใช้วาด
// ==========================================
//
// อาการที่เจอหน้างาน
// -----------------
// เมื่อสิ่งกีดขวางคร่อมขอบแปลง (วาดเลยขอบออกไป) เส้นทางบางรูปแบบจะวิ่งอ้อม
// ก้อนโดยออกไปนอกกรอบที่วาดไว้ วัดได้ไกลสุด 11.55 ม. จำนวน 36 จุด
//
// ทำไมถึงเกิด
// ----------
// ตัวเดินอ้อมสิ่งกีดขวาง (bug algorithm) เดินเลาะรอบก้อนอย่างเดียว
// ไม่รู้จักขอบเขตแปลงเลย มันจึงเลือก "ด้านที่สั้นกว่า" ซึ่งเมื่อก้อนคร่อมขอบ
// ด้านที่สั้นกว่าคือด้านนอกแปลง
//
// สามชั้นที่ป้องกันไว้
//   1. ตัวซ่อมเส้นทางเลือกทางที่อยู่ในกรอบก่อนเสมอ
//   2. clipToBoundary ดึงช่วงที่หลุดกลับเข้ามา โดยถือว่า "นอกแปลง" เป็นก้อนหนึ่ง
//   3. ตรวจว่าชนก้อนด้วยรูปก้อนจริง ไม่ใช่รูปที่ขยายระยะเผื่อแล้ว
//      (ไม่งั้นทางอ้อมที่เดินแนบขอบเผื่อจะถูกตีว่าชนเสมอ แล้วซ่อมไม่ได้สักช่วง)

import * as turf from '@turf/turf';

import { ROUTE_PATTERNS, buildRoute } from '../src/lib/routePatterns.js';
import { generatePath, clipToBoundary } from '../src/lib/pathPlanner.js';
import { makeLocalFrame, pathLengthM } from '../src/lib/geo.js';
import { trainGeometry } from '../src/lib/trailer.js';
import { readField } from './fields.mjs';

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); }
  else { fail += 1; console.log(`  ล้มเหลว  ${name} ${detail}`); }
};
const head = (s) => console.log(`\n--- ${s} ---`);

const F = makeLocalFrame([18.79, 98.98]);
const at = (x, y) => F.toLatLng([x, y]);
const rect = (x, y, w, h) => [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)];
const blob = (cx, cy, r, k = 16) => Array.from({ length: k }, (_, i) =>
  at(cx + r * Math.cos((i * 2 * Math.PI) / k), cy + r * Math.sin((i * 2 * Math.PI) / k)));
const ring = (c) => {
  const r = c.map((p) => [p[1], p[0]]);
  r.push(r[0]);
  return turf.polygon([r]);
};

/** จุดที่หลุดออกนอกกรอบ และหลุดไปไกลสุดกี่เมตร */
function outside(P, poly) {
  const fp = ring(poly);
  const line = turf.polygonToLine(fp);
  let n = 0;
  let worst = 0;
  (P || []).forEach((p) => {
    const pt = turf.point([p[1], p[0]]);
    if (!turf.booleanPointInPolygon(pt, fp)) {
      n += 1;
      worst = Math.max(worst, turf.pointToLineDistance(pt, line, { units: 'meters' }));
    }
  });
  return { n, worst };
}

const geo = trainGeometry();
const real = readField('a.json');

/**
 * ยอมให้เลยขอบได้เล็กน้อย
 *
 * กรอบที่ใช้ภายในถูกหดเข้ามา 5 ซม. และปลายแถวถูกสแนปให้อยู่บนขอบพอดี
 * จุดที่ห่างขอบระดับเซนติเมตรจึงเป็นเรื่องปกติ ไม่ใช่การวิ่งออกนอกพื้นที่
 * ที่ต้องจับคือระดับเมตร ซึ่งเกิดจากการเดินอ้อมก้อนที่คร่อมขอบ
 */
const TOL_M = 0.6;

const FIELDS = [
  { n: 'ก้อนคร่อมขอบล่าง', poly: rect(0, 0, 80, 60), obs: [blob(40, 2, 10)] },
  { n: 'ก้อนคร่อมมุม', poly: rect(0, 0, 80, 60), obs: [blob(2, 2, 12)] },
  { n: 'ก้อนคร่อมขอบข้าง', poly: rect(0, 0, 80, 60), obs: [blob(78, 30, 11)] },
  { n: 'ก้อนคร่อมสองด้าน', poly: rect(0, 0, 90, 70), obs: [blob(3, 35, 13), blob(88, 35, 13)] },
  { n: 'ก้อนอยู่นอกทั้งก้อน', poly: rect(0, 0, 80, 60), obs: [blob(95, 30, 8)] },
  { n: 'ก้อนคร่อมขอบ + ก้อนกลาง', poly: rect(0, 0, 90, 70), obs: [blob(45, 2, 11), blob(45, 45, 10)] },
];

console.log('==========================================================');
console.log('  เส้นทางต้องไม่หลุดออกนอกกรอบที่ผู้ใช้วาด');
console.log('==========================================================');

// ===========================================================================
head('1. ทุกรูปแบบในแผงลดจุดหยุดหมุน (ค่าของขบวนพ่วง)');
// ===========================================================================
{
  FIELDS.forEach((f) => {
    console.log(`\n     ${f.n}`);
    ROUTE_PATTERNS.forEach((p) => {
      const ctx = {
        savedPolygon: f.poly, obstacles: f.obs, spacing: 2, angle: 0,
        direction: 'horizontal', startH: 'top', startV: 'left',
        clearance: 1.5, radius: geo.recommendedRadius,
        wpRadius: 0.3, pivotAngleDeg: 60, pageRadius: 1.0, pageMinRadius: 0.5, geo,
      };
      let r;
      try { r = buildRoute(p.id, ctx); } catch (e) { r = null; }
      if (!r || !r.waypoints || r.waypoints.length < 4) {
        ok(`${f.n} / ${p.short}: สร้างเส้นทางได้`, false);
        return;
      }
      const o = outside(r.waypoints, f.poly);
      console.log(`       ${p.short.padEnd(14)}${String(r.waypoints.length).padStart(5)} จุด`
        + ` · หลุด ${String(o.n).padStart(3)} จุด ไกลสุด ${o.worst.toFixed(2)} ม.`
        + ` · ${Math.round(pathLengthM(r.waypoints))} ม.`);
      ok(`${f.n} / ${p.short}: ไม่หลุดออกนอกกรอบ`, o.worst <= TOL_M,
        `ไกลสุด ${o.worst.toFixed(2)} ม. (${o.n} จุด)`);
    });
  });
}

// ===========================================================================
head('2. ปุ่มคำนวณของทั้งสองหน้า');
// ===========================================================================
{
  const cases = [
    { n: 'หน้าวางแผนปกติ', clearance: 1.0, turnRadius: 0, cornerRadius: 1.0, cornerMinRadius: 0.5 },
    { n: 'หน้าโหมดพ่วง', clearance: 1.5, turnRadius: 0, cornerRadius: 0, cornerMinRadius: 0 },
    { n: 'โหมดกันหัวแปลง', clearance: 1.5, turnRadius: geo.recommendedRadius, cornerRadius: 0, cornerMinRadius: 0 },
  ];
  FIELDS.forEach((f) => {
    cases.forEach((c) => {
      const r = generatePath({
        savedPolygon: f.poly, savedLine: [], obstacles: f.obs,
        sweepSpacing: 2, sweepAngle: 0, sweepDirection: 'horizontal',
        sweepStartH: 'top', sweepStartV: 'left', obstacleClearance: c.clearance,
        turnRadius: c.turnRadius, cornerRadius: c.cornerRadius,
        cornerMinRadius: c.cornerMinRadius, pivotAngleDeg: 60, wpRadius: 0.3,
      });
      const o = outside(r.waypoints, f.poly);
      ok(`${f.n} / ${c.n}: ไม่หลุดออกนอกกรอบ`, o.worst <= TOL_M,
        `ไกลสุด ${o.worst.toFixed(2)} ม. (${o.n} จุด)`);
    });
  });
}

// ===========================================================================
head('3. แปลงจริง a.json ต้องไม่เสียหายจากการดึงกลับเข้ากรอบ');
// ===========================================================================
{
  /**
   * ตัวดึงกลับเข้ากรอบเคยตัดเส้นทางที่ถูกต้องทิ้งไปครึ่งหนึ่ง
   *
   * เพราะเทียบกับกรอบที่หดเข้ามา 5 ซม. แล้วปลายแถวทุกเส้นถูกนับว่าหลุด
   * (วัดได้: 171 -> 65 จุด · ระยะทาง 2294 -> 815 ม.)
   * จึงต้องมีข้อทดสอบยืนยันว่าแปลงที่ไม่มีปัญหาต้องไม่ถูกแตะเลย
   */
  const before = generatePath({
    savedPolygon: real.savedPolygon, savedLine: [], obstacles: real.obstacles,
    sweepSpacing: 2, sweepAngle: 0, sweepDirection: 'horizontal',
    sweepStartH: 'top', sweepStartV: 'left', obstacleClearance: 1.0,
    cornerRadius: 1.0, cornerMinRadius: 0.5, pivotAngleDeg: 60, wpRadius: 0.3,
  });
  const o = outside(before.waypoints, real.savedPolygon);
  console.log(`     a.json: ${before.waypoints.length} จุด · ${Math.round(pathLengthM(before.waypoints))} ม.`
    + ` · หลุด ${o.n} จุด · outside ${JSON.stringify(before.outside)}`);
  ok('a.json: ไม่หลุดออกนอกกรอบ', o.worst <= TOL_M, `ไกลสุด ${o.worst.toFixed(2)} ม.`);
  ok('a.json: ไม่มีช่วงไหนถูกตัดทิ้ง (แปลงนี้ไม่มีก้อนคร่อมขอบ)',
    before.outside.fixed === 0 && before.outside.left === 0,
    JSON.stringify(before.outside));
  ok('a.json: ยังเก็บพื้นที่ได้เท่าเดิม', pathLengthM(before.waypoints) > 1400,
    `${Math.round(pathLengthM(before.waypoints))} ม.`);
}

// ===========================================================================
head('4. clipToBoundary เองต้องไม่ทำลายเส้นทางที่ดีอยู่แล้ว');
// ===========================================================================
{
  const poly = rect(0, 0, 60, 40);
  const fp = ring(poly);
  // เส้นทางที่อยู่ในกรอบทั้งเส้น — ต้องไม่ถูกแตะเลย
  const good = [];
  for (let y = 2; y < 38; y += 2) {
    good.push(at(1, y));
    good.push(at(59, y));
  }
  const r1 = clipToBoundary(good, fp, fp, [], []);
  ok('เส้นทางที่อยู่ในกรอบทั้งเส้น -> ไม่ถูกแตะเลย',
    r1.points.length === good.length && r1.fixed === 0 && r1.leftOut === 0,
    `${good.length} -> ${r1.points.length}`);

  // ปลายแถวที่อยู่บนขอบพอดี — ต้องไม่ถูกตัดทิ้ง
  const onEdge = [at(0, 5), at(60, 5), at(60, 7), at(0, 7)];
  const r2 = clipToBoundary(onEdge, fp, fp, [], []);
  ok('ปลายแถวที่อยู่บนขอบพอดี -> ไม่ถูกตัดทิ้ง', r2.points.length === onEdge.length,
    `${onEdge.length} -> ${r2.points.length}`);

  // ช่วงที่หลุดออกไปจริง ๆ โดยไม่มีก้อนขวาง -> ต่อตรงข้ามไปได้
  const leaks = [at(10, 10), at(70, 20), at(75, 22), at(30, 30)];
  const r3 = clipToBoundary(leaks, fp, fp, [], []);
  ok('ช่วงที่หลุดออกไปจริง -> ถูกดึงกลับหรือตัดออก',
    outside(r3.points, poly).worst <= TOL_M, JSON.stringify({ fixed: r3.fixed, left: r3.leftOut }));

  // ไม่ส่งอะไรมาเลยต้องไม่ระเบิด
  ok('ข้อมูลว่าง -> ไม่ระเบิด',
    clipToBoundary([], fp, fp, [], []).points.length === 0
    && clipToBoundary(null, fp, fp, [], []).points.length === 0
    && clipToBoundary(good, null, null, [], []).points.length === good.length);
}

console.log('\n==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail ? 1 : 0);
