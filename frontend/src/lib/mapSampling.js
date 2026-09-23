// ==========================================
// จำกัดจำนวนหมุดที่วาดบนแผนที่
// ==========================================
//
// ต้นทุนหลักของหน้าวางแผนคือจำนวน DOM element ที่ Leaflet ต้องดูแล
// หมุดหนึ่งตัว = หนึ่ง element และทุกครั้งที่หน้า re-render Leaflet จะสร้าง
// ของพวกนี้ใหม่  ภารกิจระดับพันจุดจึงทำให้ลากแผนที่ไม่ไหว
//
//      เดิม: หมุดจุดที่จะส่ง 1407 ตัว + หมุดเส้นทาง + ลูกศร ราว 1450 element
//      ตอนนี้: เพดานรวมราว 190 element ไม่ว่าภารกิจจะใหญ่แค่ไหน
//
// จุดที่วาดทิ้งไปไม่ได้หายไปจากเส้นทาง แค่ไม่ได้วาดหมุดให้ เพราะที่ความละเอียด
// หน้าจอปกติ จุดพันจุดทับกันเป็นก้อนเดียวอยู่แล้ว มองไม่ออกว่าจุดไหนเป็นจุดไหน

/** หมุดของเส้นทางหลัก — เกินเท่านี้เหลือแค่หมุดเริ่มกับหมุดจบ */
export const MAX_PATH_MARKERS = 150;

/**
 * หมุดสีฟ้าของจุดที่จะส่งขึ้นรถ — นับเฉพาะที่อยู่ในจอ
 *
 * ซูมเข้ามาจนในจอมีไม่เกินเท่านี้ จะเห็น "ทุกจุด" ที่ส่งขึ้นรถจริง
 */
export const MAX_UPLOAD_DOTS = 250;

/** ลูกศรบอกทิศบนเส้นทาง */
export const MAX_ARROWS = 40;

/**
 * เลือกดัชนีมาวาดไม่เกิน max ตัว กระจายให้ทั่วและเก็บจุดสุดท้ายไว้เสมอ
 *
 * ต้องเก็บจุดสุดท้าย ไม่งั้นปลายเส้นทางจะดูเหมือนขาดไปเฉย ๆ เวลาจำนวนจุด
 * หารไม่ลงตัวกับระยะก้าว
 *
 * @param {number} total จำนวนจุดทั้งหมด
 * @param {number} max   วาดได้มากสุดกี่ตัว
 * @returns {number[]} ดัชนีที่ควรวาด เรียงจากน้อยไปมาก
 */
export function sampleIndexes(total, max) {
  if (!Number.isFinite(total) || total <= 0) return [];
  if (!Number.isFinite(max) || max < 1) return [];
  if (total <= max) return Array.from({ length: total }, (_, i) => i);
  const step = Math.ceil(total / max);
  const out = [];
  for (let i = 0; i < total; i += step) out.push(i);
  if (out[out.length - 1] !== total - 1) out.push(total - 1);
  return out;
}

/**
 * เลือกจุดมาวาดไม่เกิน max ตัว ให้ "ห่างกันเท่า ๆ กันตามระยะทาง" ไม่ใช่ตามลำดับเลข
 *
 * ทำไมไม่ใช้ sampleIndexes
 * -----------------------
 * จุดที่ส่งขึ้นรถกระจุกอยู่ที่โค้ง (โค้งหนึ่งมี 10-20 จุด แต่แถวยาว 80 ม. มี 2 จุด)
 * เลือกตามลำดับเลขทุก ๆ n จุด หมุดจึงไปกองที่หัวแถว แล้วหายไปกลางแถว
 * ผู้ใช้เห็นหมุดกระจัดกระจายแบบไม่มีแบบแผน นึกว่าจุดที่ส่งขึ้นรถผิด
 * (เจอจริงบน a.json: หมุด 150 ตัวจาก 513 จุด ตกที่โค้งเกือบหมด)
 *
 * @param {Array<[number,number]>} points พิกัด [lat,lng] ทั้งหมด
 * @param {number[]} idxs ดัชนีที่เป็นผู้สมัคร (เช่นเฉพาะที่อยู่ในจอ) เรียงจากน้อยไปมาก
 * @param {number} max วาดได้มากสุดกี่ตัว
 * @returns {number[]} ดัชนีที่ควรวาด
 */
export function sampleAlongPath(points, idxs, max) {
  if (!points || !idxs || !idxs.length || !(max >= 1)) return [];
  if (idxs.length <= max) return idxs.slice();
  // ระยะแบบประมาณ (พอสำหรับเลือกหมุด) — ลองจิจูดหดตาม cos(ละติจูด)
  const k = Math.cos((points[idxs[0]][0] * Math.PI) / 180);
  const cum = [0];
  for (let j = 1; j < idxs.length; j += 1) {
    const a = points[idxs[j - 1]];
    const b = points[idxs[j]];
    cum.push(cum[j - 1] + Math.hypot(b[0] - a[0], (b[1] - a[1]) * k));
  }
  const total = cum[cum.length - 1];
  if (!(total > 0)) return sampleIndexes(idxs.length, max).map((j) => idxs[j]);
  const out = [idxs[0]];
  let next = total / (max - 1);
  for (let j = 1; j < idxs.length - 1; j += 1) {
    if (cum[j] >= next) {
      out.push(idxs[j]);
      next += total / (max - 1);
    }
  }
  out.push(idxs[idxs.length - 1]);
  return out;
}

/**
 * ระยะก้าวของลูกศรบอกทิศ
 *
 * ต้องปัดขึ้น ไม่ใช่ปัดลง
 * ของเดิมใช้ floor ซึ่งทำให้จำนวนลูกศรทะลุเพดานได้เกือบเท่าตัว
 *      100 จุด · floor(100/40) = 2  ->  ได้ลูกศร 50 ตัว (เกิน 40)
 *      100 จุด · ceil(100/40)  = 3  ->  ได้ลูกศร 33 ตัว
 * แยกออกมาเป็นฟังก์ชันเพื่อให้นับจำนวนจริงในชุดทดสอบได้โดยไม่ต้องเรนเดอร์
 */
export function arrowStep(total, max = MAX_ARROWS) {
  if (!Number.isFinite(total) || total < 2) return 1;
  return Math.max(1, Math.ceil(total / max));
}

export default {
  MAX_PATH_MARKERS, MAX_UPLOAD_DOTS, MAX_ARROWS, sampleIndexes, sampleAlongPath, arrowStep,
};
