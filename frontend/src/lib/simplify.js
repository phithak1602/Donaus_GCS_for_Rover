// ==========================================
// ลดจำนวนจุดของเส้นทางให้เหลือเฉพาะ "มุมเลี้ยวจริง"
// เพื่อให้รถวิ่งเหมือน Mission Planner
// ==========================================
//
// ทำไมต้องทำ?
// -----------
// Mission Planner (Survey/Grid) สร้าง waypoint เฉพาะ "หัว-ท้ายของแต่ละแนว"
// เท่านั้น เช่นในไฟล์ตัวอย่าง ex_wayoint_v2.waypoints ขาหนึ่งยาว ~100 เมตร
// มีแค่ 2 จุด  ArduPilot Rover จึงได้เส้นตรงยาว ๆ ให้เกาะ (S-Curve/position
// controller ทำงานได้เต็มที่)
//
// ในขณะที่ path generator ของเว็บเดิมซอยจุดทุก ๆ 0.1–2 เมตร ทำให้ไฟล์ภารกิจ
// จริงของโปรเจกต์นี้มีจุด 1,200–1,900 จุด ระยะห่างมัธยฐาน 0.6–1.4 เมตร และมี
// หลายร้อยจุดที่ห่างกันน้อยกว่า 0.5 เมตร
//
// พารามิเตอร์จริงของรถคันนี้ (v1_full.param):
//     WP_RADIUS = 0.3    WP_SPEED = 0.6    WP_PIVOT_ANGLE = 60
//     PSC_POS_P = 0.45   ATC_ACCEL_MAX = 1
//
// เมื่อจุดห่างกันใกล้กว่าหรือพอ ๆ กับ WP_RADIUS รถจะ "ถึงจุด" ทันทีตลอดเวลา
// เป้าหมายนำทางกระโดดไปมาอยู่ข้างตัวรถ ทำให้ cross-track error สลับเครื่องหมาย
// ถี่ ๆ + PSC_POS_P ที่สูงกว่าค่า default 2 เท่า => พวงมาลัยแกว่ง = อาการ "เลื้อย"
// และถ้ามุมระหว่างจุดถี่ ๆ เกิน WP_PIVOT_ANGLE รถจะหยุดหมุนตัว (pivot) เป็นระยะ
// เอกสาร ArduPilot ระบุไว้ตรง ๆ ว่า "placing waypoints close together may lead
// to the vehicle traveling slowly"
//
// วิธีแก้: ตัดจุดกลางทางที่อยู่บนเส้นตรงเดียวกันทิ้ง ให้เหลือแต่มุมเลี้ยวจริง
// เส้นทางบนแผนที่ยังเหมือนเดิม 100% (ค่าคลาดเคลื่อน <= tolerance) แต่รถได้รับ
// ภารกิจหน้าตาเดียวกับที่ Mission Planner ส่งให้

import * as turf from '@turf/turf';

import { removeSpikes, roundCorners } from './despike.js';
import { makeLocalFrame, pointToSegmentDist, distanceM, bearingDeg, angleDiff } from './geo.js';

/** Douglas–Peucker บนระนาบเมตร */
function douglasPeucker(xy, tolerance) {
  if (xy.length < 3) return xy.slice();

  const keep = new Array(xy.length).fill(false);
  keep[0] = true;
  keep[xy.length - 1] = true;

  const stack = [[0, xy.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    let maxDist = 0;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const d = pointToSegmentDist(xy[i], xy[first], xy[last]);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (maxDist > tolerance && index > 0) {
      keep[index] = true;
      stack.push([first, index]);
      stack.push([index, last]);
    }
  }

  const out = [];
  for (let i = 0; i < xy.length; i++) if (keep[i]) out.push(i);
  return out;
}

// มุมหักที่ถือว่าเป็น "มุมเลี้ยวจริง" ต้องเก็บไว้เสมอ แม้ขาจะสั้นแค่ไหน
const CORNER_KEEP_DEG = 25;

/**
 * ยุบ "ขาสั้นที่แทบไม่เลี้ยว" ทิ้ง
 *
 * ทำไมไม่บังคับระยะขาขั้นต่ำแบบตายตัว?
 * -------------------------------------
 * เพราะภารกิจ Survey ของ Mission Planner เองก็มีขาสั้นมาก ๆ อยู่แล้ว
 * จากไฟล์ ex_wayoint_v2.waypoints (240 จุด) การกระจายตัวของขาเป็นแบบสองยอดชัดเจน:
 *      121 ขา ยาว ~100 เมตร   = ตัวแนววิ่ง
 *      118 ขา ยาว 0.49 เมตร   = จุดกลับหัวแถวระหว่างแนว
 *      ไม่มีขายาว 1-20 เมตรเลยแม้แต่ขาเดียว
 *
 * ขาสั้นที่หัวแถวจึงไม่ใช่ปัญหา (เป็นมุมหัก 180° ที่จำเป็นต่อรูปทรงเส้นทาง)
 * สิ่งที่ทำให้รถเลื้อยคือ "ขาสั้นเรียงกันยาว ๆ บนเส้นที่ควรจะตรง"
 *
 * ฟังก์ชันนี้จึงทิ้งเฉพาะจุดที่ขาสั้น *และ* แทบไม่เปลี่ยนทิศทาง
 * ส่วนมุมเลี้ยวจริงเก็บไว้ทั้งหมด เส้นทางจึงคงรูปเดิม
 */
function dropRedundantShortLegs(xy, idx, minLeg) {
  if (idx.length < 3 || minLeg <= 0) return idx;

  const out = [idx[0]];
  for (let k = 1; k < idx.length - 1; k++) {
    const prev = xy[out[out.length - 1]];
    const cur = xy[idx[k]];
    const next = xy[idx[k + 1]];

    const d = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
    if (d >= minLeg) {
      out.push(idx[k]);
      continue;
    }

    // ขาสั้น — เก็บไว้เฉพาะเมื่อเป็นมุมหักจริง
    const inBearing = Math.atan2(cur[1] - prev[1], cur[0] - prev[0]);
    const outBearing = Math.atan2(next[1] - cur[1], next[0] - cur[0]);
    let turn = Math.abs(((outBearing - inBearing) * 180) / Math.PI);
    if (turn > 180) turn = 360 - turn;

    if (turn >= CORNER_KEEP_DEG) out.push(idx[k]);
  }
  out.push(idx[idx.length - 1]);
  return out;
}

/**
 * เตรียมพื้นที่ห้ามเข้า (สิ่งกีดขวาง) ให้อยู่ในรูป turf polygon พร้อมระยะเผื่อ
 *
 * @param {Array<Array<[number,number]>>} obstacles  ขอบสิ่งกีดขวาง [lat,lng]
 * @param {number} clearance  ระยะเผื่อรอบสิ่งกีดขวาง (เมตร)
 */
export function buildKeepOut(obstacles, clearance = 0.3) {
  const out = [];
  (obstacles || []).forEach((obs) => {
    if (!obs || obs.length < 3) return;
    try {
      const ring = [...obs];
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (Math.abs(first[0] - last[0]) > 1e-9 || Math.abs(first[1] - last[1]) > 1e-9) ring.push(first);
      let poly = turf.polygon([ring.map((p) => [p[1], p[0]])]);
      if (clearance > 0) {
        const buffered = turf.buffer(poly, clearance, { units: 'meters' });
        if (buffered) poly = buffered;
      }
      out.push(poly);
    } catch (e) {
      /* ข้ามรูปทรงที่ใช้ไม่ได้ */
    }
  });
  return out;
}

/**
 * นับจำนวน "ขา" ของเส้นทางที่ยังตัดผ่านสิ่งกีดขวางจริง ๆ
 *
 * ใช้เป็นด่านสุดท้ายก่อนอัปโหลด — ตัวสร้างเส้นทางกับตัวซ่อมแก้ได้เกือบทุกกรณีแล้ว
 * แต่รูปทรงบางแบบ (สิ่งกีดขวางซ้อนทับกันหลายก้อนจนเกิดซอกแคบ) ยังหลุดได้
 * จึงต้องแจ้งให้ผู้ใช้เห็นชัด ๆ แทนที่จะปล่อยผ่านเงียบ ๆ
 *
 * @param {Array<[number,number]>} points  เส้นทางที่จะส่งให้รถ
 * @param {Array} obstaclePolys            สิ่งกีดขวางแบบไม่ขยายขอบ (จาก buildKeepOut(obs, 0))
 * @returns {{count: number, firstIndex: number}}
 */
export function countObstacleCrossings(points, obstaclePolys) {
  if (!points || points.length < 2 || !obstaclePolys || obstaclePolys.length === 0) {
    return { count: 0, firstIndex: -1 };
  }

  const indexed = obstaclePolys
    .map((poly) => {
      try {
        return { poly, bbox: turf.bbox(poly) };
      } catch (e) {
        return null;
      }
    })
    .filter(Boolean);

  let count = 0;
  let firstIndex = -1;

  for (let i = 0; i < points.length - 1; i++) {
    const a = [points[i][1], points[i][0]];
    const b = [points[i + 1][1], points[i + 1][0]];
    const minX = Math.min(a[0], b[0]);
    const maxX = Math.max(a[0], b[0]);
    const minY = Math.min(a[1], b[1]);
    const maxY = Math.max(a[1], b[1]);

    for (const { poly, bbox } of indexed) {
      if (maxX < bbox[0] || minX > bbox[2] || maxY < bbox[1] || minY > bbox[3]) continue;
      try {
        const mid = turf.point([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
        const hit =
          turf.booleanPointInPolygon(mid, poly) ||
          turf.lineIntersect(turf.lineString([a, b]), poly).features.length > 0;
        if (hit) {
          count += 1;
          if (firstIndex < 0) firstIndex = i;
          break;
        }
      } catch (e) {
        /* ignore */
      }
    }
  }

  return { count, firstIndex };
}

/** ส่วนของเส้นตรง a→b ตัดผ่านพื้นที่ห้ามเข้าหรือไม่ */
function segmentHitsKeepOut(a, b, keepOut) {
  if (!keepOut || keepOut.length === 0) return false;
  let line;
  try {
    line = turf.lineString([
      [a[1], a[0]],
      [b[1], b[0]],
    ]);
  } catch (e) {
    return false;
  }
  const mid = turf.point([(a[1] + b[1]) / 2, (a[0] + b[0]) / 2]);
  for (const poly of keepOut) {
    try {
      if (turf.booleanPointInPolygon(mid, poly)) return true;
      if (turf.lineIntersect(line, poly).features.length > 0) return true;
    } catch (e) {
      /* ignore */
    }
  }
  return false;
}

/**
 * ใส่จุดกลับเข้าไปจนกว่าทุกขาจะไม่ตัดผ่านสิ่งกีดขวาง
 *
 * การลดจุดแบบ Douglas–Peucker จะ "ตัดโค้ง" เป็นคอร์ด ซึ่งถ้าเส้นทางเดิม
 * เลาะขอบสิ่งกีดขวางอยู่ คอร์ดนั้นอาจกินเข้าไปในสิ่งกีดขวางได้
 * (ทดสอบกับข้อมูลจริงพบว่ากินเข้าไป 6 ซม. ในแปลง m4)
 *
 * ฟังก์ชันนี้ไล่ตรวจทีละขา ถ้าขาไหนไม่ปลอดภัยก็ใส่จุดกึ่งกลางของช่วงนั้น
 * กลับเข้าไปแล้วตรวจซ้ำ จนกว่าจะปลอดภัยทั้งเส้น
 */
function enforceKeepOut(points, idx, keepOut) {
  if (!keepOut || keepOut.length === 0 || idx.length < 2) return idx;

  const result = [idx[0]];
  const stack = [];
  for (let k = idx.length - 1; k >= 1; k--) stack.push([idx[k - 1], idx[k]]);

  let guard = 0;
  const MAX_ITER = 200000;

  while (stack.length && guard++ < MAX_ITER) {
    const [i, j] = stack.pop();
    if (j - i <= 1 || !segmentHitsKeepOut(points[i], points[j], keepOut)) {
      result.push(j);
      continue;
    }
    // ขานี้ไม่ปลอดภัย -> แบ่งครึ่งแล้วตรวจใหม่
    const mid = Math.floor((i + j) / 2);
    stack.push([mid, j]);
    stack.push([i, mid]);
  }

  return result;
}

/**
 * ลดจำนวนจุดของเส้นทางให้เหลือเฉพาะที่ Mission Planner จะส่ง
 *
 * ทำงาน 4 ขั้น
 *   1. Douglas–Peucker        ตัดจุดบนเส้นตรงเดียวกันทิ้ง
 *   2. dropRedundantShortLegs ทิ้งขาสั้นที่แทบไม่เลี้ยว (เก็บมุมหักจริงไว้)
 *   3. Douglas–Peucker        เก็บกวาดจุดที่กลายเป็นเส้นตรงหลังขั้นที่ 2
 *   4. enforceKeepOut         ใส่จุดกลับถ้าขาไหนกินเข้าไปในสิ่งกีดขวาง
 *
 * @param {Array<[number,number]>} points  เส้นทางเต็ม [lat,lng]
 * @param {object} opts
 * @param {number} opts.tolerance     ความคลาดเคลื่อนสูงสุดของขั้น DP (เมตร)
 * @param {number} opts.minLegLength  ขาที่สั้นกว่านี้และไม่ได้เลี้ยวจะถูกทิ้ง (เมตร)
 * @param {number} [opts.minWaypointGap]  จุดที่ชิดกันกว่านี้จะถูกรวม (เมตร) — ตั้งเท่า WP_RADIUS ของรถ
 * @param {Array} opts.keepOut        พื้นที่ห้ามเข้า (จาก buildKeepOut)
 * @returns {{points, removed, minLeg, maxError, shortRuns, restored}}
 */
/**
 * ตัดจุดที่ชิดกันจนบอร์ดแยกไม่ออก โดยไม่สร้างมุมแหลมใหม่
 *
 * จุดสองจุดที่ห่างกันน้อยกว่า WP_RADIUS ถือว่าเป็นจุดเดียวกันสำหรับบอร์ด
 * (วัดกับแปลงจริง: มี 8 ขาที่สั้นกว่า 0.3 ม. สั้นสุด 0.06 ม.)
 * ปล่อยไว้จะกินโควตา waypoint ฟรี ๆ และทำให้หัวรถกระตุก
 *
 * ตัดทีละจุดแล้วตรวจทุกครั้งว่ามุมที่เกิดใหม่ยังไม่เกินขีด
 * ถ้าตัดแล้วเกิดมุมแหลม ก็เก็บจุดนั้นไว้ (ขาสั้นยังดีกว่ามุมแหลม)
 */
function dropTinyLegs(xy, idx, floor, maxDeg) {
  if (!(floor > 0) || !idx || idx.length < 3) return idx;
  const turnOf = (a, b, c) => {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const vx = c[0] - b[0];
    const vy = c[1] - b[1];
    const nu = Math.hypot(ux, uy);
    const nv = Math.hypot(vx, vy);
    if (!(nu > 1e-9 && nv > 1e-9)) return 0;
    const dot = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (nu * nv)));
    return (Math.acos(dot) * 180) / Math.PI;
  };
  const out = idx.slice();
  for (let k = out.length - 2; k >= 1; k -= 1) {
    const a = xy[out[k - 1]];
    const b = xy[out[k]];
    const c = xy[out[k + 1]];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= floor
      && Math.hypot(c[0] - b[0], c[1] - b[1]) >= floor) continue;
    // ตัด b แล้วมุมที่ a และที่ c ต้องไม่เกินขีด
    const prev = k - 2 >= 0 ? xy[out[k - 2]] : null;
    const next = k + 2 < out.length ? xy[out[k + 2]] : null;
    const okA = !prev || turnOf(prev, a, c) <= maxDeg;
    const okC = !next || turnOf(a, c, next) <= maxDeg;
    if (okA && okC) out.splice(k, 1);
  }
  return out;
}

/**
 * กันจุดที่ "กำลังปั้นส่วนโค้ง" ไม่ให้ถูกตัดทิ้ง
 *
 * จุดบนส่วนโค้งมีลักษณะเฉพาะ: หักทีละน้อยแต่หักทุกจุดต่อเนื่องกัน
 * ถ้าจุดหนึ่งหักเกินเกณฑ์ แปลว่ามันกำลังทำหน้าที่กำหนดรูปโค้ง ตัดทิ้งไม่ได้
 *
 * เกณฑ์ตั้งไว้ที่ราวหนึ่งในสามของมุมสูงสุดที่ยอมได้ เพราะตัดจุดเว้นจุด
 * ทำให้มุมเพิ่มราวสองเท่า ถ้าปล่อยให้จุดที่หัก 30° ถูกตัด จะได้ 60° พอดี
 *
 * @param {Array<[number,number]>} xy
 * @param {number[]} idx  ดัชนีที่เหลือหลังลดจุด
 * @param {number} minDeg  จุดที่หักตั้งแต่นี้ขึ้นไปห้ามตัด
 * @returns {number[]}
 */
function keepCurvePoints(xy, idx, minDeg) {
  if (!(minDeg > 0) || !idx || idx.length < 2) return idx;
  const keep = new Set(idx);
  for (let i = 1; i < xy.length - 1; i += 1) {
    if (keep.has(i)) continue;
    const ux = xy[i][0] - xy[i - 1][0];
    const uy = xy[i][1] - xy[i - 1][1];
    const vx = xy[i + 1][0] - xy[i][0];
    const vy = xy[i + 1][1] - xy[i][1];
    const nu = Math.hypot(ux, uy);
    const nv = Math.hypot(vx, vy);
    if (!(nu > 1e-9 && nv > 1e-9)) continue;
    const dot = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (nu * nv)));
    if ((Math.acos(dot) * 180) / Math.PI >= minDeg) keep.add(i);
  }
  return [...keep].sort((a, b) => a - b);
}

/**
 * รวมจุดที่ชิดกันจนบอร์ดแยกไม่ออก
 *
 * ArduPilot ถือว่า "ถึงจุดแล้ว" เมื่อเข้าใกล้ไม่เกิน WP_RADIUS  จุดสองจุดที่ห่าง
 * กันน้อยกว่านั้นจึงถูกทำเครื่องหมายว่าถึงพร้อมกัน แล้วบอร์ดเล็งจุดถัดไปทันที
 * ผลคือรถเลี้ยวด้วย "มุมรวม" ของจุดที่ถูกข้าม ซึ่งชันกว่าที่เราวางไว้เสมอ
 *
 * ตัวกวาดพื้นที่ผลิตจุดแบบนี้เองตอนเลาะขอบสิ่งกีดขวาง (วัดกับแปลงจริง: 41 ขา
 * ในเส้นทางดิบ เหลือ 10 ขาหลังลดจุด)  ตัดทิ้งตรงนี้เพื่อให้สิ่งที่เราคำนวณ
 * ตรงกับสิ่งที่บอร์ดจะวิ่งจริง
 *
 * ทุกครั้งที่ตัด จะตรวจก่อนว่าขาที่เกิดใหม่ยังไม่กินเข้าพื้นที่ห้ามเข้า
 *
 * @param {Array<[number,number]>} points เส้นทาง [lat,lng]
 * @param {Array} keepOut พื้นที่ห้ามเข้า
 * @param {number} minGap ระยะที่บอร์ดแยกออก (เมตร) — 0 คือปิดการทำงาน
 */
function mergeTinyLegs(points, keepOut, minGap) {
  if (!(minGap > 0) || !points || points.length < 3) return { points, merged: 0 };
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = out[out.length - 1];
    if (distanceM(prev, points[i]) >= minGap) {
      out.push(points[i]);
      continue;
    }
    // ชิดจุดก่อนหน้าเกินไป — ข้ามได้ก็ต่อเมื่อขาใหม่ยังไม่ชน
    if (segmentHitsKeepOut(prev, points[i + 1], keepOut)) out.push(points[i]);
  }
  // จุดสุดท้ายต้องอยู่เสมอ ถ้าชิดจุดก่อนหน้าให้ถอยจุดก่อนหน้าออกแทน
  const last = points[points.length - 1];
  while (
    out.length > 1
    && distanceM(out[out.length - 1], last) < minGap
    && !segmentHitsKeepOut(out[out.length - 2], last, keepOut)
  ) out.pop();
  out.push(last);
  return { points: out, merged: points.length - out.length };
}

/**
 * คืนจุดที่ถูกตัดทิ้ง เมื่อการตัดทำให้เกิดมุมที่รถต้องหยุดหมุนอยู่กับที่
 *
 * ปัญหาที่แก้
 * ----------
 * ตัวลดจุดตัดสินจาก "ระยะเบี่ยง" อย่างเดียว ไม่รู้จักมุมเลี้ยว
 * ส่วนโค้งที่วางไว้อย่างดีจะถูกมองว่าเป็นจุดเกินเสมอ เพราะจุดบนโค้ง
 * ห่างจากคอร์ดแค่ไม่กี่เซนติเมตร  พอตัดจุดเว้นจุด มุมต่อจุดจะเพิ่มเป็นสองเท่า
 *
 *     โค้งรัศมี 1.62 ม. จุดห่าง 1.0 ม. -> หัก 36°/จุด (ผ่าน)
 *     ตัดเว้นจุด จุดห่าง 2.0 ม.        -> หัก 72°/จุด (บอร์ดสั่งหยุดหมุน)
 *
 * วัดกับแปลงจริง: ตัดทิ้ง 55 จุด แล้วจุดแดงเพิ่มจาก 9 เป็น 11
 * ทั้งที่ระยะเบี่ยงสูงสุดแค่ 0.15 ม. ซึ่ง "ผ่าน" เกณฑ์เดิมทุกประการ
 *
 * ตัวนี้ไล่หามุมที่เกินขีด แล้วคืนจุดเดิมที่อยู่ระหว่างกลางกลับมาทีละจุด
 * จนมุมลดลงพอ  มุมที่เกินอยู่แล้วในเส้นทางตั้งต้น (คืนจุดเท่าไรก็ไม่ช่วย)
 * จะถูกปล่อยไว้ตามเดิม
 *
 * @param {Array<[number,number]>} xy  จุดทั้งหมดในพิกัดท้องถิ่น
 * @param {number[]} idx  ดัชนีจุดที่เหลือหลังลดจุด (เรียงจากน้อยไปมาก)
 * @param {number} maxDeg  มุมสูงสุดที่ยอมได้
 * @returns {number[]} ดัชนีชุดใหม่
 */
function enforceTurnLimit(xy, idx, maxDeg, minLegM = 0) {
  if (!(maxDeg > 0) || !idx || idx.length < 3) return idx;

  // ขาที่สั้นกว่านี้ถือว่าใช้ไม่ได้ (บอร์ดจะส่าย) จึงไม่คืนจุดที่ทำให้เกิดขาแบบนั้น
  const legFloor = Math.max(0.3, minLegM * 0.3);
  const dist = (p, q2) => Math.hypot(p[0] - q2[0], p[1] - q2[1]);

  const turnAt = (a, b, c) => {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const vx = c[0] - b[0];
    const vy = c[1] - b[1];
    const nu = Math.hypot(ux, uy);
    const nv = Math.hypot(vx, vy);
    if (!(nu > 1e-9 && nv > 1e-9)) return 0;
    const dot = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (nu * nv)));
    return (Math.acos(dot) * 180) / Math.PI;
  };

  const cur = idx.slice();
  // มุมที่คืนจุดแล้วก็ยังเกิน — มีมาแต่ต้น ไม่ต้องวนซ้ำ
  const hopeless = new Set();

  // กันวนไม่รู้จบ: อย่างมากคืนได้เท่าจำนวนจุดที่ถูกตัดไป
  for (let guard = 0; guard < xy.length + 8; guard += 1) {
    let at = -1;
    for (let k = 1; k < cur.length - 1; k += 1) {
      if (hopeless.has(cur[k])) continue;
      if (turnAt(xy[cur[k - 1]], xy[cur[k]], xy[cur[k + 1]]) > maxDeg) { at = k; break; }
    }
    if (at < 0) break;

    const a = cur[at - 1];
    const b = cur[at];
    const c = cur[at + 1];

    // เลือกจุดที่จะคืน โดยดูผลลัพธ์จริง ไม่ใช่เดาจากดัชนี
    //
    // คืนจุดที่อยู่ชิดเพื่อนบ้านเกินไปจะได้ขาสั้นจู๋ (วัดได้ 0.06 ม.)
    // ซึ่งบอร์ดจะส่ายเพราะสั้นกว่า WP_RADIUS  จึงต้องเลือกจุดที่
    // ลดมุมได้จริงและยังเหลือขายาวพอ
    let pick = -1;
    let pickScore = -Infinity;
    const consider = (j, side) => {
      const pairs = side === 'L' ? [[a, j], [j, b], [b, c]] : [[a, b], [b, j], [j, c]];
      const legs = pairs.map(([u, w]) => dist(xy[u], xy[w]));
      // ขาที่สั้นเกินเกณฑ์ยอมได้ ถ้ามันเป็นขาที่มีอยู่ในเส้นทางเดิมอยู่แล้ว
      //
      // การคืนจุดคือการ "กลับไปเป็นเหมือนเดิม" ไม่ใช่การสร้างของใหม่
      // ถ้าห้ามเพราะขาสั้น ก็เท่ากับยอมให้การลดจุดทำลายเส้นทางถาวร
      // (วัดกับสามเหลี่ยม: เส้นทางเดิมมีขา 0.10 ม. อยู่แล้ว พอห้ามคืน
      //  มุมกลายเป็น 62.8° ทั้ง 16 จุด)
      const bad = pairs.some(([u, w], k) => legs[k] < legFloor && Math.abs(u - w) > 1);
      if (bad) return;
      const minLeg = Math.min(...legs);
      const worst = side === 'L'
        ? Math.max(turnAt(xy[a], xy[j], xy[b]), turnAt(xy[j], xy[b], xy[c]))
        : Math.max(turnAt(xy[a], xy[b], xy[j]), turnAt(xy[b], xy[j], xy[c]));
      // ลดมุมได้มากที่สุดก่อน แล้วค่อยดูว่าขายังยาวพอ
      const score = -worst + Math.min(minLeg, 2) * 0.5;
      if (score > pickScore) { pickScore = score; pick = j; pickSide = side; }
    };
    let pickSide = 'L';
    for (let j = a + 1; j < b; j += 1) consider(j, 'L');
    for (let j = b + 1; j < c; j += 1) consider(j, 'R');

    if (pick < 0) { hopeless.add(b); continue; }
    if (pickSide === 'L') cur.splice(at, 0, pick); else cur.splice(at + 1, 0, pick);
  }

  return cur;
}

export function simplifyPath(points, opts = {}) {
  const tolerance = Number(opts.tolerance) > 0 ? Number(opts.tolerance) : 0.2;
  const minLegLength = Number(opts.minLegLength) > 0 ? Number(opts.minLegLength) : 0;
  const keepOut = opts.keepOut || [];

  if (!points || points.length < 3) {
    return { points: (points || []).slice(), removed: 0, minLeg: 0, maxError: 0, shortRuns: 0, restored: 0 };
  }

  const frame = makeLocalFrame(points[0]);
  const xy = points.map(frame.toXY);

  let idx = douglasPeucker(xy, tolerance);
  idx = dropRedundantShortLegs(xy, idx, minLegLength);

  if (idx.length > 2) {
    const subXy = idx.map((i) => xy[i]);
    idx = douglasPeucker(subXy, tolerance).map((k) => idx[k]);
  }

  const beforeKeepOut = idx.length;
  idx = enforceKeepOut(points, idx, keepOut);
  const restored = idx.length - beforeKeepOut;

  // ---- กันไม่ให้ส่วนโค้งถูกลดจุดจนกลายเป็นมุมแหลม ----
  //
  // ตัวลดจุดตัดสินจาก "ระยะเบี่ยง" อย่างเดียว จุดบนส่วนโค้งจึงถูกมองว่าเกิน
  // เสมอ เพราะห่างจากคอร์ดแค่ไม่กี่เซนติเมตร  พอตัดจุดเว้นจุด มุมต่อจุด
  // จะเพิ่มเป็นสองเท่าจนบอร์ดสั่งหยุดหมุน
  //
  //     โค้งรัศมี 1.62 ม. จุดห่าง 1.0 ม. -> หัก 36°/จุด (ผ่าน)
  //     ตัดเว้นจุด จุดห่าง 2.0 ม.        -> หัก 72°/จุด (หยุดหมุน)
  //
  // ทำสองชั้น: กันจุดที่ "กำลังปั้นโค้ง" ไว้ก่อน แล้วค่อยคืนจุดที่ยังพลาด
  // (ต้องสั่งมาเท่านั้น หน้าวางแผนปกติจึงไม่เปลี่ยนพฤติกรรม)
  const maxTurnDeg = Number(opts.maxTurnDeg) || 0;
  const beforeTurn = idx.length;
  if (maxTurnDeg > 0) {
    /**
     * เกณฑ์ว่าจุดไหน "กำลังปั้นโค้ง" จึงห้ามตัด
     *
     * ต้องต่ำกว่ามุมต่อจุดของส่วนโค้งที่ละเอียดที่สุดที่เราวางไว้
     * ไม่งั้นจุดที่ซอยถี่จะถูกตัดทิ้งจนโค้งกลับไปหยาบเหมือนเดิม
     *
     *      โค้งรัศมี 1.78 ม. จุดห่าง 1.0 ม. -> หัก 33°/จุด
     *      โค้งรัศมี 1.78 ม. จุดห่าง 0.5 ม. -> หัก 16°/จุด   <-- เกณฑ์ 20° ตัดทิ้งหมด
     */
    const keepDeg = Number(opts.curveKeepDeg) > 0
      ? Number(opts.curveKeepDeg)
      : maxTurnDeg * (Number(opts.curveKeepRatio) || 0.34);
    idx = keepCurvePoints(xy, idx, keepDeg);
    idx = enforceTurnLimit(xy, idx, maxTurnDeg, minLegLength);
    // เก็บกวาดจุดที่ชิดกันจนบอร์ดแยกไม่ออก แต่ต้องไม่ทำให้เกิดมุมแหลมใหม่
    idx = dropTinyLegs(xy, idx, Number(opts.tinyLegM) || 0.3, maxTurnDeg);
  }
  const turnRestored = idx.length - beforeTurn;

  const out = idx.map((i) => points[i]);

  // ---- วัดผลลัพธ์เพื่อแสดงบน UI ----
  let minLeg = Infinity;
  const legs = [];
  for (let i = 0; i < out.length - 1; i++) {
    const d = distanceM(out[i], out[i + 1]);
    legs.push(d);
    minLeg = Math.min(minLeg, d);
  }
  if (!isFinite(minLeg)) minLeg = 0;

  // จำนวน "ขาสั้นติดกันเกิน 2 ขา" — ตัวชี้วัดตรงที่สุดว่าเส้นทางจะทำให้รถเลื้อยไหม
  let shortRuns = 0;
  let run = 0;
  legs.forEach((d) => {
    if (d < minLegLength) {
      run += 1;
      if (run === 3) shortRuns += 1;
    } else {
      run = 0;
    }
  });


  // ---- ขั้นสุดท้าย: ลบ "หนาม" ที่ทำให้รถต้องกลับตัวเพื่อขยับไม่กี่เซนติเมตร ----
  //
  // ตัวเดินอ้อมสิ่งกีดขวางใช้ระยะเผื่อสองค่าที่ไม่ตรงกัน (ขยาย 0.5 ม. ตอนหาจุดตัด
  // แต่ดันจุดออกอีก 0.2 ม. ตอนเลาะขอบ) เส้นทางจึงมีจุดที่ "เลยไปแล้วถอยกลับ"
  // ราว 20 ซม. ซึ่งบังคับให้รถหักเกือบ 180° โดยไม่ได้ระยะทางอะไรเลย
  //
  // ลบทีหลังปลอดภัยกว่าไปแก้ตัวเดินอ้อม เพราะตัวเดินอ้อมผ่านการทดสอบสุ่ม
  // มาแล้ว 200 รอบ  และการลบทุกครั้งจะตรวจก่อนว่าขาที่เกิดใหม่ยังไม่ชน
  const despiked = removeSpikes(out, keepOut);

  // ---- ลบจุดที่ชิดกันจนบอร์ดแยกไม่ออก ----
  const gapped = mergeTinyLegs(despiked.points, keepOut, Number(opts.minWaypointGap) || 0);

  // ---- ลบมุมที่รถต้อง "หยุดหมุนอยู่กับที่" ด้วยการใส่ส่วนโค้ง ----
  //
  // ArduPilot หยุดหมุนเมื่อมุมเกิน WP_PIVOT_ANGLE (60°) ซึ่งเส้นทางกวาดพื้นที่
  // มีเยอะมาก ทั้งที่ปลายแถวและรอบสิ่งกีดขวาง  ทุกครั้งที่หยุดหมุนคือเสียเวลา
  // และถ้ามีพ่วงท้ายจะพับทันที
  //
  // ใส่เฉพาะมุมที่มีที่พอ (ขายาวพอให้เหลือช่วงตรงคั่น) และตรวจทุกครั้งว่า
  // ส่วนโค้งไม่กินเข้าไปในสิ่งกีดขวาง — มุมที่ไม่มีที่ก็ปล่อยไว้ตามเดิม
  //
  // ปิดเป็นค่าเริ่มต้น — ต้องสั่งเปิดเอง
  // วัดกับแปลงจริงแล้วช่วยลดมุมได้ราว 5-10% (74->67, 97->85, 25->17)
  // แต่ทำให้ความยาวเส้นทางเปลี่ยนไปด้วย ซึ่งบนแปลงเล็ก ๆ อาจเกินเกณฑ์
  // ที่ชุดทดสอบเดิมตั้งไว้ (5%)  หน้าวางแผนปกติจึงคงพฤติกรรมเดิมไว้ทุกประการ
  // ส่วนโหมดพ่วงเปิดใช้ เพราะการหยุดหมุนอยู่กับที่ทำให้พ่วงพับ
  const roundOpts = opts.roundCorners ? (opts.roundCorners === true ? {} : opts.roundCorners) : null;
  const curved = roundOpts
    ? roundCorners(gapped.points, keepOut, { minSpacing: minLegLength || 1.0, ...roundOpts })
    : { points: gapped.points, rounded: 0, skipped: 0, minRadius: Infinity };

  /**
   * ด่านสุดท้าย: ลบจุดซ้ำที่อยู่ติดกัน (ขายาวศูนย์)
   *
   * ที่มา: เส้นทางดิบมี "หนาม" A→B→A ยาว 0.3 ม. ตรงรอยต่อทางอ้อมก้อน
   * ตัวลบหนามตัด B ทิ้งถูกต้อง แต่เหลือ A ซ้ำกันสองตัว  ตัวรวมจุดชิดไม่กล้าลบ
   * เพราะ A อยู่บนขอบเขตเผื่อก้อนพอดี การตรวจ "ขาใหม่ชนเขตไหม" จึงตอบว่าชน
   *
   * แต่จุดซ้ำเป๊ะ ๆ ลบได้เสมอ — ขา A→ถัดไป มีอยู่แล้ว รูปเส้นทางไม่เปลี่ยนเลย
   * ถ้าเก็บไว้ บอร์ดได้ waypoint ที่ทับกันซึ่งทิศของขาหาค่าไม่ได้
   * (วัดกับ a.json แบบข้ามแถว: 7 จุดซ้ำ)
   *
   * เกณฑ์ 5 ซม. ไม่ใช่ 0
   * --------------------
   * บอร์ดเก็บพิกัดเป็นจำนวนเต็ม (องศา x 1e7) ซึ่งละเอียดราว 1.1 ซม.
   * จุดที่ห่างกันไม่ถึงเท่านั้นจึงกลายเป็นจุดเดียวกันบนบอร์ดอยู่ดี
   * (เจอจริงบนแปลงสนามกอล์ฟ: คู่ที่ห่างกัน 1.09 ซม. ซึ่งเกณฑ์ 1 ซม. จับไม่ได้)
   * 5 ซม. ยังห่างจาก WP_RADIUS (30 ซม.) หกเท่า จึงไม่ไปแตะขาที่มีความหมายจริง
   */
  const finalPts = [];
  for (const p of curved.points) {
    const q = finalPts[finalPts.length - 1];
    if (q && distanceM(q, p) < 0.05) continue;
    finalPts.push(p);
  }
  // จุดสุดท้ายต้องเป็นจุดจบจริงเสมอ (ถ้าซ้ำกับตัวก่อนหน้า ให้ใช้ตัวจริงแทน)
  const lastPt = curved.points[curved.points.length - 1];
  if (curved.points.length >= 2 && finalPts.length < 2) {
    // ต้องมีจุดเริ่มกับจุดจบแยกกันเสมอ แม้จะทับที่เดียวกัน (สัญญาเดิมของตัวลดจุด)
    finalPts.push(lastPt);
  } else if (curved.points.length && finalPts[finalPts.length - 1] !== lastPt) {
    finalPts[finalPts.length - 1] = lastPt;
  }

  /**
   * ความคลาดต้องวัดกับเส้นที่ส่งขึ้นรถจริง ไม่ใช่วัดกลางทาง
   *
   * เดิมคำนวณทันทีหลังขั้น Douglas-Peucker ซึ่งยังเหลืออีกสามขั้นที่ขยับเส้นได้อีก
   * (ลบหนาม · รวมจุดที่ชิดกันกว่า WP_RADIUS · ใส่ส่วนโค้งแทนมุมที่ต้องหยุดหมุน)
   * ตัวเลขที่โชว์จึงต่ำกว่าความจริง  วัดกับแปลงจริงผ่านแผงแบบแผนเส้นทาง:
   * แอปบอก 0.16 ม. แต่เส้นที่ส่งขึ้นรถจริงเบี่ยงถึง 0.50 ม. (ต่ำไป 34 ซม.)
   *
   * ผู้ใช้ตั้ง "ค่าคลาดเคลื่อนสูงสุด" โดยเชื่อตัวเลขนี้ ถ้ามันโกหกก็ตั้งค่าผิดตาม
   */
  const finalXy = finalPts.map(frame.toXY);
  let maxError = 0;
  if (finalXy.length >= 2) {
    let seg = 0;
    for (let i = 0; i < xy.length; i += 1) {
      // เลื่อนช่วงอ้างอิงไปข้างหน้าเรื่อย ๆ แล้ววัดกับช่วงนี้และช่วงถัดไป
      // (จุดเดิมหนึ่งจุดอาจตกอยู่ระหว่างรอยต่อของสองช่วงบนเส้นใหม่)
      let best = Infinity;
      for (let k = Math.max(0, seg - 1); k < Math.min(finalXy.length - 1, seg + 2); k += 1) {
        const d = pointToSegmentDist(xy[i], finalXy[k], finalXy[k + 1]);
        if (d < best) { best = d; if (k > seg) seg = k; }
      }
      if (best > maxError) maxError = best;
    }
  }

  return {
    points: finalPts,
    removed: points.length - finalPts.length,
    duplicatesRemoved: curved.points.length - finalPts.length,
    turnRestored,
    cornersRounded: curved.rounded,
    cornersSkipped: curved.skipped,
    cornerMinRadius: curved.minRadius,
    tinyLegsMerged: gapped.merged,
    minLeg,
    maxError,
    shortRuns,
    restored,
    spikesRemoved: despiked.removed,
    spikesKept: despiked.kept,
  };
}

/**
 * ตรวจว่าเส้นทางนี้เสี่ยงทำให้รถวิ่งเลื้อยหรือไม่ คืนค่ารายการคำเตือนภาษาไทย
 *
 * เกณฑ์ตัดสินคือ "ขาสั้นเรียงติดกันหลายขา" ไม่ใช่ "มีขาสั้นอยู่บ้าง"
 * เพราะภารกิจ Survey ของ Mission Planner เองก็มีขาสั้น 0.49 เมตรที่หัวแถวเป็นครึ่งหนึ่งของทั้งภารกิจ
 * แต่ขาสั้นเหล่านั้นสลับกับขายาว 100 เมตรเสมอ ไม่ได้เรียงติดกัน
 */
/**
 * เส้นทางที่บอร์ดจะวิ่งจริง หลังข้ามจุดที่ชิดกันกว่า WP_RADIUS
 *
 * ArduPilot ถือว่าถึงจุดแล้วเมื่อเข้าใกล้กว่า WP_RADIUS แล้วเปลี่ยนเป้าไปจุด
 * ถัดไปทันที ถ้าจุดถัดไปอยู่ในรัศมีเดียวกันอยู่แล้วก็ถือว่าถึงพร้อมกันและ
 * ข้ามไปเลย รถจึงไม่เคยวิ่งผ่านจุดที่ถูกข้าม แต่ตัดตรงไปจุดที่เหลือแทน
 *
 * เรื่องนี้สำคัญกว่าที่คิด: ถ้าจุดที่ถูกข้ามคือจุดที่วางไว้เพื่ออ้อมก้อน
 * รถจะตัดตรงเข้าหาก้อนทันที และบอร์ดไม่รู้จักสิ่งกีดขวางเลย
 *
 * @param {Array<[number,number]>} points เส้นทางที่ส่งขึ้นรถ
 * @param {number} wpRadius WP_RADIUS ของบอร์ด (เมตร)
 * @returns {Array<[number,number]>} จุดที่บอร์ดจะวิ่งถึงจริง
 */
/**
 * ตัวรถจะทับสิ่งกีดขวางไหม — ทั้งตอนวิ่งตรงและตอนหยุดหมุนอยู่กับที่
 *
 * ทำไมต้องมีตัวนี้แยกจาก countObstacleCrossings
 * --------------------------------------------
 * ตัวนั้นตรวจว่า "เส้น" ตัดผ่านก้อนไหม ซึ่งเป็นเส้นทางของบอร์ด RTK
 * แต่ของที่ชนก้อนจริงคือ "ตัวรถ" ซึ่งกว้าง 1 เมตร
 *
 * ระยะเผื่อค่าเริ่มต้นคือ 0.30 ม. ซึ่งน้อยกว่าครึ่งความกว้างของรถ (0.50 ม.)
 * แปลว่าข้างรถล้ำเข้าไปในก้อน 0.20 ม. ตั้งแต่วิ่งตรง ๆ แล้ว
 * (วัดกับแปลงจริง a.json: 198 จุดจาก 306 จุด)
 *
 * ที่หนักกว่าคือจุดที่บอร์ดสั่งหยุดหมุนอยู่กับที่ ตัวรถจะกวาดเป็นวงกลม
 * รัศมี 0.86 ม. รอบบอร์ด ถ้าจุดนั้นห่างก้อนแค่ 0.30 ม. ก็กวาดโดนเต็ม ๆ
 *
 * @param {Array<[number,number]>} points เส้นทางที่จะส่งขึ้นรถ
 * @param {Array<Array<[number,number]>>} obstacles รูปก้อนดิบ (ไม่ขยายขอบ)
 * @param {object} opts
 * @param {number} opts.halfWidth    ครึ่งความกว้างตัวรถ (เมตร)
 * @param {number} opts.pivotRadius  รัศมีที่ตัวรถกวาดตอนหมุนกับที่ (เมตร)
 * @param {number} opts.pivotAngleDeg WP_PIVOT_ANGLE ของบอร์ด
 * @returns {{bodyHits:number, pivotHits:number, pivotStops:number, minDistM:number}}
 */
/**
 * ถ้าปิดการหมุนอยู่กับที่ (WP_PIVOT_ANGLE = 0) รถจะเบี่ยงออกจากเส้นทางแค่ไหน
 *
 * ArduPilot ที่ตั้ง WP_PIVOT_ANGLE = 0 จะไม่หยุดหมุนเลย แต่เลี้ยวผ่านหัวมุม
 * ด้วยรัศมีวงเลี้ยวของตัวรถ (TURN_RADIUS) แทน  ผลคือมันจะ "ลัดมุม" โดยเริ่ม
 * เลี้ยวก่อนถึงจุด และไปบรรจบเส้นทางอีกทีหลังผ่านจุดไปแล้ว
 *
 * ระยะที่ลัด (จากหัวมุมถึงจุดที่เริ่มเลี้ยว) คือ
 *
 *      T = R / tan(มุมภายใน / 2)
 *
 * ตัวเลขนี้ระเบิดเมื่อมุมเข้าใกล้ 180° ซึ่งเป็นเรื่องที่มองข้ามง่ายมาก
 *
 *      มุมหัก  90°  ->  T = 1.0 R      หักศอกธรรมดา ลัดนิดเดียว
 *      มุมหัก 120°  ->  T = 1.7 R
 *      มุมหัก 166°  ->  T = 8.1 R      รัศมี 1 ม. = เบี่ยงออก 8 เมตร
 *      มุมหัก 175°  ->  T =  23 R
 *
 * แปลว่าการปิดการหมุนไม่ใช่ทางลัดที่ปลอดภัย ถ้าเส้นทางยังมีมุมกลับหัวอยู่
 * รถจะกวาดออกนอกเส้นทางเป็นสิบเมตร ซึ่งอันตรายกว่าการหยุดหมุนมาก
 *
 * @param {Array<[number,number]>} points เส้นทางที่จะส่งขึ้นรถ
 * @param {number} turnRadius รัศมีวงเลี้ยวของตัวรถ (TURN_RADIUS, เมตร)
 * @returns {{maxSwingM:number, index:number, maxTurnDeg:number, over2m:number}}
 */
export function pivotFreeSwing(points, turnRadius) {
  const R = Number(turnRadius) || 0;
  const blank = { maxSwingM: 0, index: -1, maxTurnDeg: 0, over2m: 0 };
  if (!points || points.length < 3 || !(R > 0)) return blank;

  let maxSwingM = 0;
  let index = -1;
  let maxTurnDeg = 0;
  let over2m = 0;

  for (let i = 1; i < points.length - 1; i += 1) {
    const turn = Math.abs(angleDiff(
      bearingDeg(points[i - 1], points[i]), bearingDeg(points[i], points[i + 1])
    ));
    if (turn < 1) continue;
    const interiorRad = ((180 - turn) * Math.PI) / 180;
    const t = Math.tan(interiorRad / 2);
    // มุม 180° เป๊ะ ๆ คือย้อนกลับทางเดิม เลี้ยวผ่านไม่ได้เลย
    const swing = t > 1e-6 ? R / t : Infinity;
    if (swing > 2) over2m += 1;
    if (swing > maxSwingM) {
      maxSwingM = swing;
      index = i;
      maxTurnDeg = turn;
    }
  }
  return { maxSwingM, index, maxTurnDeg, over2m };
}

export function checkVehicleClearance(points, obstacles, opts = {}) {
  const halfWidth = Number(opts.halfWidth) || 0;
  const pivotRadius = Number(opts.pivotRadius) || 0;
  const pivotAngleDeg = Number(opts.pivotAngleDeg) || 60;
  const blank = { bodyHits: 0, pivotHits: 0, pivotStops: 0, minDistM: Infinity };
  if (!points || points.length < 2 || !obstacles || obstacles.length === 0) return blank;

  const frame = makeLocalFrame(points[0]);
  const rings = obstacles
    .filter((o) => o && o.length >= 3)
    .map((o) => o.map((p) => frame.toXY(p)));
  if (!rings.length) return blank;

  // กรองด้วยกรอบสี่เหลี่ยมก่อน ไม่งั้นแปลงที่มี 33 ก้อนจะช้ามาก
  const boxes = rings.map((r) => {
    const xs = r.map((q) => q[0]);
    const ys = r.map((q) => q[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  });

  const inside = (q, ring) => {
    let on = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if ((yi > q[1]) !== (yj > q[1])
        && q[0] < ((xj - xi) * (q[1] - yi)) / (yj - yi + 1e-18) + xi) on = !on;
    }
    return on;
  };

  /** ระยะจากจุดถึงขอบก้อนที่ใกล้ที่สุด (อยู่ในก้อน = 0) */
  const distTo = (p, reach) => {
    const q = frame.toXY(p);
    let best = Infinity;
    for (let k = 0; k < rings.length; k += 1) {
      const [x0, y0, x1, y1] = boxes[k];
      if (q[0] < x0 - reach || q[0] > x1 + reach || q[1] < y0 - reach || q[1] > y1 + reach) continue;
      const ring = rings[k];
      if (inside(q, ring)) return 0;
      for (let i = 0; i < ring.length; i += 1) {
        best = Math.min(best, pointToSegmentDist(q, ring[i], ring[(i + 1) % ring.length]));
      }
    }
    return best;
  };

  const reach = Math.max(halfWidth, pivotRadius) + 1;
  let bodyHits = 0;
  let pivotHits = 0;
  let pivotStops = 0;
  let minDistM = Infinity;

  for (let i = 0; i < points.length; i += 1) {
    const d = distTo(points[i], reach);
    minDistM = Math.min(minDistM, d);
    if (halfWidth > 0 && d < halfWidth) bodyHits += 1;
    if (i > 0 && i < points.length - 1) {
      const turn = Math.abs(angleDiff(
        bearingDeg(points[i - 1], points[i]), bearingDeg(points[i], points[i + 1])
      ));
      if (turn > pivotAngleDeg) {
        pivotStops += 1;
        if (pivotRadius > 0 && d < pivotRadius) pivotHits += 1;
      }
    }
  }
  if (!Number.isFinite(minDistM)) minDistM = Infinity;
  return { bodyHits, pivotHits, pivotStops, minDistM };
}

export function boardVisiblePath(points, wpRadius) {
  if (!points || points.length < 3 || !(wpRadius > 0)) return points || [];
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i += 1) {
    if (distanceM(out[out.length - 1], points[i]) >= wpRadius) out.push(points[i]);
  }
  out.push(points[points.length - 1]);
  return out;
}

export function auditPath(points, { wpRadius = 2.0 } = {}) {
  const warnings = [];
  if (!points || points.length < 3) return warnings;

  const legs = [];
  for (let i = 0; i < points.length - 1; i++) legs.push(distanceM(points[i], points[i + 1]));

  // นับช่วงที่มีขาสั้นกว่า WP_RADIUS เรียงติดกันตั้งแต่ 3 ขาขึ้นไป
  const threshold = wpRadius * 1.5;
  let runs = 0;
  let longestRun = 0;
  let run = 0;
  legs.forEach((d) => {
    if (d < threshold) {
      run += 1;
      if (run === 3) runs += 1;
      longestRun = Math.max(longestRun, run);
    } else {
      run = 0;
    }
  });

  if (runs > 0) {
    warnings.push(
      `พบ ${runs} ช่วงที่จุดถี่ติดกัน (สั้นกว่า ${threshold.toFixed(1)} ม. ต่อเนื่องสูงสุด ${longestRun} ขา) — ` +
        `WP_RADIUS = ${wpRadius} ม. รถจะข้ามจุดทันทีและเกิดอาการส่าย ควรเพิ่ม "ระยะขาสั้นสุด"`
    );
  }

  let sharp = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const turn = Math.abs(angleDiff(bearingDeg(points[i - 1], points[i]), bearingDeg(points[i], points[i + 1])));
    if (turn > 60) sharp++;
  }
  if (sharp > 0) {
    warnings.push(`มี ${sharp} มุมที่หักเกิน 60° (WP_PIVOT_ANGLE) รถจะหยุดหมุนตัวก่อนไปต่อ ซึ่งเป็นเรื่องปกติของการกลับหัวแถว`);
  }

  if (points.length > 700) {
    warnings.push(`จำนวนจุด ${points.length} จุด มากเกินไปสำหรับการอัปโหลดผ่านวิทยุ 57600 baud`);
  }

  return warnings;
}

/**
 * เส้นทางหลุดออกนอกขอบเขตที่ผู้ใช้วาดไปไกลแค่ไหน
 *
 * ทำไมต้องมี
 * ---------
 * ตัวสร้างเส้นทางบางแบบยอมออกนอกแปลงเมื่อไม่มีทางอื่นจริง ๆ (เช่นก้อนคร่อม
 * ขอบแปลงจนช่องที่เหลือแคบกว่าระยะเผื่อ) ซึ่งเป็นการเลือกที่ตั้งใจ — ความ
 * ปลอดภัยของตัวรถมาก่อนกรอบที่วาด  แต่เดิมไม่มีใครบอกผู้ใช้เลยสักที่
 * ทั้งที่นอกแปลงอาจเป็นถนน  วัดกับแปลงจริงเจอหลุดไป 1.6 เมตร
 *
 * คืนจำนวนจุดที่หลุด และระยะที่ไกลที่สุดจากขอบ (เมตร)
 */
export function boundaryEscape(points, polygon, tolM = 0.3) {
  const empty = { count: 0, maxM: 0, firstIndex: -1 };
  if (!points || points.length < 1 || !polygon || polygon.length < 3) return empty;
  let poly;
  let edge;
  try {
    const ring = polygon.map((q) => [q[1], q[0]]);
    if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) {
      ring.push(ring[0]);
    }
    poly = turf.polygon([ring]);
    edge = turf.lineString(ring);
  } catch (e) {
    return empty;
  }

  let count = 0;
  let maxM = 0;
  let firstIndex = -1;
  for (let i = 0; i < points.length; i += 1) {
    try {
      const pt = turf.point([points[i][1], points[i][0]]);
      if (turf.booleanPointInPolygon(pt, poly)) continue;
      const d = turf.pointToLineDistance(pt, edge, { units: 'meters' });
      // เผื่อไว้เล็กน้อย เพราะเส้นทางจงใจแตะขอบ และ turf ปัดเศษระดับเซนติเมตร
      if (d <= tolM) continue;
      count += 1;
      if (firstIndex < 0) firstIndex = i;
      if (d > maxM) maxM = d;
    } catch (e) { /* ข้ามจุดที่คำนวณไม่ได้ */ }
  }
  return { count, maxM, firstIndex };
}
