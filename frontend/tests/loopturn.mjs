// ==========================================
// รูปแบบ "ใช้เส้นทางเดิม ตีวงกลับกว้าง" (Ω-turn)
// ==========================================
//
// ทำไมต้องมี
// ---------
// แบบ "ปัดแค่หัวมุม" ปัดมุมโดยกินเข้าด้านในเท่านั้น ทำได้ก็ต่อเมื่อที่ตรง
// หัวแถวกว้างพอ  ขบวนพ่วงต้องใช้รัศมี 3.13 ม. แต่หัวแถวกว้างเท่าระยะห่างแถว
// (2 ม.) จึงปัดไม่ได้เลยสักมุม แล้วรถต้องหยุดหมุนทุกหัวแถว
//
//      แปลง 110x70 ระยะห่าง 2 ม. รัศมีขบวน 3.13 ม.
//          ปัดแค่หัวมุม     หยุดหมุน 68 จุด · พ่วงพับ 850 ม.
//          ตีวงกลับกว้าง   หยุดหมุน  4 จุด · พ่วงพับ  50 ม.
//
// กติกาที่ผู้ใช้กำหนด
//   · วงทับเส้นทางแถวอื่นได้ (รถวิ่งซ้ำรอยเดิมไม่เป็นไร)
//   · ห้ามหลุดออกนอกกรอบพื้นที่ที่วาดเด็ดขาด
//   · ห้ามชนสิ่งกีดขวาง
//   · แนวแถวและลำดับการเดินเหมือนเดิม
//
// และต้องไม่แย่กว่าแบบเดิมในทุกกรณี — แปลงที่ไม่มีที่ให้บานออกต้องถอยไปใช้
// แบบปัดหัวมุมแทน ไม่ใช่ตีวงได้ครึ่ง ๆ กลาง ๆ แล้วผลรวมแย่ลง

import * as turf from '@turf/turf';

import { ROUTE_PATTERNS, buildRoute } from '../src/lib/routePatterns.js';
import { simplifyPath, buildKeepOut, countObstacleCrossings } from '../src/lib/simplify.js';
import { makeLocalFrame, pathLengthM, bearingDeg, angleDiff } from '../src/lib/geo.js';
import { trainGeometry, checkTrainCollisions } from '../src/lib/trailer.js';
import { MP_DEFAULTS } from '../src/config.js';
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
const blob = (cx, cy, r, k = 18) => Array.from({ length: k }, (_, i) =>
  at(cx + r * Math.cos((i * 2 * Math.PI) / k), cy + r * Math.sin((i * 2 * Math.PI) / k)));
const ring = (c) => {
  const r = c.map((p) => [p[1], p[0]]);
  r.push(r[0]);
  return turf.polygon([r]);
};
const turnAt = (P, i) =>
  Math.abs(angleDiff(bearingDeg(P[i - 1], P[i]), bearingDeg(P[i], P[i + 1])));

const geo = trainGeometry();
const R = geo.recommendedRadius;
const CL = 1.5;
const real = readField('a.json');

const ctxFor = (poly, obs, extra = {}) => ({
  savedPolygon: poly, obstacles: obs, spacing: 2, angle: 0, direction: 'horizontal',
  startH: 'top', startV: 'left', clearance: CL, radius: R,
  wpRadius: 0.3, pivotAngleDeg: 60, geo, ...extra,
});

/** วัดเส้นทางแบบเดียวกับที่ส่งขึ้นรถ */
function measure(waypoints, poly, obs) {
  const P = simplifyPath(waypoints, {
    tolerance: MP_DEFAULTS.simplifyTolerance,
    minLegLength: MP_DEFAULTS.minLegLength,
    keepOut: buildKeepOut(obs, CL),
    roundCorners: false,
    maxTurnDeg: 60,
    minWaypointGap: 0.3,
    curveKeepDeg: 12,
  }).points;
  let sharp = 0;
  let mx = 0;
  for (let i = 1; i < P.length - 1; i += 1) {
    const t = turnAt(P, i);
    if (t > 60) sharp += 1;
    mx = Math.max(mx, t);
  }
  const fp = ring(poly);
  const line = turf.polygonToLine(fp);
  let outside = 0;
  let worstOut = 0;
  P.forEach((p) => {
    const pt = turf.point([p[1], p[0]]);
    if (!turf.booleanPointInPolygon(pt, fp)) {
      outside += 1;
      worstOut = Math.max(worstOut, turf.pointToLineDistance(pt, line, { units: 'meters' }));
    }
  });
  const c = checkTrainCollisions(waypoints, geo, { obstacles: obs, step: 0.5 });
  return {
    n: P.length,
    sharp,
    mx,
    outside,
    worstOut,
    jackM: c.jackknifeSteps * 0.5,
    hitM: c.obstacleHits * 0.5,
    cross: countObstacleCrossings(P, buildKeepOut(obs, 0)).count,
    lenM: pathLengthM(P),
  };
}

console.log('==========================================================');
console.log('  ใช้เส้นทางเดิม ตีวงกลับกว้าง (Ω-turn)');
console.log('==========================================================');

// ===========================================================================
head('1. มีรูปแบบนี้อยู่ในแผงจริง');
// ===========================================================================
{
  const p = ROUTE_PATTERNS.find((x) => x.id === 'loopturn');
  ok('มีรูปแบบ loopturn ในรายการ', !!p);
  ok('ปัดหัวมุมเองแล้ว ไม่ให้ตัวปัดร่วมมาแตะซ้ำ', p && p.selfRounded === true);
  ok('มีชื่อและคำอธิบายครบ', p && !!p.name && !!p.blurb && !!p.good);
}

// ===========================================================================
head('2. แปลงที่มีที่พอ — ต้องดีกว่าแบบปัดหัวมุมอย่างชัดเจน');
// ===========================================================================
console.log('     แปลง            รูปแบบ      จุด หยุดหมุน พ่วงพับ(ม.)');
{
  const CASES = [
    { n: '110x70 โล่ง', poly: rect(0, 0, 110, 70), obs: [] },
    { n: '80x80 ก้อนกลาง', poly: rect(0, 0, 80, 80), obs: [blob(40, 40, 10)] },
  ];
  CASES.forEach((c) => {
    // เทียบกับแบบปัดหัวมุมที่ตั้งค่าด้วยรัศมีขบวนพ่วง ซึ่งเป็นการใช้งานจริง
    const a = measure(
      buildRoute('corners', ctxFor(c.poly, c.obs, { pageRadius: R, pageMinRadius: R })).waypoints,
      c.poly, c.obs
    );
    const b = measure(buildRoute('loopturn', ctxFor(c.poly, c.obs)).waypoints, c.poly, c.obs);
    console.log(`     ${c.n.padEnd(16)}ปัดหัวมุม${String(a.n).padStart(6)}${String(a.sharp).padStart(8)}${a.jackM.toFixed(0).padStart(11)}`);
    console.log(`     ${''.padEnd(16)}ตีวงกว้าง${String(b.n).padStart(6)}${String(b.sharp).padStart(8)}${b.jackM.toFixed(0).padStart(11)}`);

    ok(`${c.n}: จุดหยุดหมุนลดลงอย่างน้อยครึ่งหนึ่ง`, b.sharp <= a.sharp * 0.5,
      `${a.sharp} -> ${b.sharp}`);
    ok(`${c.n}: พ่วงพับลดลงอย่างน้อยครึ่งหนึ่ง`, b.jackM <= a.jackM * 0.5,
      `${a.jackM.toFixed(0)} -> ${b.jackM.toFixed(0)} ม.`);
  });
}

// ===========================================================================
head('3. กติกาที่ห้ามละเมิด');
// ===========================================================================
{
  const CASES = [
    { n: '110x70 โล่ง', poly: rect(0, 0, 110, 70), obs: [] },
    { n: '80x80 ก้อนกลาง', poly: rect(0, 0, 80, 80), obs: [blob(40, 40, 10)] },
    { n: '100x70 สามก้อน', poly: rect(0, 0, 100, 70),
      obs: [blob(25, 35, 8), blob(55, 20, 7), blob(80, 50, 9)] },
    { n: 'a.json (33 ก้อน)', poly: real.savedPolygon, obs: real.obstacles },
  ];
  CASES.forEach((c) => {
    const m = measure(buildRoute('loopturn', ctxFor(c.poly, c.obs)).waypoints, c.poly, c.obs);
    // เผื่อ 0.6 ม. เหมือนชุดทดสอบขอบเขต — กรอบภายในถูกหดไว้ 5 ซม.
    ok(`${c.n}: ไม่หลุดออกนอกกรอบพื้นที่`, m.worstOut <= 0.6,
      `${m.outside} จุด ไกลสุด ${m.worstOut.toFixed(2)} ม.`);
    ok(`${c.n}: ไม่ตัดผ่านสิ่งกีดขวาง`, m.cross === 0, `${m.cross} ช่วง`);
  });
}

// ===========================================================================
head('4. แปลงจริงที่มีก้อนเยอะ — ต้องดีขึ้น ไม่ใช่เหมือนเดิม');
// ===========================================================================
{
  /**
   * a.json มี 33 ก้อน รอยต่อ 62 จุด แต่เป็น "หัวแถวกลับตัว" จริงแค่ 23 จุด
   * ที่เหลือเป็นมุมหักตอนอ้อมก้อน ซึ่งตัววงกลับ Ω รับไม่ได้
   *
   * รอบแรกจึงตีวงลงได้แค่ 1 จุด แล้วถอยไปใช้แบบปัดหัวมุม ผลออกมา
   * "เหมือนแบบปัดหัวมุมเป๊ะ ๆ" ซึ่งผู้ใช้เจอเองแล้วรายงานเข้ามา
   *
   * แก้ด้วยเส้นทาง Dubins ที่ต่อสองท่าใด ๆ ก็ได้โดยไม่หักเกินรัศมี
   *      ก่อนแก้  ตีวง  1/62 จุด · หยุดหมุน 45 จุด · พ่วงพับ 627 ม. (= ปัดหัวมุม)
   *      หลังแก้  ตีวง 48/62 จุด · หยุดหมุน 17 จุด · พ่วงพับ 330 ม.
   */
  const c = { poly: real.savedPolygon, obs: real.obstacles };
  const a = measure(
    buildRoute('corners', ctxFor(c.poly, c.obs, { pageRadius: R, pageMinRadius: R })).waypoints,
    c.poly, c.obs
  );
  const r = buildRoute('loopturn', ctxFor(c.poly, c.obs));
  const b = measure(r.waypoints, c.poly, c.obs);
  console.log(`     a.json: ปัดหัวมุม ${a.sharp} จุด/${a.jackM.toFixed(0)} ม.`
    + ` · ตีวงกว้าง ${b.sharp} จุด/${b.jackM.toFixed(0)} ม.`);
  ok('ไม่แย่กว่าแบบปัดหัวมุม (จุดหยุดหมุน)', b.sharp <= a.sharp, `${a.sharp} -> ${b.sharp}`);
  ok('ไม่แย่กว่าแบบปัดหัวมุม (พ่วงพับ)', b.jackM <= a.jackM + 1,
    `${a.jackM.toFixed(0)} -> ${b.jackM.toFixed(0)} ม.`);
  ok('ต้องดีกว่าแบบปัดหัวมุมจริง ๆ ไม่ใช่ได้เส้นทางเดียวกัน',
    b.sharp < a.sharp * 0.6, `${a.sharp} -> ${b.sharp} จุด`);
  ok('ตีวงลงได้เกินครึ่งของรอยต่อทั้งหมด', (r.loops || 0) >= 30, `${r.loops} วง`);
  ok('บอกผู้ใช้ว่าตีวงลงกี่จุด',
    (r.warnings || []).some((w) => w.includes('ตีวงกลับกว้างได้')), (r.warnings || []).join(' | '));
  ok('บอกด้วยว่ามีมุมหักตอนอ้อมก้อนกี่จุด',
    (r.warnings || []).some((w) => w.includes('อ้อมก้อน')), (r.warnings || []).join(' | '));

  /**
   * ยังต้องมีทางถอยอยู่ — แปลงที่แคบจนไม่มีที่ให้บานออกเลย
   * ต้องได้แบบปัดหัวมุมกลับไป ไม่ใช่ตีวงครึ่ง ๆ กลาง ๆ แล้วแย่ลง
   */
  const narrow = rect(0, 0, 90, 5);
  const na = measure(buildRoute('corners',
    ctxFor(narrow, [], { pageRadius: R, pageMinRadius: R })).waypoints, narrow, []);
  const nr = buildRoute('loopturn', ctxFor(narrow, []));
  const nb = measure(nr.waypoints, narrow, []);
  console.log(`     แปลงแคบ 90x5: ปัดหัวมุม ${na.sharp} จุด · ตีวงกว้าง ${nb.sharp} จุด`);
  ok('แปลงแคบยาว — ไม่แย่กว่าแบบปัดหัวมุม', nb.sharp <= na.sharp,
    `${na.sharp} -> ${nb.sharp}`);
}

// ===========================================================================
head('5. ห้ามมีวงกลมเสียเปล่า');
// ===========================================================================
{
  /**
   * อาการที่ผู้ใช้เจอ: "ยังมีเส้นทางที่เป็นวงกลมเสียเปล่าอยู่"
   *
   * ต้นเหตุ
   * ------
   * ตอนหาแถว ท่อนสั้น ๆ ระหว่างสองแถวถูกคัดออกไป พอเอาปลายแถวมาต่อกันตรง ๆ
   * รอยต่อหลายจุดหักไม่ถึงเกณฑ์ที่รถต้องหยุดหมุนด้วยซ้ำ (19° · 37° · 50°)
   * แต่โค้ดเดิมไม่ได้เช็ค มันข้ามไปหาวงเลย
   *
   * แล้วเรขาคณิตก็บังคับให้ได้วงกลมเต็มวง — สองท่าที่อยู่จุดเดียวกันแต่หัน
   * คนละทิศ ต่อกันได้ด้วยการวนครบรอบเท่านั้น  รอยต่อที่ควรเป็นเส้นตรง 0.1 ม.
   * จึงกลายเป็นวงกลม 21 ม. ที่ไม่ได้ทำอะไรเลยนอกจากวนกลับมาที่เดิม
   *
   * ตัวจับด้านล่างหาช่วงที่ "วนกลับมาที่เดิมโดยหันทิศเดิม" ซึ่งเป็นนิยาม
   * ของวงเสียเปล่า  วงกลับหัวแถวจริงไม่เข้าข่าย เพราะจบแล้วหันตรงข้าม
   */
  const wasteCircles = (P) => {
    const f = makeLocalFrame(P[0]);
    const xy = P.map((q) => f.toXY(q));
    const acc = [0];
    for (let i = 1; i < xy.length; i += 1) {
      acc.push(acc[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
    }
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
        i = j;                         // ข้ามไปหลังวงนี้ ไม่นับซ้ำ
        break;
      }
    }
    return n;
  };

  // ตัวจับต้องจับของจริงได้ ไม่ใช่คืนศูนย์เพราะพัง
  const circle = Array.from({ length: 40 }, (_, k) =>
    at(20 + R * Math.cos((k * 2 * Math.PI) / 39), 20 + R * Math.sin((k * 2 * Math.PI) / 39)));
  ok('ตัวจับวงเสียเปล่าจับวงกลมจริงได้', wasteCircles(circle) >= 1, `${wasteCircles(circle)}`);

  const CASES = [
    ['โล่ง 100x70', rect(0, 0, 100, 70), []],
    ['ก้อนกลาง', rect(0, 0, 100, 70), [blob(50, 35, 10)]],
    ['สองก้อน', rect(0, 0, 100, 70), [blob(35, 25, 8), blob(72, 48, 7)]],
    ['a.json', real.savedPolygon, real.obstacles],
  ];
  CASES.forEach(([nm, poly, obs]) => {
    const r = buildRoute('loopturn', ctxFor(poly, obs));
    const w = wasteCircles(r.waypoints);
    console.log(`     ${nm.padEnd(12)} วง ${String(r.loops).padStart(3)}`
      + ` · ต่อตรง ${String(r.straightJoins).padStart(2)} · วงเสียเปล่า ${w}`);
    ok(`${nm} — ไม่มีวงกลมเสียเปล่า`, w === 0, `${w} วง`);
  });

  /**
   * รอยต่อที่หักไม่ถึงเกณฑ์ต้องถูกต่อตรง ไม่ใช่ถูกตีวงให้
   * แปลงที่มีก้อนจะมีรอยต่อแบบนี้เสมอ เพราะแถวถูกก้อนซอย
   */
  const aj = buildRoute('loopturn', ctxFor(real.savedPolygon, real.obstacles));
  ok('แปลงจริงต้องมีรอยต่อที่ต่อตรง ไม่ใช่ตีวงให้ทุกจุด',
    aj.straightJoins > 0, `${aj.straightJoins} จุด`);
  ok('ทุกแปลงต้องรายงานจำนวนรอยต่อที่ต่อตรง',
    CASES.every(([, poly, obs]) =>
      Number.isFinite(buildRoute('loopturn', ctxFor(poly, obs)).straightJoins)));

  /**
   * แปลงโล่งต้องได้ของที่สมบูรณ์ — ไม่มีจุดหยุดหมุนและไม่มีช่วงพ่วงพับเลย
   * ถ้ายังมีวงเสียเปล่าปนอยู่ ตัวเลขสองตัวนี้จะไม่มีทางเป็นศูนย์
   */
  const open = rect(0, 0, 100, 70);
  const openM = measure(buildRoute('loopturn', ctxFor(open, [])).waypoints, open, []);
  ok('แปลงโล่ง — ไม่มีจุดหยุดหมุนเลย', openM.sharp === 0, `${openM.sharp} จุด`);
  ok('แปลงโล่ง — ไม่มีช่วงพ่วงพับเลย', openM.jackM === 0, `${openM.jackM.toFixed(0)} ม.`);
}

// ===========================================================================
head('6. ไม่กระทบรูปแบบอื่นเลย');
// ===========================================================================
{
  /**
   * ผู้ใช้ขอให้ "เพิ่มรูปแบบใหม่" เท่านั้น รูปแบบเดิมต้องได้ผลเท่าเดิมทุกอย่าง
   */
  const poly = rect(0, 0, 110, 70);
  const before = {
    corners: 172, rows: null,
  };
  const m = measure(buildRoute('corners', ctxFor(poly, [], { pageRadius: 1.0, pageMinRadius: 0.5 })).waypoints,
    poly, []);
  ok('แบบปัดหัวมุมยังได้จำนวนจุดเท่าเดิม', m.n === before.corners, `${before.corners} -> ${m.n}`);
  ok('แบบปัดหัวมุมยังไม่มีจุดหยุดหมุน', m.sharp === 0, `${m.sharp} จุด`);

  ['rows', 'skiprow', 'spiral', 'cells', 'autoangle'].forEach((id) => {
    const r = buildRoute(id, ctxFor(poly, []));
    ok(`รูปแบบ ${id} ยังสร้างเส้นทางได้ปกติ`, !!r.waypoints && r.waypoints.length > 10,
      `${r.waypoints ? r.waypoints.length : 0} จุด`);
  });
}

// ===========================================================================
head('7. กรณีผิดปกติต้องไม่ระเบิด');
// ===========================================================================
{
  ok('ขอบเขตไม่ครบ -> ไม่ระเบิด',
    Array.isArray(buildRoute('loopturn', ctxFor([at(0, 0), at(1, 1)], [])).waypoints));
  ok('แปลงเล็กจนวางแถวไม่ได้ -> ไม่ระเบิด',
    Array.isArray(buildRoute('loopturn', ctxFor(rect(0, 0, 3, 3), [])).waypoints));
  const tiny = buildRoute('loopturn', ctxFor(rect(0, 0, 40, 5), []));
  ok('แปลงแคบมาก -> คืนเส้นทางที่ใช้ได้หรือบอกเหตุผล',
    Array.isArray(tiny.waypoints) && (tiny.warnings || []).length > 0);
}

console.log('\n==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail ? 1 : 0);
