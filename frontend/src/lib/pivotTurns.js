// ==========================================
// ลบจังหวะ "หยุดแล้วหมุนตัว" ที่หัวมุม โดยไม่แตะแนวแถว
// ==========================================
//
// อาการที่หน้างานเจอ
// -----------------
// พอถึงปลายแถว รถจะหยุด หมุนตัว คืบไปนิดเดียว แล้วหยุดหมุนอีกที รวมแล้ว
// กลับทาง 180° ก่อนจะวิ่งแถวถัดไป  ทั้งช้าและทำให้ระบบรวน
//
// สาเหตุ
// -----
// เส้นทางกวาดปกติวางจุดที่ปลายแถวไว้แบบนี้ (วัดจากแปลง 60x20 ระยะห่าง 2 ม.)
//
//      (59.95, 17.96) ── ปลายแถว หันไป +x
//      (59.95, 15.97) ── ขยับข้าง 2 ม.      <- หัก 90°
//      ( 0.05, 15.97) ── ต้นแถวถัดไป        <- หัก 90° อีกที
//
// ArduPilot สั่งหยุดหมุนอยู่กับที่ทุกมุมที่เกิน WP_PIVOT_ANGLE (60°)
// มุมฉากสองมุมติดกันจึงกลายเป็น "หยุด-หมุน-คืบ 2 ม.-หยุด-หมุน"
//
// วิธีแก้
// ------
// ใส่ส่วนโค้งที่หัวมุมทั้งสอง โดยรัศมีต้องเล็กพอให้ระยะสัมผัสไม่เกินครึ่งหนึ่ง
// ของขาที่สั้นที่สุด ส่วนโค้งจึง "กินเข้าด้านใน" เท่านั้น ไม่เลยขอบเขต
// แนวแถวกับลำดับการเดินไม่เปลี่ยนเลย เสียแค่มุมสามเหลี่ยมเล็ก ๆ ที่หัวแถว
//
// วัดกับแปลง 60x20 ระยะห่าง 2 ม. รัศมี 0.8 ม.
//      ก่อน  จุดหยุดหมุน 18 จุด · มุมสูงสุด 90°
//      หลัง  จุดหยุดหมุน  0 จุด · มุมสูงสุด 30° · ไม่เลยขอบเขตเลย

import { makeLocalFrame } from './geo.js';

/** ค่าปริยาย */
export const PIVOT_TURN_DEFAULTS = {
  /** รัศมีส่วนโค้งสูงสุดที่ยอมใช้ (เมตร) */
  radius: 1.0,
  /** มุมที่บอร์ดจะหยุดหมุนอยู่กับที่ */
  pivotAngleDeg: 60,
  /** มุมที่ต่ำกว่านี้ปล่อยไว้ ไม่ต้องแตะ */
  minAngleDeg: 25,
  /** WP_RADIUS ของบอร์ด — จุดบนส่วนโค้งต้องห่างกันมากกว่านี้ ไม่งั้นบอร์ดข้าม */
  wpRadius: 0.3,
  /**
   * รัศมีต่ำสุดที่ยอมรับได้ — แคบกว่านี้ปล่อยมุมไว้ตามเดิม
   *
   * หัวมุมที่ที่แคบจะบีบรัศมีลงเรื่อย ๆ จนเล็กกว่าที่รถเลี้ยวได้จริง
   * ถ้ายังฝืนใส่โค้ง รถจะไถลออกนอกเส้น และถ้ามีพ่วงก็พับ
   * สู้ปล่อยให้หยุดหมุนตามเดิมดีกว่า แล้วไปแก้ด้วยการวางเส้นทางแบบอื่นแทน
   */
  minRadius: 0.5,
  /**
   * ยอม "ตัดมุมด้วยเส้นตรง" เมื่อส่วนโค้งสั้นเกินกว่าจะซอยจุดได้ไหม
   *
   * ปิดไว้เป็นค่าปริยาย เพื่อไม่ให้เส้นทางของโหมดเดิม ๆ เปลี่ยนไปเอง
   * เปิดให้เฉพาะที่ที่ต้องการจริง ๆ (ตอนนี้คือโหมดถมพื้นหลังของเส้นทางตัวอักษร)
   */
  chamfer: false,
};

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len = (v) => Math.hypot(v[0], v[1]);

/**
 * จุดอยู่ในรูปหลายเหลี่ยมไหม (ray casting)
 *
 * เขียนไว้ที่นี่แทนที่จะดึงจาก trailer.js เพื่อไม่ให้ไฟล์นี้ผูกกับโมดูลพ่วง
 */
function inPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > p[1]) !== (yj > p[1])
      && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi + 1e-18) + xi) inside = !inside;
  }
  return inside;
}

/**
 * ใส่ส่วนโค้งแทนหัวมุมที่ทำให้บอร์ดต้องหยุดหมุน
 *
 * @param {Array<[number,number]>} points เส้นทาง [lat,lng]
 * @param {object} opts
 * @param {number} opts.radius        รัศมีสูงสุดที่ยอมใช้ (เมตร)
 * @param {number} opts.pivotAngleDeg มุมที่บอร์ดจะหยุดหมุน (WP_PIVOT_ANGLE)
 * @param {number} opts.wpRadius      WP_RADIUS ของบอร์ด
 * @param {number} opts.minRadius     รัศมีต่ำสุดที่ยอมรับ (แคบกว่านี้ไม่แตะ)
 * @param {Array<Array<[number,number]>>} [opts.boundary] ขอบเขตที่ห้ามออก (lat,lng)
 * @param {Array<Array<[number,number]>>} [opts.keepOut]  รูปที่ห้ามเข้า (lat,lng)
 * @returns {{points, rounded:number, skipped:number, maxTurnDeg:number}}
 */
export function roundPivotCorners(points, opts = {}) {
  const o = { ...PIVOT_TURN_DEFAULTS, ...opts };
  const empty = { points: points || [], rounded: 0, skipped: 0, maxTurnDeg: 0 };
  if (!points || points.length < 3 || !(o.radius > 0)) return empty;

  const frame = makeLocalFrame(points[0]);
  const xy = points.map((p) => frame.toXY(p));
  const bound = (o.boundary || []).map((ring) => ring.map((p) => frame.toXY(p)));
  const block = (o.keepOut || []).map((ring) => ring.map((p) => frame.toXY(p)));

  /**
   * จุดบนส่วนโค้งต้องห่างกัน "มากพอ" ไม่ใช่แค่ถี่พอให้โค้งสวย
   *
   * เกณฑ์ที่ต้องผ่านพร้อมกันสองข้อ
   *   1. ห่างกันเกิน WP_RADIUS x 1.5 ไม่งั้น auditPath เตือนว่าจุดถี่จนรถส่าย
   *      และบอร์ดอาจถือว่าถึงพร้อมกันแล้วข้าม กลายเป็นมุมรวมก้อนใหญ่
   *   2. มุมต่อจุดต้องต่ำกว่า WP_PIVOT_ANGLE ไม่งั้นก็ยังหยุดหมุนอยู่ดี
   *
   * เคยซอยถี่ไว้ที่ 0.5 ม. แล้ววัดจริง: ขาสั้นสุดเหลือ 0.39 ม. (เพราะปัดขึ้น
   * ทำให้ได้จุดมากกว่าที่ขอ) ซึ่งต่ำกว่าเกณฑ์ 0.45 ม. แล้วคำเตือน "จุดถี่
   * ติดกัน รถจะส่าย" ขึ้นทุกครั้ง ทั้งที่จุดถี่นั้นอยู่บนส่วนโค้งซึ่งจำเป็น
   */
  const minSpacing = Math.max(0.55, o.wpRadius * 1.8);
  // เผื่อระยะจากขีดหยุดหมุนไว้ ไม่ไปจ่ออยู่ที่เส้นแบ่งพอดี
  const maxTurnPerPoint = Math.max(20, o.pivotAngleDeg * 0.7);

  /** จุดนี้อยู่ในที่ที่วิ่งได้ไหม */
  const safe = (p) => {
    if (bound.length && !bound.some((ring) => inPoly(p, ring))) return false;
    return !block.some((ring) => inPoly(p, ring));
  };

  const out = [xy[0]];
  let rounded = 0;
  let skipped = 0;

  for (let i = 1; i < xy.length - 1; i += 1) {
    const a = xy[i - 1];
    const b = xy[i];
    const c = xy[i + 1];
    const u = sub(a, b);
    const v = sub(c, b);
    const nu = len(u);
    const nv = len(v);
    if (nu < 1e-9 || nv < 1e-9) { out.push(b); continue; }

    const ua = [u[0] / nu, u[1] / nu];
    const uc = [v[0] / nv, v[1] / nv];
    const dot = Math.max(-1, Math.min(1, ua[0] * uc[0] + ua[1] * uc[1]));
    const interior = Math.acos(dot);                 // มุมภายในที่จุด b
    const turnDeg = 180 - (interior * 180) / Math.PI; // มุมที่รถต้องหัก

    if (turnDeg < o.minAngleDeg) { out.push(b); continue; }

    /**
     * รัศมีที่ใช้ได้จริง
     *
     * ระยะสัมผัส T = r / tan(มุมภายใน/2) ต้องไม่เกินครึ่งของขาที่สั้นกว่า
     * ไม่งั้นส่วนโค้งของสองมุมที่อยู่ติดกันจะกินทับกัน
     * (ที่ปลายแถว ขาสั้นคือระยะห่างแถว 2 ม. -> รัศมีได้ไม่เกิน 1 ม.)
     */
    const half = Math.tan(interior / 2);
    const room = Math.min(nu, nv) / 2;
    const rWant = o.radius;
    const tWant = rWant / half;
    const r = tWant <= room ? rWant : room * half;
    const t = r / half;

    // แคบกว่าที่รถเลี้ยวได้ — ปล่อยไว้ดีกว่าฝืนปัดแล้วรถไถลออกนอกเส้น
    if (!(r >= o.minRadius) || !(t > 0.05)) {
      out.push(b);
      skipped += 1;
      continue;
    }

    const p1 = [b[0] + ua[0] * t, b[1] + ua[1] * t];
    const p2 = [b[0] + uc[0] * t, b[1] + uc[1] * t];

    // ศูนย์กลางวงอยู่บนแนวแบ่งครึ่งมุมภายใน ห่างจากหัวมุม r / sin(มุมภายใน/2)
    let bx = ua[0] + uc[0];
    let by = ua[1] + uc[1];
    const nb = Math.hypot(bx, by);
    if (nb < 1e-9) { out.push(b); skipped += 1; continue; }
    bx /= nb;
    by /= nb;
    const dc = r / Math.sin(interior / 2);
    const C = [b[0] + bx * dc, b[1] + by * dc];

    const a0 = Math.atan2(p1[1] - C[1], p1[0] - C[0]);
    const a1 = Math.atan2(p2[1] - C[1], p2[0] - C[0]);
    let d = a1 - a0;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;

    /**
     * ซอยโค้งให้ "หยาบที่สุดเท่าที่ยังไม่ทำให้บอร์ดหยุดหมุน"
     *
     * เริ่มจากจำนวนจุดที่พอดีกับมุมต่อจุดที่ตั้งไว้ แล้วลดลงอีกถ้าจุดยังถี่เกิน
     * โดยห้ามลดจนมุมต่อจุดทะลุขีดหยุดหมุน
     */
    const sweepDeg = (Math.abs(d) * 180) / Math.PI;
    const arcLen = Math.abs(d) * r;
    let n = Math.max(2, Math.ceil(sweepDeg / maxTurnPerPoint));
    while (n > 2 && arcLen / n < minSpacing && sweepDeg / (n - 1) < o.pivotAngleDeg * 0.9) {
      n -= 1;
    }
    /**
     * ส่วนโค้งสั้นเกินกว่าจะซอยจุดได้ — ตัดมุมด้วยเส้นตรงแทน
     *
     * แถวที่อยู่ชิดกันมาก ๆ บีบให้รัศมีเล็กตามไปด้วย ส่วนโค้งเลยสั้นจนวางจุด
     * ให้ห่างเกิน WP_RADIUS ไม่ได้ ถ้าปล่อยไว้รถก็หยุดหมุนอยู่ดี
     *      (แปลง 230x85 หน้าตัด 1 ม. : มุมฉาก 1208 มุมโดนปล่อยผ่านทั้งหมด)
     * แต่แค่ "ตัดมุม" ด้วยเส้นตรงเส้นเดียวก็พอ — มุมฉากหนึ่งมุมกลายเป็นมุม 45°
     * สองมุม ซึ่งต่ำกว่า WP_PIVOT_ANGLE แล้ว รถจึงไม่ต้องหยุดหมุน
     * ใช้ได้เฉพาะมุมที่หักไม่เกินสองเท่าของขีดหยุดหมุน มุมกลับหลังหันช่วยไม่ได้
     */
    if (arcLen / n < o.wpRadius * 1.5) {
      const chord = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      if (o.chamfer && turnDeg / 2 <= o.pivotAngleDeg * 0.9
        && chord >= o.wpRadius * 1.5 && safe(p1) && safe(p2)) {
        out.push(p1, p2);
        rounded += 1;
        continue;
      }
      out.push(b);
      skipped += 1;
      continue;
    }

    const arc = [];
    for (let k = 0; k <= n; k += 1) {
      const ang = a0 + d * (k / n);
      arc.push([C[0] + r * Math.cos(ang), C[1] + r * Math.sin(ang)]);
    }

    // ทุกจุดบนโค้งต้องอยู่ในที่ที่วิ่งได้ ไม่งั้นปล่อยมุมนี้ไว้ตามเดิม
    if (!arc.every(safe)) { out.push(b); skipped += 1; continue; }

    arc.forEach((p) => out.push(p));
    rounded += 1;
  }
  out.push(xy[xy.length - 1]);

  // วัดมุมสูงสุดที่เหลือ เพื่อรายงานให้ผู้ใช้เห็นว่าได้ผลจริงไหม
  let maxTurnDeg = 0;
  for (let i = 1; i < out.length - 1; i += 1) {
    const u = sub(out[i], out[i - 1]);
    const v = sub(out[i + 1], out[i]);
    const nu = len(u);
    const nv = len(v);
    if (nu < 1e-9 || nv < 1e-9) continue;
    const dot = Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (nu * nv)));
    maxTurnDeg = Math.max(maxTurnDeg, (Math.acos(dot) * 180) / Math.PI);
  }

  return { points: out.map((p) => frame.toLatLng(p)), rounded, skipped, maxTurnDeg };
}

export default { roundPivotCorners, PIVOT_TURN_DEFAULTS };
