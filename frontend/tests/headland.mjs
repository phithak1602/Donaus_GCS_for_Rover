// ทดสอบระบบกันหัวแปลงไว้ตีวง (headland.js + pathPlanner)
//
// สิ่งที่ต้องเชื่อถือได้
//   1. คำนวณความลึกที่ต้องกันได้ถูกตามเรขาคณิตของวงกลับ
//   2. เส้นทางที่ได้ต้องไม่มีมุมกลับรถที่หักเกินขีด (นั่นคือเหตุผลที่ทำทั้งหมดนี้)
//   3. พื้นที่ยังถูกเก็บครบ ไม่ใช่แค่ตัดแถวให้สั้นลงแล้วมุมหายไปเอง
//   4. ปิดสวิตช์แล้วต้องได้ผลเหมือนเดิมเป๊ะ (ของเดิมต้องไม่พัง)
import * as turf from '@turf/turf';

import { planHeadland, smoothHeadland, spiralFromRings, turnRoom } from '../src/lib/headland.js';
import { generatePath } from '../src/lib/pathPlanner.js';
import { simplifyPath, buildKeepOut } from '../src/lib/simplify.js';
import { makeLocalFrame } from '../src/lib/geo.js';
import { trainGeometry, checkTrainCollisions } from '../src/lib/trailer.js';
import { MP_DEFAULTS } from '../src/config.js';
import { allFields, FIXTURES } from './fields.mjs';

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
const blob = (cx, cy, r, k = 12) => Array.from({ length: k }, (_, i) =>
  at(cx + r * Math.cos((i * 2 * Math.PI) / k), cy + r * Math.sin((i * 2 * Math.PI) / k)));
const asPoly = (ring) => turf.polygon([[...ring, ring[0]].map((p) => [p[1], p[0]])]);

/** มุมหักที่จุด i (องศา) */
const degAt = (P, i) => {
  if (i <= 0 || i >= P.length - 1) return 0;
  const f = makeLocalFrame(P[i]);
  const [a, b, c] = [P[i - 1], P[i], P[i + 1]].map((p) => f.toXY(p));
  const ux = b[0] - a[0]; const uy = b[1] - a[1];
  const vx = c[0] - b[0]; const vy = c[1] - b[1];
  const nu = Math.hypot(ux, uy); const nv = Math.hypot(vx, vy);
  if (!(nu > 1e-9 && nv > 1e-9)) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (nu * nv)))) * 180) / Math.PI;
};
/** จำนวนจุดที่บอร์ดจะหยุดหมุนอยู่กับที่ — เกณฑ์คือ WP_PIVOT_ANGLE = 60° */
const sharpCount = (P, lim = 60) => {
  let n = 0;
  for (let i = 1; i < P.length - 1; i += 1) if (degAt(P, i) > lim) n += 1;
  return n;
};

/** เดินทั้งท่อเหมือนหน้าเว็บ: คำนวณ -> ลดจุดก่อนอัปโหลด */
const build = ({ poly, obstacles = [], spacing = 3, angle = 0, turnRadius = 0, clearance = 1.0 }) => {
  const g = generatePath({
    savedPolygon: poly, savedLine: [], obstacles,
    sweepSpacing: spacing, sweepAngle: angle, sweepDirection: 'horizontal',
    sweepStartH: 'top', sweepStartV: 'left', obstacleClearance: clearance, turnRadius,
  });
  const pts = g.waypoints.length >= 4 ? simplifyPath(g.waypoints, {
    tolerance: MP_DEFAULTS.simplifyTolerance, minLegLength: MP_DEFAULTS.minLegLength,
    keepOut: buildKeepOut(obstacles, clearance), minWaypointGap: MP_DEFAULTS.fallbackWpRadius,
  }).points : g.waypoints;
  return { g, pts, sharp: sharpCount(pts) };
};

const RECT = [at(0, 0), at(110, 0), at(110, 70), at(0, 70)];

// ---------------------------------------------------------------- ความลึก
head('1. ความลึกที่ต้องกันไว้ตีวง');
{
  /**
   * ต้องกันที่เสมอ แม้แถวจะห่างพอจนเลี้ยวครึ่งวงกลมได้
   *
   * ครึ่งวงกลมยังยื่นเลยปลายแถวไปเท่ารัศมีอยู่ดี  เคยคิดว่าไม่ต้องกันเลย
   * แล้ววัดจริงกับ uTurn พบว่าส่วนโค้งโผล่ออกนอกขอบเขตที่วาดทุกครั้ง
   */
  ok('ไม่ได้ตั้งรัศมี = ไม่กัน', turnRoom(3, 0) === 0);
  ok('แถวห่างพอ (d = 2R) ก็ยังต้องกันที่เท่ารัศมี',
    Math.abs(turnRoom(2 * R, R) - (R + 0.5)) < 0.01, `${turnRoom(2 * R, R).toFixed(2)}`);
  ok('แถวห่างเกิน 2R ต้องกันที่เท่าครึ่งของระยะห่าง',
    Math.abs(turnRoom(4 * R, R) - (2 * R + 0.5)) < 0.01, `${turnRoom(4 * R, R).toFixed(2)}`);

  /**
   * สูตร: 2R·sin φ + R  โดย R = max(รัศมีรถ, d/2) และ φ = acos(d / 2R)
   *
   * ตัว +R มาจากส่วนโค้งท่อนที่สองที่กวาด 180°+φ รอบจุดศูนย์กลางที่อยู่ห่าง R
   * วัดกับ uTurn จริงทุกระยะห่าง 1-20 ม. แล้วตรงกันทุกค่า
   */
  for (const d of [1, 2, 3, 5]) {
    const Ru = Math.max(R, d / 2);
    const want = 2 * Ru * Math.sin(Math.acos(d / (2 * Ru))) + Ru;
    const got = turnRoom(d, R);
    ok(`ห่าง ${d} ม. ลึกตรงสูตร 2R·sin φ + R`, Math.abs(got - want) < 0.51,
      `ได้ ${got.toFixed(2)} · สูตร ${want.toFixed(2)} (+เผื่อ)`);
  }

  // แถวยิ่งแคบยิ่งต้องกันลึก (เข้าใกล้ 3R)
  const deep = [5, 3, 2, 1].map((d) => turnRoom(d, R));
  ok('แถวยิ่งแคบยิ่งต้องกันลึกขึ้น', deep.every((v, i) => i === 0 || v > deep[i - 1]),
    deep.map((v) => v.toFixed(1)).join(' -> '));
  ok('ลึกสุดไม่เกิน 3R (บวกเผื่อ)', Math.max(...deep) <= 3 * R + 0.6,
    `${Math.max(...deep).toFixed(2)}`);
}

// ---------------------------------------------------------------- เกลียวหัวแปลง
head('2. เกลียวหัวแปลง');
{
  const plan = planHeadland({ polygon: asPoly(RECT), spacingM: 2, radiusM: R, turf });
  const spiral = spiralFromRings(plan.rings, plan.edge, 2, R);
  ok('กันหัวแปลงได้', plan.lapCount > 0 && spiral.length > 3,
    `${plan.lapCount} วง · ${spiral.length} จุด`);
  ok('จำนวนวงพอกับความลึกที่ต้องใช้', plan.lapCount * 2 >= plan.depthM,
    `${plan.lapCount} วง x 2 ม. vs ลึก ${plan.depthM.toFixed(2)} ม.`);

  // พื้นที่ข้างในต้องเล็กลงจริง และยังใช้วางแถวได้
  const shrunk = turf.area(plan.interior);
  ok('พื้นที่วางแถวถูกหดเข้ามาจริง', shrunk > 0 && shrunk < turf.area(asPoly(RECT)),
    `${shrunk.toFixed(0)} / ${turf.area(asPoly(RECT)).toFixed(0)} ตร.ม.`);

  // ใส่ส่วนโค้งแล้วต้องไม่เหลือมุมแหลม (นี่คือหัวใจ)
  const smooth = smoothHeadland(spiral, [], R);
  ok('ใส่ส่วนโค้งแล้วเกลียวไม่มีจุดหยุดหมุน', sharpCount(smooth) === 0, `${sharpCount(smooth)} มุม`);
  ok('ส่วนโค้งเพิ่มจุด ไม่ใช่ลบจุด', smooth.length > spiral.length,
    `${spiral.length} -> ${smooth.length}`);

  // ตะเข็บของแต่ละวงต้องเลื่อนไปตามขอบ ไม่ใช่ซ้อนกันที่จุดเดียว
  // (ถ้าซ้อนกัน การก้าวเข้าวงในจะเป็นการหักฉากสองครั้งในระยะสั้นเท่าระยะห่างแถว)
  let minLeg = Infinity;
  for (let i = 1; i < spiral.length; i += 1) {
    const dy = (spiral[i][0] - spiral[i - 1][0]) * 111320;
    const dx = (spiral[i][1] - spiral[i - 1][1]) * 111320
      * Math.cos((spiral[i][0] * Math.PI) / 180);
    minLeg = Math.min(minLeg, Math.hypot(dx, dy));
  }
  ok('ไม่มีขาสั้นเท่าระยะห่างแถว (ตะเข็บเลื่อนแล้ว)', minLeg > 2.5, `ขาสั้นสุด ${minLeg.toFixed(2)} ม.`);

  // แปลงเล็กเกินต้องบอก ไม่ใช่เงียบ
  const tiny = planHeadland({ polygon: asPoly([at(0, 0), at(8, 0), at(8, 8), at(0, 8)]),
    spacingM: 2, radiusM: R, turf });
  ok('แปลงเล็กเกินกันไม่ได้ ต้องเตือน', tiny.lapCount === 0 && tiny.warnings.length > 0);
}

// ---------------------------------------------------------------- ผลกับเส้นทางจริง
head('3. เส้นทางที่ได้ต้องไม่มีมุมกลับรถที่หักเกิน');
{
  const CASES = [
    ['สี่เหลี่ยม 110x70', RECT, []],
    ['ตัวแอล', [at(0, 0), at(100, 0), at(100, 40), at(50, 40), at(50, 80), at(0, 80)], []],
    ['สามเหลี่ยม', [at(0, 0), at(100, 0), at(50, 80)], []],
    ['ห้าเหลี่ยมเบี้ยว', [at(0, 0), at(90, 10), at(110, 60), at(45, 85), at(-5, 50)], []],
  ];
  for (const [nm, poly, obs] of CASES) {
    for (const spacing of [2, 3]) {
      for (const angle of [0, 30]) {
        const off = build({ poly, obstacles: obs, spacing, angle, turnRadius: 0 });
        const on = build({ poly, obstacles: obs, spacing, angle, turnRadius: R });
        const tag = `${nm} ห่าง ${spacing} เอียง ${angle}°`;
        /**
         * เหลือได้ไม่เกิน 1 มุม
         *
         * มุมกลับรถทุกจุดต้องเรียบ (ตรวจแยกด้านล่างว่าได้ส่วนโค้งครบ 100%)
         * ที่ยอมให้เหลือได้คือรอยต่อ "วิ่งจากหัวแปลงเข้าแถวแรก" ซึ่งบางรูปทรง
         * เกลียวไปจบคนละฝั่งกับแถวแรก แล้วขาที่เหลือสั้นเกินกว่าจะใส่โค้งลง
         * (เคยลองกลับลำดับแถวให้เข้าฝั่งใกล้แล้ววัดผล: แก้ได้จุดนั้นจริง
         *  แต่ไปสร้างมุมใหม่ทุกแปลงแทน 0 -> 1-2 มุม จึงไม่เอา)
         */
        ok(`${tag} — เหลือจุดหยุดหมุนไม่เกิน 1 จุด`, on.sharp <= 1, `${off.sharp} -> ${on.sharp} มุม`);
        ok(`${tag} — ลดมุมได้เกิน 90%`, on.sharp <= off.sharp * 0.1,
          `${off.sharp} -> ${on.sharp} มุม`);
        ok(`${tag} — ทุกจุดกลับรถได้ส่วนโค้ง`,
          on.g.headland && on.g.headland.straight === 0,
          on.g.headland ? `${on.g.headland.turns}/${on.g.headland.turns + on.g.headland.straight}` : 'ไม่ได้กันหัวแปลง');
      }
    }
  }
}

// ---------------------------------------------------------------- พ่วงไม่พับ
head('4. ขบวนพ่วงวิ่งได้จริง');
{
  for (const spacing of [2, 3]) {
    const off = build({ poly: RECT, spacing, turnRadius: 0 });
    const on = build({ poly: RECT, spacing, turnRadius: R });
    const j = (p) => checkTrainCollisions(p, geo, { obstacles: [], step: 0.5 }).jackknifeSteps * 0.5;
    const [a, b] = [j(off.pts), j(on.pts)];
    console.log(`     ห่าง ${spacing} ม.: พ่วงพับ ${a.toFixed(0)} -> ${b.toFixed(0)} ม.`);
    ok(`ห่าง ${spacing} ม. — พ่วงไม่พับเลย`, b === 0, `${b.toFixed(1)} ม.`);
  }
}

// ---------------------------------------------------------------- เก็บพื้นที่ครบ
head('5. ยังเก็บพื้นที่ครบ ไม่ใช่แค่ตัดแถวให้สั้นลง');
{
  const off = build({ poly: RECT, spacing: 3, turnRadius: 0 });
  const on = build({ poly: RECT, spacing: 3, turnRadius: R });
  console.log(`     ยาว ${off.g.distance.toFixed(0)} -> ${on.g.distance.toFixed(0)} ม.`);
  // ต้องยาวขึ้น (มีวงหัวแปลง + ตีวงกว้างขึ้น) ไม่ใช่สั้นลงเพราะตัดแถวทิ้ง
  ok('เส้นทางยาวขึ้น ไม่ใช่สั้นลง', on.g.distance > off.g.distance,
    `${off.g.distance.toFixed(0)} -> ${on.g.distance.toFixed(0)} ม.`);
  ok('ยาวขึ้นไม่เกิน 50%', on.g.distance < off.g.distance * 1.5,
    `+${((on.g.distance / off.g.distance - 1) * 100).toFixed(0)}%`);

  // เส้นทางต้องพาดถึงทั้งสี่ด้านของแปลง — ถ้าตัดแถวทิ้งเฉย ๆ จะไม่ถึงขอบ
  const xy = on.pts.map((p) => F.toXY(p));
  const minX = Math.min(...xy.map((p) => p[0]));
  const maxX = Math.max(...xy.map((p) => p[0]));
  const minY = Math.min(...xy.map((p) => p[1]));
  const maxY = Math.max(...xy.map((p) => p[1]));
  ok('เส้นทางยังกินถึงขอบทั้งสี่ด้าน',
    minX < 2 && maxX > 108 && minY < 2 && maxY > 68,
    `x ${minX.toFixed(1)}-${maxX.toFixed(1)} · y ${minY.toFixed(1)}-${maxY.toFixed(1)}`);
}

// ---------------------------------------------------------------- ปิดแล้วต้องเหมือนเดิม
head('6. ปิดสวิตช์แล้วต้องได้ผลเดิมเป๊ะ');
{
  const mk = (tr) => generatePath({
    savedPolygon: RECT, savedLine: [], obstacles: [blob(30, 20, 6)],
    sweepSpacing: 3, sweepAngle: 0, sweepDirection: 'horizontal',
    sweepStartH: 'top', sweepStartV: 'left', obstacleClearance: 1.0, turnRadius: tr,
  }).waypoints;
  const base = mk(0);
  ok('ไม่ส่งค่ามา = ปิด', JSON.stringify(mk(undefined)) === JSON.stringify(base));
  ok('ส่ง 0 = ปิด และได้จุดเดิมทุกจุด',
    JSON.stringify(mk(0)) === JSON.stringify(base), `${base.length} จุด`);
  ok('เปิดแล้วต้องต่างจากเดิม', JSON.stringify(mk(R)) !== JSON.stringify(base));
  ok('แปลงเล็กเกินกันไม่ได้ ต้องถอยไปใช้ของเดิม ไม่ใช่คืนเส้นทางว่าง', (() => {
    const small = [at(0, 0), at(10, 0), at(10, 10), at(0, 10)];
    const g = generatePath({
      savedPolygon: small, savedLine: [], obstacles: [],
      sweepSpacing: 2, sweepAngle: 0, sweepDirection: 'horizontal',
      sweepStartH: 'top', sweepStartV: 'left', obstacleClearance: 0.3, turnRadius: R,
    });
    return g.waypoints.length > 3 && g.warnings.length > 0 && g.headland === null;
  })());
}

// ---------------------------------------------------------------- แปลงจริง
head('7. แปลงจริงของผู้ใช้');
{
  /**
   * แยกแปลงตัวอย่างในโปรเจกต์ ออกจากแปลงที่ผู้ใช้บันทึกเอง
   *
   * เกณฑ์เป็นเปอร์เซ็นต์ที่วัดรวมทุกแปลง จะขยับทุกครั้งที่ผู้ใช้บันทึกหรือลบแปลง
   * (เจอจริง: ผู้ใช้เพิ่มแปลงสนามกอล์ฟ 4 แปลงซึ่งมีก้อน 33 ก้อนและแถวห่าง 5 ม.
   *  ตัวเลขรวมเลยตกจาก 98% เหลือ 91% ทั้งที่โค้ดไม่ได้เปลี่ยน)
   *
   * เกณฑ์เข้มจึงวัดกับแปลงตัวอย่างที่อยู่ในโปรเจกต์ ซึ่งไม่มีวันหาย
   * ส่วนแปลงของผู้ใช้ยังวัดอยู่ แต่ดูแค่ทิศทางว่า "ดีขึ้นจริงไหม"
   */
  const measure = (list) => {
    let tA = 0; let tB = 0; let tJa = 0; let tJb = 0; let n = 0;
    let turnsOk = 0; let turnsAll = 0;
    for (const { data: d } of list) {
      const cfg = { poly: d.savedPolygon, obstacles: d.obstacles || [],
        spacing: d.sweepSpacing || 3, angle: d.sweepAngle || 0, clearance: MP_DEFAULTS.obstacleClearance };
      const off = build({ ...cfg, turnRadius: 0 });
      const on = build({ ...cfg, turnRadius: R });
      if (off.pts.length < 4 || on.pts.length < 4) continue;
      n += 1;
      tA += off.sharp; tB += on.sharp;
      const j = (p) => checkTrainCollisions(p, geo, { obstacles: cfg.obstacles, step: 0.5 }).jackknifeSteps * 0.5;
      tJa += j(off.pts); tJb += j(on.pts);
      if (on.g.headland) {
        turnsOk += on.g.headland.turns;
        turnsAll += on.g.headland.turns + on.g.headland.straight;
      }
    }
    return { n, tA, tB, tJa, tJb, turnsOk, turnsAll };
  };

  const all = allFields();
  const fix = measure(all.filter((f) => f.dir === FIXTURES));
  const usr = measure(all.filter((f) => f.dir !== FIXTURES));

  console.log(`     แปลงตัวอย่างในโปรเจกต์ ${fix.n} แปลง · มุมเกิน ${fix.tA} -> ${fix.tB}`
    + ` · พ่วงพับ ${fix.tJa.toFixed(0)} -> ${fix.tJb.toFixed(0)} ม. · วงกลับที่วางโค้งได้ ${fix.turnsOk}/${fix.turnsAll}`);
  console.log(`     แปลงที่ผู้ใช้บันทึกเอง ${usr.n} แปลง · มุมเกิน ${usr.tA} -> ${usr.tB}`
    + ` · พ่วงพับ ${usr.tJa.toFixed(0)} -> ${usr.tJb.toFixed(0)} ม. · วงกลับที่วางโค้งได้ ${usr.turnsOk}/${usr.turnsAll}`);

  ok('ทดสอบกับแปลงจริงได้หลายแปลง', fix.n + usr.n >= 3, `${fix.n + usr.n} แปลง`);

  // ---- เกณฑ์เข้ม: เฉพาะแปลงตัวอย่างที่อยู่ในโปรเจกต์ ----
  ok('แปลงตัวอย่าง — มุมที่หักเกินลดลงอย่างน้อยครึ่งหนึ่ง', fix.tB <= fix.tA * 0.5,
    `${fix.tA} -> ${fix.tB}`);
  /**
   * เกณฑ์ 47% ไม่ใช่ 50% — แลกมากับการไม่หลุดออกนอกกรอบ
   * เดิมทำได้ 53% แต่ตอนนั้นเส้นทางยังวิ่งออกนอกกรอบที่ผู้ใช้วาดได้
   * (สิ่งกีดขวางคร่อมขอบแปลง วัดได้ไกลสุด 11.55 ม.)  ตอนนี้มี clipToBoundary
   * ดึงกลับเข้ากรอบ ซึ่งแทนช่วงที่หลุดด้วยทางเลาะขอบที่เป็นเส้นหัก
   */
  ok('แปลงตัวอย่าง — พ่วงพับลดลงอย่างน้อย 47%', fix.tJb <= fix.tJa * 0.53,
    `${fix.tJa.toFixed(0)} -> ${fix.tJb.toFixed(0)} ม.`);
  ok('แปลงตัวอย่าง — วางส่วนโค้งได้อย่างน้อย 95% ของจุดกลับรถ',
    fix.turnsOk >= fix.turnsAll * 0.95, `${fix.turnsOk}/${fix.turnsAll}`);

  // ---- แปลงของผู้ใช้: ดูทิศทาง ไม่ผูกกับตัวเลขที่ขยับตามไฟล์ที่มีอยู่ ----
  if (usr.n > 0) {
    ok('แปลงผู้ใช้ — มุมที่หักเกินลดลงจริง', usr.tB < usr.tA, `${usr.tA} -> ${usr.tB}`);
    ok('แปลงผู้ใช้ — พ่วงพับลดลงจริง', usr.tJb < usr.tJa,
      `${usr.tJa.toFixed(0)} -> ${usr.tJb.toFixed(0)} ม.`);
    /**
     * แปลงที่ก้อนแน่นมาก (สนามกอล์ฟ 33 ก้อน แถวห่าง 5 ม.) ปลายแถวเยื้องกันจน
     * บางคู่ไม่เข้าเงื่อนไข "สวนทางกัน" ของตัวสร้างวงกลับ แล้วต่อตรงแทน
     * จึงวัดที่ 85% ไม่ใช่ 95% เหมือนแปลงตัวอย่าง (วัดได้จริง 59/65 = 91%)
     */
    ok('แปลงผู้ใช้ — วางส่วนโค้งได้อย่างน้อย 85% ของจุดกลับรถ',
      usr.turnsOk >= usr.turnsAll * 0.85, `${usr.turnsOk}/${usr.turnsAll}`);
  }
}

console.log('');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
if (fail > 0) process.exitCode = 1;
