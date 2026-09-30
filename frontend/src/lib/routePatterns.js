// ==========================================
// รูปแบบเส้นทางสำหรับรถลากพ่วง
// ==========================================
//
// ทำไมต้องมีหลายแบบ
// ----------------
// รถลากพ่วงกลัวอย่างเดียวคือ "หักแรง" เพราะพ่วงจะพับ  แต่ละแปลงมีรูปทรงกับ
// สัดส่วนไม่เหมือนกัน แบบที่ดีที่สุดจึงต่างกันไป ไม่มีแบบไหนชนะทุกกรณี
//
//   · แปลงยาว ๆ โล่ง ๆ    -> แถวขนานเร็วที่สุด
//   · แปลงจัตุรัส/กลม     -> วนก้นหอยแทบไม่มีการกลับตัวเลย
//   · แถวถี่กว่ารัศมีเลี้ยว -> ข้ามแถวช่วยให้วงกลมกว่ามาก
//   · แปลงเบี้ยว/เอียง     -> เลือกองศากวาดให้ดี ได้แถวยาว กลับตัวน้อยลง
//
// ไฟล์นี้จึงสร้างให้ครบทุกแบบ แล้วให้ผู้ใช้เทียบตัวเลขเอาเองว่าจะใช้อันไหน
// (ดู useTrailerRoutes ที่เอาไปวัดมุมหัก · พ่วงพับ · ระยะชน · ความยาว)
//
// ทุกแบบรับ ctx ชุดเดียวกันและคืน { waypoints, warnings } เหมือนกันหมด
//
// ข้อจำกัดที่รู้อยู่
// ---------------
// ทุกแบบจัดการ "มุมกลับหัวแถว" ได้หมด แต่แปลงที่มีก้อนเยอะยังเหลือมุมที่เกิดจาก
// ทางอ้อมรอบก้อน ราว 15-24 จุด (จาก 88 จุดถ้าไม่ทำอะไรเลย)
//
// เคยลองแก้สองทางแล้วไม่ได้ผล จึงบันทึกไว้กันลองซ้ำ
//   · ใส่ส่วนโค้งด้วย roundCorners -> ปฏิเสธทุกมุม (0 สำเร็จ / 16-28 ข้าม)
//     เพราะเส้นทางแนบระยะเผื่อพอดีอยู่แล้ว ตัดมุมเมื่อไรก็กินเข้าไปในก้อน
//   · เพิ่มระยะเผื่อรอบก้อน -> ไม่ลด กลับเพิ่มขึ้นด้วยซ้ำ (16 -> 24 จุด)
//     เพราะก้อนที่ใหญ่ขึ้นทำให้ทางอ้อมยาวและคดกว่าเดิม
//
// ถ้าจะแก้จริงต้องไปแก้ที่ตัวเดินอ้อม ให้วางทางอ้อมเป็นส่วนโค้งสัมผัสแถว
// ตั้งแต่แรก แทนที่จะเป็นเส้นหักแล้วมาปัดทีหลัง
//
// ที่ลองแล้วไม่ได้ผล (วัดกับแปลง 100x70 ก้อนรัศมี 8 และ 7 ม.)
//   · ปัดมุมด้วยรัศมีขบวน       -> ข้าม 34 มุมทุกครั้ง เพราะส่วนโค้งจะกินเข้าเขตเผื่อ
//   · เพิ่มระยะเผื่อถึง 6 ม.     -> ยังพับ 105° เท่าเดิม (ทางอ้อมย้ายออกแต่ยังหักเหมือนเดิม)
//   · รวมขาสั้นก่อนปัดมุม       -> ที่ 1.5 ม. เริ่มกินโค้งกลับหัวแถว แย่ลงเป็น 127°
//
// จุดที่พับอยู่ที่ "ขอบเขตระยะเผื่อของก้อน" ทุกจุด และทางอ้อมมีขาสั้น 0.2 ม.
// ปนอยู่ ทำให้ไม่มีที่ให้ใส่ส่วนโค้งไม่ว่าจะตั้งค่าอย่างไร

import * as turf from '@turf/turf';

import { filletPath } from './arcPath.js';
import { makeLocalFrame } from './geo.js';
import { checkTrainCollisions } from './trailer.js';
import { generatePath, repairObstacleCrossings } from './pathPlanner.js';
import { decomposeCells, orderCells } from './cellDecomp.js';
import { buildKeepOut, countObstacleCrossings } from './simplify.js';
import { roundPivotCorners } from './pivotTurns.js';
import {
  makeAreaGuard, bestJoin, sampleLine, angBetween, splitRows, makeTrimmer,
} from './loopJoin.js';
import { bearingDeg, angleDiff } from './geo.js';
import { repairPivots } from './pivotRepair.js';

/** ปิดวงพิกัดให้ turf */
const ring = (pts) => [...pts, pts[0]].map((p) => [p[1], p[0]]);
const toPoly = (pts) => turf.polygon([ring(pts)]);

/** หดรูปเข้ามา d เมตร — คืน null ถ้าหดจนไม่เหลือ */
function shrink(poly, d) {
  if (!(d > 0)) return poly;
  try {
    const b = turf.buffer(poly, -d, { units: 'meters' });
    if (!b) return null;
    const g = b.geometry || b;
    if (g.type === 'Polygon') return b;
    if (g.type === 'MultiPolygon') {
      let best = null;
      let bestArea = 0;
      for (const c of g.coordinates) {
        const q = turf.polygon(c);
        const a = turf.area(q);
        if (a > bestArea) { bestArea = a; best = q; }
      }
      return best;
    }
  } catch (e) { /* หดไม่ได้ */ }
  return null;
}

/** เอาสิ่งกีดขวาง (ขยายระยะเผื่อแล้ว) ออกจากพื้นที่ */
function cutObstacles(poly, obstacles, clearance) {
  let out = poly;
  for (const o of obstacles || []) {
    const pts = o && o.points ? o.points : o;
    if (!pts || pts.length < 3) continue;
    try {
      const buffered = turf.buffer(toPoly(pts), Math.max(0.01, clearance), { units: 'meters' });
      const diff = turf.difference(turf.featureCollection([out, buffered]));
      if (diff) out = diff;
    } catch (e) { /* ข้ามก้อนที่คำนวณไม่ได้ */ }
  }
  // เจาะรูแล้วอาจขาดเป็นหลายก้อน — เก็บก้อนใหญ่สุดที่วิ่งถึงได้
  const g = out.geometry || out;
  if (g.type === 'MultiPolygon') {
    let best = null;
    let bestArea = 0;
    for (const c of g.coordinates) {
      const q = turf.polygon(c);
      const a = turf.area(q);
      if (a > bestArea) { bestArea = a; best = q; }
    }
    return best || out;
  }
  return out;
}

/** จุดบนวงรอบนอกของรูป เป็น [lat,lng] ไม่ซ้ำจุดปิด */
function outerRing(poly) {
  const g = poly.geometry || poly;
  const co = g.type === 'MultiPolygon' ? g.coordinates[0][0] : g.coordinates[0];
  const pts = co.map((c) => [c[1], c[0]]);
  const n = pts.length;
  if (n > 1 && Math.abs(pts[0][0] - pts[n - 1][0]) < 1e-12
    && Math.abs(pts[0][1] - pts[n - 1][1]) < 1e-12) pts.pop();
  return pts;
}

const metres = (a, b) => {
  const dy = (a[0] - b[0]) * 111320;
  const dx = (a[1] - b[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180);
  return Math.hypot(dx, dy);
};

/** หมุนจุดเริ่มของวงไปที่จุดบนขอบที่ใกล้จุดยึดที่สุด แล้ววิ่งครบรอบ */
function seamAt(pts, anchor) {
  if (pts.length < 3) return pts;
  let bi = 0;
  let bt = 0;
  let bd = Infinity;
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    const dy = q[0] - p[0];
    const dx = q[1] - p[1];
    const l2 = dy * dy + dx * dx;
    const t = l2 > 1e-18
      ? Math.max(0, Math.min(1, ((anchor[0] - p[0]) * dy + (anchor[1] - p[1]) * dx) / l2))
      : 0;
    const d = metres(anchor, [p[0] + dy * t, p[1] + dx * t]);
    if (d < bd) { bd = d; bi = i; bt = t; }
  }
  const p = pts[bi];
  const q = pts[(bi + 1) % pts.length];
  const seam = [p[0] + (q[0] - p[0]) * bt, p[1] + (q[1] - p[1]) * bt];
  const out = [seam];
  for (let k = 1; k <= pts.length; k += 1) {
    const v = pts[(bi + k) % pts.length];
    if (metres(v, out[out.length - 1]) > 0.01) out.push(v);
  }
  return out;
}

// ---------------------------------------------------------------------------
// แบบที่ 1-2: แถวขนาน (เรียงติดกัน / ข้ามแถว) — ใช้ตัวกวาดเดิมทั้งดุ้น
// ---------------------------------------------------------------------------

/**
 * ให้คะแนนเส้นทางจาก "รัศมีความโค้ง" กับ "การชนก้อน"
 *
 * มุมพับของขบวนพ่วงขึ้นกับรัศมีความโค้งของเส้นทางโดยตรง ช่วงไหนที่โค้งแคบ
 * กว่าที่ขบวนเลี้ยวได้ พ่วงก็พับตรงนั้น  วัดตรงนี้ได้โดยไม่ต้องรู้จักรูปทรงขบวน
 */
function curveScore(points, ctx) {
  const frame = makeLocalFrame(points[0]);
  const xy = points.map((p) => frame.toXY(p));
  let tight = 0;
  for (let i = 1; i < xy.length - 1; i += 1) {
    const [a, b, c] = [xy[i - 1], xy[i], xy[i + 1]];
    const A = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const B = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const C = Math.hypot(c[0] - a[0], c[1] - a[1]);
    const sp = (A + B + C) / 2;
    const ar = Math.sqrt(Math.max(0, sp * (sp - A) * (sp - B) * (sp - C)));
    if (ar < 1e-9) continue;
    if ((A * B * C) / (4 * ar) < ctx.radius) tight += 1;
  }
  return tight;
}

/**
 * กวาดเป็นแถว — ลองอ้อมก้อนทั้งสองแบบแล้วเลือกอันที่โค้งกว่า
 *
 * ทางอ้อมแบบส่วนโค้งดีกว่าชัดเจนในกรณีส่วนใหญ่ (วัดกับ 5 แปลง: ชนะขาด 3
 * เสมอ 1) แต่แปลงที่มีก้อนกระจายหลายก้อนกลับแย่กว่า เพราะทางอ้อมของก้อน
 * ที่อยู่ใกล้กันไปรบกวนกันเอง
 *
 *      2 ก้อน        เส้นหัก พับ 70 ม.  -> ส่วนโค้ง พับ 10 ม.
 *      ก้อนใหญ่      เส้นหัก พับ 53 ม.  -> ส่วนโค้ง พับ  0 ม.
 *      ก้อนเรียงกัน  เส้นหัก พับ 105 ม. -> ส่วนโค้ง พับ 14 ม.
 *      4 ก้อนกระจาย  เส้นหัก พับ 143 ม. -> ส่วนโค้ง พับ 292 ม.  (แพ้)
 *
 * เดาแทนไม่ได้ว่าแปลงไหนเป็นแบบไหน จึงสร้างทั้งสองแล้ววัดเอาอันที่ดีกว่า
 * ใช้เวลาเพิ่มราว 100 ms ซึ่งคุ้มกับการไม่ต้องให้ผู้ใช้มานั่งเดา
 */
function rowsRoute(ctx, rowPattern) {
  if ((ctx.obstacles || []).length > 0 && ctx.arcDetour !== false) {
    /**
     * วัดด้วยการจำลองขบวนจริงถ้ามีข้อมูลพ่วง ไม่งั้นใช้รัศมีความโค้งแทน
     *
     * พร็อกซีนับ "จุดที่โค้งแคบเกิน" ใกล้เคียงแต่ไม่ตรงเสียทีเดียว เพราะพ่วง
     * พับตามรัศมี "สะสม" ตลอดช่วงโค้ง ไม่ใช่ทีละจุด  เมื่อรู้รูปทรงขบวนจึง
     * ควรวัดของจริงไปเลย
     */
    /**
     * เทียบสองทางเลือกแบบ "ชนก้อนมาก่อนเสมอ"
     *
     * เดิมรวมเป็นคะแนนเดียว (พ่วงพับ x2 + ชนก้อน) ซึ่งแปลว่ายอมวิ่งทับก้อน
     * ได้ถ้าแลกกับการพับที่น้อยลง  การสุ่มทดสอบจับได้ว่ามันเลือกทางที่
     * ลากทะลุก้อนจริง ๆ (ขายาว 33 ม. พาดผ่านก้อนกลางแปลง)
     *
     * พับแล้วหยุดตั้งลำใหม่ได้ แต่ชนแล้วของเสียหาย — และบอร์ดไม่รู้จัก
     * สิ่งกีดขวางเลย จึงไม่มีอะไรหยุดรถได้  การชนจึงต้องมาก่อนเสมอ
     * แล้วค่อยใช้ความนุ่มเป็นตัวตัดสินเมื่อชนเท่ากัน
     */
    const strictRings = buildKeepOut(ctx.obstacles || [], 0);
    const cost = (pts) => {
      let cross = 0;
      try { cross = countObstacleCrossings(pts, strictRings).count; } catch (e) { cross = 0; }
      let smooth;
      if (!ctx.geo) {
        smooth = curveScore(pts, ctx);
      } else {
        const c = checkTrainCollisions(pts, ctx.geo, {
          obstacles: ctx.obstacles, step: 0.5,
        });
        // พ่วงพับต้องหยุดตั้งลำใหม่ จึงหนักกว่าการเฉียดเขตเผื่อ
        smooth = c.jackknifeSteps * 2 + c.obstacleHits;
      }
      return { cross, smooth };
    };
    const tries = [true, false].map((arcDetour) => {
      const out = rowsRouteOnce({ ...ctx, arcDetour }, rowPattern);
      return out.waypoints && out.waypoints.length > 3
        ? { ...out, tight: cost(out.waypoints), arcDetour }
        : null;
    }).filter(Boolean);
    if (tries.length === 2) {
      const [x, y] = tries;
      const firstWins = x.tight.cross !== y.tight.cross
        ? x.tight.cross < y.tight.cross
        : x.tight.smooth <= y.tight.smooth;
      return firstWins ? x : y;
    }
    if (tries.length === 1) return tries[0];
  }
  return rowsRouteOnce(ctx, rowPattern);
}

function rowsRouteOnce(ctx, rowPattern) {
  const r = generatePath({
    savedPolygon: ctx.savedPolygon,
    savedLine: [],
    obstacles: ctx.obstacles,
    sweepSpacing: ctx.spacing,
    sweepAngle: ctx.angle,
    sweepDirection: ctx.direction,
    sweepStartH: ctx.startH,
    sweepStartV: ctx.startV,
    obstacleClearance: ctx.clearance,
    turnRadius: ctx.radius,
    rowPattern,
    arcDetour: ctx.arcDetour !== false,
  });
  return { waypoints: r.waypoints, warnings: r.warnings || [], headland: r.headland };
}

// ---------------------------------------------------------------------------
// แบบที่ 3: วนก้นหอยจากขอบเข้ากลาง
// ---------------------------------------------------------------------------

/**
 * วนรอบขอบเข้ามาเรื่อย ๆ จนถึงกลางแปลง
 *
 * ข้อดีสำหรับรถพ่วง
 * ----------------
 * ไม่มีการกลับตัว 180° เลยแม้แต่จุดเดียว มีแต่การเลี้ยวไปทางเดียวกันตลอด
 * พ่วงจึงไม่มีจังหวะที่ต้องพับแรง  เหมาะกับแปลงจัตุรัสหรือกลม ๆ ที่สุด
 *
 * ข้อเสีย
 * ------
 * แปลงยาวเรียวจะเสียเวลามาก เพราะวงในสุดยังต้องวิ่งอ้อมทั้งรอบ
 * และมุมของแปลงจะถูกตัดโค้งทิ้งไปนิดหน่อยทุกวง
 */
function spiralRoute(ctx) {
  const warnings = [];
  const base = cutObstacles(toPoly(ctx.savedPolygon), ctx.obstacles, ctx.clearance);
  const anchorRing = shrink(base, ctx.spacing / 2);
  if (!anchorRing) {
    return { waypoints: [], warnings: ['แปลงเล็กเกินกว่าจะวนก้นหอยได้'] };
  }

  // จุดยึดตะเข็บ = กลางด้านที่ยาวที่สุด แล้วเลื่อนไปตามขอบทีละวง
  // (ถ้าทุกวงตะเข็บจุดเดียวกัน การก้าวเข้าวงในจะเป็นการหักฉากสองครั้งติดกัน)
  const first = outerRing(anchorRing);
  let mid = first[0];
  let dir = [0, 0];
  let bestLen = -1;
  for (let i = 0; i < first.length; i += 1) {
    const a = first[i];
    const b = first[(i + 1) % first.length];
    const l = metres(a, b);
    if (l <= bestLen) continue;
    bestLen = l;
    mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const dy = (b[0] - a[0]) * 111320;
    const dx = (b[1] - a[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180);
    dir = [dy / l, dx / l];
  }
  const lead = Math.max(ctx.spacing, Math.min(4 * ctx.radius, bestLen * 0.2));
  const mLat = 111320;
  const mLng = 111320 * Math.cos((mid[0] * Math.PI) / 180);

  let pts = [];
  let laps = 0;
  /**
   * แกนกลางที่เล็กกว่าวงเลี้ยวของรถ ต้องหยุดก่อน
   *
   * เกลียวที่วนเข้าไปเรื่อย ๆ วงในสุดจะเล็กลงจนรัศมีต่ำกว่าที่ขบวนเลี้ยวได้
   * แล้วพ่วงพับ  วัดกับสี่เหลี่ยม 110x70 ระยะห่าง 2 ม.: วนจนสุดได้มุมพับ 155°
   * ทั้งที่ขีดจำกัดอยู่ที่ 80°
   *
   * หยุดเมื่อพื้นที่ที่เหลือเล็กกว่าวงกลมรัศมี 3R — วัดแล้วต้องเผื่อถึง 3R
   * (2R ยังเหลือมุมพับ 86° ที่ระยะห่างแถว 2 ม.)
   * แกนที่เหลือปล่อยไว้ แล้วบอกผู้ใช้ว่าเก็บไม่ถึง ดีกว่าพาพ่วงไปพับ
   */
  const coreArea = Math.PI * (3 * ctx.radius) ** 2;
  let coreLeft = 0;
  for (let i = 0; i < 500; i += 1) {
    const r = shrink(base, (i + 0.5) * ctx.spacing);
    if (!r || turf.area(r) < ctx.spacing * ctx.spacing) break;
    if (turf.area(r) < coreArea) { coreLeft = turf.area(r); break; }
    const step = i * lead;
    const anchor = [mid[0] + (dir[0] * step) / mLat, mid[1] + (dir[1] * step) / mLng];
    pts = pts.concat(seamAt(outerRing(r), anchor));
    laps += 1;
  }
  if (pts.length < 3) return { waypoints: [], warnings: ['แปลงเล็กเกินกว่าจะวนก้นหอยได้'] };

  // มุมของแปลงเป็นมุมแหลม ตัดด้วยส่วนโค้งรัศมีเดียวกับที่รถเลี้ยวได้
  const f = filletPath(pts, { radius: ctx.radius });
  if (f.points && f.points.length >= 3) pts = f.points;

  // ตาข่ายกันพลาด — วงในสุดอาจตัดผ่านก้อนที่อยู่กลางแปลง
  const rings = (ctx.obstacles || []).map((o) => (o && o.points ? o.points : o))
    .filter((o) => o && o.length >= 3)
    .map((o) => toPoly(o));
  if (rings.length) pts = repairObstacleCrossings(pts, rings, ctx.clearance, null);

  if (laps < 2) warnings.push('แปลงนี้วนได้แค่รอบเดียว อาจเก็บไม่ทั่ว');
  if (coreLeft > 0) {
    warnings.push(
      `เหลือแกนกลาง ${coreLeft.toFixed(0)} ตร.ม. ที่ไม่ได้เก็บ — `
      + `เล็กกว่าวงเลี้ยวของขบวน (รัศมี ${ctx.radius.toFixed(2)} ม.) ถ้าวนต่อพ่วงจะพับ`
    );
  }
  return { waypoints: pts, warnings, laps, coreLeftM2: coreLeft };
}

// ---------------------------------------------------------------------------
// แบบที่ 4: กระจายจุดทั่วพื้นที่แล้วร้อยเส้นทางเก็บให้ครบ
// ---------------------------------------------------------------------------

/**
 * แถวขนานที่ "ลองทุกองศาแล้วเลือกอันที่ดีที่สุด"
 *
 * ทำไมองศาถึงสำคัญ
 * ---------------
 * แปลงที่ไม่ได้เป็นสี่เหลี่ยมตรง ๆ ถ้ากวาดผิดองศาจะได้แถวสั้น ๆ เยอะแยะ
 * ซึ่งแปลว่าต้องกลับหัวแถวบ่อย และทุกครั้งที่กลับตัวคือความเสี่ยงที่พ่วงจะพับ
 * กวาดตามด้านที่ยาวที่สุดจะได้แถวยาว จำนวนครั้งที่ต้องกลับตัวลดลงมาก
 *
 * ทำไมไม่ใช้แบบ "โปรยจุดแล้วร้อยเส้นทาง"
 * ------------------------------------
 * เคยทำแบบนั้นแล้ววัดจริง: ได้มุมพับ 162° ทุกแปลง (ขีดจำกัด 80°) เพราะการ
 * ร้อยจุดอิสระสร้างจังหวะหักกลับที่ขบวนพ่วงทำไม่ได้ ต่อให้ใส่ส่วนโค้งทีหลัง
 * ก็ไม่มีที่พอ  แบบนี้จึงยึดโครงแถวขนานซึ่งพิสูจน์แล้วว่าพ่วงวิ่งได้จริง
 * แล้วไปหาประโยชน์จากการเลือกองศาแทน
 */
function autoAngleRoute(ctx) {
  const warnings = [];
  let best = null;

  // ลองทีละ 15° — ถี่กว่านี้ผลแทบไม่ต่างแต่ช้าขึ้นเป็นเท่าตัว
  for (let angle = 0; angle < 180; angle += 15) {
    const r = rowsRoute({ ...ctx, angle }, 'adjacent');
    if (!r.waypoints || r.waypoints.length < 10) continue;
    const turns = r.headland ? r.headland.turns + r.headland.straight : Infinity;
    let lenM = 0;
    const frame = makeLocalFrame(r.waypoints[0]);
    for (let i = 1; i < r.waypoints.length; i += 1) {
      lenM += Math.hypot(...frame.toXY(r.waypoints[i]).map((v, k) => v - frame.toXY(r.waypoints[i - 1])[k]));
    }
    /**
     * เลือกจาก "จำนวนครั้งที่ต้องกลับตัว" เป็นหลัก แล้วค่อยดูความยาว
     *
     * ทุกครั้งที่กลับตัวคือจังหวะที่พ่วงเสี่ยงพับที่สุด ยิ่งน้อยยิ่งปลอดภัย
     * ความยาวเอาไว้ตัดสินตอนที่จำนวนครั้งเท่ากัน
     */
    const score = turns * 1000 + lenM;
    if (!best || score < best.score) best = { ...r, angle, turns, lenM, score };
  }

  if (!best) return { waypoints: [], warnings: ['หาองศาที่ใช้ได้ไม่เจอ'] };
  warnings.push(...(best.warnings || []));
  warnings.push(`เลือกกวาดที่ ${best.angle}° — กลับหัวแถว ${best.turns} ครั้ง`);
  return { waypoints: best.waypoints, warnings, headland: best.headland, angle: best.angle };
}

/**
 * ใช้เส้นทางเดิมทั้งดุ้น แล้วแค่ปัดหัวมุมให้มน
 *
 * ต่างจากแบบอื่นตรงที่ "ไม่วางเส้นทางใหม่เลย" — แนวแถว ลำดับการเดิน และ
 * พื้นที่ที่เก็บได้ เหมือนกับกดปุ่มคำนวณเส้นทางทุกประการ เปลี่ยนแค่หัวมุม
 *
 * ข้อดี  เส้นทางสั้นที่สุดในบรรดาทุกแบบ เพราะไม่ต้องกันหัวแปลง
 * ข้อเสีย ที่ตรงหัวแถวมีแค่เท่าระยะห่างแถว ถ้าแคบกว่ารัศมีที่ขบวนเลี้ยวได้
 *        ก็ปัดไม่ได้เลยสักมุม — ดูตัวเลข "หยุดหมุน" ในการ์ดว่าช่วยได้จริงไหม
 *
 * เหมาะกับตอนที่ตั้งระยะห่างเส้นไว้กว้าง (ตั้งแต่สองเท่าของรัศมีขึ้นไป)
 */
function cornerOnlyRoute(ctx) {
  /**
   * อิงค่าของ "หน้านี้" ไม่ใช่ของแผงนี้
   *
   * แบบนี้คือปุ่มคำนวณของหน้านี้เป๊ะ ๆ ไม่ได้วางเส้นทางใหม่ ถ้าใช้รัศมีของแผง
   * (ซึ่งมีไว้ให้แบบอื่นตีวงกลับ) จะได้คนละเส้นทางกับที่เห็นบนแผนที่ทันที
   */
  const radius = ctx.pageRadius != null ? ctx.pageRadius : ctx.radius;
  const minRadius = ctx.pageMinRadius != null ? ctx.pageMinRadius : radius;
  if (!(radius > 0)) {
    return {
      waypoints: [],
      warnings: ['หน้านี้ปิดการปัดหัวมุมอยู่ — เปิด "ปัดหัวมุมไม่ให้รถหยุดหมุนอยู่กับที่" ในแผงตั้งค่าเส้นทางก่อน'],
    };
  }
  const r = generatePath({
    savedPolygon: ctx.savedPolygon,
    savedLine: [],
    obstacles: ctx.obstacles,
    sweepSpacing: ctx.spacing,
    sweepAngle: ctx.angle,
    sweepDirection: ctx.direction,
    sweepStartH: ctx.startH,
    sweepStartV: ctx.startV,
    obstacleClearance: ctx.clearance,
    // ไม่กันหัวแปลง — ใช้เส้นทางเดิมแล้วปัดมุมอย่างเดียว
    turnRadius: 0,
    cornerRadius: radius,
    cornerMinRadius: minRadius,
    pivotAngleDeg: ctx.pivotAngleDeg || 60,
    wpRadius: ctx.wpRadius || 0.3,
  });
  const warnings = [...(r.warnings || [])];
  const ct = r.cornerTurns;
  if (ct) {
    warnings.push(ct.rounded > 0
      ? `ปัดหัวมุมได้ ${ct.rounded} มุม${ct.skipped > 0 ? ` · อีก ${ct.skipped} มุมที่แคบเกินไป` : ''}`
      : `ปัดไม่ได้สักมุม — ที่หัวแถวแคบกว่ารัศมี ${radius.toFixed(2)} ม. `
        + `ต้องตั้งระยะห่างเส้นอย่างน้อย ${(2 * radius).toFixed(1)} ม. `
        + 'หรือใช้แบบที่กันหัวแปลง');
  }
  /**
   * บอกให้ชัดว่าอิงค่าจากไหน
   *
   * แบบนี้ไม่ได้วางเส้นทางใหม่ แค่เรียกตัวคำนวณเดียวกับปุ่มคำนวณของหน้านี้
   * ด้วยค่าเดียวกันทุกตัว ผลจึงต้องตรงกับที่เห็นบนแผนที่อยู่แล้วเสมอ
   *
   * จะเหมือนอีกหน้าก็ต่อเมื่อค่าทั้งสามตรงกัน ซึ่งตอนนี้เห็นและแก้ได้ครบทุกตัว
   * ในแผง "ตั้งค่าเส้นทาง" แล้ว (เดิมรัศมีต่ำสุดซ่อนอยู่ในโค้ด)
   */
  warnings.push(`ใช้ค่าจากแผง "ตั้งค่าเส้นทาง" ของหน้านี้ทั้งหมด — เผื่อ ${ctx.clearance.toFixed(2)} ม. `
    + `· รัศมี ${radius.toFixed(2)} ม. · รัศมีต่ำสุด ${minRadius.toFixed(2)} ม. `
    + `· WP_RADIUS ${(ctx.wpRadius || 0.3).toFixed(2)} ม. จากบอร์ด `
    + '(ผลจึงตรงกับปุ่มคำนวณของหน้านี้เสมอ ตั้งสี่ค่านี้ให้ตรงกับอีกหน้าถึงจะได้เส้นทางเดียวกัน)');

  return { waypoints: r.waypoints, warnings, cornerTurns: ct };
}

/**
 * แบ่งแปลงเป็นเซลล์ย่อยแล้วกวาดทีละเซลล์จนจบ
 *
 * ทำไมต้องมีแบบนี้
 * ---------------
 * ทุกแบบก่อนหน้านี้วางแถวยาวพาดทั้งแปลงแล้วให้ก้อนตัดแถวเป็นท่อน ๆ
 * ท่อนที่ขาดต้องกลับมาเก็บทีหลัง ซึ่งบังคับให้รถย้อนกลับทางเดิม (มุม 150-180°)
 * มุมพวกนี้ใส่ส่วนโค้งเท่าไรก็ไม่หาย เพราะไม่ได้เกิดจากหัวมุม แต่เกิดจาก
 * "ลำดับการเดิน" ที่ต้องวกกลับ
 *
 * แบบนี้ตัดแปลงตรงที่จำนวนท่อนของแถวเปลี่ยนพอดี ได้เซลล์ที่แถวไม่มีวันขาด
 * แล้วกวาดทีละเซลล์จนจบก่อนย้าย  ในเซลล์จึงไม่มีเหตุให้ต้องวกกลับเลย
 *
 * แต่ละเซลล์เรียกตัวคำนวณเดิมโดยส่งสิ่งกีดขวางเป็นลิสต์ว่าง เพราะเซลล์
 * ปลอดก้อนอยู่แล้วตั้งแต่ตอนแบ่ง ตัวคำนวณจึงไม่ต้องอ้อมอะไรเลย
 * ได้แถวตรง ๆ กับหัวมุมที่ปัดได้เต็มที่
 */
function cellRoute(ctx) {
  const warnings = [];
  const { cells, warnings: dw } = decomposeCells(ctx.savedPolygon, ctx.obstacles, {
    clearance: ctx.clearance,
    angleDeg: ctx.angle,
    direction: ctx.direction,
    spacing: ctx.spacing,
    // เซลล์ต้องกว้างพอวางได้อย่างน้อยสองแถว ไม่งั้นไปเก็บไม่คุ้มทางเชื่อม
    minAreaM2: Math.max(6, ctx.spacing * ctx.spacing * 2),
  });
  warnings.push(...dw);
  if (!cells.length) return { waypoints: [], warnings: [...warnings, 'แบ่งเซลล์ไม่ได้'] };

  const order = orderCells(cells, ctx.savedPolygon[0]);

  // ก้อนที่ขยายระยะเผื่อแล้ว ใช้หาทางเชื่อมระหว่างเซลล์ให้อ้อมก้อน
  const rawObs = [];          // รูปก้อนจริง ยังไม่ขยาย — ตัวซ่อมจะขยายเอง
  const safeObs = [];
  (ctx.obstacles || []).forEach((obs) => {
    const pts = obs && obs.points ? obs.points : obs;
    if (!pts || pts.length < 3) return;
    try {
      const ring = pts.map((q) => [q[1], q[0]]);
      ring.push(ring[0]);
      const raw = turf.polygon([ring]);
      rawObs.push(raw);
      const b = turf.buffer(raw, ctx.clearance, { units: 'meters' });
      if (b) safeObs.push(b);
    } catch (e) { /* ข้ามก้อนที่คำนวณไม่ได้ */ }
  });

  /**
   * กรอบที่เจาะรูสิ่งกีดขวางไว้แล้ว — ใช้คุมทางเชื่อมระหว่างเซลล์
   *
   * ทางเชื่อมต้องทำสองอย่างพร้อมกัน: อ้อมก้อน และอยู่ในแปลงที่ผู้ใช้วาด
   * เดิมคุมแต่ก้อน ทางอ้อมจึงเลาะไปตามขอบวงระยะเผื่อของก้อนที่อยู่ชิดขอบแปลง
   * แล้วโป่งออกนอกแปลง  วัดกับแปลงจริง (พื้นที่ทดสอบสนาม อบจ) หลุดไป 1.72 ม.
   * ซึ่งบนพื้นที่จริงคือถนนข้างแปลง
   */
  let routingPoly = null;
  try {
    const ring = ctx.savedPolygon.map((q) => [q[1], q[0]]);
    if (ring.length >= 3) {
      if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) {
        ring.push(ring[0]);
      }
      routingPoly = turf.polygon([ring]);
      safeObs.forEach((ob) => {
        try {
          const diff = turf.difference(turf.featureCollection([routingPoly, ob]));
          if (diff && (diff.geometry.type === 'Polygon' || diff.geometry.type === 'MultiPolygon')) {
            routingPoly = diff;
          }
        } catch (e) { /* ก้อนนี้เจาะไม่ได้ ข้ามไป */ }
      });
    }
  } catch (e) { routingPoly = null; }

  const dist = (a, b) => {
    const f = makeLocalFrame(a);
    return Math.hypot(...f.toXY(b));
  };

  const out = [];
  let empty = 0;
  order.forEach((ci) => {
    const cell = cells[ci];
    let seg;
    /**
     * กันหัวแปลงไว้ตีวง "ในแต่ละเซลล์"
     *
     * ขอบเซลล์เป็นเส้นโค้งตามวงระยะเผื่อของก้อน ถ้าปล่อยให้แถววิ่งชนขอบตรง ๆ
     * ปลายแถวจะได้ขาสั้น ๆ เฉียง ๆ ตามส่วนโค้ง ซึ่งไม่มีที่ให้ใส่วงกลับ
     * (วัดแล้ว: 36 จาก 38 มุมที่เหลืออยู่ห่างก้อน 2.0-2.2 ม. พอดี = ติดขอบเซลล์)
     *
     * กันแถบหัวแปลงไว้ก่อน แล้ววงกลับจะไปเกิดบนแถบนั้นซึ่งเรียบและกว้างพอ
     * เซลล์ที่เล็กเกินกว่าจะกันหัวแปลงได้ ถอยไปใช้แบบไม่กัน
     */
    const sweepCell = (turnRadius) => generatePath({
      savedPolygon: cell,
      savedLine: [],
      obstacles: [],            // เซลล์ปลอดก้อนแล้ว ไม่ต้องอ้อมอะไร
      sweepSpacing: ctx.spacing,
      sweepAngle: ctx.angle,
      sweepDirection: ctx.direction,
      sweepStartH: ctx.startH,
      sweepStartV: ctx.startV,
      obstacleClearance: 0,
      turnRadius,
      /**
       * ยังไม่ปัดมุมตรงนี้ — ไปปัดทีเดียวตอนประกอบเสร็จ
       *
       * ตัวกวาดสแนปจุดปลายแถวเข้าหาขอบเซลล์ ซึ่งเป็นรูปที่ขยายระยะเผื่อแล้ว
       * จึงมีจุดยอดเป็นร้อย  ผลคือปลายแถวได้จุดซ้ำที่ห่างกัน 0.00 ม.
       * ตัวปัดมุมเห็นขายาวศูนย์ก็คิดว่าไม่มีที่ แล้วข้ามทุกมุม
       * (วัดกับเซลล์เดียว: ปัดได้ 0 มุม ข้าม 11 มุม ทั้งที่เป็นหัวแถวธรรมดา)
       */
      cornerRadius: 0,
    }).waypoints;

    try { seg = sweepCell(ctx.radius); } catch (e) { seg = null; }
    if (!seg || seg.length < 2) {
      try { seg = sweepCell(0); } catch (e) { seg = null; }
    }
    if (!seg || seg.length < 2) { empty += 1; return; }

    /**
     * เข้าเซลล์จากปลายที่ใกล้กว่า
     *
     * ตัวคำนวณเริ่มจากมุมเดิมเสมอตามที่ตั้งไว้ ถ้าไม่กลับด้านให้ ทางเชื่อม
     * จะพาดข้ามเซลล์ที่เพิ่งเก็บเสร็จทุกครั้ง เสียระยะทางฟรี ๆ
     */
    if (out.length) {
      const here = out[out.length - 1];
      if (dist(here, seg[seg.length - 1]) < dist(here, seg[0])) seg = seg.slice().reverse();
      /**
       * ทางเชื่อมต้องอ้อมก้อน และอยู่ในแปลง
       *
       * เดิมเรียก routeAroundObstacles(here, seg[0], safeObs) ตรง ๆ ซึ่งผิดสองชั้น
       *
       *   1. ลำดับพิกัดสลับ — ตัวนั้นรับ [lng,lat] แบบ GeoJSON แต่เส้นทางในนี้
       *      เป็น [lat,lng]  ผลคือเส้นที่เอาไปเทียบอยู่คนละซีกโลกกับก้อน
       *      มันจึง "ไม่เห็นก้อนเลย" แล้วคืนเส้นตรงกลับมาทุกครั้ง
       *      (วัดกับแปลงจริง: ส่งสลับได้ 2 จุด · ส่งถูกลำดับได้ 40 จุด)
       *      ทางเชื่อมระหว่างเซลล์จึงลากทะลุก้อนมาตลอด
       *
       *   2. ไม่มีใครคุมขอบเขต ทางอ้อมจึงโป่งออกนอกแปลงได้
       *
       * repairObstacleCrossings รับ [lat,lng] ตรงกับที่ใช้ในไฟล์นี้ ขยายระยะเผื่อ
       * ให้เอง และรับกรอบไว้คุมด้วย จึงแก้ทั้งสองข้อในที่เดียว
       */
      let link;
      try {
        link = repairObstacleCrossings([here, seg[0]], rawObs, ctx.clearance, routingPoly);
      } catch (e) { link = [here, seg[0]]; }
      (link || []).slice(1, -1).forEach((q) => out.push(q));
    }
    seg.forEach((q) => out.push(q));
  });

  if (empty > 0) warnings.push(`มี ${empty} เซลล์ที่แคบเกินกว่าจะวางแถวได้ จึงข้ามไป`);

  /**
   * ล้างจุดซ้ำและขาสั้นจิ๋วก่อนปัดมุม
   *
   * ตัวปัดมุมคิดรัศมีจาก "ครึ่งของขาที่สั้นกว่า" ขาที่ยาว 0.00-0.20 ม.
   * จึงทำให้ทุกหัวมุมถูกข้ามหมด ทั้งที่จริง ๆ มีที่ให้ปัดเหลือเฟือ
   *
   * ตัดได้อย่างปลอดภัยเพราะจุดพวกนี้อยู่ห่างกันน้อยกว่า WP_RADIUS อยู่แล้ว
   * บอร์ดก็จะข้ามมันทิ้งเหมือนกัน
   */
  const gap = Math.max(0.35, (ctx.wpRadius || 0.3) * 1.1);
  const cleaned = [];
  out.forEach((q, i) => {
    if (i === 0 || i === out.length - 1) { cleaned.push(q); return; }
    if (dist(cleaned[cleaned.length - 1], q) >= gap) cleaned.push(q);
  });

  /**
   * ปัดหัวมุมทีเดียวตอนท้าย โดยเทียบขอบเขตกับก้อนของ "ทั้งแปลง"
   *
   * ทำตรงนี้ที่เดียวจะได้ครอบทั้งหัวแถวในเซลล์และหัวมุมของทางเชื่อมระหว่างเซลล์
   */
  let rounded = cleaned;
  if (ctx.radius > 0 && cleaned.length >= 3) {
    const r = roundPivotCorners(cleaned, {
      radius: ctx.radius,
      minRadius: ctx.pageMinRadius != null ? ctx.pageMinRadius : ctx.radius / 2,
      pivotAngleDeg: ctx.pivotAngleDeg || 60,
      wpRadius: ctx.wpRadius || 0.3,
      boundary: ctx.savedPolygon.length >= 3 ? [ctx.savedPolygon] : [],
      keepOut: (ctx.obstacles || [])
        .map((o) => (o && o.points ? o.points : o))
        .filter((o) => o && o.length >= 3),
    });
    rounded = r.points;
    warnings.push(`ปัดหัวมุมได้ ${r.rounded} มุม${r.skipped > 0 ? ` · ข้าม ${r.skipped} มุมที่แคบเกินไป` : ''}`);
  }

  warnings.push(`แบ่งได้ ${cells.length} เซลล์ · กวาดทีละเซลล์จนจบก่อนย้าย `
    + 'ในเซลล์จึงไม่มีแถวที่ถูกก้อนตัดขาด');
  if (cells.length > 8) {
    warnings.push('เซลล์เยอะขนาดนี้แปลว่าก้อนซอยแปลงจนละเอียด '
      + 'ขอบเซลล์เป็นส่วนโค้งตามวงระยะเผื่อ ปลายแถวจึงไม่ค่อยมีที่ตีวง '
      + '— แปลงแบบนี้ "แถวขนาน + หัวแปลง" มักได้มุมน้อยกว่า ลองเทียบดู');
  }

  /**
   * ตรวจซ้ำอีกชั้นเหมือนแบบอื่น
   *
   * ส่งรูปก้อนจริง (ไม่ใช่ safeObs ที่ขยายแล้ว) เพราะตัวซ่อมขยายให้เองอีกชั้น
   * ส่งของที่ขยายแล้วเข้าไปจะกลายเป็นเผื่อสองเท่า ทางอ้อมกว้างเกินจำเป็น
   * จนไปโป่งออกนอกแปลง  และส่งกรอบไปด้วยเพื่อให้ทางอ้อมอยู่ในแปลงเสมอ
   */
  const fixed = repairObstacleCrossings(rounded, rawObs, ctx.clearance, routingPoly);
  return { waypoints: fixed, warnings, cellCount: cells.length };
}

/**
 * ใช้เส้นทางเดิม แต่เปลี่ยนหัวแถวเป็น "วงกลับตีวงกว้าง"
 *
 * ต่างจากแบบ "ปัดแค่หัวมุม" ตรงไหน
 * -------------------------------
 * แบบปัดหัวมุมจะปัดมุมให้มนโดยกินเข้าด้านในเท่านั้น ซึ่งทำได้ก็ต่อเมื่อ
 * ที่ตรงหัวแถวกว้างพอ  พอขบวนพ่วงต้องใช้รัศมี 3.13 ม. แต่หัวแถวกว้างเท่ากับ
 * ระยะห่างแถว (2 ม.) มันจึงปัดไม่ได้เลยสักมุม แล้วรถต้องหยุดหมุนตามเดิม
 *
 * แบบนี้ยอมให้วงกลับ "บานออก" เลยปลายแถวไปแล้ววนกลับเข้าแถวถัดไป
 * รูปร่างเป็นวงรีคล้ายหลอดไฟ (Ω-turn) ซึ่งเป็นวิธีมาตรฐานของรถลากพ่วง
 * เมื่อระยะห่างแถวแคบกว่าสองเท่าของรัศมีวงเลี้ยว
 *
 *      แถว ─────────────────╮
 *      แถว ───────────────╮ │        วงบานออกเลยปลายแถว
 *                         ╰─╯        แล้ววนกลับเข้าแถวถัดไป
 *
 * กฎที่ผู้ใช้กำหนด
 *   · ทับเส้นทางแถวอื่นได้ (รถวิ่งซ้ำรอยเดิมไม่เป็นไร)
 *   · ห้ามหลุดออกนอกกรอบพื้นที่ที่วาดเด็ดขาด
 *   · ห้ามชนสิ่งกีดขวาง
 *
 * แนวแถวและลำดับการเดินเหมือนเดิมทุกประการ เปลี่ยนแค่รอยต่อที่หัวแถว
 */
function loopTurnRoute(ctx) {
  const warnings = [];
  const R = Math.max(0.1, Number(ctx.radius) || 0.1);

  // เส้นทางตั้งต้น = เส้นทางเดิมของหน้านี้ ยังไม่ปัดมุม (เราจัดการหัวแถวเอง)
  let base;
  try {
    base = generatePath({
      savedPolygon: ctx.savedPolygon,
      savedLine: [],
      obstacles: ctx.obstacles,
      sweepSpacing: ctx.spacing,
      sweepAngle: ctx.angle,
      sweepDirection: ctx.direction,
      sweepStartH: ctx.startH,
      sweepStartV: ctx.startV,
      obstacleClearance: ctx.clearance,
      turnRadius: 0,
      cornerRadius: 0,
      pivotAngleDeg: ctx.pivotAngleDeg || 60,
      wpRadius: ctx.wpRadius || 0.3,
    }).waypoints;
  } catch (e) {
    return { waypoints: [], warnings: [`สร้างเส้นทางตั้งต้นไม่ได้: ${e.message}`] };
  }
  if (!base || base.length < 4) {
    return { waypoints: base || [], warnings: ['เส้นทางตั้งต้นสั้นเกินไป'] };
  }

  const frame = makeLocalFrame(base[0]);
  const { rows } = splitRows(base, frame, {
    pivotDeg: 60,
    minRowM: Math.max(3, ctx.spacing * 1.5),
  });
  if (rows.length < 2) {
    return { waypoints: base, warnings: ['หาแถวไม่เจอ — ใช้เส้นทางเดิมทั้งดุ้น'] };
  }

  // ---- ตัวตรวจว่าวงกลับใช้ได้ไหม ----
  /**
   * วงกลับต้องอยู่ในกรอบและไม่ชนก้อน — ทับเส้นทางอื่นได้ตามที่ผู้ใช้ต้องการ
   * (ตัวตรวจกับตัวต่อวงอยู่ใน loopJoin.js เพราะแบบ "วนกลางแปลง" ใช้ตัวเดียวกัน)
   */
  const { okXY: loopOkXY } = makeAreaGuard(frame, ctx.savedPolygon, ctx.obstacles, ctx.clearance);

  // ---- ประกอบเส้นทางใหม่: แถวเดิม (ตัดปลายเท่าที่จำเป็น) + วงกลับตีวงกว้าง ----

  const { trimLine, dirAt } = makeTrimmer(frame);

  /**
   * ตัดปลายแถวออกเท่าที่จำเป็นเพื่อให้วงกลับลงพอดีในกรอบ
   *
   * วงกลับต้องมีที่เลยปลายแถวไปพอสมควร แต่แถวมักลากชนขอบแปลงพอดี
   * ถ้าไม่ยอมถอยปลายแถวเข้ามาเลย วงจะทะลุออกนอกกรอบทุกครั้งแล้วถูกปฏิเสธหมด
   * (วัดครั้งแรก: ตีวงได้ 0 จุด แล้วจุดหยุดหมุนพุ่งเป็น 68 จุด)
   *
   * ลองถอยทีละครึ่งรัศมี สูงสุด 3 เท่าของรัศมี
   * แนวแถวและลำดับการเดินยังเหมือนเดิมทุกอย่าง เสียแค่ปลายแถวไม่กี่เมตร
   */
  const trims = [0];
  for (let d = R * 0.5; d <= R * 3 + 1e-9; d += R * 0.5) trims.push(d);

  // หาค่าตัดของแต่ละรอยต่อก่อน แล้วค่อยประกอบทีเดียว
  const cutHead = new Array(rows.length).fill(0);
  const cutTail = new Array(rows.length).fill(0);
  const loopPts = new Array(rows.length).fill(null);
  let loops = 0;
  let kept = 0;
  let trimmedM = 0;

  /**
   * รอยต่อที่ต้องแก้ ไม่ได้มีแค่ "หัวแถวกลับตัว"
   *
   * ตัววงกลับ Ω (uTurn) รับได้เฉพาะรอยต่อที่สวนทางกันเกิน 130° ซึ่งพอสำหรับ
   * แปลงโล่ง  แต่แปลงที่มีก้อนจริง ๆ รอยต่อส่วนใหญ่เป็นมุมหักตอนอ้อมก้อน
   * 60-120° ซึ่งไม่ใช่การกลับตัว มันจึงคืน null แล้วรอยต่อนั้นคงมุมฉากไว้เหมือนเดิม
   *      (วัดกับ a.json: รอยต่อ 62 จุด · ไม่ใช่การกลับตัวถึง 39 จุด
   *       ตีวงลงได้แค่ 1 จุด ผลจึงเหมือนแบบปัดหัวมุมเป๊ะ ๆ)
   *
   * จึงเพิ่มชั้นที่สอง: เส้นทาง Dubins ซึ่งต่อ "สองท่า" ใด ๆ ก็ได้
   * โดยไม่หักเกินรัศมีวงเลี้ยว มุมหัก 90° ที่ไม่มีที่ปัดเลย จะได้คำตอบเป็น
   * วงบานออกกว้าง ๆ แล้ววนกลับเข้าทิศเดิม — ตรงกับที่ต้องการพอดี
   *
   * ลำดับการลอง
   *   1. วงกลับ Ω  — บานออกน้อยที่สุด ใช้ได้กับหัวแถวจริง จึงลองก่อน
   *   2. Dubins    — ไล่จากเส้นที่สั้นที่สุดไปยาว เอาอันแรกที่อยู่ในกรอบ
   * ทั้งสองชั้นต้องผ่านกฎเดียวกัน: อยู่ในกรอบพื้นที่ และไม่ชนก้อน
   */
  const arcSp = Math.max(0.8, R / 3);
  const maxLoopM = Math.max(30, R * 10);
  const pivotDeg = ctx.pivotAngleDeg || 60;
  let dubinsUsed = 0;
  let straight = 0;

  for (let i = 1; i < rows.length; i += 1) {
    const prev = rows[i - 1];
    const row = rows[i];
    let done = false;

    /**
     * ก่อนอื่น: รอยต่อนี้ต้องตีวงจริงหรือเปล่า
     *
     * ท่อนสั้น ๆ ระหว่างสองแถวถูกคัดออกไปแล้วตั้งแต่ตอนหาแถว พอเอาปลายแถว
     * มาต่อกันตรง ๆ รอยต่อหลายจุดหักไม่ถึงเกณฑ์ที่รถต้องหยุดหมุนด้วยซ้ำ
     * แต่โค้ดเดิมไม่ได้เช็ค มันกระโดดไปหาวงเลย
     *
     * ผลคือรอยต่อที่หักแค่ 19° ได้วงกลมเต็มวง 21 ม. มาแทนที่เส้นตรง 0.1 ม.
     * (เรขาคณิตบังคับ: สองท่าที่อยู่จุดเดียวกันแต่หันคนละทิศ ต่อกันได้
     *  ด้วยการวนครบรอบเท่านั้น)  นี่คือ "วงกลมเสียเปล่า" ที่ผู้ใช้เห็น
     *
     * วัดกับแปลงจริง: รอยต่อแบบนี้มี 3-4 จุดต่อแปลง จุดละ 20+ ม.
     */
    {
      const a0 = trimLine(prev.pts, cutHead[i - 1], 0);
      const b0 = trimLine(row.pts, 0, 0);
      if (a0 && b0) {
        const E0 = frame.toXY(a0[a0.length - 1]);
        const S0 = frame.toXY(b0[0]);
        const uOut0 = dirAt(a0, true);
        const uIn0 = dirAt(b0, false);
        const gap = Math.hypot(S0[0] - E0[0], S0[1] - E0[1]);
        /**
         * ช่องว่างสั้น ๆ ไม่ต้องดูทิศของท่อนเชื่อม
         *
         * ปลายสองแถวห่างกันไม่กี่สิบเซนติเมตร ทิศของท่อนเชื่อมเป็นสัญญาณรบกวน
         * ล้วน ๆ (ห่าง 0.1 ม. ทิศชี้ไปทางไหนก็ได้) ถ้าเอามาคิดด้วยจะไม่ผ่าน
         * สักจุด — ซึ่งเป็นเหตุที่รอบแรกยังตีวงให้รอยต่อ 19° อยู่ดี
         * ระยะเท่านี้บอร์ดถือว่าถึงจุดพร้อมกันอยู่แล้ว จึงดูแค่ทิศแถวสองแถว
         */
        const seam = gap > Math.max(0.5, ctx.wpRadius || 0.3)
          ? [(S0[0] - E0[0]) / gap, (S0[1] - E0[1]) / gap] : null;
        const smooth = seam
          ? angBetween(uOut0, seam) <= pivotDeg && angBetween(seam, uIn0) <= pivotDeg
          : angBetween(uOut0, uIn0) <= pivotDeg;
        if (smooth && (!seam || loopOkXY(sampleLine(E0, S0, arcSp)))) {
          loopPts[i] = [];               // ต่อตรง ไม่ต้องแทรกอะไรเลย
          straight += 1;
          continue;
        }
      }
    }

    /**
     * เลือกวงที่ "คุ้มที่สุด" ไม่ใช่วงแรกที่ผ่าน
     *
     * เดิมรับวงแรกที่ผ่านเกณฑ์ ซึ่งมักเป็นวงที่ระยะตัดปลายแถวน้อยสุด
     * แต่บางทีถอยปลายแถวอีกนิดเดียวแล้วได้วงที่สั้นกว่ามาก
     * คิดราคาเป็น "ความยาววง + ระยะแถวที่เสียไป × 2" แล้วเอาถูกที่สุด
     */
    let best = null;
    const lowBound = R * 0.5;            // ต่ำกว่านี้ถือว่าดีพอแล้ว ไม่ต้องหาต่อ
    for (const trim of trims) {
      if (best && best.cost <= lowBound) break;
      const a = trimLine(prev.pts, cutHead[i - 1], trim);
      const b = trimLine(row.pts, trim, 0);
      if (!a || !b) continue;
      const E = frame.toXY(a[a.length - 1]);
      const S = frame.toXY(b[0]);
      const uOut = dirAt(a, true);
      const uIn = dirAt(b, false);

      const j = bestJoin(E, uOut, S, uIn, {
        radius: R,
        arcSpacing: arcSp,
        maxLengthM: maxLoopM,
        okXY: loopOkXY,
        costCap: best ? best.cost - trim * 2 : Infinity,
      });
      if (j) best = { trim, pts: j.points, cost: j.lengthM + trim * 2, dub: j.dubins };
    }
    if (best) {
      if (best.dub) dubinsUsed += 1;
      const trim = best.trim;
      const picked = best.pts;
      cutTail[i - 1] = trim;
      cutHead[i] = trim;
      loopPts[i] = picked.map((q) => frame.toLatLng(q));
      trimmedM += trim * 2;
      loops += 1;
      done = true;
    }
    if (!done) kept += 1;
  }

  const out = [];
  const push = (q) => {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - q[0]) < 1e-12 && Math.abs(last[1] - q[1]) < 1e-12) return;
    out.push(q);
  };

  rows.forEach((row, i) => {
    if (i > 0) {
      if (loopPts[i]) loopPts[i].forEach(push);
      // วงไม่ลง — คงรอยต่อเดิมไว้ ดีกว่าพารถออกนอกพื้นที่
      else base.slice(rows[i - 1].to, row.from + 1).forEach(push);
    }
    const line = trimLine(row.pts, cutHead[i], cutTail[i]) || row.pts;
    line.forEach(push);
  });

  if (!out.length) return { waypoints: base, warnings: ['ประกอบเส้นทางไม่สำเร็จ'] };

  /**
   * รอยต่อที่วงไม่ลง ยังเหลือมุมฉากอยู่ — ปัดให้เท่าที่ปัดได้
   *
   * แปลงที่ก้อนเยอะจะมีรอยต่อแบบนี้เยอะ ถ้าปล่อยไว้เฉย ๆ แบบนี้จะแย่กว่า
   * แบบ "ปัดแค่หัวมุม" เสียอีก (วัดกับ a.json: หยุดหมุน 60 จุด เทียบกับ 21)
   *
   * ตัววงกลับที่วางไว้แล้วมีมุมต่อจุดเล็กกว่าเกณฑ์ขั้นต่ำของตัวปัดมุม
   * จึงไม่ถูกแตะ ปัดเฉพาะมุมฉากที่เหลือจริง ๆ
   */
  let finalPts = out;
  if (R > 0 && out.length >= 3) {
    const rr = roundPivotCorners(out, {
      radius: R,
      minRadius: ctx.pageMinRadius != null ? ctx.pageMinRadius : R / 2,
      pivotAngleDeg: ctx.pivotAngleDeg || 60,
      wpRadius: ctx.wpRadius || 0.3,
      boundary: ctx.savedPolygon.length >= 3 ? [ctx.savedPolygon] : [],
      keepOut: (ctx.obstacles || [])
        .map((o) => (o && o.points ? o.points : o))
        .filter((o) => o && o.length >= 3),
    });
    if (rr.points && rr.points.length >= out.length * 0.8) finalPts = rr.points;
  }

  /**
   * ต้องไม่แย่กว่าแบบ "ปัดแค่หัวมุม" ในทุกกรณี
   *
   * แปลงที่ไม่มีที่ให้บานออก (แคบ · ก้อนแน่น · แถวเอียง) วงกลับลงได้ไม่กี่จุด
   * ที่เหลือคงรอยต่อเดิมไว้ ผลรวมจึงแย่กว่าแบบปัดหัวมุมเสียอีก
   *      a.json     หยุดหมุน 60 จุด · พ่วงพับ 1210 ม.  (ปัดหัวมุม 45 · 995)
   *      แถวเอียง 30°  พ่วงพับ 1390 ม.                 (ปัดหัวมุม 178)
   *
   * เดาจาก "จำนวนวงที่ลงได้" ไม่พอ เพราะลงได้เยอะแต่คุณภาพแย่ก็มี
   * จึงสร้างทั้งสองแบบแล้ววัดของจริงเทียบกัน คืนอันที่ดีกว่าเสมอ
   * ผู้ใช้เลือกแบบนี้แล้วต้องไม่มีทางได้ของที่แย่ลง
   */
  const cost = (pts) => {
    if (!pts || pts.length < 4) return Infinity;
    if (ctx.geo) {
      const c = checkTrainCollisions(pts, ctx.geo, { obstacles: ctx.obstacles, step: 0.5 });
      return c.jackknifeSteps * 2 + c.obstacleHits * 5;
    }
    let sharp = 0;
    for (let i = 1; i < pts.length - 1; i += 1) {
      const t = Math.abs(angleDiff(bearingDeg(pts[i - 1], pts[i]),
        bearingDeg(pts[i], pts[i + 1])));
      if (t > (ctx.pivotAngleDeg || 60)) sharp += 1;
    }
    return sharp;
  };

  const junctions = Math.max(1, rows.length - 1);
  const fallback = cornerOnlyRoute(ctx);
  if (cost(fallback.waypoints) < cost(finalPts)) {
    return {
      waypoints: fallback.waypoints,
      warnings: [
        `แปลงนี้ตีวงกลับได้แค่ ${loops} จาก ${junctions} จุด — ไม่มีที่พอให้บานออก `
        + 'ผลรวมออกมาแย่กว่าแบบปัดหัวมุม จึงถอยไปใช้แบบปัดหัวมุมแทน',
        ...(fallback.warnings || []),
      ],
      loops: 0,
    };
  }

  warnings.push(`ตีวงกลับกว้างได้ ${loops} จาก ${junctions} จุด`
    + (dubinsUsed > 0 ? ` (เป็นมุมหักตอนอ้อมก้อน ${dubinsUsed} จุด)` : '')
    + (kept > 0 ? ` · อีก ${kept} จุดวงไม่พอดีกรอบพื้นที่ จึงคงรอยต่อเดิมไว้` : '')
    + (trimmedM > 0 ? ` · ถอยปลายแถวเข้ามารวม ${trimmedM.toFixed(0)} ม. เพื่อให้วงลงพอดี` : ''));
  warnings.push(`ใช้รัศมี ${R.toFixed(2)} ม. จากแผงนี้ · วงทับเส้นทางแถวอื่นได้ `
    + 'แต่ไม่ออกนอกกรอบและไม่ชนสิ่งกีดขวาง');

  return { waypoints: finalPts, warnings, loops, straightJoins: straight };
}

// ---------------------------------------------------------------------------
// รายการรูปแบบทั้งหมด
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// แบบที่ 8: วนกลางแปลงแบบรถไถ
// ---------------------------------------------------------------------------

/**
 * เริ่มกลางแปลง แล้วเลี้ยวไปทางเดียวกันตลอด จนขยายออกเต็มแปลง
 *
 * รถไถทำยังไง
 * -----------
 * เริ่มไถเส้นแรกผ่ากลางแปลง สุดแปลงแล้วเลี้ยวขวาเป็นวงกว้าง กลับมาไถ
 * ขนานรอยเดิม สุดแปลงก็เลี้ยวขวาอีก วนแบบนี้ไปเรื่อย ๆ
 *
 *      แถว 4  ────────────────>       ลำดับที่ไถ
 *      แถว 2  <────────────────         กลาง · ล่าง1 · บน1 · ล่าง2 · บน2
 *      กลาง   ────────────────>  เริ่ม
 *      แถว 1  <────────────────
 *      แถว 3  ────────────────>
 *
 * ทำไมถึงดีกับรถพ่วง
 * ----------------
 * เลี้ยวไปทางเดียวกันตลอดทาง ไม่มีสลับซ้ายขวาให้พ่วงต้องสะบัดกลับ
 * และระยะข้างตอนกลับตัวโตขึ้นทุกรอบ (1 · 2 · 3 · 4 เท่าของระยะห่างแถว)
 * มีแค่รอบแรกรอบเดียวที่แคบ ที่เหลือวงกว้างขึ้นเรื่อย ๆ จนเลี้ยวสบาย
 *
 * ข้อจำกัดที่ผู้ใช้กำหนดเอง
 * ----------------------
 * แบบนี้ "ไม่สนสิ่งกีดขวางเลย" — วางแถวตรงทะลุทั้งแปลงเหมือนรถไถจริง
 * จึงเหมาะกับพื้นที่โล่งเท่านั้น ถ้าแปลงมีก้อนจะเตือนไว้ให้เห็นชัด ๆ
 * แต่ยังคุมไว้อยู่อย่างหนึ่งคือวงกลับต้องไม่หลุดออกนอกกรอบพื้นที่
 */
function plowRoute(ctx) {
  const warnings = [];
  const R = Math.max(0.1, Number(ctx.radius) || 0.1);
  const pivotDeg = ctx.pivotAngleDeg || 60;

  // แถวตั้งต้น: กวาดขนานทั้งแปลงโดยไม่สนก้อน (ตามที่ผู้ใช้กำหนด)
  let base;
  try {
    base = generatePath({
      savedPolygon: ctx.savedPolygon,
      savedLine: [],
      obstacles: [],
      sweepSpacing: ctx.spacing,
      sweepAngle: ctx.angle,
      sweepDirection: ctx.direction,
      sweepStartH: ctx.startH,
      sweepStartV: ctx.startV,
      obstacleClearance: 0,
      turnRadius: 0,
      cornerRadius: 0,
      pivotAngleDeg: pivotDeg,
      wpRadius: ctx.wpRadius || 0.3,
    }).waypoints;
  } catch (e) {
    return { waypoints: [], warnings: [`สร้างแถวตั้งต้นไม่ได้: ${e.message}`] };
  }
  if (!base || base.length < 4) {
    return { waypoints: base || [], warnings: ['แปลงเล็กเกินกว่าจะวางแถวได้'] };
  }

  const frame = makeLocalFrame(base[0]);
  const { rows } = splitRows(base, frame, {
    pivotDeg,
    minRowM: Math.max(3, ctx.spacing * 1.5),
  });
  if (rows.length < 3) {
    return {
      waypoints: base,
      warnings: ['แปลงนี้วางได้ไม่ถึงสามแถว จึงไม่มีอะไรให้วนจากกลาง'],
    };
  }

  const { trimLine, dirAt } = makeTrimmer(frame);

  /**
   * หันทุกแถวไปทางเดียวกันก่อน
   *
   * เส้นทางกวาดสลับทิศไปมาอยู่แล้ว ถ้าไม่จัดให้ตรงกันก่อน การเรียงลำดับใหม่
   * จะได้ทิศมั่วไปหมด จัดแล้วค่อยกำหนดทิศตามตำแหน่งในลำดับที่ไถ
   */
  const rowDir = (pts) => {
    const a = frame.toXY(pts[0]);
    const b = frame.toXY(pts[pts.length - 1]);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  };
  const ref = rowDir(rows[0].pts);
  const lane = rows.map((r) => {
    const d = rowDir(r.pts);
    return d[0] * ref[0] + d[1] * ref[1] < 0 ? [...r.pts].reverse() : r.pts;
  });

  /** ลำดับที่ไถ: กลางก่อน แล้วสลับข้างออกไปทีละแถว */
  const orderFrom = (c, downFirst) => {
    const seq = [c];
    for (let k = 1; k <= lane.length; k += 1) {
      const a = downFirst ? c - k : c + k;
      const b = downFirst ? c + k : c - k;
      if (a >= 0 && a < lane.length) seq.push(a);
      if (b >= 0 && b < lane.length) seq.push(b);
    }
    return seq;
  };

  /** แถวลำดับที่ j หันไปทางไหน — สลับทุกแถวเพื่อให้กลับตัวที่ปลาย */
  const oriented = (idx, j, flip) =>
    (((j % 2 === 0) !== flip) ? lane[idx] : [...lane[idx]].reverse());

  /**
   * นับว่าเลี้ยวไปทางขวากี่จุด
   *
   * ทิศไหนคือ "ขวา" ขึ้นกับว่าแถวเรียงจากล่างขึ้นบนหรือบนลงล่าง ซึ่งกลับกัน
   * ได้ตามองศากวาดที่ผู้ใช้ตั้ง จึงไม่เดา แต่ลองทั้งสี่แบบแล้ววัดเอา
   * (สลับข้างที่ไปก่อน 2 แบบ คูณทิศของแถวแรก 2 แบบ)
   */
  const countRight = (seq, flip) => {
    let right = 0;
    for (let j = 1; j < seq.length; j += 1) {
      const prev = oriented(seq[j - 1], j - 1, flip);
      const cur = oriented(seq[j], j, flip);
      const E = frame.toXY(prev[prev.length - 1]);
      const S = frame.toXY(cur[0]);
      const u = dirAt(prev, true);
      // ผลคูณไขว้ติดลบ = จุดถัดไปอยู่ทางขวามือของทิศที่กำลังวิ่ง
      if (u[0] * (S[1] - E[1]) - u[1] * (S[0] - E[0]) < 0) right += 1;
    }
    return right;
  };

  const centre = Math.floor((lane.length - 1) / 2);
  let plan = null;
  [true, false].forEach((downFirst) => {
    [false, true].forEach((flip) => {
      const seq = orderFrom(centre, downFirst);
      const right = countRight(seq, flip);
      if (!plan || right > plan.right) plan = { seq, flip, right };
    });
  });

  // ---- ต่อหัวแถวด้วยวงกลับ ----
  const { okXY } = makeAreaGuard(frame, ctx.savedPolygon, [], 0);
  const arcSp = Math.max(0.8, R / 3);
  const trims = [0];
  for (let d = R * 0.5; d <= R * 3 + 1e-9; d += R * 0.5) trims.push(d);

  const { seq, flip } = plan;
  const lines = seq.map((idx, j) => oriented(idx, j, flip));
  const cutHead = new Array(seq.length).fill(0);
  const cutTail = new Array(seq.length).fill(0);
  const loopPts = new Array(seq.length).fill(null);
  let loops = 0;
  let kept = 0;
  let trimmedM = 0;

  for (let j = 1; j < seq.length; j += 1) {
    let best = null;
    for (const trim of trims) {
      const a = trimLine(lines[j - 1], cutHead[j - 1], trim);
      const b = trimLine(lines[j], trim, 0);
      if (!a || !b) continue;
      const E = frame.toXY(a[a.length - 1]);
      const S = frame.toXY(b[0]);
      const gap = Math.hypot(S[0] - E[0], S[1] - E[1]);
      const join = bestJoin(E, dirAt(a, true), S, dirAt(b, false), {
        radius: R,
        arcSpacing: arcSp,
        // วงกลับของแบบนี้กว้างขึ้นทุกรอบตามระยะข้าง จึงเผื่อตามระยะจริง
        maxLengthM: Math.max(40, gap * 3 + R * 4),
        okXY,
        costCap: best ? best.cost - trim * 2 : Infinity,
      });
      if (join) best = { trim, pts: join.points, cost: join.lengthM + trim * 2 };
    }
    if (!best) { kept += 1; continue; }
    cutTail[j - 1] = best.trim;
    cutHead[j] = best.trim;
    loopPts[j] = best.pts.map((q) => frame.toLatLng(q));
    trimmedM += best.trim * 2;
    loops += 1;
  }

  const out = [];
  const push = (q) => {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - q[0]) < 1e-12 && Math.abs(last[1] - q[1]) < 1e-12) return;
    out.push(q);
  };
  seq.forEach((idx, j) => {
    if (j > 0 && loopPts[j]) loopPts[j].forEach(push);
    const seg = trimLine(lines[j], cutHead[j], cutTail[j]) || lines[j];
    seg.forEach(push);
  });
  if (out.length < 4) return { waypoints: base, warnings: ['ประกอบเส้นทางไม่สำเร็จ'] };

  // รอยต่อที่วงไม่ลงยังเหลือมุมฉากอยู่ ปัดให้เท่าที่ปัดได้
  let finalPts = out;
  const rr = roundPivotCorners(out, {
    radius: R,
    minRadius: ctx.pageMinRadius != null ? ctx.pageMinRadius : R / 2,
    pivotAngleDeg: pivotDeg,
    wpRadius: ctx.wpRadius || 0.3,
    boundary: ctx.savedPolygon.length >= 3 ? [ctx.savedPolygon] : [],
    keepOut: [],
  });
  if (rr.points && rr.points.length >= out.length * 0.8) finalPts = rr.points;

  const nObs = (ctx.obstacles || []).length;
  if (nObs > 0) {
    warnings.push(`แบบนี้ไม่หลบสิ่งกีดขวาง — แปลงนี้มี ${nObs} ก้อน เส้นทางจะวิ่งทับ `
      + 'ใช้ได้เฉพาะพื้นที่โล่งเท่านั้น ถ้าต้องหลบก้อนให้เลือกแบบอื่น');
  }
  warnings.push(`ไถ ${seq.length} แถวจากกลางแปลงออกไปสองข้าง `
    + `· เลี้ยวไปทางเดียวกัน ${plan.right} จาก ${seq.length - 1} จุด`);
  warnings.push(`ตีวงกลับได้ ${loops} จุด`
    + (kept > 0 ? ` · อีก ${kept} จุดวงไม่พอดีกรอบพื้นที่ จึงคงรอยต่อเดิมไว้` : '')
    + (trimmedM > 0 ? ` · ถอยปลายแถวเข้ามารวม ${trimmedM.toFixed(0)} ม.` : ''));

  return { waypoints: finalPts, warnings, loops, rightTurns: plan.right };
}

// ---------------------------------------------------------------------------
// แบบที่ 9: ตีวงไถวนซ้ายเข้ากลาง
// ---------------------------------------------------------------------------

/**
 * เริ่มจากขอบนอกสุด วนซ้ายรอบแปลง แล้วบีบวงแคบเข้าหากลางแปลงเรื่อย ๆ
 *
 * รถไถเรียกท่านี้ว่า "ไถกลบร่องกลาง" (gathering)
 * -------------------------------------------
 * ตรงข้ามกับแบบ "วนกลางแปลงแบบรถไถ" ที่เริ่มกลางแล้วขยายออก
 * แบบนี้เริ่มริมนอกแล้วบีบเข้า วงจึงเล็กลงเรื่อย ๆ จนถึงแกนกลาง
 *
 *      ┌─────────────────┐
 *      │ ┌─────────────┐ │      วนซ้ายรอบขอบ
 *      │ │ ┌─────────┐ │ │      แล้วเลื่อนเข้าในทีละระยะห่างแถว
 *      │ │ │   ...   │ │ │
 *      │ │ └─────────┘ │ │
 *      │ └─────────────┘ │
 *      └─────────────────┘
 *
 * ทำไมถึงดีกับรถพ่วง
 * ----------------
 * ไม่มีการกลับตัว 180° เลยสักจุด มีแต่เลี้ยวซ้ายมุมป้าน ๆ ตามมุมของแปลง
 * พ่วงจึงไม่มีจังหวะที่ต้องพับ
 *
 * ต่างจากแบบ "วนก้นหอย" ที่มีอยู่เดิมยังไง
 * -------------------------------------
 *   · แบบก้นหอยเจาะสิ่งกีดขวางออกจากพื้นที่ก่อน วงจึงเว้าแหว่งตามก้อน
 *   · แบบนี้ไม่สนก้อนเลยตามที่ผู้ใช้กำหนด วงจึงเป็นรูปแปลงล้วน ๆ
 *   · แบบนี้บังคับทิศให้วนซ้ายเสมอ ไม่ปล่อยตามลำดับจุดที่ผู้ใช้วาดกรอบ
 *
 * ข้อจำกัด
 * -------
 * ใช้ได้เฉพาะพื้นที่โล่ง ถ้าแปลงมีก้อนจะเตือนไว้ให้เห็นชัด ๆ
 * และแกนกลางที่เล็กกว่าวงเลี้ยวของขบวนจะถูกปล่อยไว้ ไม่ฝืนวนต่อจนพ่วงพับ
 */
function plowSpiralRoute(ctx) {
  const warnings = [];
  const R = Math.max(0.1, Number(ctx.radius) || 0.1);

  // ไม่เจาะก้อนออกจากพื้นที่ — ต่างจากแบบก้นหอยตรงนี้จุดเดียว
  const base = toPoly(ctx.savedPolygon);
  const anchorRing = shrink(base, ctx.spacing / 2);
  if (!anchorRing) {
    return { waypoints: [], warnings: ['แปลงเล็กเกินกว่าจะวนเข้ากลางได้'] };
  }

  const frame = makeLocalFrame(ctx.savedPolygon[0]);

  /**
   * บังคับให้วงเรียงทวนเข็มนาฬิกา = วิ่งแล้วเลี้ยวซ้ายทุกมุม
   *
   * ลำดับจุดของวงที่ turf คืนมาขึ้นกับทิศที่ผู้ใช้วาดกรอบพื้นที่และผลของ
   * การหดรูป ไม่ได้การันตีทิศไหน  ถ้าไม่บังคับเอง แปลงที่วาดตามเข็มจะได้
   * เส้นทางที่เลี้ยวขวาตลอด ซึ่งไม่ตรงกับที่สั่ง
   */
  const asLeft = (pts) => {
    let twice = 0;
    for (let i = 0; i < pts.length; i += 1) {
      const a = frame.toXY(pts[i]);
      const b = frame.toXY(pts[(i + 1) % pts.length]);
      twice += a[0] * b[1] - b[0] * a[1];
    }
    // พื้นที่มีเครื่องหมายเป็นบวก = ทวนเข็มนาฬิกา = เลี้ยวซ้าย
    return twice >= 0 ? pts : [...pts].reverse();
  };

  // จุดยึดตะเข็บ = กลางด้านที่ยาวที่สุด แล้วเลื่อนไปตามขอบทีละวง
  // (ถ้าทุกวงตะเข็บจุดเดียวกัน การก้าวเข้าวงในจะเป็นการหักฉากสองครั้งติดกัน)
  const first = outerRing(anchorRing);
  let mid = first[0];
  let dir = [0, 0];
  let bestLen = -1;
  for (let i = 0; i < first.length; i += 1) {
    const a = first[i];
    const b = first[(i + 1) % first.length];
    const l = metres(a, b);
    if (l <= bestLen) continue;
    bestLen = l;
    mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const dy = (b[0] - a[0]) * 111320;
    const dx = (b[1] - a[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180);
    dir = [dy / l, dx / l];
  }
  const lead = Math.max(ctx.spacing, Math.min(4 * R, bestLen * 0.2));
  const mLat = 111320;
  const mLng = 111320 * Math.cos((mid[0] * Math.PI) / 180);

  /**
   * แกนกลางที่เล็กกว่าวงเลี้ยวของรถ ต้องหยุดก่อน
   *
   * วงในสุดจะเล็กลงจนรัศมีต่ำกว่าที่ขบวนเลี้ยวได้ แล้วพ่วงพับ
   * หยุดเมื่อพื้นที่ที่เหลือเล็กกว่าวงกลมรัศมี 3R แล้วบอกผู้ใช้ว่าเก็บไม่ถึง
   * ดีกว่าพาพ่วงไปพับ (เกณฑ์เดียวกับแบบก้นหอย ซึ่งวัดมาแล้วว่า 2R ยังไม่พอ)
   */
  const coreArea = Math.PI * (3 * R) ** 2;
  let pts = [];
  let laps = 0;
  let coreLeft = 0;
  for (let i = 0; i < 500; i += 1) {
    const r = shrink(base, (i + 0.5) * ctx.spacing);
    if (!r || turf.area(r) < ctx.spacing * ctx.spacing) break;
    if (turf.area(r) < coreArea) { coreLeft = turf.area(r); break; }
    const step = i * lead;
    const anchor = [mid[0] + (dir[0] * step) / mLat, mid[1] + (dir[1] * step) / mLng];
    pts = pts.concat(seamAt(asLeft(outerRing(r)), anchor));
    laps += 1;
  }
  if (pts.length < 3) return { waypoints: [], warnings: ['แปลงเล็กเกินกว่าจะวนเข้ากลางได้'] };

  // มุมของแปลงเป็นมุมแหลม ตัดด้วยส่วนโค้งรัศมีเดียวกับที่รถเลี้ยวได้
  const f = filletPath(pts, { radius: R });
  if (f.points && f.points.length >= 3) pts = f.points;

  /**
   * มุมที่ยังเหลือหลังตัดโค้ง ปัดให้เท่าที่ปัดได้
   *
   * ไม่ส่งก้อนเป็นเขตห้ามเข้า เพราะแบบนี้ไม่สนก้อนตามที่ผู้ใช้กำหนด
   * ถ้าส่งไปจะโดนปฏิเสธการปัดที่มุมซึ่งอยู่ใกล้ก้อน ทั้งที่เส้นทางวิ่งทับอยู่แล้ว
   */
  const rr = roundPivotCorners(pts, {
    radius: R,
    minRadius: ctx.pageMinRadius != null ? ctx.pageMinRadius : R / 2,
    pivotAngleDeg: ctx.pivotAngleDeg || 60,
    wpRadius: ctx.wpRadius || 0.3,
    boundary: ctx.savedPolygon.length >= 3 ? [ctx.savedPolygon] : [],
    keepOut: [],
  });
  if (rr.points && rr.points.length >= pts.length * 0.8) pts = rr.points;

  const nObs = (ctx.obstacles || []).length;
  if (nObs > 0) {
    warnings.push(`แบบนี้ไม่หลบสิ่งกีดขวาง — แปลงนี้มี ${nObs} ก้อน เส้นทางจะวิ่งทับ `
      + 'ใช้ได้เฉพาะพื้นที่โล่งเท่านั้น ถ้าต้องหลบก้อนให้เลือกแบบอื่น');
  }
  warnings.push(`วนซ้ายจากขอบเข้ากลาง ${laps} รอบ · ไม่มีการกลับตัว 180° เลย`);
  if (laps < 2) warnings.push('แปลงนี้วนได้แค่รอบเดียว อาจเก็บไม่ทั่ว');
  if (coreLeft > 0) {
    warnings.push(
      `เหลือแกนกลาง ${coreLeft.toFixed(0)} ตร.ม. ที่ไม่ได้เก็บ — `
      + `เล็กกว่าวงเลี้ยวของขบวน (รัศมี ${R.toFixed(2)} ม.) ถ้าวนต่อพ่วงจะพับ`
    );
  }
  return { waypoints: pts, warnings, laps, coreLeftM2: coreLeft };
}

// ---------------------------------------------------------------------------
// แบบที่ 10: สลับครึ่งแปลงแบบสปริง
// ---------------------------------------------------------------------------

/**
 * จับคู่แถวฝั่งซ้ายกับแถวฝั่งขวา แล้ววิ่งสลับกันไปมา
 *
 * รูปร่างที่ได้
 * -----------
 * แถวที่ 0 คู่กับแถวกลาง แถวที่ 1 คู่กับแถวถัดจากกลาง ไล่ไปเรื่อย ๆ
 * แต่ละคู่จึงเป็นวงยาววงหนึ่ง และวงถัดไปเลื่อนไปทีละหนึ่งระยะห่างแถว
 * มองรวม ๆ เหมือนขดสปริงที่คลี่ออกมา
 *
 *      ┌──┬──┬──┬──┐        คู่ที่ 1 = แถว 0 กับแถว 4
 *      │  │  │  │  │        คู่ที่ 2 = แถว 1 กับแถว 5
 *      │  │  │  │  │        คู่ที่ 3 = แถว 2 กับแถว 6
 *      │  │  │  │  │        ...วงซ้อนเหลื่อมกันไปทีละแถว
 *      └──┴──┴──┴──┘
 *
 * ทำไมถึงดีกับรถพ่วง
 * ----------------
 * ทุกครั้งที่กลับตัว ระยะข้างเท่ากับ "ครึ่งความกว้างของแปลง" ไม่ใช่แค่
 * ระยะห่างแถว  วงกลับจึงกลายเป็นโค้งกว้าง ๆ ที่กินหัวแปลงแค่ประมาณรัศมีเดียว
 * (เลี้ยว 90° · วิ่งตรงข้ามหัวแปลง · เลี้ยว 90° อีกที)
 *
 *      แถวขนานธรรมดา  ระยะข้าง 2 ม.  กับรัศมี 3.13 ม. -> กลับตัวไม่ได้
 *      แบบข้ามแถว     ระยะข้าง 4 ม.                    -> ยังไม่พอ
 *      แบบสปริง       ระยะข้าง ~35 ม.                   -> เหลือเฟือ
 *
 * ข้อแลกเปลี่ยน
 * -----------
 * ต้องวิ่งข้ามหัวแปลงทุกครั้งที่กลับตัว ระยะทางรวมจึงยาวกว่าแถวขนาน
 * แลกกับการไม่มีมุมแคบเลยสักจุด
 *
 * แบบนี้ยังหลบสิ่งกีดขวางตามปกติ (ต่างจากสองแบบรถไถที่ผู้ใช้สั่งให้ไม่สน)
 */
function springRoute(ctx) {
  const warnings = [];
  const R = Math.max(0.1, Number(ctx.radius) || 0.1);
  const pivotDeg = ctx.pivotAngleDeg || 60;

  let base;
  try {
    base = generatePath({
      savedPolygon: ctx.savedPolygon,
      savedLine: [],
      obstacles: ctx.obstacles,
      sweepSpacing: ctx.spacing,
      sweepAngle: ctx.angle,
      sweepDirection: ctx.direction,
      sweepStartH: ctx.startH,
      sweepStartV: ctx.startV,
      obstacleClearance: ctx.clearance,
      turnRadius: 0,
      cornerRadius: 0,
      pivotAngleDeg: pivotDeg,
      wpRadius: ctx.wpRadius || 0.3,
    }).waypoints;
  } catch (e) {
    return { waypoints: [], warnings: [`สร้างแถวตั้งต้นไม่ได้: ${e.message}`] };
  }
  if (!base || base.length < 4) {
    return { waypoints: base || [], warnings: ['แปลงเล็กเกินกว่าจะวางแถวได้'] };
  }

  const frame = makeLocalFrame(base[0]);
  const { segs } = splitRows(base, frame, { pivotDeg, minRowM: 0 });
  if (segs.length < 4) {
    return {
      waypoints: base,
      warnings: ['แปลงนี้วางได้ไม่ถึงสี่แถว จึงไม่มีอะไรให้จับคู่สลับครึ่งแปลง'],
    };
  }

  const { trimLine, dirAt } = makeTrimmer(frame);
  const rowDir = (pts) => {
    const a = frame.toXY(pts[0]);
    const b = frame.toXY(pts[pts.length - 1]);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  };

  /**
   * รวมทอดที่เป็นแถวเดียวกันเข้าด้วยกันก่อนจับคู่
   *
   * แปลงที่มีก้อนจะมีทางอ้อมรอบก้อนคาอยู่กลางแถว ตัวตัดแถวมองว่าเป็นมุมหัก
   * เลยตัดแถวเดียวออกเป็นสองสามท่อน  ถ้าเอาท่อนพวกนี้ไปจับคู่ตามลำดับเลย
   * คู่จะเพี้ยนหมด แล้วทางเชื่อมวิ่งผ่ากลางแปลงเฉียดก้อน
   *      (วัดครั้งแรก: แปลง 110x70 ก้อนกลาง — ขบวนเฉียดก้อน 318 ม.)
   *
   * ทอดที่ยังวิ่งไปทางเดิมคือส่วนหนึ่งของแถวเดียวกัน ต่อกลับเข้าด้วยกัน
   * เริ่มแถวใหม่เมื่อทิศกลับหัวเท่านั้น
   */
  let ref = rowDir(segs[0].pts);
  let bestLen = segs[0].lenM;
  segs.forEach((sg) => {
    if (sg.lenM > bestLen) { bestLen = sg.lenM; ref = rowDir(sg.pts); }
  });
  const side = (pts) => {
    const d = rowDir(pts);
    const v = d[0] * ref[0] + d[1] * ref[1];
    return Math.abs(v) < 0.5 ? 0 : Math.sign(v);
  };

  /**
   * ทอดที่ไม่ได้วิ่งตามแนวแถว มีสองแบบที่ต้องแยกให้ออก
   *
   *   · ขาอ้อมก้อนกลางแถว — ทอดถัดไปยังวิ่งทางเดิม จึงเป็นส่วนของแถวเดียวกัน
   *   · ขาคืบข้ามหัวแปลง  — ทอดถัดไปวิ่งสวนทาง จึงเป็นรอยต่อระหว่างแถว
   *
   * แบบแรกต้องรวมกลับเข้าแถว แบบหลังทิ้งไปได้เลย เพราะเราสร้างทางเชื่อมใหม่เอง
   * แยกด้วยการมองทอดถัดไปที่มีทิศชัดเจน ไม่ใช่ดูแค่ตัวมันเอง
   */
  const merged = [];
  let cur = null;
  let curSide = 0;
  for (let i = 0; i < segs.length; i += 1) {
    const sd = side(segs[i].pts);
    if (sd === 0) {
      let k = i + 1;
      while (k < segs.length && side(segs[k].pts) === 0) k += 1;
      const nxt = k < segs.length ? side(segs[k].pts) : 0;
      if (cur && nxt === curSide) cur = cur.concat(segs[i].pts.slice(1));
      continue;
    }
    if (cur && sd === curSide) {
      cur = cur.concat(segs[i].pts.slice(1));
      continue;
    }
    if (cur) merged.push(cur);
    cur = segs[i].pts.slice();
    curSide = sd;
  }
  if (cur) merged.push(cur);

  const minRow = Math.max(3, ctx.spacing * 1.5);
  const rows = merged.filter((pts) => {
    let L = 0;
    for (let i = 1; i < pts.length; i += 1) {
      const a = frame.toXY(pts[i - 1]);
      const b = frame.toXY(pts[i]);
      L += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    return L >= minRow;
  });
  if (rows.length < 4) {
    return {
      waypoints: base,
      warnings: ['แปลงนี้วางได้ไม่ถึงสี่แถว จึงไม่มีอะไรให้จับคู่สลับครึ่งแปลง'],
    };
  }

  // หันทุกแถวไปทางเดียวกันก่อน แล้วค่อยกำหนดทิศตามตำแหน่งในลำดับที่วิ่ง
  const lane = rows.map((pts) => {
    const d = rowDir(pts);
    return d[0] * ref[0] + d[1] * ref[1] < 0 ? [...pts].reverse() : pts;
  });

  /**
   * ลำดับที่วิ่ง: แถวฝั่งซ้ายสลับกับแถวฝั่งขวา
   *
   *      0 · m · 1 · m+1 · 2 · m+2 · ...   เมื่อ m = ครึ่งจำนวนแถว
   *
   * แถวที่เกินมาตอนจำนวนแถวเป็นเลขคี่ ถูกต่อท้ายไปตามลำดับ
   */
  const n = lane.length;
  const m = Math.ceil(n / 2);
  const seq = [];
  for (let i = 0; i < m; i += 1) {
    seq.push(i);
    if (i + m < n) seq.push(i + m);
  }

  // สลับทิศทุกแถว เพื่อให้ปลายแถวก่อนหน้าไปจ่อหัวแถวถัดไปเสมอ
  const lines = seq.map((idx, j) => (j % 2 === 0 ? lane[idx] : [...lane[idx]].reverse()));

  const { okXY } = makeAreaGuard(frame, ctx.savedPolygon, ctx.obstacles, ctx.clearance);
  const arcSp = Math.max(0.8, R / 3);
  const trims = [0];
  for (let d = R * 0.5; d <= R * 3 + 1e-9; d += R * 0.5) trims.push(d);

  const cutHead = new Array(seq.length).fill(0);
  const cutTail = new Array(seq.length).fill(0);
  const loopPts = new Array(seq.length).fill(null);
  let loops = 0;
  let kept = 0;
  let trimmedM = 0;
  let widest = 0;
  let narrowest = Infinity;

  for (let j = 1; j < seq.length; j += 1) {
    let best = null;
    let gap0 = 0;
    for (const trim of trims) {
      const a = trimLine(lines[j - 1], cutHead[j - 1], trim);
      const b = trimLine(lines[j], trim, 0);
      if (!a || !b) continue;
      const E = frame.toXY(a[a.length - 1]);
      const S = frame.toXY(b[0]);
      const gap = Math.hypot(S[0] - E[0], S[1] - E[1]);
      if (trim === 0) gap0 = gap;      // ระยะข้างจริงของรอยต่อนี้ ก่อนถอยปลายแถว
      if (gap > widest) widest = gap;
      const join = bestJoin(E, dirAt(a, true), S, dirAt(b, false), {
        radius: R,
        arcSpacing: arcSp,
        /**
         * วงกลับของแบบนี้กว้างเท่าครึ่งแปลง ต้องเผื่อความยาวตามระยะจริง
         * ไม่งั้นทางเลือกที่ถูกต้อง (เลี้ยว 90° · ตรง · เลี้ยว 90°) จะถูกตัดทิ้ง
         */
        maxLengthM: Math.max(40, gap * 2.5 + R * 6),
        okXY,
        costCap: best ? best.cost - trim * 2 : Infinity,
      });
      if (join) best = { trim, pts: join.points, cost: join.lengthM + trim * 2 };
    }
    if (gap0 < narrowest) narrowest = gap0;
    if (!best) { kept += 1; continue; }
    cutTail[j - 1] = best.trim;
    cutHead[j] = best.trim;
    loopPts[j] = best.pts.map((q) => frame.toLatLng(q));
    trimmedM += best.trim * 2;
    loops += 1;
  }

  const out = [];
  const push = (q) => {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - q[0]) < 1e-12 && Math.abs(last[1] - q[1]) < 1e-12) return;
    out.push(q);
  };
  seq.forEach((idx, j) => {
    if (j > 0 && loopPts[j]) loopPts[j].forEach(push);
    const seg = trimLine(lines[j], cutHead[j], cutTail[j]) || lines[j];
    seg.forEach(push);
  });
  if (out.length < 4) return { waypoints: base, warnings: ['ประกอบเส้นทางไม่สำเร็จ'] };

  // รอยต่อที่วงไม่ลงยังเหลือมุมฉากอยู่ ปัดให้เท่าที่ปัดได้
  /**
   * ปัดมุมที่เหลือ โดยกันไม่ให้ส่วนโค้งกินเข้าเขตระยะเผื่อรอบก้อน
   *
   * ถ้าส่งก้อนดิบ ๆ เป็นเขตห้ามเข้า ส่วนโค้งจะตัดมุมเข้าไปได้ถึงขอบก้อนพอดี
   * ซึ่งกินระยะเผื่อจนหมด (วัดแล้ว: เส้นทางขยับเข้าใกล้ก้อนจาก 11.25 เหลือ
   * 10.68 ม. ทั้งที่เขตเผื่ออยู่ที่ 11.50 ม.)  จึงส่งก้อนที่ขยายระยะเผื่อแล้ว
   */
  const keepOut = [];
  (ctx.obstacles || []).forEach((o) => {
    const pts = o && o.points ? o.points : o;
    if (!pts || pts.length < 3) return;
    let r = pts;
    try {
      const rg = pts.map((q) => [q[1], q[0]]);
      rg.push(rg[0]);
      const b = turf.buffer(turf.polygon([rg]), ctx.clearance, { units: 'meters' });
      const g = b && (b.geometry || b);
      if (g && g.type === 'Polygon') r = g.coordinates[0].map((c) => [c[1], c[0]]);
      else if (g && g.type === 'MultiPolygon') r = g.coordinates[0][0].map((c) => [c[1], c[0]]);
    } catch (e) { /* ใช้รูปเดิมถ้าขยายไม่ได้ */ }
    keepOut.push(r);
  });

  let finalPts = out;
  const rr = roundPivotCorners(out, {
    radius: R,
    minRadius: ctx.pageMinRadius != null ? ctx.pageMinRadius : R / 2,
    pivotAngleDeg: pivotDeg,
    wpRadius: ctx.wpRadius || 0.3,
    boundary: ctx.savedPolygon.length >= 3 ? [ctx.savedPolygon] : [],
    keepOut,
  });
  if (rr.points && rr.points.length >= out.length * 0.8) finalPts = rr.points;

  warnings.push(`จับคู่แถวซ้ายกับแถวขวาได้ ${seq.length} แถว `
    + `· ระยะข้างตอนกลับตัว ${narrowest.toFixed(0)}-${widest.toFixed(0)} ม. `
    + `(แถวขนานธรรมดาได้แค่ ${ctx.spacing.toFixed(1)} ม.)`);
  warnings.push(`ตีวงกลับได้ ${loops} จุด`
    + (kept > 0 ? ` · อีก ${kept} จุดวงไม่พอดีกรอบพื้นที่ จึงคงรอยต่อเดิมไว้` : '')
    + (trimmedM > 0 ? ` · ถอยปลายแถวเข้ามารวม ${trimmedM.toFixed(0)} ม.` : ''));
  warnings.push('ต้องวิ่งข้ามหัวแปลงทุกครั้งที่กลับตัว ระยะทางรวมจึงยาวกว่าแถวขนาน '
    + 'แลกกับการไม่มีมุมแคบเลย');

  /**
   * แปลงที่มีก้อน ต้องบอกตรง ๆ ว่าขบวนเฉียดก้อนแค่ไหน
   *
   * แถวยังเดินอ้อมก้อนตามปกติ แต่ทางอ้อมของเส้นทางตั้งต้นแนบเขตระยะเผื่อ
   * พอดี ๆ อยู่แล้ว พอขบวนพ่วงกินวงเข้าด้านในตอนเลี้ยว ตัวพ่วงจึงเฉียดก้อน
   *      แปลง 110x70 ก้อนกลาง — แถวขนาน 8 ม. · แบบสปริง 58 ม.
   *
   * นี่เป็นข้อจำกัดจริงของแบบนี้ ไม่ใช่ของที่ซ่อนได้ จึงวัดแล้วบอกไปเลย
   * พร้อมชี้ทางเลือกที่ทำได้ดีกว่าในแปลงแบบนั้น
   */
  if (ctx.geo && (ctx.obstacles || []).length > 0) {
    try {
      const c = checkTrainCollisions(finalPts, ctx.geo, {
        obstacles: ctx.obstacles, step: 0.5,
      });
      const m = c.obstacleHits * 0.5;
      /**
       * บอกเป็น "อย่างน้อย" เพราะวัดจากเส้นทางก่อนย่อจุด
       *
       * ตอนส่งขึ้นรถ เส้นทางจะถูกย่อจุดก่อน ซึ่งทำให้ทางอ้อมรอบก้อนตรงขึ้น
       * แล้วเฉียดมากกว่าที่วัดตรงนี้ (แปลง 110x70 ก้อนกลาง: 6 ม. -> 56 ม.)
       * จึงไม่ยกตัวเลขนี้ขึ้นมาเป็นค่าที่แน่นอน
       */
      if (m > 2) {
        warnings.push(`ระวัง — แปลงนี้มีก้อน ขบวนพ่วงจะเฉียดเขตระยะเผื่ออย่างน้อย ${m.toFixed(0)} ม. `
          + '(หลังย่อจุดตอนส่งขึ้นรถจะมากกว่านี้) เพราะทางอ้อมรอบก้อนแนบเขตเผื่อพอดีอยู่แล้ว '
          + 'แล้วพ่วงยังกินวงเข้าด้านในอีก — แบบนี้เหมาะกับพื้นที่โล่ง '
          + 'ถ้าแปลงมีก้อนเยอะ "ตีวงกว้าง" ทำได้ดีกว่า');
      }
    } catch (e) { /* วัดไม่ได้ก็ไม่ต้องเตือน */ }
  }

  return {
    waypoints: finalPts,
    warnings,
    loops,
    widestTurnM: widest,
    narrowestTurnM: Number.isFinite(narrowest) ? narrowest : 0,
  };
}

export const ROUTE_PATTERNS = [
  {
    id: 'rows',
    name: 'แถวขนาน + หัวแปลง',
    short: 'แถวขนาน',
    blurb: 'กวาดเป็นแถวเหมือนเดิม แต่กันแถบหัวแปลงไว้ตีวงกลับ แล้วต่อแถวด้วยส่วนโค้ง',
    good: 'แปลงยาว ๆ โล่ง ๆ — เก็บเร็วที่สุด',
    build: (ctx) => rowsRoute(ctx, 'adjacent'),
  },
  {
    id: 'skiprow',
    name: 'แถวขนานแบบข้ามแถว',
    short: 'ข้ามแถว',
    blurb: 'เดินข้ามแถวก่อน แล้ววนกลับมาเก็บแถวที่เว้นไว้ ระยะข้างตอนกลับตัวจึงกว้างขึ้นเป็นเท่าตัว',
    good: 'แถวถี่กว่ารัศมีวงเลี้ยว — วงกลมกว่า ไม่ต้องหักศอก (มีพ่วงยิ่งพับน้อย)',
    build: (ctx) => rowsRoute(ctx, 'skip'),
  },
  {
    id: 'spiral',
    name: 'วนก้นหอยจากขอบเข้ากลาง',
    short: 'ก้นหอย',
    blurb: 'วนรอบขอบเข้ามาเรื่อย ๆ จนถึงกลางแปลง ไม่มีการกลับตัว 180° เลยสักจุด',
    good: 'แปลงจัตุรัสหรือกลม ๆ — เลี้ยวนุ่มตลอดทาง (มีพ่วงแทบไม่ต้องพับ)',
    build: spiralRoute,
  },
  {
    id: 'corners',
    name: 'ใช้เส้นทางเดิม ปัดแค่หัวมุม',
    short: 'ปัดหัวมุม',
    blurb: 'ไม่วางเส้นทางใหม่เลย ใช้ผลจากปุ่มคำนวณเส้นทางแล้วปัดหัวมุมให้มน',
    good: 'ระยะห่างเส้นกว้างกว่าสองเท่าของรัศมี — ได้เส้นทางสั้นที่สุด',
    // ปัดมุมเสร็จในตัวแล้ว ห้ามให้ตัวปัดมุมร่วมมาทำซ้ำ
    selfRounded: true,
    /**
     * สัญญาของแบบนี้คือ "เส้นทางเดียวกับปุ่มคำนวณเป๊ะ ๆ เปลี่ยนแค่หัวมุม"
     * จึงไม่ให้ตัวซ่อมจุดหยุดหมุนมาแก้ต่อ (ใช้แบบตีวงกว้างถ้าอยากได้ตัวซ่อม)
     */
    keepExact: true,
    build: cornerOnlyRoute,
  },
  {
    id: 'cells',
    name: 'แบ่งเซลล์ย่อย',
    short: 'แบ่งเซลล์',
    blurb: 'ตัดแปลงเป็นเซลล์ที่ไม่มีก้อนขวางแถว แล้วกวาดทีละเซลล์จนจบก่อนย้าย',
    /**
     * บอกตามที่วัดได้จริง ไม่ใช่ตามทฤษฎี
     *
     * ทฤษฎีบอกว่าแบ่งเซลล์แล้วจะไม่มีแถวขาด จึงไม่ต้องวกกลับ แต่วัดจริงแล้ว
     * ชนะเฉพาะแปลงที่มีก้อนใหญ่ยาวขวาง (หยุดหมุน 0 · สั้นกว่าแถวขนาน 666 ม.)
     * ส่วนแปลงที่ก้อนเยอะ ๆ ขอบเซลล์จะเป็นส่วนโค้งตามวงระยะเผื่อ ปลายแถวเลย
     * ไปจ่ออยู่บนโค้งซึ่งไม่มีที่ตีวง แล้วกลับแพ้แถวขนาน (35 ต่อ 19 มุม)
     */
    good: 'ก้อนใหญ่ยาวขวางแปลง — เดินสั้นกว่าและไม่ต้องวกกลับ',
    build: cellRoute,
    // ปัดหัวมุมในแต่ละเซลล์มาแล้ว ห้ามปัดซ้ำ
    selfRounded: true,
  },
  {
    id: 'loopturn',
    name: 'ใช้เส้นทางเดิม ตีวงกลับกว้าง',
    short: 'ตีวงกว้าง',
    blurb: 'แนวแถวเดิมทุกอย่าง แต่หัวแถวเปลี่ยนเป็นวงบานออกเลยปลายแถวแล้ววนกลับ',
    good: 'แถวถี่กว่าสองเท่าของรัศมีวงเลี้ยว — ปัดมุมไม่ได้แต่ตีวงได้',
    build: loopTurnRoute,
    // จัดการหัวแถวเองแล้ว ห้ามให้ตัวปัดมุมร่วมมาแตะซ้ำ
    selfRounded: true,
  },
  {
    id: 'plow',
    name: 'วนกลางแปลงแบบรถไถ',
    short: 'แบบรถไถ',
    blurb: 'เริ่มไถผ่ากลางแปลง สุดแถวเลี้ยวไปทางเดียวกันเป็นวงกว้าง แล้วขยายออกทีละแถว',
    good: 'พื้นที่โล่ง ไม่มีสิ่งกีดขวาง — เลี้ยวทางเดียวตลอด วงกว้างขึ้นทุกรอบ',
    build: plowRoute,
    // วางแถวโดยไม่ดูสิ่งกีดขวางเลย (ส่ง obstacles: [] เข้าตัวกวาด)
    openFieldOnly: true,
    // จัดการหัวแถวเองแล้ว ห้ามให้ตัวปัดมุมร่วมมาแตะซ้ำ
    selfRounded: true,
  },
  {
    id: 'plowin',
    name: 'ตีวงไถวนซ้ายเข้ากลาง',
    short: 'ไถวนซ้าย',
    blurb: 'เริ่มจากขอบนอกสุด วิ่งวนซ้ายรอบแปลง แล้วบีบวงแคบเข้าหากลางแปลงเรื่อย ๆ',
    good: 'พื้นที่โล่ง ไม่มีสิ่งกีดขวาง — เลี้ยวซ้ายทางเดียวตลอด ไม่มีการกลับตัวเลย',
    build: plowSpiralRoute,
    // วางแถวโดยไม่ดูสิ่งกีดขวางเลย (ส่ง obstacles: [] เข้าตัวกวาด)
    openFieldOnly: true,
    // ตัดโค้งมุมแปลงและปัดมุมมาเองแล้ว ห้ามให้ตัวปัดมุมร่วมมาแตะซ้ำ
    selfRounded: true,
  },
  {
    id: 'spring',
    name: 'สลับครึ่งแปลงแบบสปริง',
    short: 'แบบสปริง',
    blurb: 'จับคู่แถวฝั่งซ้ายกับแถวฝั่งขวา วิ่งสลับกันไปมา วงซ้อนเหลื่อมกันเหมือนขดสปริง',
    good: 'แถวถี่กว่ารัศมีวงเลี้ยวมาก ๆ — ระยะข้างตอนกลับตัวกว้างเท่าครึ่งแปลง',
    build: springRoute,
    // วางแถวโดยไม่ดูสิ่งกีดขวางเลย (ส่ง obstacles: [] เข้าตัวกวาด)
    openFieldOnly: true,
    // จัดการหัวแถวเองแล้ว ห้ามให้ตัวปัดมุมร่วมมาแตะซ้ำ
    selfRounded: true,
  },
  {
    id: 'autoangle',
    name: 'แถวขนาน เลือกองศาอัตโนมัติ',
    short: 'เลือกองศา',
    blurb: 'ลองกวาดทุกองศาทีละ 15° แล้วเลือกอันที่ต้องกลับหัวแถวน้อยที่สุด',
    good: 'แปลงเบี้ยวหรือเอียง — ได้แถวยาวขึ้น กลับตัวน้อยลง',
    build: autoAngleRoute,
  },
];

/**
 * ขั้นสุดท้ายร่วมของทุกแบบ — ใส่ส่วนโค้งด้วยรัศมีที่ขบวนเลี้ยวได้จริง
 *
 * ทุกแบบวางวงกลับหัวแถวไว้เรียบร้อยแล้ว แต่ยังเหลือมุมที่เกิดจากรอยต่ออื่น
 * เช่นตอนข้ามไปเก็บแถวกลุ่มถัดไป ซึ่งเป็นการต่อตรงที่หักแรง
 *
 * วัดกับสี่เหลี่ยม 110x70 ระยะห่าง 2 ม.
 *      แบบข้ามแถว  มุมพับ 110° -> 61° · ระยะที่พ่วงพับ 54 -> 0 ม.
 *
 * ใช้รัศมีของขบวนเป็นเกณฑ์ และตรวจทุกส่วนโค้งว่าไม่ล้ำขอบเขตและไม่กินเข้าก้อน
 * มุมที่ไม่มีที่พอจะถูกข้ามไป ไม่ฝืนปัดด้วยรัศมีเล็กกว่าที่พ่วงรับได้
 */
function fitTrainRadius(waypoints, ctx) {
  if (!waypoints || waypoints.length < 3) return waypoints;
  try {
    const r = roundPivotCorners(waypoints, {
      radius: ctx.radius,
      // ยอมให้เล็กลงได้บ้าง เพราะโค้งสั้น ๆ ที่รัศมีนี้ยังดีกว่าหักเป็นมุม
      minRadius: ctx.radius * 0.6,
      pivotAngleDeg: ctx.pivotAngleDeg || 60,
      wpRadius: ctx.wpRadius || 0.3,
      boundary: ctx.savedPolygon.length >= 3 ? [ctx.savedPolygon] : [],
      keepOut: (ctx.obstacles || []).map((o) => (o && o.points ? o.points : o))
        .filter((o) => o && o.length >= 3),
    });
    return r.points && r.points.length >= 3 ? r.points : waypoints;
  } catch (e) {
    return waypoints;
  }
}

/**
 * ขั้นสุดท้าย: ซ่อมจุดที่รถยังต้องหยุดหมุนอยู่กับที่ (pivotRepair.js)
 *
 * วัดกับแปลงจริง 5 แปลง ทุกแบบรวมกัน (ตัวจำลองวิ่งตามจุดที่ส่งขึ้นรถจริง)
 *      หยุดหมุน 504 -> 144 ครั้ง · หมุนแล้วพ่วงชนตัวรถ 450 -> 131 ครั้ง
 *      (ไม่นับแบบปัดหัวมุมซึ่งไม่ซ่อม เพราะต้องเหมือนปุ่มคำนวณเป๊ะ ๆ)
 *      ตัดผ่านก้อนไม่เพิ่มแม้แต่ช่วงเดียว
 *
 * ปิดได้ด้วย ctx.repairPivots = false (เพื่อเทียบกับของเดิม หรือถ้าหน้างานไม่ชอบผล)
 * ซ่อมแล้วไม่ดีขึ้นจริง ตัวซ่อมคืนเส้นเดิมเอง จึงไม่มีทางแย่กว่าไม่ซ่อม
 */
function withPivotRepair(r, ctx) {
  if (ctx.repairPivots === false || !r.waypoints || r.waypoints.length < 3) return r;
  try {
    const rep = repairPivots(r.waypoints, {
      polygon: ctx.savedPolygon,
      obstacles: ctx.obstacles,
      clearance: ctx.clearance,
      radius: ctx.radius,
      nav: ctx.nav || undefined,
      geo: ctx.geo || null,
    });
    const repair = {
      repaired: rep.repaired, before: rep.before, after: rep.after,
      skippedM: rep.skippedM, addedM: rep.addedM,
    };
    return rep.repaired > 0 ? { ...r, waypoints: rep.points, repair } : { ...r, repair };
  } catch (e) {
    return r;
  }
}

/** สร้างเส้นทางตามรูปแบบที่เลือก */
export function buildRoute(id, ctx) {
  const pattern = ROUTE_PATTERNS.find((p) => p.id === id);
  if (!pattern) return { waypoints: [], warnings: [`ไม่รู้จักรูปแบบ "${id}"`] };
  try {
    const r = pattern.build(ctx);
    /**
     * แบบ "ปัดหัวมุม" ปัดมาแล้วในตัว จึงห้ามปัดซ้ำ
     *
     * ทั้งสัญญาของมันคือ "ได้เส้นทางเดียวกับปุ่มคำนวณเป๊ะ ๆ เปลี่ยนแค่หัวมุม"
     * ถ้าเอามาผ่านตัวปัดมุมร่วมอีกรอบ จะได้จุดเพิ่มและรูปโค้งเปลี่ยนไป
     * (วัดแล้ว: ปุ่มคำนวณได้ 94 จุด แต่ผ่านสองรอบได้ 154 จุด — คนละเส้นทาง)
     */
    const shaped = pattern.selfRounded ? r : { ...r, waypoints: fitTrainRadius(r.waypoints, ctx) };
    const out = pattern.keepExact ? shaped : withPivotRepair(shaped, ctx);
    /**
     * แบบที่วางแถวโดยไม่ดูก้อน ต้องบอกให้รู้เมื่อแปลงนี้มีก้อนจริง
     *
     * คำว่า "เหมาะกับพื้นที่โล่ง" ในคำอธิบายของการ์ดเป็นข้อความทั่วไป
     * ไม่ได้ผูกกับแปลงที่ผู้ใช้วาดอยู่จริง  คนที่แปลงมีก้อนจึงอ่านผ่านได้ง่าย
     * วัดกับแปลงจริง 8 แปลง: แบบรถไถตัดผ่านก้อนรวม 878 ช่วง · ไถวนซ้าย 427 ช่วง
     */
    if (pattern.openFieldOnly && (ctx.obstacles || []).length > 0) {
      out.warnings = [
        `แบบนี้วางแถวโดยไม่หลบสิ่งกีดขวาง แต่แปลงนี้มีก้อนอยู่ ${(ctx.obstacles || []).length} ก้อน `
        + '— เส้นทางจะลากผ่านก้อนตรง ๆ  ใช้แบบที่หลบก้อนได้แทน (แถวขนาน · ก้นหอย · ตีวงกว้าง · แบ่งเซลล์)',
        ...(out.warnings || []),
      ];
    }
    return out;
  } catch (e) {
    return { waypoints: [], warnings: [`สร้างไม่สำเร็จ: ${e.message}`] };
  }
}

export default { ROUTE_PATTERNS, buildRoute };
