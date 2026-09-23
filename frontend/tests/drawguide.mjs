// ตรวจคณิตศาสตร์ของไกด์ระหว่างวาด (lib/drawGuide.js)
//
//   npm run test:guide

import { turnAt, draftSummary, legLengths, compassName, parallelGap } from '../src/lib/drawGuide.js';
import { makeLocalFrame } from '../src/lib/geo.js';

const F = makeLocalFrame([18.81, 98.955]);
const at = (x, y) => F.toLatLng([x, y]);   // x = ตะวันออก, y = เหนือ (เมตร)

let pass = 0;
const fails = [];
const ok = (n, c, e = '') => { if (c) pass++; else fails.push(`${n}${e ? ' — ' + e : ''}`); };
const near = (n, got, want, tol) =>
  ok(n, Math.abs(got - want) <= tol, `ได้ ${got.toFixed(3)} คาดว่า ${want} (คลาด ${Math.abs(got - want).toFixed(3)})`);

console.log('\n=== 1. มุมเลี้ยว: เครื่องหมายและขนาด ===');
console.log('   (บวก = เลี้ยวขวา · ลบ = เลี้ยวซ้าย)');
{
  // วิ่งไปทางตะวันออกแล้วหักไปเหนือ = เลี้ยวซ้าย 90°
  const left = turnAt(at(0, 0), at(10, 0), at(10, 10));
  // วิ่งไปทางตะวันออกแล้วหักไปใต้ = เลี้ยวขวา 90°
  const right = turnAt(at(0, 0), at(10, 0), at(10, -10));
  console.log(`   ตะวันออก -> เหนือ : ${left.toFixed(1)}°  (ซ้าย)`);
  console.log(`   ตะวันออก -> ใต้   : ${right.toFixed(1)}°  (ขวา)`);
  near('เลี้ยวซ้าย 90° ได้ค่าลบ', left, -90, 0.6);
  near('เลี้ยวขวา 90° ได้ค่าบวก', right, 90, 0.6);
  near('ตรงต่อไป = 0°', turnAt(at(0, 0), at(10, 0), at(20, 0)), 0, 0.01);

  // กลับหัวแถวแบบเดิม (แถวห่าง 1.35 ม.) = หัก 90° สองครั้ง
  const u1 = turnAt(at(0, 0), at(30, 0), at(30, 1.35));
  const u2 = turnAt(at(30, 0), at(30, 1.35), at(0, 1.35));
  console.log(`   กลับหัวแถว 2 มุม  : ${u1.toFixed(0)}° แล้ว ${u2.toFixed(0)}°  (รวม ${Math.abs(u1) + Math.abs(u2)}°)`);
  near('มุมกลับหัวแถวมุมแรก 90°', Math.abs(u1), 90, 0.6);
  near('มุมกลับหัวแถวมุมสอง 90°', Math.abs(u2), 90, 0.6);
}

console.log('\n=== 2. ความยาวช่วง ===');
{
  const legs = legLengths([at(0, 0), at(30, 0), at(30, 40)]);
  console.log(`   ช่วง 1: ${legs[0].toFixed(2)} ม. · ช่วง 2: ${legs[1].toFixed(2)} ม.`);
  near('ช่วงแนวตะวันออก-ตก 30 ม.', legs[0], 30, 0.05);
  // แนวเหนือ-ใต้ distanceM คลาดจากระนาบท้องถิ่น ~0.57% (บั๊กเก่าของ geo.js)
  near('ช่วงแนวเหนือ-ใต้ 40 ม.', legs[1], 40, 0.3);
}

console.log('\n=== 3. สรุประหว่างวาด ===');
{
  const pts = [at(0, 0), at(30, 0), at(30, 20)];
  const s = draftSummary(pts, null, null);
  console.log(`   จุด ${s.count} · รวม ${s.total.toFixed(1)} ม. · ช่วงล่าสุด ${s.lastLeg.toFixed(1)} ม. · ชันสุด ${s.sharpest.toFixed(0)}°`);
  ok('นับจุดถูก', s.count === 3);
  near('ระยะรวม', s.total, 50, 0.2);
  near('ช่วงล่าสุด', s.lastLeg, 20, 0.2);
  near('มุมชันสุด', s.sharpest, 90, 0.6);

  // จุดที่เมาส์ชี้ต้องถูกนับรวมด้วย
  const withPreview = draftSummary(pts, at(10, 20), null);
  ok('นับจุดที่เมาส์ชี้รวมด้วย', withPreview.count === 4, `${withPreview.count}`);
  ok('ระยะรวมเพิ่มขึ้นเมื่อมีจุดพรีวิว', withPreview.total > s.total);

  // ยังไม่ได้คลิกอะไรเลย
  const empty = draftSummary([], null, null);
  ok('ยังไม่มีจุด: ไม่พัง', empty.count === 0 && empty.total === 0 && empty.sharpest === null);
  ok('มีจุดเดียว: ไม่พัง', draftSummary([at(0, 0)], null, null).total === 0);
}

console.log('\n=== 4. เตือนเมื่อมุมชันเกินที่พ่วงรับได้ ===');
{
  const limit = 80;   // มุมพับสูงสุดที่วัดจากรถจริง
  const sharp = [at(0, 0), at(30, 0), at(30, 1.35), at(0, 1.35)];   // กลับหัวแถวแบบเดิม
  const gentle = [at(0, 0), at(30, 0), at(45, 10), at(60, 10)];      // หักเบา ๆ

  const a = draftSummary(sharp, null, limit);
  const b = draftSummary(gentle, null, limit);
  console.log(`   กลับหัวแถวแบบเดิม : ชันสุด ${a.sharpest.toFixed(0)}° · เกินขีด ${a.overLimit} มุม`);
  console.log(`   เส้นหักเบา ๆ      : ชันสุด ${b.sharpest.toFixed(0)}° · เกินขีด ${b.overLimit} มุม`);
  ok('จับได้ว่ากลับหัวแถวแบบเดิมเกินขีด', a.overLimit === 2, `${a.overLimit}`);
  ok('เส้นหักเบา ๆ ไม่เกินขีด', b.overLimit === 0, `${b.overLimit}`);
  ok('ไม่ส่งขีดจำกัดมา = ไม่เตือน', draftSummary(sharp, null, null).overLimit === 0);
}

console.log('\n=== 5. ระยะห่างระหว่างแนวที่ขนานกัน ===');
{
  // วาดแนวกวาดเอง: ไปทางตะวันออก 40 ม. -> ขึ้น 1.35 ม. -> กลับทางตะวันตก
  const rows = [at(0, 0), at(40, 0), at(40, 1.35)];
  const gap = parallelGap(rows, at(0, 1.35));
  console.log(`   สองแนวห่าง 1.35 ม. -> วัดได้ ${gap === null ? 'null' : gap.toFixed(3)} ม.`);
  near('วัดระยะห่างแนวขนานได้ถูก', gap, 1.35, 0.02);

  near('แนวห่าง 3 ม. วัดได้ถูก', parallelGap([at(0, 0), at(40, 0), at(40, 3)], at(0, 3)), 3, 0.05);
  ok('ยังไม่มีแนวก่อนหน้า = null', parallelGap([at(0, 0), at(10, 0)], at(10, 10)) === null);
  // แนวขนานที่อยู่ไกลก็ยังนับ (คืนค่าที่ใกล้ที่สุดเสมอ)
  // ระยะวัดจาก "จุดกึ่งกลางช่วงปัจจุบัน" ถึงช่วงก่อนหน้า จึงเป็นระยะถึงปลายช่วงเมื่อเลยออกไปแล้ว
  {
    const farGap = parallelGap([at(0, 0), at(40, 0), at(40, 40)], at(80, 40));
    ok('แนวขนานที่อยู่ไกลก็ยังวัดได้', farGap > 30 && Number.isFinite(farGap), `${farGap}`);
  }
  // แนวที่ตั้งฉากกันจริง ๆ ต้องไม่นับ
  ok('แนวที่ตั้งฉากกัน = ไม่นับ',
    parallelGap([at(0, 0), at(40, 0), at(40, 10)], at(40, 30)) === null,
    `${parallelGap([at(0, 0), at(40, 0), at(40, 10)], at(40, 30))}`);

  const s3 = draftSummary(rows, at(0, 1.35), 80);
  near('สรุปมีระยะห่างแนวด้วย', s3.gap, 1.35, 0.02);
  console.log(`   สรุประหว่างวาด: ${s3.count} จุด · รวม ${s3.total.toFixed(1)} ม. · ห่างแนวก่อน ${s3.gap.toFixed(2)} ม.`);
}

console.log('\n=== 6. ชื่อทิศ ===');
{
  const cases = [[0, 'เหนือ'], [90, 'ตะวันออก'], [180, 'ใต้'], [270, 'ตะวันตก'], [359, 'เหนือ']];
  cases.forEach(([d, want]) => ok(`${d}° = ${want}`, compassName(d) === want, compassName(d)));
  console.log('   ' + cases.map(([d]) => `${d}°=${compassName(d)}`).join(' · '));
}

console.log(`\n${'='.repeat(60)}`);
console.log(`ผ่าน ${pass} / ล้มเหลว ${fails.length}`);
fails.forEach((f) => console.log('   ✗ ' + f));
console.log('='.repeat(60) + '\n');
process.exit(fails.length ? 1 : 0);
