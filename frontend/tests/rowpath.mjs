// ทดสอบตัวสร้างเส้นทางแบบแถวขนาน (rowPath.js)
import * as turf from '@turf/turf';
import {
  extractRows, buildParallelRows, rowOrder, connectRows, uTurn, ROW_DEFAULTS,
} from '../src/lib/rowPath.js';
import { trainGeometry, checkTrainCollisions } from '../src/lib/trailer.js';
import { verifyArcPath } from '../src/lib/arcPath.js';
import { makeLocalFrame, distanceM, pathLengthM } from '../src/lib/geo.js';
import { readField } from './fields.mjs';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); } else { fail += 1; console.log(`  ล้ม   ${name}${extra ? ` — ${extra}` : ''}`); }
};
const head = (t) => { console.log(''); console.log(t); };

const geo = trainGeometry();
const OPT = {
  radius: geo.recommendedRadius,
  overrun: geo.overrun,
  clearance: geo.cfg.trailerW / 2 + 0.3,
  turf,
};
const F = makeLocalFrame([18.81, 98.955]);
const at = (x, y) => F.toLatLng([x, y]);
const audit = (pts, obs = []) => {
  const c = checkTrainCollisions(pts, geo, { obstacles: obs, step: 0.4 });
  const v = verifyArcPath(pts, { radius: 0.5, pivotAngleDeg: 60 });
  return {
    pivots: v.pivotCorners,
    jackM: c.jackknifeSteps * 0.4,
    hitM: c.obstacleHits * 0.4,
    maxHitch: c.maxHitchDeg,
    lenM: pathLengthM(pts),
  };
};

// ---------------------------------------------------------------- uTurn
head('1. เรขาคณิตโค้งกลับหัวแถว');
for (const D of [12, 7, 6.26, 5, 3, 1.35]) {
  const u = uTurn([0, 0], [1, 0], [0, D], [-1, 0], { radius: 3.13, arcSpacing: 0.5 });
  const ahead = 2 * u.radius * Math.sin((u.phiDeg * Math.PI) / 180);
  const err = Math.hypot(u.end[0] - ahead, u.end[1] - D);
  ok(`D=${D} ปลายโค้งลงตำแหน่งพอดี (R=${u.radius.toFixed(2)} φ=${u.phiDeg.toFixed(1)}°)`, err < 1e-6, `คลาด ${err}`);
  ok(`D=${D} รัศมีไม่ต่ำกว่าที่พ่วงทำได้`, u.radius >= 3.13 - 1e-9);
}
{
  const u = uTurn([0, 0], [1, 0], [0, -7], [-1, 0], { radius: 3.13, arcSpacing: 0.5 });
  ok('กลับตัวไปทางฝั่งลบก็ถูกต้อง', Math.abs(u.end[1] + 7) < 1e-6 && Math.abs(u.end[0]) < 1e-6);
}
ok('สองแถวที่ไม่ได้สวนทางกัน คืน null', uTurn([0, 0], [1, 0], [10, 5], [1, 0], {}) === null);
ok('D = 2R พอดี ได้ครึ่งวงกลม (φ = 0)',
  Math.abs(uTurn([0, 0], [1, 0], [0, 6.26], [-1, 0], { radius: 3.13 }).phiDeg) < 1e-6);

// ---------------------------------------------------------------- rowOrder
head('2. ลำดับการเดินแถว');
{
  const a = rowOrder(9, 7, 3.13);
  ok('แถวห่าง 7 ม. (เกิน 2R) เดินเรียงได้เลย', a.skip === 1 && a.ok, JSON.stringify(a.order));
  const b = rowOrder(20, 1.35, 3.13);
  ok('แถวห่าง 1.35 ม. ต้องเว้น 5 แถว', b.skip === 5, `ได้ ${b.skip}`);
  ok('เว้นแถวแล้วระยะข้างพอ', b.ok, `${b.gapM.toFixed(2)} ม.`);
  ok('เก็บครบทุกแถว ไม่ซ้ำไม่ขาด', new Set(b.order).size === 20 && b.order.length === 20);
  const c = rowOrder(3, 1, 3.13);
  ok('แปลงเล็กเกินกว่าจะเว้นได้พอ ต้องบอกว่าไม่ผ่าน', !c.ok);
}

// ---------------------------------------------------------------- แถวขนาน
head('3. สร้างแถวขนานจากแถวเดียว');
{
  const rows = buildParallelRows(at(0, 0), at(70, 0), { spacing: 3, count: 5, side: 1 });
  ok('ได้จำนวนแถวตามที่สั่ง', rows.length === 5);
  const gaps = rows.slice(1).map((r, i) => distanceM(r.a, rows[i].a));
  ok('ระยะห่างเท่ากันทุกคู่', gaps.every((g) => Math.abs(g - 3) < 0.02), gaps.map((g) => g.toFixed(3)).join(','));
  ok('ทุกแถวยาวเท่าแถวต้นแบบ', rows.every((r) => Math.abs(distanceM(r.a, r.b) - 70) < 0.05));
  const flip = buildParallelRows(at(0, 0), at(70, 0), { spacing: 3, count: 2, side: -1 });
  ok('สลับด้านแล้วออกไปคนละทาง',
    Math.sign(F.toXY(flip[1].a)[1]) === -Math.sign(F.toXY(rows[1].a)[1]));
  ok('ค่าที่ใช้ไม่ได้ คืนค่าว่าง', buildParallelRows(at(0, 0), at(70, 0), { spacing: 0, count: 5 }).length === 0);
}

// ---------------------------------------------------------------- ทั้งเส้นทาง
head('4. เส้นทางที่ได้ต้องวิ่งได้จริง (ไม่มีสิ่งกีดขวาง)');
for (const [sp, n] of [[9, 6], [7, 9], [5, 10], [3, 12], [2, 16], [1.35, 20]]) {
  const rows = buildParallelRows(at(0, 0), at(70, 0), { spacing: sp, count: n, side: 1 });
  const r = connectRows(rows, { ...OPT, obstacles: [] });
  const a = audit(r.points);
  ok(`ห่าง ${sp} ม. × ${n} แถว — ไม่มีจุดหยุดหมุน`, a.pivots === 0, `${a.pivots} จุด`);
  ok(`ห่าง ${sp} ม. × ${n} แถว — พ่วงไม่พับ (สูงสุด ${a.maxHitch.toFixed(0)}°)`, a.jackM === 0, `${a.jackM.toFixed(1)} ม.`);
  ok(`ห่าง ${sp} ม. × ${n} แถว — มุมพับต่ำกว่าขีดจำกัดอย่างน้อย 15°`,
    a.maxHitch <= geo.jackknifeDeg - 15, `${a.maxHitch.toFixed(0)}°`);
}

// ---------------------------------------------------------------- สุ่มทดสอบ
head('5. สุ่มรูปแปลงหลายแบบ');
{
  let bad = 0;
  let worst = 0;
  const N = 60;
  let seed = 20260814;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < N; i++) {
    const L = 20 + rnd() * 120;
    const ang = rnd() * Math.PI * 2;
    const sp = 1 + rnd() * 8;
    const n = 3 + Math.floor(rnd() * 18);
    const rows = buildParallelRows(at(0, 0), at(L * Math.cos(ang), L * Math.sin(ang)),
      { spacing: sp, count: n, side: rnd() > 0.5 ? 1 : -1 });
    const r = connectRows(rows, { ...OPT, obstacles: [] });
    const a = audit(r.points);
    worst = Math.max(worst, a.maxHitch);
    if (a.pivots > 0 || a.jackM > 0) {
      bad += 1;
      if (bad <= 3) {
        console.log(`     แปลงยาว ${L.toFixed(0)} ห่าง ${sp.toFixed(2)} × ${n} แถว -> หมุน ${a.pivots} พับ ${a.jackM.toFixed(1)} ม.`);
      }
    }
  }
  ok(`สุ่ม ${N} แปลง ไม่มีจุดหยุดหมุนและพ่วงไม่พับเลย (มุมสูงสุด ${worst.toFixed(0)}°)`, bad === 0, `เสีย ${bad} แปลง`);
}

// ---------------------------------------------------------------- เส้นจริงของผู้ใช้
head('6. เส้นที่ผู้ใช้วาดจริง');
{
  const d = readField('แบบทดสอบการกำหนดเส้น.json');
  const rows = extractRows(d.savedLine, OPT);
  ok('ดึงแถวได้ 9 แถวตามที่วาด', rows.length === 9, `ได้ ${rows.length}`);
  ok('ทุกแถวยาว 60-80 ม.', rows.every((r) => r.len > 60 && r.len < 80));

  // ต่อแถวที่ดึงได้เข้าด้วยกัน — เส้นทางที่เครื่องมือ "แถวขนาน" คืนจริง
  const before = audit(d.savedLine, d.obstacles);
  const joined = connectRows(rows, { ...OPT, obstacles: d.obstacles });
  const after = audit(joined.points, d.obstacles);
  console.log(`     เส้นที่วาด: หมุน ${before.pivots} · พับ ${before.jackM.toFixed(0)} ม. · มุมสูงสุด ${before.maxHitch.toFixed(0)}°`);
  console.log(`     ต่อแล้ว: หมุน ${after.pivots} · พับ ${after.jackM.toFixed(0)} ม. · มุมสูงสุด ${after.maxHitch.toFixed(0)}°`);
  ok('ต่อแถวแล้วไม่มีจุดหยุดหมุนเหลืออยู่', after.pivots === 0, `${after.pivots} จุด`);
  ok('พ่วงไม่พับเลย', after.jackM === 0, `${after.jackM.toFixed(1)} ม.`);
  ok('มุมพับสูงสุดไม่เกิน 70°', after.maxHitch <= 70, `${after.maxHitch.toFixed(0)}°`);
  ok('ทุกแถวถูกต่อครบ', joined.order.length === rows.length,
    `${joined.order.length}/${rows.length} แถว`);
}

// ---------------------------------------------------------------- กรณีขอบ
head('7. กรณีขอบ');
ok('เส้นว่าง', extractRows([], OPT).length === 0);
ok('เส้นสองจุดที่ทับกัน', extractRows([[18.8, 98.9], [18.8, 98.9]], OPT).length === 0);
ok('แถวเดียว ต่อไม่ได้ ต้องคืนเส้นเดิม',
  connectRows([{ a: at(0, 0), b: at(50, 0) }], OPT).points.length === 2);
ok('ไม่มีแถวเลย', connectRows([], OPT).points.length === 0);
ok('เส้นสั้นเกินกว่าจะเป็นแถว ต้องดึงแถวไม่ออก', extractRows([at(0, 0), at(5, 0)], OPT).length === 0);
ok('ค่าปริยายสมเหตุสมผล', ROW_DEFAULTS.radius > 3 && ROW_DEFAULTS.clearance > geo.cfg.trailerW / 2);

console.log('');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
process.exit(fail ? 1 : 0);
