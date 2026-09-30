// ==========================================
// ระดับการซูมแผนที่แบบละเอียด
// ==========================================
//
// ปัญหาเดิม
// --------
// Leaflet ซูมทีละ 1 ระดับเป็นค่าเริ่มต้น ซึ่ง 1 ระดับ = กำลังขยายเพิ่มเท่าตัว
// เลื่อนลูกกลิ้งทีเดียวภาพจึงกระโดดจาก "เห็นทั้งแปลง" เป็น "เห็นแค่มุมเดียว"
// หน้างานที่ต้องเล็งจุดให้ตรงตำแหน่ง ระยะกลาง ๆ ที่ต้องการมักอยู่ระหว่างสองระดับนั้นพอดี
//
// แก้ด้วยการเปิด "ซูมเศษส่วน" (zoomSnap) แล้วให้เลือกก้าวการซูมเองได้
//
// ขนาดจริงที่ได้ (ที่ละติจูด 18.8° จอกว้าง 1,360 px — คำนวณจากสูตรข้างล่าง)
//      ซูม 18    = เห็นกว้าง 769 ม.
//      ซูม 18.5  = เห็นกว้าง 544 ม.
//      ซูม 19    = เห็นกว้าง 384 ม.
//      ซูม 20    = เห็นกว้าง 192 ม.
//      ซูม 21    = เห็นกว้าง 96 ม.
//      ซูม 22    = เห็นกว้าง 48 ม.   (ภาพดาวเทียมถูกขยายจากระดับ 20)
//
// จะเห็นว่าระหว่างซูม 18 กับ 19 ห่างกันถึง 385 ม. — ระยะที่หน้างานอยากได้
// มักตกอยู่ตรงกลางนั้นพอดี ซึ่งเดิมเลือกไม่ได้เลย

/** ระดับซูมต่ำสุด/สูงสุดที่ยอมให้ */
export const ZOOM_MIN = 3;
export const ZOOM_MAX = 22;

/**
 * ความละเอียดที่เล็กที่สุดที่แผนที่ยอมหยุดได้
 *
 * ต้องหารก้าวทุกค่าลงตัว (0.1 · 0.25 · 0.5 · 1) ไม่งั้นกด + แล้วเลขที่ได้
 * จะถูกปัดไปคนละค่ากับที่แสดงบนปุ่ม
 */
export const ZOOM_SNAP = 0.05;

/** ก้าวการซูมที่ให้เลือก (ระดับต่อหนึ่งคลิก) */
export const ZOOM_STEPS = [0.1, 0.25, 0.5, 1];

/** ปัดให้ลงล็อกกับความละเอียดที่แผนที่ยอมรับ และไม่หลุดช่วง */
export function snapZoom(z, snap = ZOOM_SNAP) {
  if (!Number.isFinite(z)) return ZOOM_MIN;
  const s = snap > 0 ? snap : ZOOM_SNAP;
  const v = Math.round(z / s) * s;
  // ปัดทศนิยมทิ้งเศษจากเลขทศนิยมฐานสอง (0.30000000000000004)
  const clean = Math.round(v * 1000) / 1000;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, clean));
}

/**
 * ระดับซูมถัดไปเมื่อกดปุ่ม + หรือ −
 *
 * @param {number} current ระดับตอนนี้ (เศษส่วนได้)
 * @param {number} step    ก้าวต่อหนึ่งคลิก
 * @param {number} dir     +1 = เข้าใกล้ · −1 = ถอยออก
 */
export function nextZoom(current, step, dir) {
  const s = Number(step) > 0 ? Number(step) : 0.25;
  return snapZoom((Number(current) || 0) + s * (dir >= 0 ? 1 : -1));
}

/** ข้อความระดับซูมสำหรับโชว์ — ตัดศูนย์ท้ายทิ้งให้อ่านง่าย */
export function formatZoom(z) {
  if (!Number.isFinite(z)) return '—';
  return String(Math.round(z * 100) / 100);
}

/**
 * ความกว้างที่เห็นบนจอโดยประมาณ (เมตร)
 *
 * ใช้บอกผู้ใช้ว่าระดับนี้เห็นกว้างเท่าไรจริง ๆ ซึ่งเข้าใจง่ายกว่าเลขระดับ
 * สูตรมาตรฐานของแผนที่ Web Mercator: 156543.03 ม./พิกเซล ที่ซูม 0 บนเส้นศูนย์สูตร
 */
export function metersAcross(zoom, widthPx, lat = 18.8) {
  if (!Number.isFinite(zoom) || !(widthPx > 0)) return null;
  const mPerPx = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
  return mPerPx * widthPx;
}

/** ข้อความความกว้างที่เห็น — เมตรหรือกิโลเมตรตามความเหมาะสม */
export function formatAcross(meters) {
  if (!Number.isFinite(meters) || meters <= 0) return '';
  if (meters >= 2000) return `${(meters / 1000).toFixed(1)} กม.`;
  if (meters >= 100) return `${Math.round(meters)} ม.`;
  return `${meters.toFixed(1)} ม.`;
}

export default {
  ZOOM_MIN, ZOOM_MAX, ZOOM_SNAP, ZOOM_STEPS,
  snapZoom, nextZoom, formatZoom, metersAcross, formatAcross,
};
