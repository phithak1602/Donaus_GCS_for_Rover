// ==========================================
// เส้นทางแบบ "แถวขนาน + กลับหัวแถวด้วยโค้ง" สำหรับรถลากพ่วง
// ==========================================
//
// ที่มา
// ----
// ผู้ใช้วาดเส้นทางที่ต้องการด้วยมือแล้วส่งมาให้ดู  วิเคราะห์แล้วพบว่าเป็น
//
//     9 แถวขนาน ยาว 68-71 ม. · ห่างกัน 6.7-8.1 ม.
//     ปลายแถวกลับตัวด้วยมุมเล็ก ๆ 28° หลายมุม (ไม่มีมุมเกิน 120° เลย)
//     รัศมีที่วาดได้จริง ~2.72 ม.  (ระบบคำนวณว่าพ่วงต้องใช้ 3.13 ม.)
//
// ระยะห่างแถว 7 ม. ที่เลือกไม่ใช่เรื่องบังเอิญ — มันคือ 2 × รัศมีพอดี
// ซึ่งเป็นเงื่อนไขที่ทำให้กลับตัวระหว่างแถวที่ติดกันได้
//
// กฎข้อเดียวที่กำหนดทุกอย่าง
// -------------------------
//     ระยะข้างตอนกลับตัว ≥ 2R
//
//   ถ้าแถวห่าง ≥ 2R  -> เดินเรียงแถวได้เลย
//   ถ้าแถวห่าง < 2R  -> ต้องเว้นแถว  skip = ceil(2R / ระยะห่างแถว)
//                       (เก็บได้ละเอียดเท่าเดิม แค่สลับลำดับการเดิน)
//
// รูปการกลับหัวแถว
// ----------------
// เวอร์ชันแรกประกอบ U-turn จาก "มุม 90° สองมุม + ช่วงตรงคั่น" ซึ่งใช้ไม่ได้
// เพราะพอแถวห่างกันแค่ ~6.7 ม. ช่วงตรงคั่นเหลือไม่ถึงครึ่งเมตร  พ่วงยังแกว่ง
// จากมุมแรกไม่ทันนิ่งก็เจอมุมที่สอง มุมพับเลยบวกกันเป็น 81-82° (เกินขีด 80°)
//
// เวอร์ชันนี้ใช้ "ส่วนโค้งเดียวความโค้งคงที่" แทน พ่วงจึงเข้าสู่มุมนิ่งแล้วอยู่นิ่ง
// มุมพับสูงสุด = มุมนิ่งของรัศมีนั้นพอดี ไม่มีการบวกทบ
//
//   ระยะข้าง D ≥ 2R  ->  ครึ่งวงกลมรัศมี D/2      φ = 0
//   ระยะข้าง D < 2R  ->  วงบวม (บานออกก่อนแล้ววน) φ = acos(D / 2R)
//
// ทั้งสองแบบใช้สูตรเดียวกัน:  โค้งออกนอก φ องศา แล้วโค้งกลับ 180+φ องศา
// ได้ระยะข้าง 2R·cos φ และเลยไปข้างหน้า 2R·sin φ
// (แทน φ = 0 จะได้ครึ่งวงกลมพอดี จึงเป็นสูตรเดียวครอบคลุมทั้งสองกรณี)
//
// ถ้าโค้งไปชนสิ่งกีดขวาง จะยืดช่วงตรงออกไปทีละขั้นจนพ้น

import { filletPath } from './arcPath.js';
import { makeLocalFrame } from './geo.js';
import { pointInPoly, segIntersect } from './trailer.js';

const R2D = 180 / Math.PI;

export const ROW_DEFAULTS = {
  /** รัศมีวงเลี้ยวที่พ่วงทำได้ */
  radius: 3.13,
  /** ระยะที่ต้องวิ่งเลยปลายแถวก่อนเลี้ยว (ให้พ่วงพ้นแถว) */
  overrun: 2.25,
  /** ระยะเผื่อรอบสิ่งกีดขวาง (ควร ≥ ครึ่งความกว้างขบวน) */
  clearance: 1.05,
  /** ช่วงตรงที่ยาวกว่านี้ถึงจะนับว่าเป็น "แถว" */
  minRowM: 12,
  /** มุมที่หักน้อยกว่านี้ถือว่ายังเป็นแถวเดิมอยู่ (ตอนดึงแถวจากเส้นที่วาดมือ) */
  rowTurnDeg: 12,
  /** ระยะจุดบนส่วนโค้ง */
  arcSpacing: 1.5,
  /** มุมที่บอร์ดยอมให้วิ่งผ่านโดยไม่หยุดหมุนตัว (WP_PIVOT_ANGLE) */
  maxWaypointTurnDeg: 60,
  minSpacing: 1.0,
  /** เผื่อระยะสัมผัสเพิ่มอีก R ก่อนเริ่มโค้ง (จำเป็นเฉพาะตอนถอยไปใช้การลบมุม) */
  roomExtraR: false,
  /** ถ้าโค้งชนสิ่งกีดขวาง ให้ยืดช่วงตรงออกไปทีละขั้น (เมตร) */
  extendSteps: [0, 1, 2, 3, 5, 8, 12],
  /**
   * ถ้ายืดออกไปแล้วยังไม่พ้น ให้ลองเริ่มเลี้ยว "เร็วขึ้น" แทน (หดปลายแถว)
   *
   * ใช้ตอนสิ่งกีดขวางอยู่ตรงหน้าปลายแถวพอดี ซึ่งยิ่งยืดยิ่งชน
   * แลกด้วยการเก็บได้สั้นลงนิดหน่อย แต่ได้เส้นทางที่วิ่งได้จริง
   */
  trimSteps: [-1, -2, -3, -4, -6, -8, -11],
  /**
   * ฟังก์ชันตรวจว่าเส้นทางช่วงหนึ่งปลอดภัยไหม  (points [lat,lng]) => boolean
   *
   * ค่าปริยายตรวจแค่เส้นกึ่งกลางเทียบสิ่งกีดขวางที่ขยายแล้ว ซึ่ง "ไม่พอ"
   * เพราะตอนเลี้ยว มุมหน้ารถกวาดออกนอกเส้นกึ่งกลางถึง ~0.6 ม. เกินระยะเผื่อ
   * หน้าเว็บโหมดพ่วงจึงส่งตัวตรวจที่กวาดรูปรถและพ่วงจริงเข้ามาแทน
   */
  isClear: null,
  /**
   * ให้คะแนนเส้นทางทั้งเส้น (ยิ่งน้อยยิ่งดี · หน่วยเป็นเมตรของ "ความเสีย")
   *
   * ใช้ตอนต้องเลือกระหว่างวิธีหลบหลายแบบ  isClear ตอบแค่ผ่าน/ไม่ผ่าน
   * จึงแยกไม่ออกว่าแบบไหนแย่กว่า และเคยเลือกแบบที่ชน 35 ม. ทั้งที่มีแบบที่ชน 0
   * ค่าปริยาย: ถ้าไม่ส่งมา จะถอยไปใช้ isClear แบบผ่าน/ไม่ผ่าน
   */
  scorePath: null,
  /**
   * เดินแถวตามลำดับที่ให้มา ไม่ต้องจัดใหม่
   *
   * ใช้ตอนแปลงเส้นที่ผู้ใช้วาดเอง — ผู้ใช้เลือกลำดับไว้แล้วและมักถูกต้อง
   * (เส้นตัวอย่างวางแถวห่างกัน ~7 ม. ซึ่งเกิน 2R อยู่แล้ว เดินเรียงได้เลย)
   * ถ้าไปเรียงใหม่ตามระยะตั้งฉากแล้วเว้นแถวเอง จะได้เส้นทางที่ผู้ใช้ไม่ได้ตั้งใจ
   * และวิ่งข้ามไปมาจนชนสิ่งกีดขวางเพิ่ม (ทดสอบแล้วชน 5 -> 13 ช่วง)
   */
  preserveOrder: false,
};

// ---------------------------------------------------------------------------
// เรขาคณิตช่วยเหลือ (ทำงานบนระนาบ XY หน่วยเมตร)
// ---------------------------------------------------------------------------

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len = (v) => Math.hypot(v[0], v[1]);
const unit = (v) => {
  const l = len(v);
  return l > 1e-9 ? [v[0] / l, v[1] / l] : [1, 0];
};
const add = (p, v, k = 1) => [p[0] + v[0] * k, p[1] + v[1] * k];

/** มุมหักที่จุด b (องศา 0..180) */
function turnDegXY(a, b, c) {
  const u = unit(sub(b, a));
  const v = unit(sub(c, b));
  const dot = Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]));
  return Math.acos(dot) * R2D;
}

/**
 * ทิศ ณ ปลายเส้นทางย่อย
 *
 * แถวที่ต้องอ้อมสิ่งกีดขวางไม่ใช่เส้นตรง ทิศตอนออกจากแถวจึงไม่ใช่ทิศของคอร์ด
 * ถ้าใช้ทิศคอร์ดไปสร้างโค้งกลับตัว จะได้มุมหักตรงรอยต่อ
 */
const endDir = (pts) => unit(sub(pts[pts.length - 1], pts[pts.length - 2]));
const startDir = (pts) => unit(sub(pts[1], pts[0]));

/** นับมุมที่หักเกินกำหนด — มุมพวกนี้คือจุดที่รถต้องหยุดหมุนตัว */
function countSharpCorners(pts, limitDeg) {
  if (!pts || pts.length < 3) return 0;
  const frame = makeLocalFrame(pts[0]);
  const xy = pts.map((p) => frame.toXY(p));
  let n = 0;
  for (let i = 1; i < xy.length - 1; i++) {
    if (turnDegXY(xy[i - 1], xy[i], xy[i + 1]) > limitDeg) n += 1;
  }
  return n;
}

/** ระยะตั้งฉากจากจุดถึงเส้นตรงที่ผ่าน a ทิศ u */
const perpDist = (p, a, u) => Math.abs(-(p[0] - a[0]) * u[1] + (p[1] - a[1]) * u[0]);

// ---------------------------------------------------------------------------
// 1. ดึง "แถว" ออกจากเส้นที่วาดด้วยมือ
// ---------------------------------------------------------------------------

/**
 * หาช่วงตรงยาว ๆ ในเส้นที่วาด แล้วคืนเป็น "แถว"
 *
 * เส้นที่วาดมือมักเป็น  แถวยาว -> จุดโค้งเล็ก ๆ หลายจุด -> แถวยาว -> ...
 * ฟังก์ชันนี้เก็บเฉพาะแถวยาว แล้วทิ้งช่วงโค้งที่วาดมือไป
 * เพื่อให้สร้างโค้งใหม่ที่คุมรัศมีได้แทน
 *
 * @param {Array<[number,number]>} line  เส้นที่วาด [lat,lng]
 * @returns {Array<{a,b,len}>}  แถว (พิกัด [lat,lng])
 */
export function extractRows(line, opts = {}) {
  const o = { ...ROW_DEFAULTS, ...opts };
  if (!line || line.length < 2) return [];

  const frame = makeLocalFrame(line[0]);
  const xy = line.map((p) => frame.toXY(p));

  // ตัดเส้นตรงจุดที่หักมาก แล้วดูว่าช่วงระหว่างรอยตัดยาวพอเป็นแถวไหม
  const cuts = [0];
  for (let i = 1; i < xy.length - 1; i++) {
    if (turnDegXY(xy[i - 1], xy[i], xy[i + 1]) > o.rowTurnDeg) cuts.push(i);
  }
  cuts.push(xy.length - 1);

  const rows = [];
  for (let k = 0; k < cuts.length - 1; k++) {
    const s = cuts[k];
    const e = cuts[k + 1];
    if (e <= s) continue;
    const l = len(sub(xy[e], xy[s]));
    if (l < o.minRowM) continue;
    rows.push({ a: line[s], b: line[e], len: l, from: s, to: e });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// 2. สร้างแถวขนานจากแถวต้นแบบเพียงเส้นเดียว
// ---------------------------------------------------------------------------

/**
 * คัดลอกแถวต้นแบบออกไปด้านข้างเป็น N แถว
 *
 * ใช้กับโหมด "ลากแถวแรก แล้วบอกว่ากี่แถว" — ไม่ต้องวาดกรอบพื้นที่เลย
 *
 * @param {[number,number]} a  ปลายแถวต้นแบบด้านหนึ่ง
 * @param {[number,number]} b  อีกด้านหนึ่ง
 * @param {object} opts
 * @param {number} opts.spacing  ระยะห่างแถว (เมตร)
 * @param {number} opts.count    จำนวนแถวรวมแถวต้นแบบ
 * @param {1|-1}  opts.side      ขยายไปทางซ้าย (1) หรือขวา (-1) ของทิศ a->b
 */
export function buildParallelRows(a, b, opts = {}) {
  const { spacing = 2, count = 2, side = 1 } = opts;
  if (!a || !b || !(spacing > 0) || !(count >= 1)) return [];

  const frame = makeLocalFrame(a);
  const A = frame.toXY(a);
  const B = frame.toXY(b);
  const u = unit(sub(B, A));
  const n = [-u[1] * side, u[0] * side];   // ตั้งฉาก ชี้ไปด้านที่จะขยาย

  const rows = [];
  for (let i = 0; i < count; i++) {
    const k = i * spacing;
    const ra = add(A, n, k);
    const rb = add(B, n, k);
    rows.push({
      a: frame.toLatLng(ra),
      b: frame.toLatLng(rb),
      len: len(sub(B, A)),
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// 3. ลำดับการเดินแถว
// ---------------------------------------------------------------------------

/**
 * ลำดับแถวที่ทำให้ระยะข้างตอนกลับตัวกว้างพอ
 *
 * @returns {{order: number[], skip: number, gapM: number, ok: boolean}}
 */
export function rowOrder(count, spacing, radius) {
  const need = 2 * radius;
  const want = Math.max(1, Math.ceil(need / spacing));
  // แปลงเล็ก ๆ อาจเว้นได้ไม่ถึงที่ต้องการ
  const skip = Math.max(1, Math.min(want, Math.max(1, Math.floor(count / 2))));

  const order = [];
  for (let s = 0; s < skip; s++) {
    for (let i = s; i < count; i += skip) order.push(i);
  }

  // ระยะข้างที่แคบที่สุดที่จะเกิดขึ้นจริง
  let minGap = Infinity;
  for (let i = 1; i < order.length; i++) {
    minGap = Math.min(minGap, Math.abs(order[i] - order[i - 1]) * spacing);
  }
  if (!Number.isFinite(minGap)) minGap = 0;

  return { order, skip, gapM: minGap, ok: minGap >= need - 1e-6 };
}

// ---------------------------------------------------------------------------
// 3.5 โค้งกลับหัวแถว
// ---------------------------------------------------------------------------

/** จุดบนส่วนโค้ง (ไม่รวมจุดเริ่ม) */
function arcPoints(center, from, sweepRad, spacing) {
  // ครึ่งวงกลมพอดี (φ = 0) จะมีส่วนโค้งแรกกวาด 0 องศา
  // ถ้าปล่อยให้คืนจุดออกมา จะได้จุดซ้ำที่เดิม ทำให้คำนวณมุมเลี้ยวเพี้ยน
  // แล้วถูกนับเป็น "หยุดหมุน" ทั้งที่เส้นทางตรงดี
  if (Math.abs(sweepRad) < 1e-9) return [];
  const r = len(sub(from, center));
  const a0 = Math.atan2(from[1] - center[1], from[0] - center[0]);
  const n = Math.max(2, Math.ceil(Math.abs(sweepRad) * r / spacing));
  const out = [];
  for (let i = 1; i <= n; i++) {
    const a = a0 + (sweepRad * i) / n;
    out.push([center[0] + r * Math.cos(a), center[1] + r * Math.sin(a)]);
  }
  return out;
}

/**
 * สร้างโค้งกลับหัวแถวจากจุด E (หันไป uOut) ไปยังจุด S (หันไป uIn)
 *
 * ใช้ได้เมื่อสองแถวสวนทางกัน ซึ่งเป็นกรณีปกติของการเก็บทีละแถวสลับทิศ
 *
 * @returns {{points, radius, phiDeg, lateral, aheadM}|null}
 */
export function uTurn(E, uOut, S, uIn, opts = {}) {
  const o = { ...ROW_DEFAULTS, ...opts };
  // สวนทางกันพอจะถือว่าเป็นการกลับตัวไหม
  //
  // เกณฑ์เดิม -0.9 แปลว่าต้องหักเกิน 154° ซึ่งเข้มเกินไป มุมกลับรถจริง
  // ในเส้นทางที่คำนวณมักอยู่ราว 140-152° แล้วถูกปฏิเสธหมด
  // -0.64 ตรงกับ 130° ซึ่งยังเป็นการกลับตัวชัดเจน
  const antiDot = o.antiparallelDot ?? -0.64;
  if (uOut[0] * uIn[0] + uOut[1] * uIn[1] > antiDot) return null;

  const t = uOut;
  const n = [-uOut[1], uOut[0]];
  const d = sub(S, E);
  const dt = d[0] * t[0] + d[1] * t[1];
  const dnSigned = d[0] * n[0] + d[1] * n[1];
  const dn = Math.abs(dnSigned);
  if (dn < 1e-6) return null;
  const sgn = Math.sign(dnSigned);

  // รัศมี: ถ้าแถวห่างพอก็ใช้ครึ่งวงกลมพอดี ถ้าไม่พอก็ใช้รัศมีต่ำสุดแล้วบานออก
  const R = Math.max(o.radius, dn / 2);
  const phi = Math.acos(Math.max(-1, Math.min(1, dn / (2 * R))));

  // เลยปลายแถวไปก่อนถ้าปลายแถวถัดไปยาวกว่า แล้วค่อยวน
  const pre = Math.max(0, dt);
  const A = add(E, t, pre);

  const pts = [];
  if (pre > 1e-6) pts.push(A);

  // ส่วนโค้งที่ 1: บานออกจากแถวถัดไป φ องศา
  const C1 = add(A, n, -sgn * R);
  const arc1 = arcPoints(C1, A, -sgn * phi, o.arcSpacing);
  pts.push(...arc1);

  // ส่วนโค้งที่ 2: วนกลับ 180 + φ องศา
  const P1 = arc1.length ? arc1[arc1.length - 1] : A;
  const h = [Math.cos(-sgn * phi) * t[0] - Math.sin(-sgn * phi) * t[1],
    Math.sin(-sgn * phi) * t[0] + Math.cos(-sgn * phi) * t[1]];
  const C2 = [P1[0] - sgn * h[1] * R, P1[1] + sgn * h[0] * R];
  const arc2 = arcPoints(C2, P1, sgn * (Math.PI + phi), o.arcSpacing);
  pts.push(...arc2);

  const P2 = arc2.length ? arc2[arc2.length - 1] : P1;
  // ที่เหลือเป็นเส้นตรงเข้าหา S (ทิศ −t เสมอตามเรขาคณิต)
  return {
    points: pts,
    radius: R,
    phiDeg: phi * R2D,
    lateral: dn,
    aheadM: pre + 2 * R * Math.sin(phi),
    end: P2,
  };
}

/** ตัดจุดที่ทับกันออก — จุดซ้ำทำให้วัดมุมเลี้ยวไม่ได้ */
function dedupe(pts, eps = 0.05) {
  const out = [];
  for (const p of pts) {
    if (!out.length || len(sub(p, out[out.length - 1])) > eps) out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 4. ต่อแถวทั้งหมดเป็นเส้นทางเดียว พร้อมโค้งกลับหัวแถว
// ---------------------------------------------------------------------------

/** ขยายสิ่งกีดขวางแล้วแปลงเป็นรูปหลายเหลี่ยม XY พร้อมกรอบล้อม */
function prepObstacles(obstacles, frame, clearance, turf) {
  const out = [];
  for (const ring of obstacles || []) {
    if (!ring || ring.length < 3) continue;
    let poly = ring;
    if (clearance > 0 && turf) {
      try {
        const closed = [...ring, ring[0]].map((p) => [p[1], p[0]]);
        const b = turf.buffer(turf.polygon([closed]), clearance, { units: 'meters' });
        const g = b && (b.geometry || b);
        if (g && g.type === 'Polygon') poly = g.coordinates[0].map((c) => [c[1], c[0]]);
        else if (g && g.type === 'MultiPolygon') poly = g.coordinates[0][0].map((c) => [c[1], c[0]]);
      } catch (e) { /* ใช้รูปเดิม */ }
    }
    const xy = poly.map((p) => frame.toXY(p));
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const [x, y] of xy) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    out.push({ poly: xy, bbox: [minX, minY, maxX, maxY] });
  }
  return out;
}

/**
 * พาแถวหนึ่งอ้อมสิ่งกีดขวาง แทนที่จะตัดแถวทิ้ง
 *
 * ทำไมต้องอ้อม ไม่ใช่ตัด
 * ---------------------
 * ลองตัดแถวตรงสิ่งกีดขวางแล้ววัดผลจริง: ระยะชนเพิ่มจาก 84 เป็น 392 ม.
 * และพ่วงกลับมาพับ เพราะพอตัดแถว "จุดกลับตัว" ก็ไปอยู่ติดขอบสิ่งกีดขวางพอดี
 * ซึ่งเป็นที่ที่ไม่มีที่ว่างให้ตีวงเลย
 *
 * การอ้อมเก็บโครงสร้าง "แถวยาวสวนทางกัน" ไว้ครบ จุดกลับตัวยังอยู่ที่หัวแปลง
 * เหมือนเดิม เสียแค่พื้นที่หลังสิ่งกีดขวางเท่านั้น
 *
 * ขยายสิ่งกีดขวางเพิ่มอีก R ก่อนหาทางอ้อม เพื่อให้เหลือที่ใส่ส่วนโค้ง
 * ไม่งั้นทางอ้อมจะแนบขอบจนลบมุมไม่ได้
 */
/**
 * หาช่วงที่แถวถูกสิ่งกีดขวางขวางไว้ (พารามิเตอร์ตามแนวแถว)
 *
 * @returns {{spans:Array<{t0,t1,poly}>, L:number, at:Function}}
 */
function blockedSpans(a, b, buffered, turf) {
  const frame = makeLocalFrame(a);
  const A = frame.toXY(a);
  const B = frame.toXY(b);
  const L = len(sub(B, A));
  const u = unit(sub(B, A));
  const at = (t) => frame.toLatLng(add(A, u, t));
  const spans = [];
  if (!(L > 0)) return { spans, L, at };
  const step = Math.min(1, L / 200);
  for (const poly of buffered) {
    let t0 = null;
    let t1 = null;
    for (let t = 0; t <= L + 1e-9; t += step) {
      let inside = false;
      try {
        inside = turf.booleanPointInPolygon(turf.point([at(t)[1], at(t)[0]]), poly);
      } catch (e) { inside = false; }
      if (inside) { if (t0 === null) t0 = t; t1 = t; }
    }
    if (t0 !== null) spans.push({ t0, t1, poly });
  }
  spans.sort((x, y) => x.t0 - y.t0);
  return { spans, L, at };
}

/**
 * หดปลายแถวให้พ้นสิ่งกีดขวางที่อยู่ "ใกล้ปลายแถวเกินกว่าจะอ้อมได้สวย"
 *
 * การอ้อมต้องมีที่ขึงเชือกทั้งสองข้างของก้อน ถ้าก้อนอยู่ห่างจากปลายแถวไม่ถึง
 * ระยะนั้น ทางอ้อมจะเริ่มทันทีที่ออกจากแถว ทิศตอนเข้า-ออกแถวจึงไม่ใช่แนวแถว
 * ตัวสร้างครึ่งวงกลมใช้ไม่ได้ ตกไปใช้การลบมุมซึ่งลบไม่ลง เกิดมุม 155°
 * (วัดกับเส้นจริงของผู้ใช้: 3 มุม · พ่วงพับ 80 ม.)
 *
 * กรณีนี้ต้องหดแถวให้พ้นก้อนนั้นไปเลย แล้วค่อยอ้อมเฉพาะก้อนที่อยู่กลางแถว
 */
function trimForDetour(a, b, buffered, anchorM, minKeep, turf, headland = anchorM) {
  const { spans, L, at } = blockedSpans(a, b, buffered, turf);
  if (!spans.length) return { a, b, trimmedM: 0 };

  // เกณฑ์คือ "ที่ที่ต้องเหลือไว้ตีวงกลับ" (overrun + R) ไม่ใช่ระยะขึงเชือก (3R)
  //
  // เคยใช้ระยะขึงเชือก ซึ่งเข้มเกินไป: ก้อนที่อยู่ห่างปลายแถว 6.8 ม. ทำให้แถว
  // ถูกตัดทิ้ง 32 ม. ทั้งที่ 6.8 ม. พอตีวงได้ และตัวหาทางอ้อมก็ย่อระยะขึงเชือก
  // ให้พอดีกับที่ว่างที่มีอยู่แล้ว
  let s0 = 0;
  let s1 = L;
  let changed = true;
  while (changed) {
    changed = false;
    for (const sp of spans) {
      if (sp.t1 <= s0 || sp.t0 >= s1) continue;
      if (sp.t0 - s0 < headland) { s0 = sp.t1 + headland; changed = true; }
      else if (s1 - sp.t1 < headland) { s1 = sp.t0 - headland; changed = true; }
    }
  }
  if (s1 - s0 >= minKeep) {
    if (s0 <= 1e-6 && s1 >= L - 1e-6) return { a, b, trimmedM: 0 };
    return { a: at(s0), b: at(s1), trimmedM: s0 + (L - s1) };
  }

  // หดจากปลายทั้งสองข้างแล้วไม่เหลือ — แปลว่ามีก้อนใหญ่คร่อมกลางแถว
  // ยังพอเก็บได้บ้าง โดยใช้ "ช่วงว่างที่ยาวที่สุด" ของแถว แล้วเว้นหัวแปลงไว้ตีวง
  // ดีกว่าทิ้งทั้งแถว (กับเส้นจริงของผู้ใช้ ต่างกัน 4 แถวที่ถูกทิ้ง)
  const free = [];
  let run = null;
  for (const sp of spans) {
    const gapStart = run === null ? 0 : run;
    if (sp.t0 > gapStart) free.push([gapStart, sp.t0]);
    run = Math.max(run === null ? 0 : run, sp.t1);
  }
  if ((run === null ? 0 : run) < L) free.push([run === null ? 0 : run, L]);

  let best = null;
  for (const [f0, f1] of free) {
    // ปลายที่ติดสิ่งกีดขวางต้องเว้นที่ไว้ตีวง (overrun + R) ปลายที่เป็นขอบแถวเดิมไม่ต้อง
    // ใช้ระยะตีวงพอ ไม่ต้องใช้ระยะขึงเชือก (3R) ซึ่งเผื่อไว้เยอะกว่าที่จำเป็น
    const g0 = f0 <= 1e-6 ? f0 : f0 + headland;
    const g1 = f1 >= L - 1e-6 ? f1 : f1 - headland;
    if (g1 - g0 < minKeep) continue;
    if (!best || g1 - g0 > best[1] - best[0]) best = [g0, g1];
  }
  if (!best) return null;
  return { a: at(best[0]), b: at(best[1]), trimmedM: best[0] + (L - best[1]) };
}

/**
 * เดินอ้อมก้อนหนึ่งตาม "เปลือกนูน" ของ (ก้อน + จุดต้น + จุดปลาย)
 *
 * เปลือกนูนให้ผลเหมือนขึงเชือกรอบก้อน เส้นที่ออกจากจุดต้นจึงเป็น "เส้นสัมผัส"
 * ขอบก้อนโดยอัตโนมัติ มุมตรงรอยต่อจึงตื้น ใส่ส่วนโค้งได้
 *
 * ถ้าเดินไปที่จุดตัดของเส้นกับขอบก้อนตรง ๆ มุมตรงรอยต่อจะชันจนลบมุมไม่ได้
 * ผลคือรถต้องหยุดหมุนตัวและพ่วงพับ (เคยวัดได้ 161°)
 */
function walkHull(p, q, polys, turf, boundary = null, preferSide = 0) {
  const coords = [];
  for (const poly of polys) {
    const ring = poly.geometry.type === 'Polygon'
      ? poly.geometry.coordinates[0]
      : poly.geometry.coordinates[0][0];
    coords.push(...ring);
  }
  const pts = turf.featureCollection([
    ...coords.map((c) => turf.point(c)),
    turf.point([p[1], p[0]]), turf.point([q[1], q[0]]),
  ]);
  const hull = turf.convex(pts);
  if (!hull) return null;
  const hr = hull.geometry.coordinates[0].slice(0, -1).map((c) => [c[1], c[0]]);
  const near = (t) => {
    let bi = 0;
    let bd = Infinity;
    hr.forEach((h, i) => {
      const d = (h[0] - t[0]) ** 2 + (h[1] - t[1]) ** 2;
      if (d < bd) { bd = d; bi = i; }
    });
    return bi;
  };
  const ia = near(p);
  const ib = near(q);
  if (ia === ib) return null;

  const walk = (dir) => {
    const out = [];
    for (let i = ia; i !== ib; i = (i + dir + hr.length) % hr.length) out.push(hr[i]);
    out.push(hr[ib]);
    return out;
  };
  const cost = (w) => w.slice(1).reduce(
    (t, x, i) => t + Math.hypot(x[0] - w[i][0], x[1] - w[i][1]), 0
  );
  const f = walk(1);
  const r = walk(-1);

  // ถ้ามีกรอบพื้นที่ ให้เลือกทางที่ยังอยู่ในกรอบก่อน แม้จะอ้อมกว่า
  //
  // ปุ่มคำนวณเส้นทางเดิมดึงจุดที่หลุดกรอบกลับเข้ามาอยู่แล้ว ตัวนี้เคยไม่ทำ
  // ทางอ้อมจึงล้ำออกนอกแปลงไปได้ถึง 5 ม. เวลาก้อนอยู่ชิดขอบ
  const inside = (w) => {
    if (!boundary) return true;
    return w.every((x) => {
      try {
        return turf.booleanPointInPolygon(turf.point([x[1], x[0]]), boundary);
      } catch (e) {
        return true;
      }
    });
  };
  const fIn = inside(f);
  const rIn = inside(r);
  let best = null;
  if (fIn && !rIn) best = f;
  else if (rIn && !fIn) best = r;

  // ถ้ายังเลือกไม่ได้ และผู้เรียกบอกว่าของเดิมโป่งไปด้านไหน ให้ตามด้านนั้น
  // ใช้ตอนแปลงทางอ้อมของปุ่มคำนวณ เพื่อไม่ให้เปลี่ยนใจว่าจะอ้อมซ้ายหรือขวา
  if (!best && preferSide) {
    const side = (w) => {
      let a2 = 0;
      for (const x of w) a2 += (q[0] - p[0]) * (x[1] - p[1]) - (q[1] - p[1]) * (x[0] - p[0]);
      return Math.sign(a2);
    };
    const fS = side(f);
    const rS = side(r);
    if (fS === preferSide && rS !== preferSide) best = f;
    else if (rS === preferSide && fS !== preferSide) best = r;
  }
  if (!best) best = cost(f) <= cost(r) ? f : r;

  return [p, ...best.slice(1, -1), q];
}

function detourRow(a, b, buffered, o, turf) {
  if (!buffered || !buffered.length || !turf) return null;

  const P = (p) => turf.point([p[1], p[0]]);


  /**
   * เดินอ้อมก้อนหนึ่งตาม "เปลือกนูน" ของ (ก้อน + จุดต้น + จุดปลาย)
   *
   * เปลือกนูนให้ผลเหมือนขึงเชือกรอบก้อน เส้นที่ออกจากจุดต้นจึงเป็น "เส้นสัมผัส"
   * ขอบก้อนโดยอัตโนมัติ มุมตรงรอยต่อจึงตื้น ใส่ส่วนโค้งได้
   *
   * ถ้าเดินไปที่จุดตัดของเส้นกับขอบก้อนตรง ๆ (วิธีเดิม) มุมตรงรอยต่อจะชัน
   * จนลบมุมไม่ได้ ผลคือรถต้องหยุดหมุนตัวและพ่วงพับ (วัดได้ 161°)
   */

  // ---- อ้อมทีละก้อน ตามลำดับที่พบบนแถว ----
  //
  // เดิมวนอ้อมทีละ "ช่วง" ไปเรื่อย ๆ ซึ่งพังเมื่อแถวหนึ่งตัดผ่านสองก้อน
  // เพราะเปลือกนูนของก้อนที่สองกลืนทางอ้อมของก้อนแรกไป แล้วตัดกลับเข้าก้อนแรก
  // (วัดได้: 6 แถวยังชนอยู่ 50 ม.)
  //
  // แบ่งแถวเป็นช่วงตามตำแหน่งของแต่ละก้อนก่อน แล้วอ้อมทีละช่วงที่ไม่ทับกัน
  // จึงไม่มีทางรบกวนกัน และจบใน 1 รอบเสมอ
  const frame = makeLocalFrame(a);
  const A = frame.toXY(a);
  const B = frame.toXY(b);
  const L = len(sub(B, A));
  if (!(L > 0)) return null;
  const u = unit(sub(B, A));
  const at = (t) => frame.toLatLng(add(A, u, t));

  // หาช่วง [เข้า, ออก] ของแต่ละก้อนบนแถว ด้วยการเดินสำรวจ
  const step = Math.min(1, L / 200);
  const spans = [];
  for (const poly of buffered) {
    let t0 = null;
    let t1 = null;
    for (let t = 0; t <= L + 1e-9; t += step) {
      let inside = false;
      try {
        inside = turf.booleanPointInPolygon(P(at(t)), poly);
      } catch (e) { inside = false; }
      if (inside) { if (t0 === null) t0 = t; t1 = t; }
    }
    if (t0 !== null) spans.push({ t0, t1, poly });
  }
  if (!spans.length) return null;

  // รวมช่วงที่อยู่ใกล้กัน
  //
  // ต้องรวมถ้าห่างกันน้อยกว่า "ระยะขึงเชือกสองข้าง" (6R) ไม่งั้นจุดจับของ
  // สองก้อนจะเบียดกันจนเส้นสัมผัสชัน กลายเป็นมุมหักที่ลบไม่ได้
  spans.sort((x, y) => x.t0 - y.t0);
  const merged = [];
  for (const sp of spans) {
    const last = merged[merged.length - 1];
    if (last && sp.t0 <= last.t1 + 6 * o.radius) {
      last.t1 = Math.max(last.t1, sp.t1);
      last.polys.push(sp.poly);
    } else {
      merged.push({ t0: sp.t0, t1: sp.t1, polys: [sp.poly] });
    }
  }

  // จุดที่ใช้ "ขึงเชือก" ต้องอยู่ห่างจากขอบเขตพอสมควร
  //
  // ถ้าจับที่ขอบเขตพอดี เส้นสัมผัสจะตั้งฉากกับแนวแถวเกือบ 90° กลายเป็นมุมหัก
  // ที่ลบไม่ได้ (วัดได้: หยุดหมุน 5 จุด · พ่วงพับ 40 ม.)
  // ถอยออกมา 3R ทำให้ได้เส้นสัมผัสที่ลาดพอจะใส่ส่วนโค้งได้
  const anchorM = 3 * o.radius;
  const path = [a];
  let prevQ = 0;
  merged.forEach((m, i) => {
    const nextStart = i + 1 < merged.length ? merged[i + 1].t0 : L;
    const pT = Math.max(prevQ, m.t0 - anchorM);
    const qT = Math.min(nextStart, m.t1 + anchorM);
    const around = walkHull(at(pT), at(qT), m.polys, turf);
    prevQ = qT;
    if (!around) { path.push(at(pT), at(qT)); return; }
    path.push(...around);
  });
  path.push(b);

  const clean = dedupe(path.map((x) => frame.toXY(x)), 0.05).map(frame.toLatLng);
  if (clean.length <= 2) return null;

  const f = filletPath(clean, {
    radius: o.radius, minSpacing: o.minSpacing, maxSpacing: o.arcSpacing, maxTurnPerPointDeg: 20,
  });
  return { points: f.points, impossible: f.impossible.length };
}

/**
 * สร้างช่วงกลับหัวแถวจากปลายแถวปัจจุบันไปหัวแถวถัดไป
 *
 * ลองยืดระยะเลยปลายแถวออกไปทีละขั้นจนกว่าจะพ้นสิ่งกีดขวาง
 * ถ้ายืดจนสุดแล้วยังไม่พ้น จะคืนแบบที่ยืดน้อยที่สุดพร้อมทำเครื่องหมาย blocked
 * เพื่อให้หน้าเว็บชี้จุดที่ต้องแก้ด้วยมือได้
 */
function makeTurn(to, uo, nFrom, ui, o, polys, frame, maxTrim = Infinity) {
  // เดิมเผื่อ overrun + R เพราะการลบมุม 90° ต้องมีระยะสัมผัส T = R
  // แต่แบบครึ่งวงกลมเริ่มโค้งที่จุด exit เลย จึงเผื่อแค่ overrun พอ
  // ประหยัดความลึกที่ล้ำเข้าไปในหัวแปลงไป 3.13 ม. ต่อการกลับตัวหนึ่งครั้ง
  const room0 = o.overrun + (o.roomExtraR ? o.radius : 0);
  let fallback = null;

  // ค่าบวก = ยืดออกไปเลี้ยวไกลขึ้น (ไม่เสียพื้นที่เก็บ จึงลองก่อน)
  // ค่าลบ = หดปลายแถวจริง ๆ แล้วเลี้ยวเร็วขึ้น ใช้ตอนสิ่งกีดขวางอยู่ตรงหน้าปลายแถว
  //         ซึ่งเป็นกรณีที่ยิ่งยืดยิ่งชน
  const steps = [...o.extendSteps, ...(o.trimSteps || [])];

  for (const extra of steps) {
    const trimM = Math.max(0, -extra);
    // หดได้ไม่เกินที่แถวเหลือให้หด ไม่งั้นแถวจะสั้นจนไม่คุ้มกับการเลี้ยวเข้า-ออก
    if (trimM > maxTrim) continue;
    // ปลายแถวหลังหด — ทั้งเส้นทางต้องจบตรงนี้ ไม่ใช่ที่ปลายเดิม
    const toT = trimM > 0 ? add(to, uo, -trimM) : to;
    const nFromT = trimM > 0 ? add(nFrom, ui, trimM) : nFrom;
    const room = room0 + Math.max(0, extra);
    const exit = add(toT, uo, room);
    const entry = add(nFromT, ui, -room);
    const u = uTurn(exit, uo, entry, ui, o);

    // สองแถวไม่ได้สวนทางกัน (เช่นเส้นวาดมือที่เบี้ยวมาก) ใช้การลบมุมแบบเดิม
    const seg = u
      ? [toT, exit, ...u.points, entry, nFromT]
      : filletPath([toT, exit, entry, nFromT].map(frame.toLatLng), {
        radius: o.radius, minSpacing: o.minSpacing, maxSpacing: o.arcSpacing, maxTurnPerPointDeg: 20,
      }).points.map((p) => frame.toXY(p));

    const info = {
      extraM: extra,
      trimM,
      radius: u ? u.radius : o.radius,
      phiDeg: u ? u.phiDeg : null,
      bulb: !!(u && u.phiDeg > 1),
      latlng: frame.toLatLng(exit),
    };
    const clear = o.isClear
      ? o.isClear(seg.map(frame.toLatLng))
      : (!polys.length || !pathHits(seg, polys));
    const points = seg.slice(1, u ? seg.length - 1 : seg.length);
    if (clear) return { points, info, trimM };
    if (!fallback) fallback = { points, info: { ...info, blocked: true }, trimM: 0 };
  }
  return fallback;
}

/**
 * ตัดปลายเส้นทางย่อยออก d เมตร (ใช้ตอนต้องเริ่มเลี้ยวเร็วขึ้น)
 *
 * ต้องตัดได้แม้เหลือแค่ 2 จุด ซึ่งเป็นรูปแบบของ "แถวตรง" ทั่วไป
 * เวอร์ชันแรกวนด้วย out.length > 2 แถวตรงจึงไม่ถูกตัดเลย
 * ทางโค้งถูกสร้างจากปลายที่หดแล้ว แต่แถวยังยาวเท่าเดิม เส้นทางเลยกระโดดกลับ 180°
 */
function trimEnd(pts, d) {
  if (!(d > 0) || pts.length < 2) return pts;
  const out = pts.slice();
  let left = d;
  while (out.length >= 2) {
    const last = out.length - 1;
    const l = len(sub(out[last], out[last - 1]));
    if (l > left) {
      const u = unit(sub(out[last - 1], out[last]));
      out[last] = add(out[last], u, left);
      return out;
    }
    if (out.length === 2) return out;   // ตัดจนไม่เหลืออะไรให้ตัดแล้ว
    left -= l;
    out.pop();
  }
  return out;
}

/** ความยาวรวมของเส้นทางย่อย */
const pathLen = (pts) => pts.slice(1).reduce((t, p, i) => t + len(sub(p, pts[i])), 0);

const trimStart = (pts, d) => trimEnd([...pts].reverse(), d).reverse();

/** เส้นทาง (XY) ชนพื้นที่ห้ามเข้าไหม */
function pathHits(pts, polys) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const minX = Math.min(a[0], b[0]);
    const maxX = Math.max(a[0], b[0]);
    const minY = Math.min(a[1], b[1]);
    const maxY = Math.max(a[1], b[1]);
    for (const { poly, bbox } of polys) {
      if (maxX < bbox[0] || minX > bbox[2] || maxY < bbox[1] || minY > bbox[3]) continue;
      if (pointInPoly([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], poly)) return true;
      for (let k = 0; k < poly.length; k++) {
        if (segIntersect(a, b, poly[k], poly[(k + 1) % poly.length])) return true;
      }
    }
  }
  return false;
}

/**
 * ต่อแถวเป็นเส้นทางเดียว
 *
 * @param {Array<{a,b}>} rows  แถว (จะถูกจัดลำดับและสลับทิศให้เอง)
 * @param {object} opts
 * @param {Array} opts.obstacles   สิ่งกีดขวาง [lat,lng][][]
 * @param {object} opts.turf       โมดูล turf (ส่งเข้ามาเพื่อให้ไฟล์นี้ทดสอบได้โดยไม่ต้องมี turf)
 * @returns {{points, turns, warnings, skip, order}}
 */
export function connectRows(rows, opts = {}) {
  const o = { ...ROW_DEFAULTS, ...opts };
  const warnings = [];
  if (!rows || rows.length === 0) return { points: [], turns: [], warnings, skip: 1, order: [] };
  if (rows.length === 1) {
    return { points: [rows[0].a, rows[0].b], turns: [], warnings, skip: 1, order: [0] };
  }

  const frame = makeLocalFrame(rows[0].a);
  // แถวที่ต้องอ้อมสิ่งกีดขวางไม่ใช่เส้นตรงอีกต่อไป จึงเก็บเป็นเส้นทางย่อย
  const XY = rows.map((r) => {
    const pts = (r.path && r.path.length >= 2 ? r.path : [r.a, r.b]).map((p) => frame.toXY(p));
    return { a: pts[0], b: pts[pts.length - 1], pts };
  });

  // ---- ลำดับการเดิน ----
  //
  // preserveOrder = เดินตามลำดับที่ผู้ใช้ให้มา (เส้นที่วาดเอง · คลิกทีละแถว)
  // ไม่งั้นจัดเอง: แบ่งเป็น "ช่อง" แล้วแต่ละช่องเดินแบบเว้นแถวของตัวเอง
  //
  // เดิมแยกเป็นสองฟังก์ชัน ซึ่งพลาดซ้ำสองครั้ง — แก้ตัวหนึ่งแล้วลืมอีกตัว
  // (ตัวที่เดินตามลำดับไม่รู้จักทางอ้อมสิ่งกีดขวางเลย ทางอ้อมถูกคำนวณแล้วทิ้ง)
  // จึงยุบเหลือลูปเดียว ลำดับต่างกันเท่านั้น
  const u0 = unit(sub(XY[0].b, XY[0].a));
  const cellOf = (i) => rows[i].cell || 0;
  const nCells = rows.reduce((m, r) => Math.max(m, (r.cell || 0) + 1), 1);

  let sequence = [];
  let skip = 1;
  let spacing = 0;

  if (o.preserveOrder) {
    sequence = rows.map((_, i) => i);
  } else {
    let narrowest = Infinity;
    for (let c = 0; c < nCells; c++) {
      const group = rows.map((_, i) => i).filter((i) => cellOf(i) === c);
      if (!group.length) continue;
      // เรียงตามระยะตั้งฉากจากแถวแรก เพื่อให้ "เว้นแถว" นับได้ถูก
      group.sort((p, q) => perpDist(XY[p].a, XY[0].a, u0) - perpDist(XY[q].a, XY[0].a, u0));

      const gaps = [];
      for (let i = 1; i < group.length; i++) {
        gaps.push(Math.abs(
          perpDist(XY[group[i]].a, XY[0].a, u0) - perpDist(XY[group[i - 1]].a, XY[0].a, u0)
        ));
      }
      const sp = gaps.length ? gaps.reduce((t, g) => t + g, 0) / gaps.length : 0;
      const ord = rowOrder(group.length, sp || o.radius * 2, o.radius);
      if (c === 0) { skip = ord.skip; spacing = sp; }
      if (group.length > 1) narrowest = Math.min(narrowest, ord.gapM);
      ord.order.forEach((k) => sequence.push(group[k]));
    }
    if (Number.isFinite(narrowest) && narrowest < 2 * o.radius - 1e-6) {
      warnings.push(
        `ระยะข้างตอนกลับตัวแคบสุด ${narrowest.toFixed(1)} ม. ซึ่งน้อยกว่า 2R (${(2 * o.radius).toFixed(1)} ม.) `
        + '— แปลงแคบเกินไปสำหรับการเว้นแถวเท่าที่ทำได้ โค้งบางจุดจะแคบกว่าที่ตั้งไว้'
      );
    }
  }

  const polys = prepObstacles(opts.obstacles, frame, o.clearance, opts.turf);

  // ---- ร้อยเส้นทาง ----
  // เข้าแถวถัดไปจาก "ปลายที่ใกล้จุดที่เพิ่งจบ" เสมอ
  // ในช่องเดียวกันผลลัพธ์คือการสลับทิศไปมาตามปกติ (สองแถวสวนทางกัน = ใช้ครึ่งวงกลมได้)
  // ส่วนตอนข้ามช่อง กฎนี้ทำให้ไม่ต้องวิ่งข้ามแปลงเปล่า ๆ ไปเข้าปลายที่ไกลกว่า
  const raw = [];
  const turns = [];
  let cur = XY[sequence[0]].pts;
  raw.push(...cur);

  for (let k = 1; k < sequence.length; k++) {
    const nr = XY[sequence[k]];
    const to = cur[cur.length - 1];
    const next = len(sub(nr.a, to)) <= len(sub(nr.b, to)) ? nr.pts : [...nr.pts].reverse();

    const maxTrim = Math.max(0, Math.min(pathLen(cur), pathLen(next)) / 2 - o.overrun);
    const t = makeTurn(to, endDir(cur), next[0], startDir(next), o, polys, frame, maxTrim);
    // เลี้ยวเร็วขึ้น = ต้องหดปลายแถวก่อนหน้าและหัวแถวถัดไปตามไปด้วย
    if (t.trimM > 0) {
      const shorter = trimEnd(cur, t.trimM);
      raw.length -= cur.length;
      raw.push(...shorter);
    }
    raw.push(...t.points, ...(t.trimM > 0 ? trimStart(next, t.trimM) : next));
    turns.push({
      index: k,
      crossCell: cellOf(sequence[k]) !== cellOf(sequence[k - 1]),
      ...t.info,
    });
    cur = t.trimM > 0 ? trimStart(next, t.trimM) : next;
  }

  const blocked = turns.filter((t) => t.blocked).length;
  if (blocked > 0) {
    warnings.push(`มีการกลับหัวแถว ${blocked} จุดที่หลบสิ่งกีดขวางไม่พ้นแม้ยืดออกไปแล้ว`);
  }

  return {
    points: dedupe(raw).map(frame.toLatLng),
    turns,
    warnings,
    order: sequence,
    cells: nCells,
    skip,
    spacing,
  };
}

/**
 * หดหัว-ท้ายแถวเท่ากันทุกแถว ให้จบที่แนวเดียวกัน
 *
 * cutLow / cutHigh อ้างอิงแกนกลางเดียวกันทุกแถว ไม่ใช่ปลาย a/b ของแต่ละแถว
 * เพราะแถวที่วาดสลับทิศจะมี a อยู่คนละข้างกัน
 */
function uniformTrim(row, cutLow, cutHigh, minKeep, proj) {
  if (cutLow <= 0.01 && cutHigh <= 0.01) return { a: row.a, b: row.b, trimmedM: 0 };
  const frame = makeLocalFrame(row.a);
  const A = frame.toXY(row.a);
  const B = frame.toXY(row.b);
  const L = len(sub(B, A));
  if (L - cutLow - cutHigh < minKeep) return null;
  const u = unit(sub(B, A));
  // a เป็นปลายฝั่งไหนของแกนอ้างอิง
  const aIsLow = proj(row.a) <= proj(row.b);
  const fromA = aIsLow ? cutLow : cutHigh;
  const toB = aIsLow ? cutHigh : cutLow;
  return {
    a: frame.toLatLng(add(A, u, fromA)),
    b: frame.toLatLng(add(A, u, L - toB)),
    trimmedM: cutLow + cutHigh,
  };
}

/**
 * ต่อแถวเป็นเส้นทาง โดยตัดช่วงที่ทับสิ่งกีดขวางออกก่อน
 *
 * ต่างจาก connectRows เฉย ๆ ตรงที่ connectRows หลบให้เฉพาะ "ตอนกลับหัวแถว"
 * ส่วนตัวแถวยังลากทะลุอยู่ ฟังก์ชันนี้ตัดตัวแถวด้วย
 *
 * วิธีทำ (cell decomposition แบบมาตรฐานของงานกวาดพื้นที่)
 *   1. เดินไปตามแต่ละแถว หาช่วงที่ว่างจากสิ่งกีดขวาง
 *   2. ท่อนที่ 1 ของทุกแถว = ช่องที่ 1, ท่อนที่ 2 = ช่องที่ 2 …
 *      (สิ่งกีดขวางก้อนหนึ่งกลางแปลงจะแบ่งแปลงเป็นซ้าย-ขวา พอดี)
 *   3. เก็บทีละช่องจนหมด แล้วค่อยข้ามไปช่องถัดไป
 *
 * ที่ต้องทำเป็นช่อง เพราะถ้าเรียงสองท่อนของแถวเดียวกันติดกัน มันจะ
 * "ไม่สวนทางกัน" ตัวสร้างโค้งกลับหัวแถวจึงคำนวณไม่ได้ (เคยลองแล้วพ่วงพับ 280 ม.)
 *
 * @returns {{points, turns, warnings, rows, detouredRows, trimmedRows, droppedRows}}
 */
export function connectRowsAvoiding(rows, opts = {}) {
  const o = { ...ROW_DEFAULTS, ...opts };
  if (!rows || rows.length < 2) return connectRows(rows, opts);

  // ขยายสิ่งกีดขวางเผื่อครึ่งกว้างขบวน + ที่สำหรับส่วนโค้ง
  //
  // ทำหลายชั้น เพราะวงอ้อมชั้นแรกบางทียังไม่พอ: การลบมุมกินเข้าในเปลือกนูน
  // เล็กน้อย และพ่วงยังตัดโค้งเข้าไปอีก จึงตรวจด้วยรูปขบวนจริงแล้วขยายทีละชั้น
  const pad0 = o.clearance + o.radius;
  const ringsOf = (pad) => {
    const out = [];
    for (const ring of opts.obstacles || []) {
      if (!ring || ring.length < 3 || !opts.turf) continue;
      try {
        const closed = [...ring, ring[0]].map((p) => [p[1], p[0]]);
        const b = opts.turf.buffer(opts.turf.polygon([closed]), pad, { units: 'meters' });
        if (b) out.push(b);
      } catch (e) { /* ข้ามรูปที่คำนวณไม่ได้ */ }
    }
    return out;
  };
  const layers = [1, 1.35, 1.75, 2.3].map((k) => ringsOf(pad0 * k));
  if (!layers[0].length) return connectRows(rows, opts);

  const minKeep = Math.max(o.minRowM / 2, 2 * o.overrun);
  const anchorM = 3 * o.radius;          // ระยะขึงเชือกสำหรับหาทางอ้อม
  const headland = o.overrun + o.radius; // ที่ที่ต้องเหลือไว้ตีวงกลับ

  const gf = makeLocalFrame(rows[0].a);
  const uRef = unit(sub(gf.toXY(rows[0].b), gf.toXY(rows[0].a)));
  const proj = (pt) => {
    const q = gf.toXY(pt);
    return q[0] * uRef[0] + q[1] * uRef[1];
  };

  // ---- หดปลายแถวที่มีก้อนจ่ออยู่ใกล้เกินกว่าจะอ้อมได้สวย ----
  const trims = rows.map((r) => trimForDetour(r.a, r.b, layers[0], anchorM, minKeep, opts.turf, headland));

  // ---- สร้างสองแบบแล้วเลือกที่วัดผลได้ดีกว่า ----
  //
  // แบบ "เท่ากันทุกแถว" ดีมากตอนสิ่งกีดขวางกินทุกแถวเท่า ๆ กัน (หัวแปลงเป็นแนวตรง
  // กลับตัวได้ทุกแถว) แต่ถ้ามีแค่ไม่กี่แถวที่โดน มันจะไปตัดแถวที่ไม่เกี่ยวทิ้งด้วย
  // แบบ "ตัวใครตัวมัน" ตรงกันข้าม  เดาล่วงหน้าไม่ได้ว่าอันไหนดีกว่า จึงลองทั้งคู่
  let cutLow = 0;
  let cutHigh = 0;
  rows.forEach((r, i) => {
    const t = trims[i];
    if (!t || t.trimmedM <= 0.01) return;
    const s0 = proj(r.a);
    const s1 = proj(r.b);
    const t0 = proj(t.a);
    const t1 = proj(t.b);
    cutLow = Math.max(cutLow, Math.min(t0, t1) - Math.min(s0, s1));
    cutHigh = Math.max(cutHigh, Math.max(s0, s1) - Math.max(t0, t1));
  });

  const build = (uniform) => {
    let detoured = 0;
    let trimmed = 0;
    let dropped = 0;
    let failed = 0;
    let trimmedM = 0;
    const out = [];

    rows.forEach((r, i) => {
      const t = uniform ? uniformTrim(r, cutLow, cutHigh, minKeep, proj) : trims[i];
      if (!t) { dropped += 1; return; }
      if (t.trimmedM > 0.01) { trimmed += 1; trimmedM += t.trimmedM; }

      // ลองวงอ้อมทีละชั้นจนกว่าขบวนจริงจะพ้น
      let d = null;
      for (const layer of layers) {
        const cand = detourRow(t.a, t.b, layer, o, opts.turf);
        if (!cand) break;
        d = cand;
        if (!o.isClear || o.isClear(cand.points)) break;
      }
      if (!d) { out.push({ ...r, a: t.a, b: t.b }); return; }
      if (d.impossible > 0 || (o.isClear && !o.isClear(d.points))) failed += 1;
      detoured += 1;
      out.push({ ...r, a: t.a, b: t.b, path: d.points });
    });

    if (out.length < 2) return null;
    const res = connectRows(out, opts);

    // ให้คะแนนจาก "เส้นทางที่ประกอบเสร็จ" ไม่ใช่จากตัวแถวอย่างเดียว
    //
    // เคยให้คะแนนแค่ตัวแถว ผลคือเลือกแบบที่แถวสะอาดแต่พอต่อกันแล้ว
    // มีมุมหักที่รอยต่อ 147° (รถต้องหยุดหมุน พ่วงพับ) โดยคะแนนมองไม่เห็น
    const badRows = o.isClear
      ? out.filter((r) => !o.isClear(r.path && r.path.length >= 2 ? r.path : [r.a, r.b])).length
      : failed;
    const blocked = res.turns.filter((x) => x.blocked).length;
    let pathBad = 0;
    if (res.points.length >= 2) {
      if (o.scorePath) pathBad = Number(o.scorePath(res.points)) || 0;
      else if (o.isClear && !o.isClear(res.points)) pathBad = 50;
    }
    const sharp = countSharpCorners(res.points, 60);
    // ความปลอดภัยมาก่อนพื้นที่ที่เก็บได้: ชน 1 ม. แพงกว่าเก็บไม่ได้ 100 ม.
    const score = pathBad * 100 + (badRows + blocked) * 300
      + sharp * 500 + dropped * 200 + trimmedM;
    return {
      res, out, score, detoured, trimmed, dropped, failed, trimmedM, badRows, blocked, sharp, pathBad, uniform,
    };
  };

  const cands = [build(true), build(false)].filter(Boolean);
  if (!cands.length) {
    return {
      points: [], turns: [], rows: [], skip: 1, order: [],
      detouredRows: 0, trimmedRows: 0, droppedRows: 0,
      warnings: ['สิ่งกีดขวางกินพื้นที่จนไม่เหลือแถวยาวพอจะวิ่งได้ '
        + '— ลองลดจำนวนแถว ขยับแนวแถว หรือปิดการหลบแล้วดูว่าติดตรงไหน'],
    };
  }
  cands.sort((x, y) => x.score - y.score);
  const best = cands[0];
  if (opts.debugCandidates) {
    cands.forEach((c) => opts.debugCandidates({
      uniform: c.uniform, score: c.score, badRows: c.badRows, blocked: c.blocked, sharp: c.sharp, pathBad: c.pathBad,
      dropped: c.dropped, trimmedM: c.trimmedM, detoured: c.detoured, rows: c.out.length,
    }));
  }
  const { res } = best;

  const bits = [];
  if (best.detoured) bits.push(`อ้อม ${best.detoured} แถว`);
  if (best.trimmed) bits.push(`หดปลายแถว ${best.trimmed} แถว (รวม ${best.trimmedM.toFixed(0)} ม.)`);
  if (best.dropped) bits.push(`ตัดทิ้ง ${best.dropped} แถวที่เข้าไม่ได้เลย`);
  if (bits.length) {
    res.warnings.unshift(
      `หลบสิ่งกีดขวาง: ${bits.join(' · ')}`
      + (best.uniform ? ' · หัวแปลงเป็นแนวตรงเดียวกัน' : '')
      + (best.badRows > 0 ? ` — ยังมี ${best.badRows} แถวที่หาทางอ้อมไม่ได้` : '')
    );
  }
  res.detouredRows = best.detoured;
  res.trimmedRows = best.trimmed;
  res.droppedRows = best.dropped;
  res.rows = best.out;
  return res;
}

