// ==========================================
// หัวแปลง — กันที่ไว้ตีวงตั้งแต่ตอนวางแถว
// ==========================================
//
// ทำไมต้องมีไฟล์นี้
// ---------------
// ก่อนหน้านี้เราวางแถวให้ยาวจนชนขอบเขต แล้วค่อยพยายาม "ลบมุมแหลม" ทีหลัง
// ซึ่งไม่เคยได้ผล เพราะพอถึงตอนนั้นมันไม่เหลือที่ให้ตีวงแล้ว
//
// โปรแกรมที่ใช้งานจริงไม่มีใครทำแบบนั้น
//
//   · QGroundControl (Survey) มีค่า "Turnaround distance" — ต่อแถวยาวออกไป
//     นอกพื้นที่สำรวจ ให้โดรนตีวงข้างนอก
//   · AgOpenGPS ถามผู้ใช้แค่ "รัศมีที่เลี้ยวได้สบาย ๆ โดยเครื่องไม่พับ"
//     แล้วกันแถบ headland ที่หัวแปลงไว้ตีวงให้เอง
//   · งานวิจัยการเลี้ยวหัวแปลงเลือกรูปแบบวงกลับให้ตามระยะห่างแถว
//     ห่าง ≥ 2R ใช้ครึ่งวงกลม · แคบกว่านั้นใช้วงหลอดไฟ (บานออกก่อนแล้ววน)
//
// จุดร่วมคือ "กันที่ไว้ก่อน" ไม่ใช่ "แก้มุมทีหลัง" ไฟล์นี้ทำตามนั้น
//
// วิธีทำงาน
// --------
//   1. คำนวณว่าต้องใช้ที่ลึกเท่าไรถึงจะตีวงกลับได้ (turnRoom)
//   2. หดขอบเขตเข้ามาเท่านั้น เอาไว้วางแถว — ที่เหลือรอบนอกคือหัวแปลง
//   3. เก็บหัวแปลงด้วยการวิ่งวนรอบขอบเป็นชั้น ๆ (ตัดมุมด้วยส่วนโค้ง)
//   4. แถวข้างในต่อกันด้วยวงกลับที่วางในหัวแปลง จึงไม่มีมุมแหลมเหลือ

import { filletPath } from './arcPath.js';
import { makeLocalFrame } from './geo.js';
import { uTurn } from './rowPath.js';

/** เผื่อไว้อีกนิดกันปัดเศษ และกันไม่ให้ส่วนโค้งแนบขอบเขตเป๊ะ ๆ */
const MARGIN_M = 0.5;

/**
 * ต้องกันที่ลึกเท่าไรถึงจะกลับตัวจากแถวหนึ่งไปอีกแถวได้
 *
 * เรขาคณิตเดียวกับ uTurn: รัศมีที่ใช้จริงคือ R = max(R ที่รถทำได้, d/2)
 * แล้ววงกลับกินที่ไปข้างหน้า 2R·sin φ + R  โดย φ = acos(d / 2R)
 *
 * ทำไมต้องบวก R ด้วย
 * -----------------
 * ส่วนโค้งท่อนที่สองกวาด 180° + φ รอบจุดศูนย์กลางที่อยู่ห่างออกไป R
 * จุดที่ไกลที่สุดของวงจึงเลยจุดศูนย์กลางนั้นไปอีก R เสมอ
 *
 * เคยคิดแค่ 2R·sin φ แล้ววัดจริงกับ uTurn ทุกระยะห่างตั้งแต่ 1 ถึง 20 ม.
 * พบว่าขาดไป R พอดีทุกกรณี ผลคือหัวแปลงตื้นกว่าที่ต้องใช้ แล้วส่วนโค้ง
 * โผล่ออกนอกขอบเขตที่ผู้ใช้วาด (วัดได้ 1.0 ม. แบบเรียงแถว · 3.9 ม. แบบข้ามแถว)
 *
 * สังเกตว่าแม้แถวห่างพอจะเลี้ยวครึ่งวงกลม (d ≥ 2R, φ = 0) ก็ยังต้องกันที่ R
 * เพราะครึ่งวงกลมยังยื่นเลยปลายแถวไปเท่ารัศมีอยู่ดี
 *
 * @param {number} spacingM ระยะห่างระหว่างแถว (เมตร)
 * @param {number} radiusM รัศมีวงเลี้ยวที่รถทำได้ (เมตร)
 * @returns {number} ความลึกของหัวแปลงที่ต้องกันไว้ (เมตร)
 */
export function turnRoom(spacingM, radiusM) {
  const d = Math.max(0, Number(spacingM) || 0);
  const r = Math.max(0, Number(radiusM) || 0);
  if (!(r > 0)) return 0;
  const R = Math.max(r, d / 2);
  const phi = Math.acos(Math.max(-1, Math.min(1, d / (2 * R))));
  return 2 * R * Math.sin(phi) + R + MARGIN_M;
}

/** หดรูปหลายเหลี่ยมเข้ามา dist เมตร — คืน null ถ้าหดจนไม่เหลือ */
function shrink(polygon, dist, turf) {
  if (!(dist > 0)) return polygon;
  try {
    const b = turf.buffer(polygon, -dist, { units: 'meters' });
    if (!b) return null;
    const g = b.geometry || b;
    if (g.type === 'Polygon') return b;
    if (g.type === 'MultiPolygon') {
      // หดแล้วขาดเป็นหลายก้อน — เก็บก้อนใหญ่สุด ก้อนเล็ก ๆ วิ่งไม่คุ้มอยู่แล้ว
      let best = null;
      let bestArea = 0;
      for (const c of g.coordinates) {
        const p = turf.polygon(c);
        const a = turf.area(p);
        if (a > bestArea) { bestArea = a; best = p; }
      }
      return best;
    }
  } catch (e) { /* หดไม่ได้ */ }
  return null;
}

/** วงรอบนอกของรูปหลายเหลี่ยม เป็น [lat,lng][] ไม่ซ้ำจุดปิด */
function outerRing(polygon) {
  const g = polygon.geometry || polygon;
  const coords = g.type === 'MultiPolygon' ? g.coordinates[0][0] : g.coordinates[0];
  const pts = coords.map((c) => [c[1], c[0]]);
  // turf ปิดวงด้วยจุดซ้ำจุดแรก — ตัดออกก่อน จะได้หมุนจุดเริ่มได้สะดวก
  const n = pts.length;
  if (n > 1 && Math.abs(pts[0][0] - pts[n - 1][0]) < 1e-12
    && Math.abs(pts[0][1] - pts[n - 1][1]) < 1e-12) pts.pop();
  return pts;
}

/** ระยะเชิงเส้นแบบหยาบ ๆ พอสำหรับเทียบว่าจุดไหนใกล้กว่า */
const rough = (a, b) => {
  const dy = (a[0] - b[0]) * 111320;
  const dx = (a[1] - b[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180);
  return Math.hypot(dx, dy);
};

/**
 * ย้ายจุดเริ่มของวงไปที่ "ตะเข็บ" ที่กำหนด แล้ววิ่งครบรอบกลับมาที่เดิม
 *
 * ทำไมต้องมีตะเข็บ
 * ---------------
 * ถ้าเริ่มวงที่มุมของแปลง พอวิ่งครบรอบกลับมาจุดเดิม รอยต่อหัวท้ายจะเป็น
 * มุมแหลมที่ตัวใส่ส่วนโค้งมองไม่เห็น (เพราะมันมองเส้นทางเป็นเส้นเปิด)
 *
 * ตรงนี้จึง "แทรกจุดใหม่" ลงกลางด้าน ไม่ใช่แค่หมุนไปหาจุดมุมที่ใกล้ที่สุด
 * รอยต่อจะได้กลายเป็นเส้นตรงต่อกันพอดี (0°) และทุกวงเริ่มที่ด้านเดียวกัน
 * การตัดจากวงนอกเข้าวงในจึงเป็นระยะสั้น ๆ ตั้งฉากกับขอบ
 *
 * เคยลองแบบหมุนไปหาจุดมุมแล้ววัดผล: วงนอกกับวงในเลือกคนละมุม ทำให้ต้อง
 * วิ่งย้อนตามขอบยาว 104 ม. เพื่อไปเริ่มวงถัดไป (หัก 178° สองจุด)
 */
function seamAt(ring, anchor) {
  if (ring.length < 3) return ring;

  // หาจุดบน "ด้าน" ที่ใกล้ตะเข็บที่สุด ไม่ใช่จุดมุม
  let bestI = 0;
  let bestT = 0;
  let bestD = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    const dy = q[0] - p[0];
    const dx = q[1] - p[1];
    const l2 = dy * dy + dx * dx;
    const t = l2 > 1e-18
      ? Math.max(0, Math.min(1, ((anchor[0] - p[0]) * dy + (anchor[1] - p[1]) * dx) / l2))
      : 0;
    const d = rough(anchor, [p[0] + dy * t, p[1] + dx * t]);
    if (d < bestD) { bestD = d; bestI = i; bestT = t; }
  }

  const p = ring[bestI];
  const q = ring[(bestI + 1) % ring.length];
  const seam = [p[0] + (q[0] - p[0]) * bestT, p[1] + (q[1] - p[1]) * bestT];

  // เริ่มที่ตะเข็บ -> เดินต่อไปจนครบรอบ -> กลับมาปิดที่ตะเข็บ
  const out = [seam];
  for (let k = 1; k <= ring.length; k += 1) {
    const v = ring[(bestI + k) % ring.length];
    if (rough(v, out[out.length - 1]) > 0.01) out.push(v);
  }
  if (rough(seam, out[out.length - 1]) > 0.01) out.push(seam);
  return out;
}

/**
 * ด้านที่ยาวที่สุดของวง
 *
 * @returns {{mid:[number,number], dir:[number,number], len:number}}
 *   mid = กึ่งกลางด้าน [lat,lng] · len = ความยาว (เมตร)
 *   dir = เวกเตอร์หนึ่งหน่วย "ในหน่วยเมตร" [เหนือ, ตะวันออก]
 *         (ต้องเป็นเมตร ไม่ใช่องศา ไม่งั้นตอนแปลงกลับเป็นองศาจะหารซ้ำสองรอบ
 *          แล้วได้ระยะเลื่อนเกือบเป็นศูนย์)
 */
function longestEdge(ring) {
  let mid = [ring[0][0], ring[0][1]];
  let dir = [0, 0];
  let bestLen = -1;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const l = rough(a, b);
    if (l <= bestLen) continue;
    bestLen = l;
    mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const dy = (b[0] - a[0]) * 111320;
    const dx = (b[1] - a[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180);
    dir = l > 1e-9 ? [dy / l, dx / l] : [0, 0];
  }
  return { mid, dir, len: bestLen };
}

/**
 * วางแผนหัวแปลงสำหรับพื้นที่หนึ่ง
 *
 * @param {object} opts
 * @param {object} opts.polygon      ขอบเขตพื้นที่ (turf polygon)
 * @param {number} opts.spacingM     ระยะห่างแถว
 * @param {number} opts.radiusM      รัศมีวงเลี้ยวที่รถทำได้
 * @param {number} [opts.gapM]       ระยะข้างตอนกลับตัวจริง (ปกติ = ระยะห่างแถว
 *                                   แต่ถ้าเดินข้ามแถวจะกว้างกว่านั้น)
 * @param {object} opts.turf         โมดูล turf
 * @returns {{interior, rings:Array, edge:object, depthM:number, lapCount:number, warnings:string[]}}
 *   interior = พื้นที่ที่เหลือไว้วางแถว (null ถ้ากันหัวแปลงแล้วไม่เหลือที่)
 *   rings    = วงหัวแปลงดิบ เรียงจากนอกเข้าใน — ร้อยเป็นเกลียวด้วย spiralFromRings
 */
export function planHeadland({ polygon, spacingM, radiusM, turf, gapM }) {
  const warnings = [];
  // ระยะข้างตอนกลับตัวอาจกว้างกว่าระยะห่างแถว ถ้าเดินแบบข้ามแถว
  const depth = turnRoom(gapM ?? spacingM, radiusM);
  if (depth <= 0) {
    // แถวห่างพอให้เลี้ยวครึ่งวงกลมจบในแถบของมันเอง ไม่ต้องกันหัวแปลง
    return { interior: polygon, rings: [], edge: null, depthM: 0, lapCount: 0, warnings };
  }

  // กันเป็นจำนวนเท่าของระยะห่างแถว วงหัวแปลงจะได้กว้างเท่าหน้าตัดหญ้าพอดี
  const lapCount = Math.max(1, Math.ceil(depth / spacingM));
  const reserved = lapCount * spacingM;

  const interior = shrink(polygon, reserved, turf);
  if (!interior || turf.area(interior) < spacingM * spacingM * 4) {
    // แปลงเล็กเกินกว่าจะกันหัวแปลงได้ — บอกไปตรง ๆ ดีกว่าเงียบแล้วได้มุมแหลม
    warnings.push(
      `แปลงนี้เล็กเกินกว่าจะกันหัวแปลงกว้าง ${reserved.toFixed(1)} ม. ไว้ตีวงได้ `
      + `(ต้องใช้ ${depth.toFixed(1)} ม. สำหรับรัศมี ${radiusM.toFixed(2)} ม.) `
      + 'จึงวางแถวแบบเดิม — เส้นทางจะมีมุมกลับรถที่หักเกิน '
      + 'ถ้าไม่ไหวให้ลดรัศมีวงเลี้ยว หรือเพิ่มระยะห่างเส้น'
    );
    return { interior: null, rings: [], edge: null, depthM: depth, lapCount: 0, warnings };
  }

  /**
   * วงหัวแปลง: กึ่งกลางของแต่ละชั้น (0.5, 1.5, 2.5 ... เท่าของระยะห่างแถว)
   *
   * ต่อทุกวงเป็น "เกลียวเดียว" ไม่ใช่วงปิดแยกกัน
   *
   * เคยทำเป็นวงปิดแยกกันแล้ววัดผล: มุมแหลมที่เหลือทั้งหมดไปกองอยู่ที่รอยต่อ
   * ของวง (ปิดวงกลับจุดเดิม 178° แล้วกระโดดเข้าวงถัดไป 135°) เพราะตัวใส่
   * ส่วนโค้งมองเส้นทางเป็นเส้นเปิด จึงไม่เห็นรอยต่อหัวท้ายของแต่ละวง
   *
   * พอต่อเป็นเส้นเดียวก่อนแล้วค่อยใส่ส่วนโค้งทีเดียว รอยต่อทุกจุดกลายเป็น
   * มุมธรรมดาที่มองเห็นและตัดได้หมด
   */
  // เก็บวงดิบไว้ก่อน ยังไม่รู้ว่าจะเริ่มตะเข็บตรงไหน (ต้องรอดูว่าแถวแรกอยู่ไหน)
  const rings = [];
  for (let i = 0; i < lapCount; i += 1) {
    const ring = shrink(polygon, (i + 0.5) * spacingM, turf);
    if (ring) rings.push(outerRing(ring));
  }
  if (rings.length === 0) {
    return { interior, rings: [], edge: null, depthM: depth, lapCount: 0, warnings };
  }

  return { interior, rings, edge: longestEdge(rings[0]), depthM: depth, lapCount, warnings };
}

/**
 * ร้อยวงหัวแปลงเป็น "เกลียวเดียว" จากนอกเข้าใน
 *
 * ตะเข็บทุกวงยึดกับ "กลางด้านที่ยาวที่สุด" เสมอ ไม่ใช่จุดอื่น
 *
 * เคยลองยึดกับจุดเริ่มแถวเพื่อให้เกลียวจบใกล้แถว แล้ววัดผล: จุดเริ่มแถวมัก
 * อยู่แถวมุมแปลง ตะเข็บเลยไปเกาะมุมอีก แล้วมุมแหลมกลับมาทุกแปลง
 * (แปลงเปล่า 0 มุม -> 6-8 มุม)  ปัญหา "เกลียวจบไกลจากแถว" แก้ที่ฝั่งแถวแทน
 * ด้วยการกลับลำดับแถวให้เริ่มฝั่งที่ใกล้ปลายเกลียว
 *
 * @param {Array} rings วงดิบจาก planHeadland (นอก -> ใน)
 * @param {object} edge ด้านที่ยาวที่สุด จาก planHeadland
 * @param {number} spacingM ระยะห่างแถว
 * @param {number} radiusM รัศมีวงเลี้ยว
 * @returns {Array<[number,number]>}
 */
export function spiralFromRings(rings, edge, spacingM, radiusM) {
  if (!rings || rings.length === 0) return [];
  const base = edge ? edge.mid : rings[0][0];
  const dir = edge ? edge.dir : [0, 0];
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * Math.cos((base[0] * Math.PI) / 180);

  /**
   * ตะเข็บทุกวงต้องอยู่ใน "ช่วงกลางด้าน" เท่านั้น ห้ามเลื่อนไปถึงมุม
   *
   * เดิมเลื่อนตะเข็บทีละ lead คงที่ พอมีหลายวงตะเข็บวงนอกสุดจะไถลไปจนถึงมุม
   * แปลง แล้วจังหวะ "ปิดวงแล้วตัดเข้าวงใน" ไปเกิดที่มุมพอดี ซึ่งเป็นที่ที่
   * เส้นทางหักอยู่แล้ว สองอย่างซ้อนกันเลยกลายเป็นการกลับตัว
   * (วัดกับจัตุรัส 80x80: พ่วงพับ 140° ที่ระยะ 350 ม. ตรงมุมขวาล่างพอดี)
   *
   * แก้โดยกระจายตะเข็บให้อยู่ในช่วงกลาง 60% ของด้านที่ยาวที่สุด
   * ไม่ว่ากี่วงก็ไม่มีทางไปแตะมุม
   */
  const span = edge ? edge.len * 0.3 : 0;
  const n = rings.length;
  const offsetOf = (i) => {
    if (n <= 1 || span <= 0) return 0;
    // วงในสุด (i = n-1) อยู่กลางด้านพอดี วงนอก ๆ กระจายออกไปสองข้าง
    const t = (n - 1 - i) / (n - 1);
    return -span * t;
  };

  let spiral = [];
  rings.forEach((ring, i) => {
    const back = -offsetOf(i);
    const anchor = [
      base[0] - (dir[0] * back) / mPerDegLat,
      base[1] - (dir[1] * back) / mPerDegLng,
    ];
    spiral = spiral.concat(seamAt(ring, anchor));
  });
  return spiral;
}

/**
 * ใส่ส่วนโค้งให้เส้นทางหัวแปลง รวมรอยต่อเข้าสู่แถวแรก
 *
 * ต้องรับ "จุดนำเข้า" สองจุดแรกของส่วนแถวมาด้วย ไม่ใช่จุดเดียว
 *
 * ตัวใส่ส่วนโค้งแก้ได้เฉพาะมุมที่อยู่ "ระหว่างกลาง" ของเส้นทาง ถ้าส่งไป
 * จุดเดียว มุมที่จุดนั้นเองจะกลายเป็นปลายเส้น เลยไม่ถูกแก้
 * (วัดกับสี่เหลี่ยม 110x70 แล้วเหลือมุม 131° ค้างอยู่ตรงรอยต่อพอดี)
 *
 * @param {Array<[number,number]>} spiral เกลียวหัวแปลงที่ยังไม่ใส่ส่วนโค้ง
 * @param {Array<[number,number]>} lead สองจุดแรกของส่วนแถว
 * @param {number} radiusM รัศมีวงเลี้ยว
 * @returns {Array<[number,number]>} หัวแปลงที่ใส่ส่วนโค้งแล้ว รวมจุดนำเข้าด้วย
 */
export function smoothHeadland(spiral, lead, radiusM) {
  if (!spiral || spiral.length < 3) return spiral || [];
  const src = lead && lead.length ? [...spiral, ...lead] : spiral;
  const f = filletPath(src, { radius: radiusM });
  return f.points && f.points.length >= 3 ? f.points : src;
}

/**
 * ต่อแถวที่กวาดได้เข้าด้วยกัน โดยใส่วงกลับที่หัวแปลง
 *
 * รับ "ทอด" (pass) ตามลำดับที่จะวิ่ง แต่ละทอดคือแถวหนึ่งแนว ซึ่งอาจถูก
 * สิ่งกีดขวางตัดเป็นหลายท่อน  ท่อนภายในทอดเดียวกันต่อกันตรง ๆ (เป็นการ
 * ข้ามสิ่งกีดขวางในแนวเดียวกัน ไม่ใช่การกลับตัว) ส่วนรอยต่อ "ระหว่างทอด"
 * คือจุดกลับรถจริง จึงใส่ส่วนโค้งตรงนั้น
 *
 * @param {Array} passes ทอด -> ท่อน -> จุด [lat,lng] (ท่อนหนึ่งมีอย่างน้อยสองจุด
 *   ปกติเป็น [ต้น, ปลาย] แต่ถ้าแถวนั้นอ้อมก้อนด้วยส่วนโค้งก็จะมีหลายจุด)
 * @param {object} opts
 * @param {number} opts.radiusM    รัศมีวงเลี้ยว
 * @param {number} opts.arcSpacing ระยะห่างจุดบนส่วนโค้ง
 * @returns {{points:Array<[number,number]>, turns:number, straight:number}}
 *   turns    = จำนวนรอยต่อที่ใส่ส่วนโค้งได้
 *   straight = จำนวนรอยต่อที่ใส่ไม่ได้ ต่อตรง ๆ ไปตามเดิม
 */
export function joinPassesWithTurns(passes, { radiusM, arcSpacing = 1.0, maxLateralM } = {}) {
  /**
   * ห่างกันเกินเท่านี้ ไม่ถือว่าเป็นการ "กลับหัวแถว" แล้ว
   *
   * uTurn ใช้รัศมี max(รัศมีรถ, ระยะห่าง/2) ถ้าสองแถวห่างกันมาก ๆ (เช่นตอน
   * เดินข้ามแถวแล้ววนกลับมาเก็บแถวแรกของกลุ่มถัดไป) รัศมีจะกลายเป็นครึ่งหนึ่ง
   * ของระยะนั้น แล้วส่วนโค้งจะเลยปลายแถวออกไปไกลเท่ารัศมี
   * (วัดแล้ว: เส้นทางล้ำออกนอกขอบเขตที่วาดถึง 3.9 ม.)
   *
   * ระยะที่ไกลขนาดนั้นเป็นการ "วิ่งข้ามไปแถวโน้น" ไม่ใช่การกลับตัว
   * ต่อตรงไปแล้วให้ตัวใส่ส่วนโค้งจัดการมุมทีหลังดีกว่า
   */
  const lateralCap = maxLateralM ?? 4 * radiusM;
  const flat = passes.filter((p) => p && p.length);
  if (flat.length === 0) return { points: [], turns: 0, straight: 0 };

  const frame = makeLocalFrame(flat[0][0][0]);
  const toXY = (p) => frame.toXY(p);
  const unit = (a, b) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy);
    return l > 1e-9 ? [dx / l, dy / l] : [1, 0];
  };

  const out = [];
  let turns = 0;
  let straight = 0;
  const push = (p) => {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 1e-9 && Math.abs(last[1] - p[1]) < 1e-9) return;
    out.push(p);
  };

  for (let i = 0; i < flat.length; i += 1) {
    const pass = flat[i];

    if (i > 0) {
      // รอยต่อระหว่างทอด = จุดกลับรถ ใส่วงกลับตรงนี้
      const prev = flat[i - 1];
      const prevSeg = prev[prev.length - 1];
      const E = toXY(prevSeg[prevSeg.length - 1]);
      const uOut = unit(toXY(prevSeg[prevSeg.length - 2]), E);
      const S = toXY(pass[0][0]);
      const uIn = unit(S, toXY(pass[0][1]));

      const t = uTurn(E, uOut, S, uIn, { radius: radiusM, arcSpacing });
      if (t && t.points.length && t.lateral <= lateralCap) {
        t.points.forEach((p) => push(frame.toLatLng(p)));
        turns += 1;
      } else {
        straight += 1;
      }
    }

    // ท่อนในทอดเดียวกัน — ต่อตรง ๆ เหมือนเดิม
    // แต่ละท่อนอาจเป็นเส้นหลายจุด (เช่นแถวที่อ้อมก้อนด้วยส่วนโค้ง) ไม่ใช่แค่หัวท้าย
    pass.forEach((seg) => seg.forEach(push));
  }

  return { points: out, turns, straight };
}

export default { turnRoom, planHeadland, spiralFromRings, smoothHeadland, joinPassesWithTurns };
