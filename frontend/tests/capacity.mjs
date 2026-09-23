// ทดสอบการคำนวณเพดานจำนวนรายการภารกิจ (missionCapacity.js)
//
// ทำไมเรื่องนี้ต้องมีชุดทดสอบ
// -------------------------
// ตัวเลขนี้เป็นด่านเดียวที่กันไม่ให้ผู้ใช้วางแผนจนเกินแล้วไปรู้ตัวกลางสนาม
// ของเดิมตรึงไว้ 1312 ซึ่งผิดทั้งสองทาง
//   · ไม่เปิดการ์ด -> สูงเกินจริงเท่าตัว แอปปล่อยผ่านแล้วบอร์ดตอบ "หน่วยความจำไม่พอ"
//   · เปิดการ์ดแล้ว -> ต่ำเกินจริง แอปบล็อกภารกิจที่บอร์ดรับไหวสบาย ๆ
//     (วัดกับบอร์ดจริง: ตั้ง 64 kB แล้วอัปโหลด 4368 จุดผ่าน)
import {
  INTERNAL_MISSION_ITEMS, MAX_MISSION_ITEMS, MAX_SD_MISSION_KB, MISSION_ITEM_BYTES,
  capacitySource, missionCapacity, suggestSdMissionKb,
} from '../src/lib/missionCapacity.js';
import { MAX_MISSION_ITEMS as FROM_CONFIG } from '../src/config.js';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  ผ่าน  ${name}`); }
  else { fail += 1; console.log(`  ล้มเหลว  ${name}${extra ? ` ${extra}` : ''}`); }
};
const head = (t) => { console.log(''); console.log(`--- ${t} ---`); };

console.log('==========================================================');
console.log('ทดสอบเพดานจำนวนรายการภารกิจ');
console.log('==========================================================');

// ---------------------------------------------------------------------------
head('1. ค่าคงที่ต้องตรงกับที่ ArduPilot ใช้จริง');

ok('หนึ่งรายการใช้ 15 ไบต์', MISSION_ITEM_BYTES === 15);
ok('BRD_SD_MISSION ตั้งได้สูงสุด 64 kB', MAX_SD_MISSION_KB === 64);
ok('เพดานสูงสุด = 64 kB หาร 15 ไบต์', MAX_MISSION_ITEMS === Math.floor((64 * 1024) / 15),
  String(MAX_MISSION_ITEMS));
ok('เพดานสูงสุดคือ 4369 รายการ', MAX_MISSION_ITEMS === 4369, String(MAX_MISSION_ITEMS));
ok('เก็บในบอร์ดได้ราว 650 รายการ (ตามเอกสาร ArduPilot)',
  INTERNAL_MISSION_ITEMS === 650, String(INTERNAL_MISSION_ITEMS));
ok('config.js ส่งต่อค่าเดียวกัน ไม่มีเลขซ้ำสองที่', FROM_CONFIG === MAX_MISSION_ITEMS,
  `${FROM_CONFIG} เทียบกับ ${MAX_MISSION_ITEMS}`);

// ---------------------------------------------------------------------------
head('2. แปลง BRD_SD_MISSION เป็นจำนวนรายการ');

ok('ปิดการ์ด (0) = ใช้หน่วยความจำในบอร์ด', missionCapacity(0) === INTERNAL_MISSION_ITEMS);
ok('ยังไม่รู้ค่า (null) = ถือว่าปิดการ์ดไว้ก่อน', missionCapacity(null) === INTERNAL_MISSION_ITEMS);
ok('ยังไม่รู้ค่า (undefined)', missionCapacity(undefined) === INTERNAL_MISSION_ITEMS);
ok('ค่าเพี้ยน (NaN)', missionCapacity(NaN) === INTERNAL_MISSION_ITEMS);
ok('ค่าเพี้ยน (ข้อความ)', missionCapacity('abc') === INTERNAL_MISSION_ITEMS);
ok('ค่าติดลบ', missionCapacity(-5) === INTERNAL_MISSION_ITEMS);

/**
 * ค่ากลาง ๆ ต้องคิดตามสูตรตรง ๆ
 *
 * วัดกับบอร์ดจริงแล้วว่า 64 kB อัปโหลดได้ 4368 จุด (4369 รายการรวม HOME)
 * ซึ่งตรงกับสูตรนี้พอดี
 */
[[1, 68], [8, 546], [16, 1092], [24, 1638], [32, 2184], [64, 4369]].forEach(([kb, want]) => {
  ok(`${kb} kB = ${want} รายการ`, missionCapacity(kb) === want,
    `ได้ ${missionCapacity(kb)}`);
});

ok('ตั้งเกิน 64 ก็ไม่เกินเพดานจริง', missionCapacity(128) === MAX_MISSION_ITEMS,
  String(missionCapacity(128)));
ok('เปิดการ์ดแล้วต้องได้มากกว่าเก็บในบอร์ดเสมอ',
  missionCapacity(16) > missionCapacity(0));

/** ค่าที่เล็กมากจนได้น้อยกว่าเก็บในบอร์ด ต้องไม่โกหกว่าได้เยอะขึ้น */
ok('ตั้ง 1 kB ได้น้อยกว่าเก็บในบอร์ด — ต้องรายงานตามจริง',
  missionCapacity(1) === 68 && missionCapacity(1) < INTERNAL_MISSION_ITEMS);

// ---------------------------------------------------------------------------
head('3. ข้อความบอกที่มาของเพดาน');

ok('เปิดการ์ดแล้วบอกว่ามาจากการ์ด', capacitySource(64).includes('การ์ด SD'));
ok('เปิดการ์ดแล้วบอกขนาดด้วย', capacitySource(32).includes('32'));
ok('ปิดการ์ดบอกว่ามาจากในบอร์ด', capacitySource(0).includes('ในบอร์ด'));
ok('ไม่รู้ค่าก็บอกว่ามาจากในบอร์ด', capacitySource(null).includes('ในบอร์ด'));

// ---------------------------------------------------------------------------
head('4. แนะนำค่าที่ควรตั้ง');

/**
 * ค่าที่แนะนำต้องพอจริง ไม่ใช่พอดีเป๊ะจนแก้ภารกิจอีกนิดก็ล้น
 * และต้องไม่แนะนำให้ตั้งเต็ม 64 ถ้าไม่จำเป็น เพราะกิน RAM ของบอร์ดตามที่ตั้ง
 */
[100, 500, 1312, 1407, 2000, 4369].forEach((n) => {
  const kb = suggestSdMissionKb(n);
  ok(`ภารกิจ ${n} รายการ -> แนะนำ ${kb} kB และตั้งแล้วพอจริง`,
    missionCapacity(kb) >= n, `รับได้ ${missionCapacity(kb)}`);
});
ok('ภารกิจเล็กไม่แนะนำให้ตั้งเต็ม 64', suggestSdMissionKb(500) < MAX_SD_MISSION_KB,
  String(suggestSdMissionKb(500)));
ok('ภารกิจใหญ่สุดก็ไม่แนะนำเกิน 64', suggestSdMissionKb(99999) === MAX_SD_MISSION_KB);
ok('ภารกิจว่างก็ยังแนะนำอย่างน้อย 1 kB', suggestSdMissionKb(0) === 1);

/** ค่าที่แนะนำสำหรับแปลงจริงที่ใหญ่ที่สุดของผู้ใช้ (ลานดอยสะเก็ด 1407 รายการ) */
console.log(`     แปลงลานดอยสะเก็ด 1407 รายการ -> แนะนำ BRD_SD_MISSION = ${suggestSdMissionKb(1407)} kB`
  + ` (รับได้ ${missionCapacity(suggestSdMissionKb(1407))} รายการ)`);

console.log('');
console.log('==========================================================');
console.log(`ผลรวม: ผ่าน ${pass} / ล้มเหลว ${fail}`);
console.log('==========================================================');
process.exit(fail > 0 ? 1 : 0);
