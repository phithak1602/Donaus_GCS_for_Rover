/**
 * ต่อปลายแถวเข้าหัวแถวถัดไปด้วยวงกลับที่รถพ่วงวิ่งได้จริง
 *
 * ทำไมต้องแยกเป็นโมดูล
 * ------------------
 * รูปแบบ "ตีวงกลับกว้าง" กับ "วนกลางแปลงแบบรถไถ" ต้องการของอย่างเดียวกัน
 *   · เอาสองท่า (ตำแหน่ง + ทิศ) มาต่อกันโดยไม่หักจนพ่วงพับ
 *   · วงที่ได้ต้องอยู่ในกรอบพื้นที่ และ (ถ้าสนใจก้อน) ต้องไม่ชนก้อน
 *   · ถ้าที่ไม่พอ ยอมถอยปลายแถวเข้ามาแล้วลองใหม่
 *
 * ต่างกันแค่ "สนก้อนไหม" กับ "เรียงแถวยังไง" ซึ่งเป็นเรื่องของผู้เรียก
 *
 * ลำดับที่ลองต่อ
 *   1. วงกลับ Ω (uTurn) — บานออกน้อยที่สุด ใช้ได้กับหัวแถวที่สวนทางกันจริง
 *   2. เส้นทาง Dubins   — รับได้ทุกมุม รวมมุมหักตอนอ้อมก้อน 60-120°
 * ทั้งสองแบบวัดความยาวแล้วเลือกอันที่ถูกที่สุด ไม่ใช่อันแรกที่ผ่าน
 */

import * as turf from '@turf/turf';

import { dubinsPaths } from './dubins.js';
import { uTurn } from './rowPath.js';
import { bearingDeg, angleDiff } from './geo.js';

/** กรอบสี่เหลี่ยมล้อมวงรอบ — ใช้กรองก่อนเช็คทีละจุด */
function bboxOf(xy) {
  let a = Infinity;
  let b = Infinity;
  let c = -Infinity;
  let d = -Infinity;
  xy.forEach(([x, y]) => {
    if (x < a) a = x;
    if (x > c) c = x;
    if (y < b) b = y;
    if (y > d) d = y;
  });
  return [a, b, c, d];
}

/** จุดอยู่ในวงรอบไหม — ray casting ธรรมดา */
export function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y)
      && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi) inside = !inside;
  }
  return inside;
}

/** ระยะจากจุดถึงขอบวงรอบ */
export function distToRing(x, y, ring) {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const dx = xj - xi;
    const dy = yj - yi;
    const L2 = dx * dx + dy * dy;
    let t = L2 > 0 ? ((x - xi) * dx + (y - yi) * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(x - (xi + dx * t), y - (yi + dy * t));
    if (d < best) best = d;
  }
  return best;
}

/**
 * ยอมให้เลยขอบได้ไม่เกินนี้
 *
 * ปลายแถวถูกสแนปให้อยู่บนขอบพอดี จุดเริ่ม/จบของวงจึงอยู่ "บนเส้นขอบ"
 * ตัวเช็ค ray casting ตัดสินจุดบนเส้นว่าอยู่นอกบ้างในบ้างแล้วแต่ทิศ
 * ถ้าไม่เผื่อไว้ วงที่ถูกต้องจะถูกปฏิเสธแล้วไปได้วงกลมใหญ่มาแทน
 *
 * 0.25 ม. เท่ากับความคลาดเคลื่อนที่ระบบยอมรับอยู่แล้วในส่วนอื่น
 * (กรอบภายในถูกหดเข้ามา 5 ซม. · ตัวตรวจขอบเขตยอมได้ถึง 0.6 ม.)
 */
export const EDGE_TOL = 0.25;

/**
 * สร้างตัวตรวจว่า "ชุดจุดนี้อยู่ในที่ที่วิ่งได้ไหม" บนพิกัด XY
 *
 *   frame      : กรอบพิกัดท้องถิ่นที่ผู้เรียกใช้อยู่
 *   polygon    : กรอบพื้นที่ (lat/lng) — ห้ามหลุดออกนอกนี้
 *   obstacles  : ก้อน (lat/lng) — ส่งอาร์เรย์ว่างถ้ารูปแบบนั้นไม่สนก้อน
 *   clearance  : ระยะเผื่อรอบก้อน
 *
 * เช็คบน XY เองพร้อมกรองด้วยกรอบสี่เหลี่ยมก่อน เร็วกว่ายิง turf ทีละจุด
 * หลายสิบเท่า ซึ่งจำเป็นเพราะต้องลองทางเลือกหลายสิบแบบต่อรอยต่อหนึ่งจุด
 */
export function makeAreaGuard(frame, polygon, obstacles, clearance) {
  const ringXY = (latlngRing) => latlngRing.map((q) => frame.toXY(q));
  const fieldXY = polygon && polygon.length >= 3 ? ringXY(polygon) : null;

  const blocks = [];
  (obstacles || []).forEach((o) => {
    const pts = o && o.points ? o.points : o;
    if (!pts || pts.length < 3) return;
    let r = pts;
    try {
      const rg = pts.map((q) => [q[1], q[0]]);
      rg.push(rg[0]);
      const b = turf.buffer(turf.polygon([rg]), clearance, { units: 'meters' });
      const g = b && (b.geometry || b);
      if (g && g.type === 'Polygon') r = g.coordinates[0].map((c) => [c[1], c[0]]);
      else if (g && g.type === 'MultiPolygon') r = g.coordinates[0][0].map((c) => [c[1], c[0]]);
    } catch (e) { /* ใช้รูปเดิมถ้าขยายไม่ได้ */ }
    const xy = ringXY(r);
    blocks.push({ xy, bb: bboxOf(xy) });
  });

  const okXY = (xyPts) => xyPts.every(([x, y]) => {
    if (fieldXY && !inRing(x, y, fieldXY) && distToRing(x, y, fieldXY) > EDGE_TOL) return false;
    for (const b of blocks) {
      if (x < b.bb[0] || x > b.bb[2] || y < b.bb[1] || y > b.bb[3]) continue;
      if (inRing(x, y, b.xy)) return false;
    }
    return true;
  });

  return { okXY, fieldXY, blocks };
}

/** สุ่มจุดตามเส้นตรงเพื่อเอาไปตรวจกรอบและก้อน */
export function sampleLine(A, B, stepM) {
  const L = Math.hypot(B[0] - A[0], B[1] - A[1]);
  const n = Math.max(1, Math.ceil(L / Math.max(0.1, stepM)));
  const out = [];
  for (let k = 0; k <= n; k += 1) {
    out.push([A[0] + ((B[0] - A[0]) * k) / n, A[1] + ((B[1] - A[1]) * k) / n]);
  }
  return out;
}

/** ความยาวของแนวหลายจุด */
export function polyLen(pts) {
  let L = 0;
  for (let k = 1; k < pts.length; k += 1) {
    L += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
  }
  return L;
}

/** มุมระหว่างเวกเตอร์หน่วยสองตัว (องศา) */
export function angBetween(u, v) {
  const d = Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]));
  return (Math.acos(d) * 180) / Math.PI;
}

/**
 * หาวงกลับที่ถูกที่สุดสำหรับรอยต่อหนึ่งจุด
 *
 *   E, uOut : ปลายแถวก่อนหน้าและทิศที่วิ่งออกไป
 *   S, uIn  : หัวแถวถัดไปและทิศที่ต้องวิ่งเข้า
 *   okXY    : ตัวตรวจว่าวงอยู่ในที่ที่วิ่งได้ไหม
 *
 * คืน { points, lengthM, dubins } หรือ null ถ้าไม่มีทางเลือกไหนผ่านเลย
 * points ไม่รวมจุด E (ผู้เรียกใส่ไว้แล้ว) แต่จบที่ S พอดี
 */
export function bestJoin(E, uOut, S, uIn, opts = {}) {
  const R = Math.max(0.1, opts.radius || 3);
  const arcSpacing = opts.arcSpacing || Math.max(0.8, R / 3);
  const maxLengthM = opts.maxLengthM || Math.max(30, R * 10);
  const okXY = opts.okXY || (() => true);
  const cap = opts.costCap != null ? opts.costCap : Infinity;

  const cands = [];
  // วงกลับ Ω จบด้วยเส้นตรงเข้าหา S จึงต้องบวกระยะท่อนนั้นด้วยตอนวัดความยาว
  const t = uTurn(E, uOut, S, uIn, { radius: R, arcSpacing });
  if (t && t.points && t.points.length) {
    const tail = t.points[t.points.length - 1];
    cands.push({
      points: t.points,
      lengthM: polyLen(t.points) + Math.hypot(S[0] - tail[0], S[1] - tail[1]),
      dubins: false,
    });
  }
  dubinsPaths(
    [E[0], E[1], Math.atan2(uOut[1], uOut[0])],
    [S[0], S[1], Math.atan2(uIn[1], uIn[0])],
    R,
    { arcSpacing, maxTurnDeg: opts.maxTurnDeg || 30, maxLengthM }
  ).forEach((c) => cands.push({ points: c.points, lengthM: c.lengthM, dubins: true }));

  cands.sort((x, y) => x.lengthM - y.lengthM);
  for (const c of cands) {
    if (c.lengthM >= cap) break;        // เรียงตามความยาวแล้ว ที่เหลือยิ่งแพง
    if (!okXY(c.points)) continue;
    return c;
  }
  return null;
}

/**
 * ตัดเส้นทางเป็น "แถว" ตรงมุมที่รถต้องหยุดหมุน
 *
 * ท่อนสั้น ๆ ระหว่างสองมุมฉากที่ปลายแถวคือ "ขาคืบข้าง" ไม่ใช่แถว
 * จึงคัดออกแล้วถือว่าสองแถวที่ขนาบมันเป็นทอดที่ต่อกัน
 *
 * คืน { segs, rows } — segs คือทุกทอด · rows คือเฉพาะทอดที่ยาวพอเป็นแถว
 */
export function splitRows(path, frame, opts = {}) {
  const pivotDeg = opts.pivotDeg != null ? opts.pivotDeg : 60;
  const minRowM = opts.minRowM != null ? opts.minRowM : 3;
  const turnAt = (P, i) =>
    Math.abs(angleDiff(bearingDeg(P[i - 1], P[i]), bearingDeg(P[i], P[i + 1])));

  const cut = [0];
  for (let i = 1; i < path.length - 1; i += 1) if (turnAt(path, i) > pivotDeg) cut.push(i);
  cut.push(path.length - 1);

  const segs = [];
  for (let k = 0; k < cut.length - 1; k += 1) {
    const a = cut[k];
    const b = cut[k + 1];
    if (b - a < 1) continue;
    const pts = path.slice(a, b + 1);
    let lenM = 0;
    for (let i = 1; i < pts.length; i += 1) {
      const p0 = frame.toXY(pts[i - 1]);
      const p1 = frame.toXY(pts[i]);
      lenM += Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    }
    segs.push({ pts, lenM, from: a, to: b });
  }
  return { segs, rows: segs.filter((sg) => sg.lenM >= minRowM) };
}

/**
 * เครื่องมือตัดปลายแถวและอ่านทิศ ที่ผูกกับกรอบพิกัดหนึ่งอัน
 *
 * วงกลับต้องมีที่เลยปลายแถวไปพอสมควร แต่แถวมักลากชนขอบแปลงพอดี
 * ถ้าไม่ยอมถอยปลายแถวเข้ามาเลย วงจะทะลุออกนอกกรอบทุกครั้งแล้วถูกปฏิเสธหมด
 */
export function makeTrimmer(frame) {
  const cumLen = (pts) => {
    const acc = [0];
    for (let k = 1; k < pts.length; k += 1) {
      const a = frame.toXY(pts[k - 1]);
      const b = frame.toXY(pts[k]);
      acc.push(acc[k - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    return acc;
  };

  /** ตัดแนวหลายจุดจากหัวและท้าย — คืน null ถ้าตัดจนไม่เหลือแถว */
  const trimLine = (pts, cutHead, cutTail) => {
    const acc = cumLen(pts);
    const total = acc[acc.length - 1];
    if (total - cutHead - cutTail < 0.5) return null;
    const at = (dist) => {
      for (let k = 1; k < acc.length; k += 1) {
        if (acc[k] >= dist) {
          const f = (dist - acc[k - 1]) / Math.max(1e-9, acc[k] - acc[k - 1]);
          const a = frame.toXY(pts[k - 1]);
          const b = frame.toXY(pts[k]);
          return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], idx: k };
        }
      }
      return { p: frame.toXY(pts[pts.length - 1]), idx: pts.length - 1 };
    };
    const h = at(cutHead);
    const t = at(total - cutTail);
    const mid = pts.slice(h.idx, t.idx);
    return [frame.toLatLng(h.p), ...mid, frame.toLatLng(t.p)];
  };

  /** ทิศออกจากปลายแนว (หรือทิศเข้าหัวแนว) */
  const dirAt = (pts, atEnd) => {
    const a = frame.toXY(pts[atEnd ? pts.length - 2 : 1]);
    const b = frame.toXY(pts[atEnd ? pts.length - 1 : 0]);
    const dx = atEnd ? b[0] - a[0] : a[0] - b[0];
    const dy = atEnd ? b[1] - a[1] : a[1] - b[1];
    const l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  };

  return { cumLen, trimLine, dirAt };
}

export default {
  makeAreaGuard, bestJoin, sampleLine, polyLen, angBetween, splitRows, makeTrimmer,
};
