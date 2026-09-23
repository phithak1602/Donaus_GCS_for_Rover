// ทดสอบการปัดหัวมุมไม่ให้บอร์ดหยุดหมุนอยู่กับที่ (pivotTurns.js)
//
// อาการที่หน้างานเจอ: พอถึงปลายแถว รถหยุด หมุนตัว คืบไปนิดเดียว หยุดหมุนอีกที
// รวมแล้วกลับทาง 180° ก่อนวิ่งแถวถัดไป
//
// สิ่งที่ต้องเชื่อถือได้
//   1. จำลอง "สิ่งที่บอร์ดเห็นจริง" ให้ตรง (รวมจุดที่ชิดกว่า WP_RADIUS ก่อนคิดมุม)
//   2. ปัดมุมแล้วจุดหยุดหมุนต้องหมดไป
//   3. ต้องไม่ล้ำออกนอกขอบเขตที่วาด และไม่เข้าใกล้สิ่งกีดขวางกว่าเดิม
//   4. แนวแถวกับลำดับการเดินต้องไม่เปลี่ยน (ยังเป็นเส้นทางเดิม)
//   5. หัวมุมที่แคบกว่ารัศมีที่รถทำได้ ต้องไม่ถูกแตะ (ไม่งั้นพ่วงพับ)
import * as turf from '@turf/turf';

import { roundPivotCorners } from '../src/lib/pivotTurns.js';
import { generatePath } from '../src/lib/pathPlanner.js';
import { simplifyPath, buildKeepOut } from '../src/lib/simplify.js';
import { makeLocalFrame } from '../src/lib/geo.js';
import { trainGeometry, checkTrainCollisions, pointInPoly } from '../src/lib/trailer.js';
import { MP_DEFAULTS } from '../src/config.js';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); } else { fail += 1; console.log(`  ล้ม   ${name}${extra ? ` — ${extra}` : ''}`); }
};
const head = (t) => { console.log(''); console.log(t); };

const geo = trainGeometry();
const R = geo.recommendedRadius;
const F = makeLocalFrame([18.81, 98.955]);
const at = (x, y) => F.toLatLng([x, y]);
const blob = (cx, cy, r, k = 14) => Array.from({ length: k }, (_, i) =>
  at(cx + r * Math.cos((i * 2 * Math.PI) / k), cy + r * Math.sin((i * 2 * Math.PI) / k)));

const WP_R = MP_DEFAULTS.fallbackWpRadius;
const PIVOT = 60;
const dist = (a, b) => turf.distance(turf.point([a[1], a[0]]), turf.point([b[1], b[0]]), { units: 'meters' });

/**
 * จำลองสิ่งที่บอร์ดเห็นจริง
 *
 * ArduPilot ถือว่าถึงจุดแล้วเมื่อเข้าใกล้ไม่เกิน WP_RADIUS จุดที่ชิดกันกว่านั้น
 * จึงถูกทำเครื่องหมายว่าถึงพร้อมกัน แล้วบอร์ดเล็งจุดถัดไป — มุมที่รถหักจริง
 * คือมุมรวมของจุดที่ถูกข้าม ไม่ใช่มุมที่เราวางไว้
 */
function boardView(P) {
  const eff = [P[0]];
  for (const p of P.slice(1)) if (dist(eff[eff.length - 1], p) >= WP_R) eff.push(p);
  let pivots = 0;
  let worst = 0;
  for (let i = 1; i < eff.length - 1; i += 1) {
    const f = makeLocalFrame(eff[i]);
    const [a, b, c] = [eff[i - 1], eff[i], eff[i + 1]].map((q) => f.toXY(q));
    const ux = b[0] - a[0]; const uy = b[1] - a[1];
    const vx = c[0] - b[0]; const vy = c[1] - b[1];
    const nu = Math.hypot(ux, uy); const nv = Math.hypot(vx, vy);
    if (!(nu > 1e-9 && nv > 1e-9)) continue;
    const t = (Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (nu * nv)))) * 180) / Math.PI;
    if (t > PIVOT) pivots += 1;
    worst = Math.max(worst, t);
  }
  return { pivots, worst, seen: eff.length };
}

/** เดินทั้งท่อเหมือนหน้าเว็บ */
function build({ poly, obstacles = [], spacing = 2, angle = 0, radius = 0, minRadius = 0.5, clearance = 1.5 }) {
  const g = generatePath({
    savedPolygon: poly, savedLine: [], obstacles,
    sweepSpacing: spacing, sweepAngle: angle, sweepDirection: 'horizontal',
    sweepStartH: 'top', sweepStartV: 'left', obstacleClearance: clearance,
    cornerRadius: radius, cornerMinRadius: minRadius,
  });
  const pts = simplifyPath(g.waypoints, {
    tolerance: MP_DEFAULTS.simplifyTolerance,
    minLegLength: MP_DEFAULTS.minLegLength,
    keepOut: buildKeepOut(obstacles, clearance),
    minWaypointGap: WP_R,
    // ต้องกันไม่ให้ตัวลดจุดกินส่วนโค้งที่เพิ่งปัดไป (เหมือนที่ useMissionPlan ทำ)
    maxTurnDeg: radius > 0 ? PIVOT : 0,
    curveKeepDeg: radius > 0 ? 12 : 0,
  }).points;
  return { g, pts };
}

const RECT = [at(0, 0), at(110, 0), at(110, 70), at(0, 70)];
const SMALL = [at(0, 0), at(60, 0), at(60, 20), at(0, 20)];
const LSHAPE = [at(0, 0), at(100, 0), at(100, 40), at(50, 40), at(50, 80), at(0, 80)];

// ---------------------------------------------------------------- เรขาคณิต
head('1. เรขาคณิตของการปัดมุม');
{
  // มุมฉากเดี่ยว ขายาว 20 ม. รัศมี 1 ม.
  const L = [at(0, 0), at(20, 0), at(20, 20)];
  const r = roundPivotCorners(L, { radius: 1, wpRadius: WP_R, minRadius: 0.3 });
  ok('ปัดมุมฉากได้', r.rounded === 1, `ปัด ${r.rounded} · ข้าม ${r.skipped}`);
  ok('มุมที่เหลือต่ำกว่าขีดหยุดหมุน', r.maxTurnDeg < PIVOT, `${r.maxTurnDeg.toFixed(0)}°`);
  ok('เพิ่มจุด ไม่ใช่ลบจุด', r.points.length > L.length, `${L.length} -> ${r.points.length}`);
  ok('ปลายทั้งสองข้างไม่ถูกขยับ',
    dist(r.points[0], L[0]) < 1e-6 && dist(r.points[r.points.length - 1], L[2]) < 1e-6);

  // ส่วนโค้งต้อง "กินเข้าด้านใน" — ทุกจุดต้องอยู่ในสามเหลี่ยมที่หัวมุมตัด
  const xy = r.points.map((p) => F.toXY(p));
  ok('ส่วนโค้งไม่ล้ำออกนอกกรอบของมุมเดิม',
    xy.every(([x, y]) => x <= 20.001 && y >= -0.001), 'มีจุดล้ำออกนอก');

  // มุมตื้น ๆ ไม่ต้องแตะ
  const soft = roundPivotCorners([at(0, 0), at(20, 0), at(40, 2)], { radius: 1, wpRadius: WP_R });
  ok('มุมที่ตื้นอยู่แล้วไม่ถูกแตะ', soft.rounded === 0 && soft.points.length === 3);

  // ปิดสวิตช์ = ไม่ทำอะไรเลย
  const off = roundPivotCorners(L, { radius: 0 });
  ok('รัศมี 0 = คืนเส้นทางเดิมทุกจุด',
    off.points.length === L.length && off.rounded === 0);
  ok('เส้นทางสั้นกว่า 3 จุดไม่พัง',
    roundPivotCorners([at(0, 0), at(1, 0)], { radius: 1 }).points.length === 2);
}

// ---------------------------------------------------------------- รัศมีต่ำสุด
head('2. หัวมุมที่แคบเกินกว่ารถจะเลี้ยวได้ ต้องไม่ถูกแตะ');
{
  // ปลายแถวที่ระยะห่าง 2 ม. เหลือที่ให้ปัดแค่ 1 ม.
  const elbow = [at(0, 0), at(30, 0), at(30, -2), at(0, -2)];
  const wide = roundPivotCorners(elbow, { radius: 1, minRadius: 0.5, wpRadius: WP_R });
  ok('รัศมีที่รถทำได้เล็ก -> ปัดได้', wide.rounded === 2, `ปัด ${wide.rounded}`);

  const narrow = roundPivotCorners(elbow, { radius: R, minRadius: R, wpRadius: WP_R });
  ok('รัศมีที่พ่วงต้องใช้ใหญ่กว่าที่มี -> ไม่แตะเลย',
    narrow.rounded === 0 && narrow.skipped === 2, `ปัด ${narrow.rounded} · ข้าม ${narrow.skipped}`);
  ok('ไม่แตะแล้วต้องได้จุดเดิมเป๊ะ',
    JSON.stringify(narrow.points) === JSON.stringify(elbow));
}

// ---------------------------------------------------------------- ผลกับเส้นทางจริง
head('3. เส้นทางจริง — จุดหยุดหมุนต้องหมดไป');
{
  const CASES = [
    ['สี่เหลี่ยม 60x20', SMALL, [], 2, 0],
    ['สี่เหลี่ยม 110x70', RECT, [], 2, 0],
    ['ห่างแถว 3 ม.', RECT, [], 3, 0],
    ['ห่างแถว 5 ม.', RECT, [], 5, 0],
    ['ตัวแอล', LSHAPE, [], 2, 0],
    ['กวาดเอียง 30°', RECT, [], 2, 30],
    ['กวาดเอียง 45°', RECT, [], 2, 45],
  ];
  for (const [nm, poly, obs, sp, ang] of CASES) {
    const off = build({ poly, obstacles: obs, spacing: sp, angle: ang, radius: 0 });
    const on = build({ poly, obstacles: obs, spacing: sp, angle: ang, radius: 1.0 });
    const b0 = boardView(off.pts);
    const b1 = boardView(on.pts);
    console.log(`     ${nm.padEnd(20)} หยุดหมุน ${String(b0.pivots).padStart(3)} -> ${String(b1.pivots).padStart(3)}`
      + ` · มุมสูงสุด ${b0.worst.toFixed(0)}° -> ${b1.worst.toFixed(0)}°`
      + ` · จุด ${off.pts.length} -> ${on.pts.length}`);
    ok(`${nm} — ไม่เหลือจุดหยุดหมุน`, b1.pivots === 0, `${b0.pivots} -> ${b1.pivots}`);
    ok(`${nm} — มุมสูงสุดต่ำกว่าขีด`, b1.worst < PIVOT, `${b1.worst.toFixed(0)}°`);
  }
}

// ---------------------------------------------------------------- ไม่ออกนอกขอบเขต
head('4. ต้องไม่ล้ำออกนอกขอบเขต และไม่เข้าใกล้ก้อนกว่าเดิม');
{
  const ring = RECT.map((p) => F.toXY(p));
  for (const sp of [2, 3, 5]) {
    const on = build({ poly: RECT, spacing: sp, radius: 1.0 });
    const out = on.g.waypoints.filter((q) => !pointInPoly(F.toXY(q), ring));
    ok(`ห่าง ${sp} ม. — ไม่มีจุดหลุดออกนอกขอบเขต`, out.length === 0, `${out.length} จุด`);
  }

  // มีก้อน: ระยะที่ขบวนเข้าใกล้ก้อนต้องไม่แย่ลง
  const obs = [blob(35, 25, 8), blob(72, 48, 7)];
  const poly = [at(0, 0), at(100, 0), at(100, 70), at(0, 70)];
  const off = build({ poly, obstacles: obs, spacing: 2, radius: 0 });
  const on = build({ poly, obstacles: obs, spacing: 2, radius: 1.0 });
  const hit = (P) => checkTrainCollisions(P, geo, { obstacles: obs, step: 0.5 }).obstacleHits * 0.5;
  const [h0, h1] = [hit(off.pts), hit(on.pts)];
  console.log(`     มีก้อน: ระยะที่ขบวนชนก้อน ${h0.toFixed(0)} -> ${h1.toFixed(0)} ม.`);
  ok('ปัดมุมแล้วไม่ชนก้อนมากขึ้น', h1 <= h0 + 0.5, `${h0.toFixed(1)} -> ${h1.toFixed(1)} ม.`);
  const b0 = boardView(off.pts);
  const b1 = boardView(on.pts);
  console.log(`     มีก้อน: หยุดหมุน ${b0.pivots} -> ${b1.pivots} จุด`);
  /**
   * แปลงที่มีก้อนตั้งเกณฑ์ไว้ 85% ไม่ใช่ 90%
   *
   * จุดบนส่วนโค้งถูกซอยหยาบลงโดยตั้งใจ ให้ห่างกันเกิน 0.55 ม. เสมอ
   * ไม่งั้น auditPath จะเตือนว่า "จุดถี่ติดกัน รถจะส่าย" ซึ่งเป็นอาการที่
   * ระบบลดหมุดมีไว้แก้ตั้งแต่แรก  ผลข้างเคียงคือหัวมุมแคบ ๆ รอบก้อน
   * บางมุมซอยไม่ลงแล้วถูกข้ามไป (แปลงโล่งยังได้ 0 จุดเหมือนเดิม)
   */
  ok('มีก้อนก็ยังลดจุดหยุดหมุนได้เกิน 85%', b1.pivots <= b0.pivots * 0.15,
    `${b0.pivots} -> ${b1.pivots}`);
}

// ---------------------------------------------------------------- ยังเป็นเส้นทางเดิม
head('5. ยังเป็นเส้นทางเดิม — แนวแถวและลำดับไม่เปลี่ยน');
{
  const off = build({ poly: RECT, spacing: 3, radius: 0 });
  const on = build({ poly: RECT, spacing: 3, radius: 1.0 });

  // ความยาวต้องเกือบเท่าเดิม (ปัดมุมทำให้สั้นลงนิดเดียว ไม่ใช่วางเส้นทางใหม่)
  const lenOf = (P) => {
    let L = 0;
    for (let i = 1; i < P.length; i += 1) L += dist(P[i - 1], P[i]);
    return L;
  };
  const [l0, l1] = [lenOf(off.pts), lenOf(on.pts)];
  console.log(`     ความยาว ${l0.toFixed(0)} -> ${l1.toFixed(0)} ม. (${((l1 / l0 - 1) * 100).toFixed(1)}%)`);
  ok('ความยาวเปลี่ยนไม่เกิน 2%', Math.abs(l1 / l0 - 1) < 0.02,
    `${l0.toFixed(0)} -> ${l1.toFixed(0)} ม.`);

  // จุดเริ่มกับจุดจบต้องเป็นที่เดิม
  ok('จุดเริ่มเดิม', dist(off.pts[0], on.pts[0]) < 0.5);
  ok('จุดจบเดิม', dist(off.pts[off.pts.length - 1], on.pts[on.pts.length - 1]) < 0.5);

  /**
   * ขอบเขตที่เส้นทางกินถึงต้องไม่หดเลย
   *
   * เทียบกับตอนปิดโดยตรง ดีกว่าตั้งเลขตายตัว เพราะขอบที่แถวไปถึงขึ้นกับ
   * ระยะห่างแถว (ห่าง 3 ม. บนแปลงสูง 70 ม. แถวบนสุดอยู่ที่ y = 66.97 ไม่ใช่ 70)
   */
  const range = (P) => {
    const xy = P.map((p) => F.toXY(p));
    return [
      Math.min(...xy.map((p) => p[0])), Math.max(...xy.map((p) => p[0])),
      Math.min(...xy.map((p) => p[1])), Math.max(...xy.map((p) => p[1])),
    ];
  };
  const r0 = range(off.pts);
  const r1 = range(on.pts);
  const shrink = Math.max(r1[0] - r0[0], r0[1] - r1[1], r1[2] - r0[2], r0[3] - r1[3]);
  console.log(`     ขอบที่เส้นทางกินถึง หดเข้ามา ${shrink.toFixed(2)} ม.`);
  ok('พื้นที่ที่เก็บได้ไม่หดเกิน 10 ซม.', shrink <= 0.1, `หด ${shrink.toFixed(2)} ม.`);

  // จำนวนจุดเพิ่มขึ้นได้ แต่ต้องไม่บานจนเกินที่บอร์ดรับไหว
  ok('จำนวนจุดเพิ่มไม่เกิน 5 เท่า', on.pts.length <= off.pts.length * 5,
    `${off.pts.length} -> ${on.pts.length}`);
}

// ---------------------------------------------------------------- โหมดพ่วง
head('6. โหมดพ่วง — ต้องใช้รัศมีที่ขบวนทำได้จริง');
{
  for (const sp of [2, 5, 8]) {
    const on = build({ poly: RECT, spacing: sp, radius: R, minRadius: R });
    const ct = on.g.cornerTurns || { rounded: 0, skipped: 0 };
    const b = boardView(on.pts);
    const jack = checkTrainCollisions(on.pts, geo, { obstacles: [], step: 0.5 }).jackknifeSteps * 0.5;
    console.log(`     ห่าง ${sp} ม.: ปัด ${ct.rounded} · ข้าม ${ct.skipped}`
      + ` · หยุดหมุน ${b.pivots} · พ่วงพับ ${jack.toFixed(0)} ม.`);
    if (sp >= 2 * R) {
      ok(`ห่าง ${sp} ม. (กว้างพอ) — ปัดได้และพ่วงไม่พับ`, ct.rounded > 0 && jack === 0,
        `ปัด ${ct.rounded} · พับ ${jack.toFixed(0)} ม.`);
    } else {
      // แคบเกินไป ต้องไม่ฝืนปัด ไม่งั้นพ่วงพับหนักกว่าเดิม
      ok(`ห่าง ${sp} ม. (แคบไป) — ต้องไม่ฝืนปัด`, ct.rounded === 0, `ปัด ${ct.rounded}`);
    }
  }
}

console.log('');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
if (fail > 0) process.exitCode = 1;
