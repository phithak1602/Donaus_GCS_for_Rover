// ตรวจตัวลบ "หนาม" ในเส้นทาง (lib/despike.js)
//
//   npm run test:despike
//
// ที่มา: ตอนเดินอ้อมสิ่งกีดขวาง เส้นทางมีจุดที่เลยไปแล้วถอยกลับราว 20 ซม.
// ทำให้รถต้องหักเกือบ 180° โดยไม่ได้ระยะทางอะไร (พ่วงพับทันที)

import { generatePath } from '../src/lib/pathPlanner.js';
import { simplifyPath, buildKeepOut } from '../src/lib/simplify.js';
import { removeSpikes } from '../src/lib/despike.js';
import { makeLocalFrame, pathLengthM } from '../src/lib/geo.js';
import { turnAt } from '../src/lib/drawGuide.js';

const F = makeLocalFrame([18.81, 98.955]);
const at = (x, y) => F.toLatLng([x, y]);
const rect = (w, h) => [at(0, 0), at(w, 0), at(w, h), at(0, h)];
const box = (cx, cy, w, h) =>
  [at(cx - w / 2, cy - h / 2), at(cx + w / 2, cy - h / 2), at(cx + w / 2, cy + h / 2), at(cx - w / 2, cy + h / 2)];

let pass = 0;
const fails = [];
const ok = (n, c, e = '') => { if (c) pass++; else fails.push(`${n}${e ? ' — ' + e : ''}`); };

const sharp = (pts, th = 150) => {
  let n = 0; let max = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const t = Math.abs(turnAt(pts[i - 1], pts[i], pts[i + 1]));
    if (t > max) max = t;
    if (t >= th) n += 1;
  }
  return { n, max };
};

console.log('\n=== 1. หนามที่สร้างขึ้นเอง ===');
{
  // เลยไป 36.50 แล้วถอยกลับ 36.30 — หนามแบบเดียวกับที่เจอจริง
  const spiky = [at(0, 15.2), at(36.5, 15.2), at(36.3, 15.2), at(36.3, 5)];
  const before = sharp(spiky);
  const r = removeSpikes(spiky, []);
  const after = sharp(r.points);
  console.log(`   ก่อน ${spiky.length} จุด มุมสูงสุด ${before.max.toFixed(0)}° -> หลัง ${r.points.length} จุด มุมสูงสุด ${after.max.toFixed(0)}°  (ลบ ${r.removed} จุด)`);
  ok('จับหนามได้', before.n === 1 && before.max > 170);
  ok('ลบหนามออก', r.removed === 1 && after.n === 0, `removed=${r.removed} เหลือ ${after.n}`);
  ok('จุดต้นทางกับปลายทางไม่หาย',
    r.points[0][0] === spiky[0][0] && r.points[r.points.length - 1][0] === spiky[spiky.length - 1][0]);
}

console.log('\n=== 2. การกลับตัวจริงต้องไม่ถูกลบ ===');
{
  // กลับหัวแถวจริง: ขาทั้งสองข้างยาว 30 ม. — เป็นเส้นทางที่ตั้งใจ ไม่ใช่หนาม
  const uturn = [at(0, 0), at(30, 0), at(30, 1.35), at(0, 1.35)];
  const r = removeSpikes(uturn, []);
  ok('ไม่ลบการกลับหัวแถวที่ตั้งใจไว้', r.removed === 0 && r.points.length === 4, `ลบ ${r.removed}`);
  console.log(`   กลับหัวแถวขา 30 ม. -> ลบ ${r.removed} จุด (ต้องเป็น 0)`);
}

console.log('\n=== 3. ห้ามลบถ้าลบแล้วไปชนสิ่งกีดขวาง ===');
{
  // เคสสังเคราะห์: หนามจริง (หัก ~180° ขาสั้น) แต่ขาที่จะเกิดใหม่พาดผ่านสิ่งกีดขวาง
  // จงใจสร้างขึ้นเพื่อบังคับให้ตัวกันชนทำงาน — ของจริงไม่ควรเจอบ่อย
  const obs = [box(2.5, 3, 1.5, 1.5)];
  const spikyNearObs = [at(0, 0), at(5, 6), at(4.9, 5.88)];   // จุดหักเดียว
  const r = removeSpikes(spikyNearObs, obs);
  console.log(`   หนามที่ตัดแล้วจะพาดสิ่งกีดขวาง -> ลบ ${r.removed} · เก็บไว้ ${r.kept}`);
  ok('ไม่ลบหนามที่ลบแล้วจะทะลุสิ่งกีดขวาง', r.kept >= 1 && r.removed === 0, `removed=${r.removed} kept=${r.kept}`);

  // เคสเดียวกันแต่ไม่มีสิ่งกีดขวาง -> ต้องลบได้
  const free = removeSpikes(spikyNearObs, []);
  ok('หนามเดียวกันแต่ไม่มีสิ่งกีดขวาง ลบได้', free.removed === 1, `removed=${free.removed}`);
}

console.log('\n=== 4. เส้นทางจริงจากตัวสร้างเส้นทาง ===');
console.log('   รูปแบบ                              | มุม≥150 ก่อน | หลัง | ลบ | ระยะเปลี่ยน');
console.log('   ------------------------------------+--------------+------+----+------------');
{
  let totBefore = 0;
  let totAfter = 0;
  const cases = [[6, 30, 40, 30, 3, 0], [6, 30, 20, 30, 3, 0], [20, 15, 12, 30, 2, 0],
                 [10, 8, 40, 30, 2, 0], [30, 6, 20, 30, 3, 0], [10, 8, 12, 30, 2, 45]];
  for (const [ow, oh, cx, cy, sp, ang] of cases) {
    const boundary = rect(80, 60);
    const obstacles = [box(cx, cy, ow, oh)];
    const g = generatePath({
      savedLine: [], savedPolygon: boundary, obstacles, sweepSpacing: sp, sweepAngle: ang,
      sweepDirection: 'horizontal', sweepStartH: 'top', sweepStartV: 'left',
    });
    const ko = buildKeepOut(obstacles, 0.3);
    const s = simplifyPath(g.waypoints, { tolerance: 0.15, minLegLength: 1.0, keepOut: ko });

    // "ก่อน" = เอาผลลัพธ์ไปใส่หนามคืนไม่ได้ จึงวัดจากเส้นทางดิบที่ยังไม่ลบหนาม
    const rawSharp = sharp(g.waypoints);
    const nowSharp = sharp(s.points);
    totBefore += rawSharp.n;
    totAfter += nowSharp.n;
    const dLen = pathLengthM(s.points);
    console.log(`   ${(ow + '×' + oh + ' ที่ (' + cx + ',' + cy + ') ห่าง ' + sp + ' มุม ' + ang + '°').padEnd(35)} | ${String(rawSharp.n).padStart(12)} | ${String(nowSharp.n).padStart(4)} | ${String(s.spikesRemoved).padStart(2)} | ${dLen.toFixed(0)} ม.`);
    ok(`ไม่มีหนามเหลือ: ${ow}×${oh} ที่ (${cx},${cy}) ห่าง ${sp} มุม ${ang}°`,
      nowSharp.n === 0, `เหลือ ${nowSharp.n} มุม (สูงสุด ${nowSharp.max.toFixed(0)}°)`);

    // ลบหนามต้องไม่ทำให้เส้นทาง "สั้นลง" อย่างมีนัย ไม่งั้นแปลว่าไปตัดของที่ตั้งใจไว้
    const rawLen = pathLengthM(g.waypoints);
    ok(`ความยาวเส้นทางไม่เพี้ยน: ${ow}×${oh} ที่ (${cx},${cy})`,
      Math.abs(dLen - rawLen) / rawLen < 0.05,
      `${rawLen.toFixed(0)} -> ${dLen.toFixed(0)} ม.`);
  }
  console.log(`\n   รวมมุม ≥150°: เส้นทางดิบ ${totBefore} -> หลังลดจุด+ลบหนาม ${totAfter}`);
  ok('ลบหนามได้หมดทุกรูปแบบ', totAfter === 0, `เหลือ ${totAfter}`);
}

console.log('\n=== 5. กรณีขอบ ===');
{
  ok('เส้นทางว่าง: ไม่พัง', removeSpikes([], []).points.length === 0);
  ok('สองจุด: ไม่พัง', removeSpikes([at(0, 0), at(10, 0)], []).points.length === 2);
  ok('เส้นตรงล้วน: ไม่แตะ', removeSpikes([at(0, 0), at(10, 0), at(20, 0)], []).removed === 0);
}

console.log(`\n${'='.repeat(64)}`);
console.log(`ผ่าน ${pass} / ล้มเหลว ${fails.length}`);
fails.forEach((f) => console.log('   ✗ ' + f));
console.log('='.repeat(64) + '\n');
process.exit(fails.length ? 1 : 0);
