// ==========================================
// ประมาณเวลาทำงานจากค่าพารามิเตอร์จริงในบอร์ด
// ==========================================
//
// เดิมคิดง่าย ๆ ว่า  เวลา = ระยะทาง / 1.5 m/s
// ซึ่งผิดสองชั้นสำหรับรถคันนี้
//
//   1. ความเร็วจริงไม่ใช่ 1.5 — วัดในสนามได้ 1.8 กม./ชม. (0.5 m/s)
//      ประมาณการเดิมจึงต่ำกว่าความจริง 3 เท่า
//   2. ที่หัวแถวรถ **หยุดแล้วหมุนอยู่กับที่** (pivot turn) ซึ่งกินเวลาจริง
//      และไม่ได้เดินหน้าเลยสักเมตร สูตรระยะ/ความเร็วจึงมองไม่เห็นเวลาส่วนนี้
//      ภารกิจตัดหญ้าที่กลับหัวแถวหลายสิบครั้ง เวลาส่วนนี้เป็นสัดส่วนใหญ่มาก
//
// แหล่งที่มาของตัวเลขที่ใช้
// ------------------------
//   เดินหน้า        MEASURED_SPEED_KMH ใน config.js = ค่าที่ "วัดได้จริง"
//                  ไม่ใช่ WP_SPEED ในบอร์ด เพราะนั่นเป็นความเร็วเป้าหมาย
//                  ที่ตัวควบคุมพยายามไปให้ถึง แต่บนหญ้าจริงทำไม่ได้
//   หมุนกลับหัวแถว   ค่าจริงจากบอร์ด (WP_PIVOT_*) เพราะเป็นการหมุนอยู่กับที่
//                  ซึ่งตัวควบคุมทำได้ตรงตามที่ตั้งไว้
//
// อ้างอิงพฤติกรรมของ ArduPilot Rover
// ----------------------------------
//   WP_SPEED         ความเร็วในโหมด AUTO  (0 = ใช้ CRUISE_SPEED แทน)
//   CRUISE_SPEED     ความเร็วเดินทางปกติ
//   SPEED_MAX        เพดานความเร็ว (0 = ไม่จำกัด)
//   WP_PIVOT_ANGLE   มุมหักที่มากกว่านี้ รถจะหยุดแล้วหมุนอยู่กับที่ (0 = ไม่ pivot)
//   WP_PIVOT_RATE    อัตราการหมุนตอน pivot (องศา/วินาที)
//   WP_PIVOT_DELAY   หยุดนิ่งกี่วินาทีหลังหมุนเสร็จก่อนออกตัว
//   ATC_ACCEL_MAX    อัตราเร่งสูงสุด (m/s^2)
//   ATC_DECEL_MAX    อัตราหน่วงสูงสุด (0 = ใช้ค่าเดียวกับ ATC_ACCEL_MAX)
//
// ผลลัพธ์เป็น "ค่าประมาณขั้นต่ำ" — ของจริงจะช้ากว่านี้เล็กน้อยเสมอ เพราะยัง
// ไม่ได้คิดการชะลอตัวตอนเข้าโค้งมุมน้อย พื้นลื่น หญ้าหนา และการแกว่งรอบเส้น

import { distanceM, bearingDeg, angleDiff } from './geo.js';
import { MEASURED_SPEED_KMH } from '../config.js';

/** ค่าเริ่มต้นเมื่อยังไม่ได้อ่านค่าจากบอร์ด (ตรงกับค่าเริ่มต้นของ ArduPilot Rover) */
export const DEFAULT_PARAMS = {
  WP_SPEED: 0,
  CRUISE_SPEED: 2,
  SPEED_MAX: 0,
  WP_PIVOT_ANGLE: 60,
  WP_PIVOT_RATE: 90,
  WP_PIVOT_DELAY: 0,
  ATC_ACCEL_MAX: 1,
  ATC_DECEL_MAX: 0,
};

/** ชื่อพารามิเตอร์ที่ต้องอ่านจากบอร์ด */
export const TIME_PARAMS = Object.keys(DEFAULT_PARAMS);

const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** ความเร็วเดินหน้าที่ใช้คำนวณ (m/s) — มาจากค่าที่วัดได้จริงในสนาม */
export function driveSpeed() {
  return MEASURED_SPEED_KMH / 3.6;
}

/**
 * ความเร็วเป้าหมายที่ตั้งไว้ในบอร์ด (m/s) — ใช้เปรียบเทียบเท่านั้น
 *
 * ไม่เอามาคำนวณเวลา เพราะเป็นค่าที่ตัวควบคุม "พยายามไปให้ถึง"
 * ไม่ใช่ความเร็วที่รถทำได้จริงบนหญ้า
 */
export function cruiseSpeed(params = {}) {
  const wp = num(params.WP_SPEED, 0);
  const cruise = num(params.CRUISE_SPEED, 2);
  const max = num(params.SPEED_MAX, 0);

  // WP_SPEED = 0 หมายถึง "ใช้ CRUISE_SPEED" ตามเอกสาร ArduPilot
  let v = wp > 0 ? wp : cruise;
  if (max > 0) v = Math.min(v, max);
  return v > 0 ? v : 1.0;
}

/**
 * เวลาที่ใช้วิ่งหนึ่งขา โดยรู้ว่าเริ่มจากหยุดนิ่งไหม และจบด้วยการหยุดไหม
 *
 * ถ้าขาสั้นเกินกว่าจะเร่งถึงความเร็วเดินทางได้ จะได้โปรไฟล์สามเหลี่ยม
 * (เร่งขึ้นแล้วหน่วงลงทันที ไม่มีช่วงความเร็วคงที่)
 */
function legTime(d, v, accel, decel, startsStopped, endsStopped) {
  if (d <= 0) return 0;
  const a = accel > 0 ? accel : 1;
  const b = decel > 0 ? decel : a;

  // ระยะที่ต้องใช้ในการเร่งขึ้น/หน่วงลง
  const dAcc = startsStopped ? (v * v) / (2 * a) : 0;
  const dDec = endsStopped ? (v * v) / (2 * b) : 0;

  if (dAcc + dDec <= d) {
    // มีที่พอให้วิ่งความเร็วเต็มช่วงกลาง
    const tAcc = startsStopped ? v / a : 0;
    const tDec = endsStopped ? v / b : 0;
    return tAcc + tDec + (d - dAcc - dDec) / v;
  }

  // ขาสั้น: เร่งได้ไม่ถึงความเร็วเดินทาง
  if (startsStopped && endsStopped) {
    const vPeak = Math.sqrt((2 * a * b * d) / (a + b));
    return vPeak / a + vPeak / b;
  }
  if (startsStopped) return Math.sqrt((2 * d) / a);
  if (endsStopped) return Math.sqrt((2 * d) / b);
  return d / v;
}

/**
 * ประมาณเวลาทำงานทั้งภารกิจ
 *
 * @param {Array<[number,number]>} points  พิกัด [lat, lng] ตามลำดับที่รถจะวิ่ง
 * @param {object} params                  ค่าที่อ่านมาจากบอร์ด
 * @returns {{seconds:number, driveSeconds:number, pivotSeconds:number,
 *            pivotCount:number, distance:number, speed:number, usable:boolean}}
 */
export function estimateMissionTime(points, params = {}) {
  // เดินหน้า: ใช้ความเร็วที่วัดได้จริง (ไม่ใช่ค่าเป้าหมายในบอร์ด)
  // หมุนกลับหัวแถว: ยังใช้ค่าจริงจากบอร์ดเหมือนเดิม เพราะเป็นการหมุนอยู่กับที่
  //                ซึ่งตัวควบคุมทำตาม WP_PIVOT_RATE ได้ตรงอยู่แล้ว
  const v = driveSpeed();
  const accel = num(params.ATC_ACCEL_MAX, 1);
  const decel = num(params.ATC_DECEL_MAX, 0);
  const pivotAngle = num(params.WP_PIVOT_ANGLE, 60);
  const pivotRate = num(params.WP_PIVOT_RATE, 90);
  const pivotDelay = num(params.WP_PIVOT_DELAY, 0);

  const empty = {
    seconds: 0, driveSeconds: 0, pivotSeconds: 0, pivotCount: 0,
    distance: 0, speed: v, speedKmh: MEASURED_SPEED_KMH,
    boardSpeed: cruiseSpeed(params), usable: false,
  };
  if (!Array.isArray(points) || points.length < 2) return empty;

  // หามุมหักที่จุดกลางทางแต่ละจุด เพื่อรู้ว่าตรงไหนต้อง pivot
  // pivot = รถหยุดสนิท หมุนตัว แล้วออกตัวใหม่ ทั้งขาก่อนและขาหลังจึงเริ่ม/จบที่ความเร็วศูนย์
  const n = points.length;
  const isPivot = new Array(n).fill(false);
  if (pivotAngle > 0 && pivotRate > 0) {
    for (let i = 1; i < n - 1; i++) {
      const inBrg = bearingDeg(points[i - 1], points[i]);
      const outBrg = bearingDeg(points[i], points[i + 1]);
      const turn = Math.abs(angleDiff(inBrg, outBrg));
      if (turn >= pivotAngle) isPivot[i] = true;
    }
  }

  let distance = 0;
  let driveSeconds = 0;
  let pivotSeconds = 0;
  let pivotCount = 0;

  for (let i = 0; i < n - 1; i++) {
    const d = distanceM(points[i], points[i + 1]);
    if (!Number.isFinite(d) || d <= 0) continue;
    distance += d;
    // จุดเริ่มและจุดจบของภารกิจ ถือว่ารถหยุดนิ่ง
    const startsStopped = i === 0 || isPivot[i];
    const endsStopped = i === n - 2 || isPivot[i + 1];
    driveSeconds += legTime(d, v, accel, decel, startsStopped, endsStopped);
  }

  for (let i = 1; i < n - 1; i++) {
    if (!isPivot[i]) continue;
    const inBrg = bearingDeg(points[i - 1], points[i]);
    const outBrg = bearingDeg(points[i], points[i + 1]);
    const turn = Math.abs(angleDiff(inBrg, outBrg));
    pivotSeconds += turn / pivotRate + pivotDelay;
    pivotCount += 1;
  }

  return {
    seconds: driveSeconds + pivotSeconds,
    driveSeconds,
    pivotSeconds,
    pivotCount,
    distance,
    speed: v,
    speedKmh: MEASURED_SPEED_KMH,
    boardSpeed: cruiseSpeed(params),
    usable: true,
  };
}

/** สรุปเวลารวมแบบคร่าว ๆ เป็นนาที (ปัดขึ้นเสมอ ไม่ให้ประมาณต่ำกว่าจริง) */
export function formatApprox(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 นาที';
  const m = Math.ceil(seconds / 60);
  if (m < 60) return `${m} นาที`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} ชม. ${rest} นาที` : `${h} ชม.`;
}


/** จัดรูปวินาทีให้อ่านง่าย */
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 วิ.';
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h} ชม. ${m} น.`;
  if (m > 0) return `${m} น. ${sec} วิ.`;
  return `${sec} วิ.`;
}
