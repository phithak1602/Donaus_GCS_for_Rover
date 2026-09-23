// ==========================================
// ภารกิจเก็บได้กี่รายการ
// ==========================================
//
// ArduPilot เก็บภารกิจได้สองที่ และจำนวนที่เก็บได้ต่างกันมาก
//
//   ในบอร์ด   BRD_SD_MISSION = 0  -> เอกสาร ArduPilot ระบุว่าราว 650 รายการ
//   บนการ์ด   BRD_SD_MISSION = n  -> n กิโลไบต์ในไฟล์ mission.stg บนการ์ด SD
//                                    หนึ่งรายการใช้ 15 ไบต์ตายตัว
//
// เดิมแอปตรึงไว้ที่ 1312 ซึ่งผิดทั้งสองทาง
//   · ไม่เปิดการ์ด -> สูงเกินจริงเท่าตัว แอปปล่อยผ่านแล้วไปเจอ
//     MISSION_ACK 4 (หน่วยความจำไม่พอ) ตอนอัปโหลดจริงกลางสนาม
//   · เปิดการ์ดแล้ว -> ต่ำเกินจริง แอปบล็อกภารกิจที่บอร์ดรับไหวสบาย ๆ
//
// ตัวเลขที่เชื่อถือได้ที่สุดคือค่าที่ถามบอร์ดมา ไฟล์นี้จึงมีไว้สองอย่าง
//   1. สูตรแปลง BRD_SD_MISSION -> จำนวนรายการ (ใช้ตอนยังไม่ได้ต่อบอร์ด)
//   2. ค่าคงที่ที่อธิบายที่มาของตัวเลข ไม่ให้ใครไปเดาใหม่

/** หนึ่งรายการภารกิจใช้พื้นที่กี่ไบต์ (AP_Mission) */
export const MISSION_ITEM_BYTES = 15;

/**
 * เก็บในบอร์ดได้กี่รายการเมื่อไม่เปิดการ์ด
 *
 * เอกสาร ArduPilot เขียนว่า "limited to approximately 650 waypoints"
 * ตัวเลขจริงขึ้นกับขนาดหน่วยความจำของบอร์ดแต่ละรุ่น จึงถือเป็นค่าประมาณ
 * ด่านจริงยังเป็นบอร์ดเองที่ตอบ MISSION_ACK 4 กลับมา
 */
export const INTERNAL_MISSION_ITEMS = 650;

/** BRD_SD_MISSION ตั้งได้สูงสุด 64 kB */
export const MAX_SD_MISSION_KB = 64;

/** เพดานสูงสุดที่เป็นไปได้ ไม่ว่าจะตั้งค่าอย่างไร */
export const MAX_MISSION_ITEMS = Math.floor((MAX_SD_MISSION_KB * 1024) / MISSION_ITEM_BYTES);

/**
 * เก็บได้กี่รายการ เมื่อ BRD_SD_MISSION เป็นค่านี้
 *
 * @param {number|null|undefined} sdMissionKb ค่า BRD_SD_MISSION ที่อ่านจากบอร์ด
 * @returns {number} จำนวนรายการสูงสุด (รวม HOME)
 */
export function missionCapacity(sdMissionKb) {
  const kb = Number(sdMissionKb);
  if (Number.isFinite(kb) && kb > 0) {
    return Math.min(MAX_MISSION_ITEMS, Math.floor((kb * 1024) / MISSION_ITEM_BYTES));
  }
  return INTERNAL_MISSION_ITEMS;
}

/** ข้อความอธิบายที่มาของเพดาน เอาไว้โชว์ให้ผู้ใช้เข้าใจว่าทำไมได้เท่านี้ */
export function capacitySource(sdMissionKb) {
  const kb = Number(sdMissionKb);
  if (Number.isFinite(kb) && kb > 0) return `การ์ด SD ${kb} kB`;
  return 'หน่วยความจำในบอร์ด';
}

/**
 * ต้องตั้ง BRD_SD_MISSION เท่าไรถึงจะพอ
 *
 * ปัดขึ้นเป็นกิโลไบต์แล้วเผื่ออีก 25% เพราะภารกิจมักโตขึ้นตอนแก้ทีหลัง
 * และค่านี้กิน RAM ของบอร์ดตามที่ตั้งไว้ จึงไม่ควรตั้งเต็ม 64 ถ้าไม่จำเป็น
 */
export function suggestSdMissionKb(itemCount) {
  const need = Math.ceil((itemCount * MISSION_ITEM_BYTES * 1.25) / 1024);
  return Math.min(MAX_SD_MISSION_KB, Math.max(1, need));
}

export default {
  MISSION_ITEM_BYTES, INTERNAL_MISSION_ITEMS, MAX_SD_MISSION_KB, MAX_MISSION_ITEMS,
  missionCapacity, capacitySource, suggestSdMissionKb,
};
