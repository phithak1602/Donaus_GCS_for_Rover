// ==========================================
// ลบ "หนาม" ออกจากเส้นทาง — จุดที่ทำให้รถต้องกลับตัวทั้งที่ขยับแค่ไม่กี่เซนติเมตร
// ==========================================
//
// ปัญหาที่แก้
// ----------
// ตอนเดินอ้อมสิ่งกีดขวาง เส้นทางที่ได้มีจุดที่ "เลยไปแล้วถอยกลับ" ระยะสั้น ๆ
//
//     [226] x= 0.05  y=15.20     วิ่งมาจากขอบซ้าย
//     [227] x=36.50  y=15.20     เลยไปถึง 36.50
//     [228] x=36.30  y=15.20     ถอยกลับ 0.20 ม.   <-- หัก 178° ตรงนี้
//     [229] x=36.30  y=15.10     แล้วค่อยเลาะขอบลง
//
// สาเหตุคือระยะเผื่อสองค่าที่ไม่ตรงกันในตัวเดินอ้อม
//   * จุดตัดกับสิ่งกีดขวาง คำนวณบนวงที่ขยาย clearance (0.5 ม.) -> x = 36.50
//   * จุดที่เลาะขอบ ถูกดันออกอีก NUDGE_M (0.2 ม.)              -> x = 36.30
// เส้นทางจึงเลยไป 36.50 แล้วถอยกลับ 36.30 = กลับตัวเกือบ 180° เพื่อขยับ 20 ซม.
//
// ทำไมต้องลบ ไม่ใช่แค่ปล่อยไว้
// ---------------------------
// หนามแบบนี้ทำให้ ArduPilot ต้อง "หยุดหมุนอยู่กับที่" (มุมเกิน WP_PIVOT_ANGLE)
// ซึ่งกินเวลา ทำให้เส้นทางสะดุด และถ้ามีพ่วงท้ายจะพับทันที
// แต่มันไม่ได้ให้ประโยชน์อะไรเลย เพราะระยะที่ได้คืบหน้าแค่ไม่กี่เซนติเมตร
//
// วิธีลบอย่างปลอดภัย
// ------------------
// ตัดจุดยอดที่เป็นหนามออก แล้ว **ตรวจว่าขาที่เกิดใหม่ยังไม่ตัดสิ่งกีดขวาง**
// ถ้าตัดแล้วไม่ปลอดภัยก็เก็บจุดนั้นไว้ตามเดิม  ความปลอดภัยมาก่อนความสวยเสมอ

import { sampleArc } from './arcPath.js';
import { makeLocalFrame } from './geo.js';
import { pointInPoly, segIntersect } from './trailer.js';

export const DESPIKE_DEFAULTS = {
  /** มุมหักที่ถือว่าเป็นการกลับตัว (องศา) */
  angleDeg: 150,
  /**
   * ขาที่สั้นกว่านี้ถึงจะนับว่าเป็น "หนาม" ไม่ใช่การกลับตัวจริง (เมตร)
   *
   * ที่มาของค่า 0.5
   *   * หนามจริงที่วัดได้จากเส้นทางมีขนาด 0.20 ม. (= ผลต่างของระยะเผื่อสองค่า)
   *     0.5 จึงเผื่อไว้ 2.5 เท่า พอรับความแปรผันของรูปสิ่งกีดขวางต่าง ๆ
   *   * ตั้งสูงกว่านี้ (0.75 ขึ้นไป) จะเริ่มลบขาสั้นที่ตั้งใจไว้จริง
   *     ทำให้ความยาวเส้นทางเปลี่ยนเกิน 5% จนชุดทดสอบถดถอยเดิมฟ้อง
   */
  maxLegM: 0.5,
  /** วนซ้ำได้กี่รอบ (ลบหนามหนึ่งอันอาจเผยหนามถัดไป) */
  passes: 3,
};

/** แปลงอินพุตให้เป็นวงรอบ [lat,lng][] ไม่ว่าจะส่ง ring ดิบหรือ turf polygon มา */
function toRing(item) {
  if (!item) return null;
  if (Array.isArray(item)) return item;
  const g = item.geometry || item;
  if (g.type === 'Polygon') return g.coordinates[0].map((c) => [c[1], c[0]]);
  if (g.type === 'MultiPolygon') return g.coordinates[0][0].map((c) => [c[1], c[0]]);
  return null;
}

/** ระยะกำลังสองบนระนาบ XY */
const d2 = (a, b) => (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;

/** มุมหักที่จุด b (องศา 0..180) บนระนาบ XY */
function turnDeg(a, b, c) {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const vx = c[0] - b[0];
  const vy = c[1] - b[1];
  const lu = Math.hypot(ux, uy);
  const lv = Math.hypot(vx, vy);
  if (lu < 1e-9 || lv < 1e-9) return 0;
  const dot = (ux * vx + uy * vy) / (lu * lv);
  return (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI;
}

/** ส่วนของเส้นตรง a→b ตัดผ่านรูปหลายเหลี่ยมใดไหม (พิกัด XY) */
function hitsAny(a, b, polys) {
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  for (const { poly, bbox } of polys) {
    const minX = Math.min(a[0], b[0]);
    const maxX = Math.max(a[0], b[0]);
    const minY = Math.min(a[1], b[1]);
    const maxY = Math.max(a[1], b[1]);
    if (maxX < bbox[0] || minX > bbox[2] || maxY < bbox[1] || minY > bbox[3]) continue;
    if (pointInPoly(mid, poly) || pointInPoly(a, poly) || pointInPoly(b, poly)) return true;
    for (let i = 0; i < poly.length; i++) {
      if (segIntersect(a, b, poly[i], poly[(i + 1) % poly.length])) return true;
    }
  }
  return false;
}

/**
 * ลบจุดที่ทำให้เส้นทางกลับตัวเพื่อขยับระยะสั้น ๆ
 *
 * @param {Array<[number,number]>} points          เส้นทาง [lat,lng]
 * @param {Array<Array<[number,number]>>} obstacles สิ่งกีดขวาง (ไม่ต้องขยายขอบ)
 * @param {object} opts  ดู DESPIKE_DEFAULTS
 * @returns {{points: Array, removed: number, kept: number}}
 *          removed = ลบสำเร็จกี่จุด · kept = เจอหนามแต่ตัดไม่ได้เพราะจะไปชน
 */
export function removeSpikes(points, obstacles = [], opts = {}) {
  const o = { ...DESPIKE_DEFAULTS, ...opts };
  if (!points || points.length < 3) return { points: points || [], removed: 0, kept: 0 };

  const frame = makeLocalFrame(points[0]);
  let xy = points.map((p) => frame.toXY(p));

  // รับได้ทั้ง ring ดิบ [lat,lng][] และ turf polygon (ที่ simplifyPath มีอยู่แล้ว)
  const polys = buildPolys(obstacles, frame);

  const maxLeg2 = o.maxLegM ** 2;
  let removed = 0;
  let kept = 0;

  for (let pass = 0; pass < o.passes; pass++) {
    const out = [xy[0]];
    let changed = false;

    for (let i = 1; i < xy.length - 1; i++) {
      const prev = out[out.length - 1];
      const cur = xy[i];
      const next = xy[i + 1];

      const t = turnDeg(prev, cur, next);
      if (t < o.angleDeg) { out.push(cur); continue; }

      // การกลับตัวจริง (ขาทั้งสองข้างยาว) ต้องเก็บไว้ ไม่ใช่หนาม
      if (Math.min(d2(prev, cur), d2(cur, next)) > maxLeg2) { out.push(cur); continue; }

      // ตัดจุดนี้ออกแล้วขาใหม่ยังปลอดภัยไหม
      if (hitsAny(prev, next, polys)) { out.push(cur); kept += 1; continue; }

      removed += 1;
      changed = true;   // ไม่ push cur = ตัดทิ้ง
    }

    out.push(xy[xy.length - 1]);
    xy = out;
    if (!changed) break;
  }

  return { points: xy.map(frame.toLatLng), removed, kept };
}

/**
 * ลบมุมที่ทำให้รถต้อง "หยุดหมุนอยู่กับที่" โดยใส่ส่วนโค้งแทน
 *
 * ทำไมต้องมี
 * ----------
 * ArduPilot จะหยุดหมุนอยู่กับที่เมื่อมุมหักเกิน WP_PIVOT_ANGLE (ตั้งไว้ 60°)
 * เส้นทางกวาดพื้นที่มีมุมแบบนี้เยอะมาก — วัดจากแปลงตัวอย่างได้ 66 จุด
 * ทั้งที่ปลายแถวปกติ (38 จุด) และรอบสิ่งกีดขวาง (28 จุด)
 *
 * การหยุดหมุนทุกครั้งกินเวลา ทำให้เส้นทางสะดุด และถ้ามีพ่วงท้ายจะพับทันที
 *
 * ใส่ส่วนโค้งได้แค่ไหน ขึ้นกับความยาวขาสองข้าง
 *   ระยะสัมผัส T = R·tan(θ/2) ต้องไม่กินเกิน ~45% ของขาที่สั้นกว่า
 *   (เผื่อไว้ให้มุมที่อยู่คนละปลายของขาเดียวกันไม่แย่งที่กัน)
 *
 * ทุกครั้งที่ใส่ส่วนโค้ง จะ **ตรวจว่าส่วนโค้งไม่กินเข้าไปในสิ่งกีดขวาง**
 * ถ้ากิน จะลดรัศมีลงครึ่งหนึ่งแล้วลองใหม่ ถ้ายังไม่ได้ก็ปล่อยมุมนั้นไว้ตามเดิม
 *
 * @returns {{points, rounded, skipped, minRadius}}
 */
export function roundCorners(points, obstacles = [], opts = {}) {
  const {
    minAngleDeg = 60,      // มุมที่เกินกว่านี้คือมุมที่รถต้องหยุดหมุน
    maxRadius = 1.2,       // ไม่ใส่โค้งใหญ่เกินจำเป็น
    minRadius = 0.8,       // เล็กกว่านี้ไม่ช่วยอะไร สู้ปล่อยไว้ดีกว่า
    minSpacing = 1.0,      // จุดบนส่วนโค้งห้ามถี่กว่านี้ (กันรถเลื้อย)
    tolerance = 0.12,
    /**
     * ลบเฉพาะมุมที่อยู่ใกล้สิ่งกีดขวางไม่เกินกี่เมตร
     *
     * ทำไมต้องจำกัด
     * -------------
     * มุมที่ปลายแถวอยู่ติดขอบแปลง การใส่ส่วนโค้งคือการ "ตัดมุม" ซึ่งดันเส้นทาง
     * ออกนอกขอบเขต (วัดได้ 0.47 ม. ตอนยังไม่จำกัด — ชุดทดสอบเดิมจับได้)
     * ฟังก์ชันนี้รู้จักแต่สิ่งกีดขวาง ไม่รู้จักขอบแปลง จึงยุ่งกับมุมแถวไม่ได้
     *
     * ปัญหาที่ผู้ใช้เจอคือ "รถหมุนตัวตอนเจอสิ่งกีดขวาง" อยู่แล้ว
     * การจำกัดไว้แค่รอบสิ่งกีดขวางจึงแก้ตรงจุดและไม่ไปกวนอย่างอื่น
     */
    nearObstacleM = 6.0,
  } = opts;

  if (!points || points.length < 3) return { points: points || [], rounded: 0, skipped: 0, minRadius: Infinity };

  const frame = makeLocalFrame(points[0]);
  const xy = points.map((p) => frame.toXY(p));
  const polys = buildPolys(obstacles, frame);

  const out = [xy[0]];
  let rounded = 0;
  let skipped = 0;
  let smallest = Infinity;

  for (let i = 1; i < xy.length - 1; i++) {
    const a = xy[i - 1];
    const b = xy[i];
    const c = xy[i + 1];
    const t = turnDeg(a, b, c);

    if (t < minAngleDeg || t > 179) { out.push(b); continue; }

    const lenIn = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const lenOut = Math.hypot(c[0] - b[0], c[1] - b[1]);

    // ขาต้องยาวอย่างน้อย 3 เท่าของระยะจุดต่ำสุด
    //
    // ขาหนึ่งเส้นมีมุมได้สองข้าง แต่ละข้างกินไป T และต้องเหลือช่วงตรงคั่น
    // อย่างน้อย minSpacing  ถ้าขาสั้นกว่า 3×minSpacing จะไม่มีทางลงตัว
    // แล้วจะได้จุดชิดกันไม่กี่สิบเซนติเมตร = อาการรถเลื้อยที่เคยแก้ไปแล้ว
    if (Math.min(lenIn, lenOut) < minSpacing * 2) { out.push(b); skipped += 1; continue; }

    // ต้องอยู่ใกล้สิ่งกีดขวางเท่านั้น (มุมปลายแถวปล่อยไว้ — ดูเหตุผลที่ nearObstacleM)
    if (!nearPolys(b, polys, nearObstacleM)) { out.push(b); continue; }
    // ระยะสัมผัสต้องเหลือ "ช่วงตรง" ยาวอย่างน้อย minSpacing คั่นระหว่างส่วนโค้ง
    //
    // ถ้าปล่อยให้ส่วนโค้งกินขาจนเกือบหมด จุดปลายส่วนโค้งสองอันจะมาชิดกัน
    // เหลือห่างแค่ไม่กี่เซนติเมตร ซึ่งเป็นอาการ "จุดถี่" ที่ทำให้รถวิ่งเลื้อย
    // (วัดได้ 0.14 ม. ตอนยังไม่คุมข้อนี้)  ขาหนึ่งมีมุมได้สองข้าง จึงหารสอง
    const maxT = Math.max(0, (Math.min(lenIn, lenOut) - minSpacing) / 2);
    const half = (t * Math.PI) / 360;
    const tanHalf = Math.tan(half);
    if (!(tanHalf > 1e-6)) { out.push(b); continue; }

    let placed = false;
    let R = Math.min(maxRadius, maxT / tanHalf);

    for (let attempt = 0; attempt < 3 && R >= minRadius; attempt++) {
      const T = R * tanHalf;
      const ui = [(b[0] - a[0]) / lenIn, (b[1] - a[1]) / lenIn];
      const uo = [(c[0] - b[0]) / lenOut, (c[1] - b[1]) / lenOut];
      const start = [b[0] - T * ui[0], b[1] - T * ui[1]];

      const crossZ = ui[0] * uo[1] - ui[1] * uo[0];
      const sign = crossZ > 0 ? 1 : -1;
      const centre = [start[0] - sign * ui[1] * R, start[1] + sign * ui[0] * R];
      const a0 = Math.atan2(start[1] - centre[1], start[0] - centre[0]);
      const arc = sampleArc(centre, a0, sign * (t * Math.PI) / 180, R, {
        tolerance, maxSpacing: Math.max(minSpacing, 2 * R * Math.sin(half / 2)), minSpacing,
      });

      // ส่วนโค้งต้องไม่กินเข้าไปในสิ่งกีดขวาง
      let safe = true;
      const chain = [out[out.length - 1], ...arc.points, c];
      for (let k = 0; k < chain.length - 1 && safe; k++) {
        if (hitsAny(chain[k], chain[k + 1], polys)) safe = false;
      }

      if (safe) {
        arc.points.forEach((p) => out.push(p));
        rounded += 1;
        if (R < smallest) smallest = R;
        placed = true;
        break;
      }
      R /= 2;
    }

    if (!placed) { out.push(b); skipped += 1; }
  }

  out.push(xy[xy.length - 1]);
  return { points: out.map(frame.toLatLng), rounded, skipped, minRadius: smallest };
}

/** จุดอยู่ใกล้รูปหลายเหลี่ยมใดในระยะ r ไหม (เทียบกับกรอบล้อม เร็วและพอ) */
function nearPolys(p, polys, r) {
  for (const { bbox } of polys) {
    if (p[0] >= bbox[0] - r && p[0] <= bbox[2] + r && p[1] >= bbox[1] - r && p[1] <= bbox[3] + r) return true;
  }
  return false;
}

/** เตรียมสิ่งกีดขวางพร้อมกรอบล้อม (ใช้ร่วมกันทั้งสองฟังก์ชัน) */
function buildPolys(obstacles, frame) {
  const polys = [];
  for (const item of obstacles || []) {
    const ring = toRing(item);
    if (!ring || ring.length < 3) continue;
    const poly = ring.map((p) => frame.toXY(p));
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const [x, y] of poly) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    polys.push({ poly, bbox: [minX, minY, maxX, maxY] });
  }
  return polys;
}

export default removeSpikes;
