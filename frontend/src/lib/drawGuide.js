// ==========================================
// คณิตศาสตร์ของไกด์ระหว่างวาด (ระยะ / มุมเลี้ยว / ทิศ)
// ==========================================
//
// แยกออกจากคอมโพเนนต์ที่วาดบนแผนที่ เพราะคอมโพเนนต์นั้นพึ่ง Leaflet
// ซึ่ง import ใน node ไม่ได้ (ต้องมี DOM)  ตรรกะล้วน ๆ อยู่ที่นี่จึงทดสอบได้ตรง ๆ

import { angleDiff, bearingDeg, distanceM, makeLocalFrame } from './geo.js';

const COMPASS = [
  'เหนือ', 'ตอน.เฉียงเหนือ', 'ตะวันออก', 'ตอน.เฉียงใต้',
  'ใต้', 'ตต.เฉียงใต้', 'ตะวันตก', 'ตต.เฉียงเหนือ',
];

/** ชื่อทิศแบบ 8 ทิศจากองศาเข็มทิศ */
export const compassName = (deg) => COMPASS[Math.round(((deg || 0) % 360) / 45) % 8];

export const midpoint = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/**
 * มุมเลี้ยวที่จุด b เมื่อมาจาก a แล้วจะไป c
 *
 * @returns {number} องศา −180..180 · บวก = เลี้ยวขวา · ลบ = เลี้ยวซ้าย
 *                   0 = ตรงต่อไป · ±180 = ย้อนกลับทางเดิม
 */
export function turnAt(a, b, c) {
  return angleDiff(bearingDeg(a, b), bearingDeg(b, c));
}

/** ความยาวของแต่ละช่วง (เมตร) */
export function legLengths(points) {
  const out = [];
  for (let i = 0; i < points.length - 1; i++) out.push(distanceM(points[i], points[i + 1]));
  return out;
}

/** ระยะตั้งฉากจากจุด p ถึงส่วนของเส้นตรง ab (พิกัด XY เมตร) */
function pointToSeg(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-12) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/**
 * ระยะห่างจาก "ช่วงที่กำลังลาก" ถึงเส้นก่อนหน้าที่ขนานกัน
 *
 * ใช้ตอนวาดแนวกวาดเอง — จะได้รู้ว่าแนวนี้ห่างจากแนวที่แล้วเท่าไร
 * ควรตั้งให้เท่ากับความกว้างของพ่วงลบระยะซ้อนทับ
 *
 * @returns {number|null} เมตร (null = ยังไม่มีเส้นก่อนหน้าที่ขนานกัน)
 */
export function parallelGap(points, preview, maxAngleDeg = 25) {
  const all = preview ? [...points, preview] : points;
  if (all.length < 3) return null;

  const frame = makeLocalFrame(all[0]);
  const xy = all.map((p) => frame.toXY(p));
  const last = xy.length - 1;
  const curA = xy[last - 1];
  const curB = xy[last];
  const curBrg = bearingDeg(all[last - 1], all[last]);
  const mid = [(curA[0] + curB[0]) / 2, (curA[1] + curB[1]) / 2];

  let best = null;
  // ข้ามช่วงที่ติดกับช่วงปัจจุบัน เพราะมันแตะกันอยู่แล้ว ระยะจึงเป็นศูนย์
  for (let i = 0; i < last - 2; i++) {
    const brg = bearingDeg(all[i], all[i + 1]);
    const diff = Math.abs(angleDiff(curBrg, brg));
    const parallel = diff <= maxAngleDeg || diff >= 180 - maxAngleDeg;
    if (!parallel) continue;
    const d = pointToSeg(mid, xy[i], xy[i + 1]);
    if (d > 0.05 && (best === null || d < best)) best = d;
  }
  return best;
}

/**
 * สรุปตัวเลขของเส้นที่กำลังวาด
 *
 * @param {Array<[number,number]>} points   จุดที่คลิกไว้แล้ว
 * @param {[number,number]|null} preview    จุดที่เมาส์ชี้อยู่ (นับรวมด้วยถ้ามี)
 * @param {number|null} turnLimitDeg        มุมที่ถือว่าอันตราย
 */
export function draftSummary(points = [], preview = null, turnLimitDeg = null) {
  const all = preview ? [...points, preview] : points;
  if (all.length < 2) {
    return { count: all.length, total: 0, lastLeg: 0, sharpest: null, overLimit: 0, minLeg: 0 };
  }

  const legs = legLengths(all);
  const total = legs.reduce((s, d) => s + d, 0);

  let sharpest = null;
  let overLimit = 0;
  for (let i = 1; i < all.length - 1; i++) {
    const t = Math.abs(turnAt(all[i - 1], all[i], all[i + 1]));
    if (!Number.isFinite(t)) continue;
    if (sharpest === null || t > sharpest) sharpest = t;
    if (turnLimitDeg && t >= turnLimitDeg) overLimit += 1;
  }

  return {
    count: all.length,
    total,
    lastLeg: legs[legs.length - 1],
    minLeg: Math.min(...legs),
    sharpest,
    overLimit,
    gap: parallelGap(points, preview),
  };
}
