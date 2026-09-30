// ==========================================
// ขบวนรถ + พ่วงท้าย: รูปทรง · ขีดจำกัด · จลนศาสตร์ · การตรวจชน
// ==========================================
//
// ทำไมต้องมีไฟล์นี้
// ----------------
// ระบบเดิมมองรถเป็น "จุดเดียว" ([lat,lng]) และไม่มีข้อจำกัดเรื่องรัศมีวงเลี้ยว
// พอมีพ่วงท้าย สมมติฐานทั้งสองข้อพังพร้อมกัน
//
//   1. รถหมุนอยู่กับที่ (R = 0) ไม่ได้อีกต่อไป — พ่วงพับทันที
//      รัศมีวงเลี้ยว R กับมุมพับข้อต่อ γ ผูกกันแน่นด้วย  sin γ = drawbar / R
//      R = 0 จึงไม่มีคำตอบ ไม่ใช่ "ทำได้แต่ไม่สวย" แต่เป็นไปไม่ได้เชิงกล
//
//   2. เส้นทางที่ "จุดกึ่งกลางไม่ชน" ไม่ได้แปลว่า "ขบวนไม่ชน"
//      ขบวนกว้าง 1.5 ม. ยาว 2.95 ม. และตอนเลี้ยว พ่วงยัง "กินเข้าใน" อีก
//
// ไฟล์นี้จึงให้สองอย่าง
//   ก) สูตรปิด (closed form) สำหรับค่าที่ตัดสินใจได้ทันที — R_min, การกินเข้าใน, มุมพับ
//   ข) ตัวจำลองเดินขบวนทีละก้าว สำหรับตรวจการชนด้วย "รูปร่างจริง"
//      ซึ่งจับสภาวะชั่วครู่ตอนเข้า/ออกโค้งได้ด้วย — สูตรปิดมองไม่เห็นส่วนนั้น
//
// หน่วยและระบบพิกัด
// ------------------
//   * ค่าตั้งทั้งหมดเป็น "เมตร"
//   * อินพุต/เอาต์พุตที่เป็นพิกัดใช้ [lat, lng] เหมือนทั้งโปรเจกต์
//   * การคำนวณภายในทำบนระนาบท้องถิ่น XY หน่วยเมตร (x = ตะวันออก, y = เหนือ)
//     ผ่าน makeLocalFrame() ของ geo.js — เร็วกว่า turf มากและไม่ต้องพึ่ง lib ภายนอก
//
// ไฟล์นี้เป็นฟังก์ชันบริสุทธิ์ล้วน ไม่พึ่ง React และไม่พึ่ง turf
// รันทดสอบด้วย  node tests/trailer.mjs  ได้ตรง ๆ

import { makeLocalFrame } from './geo.js';
import { followWaypoints } from './roverSim.js';

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

// ---------------------------------------------------------------------------
// ค่าตั้งต้น — วัดจากรถจริงเมื่อ 2026-08-13
//
// เก็บไว้ในไฟล์นี้ก่อน (ไม่ใส่ config.js) เพื่อให้เฟสแรกไม่ต้องแก้ไฟล์เดิมเลย
// ---------------------------------------------------------------------------
export const TRAILER_DEFAULTS = {
  // ---- ตัวรถ ----
  roverW: 1.00,        // ความกว้างตัวรถ
  roverL: 1.20,        // ความยาวตัวรถ
  rtkFromFront: 0.70,  // หน้ารถ -> บอร์ด RTK (จุดที่ ArduPilot ใช้นำทาง)

  // ---- จุดต่อพ่วง ----
  hitchBack: 0.80,     // บอร์ด RTK -> จุดต่อพ่วง (ไปทางท้าย)

  // ---- พ่วง ----
  drawbar: 1.40,       // จุดต่อพ่วง -> เพลาพ่วง  ★ ตัวกำหนดรัศมีวงเลี้ยว
  trailerW: 1.50,      // ความกว้างพ่วง
  trailerL: 1.60,      // ความยาวพ่วง
  axleToRear: 0.05,    // เพลาพ่วง -> ท้ายสุดของพ่วง

  // ---- มุมพับที่วัดจากรถจริง ----
  //
  // วัดโดยดันพ่วงด้วยมือจนชนตัวรถ แล้วอ่านมุม  วัดได้ 80° เมื่อ 2026-08-13
  //
  // ทำไมต้องใช้ค่าที่วัด ไม่ใช้ค่าที่คำนวณจากแปลน
  // ---------------------------------------------
  // jackknifeLimitDeg() คำนวณจาก "แปลนมองจากด้านบน" โดยถือว่าตัวรถกับตัวพ่วง
  // เป็นสี่เหลี่ยมแบนอยู่ระนาบเดียวกัน ซึ่งให้ค่า 16.1° สำหรับรถคันนี้
  // แต่ของจริงวัดได้ 80° ต่างกันมาก แปลว่าส่วนที่แปลนบอกว่าจะชนกัน
  // จริง ๆ อยู่คนละระดับความสูงจึงผ่านกันไปได้
  //
  // ค่าที่วัดจากของจริงย่อมถูกกว่าเสมอ จึงให้ค่านี้ทับค่าที่คำนวณ
  // (ค่าที่คำนวณยังเก็บไว้ใน geometricJackknifeDeg เพื่อเทียบ)
  measuredJackknifeDeg: 80,

  // ---- ค่าที่ผู้ใช้เลือก ----
  safetyMarginDeg: 10,       // เผื่อจากมุมที่ชนไว้กี่องศา
  maxOperatingGammaDeg: 40,  // เพดานมุมพับตอนใช้งานปกติ แม้จะยังไม่ชน
  turnRadius: 3.50,          // รัศมีวงเลี้ยวที่จะใช้วางแผน
  pickupW: 1.50,          // หน้ากว้างที่เก็บลูกกอล์ฟได้จริง (อาจแคบกว่าตัวถัง)
  overlap: 0.15,          // ระยะซ้อนทับระหว่างแถว
};

// ---------------------------------------------------------------------------
// เรขาคณิตพื้นฐานบนระนาบ XY
// ---------------------------------------------------------------------------

/** สี่เหลี่ยมผืนผ้ารอบจุดอ้างอิง — คืนมุมทั้งสี่ตามเข็ม/ทวนเข็มคงที่
 *
 * @param {number[]} c      จุดอ้างอิง [x, y]
 * @param {number[]} u      เวกเตอร์หน่วยทิศหน้า [ux, uy]
 * @param {number} front    ระยะจากจุดอ้างอิงไปด้านหน้า
 * @param {number} back     ระยะจากจุดอ้างอิงไปด้านหลัง
 * @param {number} halfW    ครึ่งความกว้าง
 */
export function bodyRect(c, u, front, back, halfW) {
  const [cx, cy] = c;
  const [ux, uy] = u;
  const nx = -uy;   // ตั้งฉาก ชี้ไปทางซ้ายของทิศหน้า
  const ny = ux;
  return [
    [cx + front * ux + halfW * nx, cy + front * uy + halfW * ny], // หน้า-ซ้าย
    [cx + front * ux - halfW * nx, cy + front * uy - halfW * ny], // หน้า-ขวา
    [cx - back * ux - halfW * nx, cy - back * uy - halfW * ny],   // หลัง-ขวา
    [cx - back * ux + halfW * nx, cy - back * uy + halfW * ny],   // หลัง-ซ้าย
  ];
}

/**
 * ตำแหน่งล้อซ้าย-ขวาของพ่วง
 *
 * ล้ออยู่ริมสองข้างของเพลา ห่างจากกึ่งกลางข้างละครึ่งความกว้างพ่วง
 * ตั้งฉากกับทิศที่พ่วงหันอยู่
 *
 * ทำไมต้องรู้ตำแหน่งล้อ ไม่ใช่แค่เพลา
 * ---------------------------------
 * เพลาบอกแค่แนวกลาง ซึ่งไม่พอจะรู้ว่าพ่วงกินที่กว้างแค่ไหนตอนเลี้ยว
 * ตอนเข้าโค้ง ล้อด้านในตัดเข้าลึกกว่าเพลาเสมอ (off-tracking) จึงเป็นตัวที่
 * ไปโดนสิ่งกีดขวางก่อน  ส่วนล้อด้านนอกกวาดออกกว้างกว่าเพลา
 *
 * @param {[number,number]} axle จุดกึ่งกลางเพลาพ่วง
 * @param {number} psi ทิศที่พ่วงหันอยู่ (เรเดียน)
 * @param {number} widthM ความกว้างพ่วง (ระยะระหว่างล้อสองข้าง)
 * @returns {{left:[number,number], right:[number,number]}}
 */
/**
 * ขนาดที่ตัวรถกินจริง วัดจาก "บอร์ด RTK" ซึ่งคือจุดที่ ArduPilot นำทาง
 *
 * เส้นทางที่เราวางคือเส้นทางของบอร์ด RTK ไม่ใช่ของตัวรถทั้งคัน
 * ระยะเผื่อรอบสิ่งกีดขวางจึงต้องเทียบกับขนาดตัวรถ ไม่ใช่ตั้งเท่าไรก็ได้
 *
 *   halfWidth    วิ่งตรงผ่านข้างก้อน — ข้างรถต้องไม่ทับก้อน
 *   pivotRadius  หยุดหมุนอยู่กับที่ — ตัวรถกวาดเป็นวงกลมรอบบอร์ด
 *                มุมรถที่ไกลจากบอร์ดที่สุดคือตัวกำหนด
 *
 * รถคันนี้ (1.00 x 1.20 ม. บอร์ดห่างหน้ารถ 0.70 ม.)
 *   วิ่งตรง    ต้องเผื่อ >= 0.50 ม.
 *   หมุนกับที่ ต้องเผื่อ >= 0.86 ม.
 *
 * @param {object} [cfg] ค่าตั้งตัวรถ (ไม่ส่งมาก็ใช้ค่าที่วัดจากรถจริง)
 */
export function roverFootprint(cfg = TRAILER_DEFAULTS) {
  const w = Number(cfg.roverW) || TRAILER_DEFAULTS.roverW;
  const l = Number(cfg.roverL) || TRAILER_DEFAULTS.roverL;
  const front = Number(cfg.rtkFromFront) || TRAILER_DEFAULTS.rtkFromFront;
  const half = w / 2;
  const back = Math.max(0, l - front);
  return {
    halfWidth: half,
    pivotRadius: Math.max(Math.hypot(front, half), Math.hypot(back, half)),
  };
}

export function trailerWheels(axle, psi, widthM) {
  const half = (Number(widthM) || 0) / 2;
  // ตั้งฉากกับทิศหน้า ชี้ไปทางซ้าย — แกนเดียวกับที่ bodyRect ใช้
  const nx = -Math.sin(psi);
  const ny = Math.cos(psi);
  return {
    left: [axle[0] + nx * half, axle[1] + ny * half],
    right: [axle[0] - nx * half, axle[1] - ny * half],
  };
}

/** กรอบสี่เหลี่ยมล้อมรูป [minX, minY, maxX, maxY] */
export function bboxOf(poly) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of poly) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

const bboxHit = (a, b) => !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);

/** จุด p อยู่ในรูปหลายเหลี่ยมไหม (ray casting) */
export function pointInPoly(p, poly) {
  const [px, py] = p;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const cross = (ox, oy, ax, ay, bx, by) => (ax - ox) * (by - oy) - (ay - oy) * (bx - ox);

/** ส่วนของเส้นตรง p1p2 ตัดกับ p3p4 ไหม */
export function segIntersect(p1, p2, p3, p4) {
  const d1 = cross(p3[0], p3[1], p4[0], p4[1], p1[0], p1[1]);
  const d2 = cross(p3[0], p3[1], p4[0], p4[1], p2[0], p2[1]);
  const d3 = cross(p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]);
  const d4 = cross(p1[0], p1[1], p2[0], p2[1], p4[0], p4[1]);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  // กรณีเรียงกันบนเส้นเดียว (แตะกันพอดี) — นับว่าชน เพราะเป็นการสัมผัสจริง
  const on = (a, b, p) =>
    Math.abs(cross(a[0], a[1], b[0], b[1], p[0], p[1])) < 1e-12 &&
    p[0] >= Math.min(a[0], b[0]) - 1e-12 && p[0] <= Math.max(a[0], b[0]) + 1e-12 &&
    p[1] >= Math.min(a[1], b[1]) - 1e-12 && p[1] <= Math.max(a[1], b[1]) + 1e-12;
  return on(p3, p4, p1) || on(p3, p4, p2) || on(p1, p2, p3) || on(p1, p2, p4);
}

/** รูปหลายเหลี่ยมสองรูปซ้อนทับกันไหม (รองรับรูปเว้า)
 *
 * ต้องเช็คสามอย่าง ไม่ใช่แค่ขอบตัดกัน เพราะรูปหนึ่งอาจอยู่ในอีกรูปทั้งดุ้น
 */
export function polysIntersect(a, b) {
  for (let i = 0; i < a.length; i++) {
    const a1 = a[i];
    const a2 = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j++) {
      if (segIntersect(a1, a2, b[j], b[(j + 1) % b.length])) return true;
    }
  }
  return pointInPoly(a[0], b) || pointInPoly(b[0], a);
}

/** รูป inner อยู่ใน outer ทั้งรูปไหม */
export function polyInsidePoly(inner, outer) {
  for (const p of inner) if (!pointInPoly(p, outer)) return false;
  for (let i = 0; i < inner.length; i++) {
    const a1 = inner[i];
    const a2 = inner[(i + 1) % inner.length];
    for (let j = 0; j < outer.length; j++) {
      if (segIntersect(a1, a2, outer[j], outer[(j + 1) % outer.length])) return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// สูตรปิด — ตอบได้ทันทีโดยไม่ต้องจำลอง
// ---------------------------------------------------------------------------

// สมมติฐานของแบบจำลอง — สำคัญ อ่านก่อนใช้ตัวเลข
// ------------------------------------------------
// waypoint ที่ส่งให้บอร์ดหมายถึงตำแหน่งของ "บอร์ด RTK" เราจึงถือว่า
// บอร์ด RTK เดินตามเส้นทางที่วางไว้ และ **ทิศหน้ารถสัมผัสกับเส้นทางที่จุดนั้น**
// ซึ่งเป๊ะเมื่อบอร์ดอยู่ตรงจุดหมุนของตัวรถพอดี
//
// ผลที่ตามมาที่มองข้ามไม่ได้: จุดต่อพ่วงอยู่ "ห้อยท้าย" ห่างออกไป m = hitchBack
// เวลารถเลี้ยว จุดต่อพ่วงจึงเหวี่ยงออกนอกโค้ง ทำให้มุมพับ **มากกว่า**
// สูตรตำราที่ใช้กันทั่วไป (sin γ = L/R ซึ่งใช้ได้เฉพาะเมื่อจุดต่ออยู่ตรงจุดหมุนพอดี)
//
//        γ = atan(m/R) + atan( L / √(R² + m² − L²) )
//
// ตัวอย่างรถคันนี้ (m = 0.80, L = 1.40, R = 3.50):
//        สูตรง่าย   asin(1.40/3.50)             = 23.6°   ← ต่ำกว่าความจริงมาก
//        สูตรถูก    atan(0.8/3.5)+atan(1.4/3.31) = 35.8°
//
// ตัวจำลอง runTrain() ใช้แบบจำลองเดียวกันนี้ และเทสต์ยืนยันว่าทั้งสองตรงกัน

/** มุมพับข้อต่อในสภาวะคงตัว เมื่อบอร์ด RTK วิ่งวงกลมรัศมี R (องศา)
 *
 * @param {number} radius       รัศมีวงที่บอร์ด RTK วิ่ง
 * @param {number} drawbar      จุดต่อพ่วง -> เพลาพ่วง
 * @param {number} hitchOffset  บอร์ด RTK -> จุดต่อพ่วง (คานยื่นท้าย)
 */
export function steadyHitchAngleDeg(radius, drawbar, hitchOffset = 0) {
  const inner = radius * radius + hitchOffset * hitchOffset - drawbar * drawbar;
  if (!(inner > 0)) return 90;
  return (Math.atan2(hitchOffset, radius) + Math.atan2(drawbar, Math.sqrt(inner))) * R2D;
}

/** รัศมีวงเลี้ยวต่ำสุดที่ทำให้มุมพับไม่เกิน gammaDeg
 *
 * แก้สมการเชิงตัวเลข เพราะสูตรผกผันของ steadyHitchAngleDeg() ยาวและพลาดง่าย
 * γ ลดลงเมื่อ R เพิ่มแบบเอกโทน การแบ่งครึ่งจึงลู่เข้าเสมอ
 */
export function minTurnRadius(drawbar, gammaDeg, hitchOffset = 0) {
  if (!(gammaDeg > 0)) return Infinity;
  let lo = Math.max(drawbar, hitchOffset) * 1.0001 + 1e-6;
  let hi = Math.max(drawbar, hitchOffset) * 500 + 100;
  if (steadyHitchAngleDeg(hi, drawbar, hitchOffset) > gammaDeg) return Infinity;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (steadyHitchAngleDeg(mid, drawbar, hitchOffset) > gammaDeg) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** ระยะที่เพลาพ่วง "กินเข้าใน" โค้ง เทียบกับวงที่บอร์ด RTK วิ่ง (เมตร)
 *
 *  R_พ่วง = √(R² + m² − drawbar²)   ->   กินเข้าใน = R − R_พ่วง
 *  นี่คือระยะที่ทำให้พ่วงชนสิ่งกีดขวางแม้ตัวรถผ่านไปได้
 */
export function offTracking(radius, drawbar, hitchOffset = 0) {
  const inner = radius * radius + hitchOffset * hitchOffset - drawbar * drawbar;
  if (!(inner > 0)) return Infinity;
  return radius - Math.sqrt(inner);
}

// ---------------------------------------------------------------------------
// รูปทรงขบวนและขีดจำกัดที่คำนวณได้จากค่าที่วัดมา
// ---------------------------------------------------------------------------

/**
 * แปลงค่าที่วัดจากรถจริง เป็นตัวเลขที่ใช้วางแผนได้
 *
 * ค่าที่คืนมาทั้งหมดอิงกับ "บอร์ด RTK" เป็นจุดศูนย์ เพราะนั่นคือจุดที่
 * ArduPilot ใช้นำทางจริง และเป็นจุดที่ waypoint หมายถึง
 */
export function trainGeometry(cfg = {}) {
  const c = { ...TRAILER_DEFAULTS, ...cfg };

  const rtkToRear = c.roverL - c.rtkFromFront;          // RTK -> ท้ายรถ
  const hitchBeyondRover = c.hitchBack - rtkToRear;     // คานลากยื่นพ้นท้ายรถ
  const axleToFront = c.trailerL - c.axleToRear;        // เพลาพ่วง -> หน้าพ่วง
  const trailerFrontFromHitch = c.drawbar - axleToFront; // ติดลบ = หน้าพ่วงล้ำหน้าจุดต่อ
  const gapStraight = trailerFrontFromHitch + hitchBeyondRover; // ช่องว่างตอนตรง

  const trainLength = c.hitchBack + c.drawbar + c.axleToRear;   // RTK -> ท้ายพ่วง
  const totalLength = c.rtkFromFront + trainLength;             // หน้ารถ -> ท้ายพ่วง

  // ระยะที่รถต้องวิ่งเลยปลายแถวก่อนเริ่มเลี้ยว ไม่งั้นพ่วงยังไม่พ้นแถว
  const overrun = trainLength;

  // ระยะไกลสุดจาก RTK ถึงมุมใดมุมหนึ่งของขบวน (ใช้กรองหยาบตอนตรวจชน)
  const reach = Math.max(
    Math.hypot(c.rtkFromFront, c.roverW / 2),
    Math.hypot(rtkToRear, c.roverW / 2),
    c.hitchBack + Math.hypot(
      Math.max(Math.abs(trailerFrontFromHitch), c.drawbar + c.axleToRear),
      c.trailerW / 2
    )
  );

  // มุมชนที่คำนวณจากแปลนมองด้านบน (ถือว่าทุกอย่างอยู่ระนาบเดียวกัน)
  const geometricJackknifeDeg = jackknifeLimitDeg(c);
  // มุมชนที่วัดจากรถจริง — ถ้ามี ให้ใช้ค่านี้เสมอ
  const measuredJackknifeDeg = Number.isFinite(c.measuredJackknifeDeg)
    ? c.measuredJackknifeDeg
    : null;
  const jackknifeDeg = measuredJackknifeDeg ?? geometricJackknifeDeg;
  const contactLimited = jackknifeDeg < 90;

  // รัศมีที่ทำให้มุมพับแตะจุดชนพอดี — ต่ำกว่านี้คือชนทางกายภาพ
  const absMinRadius = contactLimited
    ? minTurnRadius(c.drawbar, jackknifeDeg, c.hitchBack)
    : Infinity;

  // มุมพับที่ยอมให้ใช้จริง — เอาค่าที่เข้มกว่าระหว่างสองข้อ
  //
  //   ก) เผื่อจากจุดชนไว้ safetyMarginDeg  เพราะยังมีสภาวะชั่วครู่ตอนเข้าโค้ง
  //      ความคลาดของการเกาะเส้นทาง พื้นลื่น และการแกว่ง
  //   ข) เพดานตอนใช้งานปกติ maxOperatingGammaDeg  แม้จะยังไม่ชน
  //      เพราะมุมพับสูง ๆ ทำให้ยางพ่วงไถ พ่วงกินเข้าในโค้งมาก
  //      และถ้าจำเป็นต้องหยุด/ถอยตอนนั้นจะพับติดทันที
  const margin = c.safetyMarginDeg ?? 10;
  const cap = c.maxOperatingGammaDeg ?? 40;
  const practicalGammaDeg = Math.min(contactLimited ? jackknifeDeg - margin : 90, cap);
  const recommendedRadius = practicalGammaDeg > 0
    ? minTurnRadius(c.drawbar, practicalGammaDeg, c.hitchBack)
    : Infinity;

  const planRadius = Math.max(c.turnRadius || 0, 0);
  const warnings = [];

  if (measuredJackknifeDeg === null) {
    warnings.push(
      'ยังไม่ได้ใส่มุมพับที่วัดจากรถจริง — ระบบใช้ค่าที่คำนวณจากแปลนมองด้านบน ' +
      'ซึ่งถือว่าตัวรถกับตัวพ่วงอยู่ระนาบเดียวกัน อาจเข้มงวดเกินจริงมาก ' +
      'แนะนำให้ดันพ่วงด้วยมือจนชนแล้ววัดมุมจริง'
    );
  } else if (Math.abs(measuredJackknifeDeg - geometricJackknifeDeg) > 10) {
    warnings.push(
      `มุมที่วัดจริง ${measuredJackknifeDeg.toFixed(0)}° ต่างจากที่คำนวณจากแปลน ` +
      `${geometricJackknifeDeg.toFixed(1)}° มาก — แปลว่าส่วนที่แปลนบอกว่าจะชนกัน ` +
      'จริง ๆ อยู่คนละระดับความสูงจึงผ่านกันไปได้ ระบบใช้ค่าที่วัดจริง'
    );
  }

  if (gapStraight <= 0) {
    warnings.push(
      `ตอนวิ่งตรง หน้าพ่วงกับท้ายรถซ้อนกันในแปลนมองด้านบน ` +
      `(${gapStraight.toFixed(2)} ม.) — ปกติแปลว่าอยู่คนละระดับความสูง ` +
      'แต่ให้ตรวจค่า hitchBack / drawbar / axleToRear ซ้ำอีกครั้ง'
    );
  }

  // รัศมีที่ใหญ่เกินราว 5 ม. ทำให้แถบขอบกว้างจนเสียพื้นที่และกลับหัวแถวลำบาก
  // ต้องบอกตั้งแต่ตอนกรอกค่า ไม่ใช่ปล่อยให้ไปเจอตอนวางแผนแล้วงง
  if (contactLimited && recommendedRadius > 5) {
    warnings.push(
      `รูปทรงนี้บังคับให้ตีวงกว้างถึง ${recommendedRadius.toFixed(2)} ม. ` +
      `เพราะหัวพ่วงชนท้ายรถตั้งแต่มุมพับ ${jackknifeDeg.toFixed(1)}° ` +
      `(ช่องว่างท้ายรถ-หน้าพ่วงมีแค่ ${(gapStraight * 100).toFixed(0)} ซม.) — ` +
      `ต่อคานลากให้ยาวขึ้นจะช่วยได้มากที่สุด`
    );
  }

  if (planRadius > 0 && contactLimited && planRadius <= absMinRadius) {
    warnings.push(
      `รัศมีวงเลี้ยวที่ตั้งไว้ ${planRadius.toFixed(2)} ม. ต่ำกว่าจุดที่หัวพ่วงชนท้ายรถ ` +
      `(${absMinRadius.toFixed(2)} ม.) — ต้องเพิ่มขึ้น`
    );
  } else if (planRadius > 0) {
    const g = steadyHitchAngleDeg(planRadius, c.drawbar, c.hitchBack);
    const margin = jackknifeDeg - g;
    if (margin < 8) {
      warnings.push(
        `รัศมี ${planRadius.toFixed(2)} ม. ทำให้มุมพับ ${g.toFixed(1)}° ` +
        `เหลือระยะเผื่อถึงจุดชนแค่ ${margin.toFixed(1)}° — แนะนำให้เผื่ออย่างน้อย 10°`
      );
    }
  }

  if (c.pickupW > c.trailerW) {
    warnings.push('หน้ากว้างที่เก็บได้ มากกว่าความกว้างตัวพ่วง — ตรวจค่าอีกครั้ง');
  }

  // ระยะห่างแถวที่แนะนำ มาจาก "หน้ากว้างที่เก็บได้จริง" ไม่ใช่ความกว้างตัวถัง
  const rowSpacing = Math.max(0.1, (c.pickupW || c.trailerW) - (c.overlap || 0));

  return {
    cfg: c,
    rtkToRear,
    hitchBeyondRover,
    axleToFront,
    trailerFrontFromHitch,
    gapStraight,
    trainLength,
    totalLength,
    overrun,
    reach,
    /** มุมพับที่หัวพ่วงชนตัวรถ (องศา) — ใช้ค่าที่วัดจริงถ้ามี */
    jackknifeDeg,
    /** ค่าที่คำนวณจากแปลนมองด้านบน (เก็บไว้เทียบ) */
    geometricJackknifeDeg,
    /** ค่าที่วัดจากรถจริง (null = ยังไม่ได้วัด) */
    measuredJackknifeDeg,
    /** ถูกจำกัดด้วยการชนจริง (ไม่ใช่แค่ข้อจำกัดด้านการควบคุม) */
    contactLimited,
    /** รัศมีวงเลี้ยวต่ำสุดสัมบูรณ์ — ต่ำกว่านี้คือชนทางกายภาพ */
    absMinRadius,
    /** มุมพับที่ยอมให้ใช้จริง (เผื่อจากจุดชนแล้ว) */
    practicalGammaDeg,
    /** รัศมีวงเลี้ยวที่แนะนำให้ใช้วางแผน */
    recommendedRadius,
    /** มุมพับที่จะเกิดจริงเมื่อใช้ turnRadius ที่ตั้งไว้ (สภาวะคงตัว) */
    hitchAngleAtPlan: planRadius > 0 ? steadyHitchAngleDeg(planRadius, c.drawbar, c.hitchBack) : null,
    /** พ่วงกินเข้าในโค้งเท่าไรเมื่อใช้ turnRadius ที่ตั้งไว้ */
    offTrackingAtPlan: planRadius > 0 ? offTracking(planRadius, c.drawbar, c.hitchBack) : null,
    /** ระยะห่างแถวที่แนะนำ */
    rowSpacing,
    /**
     * ระยะเผื่อรอบสิ่งกีดขวางที่ควรใช้
     *
     * = ระยะไกลสุดจากบอร์ด RTK (จุดที่เส้นทางอ้างอิง) ถึงมุมใดมุมหนึ่งของขบวน
     *   คิดทุกมุมพับที่พ่วงทำได้ ตั้งแต่ −jackknife ถึง +jackknife
     *
     * ทำไมต้องคิดแบบนี้
     * ----------------
     * เคยใช้ "ครึ่งกว้างขบวน + ระยะที่มุมรถกวาดตอนเลี้ยว" ซึ่งได้ 1.31 ม.
     * แต่สูตรนั้นคิดเฉพาะตอนเลี้ยวนุ่ม ๆ ที่รัศมีที่วางแผนไว้  พอเจอมุมหักจริง
     * (บอร์ดสั่งหมุนตัว) พ่วงจะถูกลากเฉียงและมุมท้ายพ่วงเหวี่ยงออกไปไกลกว่านั้นมาก
     *
     * ทดสอบกับสิ่งกีดขวาง 6 รูปแบบ (ก้อนกลางแปลง · เล็กกระจาย · ชิดขอบ ·
     * เรียงแนว · ใหญ่ติดกัน · ยาวขวางแปลง):
     *   1.31 ม. -> ยังชน 19-199 ม. ทุกแบบ
     *   1.60 ม. -> เหลือชนแบบเดียว 3 ม.
     *   2.00 ม. -> ไม่ชนเลยทุกแบบ
     * ค่าที่สูตรนี้ให้ (2.43 ม.) จึงมีเผื่อไว้พอสมควร
     *
     * ค่านี้เป็นแค่ "ค่าตั้งต้น" — หน้าเว็บให้กรอกเองทับได้
     */
    obstacleClearance: (() => {
      let far = 0;
      const limit = jackknifeDeg;
      for (let g = -limit; g <= limit; g += 2) {
        const rad = g * D2R;
        const hitch = [-c.hitchBack, 0];
        const axle = [hitch[0] - c.drawbar * Math.cos(rad), hitch[1] - c.drawbar * Math.sin(rad)];
        const corners = [
          ...bodyRect([0, 0], [1, 0], c.rtkFromFront, rtkToRear, c.roverW / 2),
          ...bodyRect(axle, [Math.cos(rad), Math.sin(rad)], axleToFront, c.axleToRear, c.trailerW / 2),
        ];
        for (const q of corners) far = Math.max(far, Math.hypot(q[0], q[1]));
      }
      return far;
    })(),
    /** จำนวนแถวที่ต้องเว้นเวลากลับหัวแถว */
    skipRows: planRadius > 0 ? Math.ceil((2 * planRadius) / rowSpacing) : null,
    /** ความลึกแถบขอบที่ต้องกันไว้เป็นที่กลับรถ
     *
     * ต้องลึกพอให้ "ตัว U มุมมน" ทั้งอันอยู่ข้างใน
     *   วิ่งเลยปลายแถว + ระยะสัมผัสของส่วนโค้ง (= R) + ระยะที่ตัวรถกินออกข้าง
     * เป็นตัวเลขไว้ "ดูก่อนวาด" เฉย ๆ  ตัวสร้างเส้นทางจริง (rowPath.js)
     * คำนวณความลึกที่ใช้จริงจากรูปโค้งแต่ละจุดเอง ไม่ได้อ่านค่านี้
     */
    headland: planRadius > 0
      ? overrun + planRadius + Math.max(
        Math.max(c.trailerW, c.roverW) / 2,
        Math.hypot(c.rtkFromFront, c.roverW / 2),
        Math.hypot(rtkToRear, c.roverW / 2)
      ) + 0.5
      : null,
    warnings,
  };
}

/**
 * หามุมพับที่ "หัวพ่วงชนตัวรถ" โดยกวาดหาเชิงตัวเลข
 *
 * ทำไมไม่ใช้สูตร
 * -------------
 * มุมนี้ขึ้นกับความสัมพันธ์ของหลายค่าพร้อมกัน (คานลากยื่นเท่าไร หน้าพ่วงล้ำจุดต่อ
 * เท่าไร ความกว้างของทั้งสองตัว) สูตรปิดจะยาวและพลาดง่ายเมื่อค่าเปลี่ยนเครื่องหมาย
 * การกวาดหาแบบนี้ตรงไปตรงมาและถูกเสมอ  ทำครั้งเดียวตอนเปลี่ยนค่าตั้ง จึงไม่ใช่คอขวด
 *
 * ระบบพิกัด: จุดต่อพ่วงอยู่ที่ (0,0)  แกน +x ชี้ไปทางท้าย
 */
export function jackknifeLimitDeg(cfg = {}, stepDeg = 0.05) {
  const c = { ...TRAILER_DEFAULTS, ...cfg };
  const rtkToRear = c.roverL - c.rtkFromFront;
  const hitchBeyondRover = c.hitchBack - rtkToRear;
  const axleToFront = c.trailerL - c.axleToRear;

  // ตัวรถในกรอบของจุดต่อพ่วง (สี่เหลี่ยมขนานแกน)
  const rearX = -hitchBeyondRover;             // ท้ายรถ
  const frontX = rearX - c.roverL;             // หน้ารถ
  const hw = c.roverW / 2;
  const rover = [
    [frontX, hw],
    [rearX, hw],
    [rearX, -hw],
    [frontX, -hw],
  ];

  // ตัวพ่วงวัดตามแกนของตัวเอง จากจุดต่อพ่วง
  const uFront = c.drawbar - axleToFront;      // ติดลบ = ล้ำหน้าจุดต่อ
  const uRear = c.drawbar + c.axleToRear;
  const tw = c.trailerW / 2;

  const trailerAt = (gammaDeg) => {
    const g = gammaDeg * D2R;
    const cg = Math.cos(g);
    const sg = Math.sin(g);
    const pt = (u, w) => [u * cg - w * sg, u * sg + w * cg];
    return [pt(uFront, tw), pt(uFront, -tw), pt(uRear, -tw), pt(uRear, tw)];
  };

  if (polysIntersect(trailerAt(0), rover)) return 0;

  for (let g = stepDeg; g <= 90; g += stepDeg) {
    if (polysIntersect(trailerAt(g), rover)) return Math.round((g - stepDeg) * 100) / 100;
  }
  return 90;
}

// ---------------------------------------------------------------------------
// ตัวจำลองเดินขบวน
// ---------------------------------------------------------------------------
//
// จลนศาสตร์พ่วงเพลาเดียว
// ----------------------
// ให้ H = จุดต่อพ่วง, A = เพลาพ่วง, ψ = ทิศที่พ่วงหันไป, L = drawbar
//
//     A = H − L·(cos ψ, sin ψ)
//
// เพลาพ่วงเคลื่อนที่ได้เฉพาะตามแนวที่ตัวเองหัน (ล้อไม่ไถลข้าง) จึงได้
//
//     Ȧ · n = 0   เมื่อ n = (−sin ψ, cos ψ)
//     ⟹  ψ̇ = (Ḣ · n) / L
//
// รูปแบบไม่ต่อเนื่อง (ใช้ Heun เพื่อความแม่นยำ):
//
//     Δψ = ½[ k(ψ) + k(ψ + k(ψ)) ]   เมื่อ k(ψ) = (ΔH · n(ψ)) / L
//
// ข้อดีของการจำลองแบบนี้คือจับ "สภาวะชั่วครู่" ตอนเข้า/ออกโค้งได้ด้วย
// ซึ่งกินพื้นที่มากกว่าสภาวะคงตัวที่สูตร √(R²−L²) บอก

/** เดินขบวนไปตามเส้นทาง เรียก onStep ทุกก้าว (ไม่เก็บอะไรไว้ในหน่วยความจำ)
 *
 * ตัวจำลองนี้ให้ "ขอบบนแบบเข้มงวด" ไม่ใช่ค่าที่จะเกิดจริง
 * ------------------------------------------------------
 * แบบจำลองถือว่ารถเดินตรงตามคอร์ด แล้ว **หมุนอยู่กับที่** ที่จุด waypoint
 * ซึ่งเป็นกรณีเลวร้ายที่สุด  ของจริง ArduPilot ที่ตั้ง WP_PIVOT_ANGLE = 0
 * จะไม่หมุนอยู่กับที่ แต่จะลัดโค้งอย่างนุ่มนวลผ่าน waypoint
 *
 * ผลคือมุมพับที่จำลองได้จะสูงกว่าค่าของโค้งเรียบตาม "องศาต่อจุด"
 * และลดลงเข้าหาค่าของโค้งเรียบเมื่อซอยละเอียดขึ้น (ยืนยันในเทสต์)
 *
 *      มุมพับที่จำลองได้ ≤ steadyHitchAngleDeg(R) + (องศาต่อจุด)
 *
 * วิธีใช้ตัวเลขทั้งสอง
 *   * steadyHitchAngleDeg()  = ค่าที่คาดว่าจะเกิดจริง -> ใช้เทียบกับเพดานการใช้งาน
 *   * ค่าที่จำลองได้         = กรณีเลวร้ายสุด        -> ใช้เทียบกับมุมที่ชนจริง
 *
 * @param {Array<[number,number]>} xy   เส้นทางของบอร์ด RTK บนระนาบเมตร
 * @param {object} geo                  ผลจาก trainGeometry()
 * @param {object} opts
 * @param {number} opts.step            ระยะต่อก้าวตอนวิ่งตรง (เมตร)
 * @param {number} opts.maxTurnDeg      องศาสูงสุดต่อก้าวตอนหมุน
 * @param {function} opts.onStep        เรียกทุกก้าวด้วย state
 * @returns {{steps:number, maxHitchDeg:number}}
 */
export function runTrain(xy, geo, opts = {}) {
  const { step = 0.25, maxTurnDeg = 2, onStep } = opts;
  const c = geo.cfg;
  const L = c.drawbar;

  if (!xy || xy.length < 2) return { steps: 0, maxHitchDeg: 0 };

  // ทิศของแต่ละช่วง (ข้ามช่วงที่ยาวเป็นศูนย์)
  const segs = [];
  for (let i = 0; i < xy.length - 1; i++) {
    const dx = xy[i + 1][0] - xy[i][0];
    const dy = xy[i + 1][1] - xy[i][1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) continue;
    segs.push({ a: xy[i], b: xy[i + 1], u: [dx / len, dy / len], len });
  }
  if (segs.length === 0) return { steps: 0, maxHitchDeg: 0 };

  let pos = segs[0].a;
  let u = segs[0].u;
  let psi = Math.atan2(u[1], u[0]);   // เริ่มต้นให้พ่วงเรียงตรงกับรถ
  let steps = 0;
  let maxHitchDeg = 0;

  const hitchOf = (p, uu) => [p[0] - c.hitchBack * uu[0], p[1] - c.hitchBack * uu[1]];

  /** ขยับไปสถานะใหม่ แล้วอินทิเกรตทิศของพ่วง */
  const advance = (newPos, newU, index) => {
    const h0 = hitchOf(pos, u);
    const h1 = hitchOf(newPos, newU);
    const dx = h1[0] - h0[0];
    const dy = h1[1] - h0[1];

    const k = (p) => (-dx * Math.sin(p) + dy * Math.cos(p)) / L;
    const k1 = k(psi);
    const k2 = k(psi + k1);
    psi += (k1 + k2) / 2;

    pos = newPos;
    u = newU;
    steps += 1;

    // มุมพับ = ผลต่างระหว่างทิศรถกับทิศพ่วง (−180..180)
    //
    // psi เป็นค่าสะสม ไม่ได้ถูกจำกัดช่วง เส้นทางที่กลับตัวหลายรอบจะทำให้
    // ผลต่างวิ่งไปได้หลายพันองศา  สูตรเดิม (d + 540) % 360 − 180 ใช้ไม่ได้
    // เพราะ % ของ JS คงเครื่องหมายของตัวตั้ง พอ d < −540 ก็หลุดช่วงทันที
    // (เคยรายงานมุมพับ 404° ทั้งที่เส้นทางหักจริงไม่ถึง 25°)
    const heading = Math.atan2(u[1], u[0]);
    const diff = (psi - heading) * R2D;
    let hitchDeg = ((((diff % 360) + 540) % 360) + 360) % 360 - 180;
    const absHitch = Math.abs(hitchDeg);
    if (absHitch > maxHitchDeg) maxHitchDeg = absHitch;

    if (onStep) {
      const axle = [h1[0] - L * Math.cos(psi), h1[1] - L * Math.sin(psi)];
      onStep({
        index,
        pos,
        u,
        psi,
        hitch: h1,
        axle,
        hitchDeg,
        rover: bodyRect(pos, u, c.rtkFromFront, geo.rtkToRear, c.roverW / 2),
        trailer: bodyRect(axle, [Math.cos(psi), Math.sin(psi)], geo.axleToFront, c.axleToRear, c.trailerW / 2),
      });
    }
  };

  advance(pos, u, 0);   // บันทึกสถานะเริ่มต้น

  for (let s = 0; s < segs.length; s++) {
    const seg = segs[s];

    // ---- หมุนตัวอยู่กับที่ให้เข้าทิศของช่วงใหม่ ----
    //
    // ต้องซอยการหมุนเป็นก้าวเล็ก ๆ ไม่ใช่พลิกทีเดียว เพราะตอนรถหมุน
    // จุดต่อพ่วงกวาดเป็นส่วนโค้งรัศมี hitchBack และ "ผลัก" พ่วงจริง ๆ
    // ถ้าพลิกทีเดียวตัวอินทิเกรตจะเพี้ยนและมองไม่เห็นการพับ
    if (s > 0) {
      const prevU = segs[s - 1].u;
      const a0 = Math.atan2(prevU[1], prevU[0]);
      const a1 = Math.atan2(seg.u[1], seg.u[0]);
      let d = ((a1 - a0) * R2D + 540) % 360 - 180;
      const n = Math.ceil(Math.abs(d) / maxTurnDeg);
      for (let i = 1; i <= n; i++) {
        const a = a0 + (d * D2R * i) / n;
        advance(seg.a, [Math.cos(a), Math.sin(a)], s);
      }
    }

    // ---- เดินหน้าตามช่วง ----
    const n = Math.max(1, Math.ceil(seg.len / step));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      advance([seg.a[0] + (seg.b[0] - seg.a[0]) * t, seg.a[1] + (seg.b[1] - seg.a[1]) * t], seg.u, s);
    }
  }

  return { steps, maxHitchDeg };
}

// ---------------------------------------------------------------------------
// การตรวจชนด้วยรูปร่างจริง
// ---------------------------------------------------------------------------

/** แปลง ring [lat,lng] เป็น XY และปิดรูปให้เรียบร้อย */
function ringToXY(ring, frame) {
  const out = [];
  for (const p of ring) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    out.push(frame.toXY(p));
  }
  // ตัดจุดปิดรูปซ้ำออก — pointInPoly/polysIntersect ปิดรูปให้เองอยู่แล้ว
  if (out.length > 2) {
    const f = out[0];
    const l = out[out.length - 1];
    if (Math.abs(f[0] - l[0]) < 1e-9 && Math.abs(f[1] - l[1]) < 1e-9) out.pop();
  }
  return out;
}

/**
 * ตรวจว่าขบวนชนอะไรบ้างตลอดเส้นทาง
 *
 * ต่างจาก countObstacleCrossings() ของเดิมตรงที่ตัวนั้นตรวจแค่ "เส้นกึ่งกลาง"
 * ตัวนี้ตรวจ "รูปร่างจริงของตัวรถและตัวพ่วง" ทุกก้าว จึงจับได้ทั้ง
 *   * ขบวนกว้าง 1.5 ม. เบียดสิ่งกีดขวางที่เส้นกึ่งกลางเฉียดไป
 *   * พ่วงกินเข้าในโค้งจนชน ทั้งที่ตัวรถผ่านไปได้
 *   * มุมพับเกินขีด (พ่วงชนท้ายรถ / พับ)
 *
 * @param {Array<[number,number]>} points   เส้นทางของบอร์ด RTK [lat,lng]
 * @param {object} geo                      ผลจาก trainGeometry()
 * @param {object} opts
 * @param {Array} opts.obstacles            สิ่งกีดขวาง [lat,lng][][] (ไม่ต้องขยายขอบ)
 * @param {Array} opts.boundary             ขอบเขตพื้นที่ [lat,lng][] (ถ้าส่งมาจะตรวจว่าออกนอกไหม)
 * @param {number} opts.step                ระยะต่อก้าว (เมตร)
 * @param {number} opts.maxReports          จำกัดจำนวนรายงาน
 */
/**
 * เดินขบวนไปตามเส้นทาง แล้วเรียก onStep ทุกก้าว — เลือกได้ว่าจะเดินแบบไหน
 *
 * 'worst' (ค่าเริ่มต้น)
 *   runTrain — เดินตรงตามคอร์ดแล้ว "หมุนอยู่กับที่ทุกจุด" เป็นขอบบนแบบเข้มงวด
 *   ใช้ตอนอยากรู้ว่า "แย่ที่สุดเท่าที่เป็นไปได้คือเท่าไร"
 *
 * 'board'
 *   followWaypoints — วิ่งแบบ ArduPilot จริง (ถึงจุดที่ WP_RADIUS · หยุดหมุน
 *   เฉพาะมุมเกิน WP_PIVOT_ANGLE · เลี้ยวตามอัตราที่บอร์ดทำได้)
 *   ใช้ตอนจะ "ชี้จุดให้ผู้ใช้ดูบนแผนที่" เพราะต้องเป็นสิ่งที่เกิดขึ้นจริง
 *
 * ทำไมต้องแยก
 * ----------
 * แบบ worst หมุนอยู่กับที่ทุก waypoint รวมถึงจุดที่บอร์ดวิ่งผ่านเฉย ๆ
 * ทุกการหมุนปลอมทำให้มุมพับพุ่งขึ้นชั่วขณะ แล้วถูกนับเป็น "พ่วงพับ" ทั้งที่
 * ของจริงไม่เกิด  วัดกับแปลงจริง (แถวขนาน): 192 ก้าว -> 22 ก้าว ที่พับจริง
 * และบางแปลง 40 -> 2  จุดแดงบนแผนที่ส่วนใหญ่จึงเป็นการเตือนเกินจริง
 */
function driveTrain(xy, geo, opts, onStep) {
  if (opts.drive !== 'board') {
    return runTrain(xy, geo, { step: opts.step, maxTurnDeg: opts.maxTurnDeg, onStep });
  }
  const c = geo.cfg;
  let steps = 0;
  let maxHitchDeg = 0;
  const run = followWaypoints(xy, {
    nav: opts.nav,
    geo,
    recordStepM: opts.step,
    recordStepDeg: 3,
    onState: (st) => {
      steps += 1;
      const ah = Math.abs(st.hitchDeg);
      if (ah > maxHitchDeg) maxHitchDeg = ah;
      onStep({
        index: st.wp,
        pos: st.pos,
        u: st.u,
        psi: st.psi,
        hitch: st.hitch,
        axle: st.axle,
        hitchDeg: st.hitchDeg,
        mode: st.mode,
        rover: bodyRect(st.pos, st.u, c.rtkFromFront, geo.rtkToRear, c.roverW / 2),
        trailer: bodyRect(st.axle, [Math.cos(st.psi), Math.sin(st.psi)],
          geo.axleToFront, c.axleToRear, c.trailerW / 2),
      });
    },
  });
  return { steps, maxHitchDeg, stuck: run.stuck, reachedEnd: run.ok };
}

export function checkTrainCollisions(points, geo, opts = {}) {
  const {
    obstacles = [],
    boundary = null,
    step = 0.3,
    maxTurnDeg = 2,
    maxReports = 50,
    checkJackknife = true,
  } = opts;

  const empty = {
    obstacleHits: 0, boundaryHits: 0, jackknifeSteps: 0,
    steps: 0, maxHitchDeg: 0, reports: [], firstHitLatLng: null, hitPoints: [],
  };
  if (!points || points.length < 2) return empty;

  const frame = makeLocalFrame(points[0]);
  const xy = points
    .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .map((p) => frame.toXY(p));
  if (xy.length < 2) return empty;

  // สิ่งกีดขวาง + กรอบที่ขยายด้วยระยะเอื้อมของขบวน
  //
  // การกรองด้วยกรอบที่ขยายแล้วทำให้ 99% ของก้าวจบด้วยการเทียบตัวเลขไม่กี่ครั้ง
  // ไม่ต้องสร้างรูปหลายเหลี่ยมของขบวนเลย — เป็นตัวที่ทำให้ตรวจเส้นทางเป็นหมื่นก้าวได้
  const obs = obstacles
    .filter((o) => o && o.length >= 3)
    .map((o) => {
      const poly = ringToXY(o, frame);
      if (poly.length < 3) return null;
      const bb = bboxOf(poly);
      return { poly, bb, near: [bb[0] - geo.reach, bb[1] - geo.reach, bb[2] + geo.reach, bb[3] + geo.reach] };
    })
    .filter(Boolean);

  let bound = null;
  let boundNear = null;
  if (boundary && boundary.length >= 3) {
    bound = ringToXY(boundary, frame);
    if (bound.length >= 3) {
      const bb = bboxOf(bound);
      // สนใจเฉพาะตอนเข้าใกล้ขอบ — ด้านในลึก ๆ ไม่ต้องตรวจ
      boundNear = [bb[0] + geo.reach, bb[1] + geo.reach, bb[2] - geo.reach, bb[3] - geo.reach];
    } else {
      bound = null;
    }
  }

  const jackLimit = geo.jackknifeDeg;
  let obstacleHits = 0;
  let boundaryHits = 0;
  let jackknifeSteps = 0;
  // นับเป็น "ขา" ของเส้นทางด้วย ไม่ใช่แค่จำนวนก้าว
  //
  // จำนวนก้าวขึ้นกับขนาดขั้นที่เลือก เทียบข้ามการตั้งค่าไม่ได้
  // แต่จำนวนขาเทียบกับตัวตรวจเดิม (countObstacleCrossings) ได้ตรง ๆ
  const obstacleLegs = new Set();
  const boundaryLegs = new Set();
  const jackknifeLegs = new Set();
  const reports = [];
  const hitPoints = [];
  let firstHitLatLng = null;
  let lastReportIndex = -999;

  /**
   * จุดที่เตือนบนแผนที่ต้องเป็น "หนึ่งจุดต่อหนึ่งช่วงที่มีปัญหา"
   *
   * ตัวตรวจเดินทีละ 0.4 ม. ช่วงที่พ่วงพับยาว 20 ม. จึงกลายเป็นจุดแดง 50 จุด
   * เรียงติดกันเป็นพรืด ผู้ใช้อ่านไม่ออกว่าตกลงมีปัญหากี่แห่ง
   * รวมจุดที่อยู่ในช่วงเดียวกัน (ห่างไม่เกิน 3 ม. และเป็นเรื่องเดียวกัน) ให้เหลือจุดเดียว
   */
  const lastHit = {};
  const report = (kind, st, detail) => {
    if (firstHitLatLng === null) firstHitLatLng = frame.toLatLng(st.pos);
    const prev = lastHit[kind];
    const far = !prev || Math.hypot(st.pos[0] - prev[0], st.pos[1] - prev[1]) > 3;
    if (far) {
      lastHit[kind] = [st.pos[0], st.pos[1]];
      if (hitPoints.length < 400) hitPoints.push({ latlng: frame.toLatLng(st.pos), kind, detail });
    }
    // ยุบรายงานที่ติดกันให้เหลืออันเดียว ไม่งั้นการชนช่วงเดียวจะกลายเป็นร้อยบรรทัด
    if (reports.length < maxReports && st.index - lastReportIndex > 0) {
      lastReportIndex = st.index;
      reports.push({ kind, index: st.index, latlng: frame.toLatLng(st.pos), detail });
    }
  };

  const res = driveTrain(xy, geo, { step, maxTurnDeg, drive: opts.drive, nav: opts.nav }, (st) => {
      // ---- มุมพับ ----
      if (checkJackknife && Math.abs(st.hitchDeg) >= jackLimit) {
        jackknifeSteps += 1;
        jackknifeLegs.add(st.index);
        report('jackknife', st, `มุมพับ ${Math.abs(st.hitchDeg).toFixed(1)}° (ขีดจำกัด ${jackLimit.toFixed(1)}°)`);
      }

      // ---- สิ่งกีดขวาง ----
      if (obs.length) {
        const [px, py] = st.pos;
        let built = null;
        for (const o of obs) {
          if (px < o.near[0] || px > o.near[2] || py < o.near[1] || py > o.near[3]) continue;
          if (!built) built = [['รถ', st.rover, bboxOf(st.rover)], ['พ่วง', st.trailer, bboxOf(st.trailer)]];
          for (const [name, poly, bb] of built) {
            if (!bboxHit(bb, o.bb)) continue;
            if (polysIntersect(poly, o.poly)) {
              obstacleHits += 1;
              obstacleLegs.add(st.index);
              report('obstacle', st, `${name}ชนสิ่งกีดขวาง`);
              return;
            }
          }
        }
      }

      // ---- ออกนอกขอบเขต ----
      if (bound) {
        const [px, py] = st.pos;
        const nearEdge =
          px < boundNear[0] || px > boundNear[2] || py < boundNear[1] || py > boundNear[3];
        if (nearEdge) {
          if (!polyInsidePoly(st.rover, bound)) {
            boundaryHits += 1;
            boundaryLegs.add(st.index);
            report('boundary', st, 'ตัวรถออกนอกขอบเขต');
            return;
          }
          if (!polyInsidePoly(st.trailer, bound)) {
            boundaryHits += 1;
            boundaryLegs.add(st.index);
            report('boundary', st, 'ตัวพ่วงออกนอกขอบเขต');
          }
        }
      }
    });

  return {
    obstacleHits,
    boundaryHits,
    jackknifeSteps,
    /** จำนวน "ขา" ของเส้นทางที่มีปัญหา — เทียบกับตัวตรวจเดิมได้ตรง ๆ */
    obstacleLegs: obstacleLegs.size,
    boundaryLegs: boundaryLegs.size,
    jackknifeLegs: jackknifeLegs.size,
    steps: res.steps,
    maxHitchDeg: res.maxHitchDeg,
    // ตัวจำลองวิ่งไม่ถึงปลายทาง (เฉพาะโหมด board) — ตัวเลขจะไม่ครบทั้งเส้น
    stuck: !!res.stuck,
    reports,
    hitPoints,
    firstHitLatLng,
  };
}

// ---------------------------------------------------------------------------
// วิเคราะห์มุมของเส้นทาง (ไม่ต้องจำลอง)
// ---------------------------------------------------------------------------

/**
 * ตรวจว่าเส้นทางแบบ polyline มีมุมไหนที่ขบวนทำไม่ได้บ้าง
 *
 * เส้นทางที่ระบบเดิมสร้างเป็น polyline ที่หักมุมทันที ซึ่งแปลว่ารัศมี = 0
 * รถต้องหยุดหมุนอยู่กับที่ (pivot) ทุกมุมที่เกิน WP_PIVOT_ANGLE
 * ตัวนี้บอกว่ามีกี่มุม และมุมไหน "ใส่ส่วนโค้ง R_min ลงไปไม่ได้" เพราะขาสั้นเกิน
 *
 * เงื่อนไขที่ fillet รัศมี R ลงมุมหัก θ ได้ คือขาทั้งสองข้างต้องยาวพอ
 *     ระยะสัมผัส T = R · tan(θ/2)   และต้องมี T ≤ ครึ่งความยาวขาที่สั้นกว่า
 *
 * @param {Array<[number,number]>} points
 * @param {object} opts
 * @param {number} opts.radius        รัศมีวงเลี้ยวที่จะใช้ (เมตร)
 * @param {number} opts.pivotAngleDeg ค่า WP_PIVOT_ANGLE ในบอร์ด
 */
export function analyzeCorners(points, opts = {}) {
  const { radius = TRAILER_DEFAULTS.turnRadius, pivotAngleDeg = 60 } = opts;
  const out = {
    corners: 0, pivotCorners: 0, unfilletable: 0, maxTurnDeg: 0,
    minLegM: Infinity, worst: [],
  };
  if (!points || points.length < 3) return out;

  const frame = makeLocalFrame(points[0]);
  const xy = points.map((p) => frame.toXY(p));

  const legs = [];
  for (let i = 0; i < xy.length - 1; i++) {
    legs.push(Math.hypot(xy[i + 1][0] - xy[i][0], xy[i + 1][1] - xy[i][1]));
  }

  for (let i = 1; i < xy.length - 1; i++) {
    const a = xy[i - 1];
    const b = xy[i];
    const c = xy[i + 1];
    const inB = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const outB = Math.atan2(c[1] - b[1], c[0] - b[0]);
    let turn = Math.abs(((outB - inB) * R2D + 540) % 360 - 180);
    if (!Number.isFinite(turn) || turn < 1e-6) continue;

    out.corners += 1;
    if (turn > out.maxTurnDeg) out.maxTurnDeg = turn;
    if (turn >= pivotAngleDeg) out.pivotCorners += 1;

    const legMin = Math.min(legs[i - 1], legs[i]);
    if (legMin < out.minLegM) out.minLegM = legMin;

    // มุม 180° (กลับหัวแถว) ใส่ส่วนโค้งไม่ได้เลยไม่ว่าขาจะยาวแค่ไหน
    const tangent = turn >= 179.9 ? Infinity : radius * Math.tan((turn * D2R) / 2);
    if (tangent > legMin / 2) {
      out.unfilletable += 1;
      if (out.worst.length < 20) {
        out.worst.push({
          index: i,
          latlng: points[i],
          turnDeg: Math.round(turn * 10) / 10,
          legM: Math.round(legMin * 100) / 100,
          needM: Number.isFinite(tangent) ? Math.round(tangent * 200) / 100 : Infinity,
        });
      }
    }
  }

  if (!Number.isFinite(out.minLegM)) out.minLegM = 0;
  return out;
}

// ---------------------------------------------------------------------------
// ข้อมูลสำหรับวาดบนแผนที่
// ---------------------------------------------------------------------------

/**
 * เส้นทางของเพลาพ่วง + ร่องรอยมุมขบวน + รูปขบวนเป็นระยะ
 *
 * ใช้ให้หน้าเว็บวาดทับแผนที่ เพื่อให้เห็นด้วยตาว่าขบวนกวาดพื้นที่ตรงไหนบ้าง
 * เก็บเฉพาะที่ต้องใช้วาด ไม่เก็บทุกก้าว (เส้นทาง 24 กม. = แสนก้าว)
 *
 * @returns {{axlePath, traces, footprints}} ทั้งหมดเป็น [lat,lng]
 */
export function sweptOutline(points, geo, opts = {}) {
  const {
    step = 0.5, maxTurnDeg = 5,
    footprintEvery = 4, maxFootprints = 200,
    maxTracePoints = 4000,
  } = opts;
  const out = { axlePath: [], traces: { roverL: [], roverR: [], trailerL: [], trailerR: [] }, footprints: [] };
  if (!points || points.length < 2) return out;

  const frame = makeLocalFrame(points[0]);
  const xy = points
    .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .map((p) => frame.toXY(p));
  if (xy.length < 2) return out;

  // ประเมินจำนวนก้าวล่วงหน้า เพื่อกระจายรูปขบวนให้ทั่วเส้นทาง (ไม่กระจุกที่ต้นทาง)
  // และเพื่อ "ทำให้ร่องรอยบางลง" ไม่ให้ Leaflet ต้องวาดเส้นเป็นแสนจุดจนค้าง
  //
  // ต้องนับก้าวที่เกิดจากการหมุนที่มุมด้วย ไม่ใช่แค่ความยาวเส้นทาง
  // เส้นทางเดิมมีมุมหักเป็นพัน ๆ มุม ก้าวหมุนจึงมากกว่าก้าวเดินหน้าเสียอีก
  let total = 0;
  let turnSteps = 0;
  for (let i = 0; i < xy.length - 1; i++) {
    total += Math.hypot(xy[i + 1][0] - xy[i][0], xy[i + 1][1] - xy[i][1]);
    if (i > 0) {
      const a0 = Math.atan2(xy[i][1] - xy[i - 1][1], xy[i][0] - xy[i - 1][0]);
      const a1 = Math.atan2(xy[i + 1][1] - xy[i][1], xy[i + 1][0] - xy[i][0]);
      const d = Math.abs(((a1 - a0) * R2D + 540) % 360 - 180);
      turnSteps += Math.ceil(d / maxTurnDeg);
    }
  }
  const approxSteps = Math.max(1, Math.round(total / step) + turnSteps);
  const fpEvery = Math.max(footprintEvery, Math.ceil(approxSteps / maxFootprints));
  const traceEvery = Math.max(1, Math.ceil(approxSteps / maxTracePoints));

  let n = 0;
  runTrain(xy, geo, {
    step,
    maxTurnDeg,
    onStep: (st) => {
      if (n % traceEvery === 0) {
        out.axlePath.push(frame.toLatLng(st.axle));
        out.traces.roverL.push(frame.toLatLng(st.rover[0]));
        out.traces.roverR.push(frame.toLatLng(st.rover[1]));
        out.traces.trailerL.push(frame.toLatLng(st.trailer[3]));
        out.traces.trailerR.push(frame.toLatLng(st.trailer[2]));
      }
      if (n % fpEvery === 0) {
        out.footprints.push({
          index: st.index,
          hitchDeg: Math.round(st.hitchDeg * 10) / 10,
          rover: st.rover.map(frame.toLatLng),
          trailer: st.trailer.map(frame.toLatLng),
        });
      }
      n += 1;
    },
  });

  return out;
}
