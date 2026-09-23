// ตรวจว่าพิกัดจากแผนที่ไปถึง payload ที่ส่งขึ้นรถโดยไม่ถูกแก้ระหว่างทาง
//
// จุดที่ต้องระวังที่สุดคือ mapOffset (ฟีเจอร์ Warp ที่ให้ผู้ใช้ลากภาพแผนที่
// ให้ตรงกับพื้นที่จริง) ถ้า offset นั้นหลุดไปปนกับพิกัดที่อัปโหลด
// รถจะวิ่งเบี้ยวไปทั้งแปลงเท่ากับระยะที่ลาก โดยบนจอดูเหมือนถูกต้องทุกอย่าง
import { applyOffset, removeOffset } from '../src/lib/geo.js';
import { buildMissionItems, writeWaypointsFile, readWaypointsFile } from '../src/lib/missionFormat.js';
import { MAV_FRAME_GLOBAL, MAV_FRAME_GLOBAL_RELATIVE_ALT, MAV_CMD } from '../src/config.js';

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) pass++;
  else { fail++; console.log(`  x FAIL: ${name} ${detail}`); }
};

console.log('='.repeat(74));
console.log('  ความเที่ยงของพิกัด: แผนที่ -> payload ที่ส่งขึ้นรถ');
console.log('='.repeat(74));

const PTS = [
  [18.8112297, 98.9553412],
  [18.81123456789, 98.95534123456],
  [18.8000001, 98.8999999],
  [-33.8688197, 151.2092955],
  [-45.123456, -170.987654],
  [0, 0],
];

// --- 1. offset ต้องกลับมาที่เดิมเป๊ะ ---
console.log('\n[1] applyOffset แล้ว removeOffset ต้องได้ค่าเดิม');
const off = { dLat: 0.0004, dLng: -0.0007 };
let worstRound = 0;
for (const p of PTS) {
  const back = removeOffset(applyOffset(p, off), off);
  worstRound = Math.max(worstRound, Math.abs(back[0] - p[0]), Math.abs(back[1] - p[1]));
}
console.log(`     คลาดเคลื่อนจากการไป-กลับ ${(worstRound * 111320 * 100).toExponential(2)} ซม.`);
check('ไป-กลับแล้วคลาดเคลื่อนน้อยกว่า 0.1 มม.', worstRound * 111320 < 0.0001,
  `${worstRound}`);

console.log('[2] offset ศูนย์ต้องคืนวัตถุเดิมโดยไม่แตะ');
const zero = { dLat: 0, dLng: 0 };
check('applyOffset ไม่สร้างของใหม่เมื่อ offset = 0', applyOffset(PTS[0], zero) === PTS[0]);
check('removeOffset ไม่สร้างของใหม่เมื่อ offset = 0', removeOffset(PTS[0], zero) === PTS[0]);

// --- 3. payload ที่อัปโหลดต้องเป็นพิกัดจริง ไม่ใช่พิกัดที่เลื่อนแล้ว ---
console.log('[3] payload ที่อัปโหลดต้องไม่มี offset ปน');
const items = buildMissionItems(PTS, { home: PTS[0], homeAlt: 0, defaultAlt: 1 });
let clean = true;
PTS.forEach((p, i) => {
  const it = items[i + 1];
  if (it.lat !== p[0] || it.lng !== p[1]) {
    clean = false;
    console.log(`     จุด ${i}: payload (${it.lat}, ${it.lng}) != แผนที่ (${p[0]}, ${p[1]})`);
  }
});
check('พิกัดใน payload ตรงกับที่เก็บไว้ทุกบิต', clean);

const shifted = applyOffset(PTS, off);
const itemsShifted = buildMissionItems(shifted, { home: shifted[0], homeAlt: 0, defaultAlt: 1 });
check('ถ้าเผลอส่งพิกัดที่เลื่อนแล้ว ค่าจะต่างจริง (เทสต์นี้ตรวจได้จริง)',
  itemsShifted[1].lat !== items[1].lat);
const shiftM = Math.abs(itemsShifted[1].lat - items[1].lat) * 111320;
console.log(`     ถ้า offset หลุดไปปน รถจะเบี้ยว ${shiftM.toFixed(1)} เมตร`);

// --- 4. โครงสร้างรายการ ---
console.log('[4] โครงสร้างรายการตรงตาม Mission Planner');
check('seq 0 เป็น HOME frame GLOBAL', items[0].frame === MAV_FRAME_GLOBAL);
check('seq 0 ตั้ง current = 1', items[0].current === 1);
check('จุดอื่นใช้ frame GLOBAL_RELATIVE_ALT',
  items.slice(1).every((i) => i.frame === MAV_FRAME_GLOBAL_RELATIVE_ALT));
check('ทุกจุดเป็น NAV_WAYPOINT',
  items.every((i) => i.command === MAV_CMD.NAV_WAYPOINT));
check('seq เรียงต่อเนื่อง',
  items.every((it, i) => it.seq === i), items.map((i) => i.seq).join(','));
check('จำนวนรายการ = จุด + HOME', items.length === PTS.length + 1);

// --- 5. degE7 ที่ backend จะแปลง ---
console.log('[5] ค่าที่ backend จะแปลงเป็น degE7');
let worstE7 = 0;
for (const p of PTS) {
  const latE7 = Math.round(p[0] * 1e7);
  const lngE7 = Math.round(p[1] * 1e7);
  check(`degE7 ของ ${p[0]} อยู่ในช่วง int32`, latE7 >= -2147483648 && latE7 <= 2147483647);
  check(`degE7 ของ ${p[1]} อยู่ในช่วง int32`, lngE7 >= -2147483648 && lngE7 <= 2147483647);
  const err = Math.hypot(
    (latE7 / 1e7 - p[0]) * 111320,
    (lngE7 / 1e7 - p[1]) * 111320 * Math.cos((p[0] * Math.PI) / 180),
  );
  worstE7 = Math.max(worstE7, err);
}
console.log(`     คลาดเคลื่อนสูงสุดจากการปัดเป็น degE7: ${(worstE7 * 100).toFixed(3)} ซม.`);
check('คลาดเคลื่อนต่ำกว่า 1 ซม.', worstE7 < 0.01, `${(worstE7 * 100).toFixed(3)} ซม.`);

// --- 6. ไฟล์ .waypoints ไป-กลับ ---
console.log('[6] เขียนไฟล์ .waypoints แล้วอ่านกลับ');
// รูปแบบ QGC WPL 110 เขียนทศนิยม 8 ตำแหน่ง — ตรงกับที่ Mission Planner เขียนจริง
// (ตรวจแล้วกับ ex_wayoint_v2.waypoints ที่ MP สร้าง: 18.81122970)
// 1e-8 องศา = 1.1 มม. ซึ่งละเอียดกว่า degE7 (1.1 ซม.) ที่ส่งขึ้นรถจริงอยู่แล้ว
// การไป-กลับจึงต้องเพี้ยนน้อยกว่าความละเอียดของ degE7 เท่านั้น ไม่ใช่ศูนย์
const DEG_E7 = 1e-7;
const text = writeWaypointsFile(items);
const back = readWaypointsFile(text);
let fileOk = true;
let worstFile = 0;
items.forEach((it, i) => {
  const b = back[i];
  if (!b) { fileOk = false; return; }
  const d = Math.max(Math.abs(b.lat - it.lat), Math.abs(b.lng - it.lng));
  worstFile = Math.max(worstFile, d);
  if (d > DEG_E7 / 2) {
    fileOk = false;
    console.log(`     รายการ ${i}: (${b.lat}, ${b.lng}) != (${it.lat}, ${it.lng})`);
  }
});
console.log(`     เพี้ยนสูงสุด ${(worstFile * 111320 * 1000).toFixed(3)} มม. ` +
  `(ความละเอียด degE7 = ${(DEG_E7 * 111320 * 1000).toFixed(1)} มม.)`);
check('ไฟล์ไป-กลับเพี้ยนน้อยกว่าความละเอียดที่ส่งขึ้นรถ', fileOk);
check('ทศนิยม 8 ตำแหน่งเท่ากับที่ Mission Planner เขียน',
  /	18\.\d{8}	/.test(text) || /	-?\d+\.\d{8}	/.test(text));
check('จำนวนรายการเท่าเดิม', back.length === items.length, `${back.length} vs ${items.length}`);

// --- 7. กรณีผิดปกติ ---
console.log('[7] จุดผิดปกติ');
check('รายการว่างไม่ throw', (() => {
  try { buildMissionItems([], {}); return true; } catch { return false; }
})());
check('จุดเดียวได้ 2 รายการ (HOME + จุด)',
  buildMissionItems([[18.81, 98.95]], {}).length === 2);

const many = Array.from({ length: 2000 }, (_, i) => [18.8 + i * 1e-5, 98.9 + i * 1e-5]);
const bigItems = buildMissionItems(many, {});
check('2000 จุดสร้างครบ', bigItems.length === 2001, `${bigItems.length}`);
check('จุดสุดท้ายพิกัดถูก',
  bigItems[2000].lat === many[1999][0] && bigItems[2000].lng === many[1999][1]);

console.log('='.repeat(74));
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('='.repeat(74));
process.exit(fail ? 1 : 0);
