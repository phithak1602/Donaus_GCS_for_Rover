// ตรวจตัวใส่ส่วนโค้ง (lib/arcPath.js)
//
//   node tests/arcpath.mjs
//
// หลักการตรวจ
// -----------
// ไม่เชื่อรายงานที่ filletPath() พิมพ์ออกมาเอง แต่เอา "เส้นทางผลลัพธ์"
// ไปวัดซ้ำด้วย verifyArcPath() ซึ่งคำนวณรัศมีจากสามจุดที่ติดกัน (circumradius)
// ถ้าตัวสร้างมีบั๊ก ตัววัดต้องจับได้


import {
  ARC_DEFAULTS, filletPath, verifyArcPath, sampleArc, sagitta, circumradius,
} from '../src/lib/arcPath.js';
import { trainGeometry, checkTrainCollisions} from '../src/lib/trailer.js';
import { distanceM, makeLocalFrame } from '../src/lib/geo.js';
import { allFields } from './fields.mjs';


let pass = 0;
const fails = [];
const ok = (name, cond, extra = '') => {
  if (cond) pass++;
  else fails.push(`${name}${extra ? ' — ' + extra : ''}`);
};
const near = (name, got, want, tol) =>
  ok(name, Math.abs(got - want) <= tol, `ได้ ${got} คาดว่า ${want} (คลาด ${Math.abs(got - want).toFixed(5)} > ${tol})`);

const f2 = (n) => (Number.isFinite(n) ? n.toFixed(2) : '—');
const f3 = (n) => (Number.isFinite(n) ? n.toFixed(3) : '—');

// พิกัดอ้างอิงสำหรับสร้างเส้นทางทดสอบ (ดอยสะเก็ด)
const BASE = [18.81, 98.955];
const frame0 = makeLocalFrame(BASE);
const at = (x, y) => frame0.toLatLng([x, y]);
/** ระยะบนระนาบท้องถิ่น — ตัวเดียวกับที่ arcPath/trailer ใช้ภายใน
 *
 * ห้ามใช้ distanceM() ตรวจงานนี้ เพราะ geo.js สองตัวใช้แบบจำลองโลกคนละแบบ
 * (ดูหัวข้อ 7 ท้ายไฟล์) ต่างกันได้ถึง 0.57% ในแนวเหนือ-ใต้ ซึ่งมากกว่า
 * ความคลาดที่เรากำลังจะตรวจเสียอีก
 */
const distXY = (a, b) => {
  const p = frame0.toXY(a);
  const q = frame0.toXY(b);
  return Math.hypot(q[0] - p[0], q[1] - p[1]);
};

const R = 3.5;

// ===========================================================================
console.log('\n=== 1. สูตรพื้นฐาน ===');
// ===========================================================================
near('sagitta ของคอร์ด 2 ม. บนวง R=3.5', sagitta(3.5, 2.0), 3.5 - Math.sqrt(12.25 - 1), 1e-12);
ok('คอร์ดยาวกว่าเส้นผ่านศูนย์กลาง = ใช้ไม่ได้', !Number.isFinite(sagitta(1, 5)));
near('circumradius ของสามจุดบนวง R=5', circumradius([5, 0], [0, 5], [-5, 0]), 5, 1e-9);
ok('สามจุดเรียงตรง = รัศมีอนันต์', !Number.isFinite(circumradius([0, 0], [1, 0], [2, 0])));

// ===========================================================================
console.log('=== 2. การซอยส่วนโค้ง ===');
// ===========================================================================
{
  // ครึ่งวงกลม R=4 จาก (4,0) ทวนเข็มไปถึง (-4,0)
  const arc = sampleArc([0, 0], 0, Math.PI, 4, { tolerance: 0.12, maxSpacing: 2.0, minSpacing: 1.0 });
  near('จุดแรกอยู่ที่ต้นส่วนโค้ง', Math.hypot(arc.points[0][0] - 4, arc.points[0][1]), 0, 1e-9);
  const last = arc.points[arc.points.length - 1];
  near('จุดสุดท้ายอยู่ที่ปลายส่วนโค้ง', Math.hypot(last[0] + 4, last[1]), 0, 1e-9);
  ok('ทุกจุดอยู่บนวงกลมจริง',
    arc.points.every((p) => Math.abs(Math.hypot(p[0], p[1]) - 4) < 1e-9));
  ok('ค่าเบี่ยงไม่เกินที่ยอมรับ', arc.sagitta <= 0.12 + 1e-9, `${f3(arc.sagitta)}`);
  ok('คอร์ดไม่ยาวเกิน maxSpacing', arc.chord <= 2.0 + 1e-9, `${f3(arc.chord)}`);
  ok('คอร์ดไม่สั้นกว่า minSpacing', arc.chord >= 1.0 - 1e-9, `${f3(arc.chord)}`);
  console.log(`   ครึ่งวง R=4 (ยาว ${f2(arc.arcLen)} ม.) -> ${arc.n} คอร์ด ยาวคอร์ดละ ${f3(arc.chord)} ม. เบี่ยง ${f3(arc.sagitta)} ม.`);
}
{
  // ข้อ "ห้ามถี่" ต้องชนะข้อ "ห้ามเบี่ยง" เสมอ
  const arc = sampleArc([0, 0], 0, Math.PI / 2, 3, { tolerance: 0.001, maxSpacing: 2.0, minSpacing: 1.2 });
  ok('ตั้งค่าเบี่ยงไว้เข้มมาก แต่ยังไม่ยอมให้จุดถี่กว่าที่กำหนด',
    arc.chord >= 1.2 - 1e-9, `chord=${f3(arc.chord)}`);
  console.log(`   ขอเบี่ยงไม่เกิน 1 มม. บน R=3 -> ระบบยอมให้เบี่ยง ${f3(arc.sagitta)} ม. เพื่อไม่ให้จุดถี่กว่า 1.2 ม.`);
}

// ===========================================================================
console.log('=== 3. มุมฉากขายาว — เคสพื้นฐานที่ต้องเป๊ะ ===');
// ===========================================================================
{
  const L = [at(0, 0), at(50, 0), at(50, 50)];
  const r = filletPath(L, { radius: R, tolerance: 0.12, maxSpacing: 2.0, minSpacing: 1.0 });

  ok('ใส่ส่วนโค้งได้ 1 มุม', r.corners.length === 1 && r.impossible.length === 0);
  near('มุมหักที่วัดได้คือ 90°', r.corners[0].turnDeg, 90, 0.01);
  near('ระยะสัมผัส = R·tan45° = R', r.corners[0].tangentM, R, 0.005);
  near('รัศมีที่ได้ตรงกับที่ขอ', r.corners[0].radius, R, 0.005);

  // ตรวจย้อนจากผลลัพธ์ล้วน ๆ
  const v = verifyArcPath(r.points, { radius: R, pivotAngleDeg: 60, minSpacing: 1.0 });
  ok('ตรวจย้อน: ผ่านทุกข้อ', v.ok, JSON.stringify({ tight: v.tooTight, pivot: v.pivotCorners, close: v.tooClose }));
  near('ตรวจย้อน: รัศมีต่ำสุดตรงกับที่ตั้ง', v.minRadius, R, 0.01);
  ok('ตรวจย้อน: ไม่มีมุมไหนต้อง pivot', v.pivotCorners === 0, `maxTurn=${v.maxTurnDeg.toFixed(1)}°`);

  // จุดสัมผัสต้องอยู่ห่างจากปลายทางถูกต้อง (50 − T = 46.5 ม.)
  near('จุดสัมผัสขาเข้าห่างจากจุดเริ่ม 46.5 ม.', distXY(L[0], r.points[1]), 50 - R, 0.01);
  near('จุดสัมผัสขาออกห่างจากจุดจบ 46.5 ม.',
    distXY(L[2], r.points[r.points.length - 2]), 50 - R, 0.01);

  console.log(`   มุมฉาก R=${R}: ${L.length} จุด -> ${r.points.length} จุด · ` +
    `คอร์ด ${f3(r.corners[0].chordM)} ม. · เบี่ยง ${f3(r.corners[0].sagittaM)} ม. · มุมต่อจุดสูงสุด ${v.maxTurnDeg.toFixed(1)}°`);
}

// ===========================================================================
console.log('=== 4. เคสที่ต้องลดรัศมี / ทำไม่ได้ ===');
// ===========================================================================
{
  // ขายาวข้างละ 2 ม. — ใส่ R=3.5 ไม่ลง ต้องหดลงมา
  const tight = [at(0, 0), at(2, 0), at(2, 2)];
  const r = filletPath(tight, { radius: R });
  ok('รายงานว่าต้องลดรัศมี', r.reducedCount === 1, `reduced=${r.reducedCount}`);
  ok('ยังใส่ส่วนโค้งได้ ไม่ถึงกับทำไม่ได้', r.impossible.length === 0);
  ok('รัศมีที่ได้เล็กกว่าที่ขอ', r.corners[0].radius < R && r.corners[0].radius > 1.5,
    `${f3(r.corners[0].radius)}`);
  const v = verifyArcPath(r.points, { radius: r.corners[0].radius, pivotAngleDeg: 60 });
  ok('ตรวจย้อน: รัศมีที่วัดได้ตรงกับที่รายงาน', Math.abs(v.minRadius - r.corners[0].radius) < 0.01,
    `รายงาน ${f3(r.corners[0].radius)} วัดได้ ${f3(v.minRadius)}`);
  console.log(`   ขา 2 ม. ขอ R=3.5 -> ได้จริง ${f3(r.corners[0].radius)} ม.`);
}
{
  // กลับตัว 180° — ใส่ส่วนโค้งไม่ได้ ต้องบอกให้ชัด ไม่ใช่เงียบ
  const uturn = [at(0, 0), at(30, 0), at(30, 1.35), at(0, 1.35)];
  const r = filletPath(uturn, { radius: R });
  const sharp = r.impossible.filter((x) => x.turnDeg > 80);
  ok('จับมุมกลับตัวได้ครบ', sharp.length === 2, `${JSON.stringify(r.impossible.map((x) => x.turnDeg))}`);
  ok('บอกเหตุผลว่าทำไมทำไม่ได้', r.impossible.every((x) => x.reason && x.reason.length > 10));
  console.log(`   กลับหัวแถวแบบเดิม: ${r.impossible.length} มุมใส่ส่วนโค้งไม่ได้`);
  r.impossible.slice(0, 2).forEach((x) => console.log(`      มุม ${x.turnDeg}° — ${x.reason}`));
}
{
  // ขาเดียวมีสองมุมคนละปลาย ต้องแบ่งขากันให้ลงตัว ส่วนโค้งห้ามทับกัน
  const zig = [at(0, 0), at(10, 0), at(14, 4), at(24, 4)];
  const r = filletPath(zig, { radius: R });
  const v = verifyArcPath(r.points, { radius: Math.min(...r.corners.map((c) => c.radius)) });
  ok('สองมุมบนขาเดียวกันไม่ทับกัน', r.impossible.length === 0 && v.tooTight === 0,
    `impossible=${r.impossible.length} tight=${v.tooTight}`);
  ok('เส้นทางไม่ย้อนกลับตัวเอง', v.maxTurnDeg < 60, `maxTurn=${v.maxTurnDeg.toFixed(1)}°`);
}
{
  // เส้นตรงล้วน ต้องไม่แตะอะไรเลย
  const straight = [at(0, 0), at(20, 0), at(40, 0)];
  const r = filletPath(straight, { radius: R });
  ok('เส้นตรงไม่ถูกแก้', r.corners.length === 0 && r.impossible.length === 0 && r.points.length === 3);
}
{
  // จุดซ้ำติดกัน ต้องไม่ทำให้พัง
  const dup = [at(0, 0), at(0, 0), at(20, 0), at(20, 0), at(20, 20)];
  const r = filletPath(dup, { radius: R });
  ok('จุดซ้ำไม่ทำให้พัง', r.corners.length === 1 && r.impossible.length === 0);
  ok('เส้นทางว่าง/สั้นเกินไป ไม่ throw',
    filletPath([], {}).points.length === 0 && filletPath([at(0, 0), at(1, 0)], {}).points.length === 2);
}

// ===========================================================================
console.log('=== 5. ตัวคุมจำนวนจุด: ระยะห่างบนส่วนโค้ง ===');
// ===========================================================================
{
  const L = [at(0, 0), at(50, 0), at(50, 50)];
  console.log('    ระยะจุดสูงสุด | จุดในโค้ง | คอร์ดจริง | เบี่ยงจริง');
  console.log('   ---------------+-----------+-----------+-----------');
  const rows = [];
  for (const ms of [1.0, 1.5, 2.0, 2.5, 3.0]) {
    const r = filletPath(L, { radius: R, maxSpacing: ms, minSpacing: 1.0, tolerance: 0.5, maxTurnPerPointDeg: 180 });
    const c = r.corners[0];
    rows.push({ ms, pts: c.points, chord: c.chordM, sag: c.sagittaM });
    console.log(`    ${ms.toFixed(1).padStart(11)} ม. | ${String(c.points).padStart(9)} | ${f3(c.chordM).padStart(9)} | ${f3(c.sagittaM).padStart(9)}`);
  }
  ok('ยอมให้จุดห่างขึ้น = ใช้จุดน้อยลง', rows.every((r, i) => i === 0 || r.pts <= rows[i - 1].pts));
  ok('จุดห่างขึ้น = เบี่ยงมากขึ้น', rows[rows.length - 1].sag > rows[0].sag);
}

// ===========================================================================
console.log('\n=== 6. เส้นทางที่ออกแบบมาให้ใส่ส่วนโค้งได้ -> พ่วงต้องไม่พับเลย ===');
// ===========================================================================
//
// นี่คือข้อพิสูจน์ว่าตัวใส่ส่วนโค้ง "ใช้ได้จริง" เมื่อเส้นทางเอื้อให้ทำ
// (มุมไม่เกิน 150° และขายาวพอ) ซึ่งเป็นสิ่งที่เฟส 3 จะสร้างให้
{
  const geoT = trainGeometry();
  // บันไดมุมฉาก ขายาว 30 ม. — ทุกมุมใส่ส่วนโค้งได้สบาย
  const stair = [at(0, 0), at(30, 0), at(30, 30), at(60, 30), at(60, 60), at(90, 60)];

  const before = checkTrainCollisions(stair, geoT, { obstacles: [], step: 0.3, maxTurnDeg: 2 });
  const r = filletPath(stair, { radius: R, tolerance: 0.12, maxSpacing: 2.0, minSpacing: 1.0 });
  const after = checkTrainCollisions(r.points, geoT, { obstacles: [], step: 0.3, maxTurnDeg: 2 });
  const v = verifyArcPath(r.points, { radius: R, pivotAngleDeg: 60, minSpacing: 1.0 });

  console.log(`   ก่อนใส่ส่วนโค้ง: มุมพับสูงสุด ${before.maxHitchDeg.toFixed(1)}° · ขาที่พับเกินขีด ${before.jackknifeLegs}`);
  console.log(`   หลังใส่ส่วนโค้ง: มุมพับสูงสุด ${after.maxHitchDeg.toFixed(1)}° · ขาที่พับเกินขีด ${after.jackknifeLegs}`);
  console.log(`   จุด ${stair.length} -> ${r.points.length} · รัศมีต่ำสุดที่วัดได้ ${f3(v.minRadius)} ม. · มุมต่อจุดสูงสุด ${v.maxTurnDeg.toFixed(1)}°`);

  // ตัวจำลองหมุนอยู่กับที่ที่ทุก waypoint = กรณีเลวร้ายสุด ของจริงจะดีกว่านี้
  //     มุมพับที่จำลองได้ ≈ สูตรโค้งเรียบ + 0.87 × องศาต่อจุด
  const bound = geoT.hitchAngleAtPlan + v.maxTurnDeg;
  console.log(`   ขอบบน = สูตรโค้งเรียบ ${geoT.hitchAngleAtPlan.toFixed(1)}° + องศาต่อจุด ${v.maxTurnDeg.toFixed(1)}° = ${bound.toFixed(1)}° · จำลองได้ ${after.maxHitchDeg.toFixed(1)}°`);

  ok('ก่อนใส่ส่วนโค้ง พ่วงพับเกินขีดจริง', before.jackknifeLegs > 0, `${before.jackknifeLegs}`);
  ok('หลังใส่ส่วนโค้ง พ่วงไม่พับเลย', after.jackknifeLegs === 0, `${after.jackknifeLegs}`);
  ok('มุมพับที่จำลองได้อยู่ในขอบเขตที่พิสูจน์ไว้',
    after.maxHitchDeg > geoT.hitchAngleAtPlan && after.maxHitchDeg <= bound,
    `จำลอง ${after.maxHitchDeg.toFixed(1)}° ขอบบน ${bound.toFixed(1)}°`);
  ok('แม้กรณีเลวร้ายสุด ก็ยังห่างจากมุมที่ชนจริงพอสมควร',
    geoT.jackknifeDeg - after.maxHitchDeg > 15,
    `เหลือ ${(geoT.jackknifeDeg - after.maxHitchDeg).toFixed(1)}°`);
  ok('ทุกมุมใส่ส่วนโค้งได้ครบ', r.impossible.length === 0 && r.reducedCount === 0);
  ok('ตรวจย้อนผ่านทุกข้อ', v.ok);
  ok('ไม่มีจุดถี่กว่าที่กำหนด', v.tooClose === 0 && v.minSpacingM >= 1.0 - 1e-6, `min=${f3(v.minSpacingM)}`);
  ok('องศาต่อจุดไม่เกินที่ตั้งไว้', v.maxTurnDeg <= ARC_DEFAULTS.maxTurnPerPointDeg + 0.01,
    `${v.maxTurnDeg.toFixed(1)}°`);
}

// การลู่เข้า: ซอยโค้งละเอียดขึ้น มุมพับที่จำลองได้ต้องเข้าหาสูตรโค้งเรียบ
// นี่คือข้อพิสูจน์ว่าส่วนที่เกินมาคือ "การซอยโค้งเป็นเหลี่ยม" ไม่ใช่บั๊ก
{
  const geoT = trainGeometry();
  const target = geoT.hitchAngleAtPlan;
  const L = [at(0, 0), at(80, 0), at(80, 80)];
  const errs = [];
  console.log('   ลู่เข้า (มุมฉาก R=3.5): องศาต่อจุด -> มุมพับจำลอง');
  for (const ms of [2.0, 1.0, 0.5, 0.25]) {
    const rr = filletPath(L, { radius: R, minSpacing: 0.001, maxSpacing: ms, tolerance: 10, mergeEps: 0.001, maxTurnPerPointDeg: 180 });
    const vv = verifyArcPath(rr.points, { radius: R });
    const sim = checkTrainCollisions(rr.points, geoT, { obstacles: [], step: 0.05, maxTurnDeg: 2 }).maxHitchDeg;
    errs.push(sim - target);
    console.log(`      ${vv.maxTurnDeg.toFixed(2).padStart(6)}° -> ${sim.toFixed(2).padStart(6)}° (เกินสูตร ${(sim - target).toFixed(2)}°)`);
  }
  for (let i = 1; i < errs.length; i++) {
    ok(`ซอยละเอียดขึ้น ค่าเกินลดลง (รอบ ${i})`, errs[i] < errs[i - 1],
      `${errs[i - 1].toFixed(2)} -> ${errs[i].toFixed(2)}`);
  }
  ok('ซอยละเอียดสุดแล้วค่าเกินเหลือไม่ถึง 15% ของตอนหยาบสุด',
    errs[errs.length - 1] < errs[0] * 0.15, `${errs[0].toFixed(2)} -> ${errs[errs.length - 1].toFixed(2)}`);
}

// ===========================================================================
console.log('\n=== 7. แปลงงานจริง: ใส่ส่วนโค้งให้เส้นทางเดิม ===');
// ===========================================================================
const geo = trainGeometry();
console.log(`   ใช้ R = ${f2(R)} ม. · ระยะจุดบนโค้ง 1.0–2.0 ม. · มุมพับที่ยอมได้ ${geo.jackknifeDeg}°\n`);

const padE = (s, n) => String(s).padEnd(n);
const padS = (s, n) => String(s).padStart(n);
console.log(`   ${padE('แปลง', 26)} ${padS('จุดเดิม', 7)} ${padS('จุดใหม่', 7)} ${padS('โค้งได้', 7)} ${padS('ลด R', 6)} ${padS('ทำไม่ได้', 8)} | ${padS('พับ-ก่อน', 8)} ${padS('พับ-หลัง', 8)}`);
console.log(`   ${'-'.repeat(26)} ${'-'.repeat(7)} ${'-'.repeat(7)} ${'-'.repeat(7)} ${'-'.repeat(6)} ${'-'.repeat(8)} + ${'-'.repeat(8)} ${'-'.repeat(8)}`);

let files = [];
try {
  files = allFields().map((f) => f.name);
} catch (e) { /* ไม่มีโฟลเดอร์ก็ข้าม */ }

const rows = [];
for (const file of files) {
  let data;
  data = (allFields().find((f) => f.name === file) || {}).data;
  if (!data) continue;
  const wps = data.generatedWaypoints || [];
  if (wps.length < 3) continue;

  const before = checkTrainCollisions(wps, geo, { obstacles: [], step: 0.4, maxTurnDeg: 5 });
  const r = filletPath(wps, { radius: R, tolerance: 0.12, maxSpacing: 2.0, minSpacing: 1.0 });
  const after = checkTrainCollisions(r.points, geo, { obstacles: [], step: 0.4, maxTurnDeg: 5 });
  const v = verifyArcPath(r.points, { radius: 1.0, pivotAngleDeg: 60 });

  rows.push({
    name: file.replace(/\.json$/, ''),
    before: wps.length, after: r.points.length,
    done: r.corners.length, reduced: r.reducedCount, imp: r.impossible.length,
    jackBefore: before.jackknifeLegs, jackAfter: after.jackknifeLegs,
    pivotAfter: v.pivotCorners, minSpacing: v.minSpacingM,
  });
  console.log(`   ${padE(rows[rows.length - 1].name.slice(0, 26), 26)} ${padS(wps.length, 7)} ${padS(r.points.length, 7)} ${padS(r.corners.length, 7)} ${padS(r.reducedCount, 6)} ${padS(r.impossible.length, 8)} | ${padS(before.jackknifeLegs, 8)} ${padS(after.jackknifeLegs, 8)}`);
}

if (rows.length) {
  const t = rows.reduce((a, r) => ({
    before: a.before + r.before, after: a.after + r.after, done: a.done + r.done,
    reduced: a.reduced + r.reduced, imp: a.imp + r.imp,
    jackBefore: a.jackBefore + r.jackBefore, jackAfter: a.jackAfter + r.jackAfter,
  }), { before: 0, after: 0, done: 0, reduced: 0, imp: 0, jackBefore: 0, jackAfter: 0 });

  console.log(`\n   รวม ${rows.length} แปลง`);
  console.log(`     ใส่ส่วนโค้งสำเร็จ                : ${t.done} มุม (ต้องลดรัศมี ${t.reduced} มุม)`);
  console.log(`     ใส่ส่วนโค้งไม่ได้                : ${t.imp} มุม  <- งานของเฟส 3`);
  console.log(`     ขาที่พ่วงพับเกินขีด ก่อน -> หลัง : ${t.jackBefore} -> ${t.jackAfter} ` +
    `(ลดลง ${(100 * (1 - t.jackAfter / Math.max(1, t.jackBefore))).toFixed(0)}%)`);
  console.log(`     จำนวนจุด ก่อน -> หลัง            : ${t.before} -> ${t.after} ` +
    `(${t.after > t.before ? '+' : ''}${(100 * (t.after / t.before - 1)).toFixed(0)}%)`);

  console.log('');
  console.log('   สรุป: ใส่ส่วนโค้งทับเส้นทางเดิม "ไม่พอ" ที่จะแก้ปัญหา');
  console.log('     เพราะมุมกลับหัวแถว 180° ใส่ส่วนโค้งไม่ได้ไม่ว่าขาจะยาวแค่ไหน (พิสูจน์ในข้อ 4)');
  console.log('     และเส้นทางเดิมวางแถวห่างกัน ~1.35 ม. ซึ่งสั้นเกินกว่าจะรองรับ R=3.5 ม.');
  console.log('     -> ต้อง "สร้างเส้นทางใหม่" ตั้งแต่ต้น ไม่ใช่แก้ทีหลัง = งานของเฟส 3');

  ok('ทุกแปลงใส่ส่วนโค้งได้อย่างน้อยบางมุม', rows.every((r) => r.done > 0));
  ok('ยังเหลือมุมที่ทำไม่ได้ = ยืนยันว่าต้องสร้างเส้นทางใหม่', t.imp > 0);
  ok('เส้นทางที่ได้ไม่มีจุดซ้อนกันที่ตัวใส่ส่วนโค้งสร้างขึ้นเอง',
    rows.every((r) => r.minSpacing >= 0.049),
    `ชิดสุด ${f3(Math.min(...rows.map((r) => r.minSpacing)))} ม.`);
}

// ===========================================================================
console.log('\n=== 8. หมายเหตุ: geo.js สองตัววัดระยะไม่ตรงกัน (ของเดิม ไม่ได้แก้) ===');
// ===========================================================================
//
// เจอระหว่างเขียนเทสต์นี้ ไม่ใช่ปัญหาของฟีเจอร์พ่วง แต่ควรรู้ไว้
//
//   distanceM()       ใช้ haversine บนทรงกลมรัศมี 6,378,137 ม. (รัศมีที่เส้นศูนย์สูตร)
//   makeLocalFrame()  ใช้สูตรความยาวเส้นเมริเดียนของ WGS84 ซึ่งแม่นกว่า
//
// ที่ละติจูด 18.81° สองตัวนี้ต่างกันในแนวเหนือ-ใต้ ~0.57%
// (backend/app/state.py ใช้รัศมี 6,371,000 อีกค่าหนึ่ง ต่างจาก frontend อีก 0.11%)
{
  const north = at(0, 1000);
  const east = at(1000, 0);
  const dN = distanceM(BASE, north);
  const dE = distanceM(BASE, east);
  console.log(`   เหนือ-ใต้ 1000 ม. -> distanceM บอก ${dN.toFixed(1)} ม. (คลาด ${((dN / 1000 - 1) * 100).toFixed(3)}%)`);
  console.log(`   ตะวันออก-ตก 1000 ม. -> distanceM บอก ${dE.toFixed(1)} ม. (คลาด ${((dE / 1000 - 1) * 100).toFixed(3)}%)`);
  console.log('   ผลกระทบ: ระยะทางภารกิจกับเวลาประมาณการสูงเกินจริงได้ถึง 0.57%');
  console.log('            (ภารกิจ 24 กม. = คลาด ~137 ม. / ~5 นาที) — ยังไม่ได้แก้ รอตัดสินใจ');
  ok('ยืนยันว่ามีความคลาดอยู่จริง ไม่ใช่เข้าใจผิด', Math.abs(dN / 1000 - 1) > 0.004);
  ok('ตัวใส่ส่วนโค้งไม่ได้รับผลกระทบ (ใช้ระนาบท้องถิ่นล้วน)',
    Math.abs(distXY(BASE, north) - 1000) < 1e-6);
}

// ===========================================================================
console.log(`\n${'='.repeat(70)}`);
console.log(`ผ่าน ${pass} / ล้มเหลว ${fails.length}`);
fails.forEach((f) => console.log('   ✗ ' + f));
console.log('='.repeat(70) + '\n');
process.exit(fails.length ? 1 : 0);
