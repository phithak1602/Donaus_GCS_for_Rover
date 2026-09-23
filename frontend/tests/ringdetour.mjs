// ==========================================
// เดินอ้อมสิ่งกีดขวางแบบแนบตามรูปทรงจริง
// ==========================================
//
// ปัญหาที่แก้
// ----------
// ตัวเดินอ้อมเดิม (arcDetour.js) แทนก้อนทุกรูปด้วย "วงกลมที่ล้อมรอบ"
// ซึ่งพอดีกับก้อนกลม แต่ก้อนที่ยาวเรียวจะกลายเป็นวงใหญ่เกินจริงมาก
//
//      แถวยาว 100 ม. ผ่ากลางก้อน · รัศมีเลี้ยว 1 ม. · เผื่อ 1 ม.
//          สี่เหลี่ยม 60x4  เบี่ยงออกข้าง 31.9 ม. ทั้งที่ควรแค่ ~3 ม.
//
// สิ่งที่ต้องรับประกัน
//   1. ก้อนกลมต้องได้ผลเท่าเดิม (ไม่ทำของที่ดีอยู่แล้วพัง)
//   2. ก้อนเหลี่ยม/ยาว ต้องเบี่ยงออกน้อยลงอย่างมีนัยสำคัญ
//   3. ห้ามตัดผ่านก้อนเด็ดขาด
//   4. มุมต่อจุดต้องไม่เกินขีดที่บอร์ดหยุดหมุน
//   5. ถ้าทำไม่ได้ ต้องบอกว่าทำไม่ได้ (blocked) ไม่ใช่คืนเส้นทางพัง ๆ

import * as turf from '@turf/turf';

import { rowWithArcDetours } from '../src/lib/arcDetour.js';
import { rowWithRingDetours } from '../src/lib/ringDetour.js';
import { makeLocalFrame, pathLengthM, bearingDeg, angleDiff } from '../src/lib/geo.js';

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
const blob = (cx, cy, r, k = 20) => Array.from({ length: k }, (_, i) =>
  at(cx + r * Math.cos((i * 2 * Math.PI) / k), cy + r * Math.sin((i * 2 * Math.PI) / k)));
const ring = (c) => {
  const r = c.map((p) => [p[1], p[0]]);
  r.push(r[0]);
  return turf.polygon([r]);
};
const buffered = (poly, m) =>
  turf.buffer(ring(poly), m, { units: 'meters' }).geometry.coordinates[0].map((c) => [c[1], c[0]]);

const turnAt = (P, i) =>
  Math.abs(angleDiff(bearingDeg(P[i - 1], P[i]), bearingDeg(P[i], P[i + 1])));

/** วัดผลของทางอ้อมหนึ่งเส้น */
function measure(r, poly, rowY) {
  if (!r || r.blocked || !r.points || r.points.length < 2) return null;
  const xy = r.points.map((p) => F.toXY(p));
  let off = 0;
  for (const q of xy) off = Math.max(off, Math.abs(q[1] - rowY));
  let mx = 0;
  for (let i = 1; i < r.points.length - 1; i += 1) mx = Math.max(mx, turnAt(r.points, i));
  const strict = ring(poly);
  let cut = 0;
  for (let i = 1; i < r.points.length; i += 1) {
    const seg = turf.lineString([
      [r.points[i - 1][1], r.points[i - 1][0]],
      [r.points[i][1], r.points[i][0]],
    ]);
    if (turf.booleanIntersects(seg, strict)) cut += 1;
  }
  return { off, mx, cut, len: pathLengthM(r.points), n: r.points.length };
}

const OPT = { radius: 1.0, arcSpacing: 1.2 };
const ROW_Y = 30;
const runRow = (fn, rings) => fn(at(0, ROW_Y), at(100, ROW_Y), rings, OPT);

console.log('==========================================================');
console.log('  ทางอ้อมแบบแนบตามรูปทรงสิ่งกีดขวาง');
console.log('==========================================================');

// ===========================================================================
head('1. เทียบกับวิธีเดิมทีละรูปทรง');
// ===========================================================================
console.log('     รูปทรง                วงกลมเดิม  แนบรูปทรง   ดีขึ้น');
console.log('     ---------------------------------------------------');
{
  const SHAPES = [
    { n: 'วงกลม r=8', poly: blob(50, 30, 8), expect: 'same' },
    { n: 'จัตุรัส 16x16', poly: rect(42, 22, 16, 16), expect: 'better' },
    { n: 'สี่เหลี่ยมยาว 40x6', poly: rect(30, 27, 40, 6), expect: 'better' },
    { n: 'สี่เหลี่ยมยาวมาก 60x4', poly: rect(20, 28, 60, 4), expect: 'better' },
  ];
  SHAPES.forEach((s) => {
    const rings = [buffered(s.poly, 1.0)];
    const a = measure(runRow(rowWithArcDetours, rings), s.poly, ROW_Y);
    const b = measure(runRow(rowWithRingDetours, rings), s.poly, ROW_Y);
    ok(`${s.n}: วิธีใหม่วางทางอ้อมได้`, !!b);
    if (!a || !b) return;
    console.log(`     ${s.n.padEnd(22)}${a.off.toFixed(1).padStart(7)} ม.${b.off.toFixed(1).padStart(9)} ม.`
      + `${(((a.off - b.off) / a.off) * 100).toFixed(0).padStart(8)}%`);
    ok(`${s.n}: ไม่ตัดผ่านก้อน`, b.cut === 0, `ตัด ${b.cut} ช่วง`);
    ok(`${s.n}: มุมต่อจุดไม่เกิน 60° (ไม่ทำให้รถหยุดหมุน)`, b.mx <= 60, `${b.mx.toFixed(0)}°`);
    if (s.expect === 'same') {
      // ก้อนกลมคือกรณีที่วิธีเดิมทำได้ดีอยู่แล้ว ห้ามแย่ลง
      ok(`${s.n}: ก้อนกลม -> ได้ผลพอ ๆ กับวิธีเดิม`, b.off <= a.off * 1.05,
        `${a.off.toFixed(1)} -> ${b.off.toFixed(1)} ม.`);
    } else {
      ok(`${s.n}: เบี่ยงออกน้อยลงอย่างน้อย 20%`, b.off <= a.off * 0.8,
        `${a.off.toFixed(1)} -> ${b.off.toFixed(1)} ม.`);
    }
  });
}

// ===========================================================================
head('2. ก้อนยาวเรียวต้องอ้อมแค่ตามความหนาจริง');
// ===========================================================================
{
  /**
   * ก้อนหนา 4 ม. + เผื่อ 1 ม. = ครึ่งความหนา 3 ม.
   * ทางอ้อมจึงควรเบี่ยงราว 3 ม. ไม่ใช่ครึ่งความยาว
   */
  const poly = rect(20, 28, 60, 4);
  const b = measure(runRow(rowWithRingDetours, [buffered(poly, 1.0)]), poly, ROW_Y);
  ok('ก้อน 60x4 เบี่ยงออกไม่เกิน 5 ม. (ครึ่งความหนา + เผื่อ)', b && b.off <= 5,
    b ? `${b.off.toFixed(1)} ม.` : 'ทำไม่ได้');
  ok('ความยาวแถวเพิ่มขึ้นไม่เกิน 10% จากเส้นตรง', b && b.len <= 110,
    b ? `${b.len.toFixed(1)} ม.` : '—');
}

// ===========================================================================
head('3. ก้อนที่ไม่ได้ขวางแถว ต้องข้ามไปเฉย ๆ');
// ===========================================================================
{
  /**
   * เคยพลาดตรงนี้: ก้อนที่อยู่คนละแถวถูกนับเป็น "อ้อมไม่ได้" ทั้งแถว
   * ทำให้แถวที่โล่งสนิทถูกปฏิเสธไปด้วย แล้วถอยไปใช้วิธีเดิมโดยไม่จำเป็น
   * (ใช้วิธีใหม่ได้แค่ 3 จาก 27 แถว ทั้งที่ควรได้เกือบทั้งหมด)
   */
  const far = buffered(rect(30, 50, 50, 8), 1.0);   // อยู่ที่ y=50 ห่างจากแถว y=30
  const r = runRow(rowWithRingDetours, [far]);
  ok('ก้อนอยู่คนละแถว -> ไม่ถือว่าอ้อมไม่ได้', r.blocked === false, 'blocked=true');
  ok('ก้อนอยู่คนละแถว -> ไม่ต้องอ้อมเลย', r.detours === 0, `อ้อม ${r.detours} ครั้ง`);
  ok('ก้อนอยู่คนละแถว -> เส้นทางยังเป็นเส้นตรง', r.points.length === 2,
    `${r.points.length} จุด`);

  // ก้อนใกล้ ๆ แต่ยังไม่ถึงแถว
  const near = buffered(rect(30, 33, 50, 8), 1.0);  // ขอบล่างอยู่ y=32
  const r2 = runRow(rowWithRingDetours, [near]);
  ok('ก้อนเฉียดแถวแต่ไม่ทับ -> ไม่ต้องอ้อม', r2.blocked === false && r2.detours === 0);
}

// ===========================================================================
head('4. หลายก้อนในแถวเดียว');
// ===========================================================================
{
  const p1 = rect(15, 27, 15, 6);
  const p2 = rect(60, 27, 15, 6);
  const r = runRow(rowWithRingDetours, [buffered(p1, 1.0), buffered(p2, 1.0)]);
  ok('สองก้อนแยกกัน -> อ้อมได้ทั้งคู่', !r.blocked && r.detours === 2,
    `blocked=${r.blocked} อ้อม ${r.detours}`);
  if (!r.blocked) {
    const m1 = measure(r, p1, ROW_Y);
    const m2 = measure(r, p2, ROW_Y);
    ok('ไม่ตัดผ่านก้อนที่หนึ่ง', m1 && m1.cut === 0);
    ok('ไม่ตัดผ่านก้อนที่สอง', m2 && m2.cut === 0);
    ok('มุมต่อจุดไม่เกิน 60°', m1 && m1.mx <= 60, m1 ? `${m1.mx.toFixed(0)}°` : '—');
  }
}

// ===========================================================================
head('5. กรณีที่ทำไม่ได้ ต้องบอกว่าทำไม่ได้');
// ===========================================================================
{
  // ปลายแถวจมอยู่ในก้อน
  const swallow = buffered(rect(90, 20, 30, 25), 1.0);
  const r = runRow(rowWithRingDetours, [swallow]);
  ok('ปลายแถวจมในก้อน -> blocked', r.blocked === true);

  // ก้อนกินทั้งแถว
  const huge = buffered(rect(-20, 10, 200, 50), 1.0);
  ok('ก้อนกินทั้งแถว -> blocked', runRow(rowWithRingDetours, [huge]).blocked === true);

  // ไม่มีก้อนเลย
  const none = runRow(rowWithRingDetours, []);
  ok('ไม่มีก้อน -> เส้นตรงสองจุด', !none.blocked && none.points.length === 2);

  // ข้อมูลเสีย
  ok('รูปทรงใช้ไม่ได้ -> ไม่ระเบิด',
    runRow(rowWithRingDetours, [[at(1, 1), at(2, 2)]]).points.length >= 2);
  const same = rowWithRingDetours(at(5, 5), at(5, 5), [], OPT);
  ok('แถวยาวศูนย์ -> ไม่ระเบิด', same.points.length === 2 && !same.blocked);
}

// ===========================================================================
head('6. รูปทรงอิสระทุกแบบต้องใช้วิธีแนบรูปได้ ไม่ถอยไปใช้วงกลม');
// ===========================================================================
console.log('     รูปทรง                  เบี่ยง(ม.) ชันสุด');
console.log('     -------------------------------------------');
{
  /**
   * ชุดนี้คือสิ่งที่ผู้ใช้วาดจริง — วาดมือเป็นรูปอะไรก็ได้
   *
   * ตอนแรกผ่านแค่ 6 จาก 14 รูป ที่เหลือถูกปฏิเสธเพราะเจอมุมเกิน 60°
   * ซึ่งไม่ใช่ข้อจำกัดของวิธี แต่เป็นบั๊กสามตัวคนละสาเหตุกัน
   *
   *   1. จุดซ้ำตรงรอยต่อโค้งกับขอบ ถอยหลัง 9 มม. -> วัดได้ 177°
   *   2. โค้งรัศมี 1 ม. แต่วางจุดห่าง 1.2 ม. -> 2·asin(0.6) = 74° ต่อจุด
   *   3. รูปเว้าลึก (ดาว·หยักแรง) เดินตามขอบต้องมุดเข้าซอกแล้วถอยออก -> 144°
   *      แก้ด้วยการเดินตามเปลือกนูนแทนเมื่อขอบจริงไม่เรียบพอ
   */
  const pol = (fn, k, cx, cy) => Array.from({ length: k }, (_, i) => {
    const t = (i * 2 * Math.PI) / k;
    return at(cx + fn(t) * Math.cos(t), cy + fn(t) * Math.sin(t));
  });
  const pt = (...a) => a.map(([x, y]) => at(x, y));

  const FREE = [
    { n: 'กลม', p: pol(() => 8, 20, 50, 30) },
    { n: 'รี 2:1', p: pol((a) => (12 / Math.hypot(Math.cos(a), 2 * Math.sin(a))) * 1.2, 20, 50, 30) },
    { n: 'รีมาก 5:1', p: pol((a) => (25 / Math.hypot(Math.cos(a), 5 * Math.sin(a))) * 1.2, 24, 50, 30) },
    { n: 'หยักเบา', p: pol((a) => 8 + 1.2 * Math.sin(5 * a), 24, 50, 30) },
    { n: 'หยักแรง', p: pol((a) => 8 + 3.5 * Math.sin(6 * a), 28, 50, 30) },
    { n: 'ดาว 5 แฉก', p: pol((a) => 8 + 5 * Math.cos(5 * a), 30, 50, 30) },
    { n: 'ถั่ว (เว้าข้างเดียว)', p: pol((a) => 9 - 3 * Math.cos(a), 24, 50, 30) },
    { n: 'พระจันทร์เสี้ยว', p: pol((a) => 10 - 5.5 * Math.cos(a), 26, 50, 30) },
    { n: 'ตัวแอล', p: pt([40, 20], [60, 20], [60, 26], [46, 26], [46, 40], [40, 40]) },
    { n: 'ตัวยู', p: pt([38, 20], [44, 20], [44, 34], [56, 34], [56, 20], [62, 20], [62, 40], [38, 40]) },
    { n: 'สามเหลี่ยมแหลม', p: pt([25, 30], [75, 26], [75, 34]) },
    { n: 'ลิ่มบาง', p: pt([25, 29], [75, 29.5], [75, 31], [25, 31.5]) },
    { n: 'ยาวมาก 70x3', p: pt([15, 28.5], [85, 28.5], [85, 31.5], [15, 31.5]) },
    { n: 'สี่เหลี่ยมเอียง 45', p: pt([40, 20], [60, 40], [54, 46], [34, 26]) },
  ];

  FREE.forEach((s2) => {
    const r = runRow(rowWithRingDetours, [buffered(s2.p, 1.0)]);
    const m = measure(r, s2.p, ROW_Y);
    ok(`${s2.n}: วางทางอ้อมได้`, !!m && r.detours > 0,
      r.blocked ? (r.reason || 'blocked') : 'ไม่ได้อ้อม');
    if (!m) return;
    console.log(`     ${s2.n.padEnd(24)}${m.off.toFixed(1).padStart(6)}${m.mx.toFixed(0).padStart(8)}`);
    ok(`${s2.n}: มุมต่อจุดไม่เกิน 60° (ระบบจะไม่ปฏิเสธ)`, m.mx <= 60, `${m.mx.toFixed(0)}`);
    ok(`${s2.n}: ไม่ตัดผ่านก้อน`, m.cut === 0, `${m.cut} ช่วง`);
  });
}

console.log('\n==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail ? 1 : 0);
