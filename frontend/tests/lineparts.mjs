// ทดสอบเส้นตรงที่วาดต่อกันได้เรื่อย ๆ (lib/lineParts.js)
//
// สิ่งที่ผู้ใช้ขอ
//   "วาดเส้นตรงต่อกันได้เรื่อย ๆ กดยืนยันแล้วเซฟ พอวาดใหม่ก็ต่อจากเส้นนั้น
//    ลบก็ใช้เครื่องมือแก้ไข เลือกลบเส้นได้"
//
// สัญญาที่ต้องเชื่อถือได้
//   1. ต่อท่อนแล้วเส้นยังเป็นเส้นเดียวต่อเนื่อง (ตัวคำนวณเส้นทางใช้ได้เหมือนเดิม)
//   2. ลบท่อนไหนก็ได้ ท่อนที่เหลือยังเรียงถูกและรอยต่อไม่เพี้ยน
//   3. ไฟล์เก่าที่ไม่มีรอยต่อ ต้องยังเปิดได้ (ถือเป็นท่อนเดียว)
import fs from 'node:fs';
import path from 'node:path';

import {
  normalizeBreaks, partsOf, partPolyline, partOfIndex, appendPart, removePart, removeVertex,
} from '../src/lib/lineParts.js';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); }
  else { fail += 1; console.log(`  ล้มเหลว  ${name}${extra ? ` — ${extra}` : ''}`); }
};
const head = (t) => { console.log(''); console.log(`--- ${t} ---`); };
const code = (p) => fs.readFileSync(path.join('src', p), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');

/** จุดเรียงเป็นเส้นตรงแนวตะวันออก ห่างกันราว 11 ม. */
const pt = (i) => [18.8, 98.97 + i * 0.0001];
const line = (n) => Array.from({ length: n }, (_, i) => pt(i));
const same = (a, b) => a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1]);

console.log('==========================================================');
console.log('เส้นตรงวาดต่อกันได้เรื่อย ๆ');
console.log('==========================================================');

// ---------------------------------------------------------------------------
head('1. แบ่งท่อน');
{
  const L = line(7);
  const parts = partsOf(L, [3, 5]);
  ok('แบ่งได้ 3 ท่อน', parts.length === 3, `${parts.length} ท่อน`);
  ok('ช่วงของแต่ละท่อนถูกต้อง',
    parts[0].from === 0 && parts[0].to === 2
    && parts[1].from === 3 && parts[1].to === 4
    && parts[2].from === 5 && parts[2].to === 6,
    JSON.stringify(parts.map((p) => [p.from, p.to])));
  ok('รวมจุดทุกท่อนแล้วได้เส้นเดิมครบ',
    parts.reduce((n, p) => n + p.points.length, 0) === L.length);
  ok('ไม่มีรอยต่อ = ท่อนเดียว', partsOf(L, []).length === 1);
  ok('เส้นว่าง = ไม่มีท่อน', partsOf([], []).length === 0);

  /**
   * ท่อนที่ 2 ขึ้นไปต้องวาดคร่อมจุดสุดท้ายของท่อนก่อนหน้า
   * ไม่งั้นเส้นบนแผนที่จะขาดเป็นช่วง ๆ ตรงรอยต่อ ทั้งที่ของจริงต่อกันสนิท
   */
  ok('ท่อนแรกวาดจากจุดแรกของตัวเอง', partPolyline(L, parts[0]).length === 3);
  ok('ท่อนถัดไปวาดคร่อมจุดก่อนหน้า (เส้นไม่ขาด)',
    partPolyline(L, parts[1]).length === 3 && same(partPolyline(L, parts[1])[0], L[2]));

  ok('บอกได้ว่าจุดไหนอยู่ท่อนไหน',
    partOfIndex([3, 5], 7, 0) === 0 && partOfIndex([3, 5], 7, 3) === 1
    && partOfIndex([3, 5], 7, 6) === 2);
}

// ---------------------------------------------------------------------------
head('2. วาดต่อ');
{
  const L = line(4);
  const r = appendPart(L, [], [pt(9), pt(10)]);
  ok('ต่อแล้วจุดเพิ่มครบ', r.line.length === 6, `${r.line.length} จุด`);
  ok('รอยต่ออยู่ตรงจุดแรกของท่อนใหม่', r.breaks.length === 1 && r.breaks[0] === 4,
    JSON.stringify(r.breaks));
  ok('จุดเดิมไม่ถูกแตะ', same(r.line.slice(0, 4), L));
  ok('เส้นยังเรียงต่อเนื่องเป็นเส้นเดียว', partsOf(r.line, r.breaks).length === 2);

  // ต่อทีละจุดได้ (ปลายเส้นเดิมกับจุดใหม่ = หนึ่งช่วงแล้ว)
  const one = appendPart(r.line, r.breaks, [pt(11)]);
  ok('ต่อทีละจุดเดียวได้', one.line.length === 7 && one.breaks.length === 2,
    JSON.stringify(one.breaks));

  ok('ยังไม่มีเส้นเดิม = ท่อนแรก ไม่มีรอยต่อ',
    appendPart([], [], [pt(0), pt(1)]).breaks.length === 0);
  ok('ต่อด้วยจุดว่าง = ไม่เปลี่ยนอะไร', appendPart(L, [], []).line.length === 4);
}

// ---------------------------------------------------------------------------
head('3. ลบทีละท่อน');
{
  const L = line(7);
  const B = [3, 5];

  const first = removePart(L, B, 0);
  ok('ลบท่อนแรก: เหลือจุดถูกต้อง', first.line.length === 4, `${first.line.length} จุด`);
  ok('ลบท่อนแรก: จุดที่เหลือคือของท่อน 2-3', same(first.line, L.slice(3)));
  ok('ลบท่อนแรก: รอยต่อเลื่อนตาม', first.breaks.length === 1 && first.breaks[0] === 2,
    JSON.stringify(first.breaks));

  const mid = removePart(L, B, 1);
  ok('ลบท่อนกลาง: เหลือ 5 จุด', mid.line.length === 5);
  ok('ลบท่อนกลาง: เส้นที่เหลือต่อกันข้ามช่วงที่หาย',
    same(mid.line, [...L.slice(0, 3), ...L.slice(5)]));
  ok('ลบท่อนกลาง: ยังเหลือ 2 ท่อน', partsOf(mid.line, mid.breaks).length === 2);

  const last = removePart(L, B, 2);
  ok('ลบท่อนท้าย: เหลือ 5 จุด 2 ท่อน',
    last.line.length === 5 && partsOf(last.line, last.breaks).length === 2);

  ok('มีท่อนเดียวแล้วลบ = เส้นหายทั้งเส้น',
    removePart(L, [], 0).line.length === 0);
  ok('ลบท่อนที่ไม่มีอยู่ = ไม่เปลี่ยนอะไร',
    removePart(L, B, 9).line.length === L.length);
}

// ---------------------------------------------------------------------------
head('4. ลบทีละจุด รอยต่อต้องตามให้ถูก');
{
  const L = line(7);
  const B = [3, 5];
  const r = removeVertex(L, B, 1);
  ok('ลบจุดในท่อนแรก แล้วรอยต่อเลื่อนขึ้นหนึ่ง',
    r.line.length === 6 && r.breaks[0] === 2 && r.breaks[1] === 4, JSON.stringify(r.breaks));
  const r2 = removeVertex(L, B, 6);
  ok('ลบจุดท้ายสุด รอยต่อไม่ขยับ',
    r2.line.length === 6 && r2.breaks[0] === 3 && r2.breaks[1] === 5, JSON.stringify(r2.breaks));
  ok('ลบจุดที่ไม่มีอยู่ = ไม่เปลี่ยนอะไร', removeVertex(L, B, 99).line.length === 7);
}

// ---------------------------------------------------------------------------
head('5. ข้อมูลเพี้ยนต้องไม่พัง');
{
  ok('รอยต่อนอกช่วงถูกตัดทิ้ง', normalizeBreaks([0, 3, 99, -2], 7).join(',') === '3');
  ok('รอยต่อซ้ำถูกยุบ', normalizeBreaks([3, 3, 5], 7).join(',') === '3,5');
  ok('รอยต่อไม่เรียงก็จัดให้', normalizeBreaks([5, 3], 7).join(',') === '3,5');
  ok('ค่าที่ไม่ใช่ตัวเลขถูกทิ้ง', normalizeBreaks(['x', null, 3], 7).join(',') === '3');
  ok('ส่งค่าว่างไม่พัง',
    normalizeBreaks(null, 5).length === 0 && partsOf(null, null).length === 0
    && partPolyline(null, null).length === 0);
  ok('ไฟล์เก่าที่ไม่มีรอยต่อ เปิดได้เป็นท่อนเดียว', partsOf(line(5), undefined).length === 1);
}

// ---------------------------------------------------------------------------
head('6. ต่อสายเข้าหน้าเว็บครบ (ใช้ได้ทั้งสองหน้า)');
{
  const draw = code('hooks/useShapeDrawing.js');
  ok('เครื่องมือเส้นตรงมีโหมดต่อเส้น', /lineMode/.test(draw) && /continuingLine/.test(draw));
  ok('กดยืนยันแล้วต่อท่อนใหม่', /appendPart\(savedLine, lineBreaks, draftPoints\)/.test(draw));
  ok('ต่อเส้นใช้จุดเดียวก็พอ', /continuingLine \? draftPoints\.length >= 1/.test(draw));
  ok('ลบได้ทีละท่อน', /removePart\(savedLine, lineBreaks, at\)/.test(draw));
  ok('มีปุ่มลบทั้งเส้นแยกต่างหาก', /deleteWholeLine/.test(draw));

  const plan = code('hooks/useMissionPlan.js');
  ok('เก็บรอยต่อไว้ในแผน', /lineBreaks, setLineBreaks/.test(plan));
  ok('โหลดไฟล์เก่าได้ (ไม่มีคีย์ = ท่อนเดียว)', /Array\.isArray\(data\.lineBreaks\)/.test(plan));
  ok('ล้างแปลงแล้วรอยต่อหายด้วย', /setSavedLine\(\[\]\);\s*setLineBreaks\(\[\]\);/.test(plan));

  const page = code('pages/PlannerPage.jsx');
  ok('วาดเส้นทีละท่อนเพื่อให้คลิกเลือกได้', /draw\.lineParts\.map/.test(page));
  ok('คลิกท่อนไหนเลือกท่อนนั้น', /selectShape\(\{ type: 'line', index: part\.index \}\)/.test(page));
  ok('มีเส้นประบอกว่าจะต่อจากตรงไหน', /draw\.continuingLine/.test(page));
  ok('บันทึกรอยต่อลงไฟล์ด้วย', /lineBreaks: plan\.lineBreaks/.test(page));

  const bar = code('components/map/MapToolbar.jsx');
  ok('แถบเครื่องมือมีปุ่มเลือกโหมดเส้น', /setLineMode\('continue'\)/.test(bar) && /setLineMode\('new'\)/.test(bar));
  ok('แผงแก้ไขบอกว่ากำลังเลือกท่อนไหน', /ท่อนที่ \$\{selectedShape\.index \+ 1\}/.test(bar));
  ok('มีปุ่มลบท่อนนี้และลบทั้งเส้น', /ลบท่อนนี้/.test(bar) && /ลบทั้งเส้น/.test(bar));

  /**
   * หน้าโหมดพ่วงเรียก PlannerPage ตัวเดียวกันทั้งดุ้น จึงได้ของนี้ไปด้วยอัตโนมัติ
   * เช็คไว้กันวันหลังมีคนแยกโค้ดสองหน้าออกจากกันแล้วลืมหน้านี้
   */
  const trailer = code('pages/TrailerPlannerPage.jsx');
  ok('หน้าโหมดพ่วงใช้หน้าวางแผนตัวเดียวกัน', /<PlannerPage/.test(trailer));
}

console.log('');
console.log('==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail > 0 ? 1 : 0);
