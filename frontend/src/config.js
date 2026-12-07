// ==========================================
// การตั้งค่ากลางของระบบ (Global configuration)
// ==========================================

// 🔑 Google Maps API Key (ใช้กับ tile layer แบบ Hybrid)
//
// อ่านจากไฟล์ frontend/.env ซึ่ง **ไม่ขึ้น git** เพราะคีย์เป็นของลับ
// ถ้าเขียนคีย์ไว้ในโค้ดตรง ๆ แล้วอัปขึ้น GitHub แบบ public ใครก็เอาไปใช้ได้
// และ Google จะคิดเงินตามโควตาของเรา
//
// วิธีตั้งค่า (ทำครั้งเดียวต่อเครื่อง)
//   1. คัดลอก frontend/.env.example เป็น frontend/.env
//   2. ใส่คีย์จริงลงไปหลัง VITE_GOOGLE_MAPS_API_KEY=
//   3. รัน npm run dev / npm run build ใหม่ (vite อ่าน .env ตอนเริ่มเท่านั้น)
//
// ไม่มีคีย์ก็ยังเปิดแผนที่ได้ แต่ภาพดาวเทียมของ Google อาจโดนจำกัดโควตา
export const GOOGLE_MAPS_API_KEY = (
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_GOOGLE_MAPS_API_KEY
    : ''
) || '';

// ค่าเริ่มต้นของช่อง NTRIP และพิกัด Base คงที่ในหน้า RTK
//
// อ่านจาก frontend/.env (ไม่ขึ้น git) ห้ามเขียนบัญชี NTRIP ไว้ในโค้ด
// เพราะ repo นี้เป็นสาธารณะ ไม่ตั้งไว้ = ช่องว่าง ให้กรอกเองในหน้าเว็บ
// (vite แทนค่าตอน build — ต้องเขียน import.meta.env.VITE_xxx ตรง ๆ ทีละตัว)
const ENV = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};
export const NTRIP_DEFAULTS = {
  host: ENV.VITE_NTRIP_HOST || '',
  port: ENV.VITE_NTRIP_PORT || '2101',
  mountpoint: ENV.VITE_NTRIP_MOUNTPOINT || '',
  username: ENV.VITE_NTRIP_USERNAME || '',
  password: ENV.VITE_NTRIP_PASSWORD || '',
};
export const BASE_FIXED_DEFAULTS = {
  lat: ENV.VITE_BASE_LAT || '',
  lng: ENV.VITE_BASE_LNG || '',
  alt: ENV.VITE_BASE_ALT || '',
};

// ตำแหน่งเริ่มต้นของแผนที่ (มทร.ล้านนา ดอยสะเก็ด)
export const DEFAULT_CENTER = [18.8105, 98.9567];

// ระหว่าง dev (vite dev server) backend อยู่คนละพอร์ต
//
// ห้ามดูจากเลขพอร์ตอย่างเดียว
// -------------------------
// เดิมเช็คว่าพอร์ตเป็น 5173 เท่านั้น ถ้า 5173 ไม่ว่าง vite จะเลื่อนไป 5174/5175 เอง
// แล้วแอปจะคิดว่าเป็นโหมดใช้งานจริง แล้วยิง API ไปที่เซิร์ฟเวอร์ของ vite
// ซึ่งไม่มี /api เลย ผลคือหน้าเว็บเปิดได้แต่โหลดแปลง/ต่อบอร์ดไม่ได้เลยสักอย่าง
// โดยไม่มีข้อความบอกว่าเพราะอะไร (วัดจริง: เปิดที่ 5174 แล้วรายการแปลงว่างเปล่า)
//
// import.meta.env.DEV ของ vite เป็นจริงเฉพาะตอนรัน dev server จริง ๆ
// ส่วนไฟล์ที่ build แล้ว (ซึ่ง backend เป็นคนเสิร์ฟ) จะเป็นเท็จเสมอ
const IS_DEV = (
  typeof import.meta !== 'undefined' && import.meta.env ? !!import.meta.env.DEV : false
) || (typeof window !== 'undefined' && window.location.port === '5173');
const DEV_BACKEND_PORT = 8000;

// ชุดทดสอบ import ไฟล์นี้ใน node ซึ่งไม่มี window — ต้องไม่ล่ม
export const API_BASE = IS_DEV && typeof window !== 'undefined'
  ? `${window.location.protocol}//${window.location.hostname}:${DEV_BACKEND_PORT}`
  : '';

export const WS_BASE = (() => {
  if (typeof window === 'undefined') return '';
  const proto = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
  return IS_DEV
    ? `${proto}${window.location.hostname}:${DEV_BACKEND_PORT}`
    : `${proto}${window.location.host}`;
})();

// ==========================================
// ค่าเริ่มต้นของภารกิจ ให้ตรงกับ Mission Planner
// ==========================================
// Mission Planner เขียน waypoint ปกติด้วย MAV_FRAME_GLOBAL_RELATIVE_ALT (3)
// และเขียน HOME (seq 0) ด้วย MAV_FRAME_GLOBAL (0)
export const MAV_FRAME_GLOBAL = 0;
export const MAV_FRAME_GLOBAL_RELATIVE_ALT = 3;

export const MAV_CMD = {
  NAV_WAYPOINT: 16,
  NAV_RETURN_TO_LAUNCH: 20,
  NAV_TAKEOFF: 22,
  DO_CHANGE_SPEED: 178,
  DO_SET_CAM_TRIGG_DIST: 206,
};

/**
 * เพดานสูงสุดที่เป็นไปได้ของ ArduPilot (รวม HOME)
 *
 * เพดาน "จริง" ของแต่ละคันไม่เท่ากัน ขึ้นกับว่าตั้ง BRD_SD_MISSION ไว้เท่าไร
 * จึงต้องถามบอร์ดเอาตอนใช้งานจริง (ดู lib/missionCapacity.js และ endpoint
 * /api/pixhawk/mission/capacity)  ค่านี้เป็นแค่ขอบบนที่เป็นไปได้
 * เอาไว้ใช้ตอนยังไม่ได้ต่อบอร์ดเท่านั้น
 */
export { MAX_MISSION_ITEMS } from './lib/missionCapacity.js';

// ค่าเริ่มต้นของ "โหมดเข้ากันได้กับ Mission Planner"
//
// หมายเหตุสำคัญเรื่องพารามิเตอร์
// -----------------------------
// Mission Planner อ่าน WP_RADIUS จากบอร์ดมาใส่ช่อง TXT_WPRad ตอนเชื่อมต่อ
// (FlightPlanner.cs บรรทัด ~6706) แล้วเขียน "ค่าเดิมนั้น" กลับลงบอร์ดตอนอัปโหลด
// ผลคือ MP ไม่เคยเปลี่ยนค่าที่จูนไว้ เว้นแต่ผู้ใช้แก้ในช่องเอง
// เว็บนี้จึงทำเหมือนกัน: อ่านมาแสดง แต่ไม่เขียนกลับ จนกว่าผู้ใช้จะสั่ง
/**
 * ความเร็วเดินหน้าที่ "วัดได้จริง" ในสนาม (กม./ชม.)
 *
 * ทำไมไม่ใช้ WP_SPEED จากบอร์ด
 * ---------------------------
 * บอร์ดตั้ง WP_SPEED = 0.6 m/s (2.16 กม./ชม.) แต่นั่นคือความเร็ว "เป้าหมาย"
 * ที่ตัวควบคุมพยายามไปให้ถึง ไม่ใช่ความเร็วที่รถทำได้จริง
 * ของจริงวัดได้ 1.8 กม./ชม. เพราะมีทั้งแรงต้านจากหญ้า พื้นไม่เรียบ
 * น้ำหนักตัวรถ และการชะลอตัวเข้าโค้งที่ตัวควบคุมทำเองอัตโนมัติ
 *
 * ใช้ค่าที่วัดได้จริงจะประมาณเวลาทำงานได้ตรงกว่ามาก
 * ถ้าเปลี่ยนล้อ เปลี่ยนน้ำหนัก หรือหญ้าสภาพต่างไป ให้วัดใหม่แล้วแก้ตรงนี้ที่เดียว
 */
export const MEASURED_SPEED_KMH = 1.8;

export const MP_DEFAULTS = {
  // ความสูงของ waypoint (เมตร, relative alt) - Rover ไม่ใช้แต่ MP เขียนค่านี้ลงไฟล์เสมอ
  defaultAlt: 1.0,

  // ค่า WP_RADIUS ที่ใช้ "อ้างอิง" ตอนคำนวณ ถ้ายังอ่านจากบอร์ดไม่ได้
  // (ค่าที่จูนไว้ของรถคันนี้ใน v1_full.param คือ 0.3)
  fallbackWpRadius: 0.3,

  // ไม่เขียนพารามิเตอร์ลงบอร์ดโดยอัตโนมัติ - ต้องติ๊กเปิดเองเท่านั้น
  writeWpRadius: false,

  // ความคลาดเคลื่อนสูงสุดตอนลดจำนวนจุด (เมตร)
  simplifyTolerance: 0.15,

  // ขาที่สั้นกว่านี้ "และแทบไม่เลี้ยว" จะถูกตัดทิ้ง (เมตร)
  // อ้างอิงจากภารกิจจริงของ Mission Planner: ขาสั้นสุดคือ 0.49 ม. ซึ่งเท่ากับ
  // 1.6 เท่าของ WP_RADIUS=0.3 ดังนั้นเกณฑ์ 1.0 ม. (~3 เท่า) จึงปลอดภัยและไม่ตัดมุมเกินจำเป็น
  minLegLength: 1.0,

  // ระยะเผื่อรอบสิ่งกีดขวางตอนตรวจว่าเส้นทางที่ลดจุดแล้วยังปลอดภัย (เมตร)
  obstacleClearance: 0.3,

};
