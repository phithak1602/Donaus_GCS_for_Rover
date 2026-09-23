// ==========================================
// เส้นทางไป-กลับจุดจอด (Station)
// ==========================================
//
// ปัญหาที่หน้างานเจอ
// ----------------
// เส้นทางที่วางไว้ครอบคลุมแค่ "ในแปลง" แต่รถไม่ได้เกิดขึ้นที่หัวแถวเอง
// มันต้องวิ่งจากที่จอดเข้าไปหาจุดแรก และวิ่งกลับที่จอดเมื่อจบงาน
// สองช่วงนี้เดิมไม่มีใครวางให้ บอร์ดจึงลากเส้นตรงจากตำแหน่งปัจจุบันไปจุดแรก
// ซึ่งพาดผ่านอะไรก็ได้ระหว่างทาง รวมถึงสิ่งกีดขวางที่อุตส่าห์วาดไว้แล้ว
//
// ไฟล์นี้จึงวางสองช่วงนั้นให้ โดยใช้ตัวเดินอ้อมชุดเดียวกับที่เส้นทางหลักใช้
// (repairObstacleCrossings) ผลลัพธ์จึงอ้อมด้วยระยะเผื่อเดียวกันเป๊ะ ๆ
// แล้วปัดหัวมุมด้วย roundPivotCorners ชุดเดียวกัน รถจะได้ไม่หยุดหมุนระหว่างทาง
//
// สิ่งที่ไฟล์นี้ตั้งใจ "ไม่ทำ"
// -------------------------
//   · ไม่แตะเส้นทางหลักแม้แต่จุดเดียว — ต่อหัวกับต่อท้ายเท่านั้น
//     เส้นทางหลักอาจเป็นตัวอักษรหรือรูปแบบที่คำนวณมาอย่างประณีต
//     ถ้าไปปัดมุมจุดแรก/จุดสุดท้ายด้วย รูปที่ตั้งใจไว้จะเพี้ยน
//   · ไม่บังคับให้อยู่ในขอบเขตแปลง — ที่จอดมักอยู่นอกแปลงอยู่แล้ว
//
// ทำไมต้องเลาะนอกเขตแปลง
// ---------------------
// ขาเชื่อมที่ลากตรงจากที่จอดไปจุดแรก มักพาดทะลุกลางแปลง ซึ่งเป็นพื้นที่งาน
// ที่เส้นทางหลักวางรอยไว้เป็นระเบียบแล้ว รอยวิ่งเข้า-ออกจึงไปตัดขวางรอยงาน
// และเวลาจะลากแก้เองก็ยาก เพราะเส้นพันกันอยู่กลางกองเส้นทางหลัก
//
// ตอนนี้จึงเลาะนอกเขตแปลงมาก่อน แล้วค่อยเลี้ยวเข้าที่จุดที่ใกล้จุดแรกที่สุด
// ได้เส้นที่โล่ง ลากแก้ง่าย และไม่ทับรอยงาน

import * as turf from '@turf/turf';

import { buildKeepOut, countObstacleCrossings } from './simplify.js';
import { repairObstacleCrossings } from './pathPlanner.js';
import { rowWithRingDetours } from './ringDetour.js';
import { roundPivotCorners } from './pivotTurns.js';
import { angleDiff, bearingDeg, distanceM, pathLengthM } from './geo.js';

/** ค่าตั้งต้น — ที่เดียวจบ จะได้ไม่กระจัดกระจาย */
export const STATION_DEFAULTS = {
  /** ระยะเผื่อรอบสิ่งกีดขวาง (เมตร) — ควรส่งค่าเดียวกับที่เส้นทางหลักใช้ */
  clearanceM: 0.5,
  /** รัศมีที่ใช้ปัดหัวมุมของทางอ้อม */
  cornerRadiusM: 1.0,
  /** รัศมีต่ำสุดที่ยอมปัด — แคบกว่านี้ปล่อยมุมไว้ */
  cornerMinRadiusM: 0.5,
  /** WP_PIVOT_ANGLE ของบอร์ด */
  pivotAngleDeg: 60,
  /** WP_RADIUS ของบอร์ด */
  wpRadiusM: 0.3,
  /**
   * เลาะนอกเขตแปลงไหม (ต้องส่ง polygon มาด้วยถึงจะมีผล)
   *
   * ปิดได้ เพราะบางรูปแปลงการอ้อมรอบนอกไกลกว่าลากตรงมาก เช่นแปลงยาวมาก
   * แล้วที่จอดอยู่กลางด้านยาว  ตัวคำนวณจะถอยไปใช้ทางตรงให้เองถ้าอ้อมแล้วไกลเกิน
   */
  avoidField: true,
  /**
   * อ้อมแล้วยาวได้ไม่เกินกี่เท่าของทางตรง ถึงจะยอมใช้
   *
   * เลาะรอบแปลงใหญ่ ๆ อาจยาวเป็นหลายร้อยเมตรเพื่อเลี่ยงการตัดผ่านไม่กี่สิบเมตร
   * ซึ่งไม่คุ้มทั้งเวลาและน้ำมัน  เกินเกณฑ์นี้ถือว่าไม่คุ้ม กลับไปใช้ทางตรง
   */
  aroundFieldMaxRatio: 3.0,
};

/** ระยะที่ถือว่า "จุดเดียวกัน" — ใกล้กว่านี้ไม่ต้องลากขาเชื่อม */
const SAME_POINT_M = 0.5;

/** turf polygon -> วงขอบแบบ [lat,lng] ที่ตัวเดินอ้อมแนบรูปต้องการ */
function ringsOf(polys) {
  return polys.map((poly) => {
    const g = poly.geometry || poly;
    const ring = g.type === 'MultiPolygon' ? g.coordinates[0][0] : g.coordinates[0];
    return ring.map((c) => [c[1], c[0]]);
  });
}

/** [lat,lng][] -> turf polygon (ปิดวงให้เอง) */
function toTurfPolygon(ring) {
  const cc = [...ring.map((p) => [p[1], p[0]])];
  const a = cc[0];
  const b = cc[cc.length - 1];
  if (Math.abs(a[0] - b[0]) > 1e-12 || Math.abs(a[1] - b[1]) > 1e-12) cc.push(a);
  return turf.polygon([cc]);
}

/**
 * ประตูเข้า-ออกเขตแปลง — จุดบนขอบแปลงที่ใกล้ "จุดในแปลง" ที่สุด
 *
 * ช่วงนอกแปลงเลาะอ้อมมาถึงจุดนี้ แล้วค่อยพุ่งตรงเข้าไปหาจุดในแปลง
 *
 * ทำไมต้องเป็นจุดที่ใกล้ที่สุด ไม่ใช่จุดที่เส้นตรงตัดขอบ
 * ----------------------------------------------------
 * เคยใช้ "จุดที่เส้นตรงจากจุดแรกไปที่จอดตัดขอบแปลง" ซึ่งดูสมเหตุสมผล
 * แต่พอที่จอดอยู่คนละฝั่งกับจุดแรก จุดตัดจะไปอยู่ฝั่งตรงข้าม
 * ช่วง "ประตู -> จุดแรก" จึงยังพาดข้ามแปลงทั้งผืนเหมือนเดิม
 *      (วัดกับแปลง 80x50: ลากตรงทับแปลง 42 ม. · ใช้จุดตัด ก็ยัง 42 ม.)
 * จุดบนขอบที่ใกล้ที่สุดต่างหากที่ทำให้ช่วงในแปลงสั้นที่สุดเท่าที่เป็นไปได้
 *
 * ดันออกไปอีกนิดหลังขอบ เพราะ booleanPointInPolygon นับจุดบนขอบว่าอยู่ข้างใน
 * ตัวเดินอ้อมจะได้ไม่มองว่าปลายทางจมอยู่ในพื้นที่ต้องห้าม
 *
 * @returns {[number,number]|null} null = ไม่ต้องใช้ประตู (เช่นที่จอดอยู่ในแปลง)
 */
function gateNear(insidePt, outsidePt, fieldPoly, pushM) {
  try {
    const inP = turf.point([insidePt[1], insidePt[0]]);
    const outP = turf.point([outsidePt[1], outsidePt[0]]);
    // ทั้งสองจุดอยู่ในแปลง หรือจุดที่ควรอยู่ในแปลงกลับอยู่นอก = ไม่มีอะไรให้อ้อม
    if (!turf.booleanPointInPolygon(inP, fieldPoly)) return null;
    if (turf.booleanPointInPolygon(outP, fieldPoly)) return null;
    const near = turf.nearestPointOnLine(turf.polygonToLine(fieldPoly), inP);
    const cut = [near.geometry.coordinates[1], near.geometry.coordinates[0]];
    if (distanceM(insidePt, cut) < 1e-6) return null;
    const brg = bearingDeg(insidePt, cut);
    const push = turf.destination(turf.point([cut[1], cut[0]]), pushM / 1000, brg,
      { units: 'kilometers' });
    return [push.geometry.coordinates[1], push.geometry.coordinates[0]];
  } catch (e) {
    return null;
  }
}

/**
 * เดินเลาะไปตามวงขอบจากจุดหนึ่งไปอีกจุด เลือกทางที่สั้นกว่าในสองทาง
 *
 * ทำไมต้องเลาะ ไม่ลากตรง
 * ---------------------
 * ตัวเดินอ้อมแนบรูปจะเบี่ยงเฉพาะตอนที่เส้นตรงชนก้อนเท่านั้น ที่เหลือลากตรง
 * เส้นที่ได้จึงพาดกลางที่โล่งห่างจากขอบแปลงไปไกล ๆ แล้วค่อยเฉียดเข้ามุมเดียว
 * ซึ่งเดาทางยากและลากปรับเองลำบาก
 *
 * เดินเลาะขอบทำให้เส้นอยู่ที่เดิมทุกครั้ง เห็นปุ๊บรู้ปั๊บว่าจะไปทางไหน
 * และจุดทุกจุดอยู่บนแนวเดียวกัน ลากทีละจุดได้ง่าย
 *
 * @param {Array<[number,number]>} ringPts วงขอบ (ไม่ต้องปิดวง)
 * @param {[number,number]} from จุดตั้งต้น (จะถูกฉายลงบนวง)
 * @param {[number,number]} to   จุดปลายทาง (จะถูกฉายลงบนวง)
 * @returns {Array<[number,number]>|null} แนวเดินบนวง รวมจุดฉายทั้งสองปลาย
 */
function ringWalk(ringPts, from, to) {
  const n = ringPts.length;
  if (n < 3) return null;
  try {
    const closed = [...ringPts, ringPts[0]].map((p) => [p[1], p[0]]);
    const line = turf.lineString(closed);
    const snap = (p) => {
      const s = turf.nearestPointOnLine(line, turf.point([p[1], p[0]]));
      return {
        pt: [s.geometry.coordinates[1], s.geometry.coordinates[0]],
        i: ((s.properties.index % n) + n) % n,
      };
    };
    const a = snap(from);
    const b = snap(to);
    if (a.i === b.i) return [a.pt, b.pt];

    /** เดินไปข้างหน้า (ตามลำดับจุดในวง) */
    const fwd = [a.pt];
    for (let k = 1, i = (a.i + 1) % n; k <= n; k += 1, i = (i + 1) % n) {
      fwd.push(ringPts[i]);
      if (i === b.i) break;
    }
    fwd.push(b.pt);

    /** เดินย้อนกลับ */
    const back = [a.pt];
    for (let k = 1, i = a.i; k <= n; k += 1, i = (i - 1 + n) % n) {
      back.push(ringPts[i]);
      if (i === (b.i + 1) % n) break;
    }
    back.push(b.pt);

    return pathLengthM(fwd) <= pathLengthM(back) ? fwd : back;
  } catch (e) {
    return null;
  }
}

/** ตัดจุดที่ซ้ำกันติด ๆ ออก (บอร์ดถือว่าถึงพร้อมกันแล้วข้าม) */
function dedupe(points, minGapM) {
  const out = [];
  points.forEach((p) => {
    const last = out[out.length - 1];
    if (last && distanceM(last, p) < minGapM) return;
    out.push(p);
  });
  // ปลายทางต้องถึงจริง ๆ เสมอ ถึงจะชิดจุดก่อนหน้าก็ตาม
  const tail = points[points.length - 1];
  const last = out[out.length - 1];
  if (!last || distanceM(last, tail) > 1e-9) out.push(tail);
  return out;
}

/**
 * ลากหนึ่งขาจาก a ไป b โดยอ้อมสิ่งกีดขวาง
 *
 * @returns {{points: Array<[number,number]>, rounded: number}}
 */
function legBetween(a, b, rawObstacles, bufferedRings, o) {
  const clean = (pts) => countObstacleCrossings(pts, rawObstacles).count === 0;

  /**
   * วิธีแรก: เดินอ้อมแบบแนบรูปทรง (ringDetour)
   *
   * ตัวนี้ออกแบบมาให้ "ทุกช่วงมีรัศมีความโค้งอย่างน้อยเท่ารัศมีวงเลี้ยว"
   * เส้นทางที่ได้จึงไม่มีมุมที่รถต้องหยุดหมุนเลยตั้งแต่แรก ไม่ต้องไปปัดทีหลัง
   * ซึ่งสำคัญมากกับขบวนพ่วง เพราะการหยุดหมุนคือจังหวะที่พ่วงพับ
   */
  if (bufferedRings.length) {
    try {
      const r = rowWithRingDetours(a, b, bufferedRings, {
        radius: o.cornerRadiusM,
        // มุมต่อจุดต้องต่ำกว่าขีดหยุดหมุนของบอร์ด เผื่อไว้ 70%
        arcMaxTurnDeg: Math.max(15, o.pivotAngleDeg * 0.7),
      });
      if (r && !r.blocked && r.points.length >= 2 && clean(r.points)) {
        return { points: dedupe(r.points, Math.max(0.2, o.wpRadiusM)), rounded: r.detours || 0 };
      }
    } catch (e) { /* ถอยไปใช้วิธีถัดไป */ }
  }

  /**
   * วิธีสำรอง: ตัวซ่อมของเส้นทางหลัก
   *
   * ใช้เมื่อวิธีแรกทำไม่ได้ — ปลายทางจมอยู่ในก้อน หรือทางอ้อมสองก้อนซ้อนกัน
   * ตัวนี้รวมก้อนที่ซ้อนกันให้ก่อน แล้วดันปลายที่จมอยู่ในก้อนออกมาที่ขอบ
   * จึงรับมือกรณีพวกนั้นได้ แลกกับเส้นทางที่หักมุมมากกว่า จึงต้องปัดมุมต่อ
   */
  let pts = [a, b];
  if (rawObstacles.length) {
    try {
      pts = repairObstacleCrossings([a, b], rawObstacles, o.clearanceM, null) || [a, b];
    } catch (e) {
      pts = [a, b];
    }
  }
  pts = dedupe(pts, Math.max(0.2, o.wpRadiusM));

  /**
   * ปัดหัวมุมของทางอ้อม แต่ห้ามแตะปลายทั้งสองข้าง
   *
   * roundPivotCorners แก้เฉพาะจุดกลาง จุดแรกกับจุดสุดท้ายถูกคัดลอกตามเดิมเสมอ
   * ขาเชื่อมจึงยังเริ่มที่จุดจอดและจบที่จุดแรกของภารกิจเป๊ะ ๆ
   */
  const done = smoothLeg(pts, rawObstacles, o);
  return { points: done.points, rounded: done.rounded };
}

/**
 * ปัดหัวมุมของขาเชื่อม แต่ห้ามแตะปลายทั้งสองข้าง
 *
 * roundPivotCorners แก้เฉพาะจุดกลาง จุดแรกกับจุดสุดท้ายถูกคัดลอกตามเดิมเสมอ
 * ขาเชื่อมจึงยังเริ่มที่จุดจอดและจบที่จุดแรกของภารกิจเป๊ะ ๆ
 */
function smoothLeg(points, rawObstacles, o) {
  if (!points || points.length < 3 || !(o.cornerRadiusM > 0)) {
    return { points, rounded: 0 };
  }
  try {
    const rr = roundPivotCorners(points, {
      radius: o.cornerRadiusM,
      minRadius: Math.min(o.cornerRadiusM, o.cornerMinRadiusM),
      pivotAngleDeg: o.pivotAngleDeg,
      wpRadius: o.wpRadiusM,
      keepOut: rawObstacles.map((poly) => {
        const ring = poly.geometry.type === 'Polygon'
          ? poly.geometry.coordinates[0]
          : poly.geometry.coordinates[0][0];
        return ring.map((c) => [c[1], c[0]]);
      }),
    });
    if (rr.points && rr.points.length >= 2) {
      return { points: rr.points, rounded: rr.rounded || 0 };
    }
  } catch (e) { /* ปัดไม่ได้ก็ใช้ของเดิม */ }
  return { points, rounded: 0 };
}

/** มุมที่รถต้องหักตรงรอยต่อระหว่างขาเชื่อมกับเส้นทางหลัก */
function joinTurnDeg(before, at, after) {
  if (!before || !at || !after) return 0;
  if (distanceM(before, at) < 1e-6 || distanceM(at, after) < 1e-6) return 0;
  return Math.abs(angleDiff(bearingDeg(before, at), bearingDeg(at, after)));
}

/**
 * สรุปผลของขาเชื่อมคู่หนึ่ง — ใช้ทั้งตอนคำนวณใหม่และตอนผู้ใช้ลากแก้เอง
 *
 * แยกออกมาเพื่อให้ตัวเลขที่ผู้ใช้เห็นมาจากที่เดียวกันเสมอ ไม่ว่าเส้นทางจะมาจาก
 * ตัวคำนวณหรือจากนิ้วผู้ใช้ ถ้าคิดคนละที่ เลขจะเริ่มเพี้ยนออกจากกันเมื่อแก้ทีหลัง
 */
function summarize(approach, ret, mission, rawObstacles, o) {
  const warnings = [];
  const crossA = countObstacleCrossings(approach, rawObstacles).count;
  const crossB = countObstacleCrossings(ret, rawObstacles).count;
  if (crossA + crossB > 0) {
    warnings.push(
      `อันตราย: เส้นทางไป-กลับจุดจอดยังตัดผ่านสิ่งกีดขวาง ${crossA + crossB} ช่วง — `
      + 'ลากจุดบนเส้นทางให้พ้นก้อน หรือย้ายจุดจอด'
    );
  }

  /**
   * มุมตรงรอยต่อกับเส้นทางหลัก
   *
   * ตั้งใจไม่ปัดมุมนี้ให้ เพราะต้องแก้จุดแรก/จุดสุดท้ายของเส้นทางหลักด้วย
   * ซึ่งจะทำให้รูปที่ตั้งใจวางไว้ (เช่นเส้นทางแบบตัวอักษร) เพี้ยน
   * บอกให้ผู้ใช้รู้แทน แล้วให้ตัดสินใจเองว่าจะย้ายจุดจอดหรือลากแก้
   */
  const joinIn = joinTurnDeg(approach[approach.length - 2], mission[0], mission[1]);
  const joinOut = joinTurnDeg(mission[mission.length - 2], mission[mission.length - 1], ret[1]);
  const worstJoin = Math.max(joinIn, joinOut);
  if (worstJoin > o.pivotAngleDeg) {
    warnings.push(
      `รอยต่อกับเส้นทางหลักหักถึง ${worstJoin.toFixed(0)}° รถจะหยุดหมุนอยู่กับที่ 1 ครั้ง `
      + '— ย้ายจุดจอดให้เข้าหาแนวแถวแรกมากขึ้นจะช่วยได้'
    );
  }

  /** มุมบนขาเชื่อมเองที่ทำให้รถต้องหยุดหมุน — ผู้ใช้ลากเองแล้วมุมชันได้ง่ายมาก */
  const sharpOf = (pts) => {
    let n = 0;
    for (let i = 1; i < pts.length - 1; i += 1) {
      if (joinTurnDeg(pts[i - 1], pts[i], pts[i + 1]) > o.pivotAngleDeg) n += 1;
    }
    return n;
  };
  const sharp = sharpOf(approach) + sharpOf(ret);
  if (sharp > 0) {
    warnings.push(
      `มีมุมบนเส้นทางไป-กลับที่รถต้องหยุดหมุนอยู่กับที่ ${sharp} จุด `
      + '— ลากจุดให้เส้นทางโค้งขึ้น หรือกดคำนวณใหม่ให้ระบบวางให้'
    );
  }

  return {
    ok: true,
    approach,
    ret,
    warnings,
    stats: {
      approachM: pathLengthM(approach),
      returnM: pathLengthM(ret),
      approachPoints: approach.length,
      returnPoints: ret.length,
      crossings: crossA + crossB,
      pivotStops: sharp,
      joinTurnDeg: worstJoin,
      straightM: distanceM(approach[0], mission[0])
        + distanceM(mission[mission.length - 1], ret[ret.length - 1]),
    },
  };
}

/**
 * สร้างขาเชื่อม "จุดจอด -> จุดแรก" และ "จุดสุดท้าย -> จุดจอด"
 *
 * @param {object} input
 * @param {[number,number]} input.station      ที่จอด [lat,lng]
 * @param {Array<[number,number]>} input.waypoints  เส้นทางหลัก
 * @param {Array<Array<[number,number]>>} [input.obstacles]  สิ่งกีดขวาง [lat,lng]
 * @param {number} [input.clearanceM]
 * @param {number} [input.cornerRadiusM]
 * @param {number} [input.cornerMinRadiusM]
 * @param {number} [input.pivotAngleDeg]
 * @param {number} [input.wpRadiusM]
 * @returns {{ok: boolean, approach: Array, ret: Array, warnings: string[], stats: object|null}}
 */
export function buildStationLegs(input = {}) {
  const o = { ...STATION_DEFAULTS, ...input };
  const warnings = [];
  const station = input.station;
  const waypoints = input.waypoints || [];

  if (!station || !Number.isFinite(station[0]) || !Number.isFinite(station[1])) {
    return { ok: false, approach: [], ret: [], warnings: ['ยังไม่มีจุดจอด'], stats: null };
  }
  if (waypoints.length < 2) {
    return {
      ok: false, approach: [], ret: [], stats: null,
      warnings: ['ต้องมีเส้นทางภารกิจก่อน แล้วค่อยต่อเส้นทางไป-กลับจุดจอด'],
    };
  }

  const first = waypoints[0];
  const last = waypoints[waypoints.length - 1];
  const rawObstacles = buildKeepOut(input.obstacles || [], 0);

  const toStart = distanceM(station, first);
  const toEnd = distanceM(station, last);

  // ตัวเดินอ้อมแนบรูปต้องการก้อนที่ "ขยายระยะเผื่อแล้ว" ส่วนด่านตรวจใช้รูปจริง
  const bufferedRings = ringsOf(buildKeepOut(input.obstacles || [], o.clearanceM));

  /**
   * เขตแปลงถือเป็นพื้นที่ต้องห้ามของ "ช่วงนอกแปลง"
   *
   * ขยายออกเท่าระยะเผื่อ เพื่อให้เลาะห่างจากขอบแปลงพอ ๆ กับที่เลาะห่างจากก้อน
   * ถ้าวาดกรอบไม่ครบสามมุมหรือ turf ทำไม่ได้ ก็ถือว่าไม่มี แล้วทำแบบเดิม
   */
  const polygon = input.polygon || [];
  let fieldPoly = null;
  let fieldRings = [];
  if (o.avoidField && polygon.length >= 3) {
    try {
      fieldPoly = toTurfPolygon(polygon);
      const grown = turf.buffer(fieldPoly, o.clearanceM, { units: 'meters' });
      fieldRings = ringsOf([grown || fieldPoly]);
    } catch (e) {
      fieldPoly = null;
      fieldRings = [];
    }
  }

  /**
   * ลากหนึ่งขาโดยเลาะนอกเขตแปลงก่อน แล้วค่อยเลี้ยวเข้า
   *
   * แบ่งเป็นสองท่อน
   *   1. ที่จอด -> ประตู   เลี่ยงทั้งก้อนและเขตแปลง
   *   2. ประตู -> จุดในแปลง  เลี่ยงเฉพาะก้อน (ต้องเข้าแปลงอยู่แล้ว)
   * ถ้าทำไม่ได้หรืออ้อมแล้วไกลเกินเกณฑ์ ก็คืน null ให้ผู้เรียกใช้ทางตรงแทน
   */
  const legAroundField = (inField, outField, reverse) => {
    if (!fieldPoly || !fieldRings.length) return null;
    const gate = gateNear(inField, outField, fieldPoly,
      Math.max(0.5, o.clearanceM + 0.3));
    if (!gate) return null;                       // ที่จอดอยู่ในแปลง ไม่ต้องอ้อม
    if (distanceM(gate, outField) < SAME_POINT_M) return null;

    /**
     * ไต่ขอบแปลงมาเรื่อย ๆ แทนการลากตรงเฉียดมุม
     *
     * แนวเดินคือ  ที่จอด -> ขึ้นขอบ -> ไต่ขอบไปจนถึงประตู -> เลี้ยวเข้าจุดในแปลง
     * วงที่ไต่คือขอบแปลงที่ขยายออกเท่าระยะเผื่อแล้ว จึงชิดขอบแต่ไม่เข้าเขต
     */
    const ring = fieldRings[0];
    const walk = ringWalk(ring, outField, gate);
    if (!walk || walk.length < 2) return null;

    /**
     * เว้นที่ว่างรอบ "จุดขึ้นขอบ" กับ "ประตู" ไว้ให้ตัวปัดมุม
     *
     * วงขอบที่ turf ขยายให้มามุมมนด้วยจุดถี่ ๆ ห่างกันไม่กี่สิบเซนติเมตร
     * ตรงที่เส้นตรงจากที่จอดมาบรรจบกับวง จึงกลายเป็น "ขายาว 28 ม. เจอขาสั้น
     * 0.38 ม." ซึ่งตัวปัดมุมทำอะไรไม่ได้ เหลือเป็นมุม 68° ที่รถต้องหยุดหมุน
     * ตัดจุดบนวงที่ชิดสองจุดนั้นกว่ารัศมีปัดมุมทิ้ง มุมจะเหลือขายาวทั้งสองข้าง
     */
    const entry = walk[0];
    const trim = Math.max(0.5, o.cornerRadiusM);
    const mid = walk.slice(1)
      .filter((p) => distanceM(p, entry) > trim && distanceM(p, gate) > trim);
    const hug = [outField, entry, ...mid, gate];

    /**
     * ก้อนที่ขวางทางไต่ขอบ
     *
     * ไต่ขอบแล้วอาจไปชนก้อนที่วางไว้ริมแปลงพอดี ให้ตัวซ่อมชุดเดียวกับเส้นทางหลัก
     * ดันให้พ้น แล้วค่อยตรวจซ้ำว่ายังไม่เข้าเขตแปลง ถ้าแก้ไม่ได้ก็ถอยไปวิธีอื่น
     */
    let outerPts = hug;
    if (rawObstacles.length) {
      try {
        outerPts = repairObstacleCrossings(hug, rawObstacles, o.clearanceM, null) || hug;
      } catch (e) {
        outerPts = hug;
      }
    }
    const clean = countObstacleCrossings(outerPts, rawObstacles).count === 0
      && countObstacleCrossings(outerPts, [fieldPoly]).count === 0;

    if (!clean) {
      /**
       * ไต่ขอบไม่สำเร็จ — ถอยไปใช้ตัวเดินอ้อมแนบรูปแบบเดิม
       *
       * ตัวนั้นเลี่ยงก้อนเก่งกว่า แลกกับเส้นที่เดาทางยากกว่า
       * ดีกว่าปล่อยให้เส้นทับก้อนหรือตัดเข้าเขตแปลง
       */
      const outerRaw = [...rawObstacles, fieldPoly];
      const alt = legBetween(outField, gate, outerRaw,
        [...bufferedRings, ...fieldRings], o);
      if (!alt.points.length) return null;
      if (countObstacleCrossings(alt.points, [fieldPoly]).count > 0) return null;
      outerPts = alt.points;
    }

    const inner = legBetween(gate, inField, rawObstacles, bufferedRings, o);
    if (!outerPts.length || !inner.points.length) return null;

    /**
     * เว้นที่ว่างรอบประตูไว้ให้ตัวปัดมุม
     *
     * ท่อนนอกไต่ขอบมาด้วยจุดถี่ ๆ จุดสุดท้ายก่อนถึงประตูจึงห่างแค่ไม่กี่สิบเซนติเมตร
     * ตัวปัดมุมต้องการที่ว่างทั้งสองข้างของมุม พอข้างหนึ่งสั้นขนาดนั้นก็ปัดไม่ได้
     * เหลือเป็นมุมหักศอกที่รถต้องหยุดหมุน
     *      (วัดกับแปลง 80x50: เหลือมุม 119° ขาข้างละ 0.37 ม.)
     */
    const kept = outerPts.filter((p, i) => i === 0 || distanceM(p, gate) > trim);
    if (kept.length < 1) return null;
    const joined = dedupe([...kept, ...inner.points], Math.max(0.2, o.wpRadiusM));

    /**
     * ต้องปัดมุมอีกทีหลังต่อ
     *
     * จุดประตูเป็น "ปลายทาง" ของทั้งสองท่อน ตัวปัดมุมจึงไม่เคยแตะมัน
     * พอต่อกันแล้วมันกลายเป็นจุดกลาง และเป็นมุมที่หักที่สุดของทั้งขา
     * (ไต่ขอบแปลงมาแล้วเลี้ยวเข้าฉาก — วัดได้ 2 จุดหยุดหมุนต่อหนึ่งขา)
     */
    const smoothed = smoothLeg(joined, rawObstacles, o);
    const pts = reverse ? [...smoothed.points].reverse() : smoothed.points;
    return { points: pts, rounded: inner.rounded + smoothed.rounded };
  };

  /**
   * เลือกระหว่าง "เลาะนอกแปลง" กับ "ลากตรง"
   *
   * เลาะรอบแปลงใหญ่ ๆ อาจยาวกว่าลากตรงหลายเท่าเพื่อเลี่ยงการตัดผ่านไม่กี่สิบเมตร
   * ซึ่งไม่คุ้ม จึงยอมใช้เฉพาะตอนที่ยาวไม่เกินเกณฑ์ที่ตั้งไว้
   */
  const pickLeg = (a, b, inField, outField, reverse) => {
    const direct = legBetween(a, b, rawObstacles, bufferedRings, o);
    const around = legAroundField(inField, outField, reverse);
    if (!around) return direct;
    const dLen = pathLengthM(direct.points);
    const aLen = pathLengthM(around.points);
    if (dLen > 0 && aLen > dLen * o.aroundFieldMaxRatio) {
      warnings.push(
        `เลาะนอกเขตแปลงจะไกลกว่าลากตรง ${(aLen / dLen).toFixed(1)} เท่า `
        + '(ยาว ' + `${aLen.toFixed(0)} เทียบกับ ${dLen.toFixed(0)} ม.) จึงใช้ทางตรงแทน`
      );
      return direct;
    }
    return around;
  };

  /**
   * ตัวสร้างทางอ้อมประกอบเส้นจาก "ที่จอด -> ประตู -> จุดในแปลง" เสมอ
   *
   * ขาเข้าเป็นทิศนั้นอยู่แล้ว จึงไม่ต้องกลับด้าน
   * ส่วนขากลับต้องเป็น "จุดในแปลง -> ที่จอด" จึงกลับด้านทีหลัง
   * (เคยสลับสองค่านี้แล้วขาเข้าเริ่มผิดปลาย — ชุดทดสอบจับได้)
   */
  const approachLeg = toStart < SAME_POINT_M ? { points: [station, first], rounded: 0 }
    : pickLeg(station, first, first, station, false);
  const returnLeg = toEnd < SAME_POINT_M ? { points: [last, station], rounded: 0 }
    : pickLeg(last, station, last, station, true);

  const res = summarize(approachLeg.points, returnLeg.points, waypoints, rawObstacles, o);
  return {
    ...res,
    warnings: [...warnings, ...res.warnings],
    /**
     * ติดค่าที่ใช้คำนวณไปกับผลลัพธ์ด้วย
     *
     * ตอนผู้ใช้ลากแก้เอง ตัวปรับค่าต้องใช้เกณฑ์ชุดเดิม (เช่นขีดหยุดหมุนของบอร์ด)
     * ไม่งั้นคำเตือนจะเปลี่ยนไปเองทั้งที่ผู้ใช้ไม่ได้แตะอะไรนอกจากลากจุด
     */
    opts: {
      clearanceM: o.clearanceM,
      cornerRadiusM: o.cornerRadiusM,
      cornerMinRadiusM: o.cornerMinRadiusM,
      pivotAngleDeg: o.pivotAngleDeg,
      wpRadiusM: o.wpRadiusM,
      avoidField: o.avoidField,
      aroundFieldMaxRatio: o.aroundFieldMaxRatio,
    },
  };
}

/**
 * ขาเชื่อมกินกี่จุดที่หัวและท้ายของเส้นทาง
 *
 * นับเฉพาะจุดที่ "เพิ่มเข้ามา" ไม่รวมจุดแรก/จุดสุดท้ายของภารกิจซึ่งใช้ร่วมกัน
 */
export function legRangeOf(legs) {
  if (!legs || !legs.ok) return null;
  return { head: legs.approach.length - 1, tail: legs.ret.length - 1 };
}

/**
 * ปรับขาเชื่อมให้ตรงกับเส้นทางที่ผู้ใช้เพิ่งลากแก้
 *
 * ทำไมต้องมี
 * ---------
 * ขาเชื่อมถูกต่อเข้าไปใน rawWaypoints แล้ว ผู้ใช้จึงลากจุดบนมันได้เหมือน
 * จุดอื่น ๆ  แต่ตัว legs ที่เก็บไว้ยังเป็นรูปเดิม ถ้าไม่อัปเดตตามจะเกิดสองเรื่อง
 *   · เส้นประสีฟ้าบนแผนที่ไม่ตรงกับเส้นทางจริง — หลอกตาผู้ใช้
 *   · ระบบมองว่าขาเชื่อม "หลุด" ไปแล้ว ปุ่มถอดออกจะหายไปทั้งที่ยังต่ออยู่
 *
 * @param {Array} waypoints เส้นทางหลังแก้แล้ว
 * @param {object} legs     ขาเชื่อมเดิม
 * @param {number} head     จำนวนจุดหัวหลังแก้
 * @param {number} tail     จำนวนจุดท้ายหลังแก้
 * @param {object} [opts]   { obstacles, pivotAngleDeg }
 */
export function resyncStationLegs(waypoints, legs, head, tail, opts = {}) {
  if (!legs || !legs.ok) return legs;
  const o = { ...STATION_DEFAULTS, ...legs.opts, ...opts };
  // ต้องเหลือจุดของภารกิจอย่างน้อยสองจุดอยู่ตรงกลาง ไม่งั้นมันไม่ใช่ "ขาเชื่อม" แล้ว
  if (head < 1 || tail < 1 || waypoints.length < head + tail + 2) return legs;
  const approach = waypoints.slice(0, head + 1);
  const ret = waypoints.slice(waypoints.length - tail - 1);
  const mission = waypoints.slice(head, waypoints.length - tail);
  const rawObstacles = buildKeepOut(opts.obstacles || [], 0);
  return { ...summarize(approach, ret, mission, rawObstacles, o), opts: { ...o, obstacles: undefined } };
}

/**
 * ต่อขาเชื่อมเข้ากับเส้นทางหลัก
 *
 * จุดแรกของภารกิจคือจุดสุดท้ายของขาขาเข้า และจุดสุดท้ายของภารกิจคือจุดแรก
 * ของขาขากลับ จึงต้องตัดจุดซ้ำออกข้างละหนึ่ง ไม่งั้นบอร์ดเจอจุดซ้อนกัน
 */
export function attachStationLegs(waypoints, legs) {
  if (!legs || !legs.ok) return waypoints;
  return [
    ...legs.approach.slice(0, -1),
    ...waypoints,
    ...legs.ret.slice(1),
  ];
}

/**
 * ขาเชื่อมยังติดอยู่กับเส้นทางนี้ไหม
 *
 * ผู้ใช้กดคำนวณเส้นทางใหม่เมื่อไรก็ได้ ซึ่งจะล้างขาเชื่อมทิ้งไปเงียบ ๆ
 * แผงจึงต้องดูจากเส้นทางจริงทุกครั้ง ไม่ใช่จำสถานะไว้เอง ไม่งั้นปุ่มจะโกหก
 */
export function legsAttached(waypoints, legs) {
  if (!legs || !legs.ok || !waypoints || waypoints.length < 3) return false;
  const head = legs.approach.length - 1;
  const tail = legs.ret.length - 1;
  if (head < 1 || tail < 1 || waypoints.length < head + tail + 2) return false;
  /**
   * ต้องเทียบทุกจุด ไม่ใช่แค่จุดแรกกับจุดสุดท้าย
   *
   * เดิมเทียบแค่ปลายสองข้าง ซึ่งพลาดได้สองทาง
   *   · ผู้ใช้ลากจุดจอด -> ปลายเปลี่ยน ระบบหาว่าหลุดทั้งที่ยังต่ออยู่
   *   · เส้นทางใหม่ที่บังเอิญเริ่ม/จบที่เดิม -> ระบบหาว่ายังต่ออยู่ แล้วถอดผิดจุด
   */
  const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-12 && Math.abs(a[1] - b[1]) < 1e-12;
  for (let i = 0; i <= head; i += 1) {
    if (!same(waypoints[i], legs.approach[i])) return false;
  }
  const base = waypoints.length - tail - 1;
  for (let i = 0; i <= tail; i += 1) {
    if (!same(waypoints[base + i], legs.ret[i])) return false;
  }
  return true;
}

/** ถอดขาเชื่อมออก คืนเฉพาะเส้นทางหลักเดิม */
export function detachStationLegs(waypoints, legs) {
  if (!legsAttached(waypoints, legs)) return waypoints;
  const head = legs.approach.length - 1;
  const tail = legs.ret.length - 1;
  return waypoints.slice(head, waypoints.length - tail);
}

/** กันไว้เผื่อมีคนเรียกผ่าน default import เหมือนไฟล์อื่นในโฟลเดอร์นี้ */
export default {
  STATION_DEFAULTS, buildStationLegs, attachStationLegs, legsAttached, detachStationLegs,
  legRangeOf, resyncStationLegs,
};
