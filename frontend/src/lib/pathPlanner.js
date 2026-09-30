// ==========================================
// ตัวสร้างเส้นทาง (Coverage / Lawnmower path generator)
// ย้ายออกมาจาก App.jsx เดิม เพื่อให้ทดสอบและแก้ไขได้ง่าย
// ==========================================
//
// การเปลี่ยนแปลงสำคัญเทียบกับเวอร์ชันเดิม
// ---------------------------------------
// เดิม: มีตัวเลือก "ซอยจุด (interpolation)" ที่แทรกจุดทุก ๆ N เมตรลงบนเส้นตรง
//       ทำให้ได้จุด 1,200-1,900 จุด ห่างกัน 0.1-1.4 เมตร -> รถวิ่งเลื้อย
// ใหม่: เลิกแทรกจุดกลางเส้นตรง สร้างเฉพาะ "จุดหักเลี้ยว" เหมือน Mission Planner
//       การหลบสิ่งกีดขวางยังใช้จุดตามขอบเหมือนเดิม แต่จะถูกลดรูปอีกชั้นด้วย
//       simplifyPath() ก่อนอัปโหลด
//
// เส้นทางที่ได้ยังเป็นรูปเดิมทุกประการ ต่างกันแค่ "จำนวนหมุด" ที่ส่งให้รถ

import * as turf from '@turf/turf';

import { joinPassesWithTurns, planHeadland, smoothHeadland, spiralFromRings } from './headland.js';
import { roundPivotCorners } from './pivotTurns.js';
import { rowWithArcDetours } from './arcDetour.js';
import { rowWithRingDetours } from './ringDetour.js';
import { angleDiff, bearingDeg } from './geo.js';

const MAX_POINTS = 30000;

// ---------- helpers ----------

const closeRing = (coords) => {
  const first = coords[0];
  const last = coords[coords.length - 1];
  const isClosed = Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9;
  return isClosed ? [...coords] : [...coords, first];
};

/** [lat,lng][] -> turf polygon */
const toPolygon = (latlngRing) => turf.polygon([closeRing(latlngRing).map((p) => [p[1], p[0]])]);

// ---------- การหลบสิ่งกีดขวางระหว่างสองจุด (Bug algorithm) ----------

export function routeAroundObstacles(pA, pB, obstaclesPolygons, maxDepth = 10, bufferM = 0.5) {
  if (maxDepth <= 0 || !obstaclesPolygons || obstaclesPolygons.length === 0) return [pA, pB];

  const line = turf.lineString([pA, pB]);
  let firstIntersectDist = Infinity;
  let hitObs = null;
  let entryPt = null;
  let exitPt = null;

  for (const obsPoly of obstaclesPolygons) {
    // bufferM = 0 หมายถึงผู้เรียกขยายและรวมก้อนมาให้แล้ว ห้ามขยายซ้ำ
    //
    // เดิมขยายซ้ำเสมอ วงที่เดินจริงจึงใหญ่กว่าวงที่ผู้เรียกใช้รวมก้อนไว้
    // ผลคือเดินอ้อมก้อนหนึ่งแล้ววงนั้นพาดทับอีกก้อนที่อยู่ใกล้ ๆ
    // เส้นทางที่ได้จึงยังทะลุและถูก isClean() ตีตกทิ้ง
    const safeObs = bufferM > 0 ? turf.buffer(obsPoly, bufferM, { units: 'meters' }) : obsPoly;
    if (!safeObs) continue;
    try {
      const intersects = turf.lineIntersect(line, safeObs);
      const pts = intersects.features.map((f) => f.geometry.coordinates);

      if (turf.booleanPointInPolygon(turf.point(pA), safeObs)) pts.push(pA);
      if (turf.booleanPointInPolygon(turf.point(pB), safeObs)) pts.push(pB);

      const uniquePts = [];
      for (const pt of pts) {
        if (!uniquePts.some((u) => Math.abs(u[0] - pt[0]) < 1e-6 && Math.abs(u[1] - pt[1]) < 1e-6)) {
          uniquePts.push(pt);
        }
      }

      if (uniquePts.length >= 2) {
        uniquePts.sort(
          (a, b) =>
            turf.distance(turf.point(pA), turf.point(a)) - turf.distance(turf.point(pA), turf.point(b))
        );

        const mid = turf.midpoint(turf.point(uniquePts[0]), turf.point(uniquePts[uniquePts.length - 1]));
        const slightlyLarger =
          bufferM > 0 ? turf.buffer(obsPoly, bufferM + 0.01, { units: 'meters' }) : obsPoly;

        if (turf.booleanPointInPolygon(mid, slightlyLarger)) {
          const dist = turf.distance(turf.point(pA), turf.point(uniquePts[0]));
          if (dist < firstIntersectDist) {
            firstIntersectDist = dist;
            hitObs = safeObs;
            entryPt = uniquePts[0];
            exitPt = uniquePts[uniquePts.length - 1];
          }
        }
      }
    } catch (e) {
      /* ข้ามรูปทรงที่คำนวณไม่ได้ */
    }
  }

  if (!hitObs) return [pA, pB];

  const ring =
    hitObs.geometry.type === 'Polygon' ? hitObs.geometry.coordinates[0] : hitObs.geometry.coordinates[0][0];

  const N = ring.length - 1;
  const ringLine = turf.lineString(ring);

  /**
   * ดัชนีของ "ช่วงขอบ" ที่จุดนั้นตกอยู่ (ไม่ใช่ดัชนีมุมที่ใกล้ที่สุด)
   *
   * เวอร์ชันเดิมกระโดดจากจุดตัดไปยังมุมที่ใกล้ที่สุดโดยตรง คอร์ดเส้นนั้น
   * ตัดผ่านเนื้อในของรูปทรงเว้าได้ ทำให้เส้นทางที่ "เดินอ้อมแล้ว" ยังทะลุอยู่
   * แล้วถูกตีตกด้วย isClean() จนขานั้นซ่อมไม่หายเลย
   * (การทดสอบแบบสุ่ม 200 รอบจับได้ 3 ขาที่ค้างเพราะเหตุนี้)
   */
  const segIndexOf = (pt) => {
    try {
      const idx = turf.nearestPointOnLine(ringLine, turf.point(pt)).properties.index;
      return ((idx % N) + N) % N;
    } catch (e) {
      return 0;
    }
  };

  const eSeg = segIndexOf(entryPt);
  const xSeg = segIndexOf(exitPt);

  /** เลาะไปตามมุมของขอบจริงทีละมุม ทุกช่วงจึงอยู่บนขอบเสมอ */
  const walk = (forward) => {
    if (eSeg === xSeg) return [entryPt, exitPt];   // อยู่บนช่วงขอบเดียวกัน
    const path = [entryPt];
    let i = forward ? (eSeg + 1) % N : eSeg;
    const stop = forward ? xSeg : (xSeg + 1) % N;
    for (let guard = 0; guard <= N; guard++) {
      path.push(ring[i]);
      if (i === stop) break;
      i = forward ? (i + 1) % N : (i - 1 + N) % N;
    }
    path.push(exitPt);
    return path;
  };

  const pathCW = walk(true);
  const pathCCW = walk(false);

  const pathDist = (p) => {
    let d = 0;
    for (let i = 0; i < p.length - 1; i++) d += turf.distance(turf.point(p[i]), turf.point(p[i + 1]));
    return d;
  };

  const chosenPath = pathDist(pathCW) < pathDist(pathCCW) ? pathCW : pathCCW;
  const restOfPath = routeAroundObstacles(exitPt, pB, obstaclesPolygons, maxDepth - 1, bufferM);
  return [pA, ...chosenPath, ...restOfPath.slice(1)];
}

/**
 * รวบรวมวงขอบทั้งหมดของ polygon ให้เป็นลิสต์ของ ring (แต่ละ ring = [[lng,lat], ...])
 *
 * turf.polygonToLine คืนค่าได้หลายรูปแบบ:
 *   Polygon ไม่มีรู      -> LineString
 *   Polygon มีรู         -> MultiLineString (วงนอก + วงในแต่ละรู)
 *   MultiPolygon        -> FeatureCollection ของสองแบบข้างบน
 * เวอร์ชันเดิมอ่าน geometry.coordinates ตรง ๆ ทำให้ได้ ring ซ้อนชั้นแล้วพัง
 * ตอนที่พื้นที่มีสิ่งกีดขวาง (เจาะรู)
 */
function collectRings(polygon) {
  const rings = [];
  const pushGeom = (geom) => {
    if (!geom) return;
    if (geom.type === 'LineString') rings.push(geom.coordinates);
    else if (geom.type === 'MultiLineString') geom.coordinates.forEach((r) => rings.push(r));
  };

  try {
    const line = turf.polygonToLine(polygon);
    if (line.type === 'FeatureCollection') turf.featureEach(line, (f) => pushGeom(f.geometry));
    else pushGeom(line.geometry);
  } catch (e) {
    /* ignore */
  }
  return rings.filter((r) => Array.isArray(r) && r.length >= 2 && typeof r[0][0] === 'number');
}

/** เลาะขอบพื้นที่จากจุด A ไป B (ใช้เมื่อเส้นเชื่อมตรง ๆ ตัดผ่านพื้นที่ต้องห้าม) */
export function routeAlongBoundary(ptA, ptB, polygon) {
  const rings = collectRings(polygon);
  if (rings.length === 0) return [ptA, ptB];

  // เลือกวงที่อยู่ใกล้จุดเริ่มต้นที่สุด
  let ring = rings[0];
  if (rings.length > 1) {
    let minD = Infinity;
    const a = turf.point(ptA);
    rings.forEach((r) => {
      try {
        const d = turf.pointToLineDistance(a, turf.lineString(r));
        if (d < minD) {
          minD = d;
          ring = r;
        }
      } catch (e) {
        /* ignore */
      }
    });
  }

  const ringLine = turf.lineString(ring);
  const closestA = turf.nearestPointOnLine(ringLine, turf.point(ptA));
  const closestB = turf.nearestPointOnLine(ringLine, turf.point(ptB));

  const idxA = closestA.properties.index;
  const idxB = closestB.properties.index;

  const walk = (step) => {
    const path = [closestA.geometry.coordinates];
    if (idxA !== idxB) {
      let i = step > 0 ? idxA + 1 : idxA;
      let guard = 0;
      while (guard++ <= ring.length + 2) {
        let wrapped = i % (ring.length - 1);
        if (wrapped < 0) wrapped += ring.length - 1;
        if (step < 0 && wrapped === idxB) break;
        path.push(ring[wrapped]);
        if (step > 0 && wrapped === idxB) break;
        i += step;
      }
    }
    path.push(closestB.geometry.coordinates);
    return path;
  };

  const path1 = walk(1);
  const path2 = walk(-1);
  const len1 = turf.length(turf.lineString(path1));
  const len2 = turf.length(turf.lineString(path2));
  return len1 < len2 ? path1 : path2;
}

// ---------- ตรวจซ่อมเส้นทางที่ยังตัดผ่านสิ่งกีดขวาง ----------

/** เตรียม polygon พร้อม bbox ไว้ล่วงหน้า เพื่อคัดกรองเร็ว ๆ ก่อนคำนวณจริง */
function withBBox(polys) {
  return polys
    .map((poly) => {
      try {
        return { poly, bbox: turf.bbox(poly) };
      } catch (e) {
        return null;
      }
    })
    .filter(Boolean);
}

/**
 * ส่วนของเส้นตรง a→b (พิกัด [lng,lat]) ตัดผ่าน polygon ใด ๆ ในลิสต์หรือไม่
 *
 * คัดกรองด้วย bounding box ก่อน เพราะ turf.lineIntersect ช้ามากเมื่อ polygon
 * มีจุดเยอะ และเส้นทางหนึ่งเส้นมีเป็นพันขา (ถ้าไม่คัดกรองจะใช้เวลาหลายสิบวินาที)
 */
function crossesAny(a, b, indexed) {
  if (!indexed || indexed.length === 0) return false;

  const minX = Math.min(a[0], b[0]);
  const maxX = Math.max(a[0], b[0]);
  const minY = Math.min(a[1], b[1]);
  const maxY = Math.max(a[1], b[1]);

  let line = null;
  let mid = null;
  for (const { poly, bbox } of indexed) {
    // bbox = [minX, minY, maxX, maxY] — ไม่ทับกันก็ข้ามได้เลย
    if (maxX < bbox[0] || minX > bbox[2] || maxY < bbox[1] || minY > bbox[3]) continue;
    try {
      if (!mid) mid = turf.point([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      if (turf.booleanPointInPolygon(mid, poly)) return true;
      if (!line) line = turf.lineString([a, b]);
      if (turf.lineIntersect(line, poly).features.length > 0) return true;
    } catch (e) {
      /* ignore */
    }
  }
  return false;
}

/**
 * รวมสิ่งกีดขวางที่ซ้อนทับกันให้เป็นก้อนเดียว แล้วแตก MultiPolygon ออกเป็น Polygon เดี่ยว ๆ
 *
 * จำเป็นเพราะการเดินอ้อมแบบ bug algorithm เดินตามขอบของ "รูปเดียว" เท่านั้น
 * ถ้าสิ่งกีดขวางสองก้อนซ้อนกัน การเดินอ้อมก้อนแรกจะพาเข้าไปในก้อนที่สอง
 */
function mergeOverlapping(polys) {
  let merged = [];
  polys.forEach((poly) => {
    let current = poly;
    const rest = [];
    merged.forEach((existing) => {
      try {
        if (turf.booleanIntersects(current, existing)) {
          const u = turf.union(turf.featureCollection([current, existing]));
          if (u) {
            current = u;
            return;
          }
        }
      } catch (e) {
        /* ถ้ารวมไม่ได้ก็เก็บแยกไว้ */
      }
      rest.push(existing);
    });
    rest.push(current);
    merged = rest;
  });

  // แตก MultiPolygon ออกเป็นชิ้น ๆ เพราะ routeAroundObstacles อ่านได้ทีละวงเท่านั้น
  const flat = [];
  merged.forEach((f) => {
    if (!f?.geometry) return;
    if (f.geometry.type === 'Polygon') flat.push(f);
    else if (f.geometry.type === 'MultiPolygon') {
      f.geometry.coordinates.forEach((coords) => {
        try {
          flat.push(turf.polygon(coords));
        } catch (e) {
          /* ignore */
        }
      });
    }
  });
  return flat;
}

/**
 * ตรวจทุกขาของเส้นทาง ถ้าขาไหนยังตัดผ่านสิ่งกีดขวางให้เดินอ้อมด้วย bug algorithm
 *
 * ทำไมต้องมีขั้นนี้?
 * -----------------
 * การเชื่อมระหว่างแนวกวาด (pushSegment) ตรวจว่า "ข้ามพื้นที่ต้องห้าม" ด้วยการ
 * สุ่มเพียง 10 จุดบนเส้นเชื่อม ซึ่งพลาดสิ่งกีดขวางเล็ก ๆ ได้ และเมื่อพื้นที่ถูก
 * สิ่งกีดขวางผ่าครึ่งจนกลายเป็น MultiPolygon การ snap จุดกลับเข้าขอบยังกระโดด
 * ข้ามไปอีกฝั่งได้ด้วย
 *
 * การทดสอบแบบสุ่ม 1,000 รอบพบว่าเส้นทางดิบทะลุสิ่งกีดขวางประมาณ 0.5-1% ของกรณี
 * ลึกสุดที่เจอคือ 11.2 เมตร  ขั้นนี้จึงเป็นตาข่ายกันพลาดชั้นสุดท้าย
 *
 * @param {Array<[number,number]>} points  เส้นทาง [lat,lng]
 * @param {Array} obstaclePolys            สิ่งกีดขวาง (turf polygon, ยังไม่ buffer)
 * @param {number} clearance               ระยะเผื่อรอบสิ่งกีดขวาง (เมตร)
 */
/**
 * ดึงเส้นทางกลับเข้ากรอบที่ผู้ใช้วาด
 *
 * ปัญหาที่แก้
 * ----------
 * เมื่อสิ่งกีดขวางคร่อมขอบแปลง ทางอ้อมรอบก้อน "ด้านที่สั้นกว่า" คือด้านนอกแปลง
 * ตัวเดินอ้อมไม่รู้จักขอบเขต จึงพาเส้นทางออกไปข้างนอก
 * (วัดกับก้อนคร่อมขอบข้าง: หลุดออกไป 10.5 ม. 21 จุด)
 *
 * ตัวนี้เป็นตาข่ายชั้นสุดท้าย ไล่หาช่วงที่หลุดออกนอกกรอบแล้วแทนที่ด้วย
 * ทางเลาะขอบพื้นที่ที่วิ่งได้จริง ถ้าเลาะไม่ได้ก็ตัดช่วงนั้นทิ้งเมื่อการต่อตรง
 * ไม่ชนก้อน  จุดที่หลุดอยู่นอกแปลงอยู่แล้วจึงไม่ใช่พื้นที่ที่ต้องเก็บ
 *
 * @param {Array<[number,number]>} points เส้นทาง [lat,lng]
 * @param {object} boundaryPoly กรอบที่ผู้ใช้วาด (turf polygon)
 * @param {object} routingPolygon กรอบที่เจาะรูสิ่งกีดขวางแล้ว (ใช้เลาะขอบ)
 * @param {Array} detectPolys สิ่งกีดขวางสำหรับตรวจว่าทางใหม่ชนไหม
 * @returns {{points: Array<[number,number]>, fixed: number, leftOut: number}}
 */
export function clipToBoundary(points, boundaryPoly, routingPolygon, avoidPolys = [], detectPolys = null, tolM = 0.5) {
  if (!points || points.length < 2 || !boundaryPoly) {
    return { points: points || [], fixed: 0, leftOut: 0 };
  }
  /**
   * ต้องเผื่อระยะ ไม่ใช่เทียบกับขอบเป๊ะ ๆ
   *
   * กรอบที่ใช้ภายในถูกหดเข้ามา 5 ซม. เพื่อกันปัญหาจุดบนขอบ และปลายแถวถูก
   * สแนปให้อยู่บนขอบพอดี  ถ้าเทียบตรง ๆ ปลายแถวที่ถูกต้องทุกเส้นจะถูกนับว่า
   * "หลุดออกนอกกรอบ" แล้วโดนตัดทิ้ง (เคยพลาดมาแล้ว: เส้นทางหายไปครึ่งหนึ่ง
   * จาก 171 เหลือ 65 จุด · ระยะทาง 2294 -> 815 ม.)
   *
   * ที่ต้องจับจริง ๆ คือช่วงที่หลุดออกไปเป็นเมตร ซึ่งเกิดจากการเดินอ้อมก้อน
   * ที่คร่อมขอบแปลง
   */
  let limit = boundaryPoly;
  if (tolM > 0) {
    try {
      const b = turf.buffer(boundaryPoly, tolM, { units: 'meters' });
      if (b) limit = b;
    } catch (e) { limit = boundaryPoly; }
  }
  const inside = (p) => {
    try {
      return turf.booleanPointInPolygon(turf.point([p[1], p[0]]), limit);
    } catch (e) {
      return true;
    }
  };
  const flags = points.map(inside);
  if (flags.every(Boolean)) return { points, fixed: 0, leftOut: 0 };

  /**
   * ตรวจว่า "ชนก้อน" ต้องใช้รูปที่แคบกว่าที่ใช้เดินอ้อม
   *
   * ทางอ้อมที่ได้จะเดินแนบขอบเขตระยะเผื่อพอดี ถ้าเอารูปเดียวกันมาตรวจ
   * มันจะตอบว่า "ยังชนอยู่" ทุกครั้ง แล้วเราจะทิ้งทางที่ถูกต้องไปหมด
   * (เคยพลาดตรงนี้: ตรวจเจอ 21 จุดที่หลุด แต่ซ่อมได้ 0 ช่วง)
   *
   * ตัวซ่อมด้านล่างแก้ปัญหาเดียวกันด้วยการกาง buffer ให้แคบลงเล็กน้อย
   * ที่นี่รับรูปก้อนจริง (ยังไม่ขยาย) เข้ามาตรง ๆ
   */
  const blocked = withBBox(detectPolys || avoidPolys || []);

  /**
   * ทำ "นอกแปลง" ให้เป็นสิ่งกีดขวางของตัวเดินอ้อม
   *
   * ตัวเดินอ้อมเลือกด้านที่สั้นกว่าเสมอ ซึ่งเมื่อก้อนคร่อมขอบแปลงคือด้านนอก
   * บอกมันตรง ๆ ไม่ได้ว่า "ห้ามออกนอกกรอบ" แต่ถ้ายัดพื้นที่นอกกรอบเข้าไปเป็น
   * ก้อนหนึ่ง มันจะเลี่ยงเองโดยอัตโนมัติ แล้วเลือกอ้อมด้านในแทน
   *
   * (ลองให้เลาะขอบพื้นที่ก่อนแล้ว แต่ปลายทางมักจมอยู่ในเขตระยะเผื่อ
   *  ตัวเลาะขอบจึงเริ่มไม่ได้ — ซ่อมได้ 0 จาก 21 จุด)
   */
  let exterior = null;
  try {
    const bb = turf.bbox(limit);
    const pad = 0.02;   // องศา ~2 กม. กว้างพอครอบทุกแปลง
    const box = turf.polygon([[
      [bb[0] - pad, bb[1] - pad], [bb[2] + pad, bb[1] - pad],
      [bb[2] + pad, bb[3] + pad], [bb[0] - pad, bb[3] + pad], [bb[0] - pad, bb[1] - pad],
    ]]);
    exterior = turf.difference(turf.featureCollection([box, limit]));
  } catch (e) { exterior = null; }
  const avoidWithEdge = exterior
    ? [...(avoidPolys || []), exterior]
    : (avoidPolys || []);
  const clean = (seq) => {
    for (let k = 0; k < seq.length - 1; k += 1) {
      if (crossesAny(seq[k], seq[k + 1], blocked)) return false;
    }
    return true;
  };

  const out = [];
  let fixed = 0;
  let leftOut = 0;
  let i = 0;
  while (i < points.length) {
    if (flags[i]) { out.push(points[i]); i += 1; continue; }

    // เจอช่วงที่หลุด — หาปลายอีกข้างที่กลับเข้ากรอบแล้ว
    let j = i;
    while (j < points.length && !flags[j]) j += 1;
    const before = out.length ? out[out.length - 1] : null;
    const after = j < points.length ? points[j] : null;

    if (!before || !after) {
      // หลุดตั้งแต่ต้นทางหรือค้างถึงปลายทาง — ตัดทิ้งได้เลย
      leftOut += j - i;
      i = j;
      continue;
    }

    /**
     * หาปลายที่ "เลาะขอบได้จริง" ก่อนสร้างทางเชื่อม
     *
     * จุดที่ติดกับช่วงที่หลุด มักยังจมอยู่ในเขตระยะเผื่อของก้อน ซึ่งอยู่นอก
     * พื้นที่ที่วิ่งได้ ตัวเลาะขอบจึงเริ่มไม่ได้แล้วคืนค่าว่าง
     * (เคยพลาดตรงนี้: ตรวจเจอ 21 จุดที่หลุด แต่ซ่อมไม่ได้สักช่วง)
     *
     * ถอยออกมาทีละจุดจนเจอปลายที่อยู่ในพื้นที่วิ่งได้จริง แล้วค่อยเลาะขอบ
     * จุดที่ถอยผ่านจะถูกแทนที่ด้วยทางเลาะขอบไปด้วยเลย
     */
    const inRouting = (p) => {
      if (!routingPolygon) return true;
      try {
        return turf.booleanPointInPolygon(turf.point([p[1], p[0]]), routingPolygon);
      } catch (e) {
        return false;
      }
    };
    let backOff = 0;
    while (backOff < 12 && out.length > 1 && !inRouting(out[out.length - 1])) {
      out.pop();
      backOff += 1;
    }
    let fwd = j;
    while (fwd < points.length - 1 && flags[fwd] && !inRouting(points[fwd])) fwd += 1;
    const anchorA = out.length ? out[out.length - 1] : before;
    const anchorB = flags[fwd] ? points[fwd] : after;

    let bridge = null;
    if (routingPolygon) {
      try {
        const alt = routeAlongBoundary([anchorA[1], anchorA[0]], [anchorB[1], anchorB[0]], routingPolygon);
        const asLatLng = (alt || []).map((c) => [c[1], c[0]]);
        if (asLatLng.length >= 2 && asLatLng.every(inside) && clean(alt)) bridge = asLatLng;
      } catch (e) { bridge = null; }
    }
    if (bridge) {
      bridge.slice(1, -1).forEach((q) => out.push(q));
      fixed += 1;
      i = fwd;
      continue;
    }
    /**
     * เดินอ้อมโดยถือว่านอกแปลงเป็นก้อนหนึ่งด้วย
     *
     * ทางที่ได้จึงอ้อมก้อนจริงและอยู่ในกรอบไปพร้อมกัน
     */
    try {
      const around = routeAroundObstacles(
        [anchorA[1], anchorA[0]], [anchorB[1], anchorB[0]], avoidWithEdge, 10, 0
      );
      const asLatLng = (around || []).map((c) => [c[1], c[0]]);
      if (asLatLng.length >= 2 && asLatLng.every(inside) && clean(around)) {
        asLatLng.slice(1, -1).forEach((q) => out.push(q));
        fixed += 1;
        i = fwd;
        continue;
      }
    } catch (e) { /* ลองวิธีถัดไป */ }

    if (clean([[anchorA[1], anchorA[0]], [anchorB[1], anchorB[0]]])) {
      // ต่อตรงข้ามช่วงที่หลุดได้โดยไม่ชนก้อน
      fixed += 1;
      i = fwd;
      continue;
    }
    {
      // ทำอะไรไม่ได้จริง ๆ — เก็บไว้ตามเดิม ดีกว่าลากทะลุก้อน
      for (let k = i; k < j; k += 1) out.push(points[k]);
      leftOut += j - i;
    }
    i = j;
  }
  return { points: out, fixed, leftOut };
}

export function repairObstacleCrossings(points, obstaclePolys, clearance = 0.5, routingPolygon = null) {
  if (!points || points.length < 2 || !obstaclePolys || obstaclePolys.length === 0) return points;

  const bufferAll = (dist) => {
    const out = [];
    obstaclePolys.forEach((poly) => {
      try {
        const b = dist > 0 ? turf.buffer(poly, dist, { units: 'meters' }) : poly;
        if (b) out.push(b);
        else out.push(poly); // ถ้า buffer ไม่สำเร็จ อย่างน้อยยังต้องมีรูปเดิม
      } catch (e) {
        out.push(poly);
      }
    });
    return mergeOverlapping(out);
  };

  // เส้นทางที่ใช้เดินอ้อม: ขยายตามระยะเผื่อเต็ม
  //
  // เคยลองอ้อมกว้างกว่านี้ 0.35 ม. แล้วรีดจุดทิ้ง เพื่อให้รูปเรียบขึ้น
  // (จุดลดจาก 335 เหลือ 193) แต่ทางอ้อมที่กว้างขึ้นดันให้วงกลับรถ
  // โป่งออกนอกเส้นที่ผู้ใช้วาดจาก 2.6 เป็น 8.9 ม. จึงไม่คุ้ม
  const avoid = bufferAll(clearance);
  if (avoid.length === 0) return points;

  /**
   * เกณฑ์ตรวจจับ: เกือบเท่าระยะเผื่อ แต่ต้องแคบกว่านิดหนึ่ง
   *
   * เดิมตั้งไว้ 0.05 ม. ซึ่งเท่ากับ "เห็นเฉพาะเส้นที่ทะลุตัวก้อนจริง"
   * เส้นที่เฉียดเข้าไปในเขตระยะเผื่อจึงไม่เคยถูกตรวจเจอ ไม่เคยถูกซ่อม
   *
   * วัดกับไฟล์ภารกิจจริง 20 ไฟล์ (ระยะเผื่อ 2.43 ม.)
   *      6 ไฟล์มีเส้นทางเข้าใกล้ก้อนกว่าที่ตั้งไว้
   *      ใกล้สุดที่เจอ 0.43 ม. คือกินระยะเผื่อไป 2.00 ม. จาก 2.43 ม.
   *
   * ต้องแคบกว่า avoid เล็กน้อย เพราะทางอ้อมที่ได้จะเดินแนบขอบ avoid พอดี
   * ถ้าเกณฑ์ตรวจจับกว้างเท่ากัน ทางอ้อมของตัวเองจะถูกมองว่า "ยังทะลุอยู่"
   * แล้ววนซ่อมไม่จบ
   *
   * ห้ามใช้ buffer ค่าติดลบจาก avoid เด็ดขาด เพราะ turf.buffer อาจคืน null
   * เมื่อรูปทรงหดจนหาย/ซับซ้อน แล้วสิ่งกีดขวางก้อนนั้นจะหลุดจากการตรวจจับทั้งก้อน
   * (การทดสอบแบบสุ่มจับได้ว่านี่คือสาเหตุที่ยังมีเส้นทางทะลุหลงเหลืออยู่)
   * จึงกาง buffer จากรูปเดิมด้วยค่าบวกที่เล็กลงแทน
   */
  const DETECT_SLACK_M = 0.25;
  const detect = withBBox(bufferAll(Math.max(0.05, clearance - DETECT_SLACK_M)));
  if (detect.length === 0) return points;

  // ขั้นแรก: ดันจุดที่ "อยู่ในสิ่งกีดขวาง" ออกมาที่ขอบก่อน
  //
  // ถ้าปลายขาอยู่ข้างในเสียเอง การเดินอ้อมแบบ bug algorithm จะหาทางออกไม่ได้
  // (ไม่มีทางเดินรอบขอบที่เริ่มจากข้างใน) ทำให้ขานั้นซ่อมไม่หายไม่ว่าจะวนกี่รอบ
  const avoidIdx = withBBox(avoid);
  const avoidEdges = avoid.map((p) => {
    try {
      return turf.polygonToLine(p);
    } catch (e) {
      return null;
    }
  });

  // ระยะที่ดันเลยขอบออกไป
  //
  // ห้ามวางจุดไว้บนขอบพอดี เพราะ turf.booleanPointInPolygon นับจุดบนขอบว่า
  // "อยู่ข้างใน" ตัวเดินอ้อมแบบ bug algorithm จึงยังมองว่าเริ่มจากในก้อน
  // และหาทางออกไม่เจอ -> ขานั้นซ่อมไม่หายไม่ว่าจะวนกี่รอบ
  // (การทดสอบแบบสุ่มจับได้ว่านี่คือสาเหตุที่เหลือ 3 ขาทะลุในรอบที่ 81)
  const NUDGE_M = 0.2;

  /** ดันจุดหนึ่งให้พ้นสิ่งกีดขวางจริง ๆ (วนได้สูงสุด 4 ก้อน เผื่อออกจากก้อนนี้ไปเจอก้อนหน้า) */
  const pushClear = (pt) => {
    let cur = pt;
    for (let round = 0; round < 4; round++) {
      let moved = false;
      for (let k = 0; k < avoidIdx.length; k++) {
        const { poly, bbox } = avoidIdx[k];
        if (cur[1] < bbox[0] || cur[1] > bbox[2] || cur[0] < bbox[1] || cur[0] > bbox[3]) continue;
        try {
          const p = turf.point([cur[1], cur[0]]);
          if (!turf.booleanPointInPolygon(p, poly)) continue;
          const edge = avoidEdges[k];
          if (!edge) continue;
          const near = turf.nearestPointOnLine(edge, p);
          // เดินต่อจากขอบออกไปอีกเล็กน้อยตามทิศที่พ้นออกมา
          const bearing = turf.bearing(p, near);
          const out = turf.destination(near, NUDGE_M / 1000, bearing, { units: 'kilometers' });
          cur = [out.geometry.coordinates[1], out.geometry.coordinates[0]];
          moved = true;
        } catch (e) {
          /* ignore */
        }
      }
      if (!moved) break;
    }
    return cur;
  };

  /**
   * ขอบนอกของกรอบ — ใช้ตัดสินว่า "ยังอยู่ในแปลงไหม" เท่านั้น
   *
   * routingPolygon เป็นกรอบที่เจาะรูสิ่งกีดขวางไว้แล้ว ถ้าเอาทั้งดุ้นมาวัด
   * ทางอ้อมที่เดินแนบขอบวงระยะเผื่อ (ซึ่งตัวเดินอ้อมทำเป็นปกติ) จะมีจุดที่
   * ตกไปในรูเพราะเศษทศนิยม แล้วถูกตีตกว่า "อยู่นอกกรอบ" ตัวซ่อมจึงยอมแพ้
   * แล้วปล่อยช่วงที่ทะลุก้อนไว้ตามเดิม  การเลี่ยงก้อนมีตัวตรวจของตัวเองแล้ว
   * (isClean) หน้าที่ของกรอบตรงนี้คือกันไม่ให้หลุดออกนอกแปลงเท่านั้น
   */
  const outerOnly = (() => {
    if (!routingPolygon) return null;
    try {
      const g = routingPolygon.geometry || routingPolygon;
      if (g.type === 'Polygon') return turf.polygon([g.coordinates[0]]);
      if (g.type === 'MultiPolygon') return turf.multiPolygon(g.coordinates.map((part) => [part[0]]));
    } catch (e) { /* ใช้ของเดิมแทน */ }
    return routingPolygon;
  })();

  let current = points.map(pushClear);
  /**
   * ทำซ้ำได้สูงสุด 6 รอบ เผื่อการเดินอ้อมรอบแรกไปชนก้อนอื่นเข้าอีก
   *
   * แปลงที่ก้อนเยอะ ๆ ต้องใช้หลายรอบกว่าจะนิ่ง  วัดกับแปลงจริงที่มี 33 ก้อน:
   * ครบ 3 รอบแล้วยังเหลือช่วงที่ลากทะลุก้อน 3 ช่วง (ยาว 33-62 ม. กินเข้าไป
   * ในก้อน 8-11 ม. ลึกสุด 4.5 ม.)  พอเรียกซ้ำอีกรอบด้วยมือกลับซ่อมได้หมด
   *
   * เพิ่มรอบแล้วไม่เสียอะไร เพราะลูปหยุดเองทันทีที่ไม่เจอช่วงที่ต้องซ่อม
   * (repaired === 0) และยังมีเพดานจำนวนจุดกันไว้อีกชั้น
   */
  for (let pass = 0; pass < 6; pass++) {
    /**
     * ดันจุดที่จมอยู่ในก้อนออกมาทุกรอบ ไม่ใช่แค่รอบแรก
     *
     * ทางอ้อมที่รอบก่อนวางไว้ อาจมีจุดที่ไปจมอยู่ในก้อนอีกก้อน  ตัวเดินอ้อม
     * แบบเลาะขอบเริ่มจากจุดที่อยู่ข้างในไม่ได้ ช่วงนั้นจึงซ่อมไม่หายทั้งที่
     * ยังเหลือรอบอยู่  (อาการที่เห็น: เรียกฟังก์ชันนี้ซ้ำอีกครั้งด้วยมือแล้ว
     * ซ่อมได้ ทั้งที่รอบในลูปยังไม่หมด — ต่างกันตรงที่การเรียกใหม่ดันจุดให้ก่อน)
     */
    if (pass > 0) current = current.map(pushClear);
    const out = [current[0]];
    let repaired = 0;

    for (let i = 0; i < current.length - 1; i++) {
      const a = [current[i][1], current[i][0]];
      const b = [current[i + 1][1], current[i + 1][0]];

      if (!crossesAny(a, b, detect)) {
        out.push(current[i + 1]);
        continue;
      }

      repaired += 1;

      const isClean = (r) => {
        if (!r || r.length < 2) return false;
        for (let k = 0; k < r.length - 1; k++) if (crossesAny(r[k], r[k + 1], detect)) return false;
        return true;
      };

      /**
       * ทางอ้อมต้องอยู่ในกรอบที่ผู้ใช้วาดด้วย ไม่ใช่แค่ไม่ชนก้อน
       *
       * ตัวเดินอ้อม (bug algorithm) เดินเลาะรอบก้อนอย่างเดียว ไม่รู้จักขอบเขตแปลง
       * พอสิ่งกีดขวางคร่อมขอบแปลง ด้านที่ "สั้นกว่า" คือด้านนอกแปลง มันจึงพา
       * เส้นทางออกไปข้างนอก  วัดกับก้อนคร่อมมุม: หลุดออกไป 11.55 ม. 36 จุด
       *
       * เลือกทางที่ทั้งไม่ชนก้อนและอยู่ในกรอบก่อนเสมอ ถ้าไม่มีจริง ๆ ค่อยยอม
       * ใช้ทางที่ไม่ชนก้อนอย่างเดียว (ความปลอดภัยของตัวรถมาก่อนกรอบที่วาด)
       */
      /**
       * วัด "อยู่ในกรอบไหม" จากขอบนอกเท่านั้น ไม่นับรูของก้อน
       *
       * routingPolygon คือกรอบที่เจาะรูสิ่งกีดขวางไว้แล้ว ถ้าใช้ทั้งดุ้นมาวัด
       * ทางอ้อมที่เดินแนบขอบวงระยะเผื่อ (ซึ่งเป็นสิ่งที่ตัวเดินอ้อมทำโดยนิยาม)
       * จะมีจุดที่ตกไปในรูเพราะเศษทศนิยม แล้วถูกตีตกว่า "อยู่นอกกรอบ"
       * ผลคือตัวซ่อมยอมแพ้แล้วปล่อยช่วงที่ทะลุก้อนไว้ตามเดิม
       *
       * การสุ่มทดสอบจับได้: แถวขนาน + กันหัวแปลง เหลือขายาว 36.6 ม.
       * พาดทะลุก้อนกลางแปลง ทั้งที่เรียกตัวซ่อมตรง ๆ (ไม่ส่งกรอบ) ซ่อมได้
       *
       * การเลี่ยงก้อนมีตัวตรวจของตัวเองอยู่แล้ว (isClean) หน้าที่ตรงนี้
       * คือกันไม่ให้หลุดออกนอกแปลงเท่านั้น จึงวัดกับขอบนอกก็พอ
       */
      const isInside = (r) => {
        if (!outerOnly || !r || r.length < 2) return true;
        try {
          return r.every((c) => turf.booleanPointInPolygon(turf.point(c), outerOnly));
        } catch (e) {
          return true;
        }
      };
      const alongBoundary = () => {
        if (!routingPolygon) return null;
        try {
          return routeAlongBoundary(a, b, routingPolygon);
        } catch (e) {
          return null;
        }
      };

      // 1) เดินอ้อมรอบสิ่งกีดขวางด้วย bug algorithm
      let route = routeAroundObstacles(a, b, avoid, 10, 0);

      /**
       * 2) เลาะขอบพื้นที่ที่เจาะรูสิ่งกีดขวางไว้แล้ว
       *
       * ใช้ทั้งตอนทางแรกยังชนก้อน (เช่นก้อนซ้อนกันจนเกิดซอก) และตอนทางแรก
       * สะอาดแต่หลุดออกนอกกรอบ  ทางนี้เดินตามขอบของพื้นที่ที่วิ่งได้จริง
       * จึงอยู่ในกรอบเสมอโดยธรรมชาติ
       */
      if (!isClean(route) || !isInside(route)) {
        const alt = alongBoundary();
        if (isClean(alt) && isInside(alt)) route = alt;
      }

      // 3) ยังไม่สะอาด: ดันปลายทั้งสองให้พ้นก้อนแล้วลองเดินอ้อมอีกครั้ง
      //    ปลายที่ยังจมอยู่ในก้อนคือสาเหตุหลักที่ bug algorithm หาทางออกไม่เจอ
      if (!isClean(route) || !isInside(route)) {
        const a2 = pushClear([a[1], a[0]]);
        const b2 = pushClear([b[1], b[0]]);
        const alt = routeAroundObstacles([a2[1], a2[0]], [b2[1], b2[0]], avoid, 10, 0);
        if (isClean(alt) && isInside(alt)) route = alt;
      }

      if (route && route.length >= 2) {
        route.slice(1).forEach((c) => {
          const pt = [c[1], c[0]];
          const last = out[out.length - 1];
          if (Math.abs(last[0] - pt[0]) < 1e-9 && Math.abs(last[1] - pt[1]) < 1e-9) return;
          out.push(pt);
        });
      } else {
        out.push(current[i + 1]);
      }
    }

    current = out;
    if (repaired === 0) break;
    if (current.length > MAX_POINTS) break;
  }

  return current;
}

// ---------- ตัวสร้างเส้นทางหลัก ----------

/**
 * @param {object} input
 * @param {Array<[number,number]>} input.savedLine     เส้นทางที่ผู้ใช้วาดเอง
 * @param {Array<[number,number]>} input.savedPolygon  ขอบเขตพื้นที่
 * @param {Array<Array<[number,number]>>} input.obstacles
 * @param {number} input.sweepSpacing    ระยะห่างระหว่างแนว (เมตร)
 * @param {number} input.sweepAngle      องศาเอียงของแนว
 * @param {'horizontal'|'vertical'} input.sweepDirection
 * @param {'top'|'bottom'} input.sweepStartH
 * @param {'left'|'right'} input.sweepStartV
 * @param {number} [input.obstacleClearance]  ระยะเผื่อรอบสิ่งกีดขวาง (เมตร)
 *   ค่าเริ่มต้น 0.5 เหมาะกับรถเปล่า  แต่ถ้าลากพ่วงกว้าง 1.5 ม. ต้องใช้
 *   อย่างน้อยครึ่งความกว้างขบวน ไม่งั้นตัวพ่วงจะกินเข้าไปในสิ่งกีดขวาง
 *   ตลอดทางอ้อม (วัดจากสนามจริงได้ 76 ช่วง ตอนใช้ค่า 0.5)
 * @returns {{waypoints: Array<[number,number]>, distance: number, area: number, truncated: boolean}}
 */
export function generatePath(input) {
  const {
    savedLine = [],
    savedPolygon = [],
    obstacles = [],
    sweepSpacing = 2,
    sweepAngle = 0,
    sweepDirection = 'horizontal',
    sweepStartH = 'top',
    sweepStartV = 'left',
    obstacleClearance = 0.5,
    /**
     * รัศมีวงเลี้ยวที่รถทำได้ (เมตร) — 0 คือปิดการกันหัวแปลง
     *
     * ตั้งค่านี้แล้วตัวกวาดจะกันแถบหัวแปลงไว้ตีวงตั้งแต่ตอนวางแถว
     * แทนที่จะวางแถวจนชนขอบแล้วค่อยหาทางลบมุมทีหลัง
     */
    turnRadius = 0,
    /**
     * ลำดับการเดินแถวตอนกันหัวแปลง
     *
     *   'adjacent' เดินเรียงแถวติดกัน — วงกลับต้องบานออกเป็นวงหลอดไฟ
     *   'skip'     เดินข้ามแถว แล้วค่อยวนกลับมาเก็บแถวที่ข้ามไว้
     *              ระยะข้างตอนกลับตัวกว้างขึ้นเป็นเท่าตัว วงจึงกลมกว่า
     *              และกันหัวแปลงตื้นกว่า แลกกับต้องวิ่งทับรอยเดิมบ้าง
     */
    rowPattern = 'adjacent',
    /**
     * รัศมีส่วนโค้งที่หัวมุม เพื่อไม่ให้บอร์ดต้องหยุดหมุนอยู่กับที่ (เมตร)
     *
     * 0 = ไม่ทำ (ได้เส้นทางแบบเดิมเป๊ะ)
     *
     * ไม่เปลี่ยนแนวแถวหรือลำดับการเดินเลย แค่ปัดหัวมุมให้มน ส่วนโค้งกินเข้า
     * ด้านในเท่านั้น จึงไม่ล้ำออกนอกขอบเขตและไม่เข้าใกล้สิ่งกีดขวางกว่าเดิม
     */
    cornerRadius = 0,
    /** WP_PIVOT_ANGLE ของบอร์ด — มุมที่เกินกว่านี้รถจะหยุดหมุน */
    pivotAngleDeg = 60,
    /** WP_RADIUS ของบอร์ด — จุดที่ชิดกว่านี้บอร์ดถือว่าถึงพร้อมกัน */
    wpRadius = 0.3,
    /** รัศมีต่ำสุดที่รถเลี้ยวได้จริง — หัวมุมที่แคบกว่านี้จะไม่ถูกปัด */
    cornerMinRadius = 0.5,
    /** อ้อมก้อนด้วยส่วนโค้งสัมผัสไหม (ปิดได้เพื่อเทียบผล) */
    arcDetour = true,
  } = input;

  const safeSweep = Math.max(0.1, Number(sweepSpacing) || 0.1);

  /**
   * ปัดหัวมุมที่ทำให้บอร์ดต้องหยุดหมุน — ทำเป็นขั้นสุดท้ายเหมือนกันทุกโหมด
   *
   * ทำตรงนี้ที่เดียว จะได้ใช้ได้ทั้งโหมดกวาดพื้นที่และโหมดเส้นที่วาดเอง
   * และทำ "หลัง" หมุนกลับเข้าพิกัดจริงแล้ว จึงตรวจขอบเขตกับสิ่งกีดขวางได้ตรง ๆ
   */
  const softenCorners = (result) => {
    if (!(cornerRadius > 0) || !result.waypoints || result.waypoints.length < 3) return result;
    const r = roundPivotCorners(result.waypoints, {
      radius: cornerRadius,
      minRadius: cornerMinRadius,
      pivotAngleDeg,
      wpRadius,
      boundary: savedPolygon.length >= 3 ? [savedPolygon] : [],
      keepOut: obstacles.map((o) => (o && o.points ? o.points : o)).filter((o) => o && o.length >= 3),
    });
    return {
      ...result,
      waypoints: r.points,
      cornerTurns: { rounded: r.rounded, skipped: r.skipped, maxTurnDeg: r.maxTurnDeg },
    };
  };

  if (savedLine.length >= 2) {
    return softenCorners(generateFromLine({ savedLine, savedPolygon, obstacles, obstacleClearance }));
  }
  if (savedPolygon.length >= 3) {
    return softenCorners(generateLawnmower({
      savedPolygon,
      obstacles,
      obstacleClearance,
      safeSweep,
      sweepAngle,
      sweepDirection,
      sweepStartH,
      sweepStartV,
      turnRadius: Math.max(0, Number(turnRadius) || 0),
      // ใช้เป็นรัศมีของทางอ้อมส่วนโค้งเมื่อไม่ได้เปิดโหมดหัวแปลง
      cornerRadius: Math.max(0, Number(cornerRadius) || 0),
      // ใช้ตรวจว่าทางอ้อมแบบแนบรูปทรงไม่สร้างมุมที่บอร์ดต้องหยุดหมุน
      pivotAngleDeg,
      rowPattern,
      arcDetour,
    }));
  }
  // ไม่มีทั้งเส้นและพื้นที่ หรือมีไม่ครบ
  const warnings = [];
  if (savedLine.length === 1) {
    warnings.push('เส้นทางต้องมีอย่างน้อย 2 จุด — คลิกเพิ่มอีกจุดแล้วกดจบการวาด');
  } else if (savedPolygon.length > 0 && savedPolygon.length < 3) {
    warnings.push('ขอบเขตพื้นที่ต้องมีอย่างน้อย 3 จุด');
  } else {
    warnings.push('ยังไม่ได้วาดเส้นทางหรือขอบเขตพื้นที่');
  }
  return { waypoints: [], distance: 0, area: 0, truncated: false, warnings };
}

// ---- โหมด "เส้นที่วาดเอง" ----

function generateFromLine({ savedLine, savedPolygon, obstacles, obstacleClearance = 0.5 }) {
  let outerPoly;
  if (savedPolygon && savedPolygon.length >= 3) {
    outerPoly = toPolygon(savedPolygon);
  } else {
    outerPoly = turf.polygon([
      [
        [-180, -90],
        [180, -90],
        [180, 90],
        [-180, 90],
        [-180, -90],
      ],
    ]);
  }

  let finalPoly = outerPoly;
  const obstaclePolys = [];
  obstacles.forEach((obs) => {
    if (obs.length < 3) return;
    const obsPoly = toPolygon(obs);
    obstaclePolys.push(obsPoly);
    try {
      const diff = turf.difference(turf.featureCollection([finalPoly, obsPoly]));
      if (diff) finalPoly = diff;
    } catch (e) {
      /* ignore */
    }
  });

  try {
    const inward = turf.buffer(finalPoly, -0.05, { units: 'meters' });
    if (inward) finalPoly = inward;
  } catch (e) {
    /* ignore */
  }

  const fieldBoundaryLine = turf.polygonToLine(finalPoly);
  const points = [];
  let snapped = 0;      // จุดที่ถูกดึงกลับเข้าขอบเขต

  const pushPoint = (rawPt) => {
    let pt = rawPt;
    if (!turf.booleanPointInPolygon(turf.point(pt), finalPoly)) {
      try {
        pt = turf.nearestPointOnLine(fieldBoundaryLine, turf.point(pt)).geometry.coordinates;
        snapped += 1;
      } catch (e) {
        /* ignore */
      }
    }
    if (points.length >= MAX_POINTS) return;
    const last = points[points.length - 1];
    if (last && Math.abs(last[0] - pt[1]) < 1e-9 && Math.abs(last[1] - pt[0]) < 1e-9) return;
    points.push([pt[1], pt[0]]);
  };

  for (let i = 0; i < savedLine.length - 1; i++) {
    const pA = [savedLine[i][1], savedLine[i][0]];
    const pB = [savedLine[i + 1][1], savedLine[i + 1][0]];
    const route = routeAroundObstacles(pA, pB, obstaclePolys);
    if (i === 0) pushPoint(route[0]);
    route.slice(1).forEach(pushPoint);
  }

  let waypoints = points.length > 0 ? points : [...savedLine];
  waypoints = repairObstacleCrossings(waypoints, obstaclePolys, obstacleClearance);

  let distance = 0;
  try {
    distance = turf.length(turf.lineString(waypoints.map((p) => [p[1], p[0]])), { units: 'meters' });
  } catch (e) {
    distance = 0;
  }

  // เส้นทางยุบเหลือจุดเดียว = ใช้งานไม่ได้ ต้องบอกสาเหตุ ไม่ใช่คืนค่า 0 เงียบ ๆ
  //
  // เกิดได้สองแบบ
  //   1. เส้นที่วาดอยู่นอกขอบเขตพื้นที่ที่บันทึกไว้ ทุกจุดจึงถูกดึงมาชิดขอบ
  //      จุดเดียวกันแล้วถูกตัดซ้ำทิ้ง
  //   2. ผู้ใช้คลิกซ้ำที่เดิม เส้นจึงยาวศูนย์เมตร
  const warnings = [];
  if (waypoints.length < 2 || distance <= 0) {
    if (snapped > 0) {
      warnings.push(
        'เส้นทางที่วาดอยู่นอก "ขอบเขตพื้นที่" ที่บันทึกไว้ ระบบจึงดึงทุกจุดมาชิดขอบ' +
          ' จนเหลือจุดเดียว — ให้ลบขอบเขตพื้นที่เดิมออก หรือวาดเส้นใหม่ให้อยู่ในขอบเขต'
      );
    } else {
      warnings.push('เส้นทางสั้นเกินไป (จุดเริ่มกับจุดจบอยู่ที่เดียวกัน) — ลองวาดใหม่ให้เป็นเส้น');
    }
  } else if (snapped > 0) {
    warnings.push(
      `เส้นทางบางส่วน (${snapped} จุด) อยู่นอกขอบเขตพื้นที่ ระบบดึงกลับมาชิดขอบให้แล้ว`
    );
  }

  return {
    waypoints,
    distance,
    area: 0,
    truncated: points.length >= MAX_POINTS,
    warnings,
  };
}

// ---- โหมด "กวาดพื้นที่" (Lawnmower) ----

/**
 * จัดลำดับแถวแบบ "ข้ามแถว" แล้ววนกลับมาเก็บที่เว้นไว้
 *
 * ทำไมถึงช่วยเรื่องพ่วง
 * -------------------
 * วงกลับที่แคบกว่ารัศมีรถต้องบานออกเป็นวงหลอดไฟ ซึ่งกินที่หัวแปลงลึกและ
 * ทำให้พ่วงเหวี่ยงแรง  ถ้าเดินข้ามแถว ระยะข้างตอนกลับตัวกว้างขึ้นเป็นเท่าตัว
 * พอกว้างถึงสองเท่าของรัศมี ก็เลี้ยวครึ่งวงกลมสบาย ๆ ได้เลย
 *
 * @param {Array} passes ทอดตามลำดับที่กวาดได้
 * @param {number} skip เว้นทีละกี่แถว
 */
function reorderSkip(passes, skip) {
  const k = Math.max(1, Math.round(skip));
  if (k <= 1 || passes.length < 3) return passes;
  const out = [];
  for (let s = 0; s < k; s += 1) {
    for (let i = s; i < passes.length; i += k) out.push(passes[i]);
  }

  /**
   * ทิศต้องสวนทางกับแถวก่อนหน้าเสมอ ไม่งั้นรอยต่อไม่ใช่การกลับตัว
   * แล้วตัวสร้างวงกลับจะปฏิเสธ (ต่อตรงแทน = เหลือมุมหักเต็ม ๆ)
   *
   * ต้องดู "ทิศจริง" ของแต่ละแถว ไม่ใช่สลับตามเลขคู่-คี่ของลำดับใหม่
   * เพราะแถวที่จัดลำดับใหม่แล้วบางชุดสวนทางกันอยู่แล้ว การสลับซ้ำจะทำให้
   * กลายเป็นทิศเดียวกัน (วัดกับแปลงใหญ่: 93 จุดกลับรถวางส่วนโค้งไม่ได้)
   */
  const dirOf = (pass) => {
    const first = pass[0];
    const last = pass[pass.length - 1];
    return [last[1][0] - first[0][0], last[1][1] - first[0][1]];
  };
  const flip = (pass) => pass.slice().reverse().map((seg) => [seg[1], seg[0]]);

  const fixed = [out[0]];
  for (let i = 1; i < out.length; i += 1) {
    const prev = dirOf(fixed[i - 1]);
    let cur = out[i];
    const d = dirOf(cur);
    // ชี้ไปทางเดียวกัน = ยังไม่ได้กลับตัว ต้องสลับทิศแถวนี้
    if (prev[0] * d[0] + prev[1] * d[1] > 0) cur = flip(cur);
    fixed.push(cur);
  }
  return fixed;
}

function generateLawnmower({
  savedPolygon,
  obstacles,
  obstacleClearance = 0.5,
  safeSweep,
  sweepAngle,
  sweepDirection,
  sweepStartH,
  sweepStartV,
  turnRadius = 0,
  cornerRadius = 0,
  pivotAngleDeg = 60,
  rowPattern = 'adjacent',
  arcDetour = true,
}) {
  let finalPolygon = toPolygon(savedPolygon);

  try {
    const inward = turf.buffer(finalPolygon, -0.05, { units: 'meters' });
    if (inward) finalPolygon = inward;
  } catch (e) {
    /* ignore */
  }
  if (!finalPolygon) return { waypoints: [], distance: 0, area: 0, truncated: false };

  const polyCenter = turf.centerOfMass(finalPolygon);
  if (sweepAngle !== 0) {
    finalPolygon = turf.transformRotate(finalPolygon, -sweepAngle, { pivot: polyCenter });
  }

  const rotatedObstacles = [];
  obstacles.forEach((obs) => {
    if (obs.length < 3) return;
    let obsPoly = toPolygon(obs);
    if (sweepAngle !== 0) obsPoly = turf.transformRotate(obsPoly, -sweepAngle, { pivot: polyCenter });
    rotatedObstacles.push(obsPoly);
  });

  // เตรียม polygon ที่เจาะรูสิ่งกีดขวางไว้ สำหรับเดินเลาะขอบ
  //
  // ต้องใช้ระยะเผื่อเดียวกับตอนซ่อมท้ายสุด ไม่งั้นสองขั้นตอนจะไม่ตรงกัน:
  // ตัวกวาดวางแถวโดยคิดว่าเข้าใกล้ก้อนได้ 0.5 ม. แล้วตัวซ่อมมาดันออกเป็น 1.31 ม.
  // ผลคือแถวถูกดันจนเบี้ยว ไม่ขนานกัน (ยิ่งเผื่อมากยิ่งเบี้ยว: 0.5° -> 2.3° -> 4.0°)
  let routingPolygon = turf.clone(finalPolygon);
  rotatedObstacles.forEach((obsPoly) => {
    try {
      const safeObs = turf.buffer(obsPoly, obstacleClearance, { units: 'meters' });
      const diff = turf.difference(turf.featureCollection([routingPolygon, safeObs]));
      if (diff && (diff.geometry.type === 'Polygon' || diff.geometry.type === 'MultiPolygon')) {
        routingPolygon = diff;
      }
    } catch (e) {
      /* ignore */
    }
  });

  /**
   * เก็บเฉพาะ "ก้อนที่วิ่งถึงได้" ของพื้นที่ที่หักวงระยะเผื่อออกแล้ว
   *
   * ปัญหาที่แก้
   * ----------
   * สิ่งกีดขวางที่อยู่ชิดขอบพื้นที่พอ วงระยะเผื่อจะพาดถึงขอบทั้งสองด้าน
   * แล้ว "ตัดพื้นที่ขาดเป็นสองก้อน"  เศษก้อนเล็กอยู่นอกวงเผื่อ จึงดูเหมือน
   * วางแถวได้ปกติ แต่จะไปถึงมันต้องลุยผ่านวงเผื่อ ซึ่งไปไม่ได้จริง
   *
   * ผลคือทางเชื่อมระหว่างแถวลากตรงข้ามวงเผื่อไปเก็บเศษนั้น
   *
   * วัดกับก้อนกลม รัศมี 7 ม. ศูนย์ที่ (9,9) ในแปลง 90x60 ม.
   * (วงเผื่อรัศมี 9.43 ม. จึงพาดเลยขอบแปลงทั้งสองด้าน = ตัดมุมแปลงขาด)
   *      ทางเชื่อมทแยง 10.9 ม. จาก (6.1, -0.1) ไป (16.4, 3.3)
   *      เข้าใกล้ขอบก้อนถึง 0.77 ม. จากระยะเผื่อที่ตั้งไว้ 2.43 ม.
   *      วัดด้วยรูปขบวนจริง เหลือระยะจากตัวรถถึงก้อน 0.03 ม.
   *
   * แก้ที่ต้นทางดีกว่าไปตัดเส้นทางทีหลัง เพราะการตัดทีหลังต้องเดาว่าจะตัด
   * ตรงไหน แล้วการเชื่อมปลายสองข้างเข้าหากันสร้างมุมวกกลับอันใหม่
   * (ลองแล้ว: เสียพื้นที่เก็บ 180 ม. และเกิดมุม 169° ที่ลบไม่ออก)
   *
   * ตรงนี้แค่ไม่วางแถวลงในเศษที่เข้าไม่ถึง จึงไม่มีเส้นทางไปหามันตั้งแต่แรก
   */
  let unreachableM2 = 0;
  let unreachableParts = 0;
  if (routingPolygon.geometry.type === 'MultiPolygon'
    && routingPolygon.geometry.coordinates.length > 1) {
    const parts = routingPolygon.geometry.coordinates.map((c) => turf.polygon(c));
    let main = parts[0];
    let mainArea = turf.area(parts[0]);
    for (const part of parts.slice(1)) {
      const a = turf.area(part);
      if (a > mainArea) { mainArea = a; main = part; }
    }
    for (const part of parts) {
      if (part === main) continue;
      unreachableM2 += turf.area(part);
      unreachableParts += 1;
    }
    routingPolygon = main;
  }

  /**
   * กันแถบหัวแปลงไว้ตีวง (ถ้าตั้งรัศมีวงเลี้ยวไว้)
   *
   * แถวจะถูกวางในพื้นที่ที่หดเข้ามาแล้ว ปลายแถวจึงเหลือที่ให้วนกลับ
   * ส่วนแถบรอบนอกเก็บด้วยการวิ่งวนรอบขอบเป็นชั้น ๆ ทีหลัง
   */
  /**
   * แบบข้ามแถวไม่ต้องกันหัวแปลงลึกเท่าแบบเรียงติดกัน
   *
   * เดินข้ามแถวทำให้ระยะข้างตอนกลับตัวกว้างขึ้นเป็น skip เท่า ถ้ากว้างถึง 2R
   * ก็เลี้ยวครึ่งวงกลมจบในแถบของมันเอง ไม่ต้องเลยปลายแถวเลย
   * ตรงนี้จึงบอกความกว้างที่ "จะเกิดขึ้นจริง" ให้ตัววางแผนหัวแปลงรู้
   */
  const skipGapM = rowPattern === 'skip'
    ? Math.max(safeSweep, Math.ceil((2 * turnRadius) / safeSweep) * safeSweep)
    : safeSweep;
  const plan = turnRadius > 0
    ? planHeadland({ polygon: finalPolygon, spacingM: safeSweep, radiusM: turnRadius, turf, gapM: skipGapM })
    : { interior: finalPolygon, rings: [], edge: null, depthM: 0, lapCount: 0, warnings: [] };
  /**
   * ตั้งรัศมีไว้ = ใช้เส้นทางแบบ "เก็บทอดไว้ก่อนแล้วต่อด้วยส่วนโค้ง" เสมอ
   *
   * ไม่ได้ผูกกับว่ามีวงหัวแปลงไหม เพราะบางกรณี (เช่นเดินข้ามแถวจนระยะข้าง
   * กว้างเกิน 2R) ไม่ต้องกันหัวแปลงเลยก็จริง แต่ยังต้องใส่ส่วนโค้งที่จุดกลับรถอยู่ดี
   *
   * เคยผูกไว้กับ rings.length > 0 แล้ววัดผล: แบบข้ามแถวได้ depth = 0
   * จึงหลุดไปใช้ทางเดิมที่ต่อแถวตรง ๆ — เหลือมุมเกิน 68 มุม พ่วงพับ 850 ม.
   */
  const headlandOn = turnRadius > 0 && !!plan.interior;
  // หดจนไม่เหลือที่ ก็ถอยไปวางแถวแบบเดิม (มีคำเตือนบอกผู้ใช้แล้ว)
  const rowPolygon = headlandOn ? plan.interior : finalPolygon;

  /**
   * วงขอบของก้อนที่ขยายระยะเผื่อแล้ว — ใช้กับตัวเดินอ้อมแบบส่วนโค้ง
   *
   * ตัวเดินอ้อมเดิมเลาะขอบเป็นเส้นหักซึ่งใส่ส่วนโค้งทีหลังไม่ได้เลย
   * (วัดแล้วขบวนพ่วงพับ 105° ที่ขอบเขตระยะเผื่อทุกจุด)
   * ตัวใหม่วางทางอ้อมเป็นส่วนโค้งสัมผัสแถวตั้งแต่แรก
   */
  /** ระยะจุดบนส่วนโค้งของทางอ้อม — ใช้เกณฑ์เดียวกับโค้งกลับหัวแถว */
  const arcDetourSpacing = Math.max(1.2, Math.min(1.4, safeSweep / 2));
  const detourRings = [];
  /** ก้อนที่ขยายระยะเผื่อแล้ว ในรูปแบบ turf — ใช้ตรวจว่าทางอ้อมปลอดภัย */
  const safeObstacles = [];
  /**
   * รัศมีที่ใช้วางทางอ้อม
   *
   * โหมดหัวแปลงใช้รัศมีวงเลี้ยว ส่วนโหมดกวาดธรรมดาไม่มีค่านั้น จึงใช้รัศมี
   * ที่ผู้ใช้ตั้งไว้สำหรับปัดหัวมุมแทน ซึ่งเป็นรัศมีที่รถทำได้จริงเหมือนกัน
   */
  const arcRadius = turnRadius > 0 ? turnRadius : cornerRadius;
  /**
   * ทางอ้อมแบบส่วนโค้งสัมผัส ใช้ได้ทั้งสองโหมด
   *
   * เดิมเปิดเฉพาะโหมดหัวแปลง โหมดกวาดธรรมดาจึงยังตัดแถวเป็นท่อนที่ขอบก้อน
   * แล้วเลาะขอบเป็นเส้นหักซึ่งมีขายาว 0.3-1.5 ม. ปัดมุมไม่ได้เลย
   * ผลคือรถหยุดหมุนอยู่กับที่ทุกครั้งที่เจอก้อน
   * (วัดกับ a.json: จุดหยุดหมุน 38 จุด โดย 28 จุดอยู่ที่ก้อน)
   *
   * ส่วนโค้งสัมผัสเข้าออกแถวแบบไม่หักมุม และจุดบนโค้งห่างเท่ากันตลอด
   * มุมต่อจุดจึงต่ำกว่าขีดหยุดหมุนโดยอัตโนมัติ
   */
  const arcOn = arcDetour && arcRadius > 0;
  if (arcOn) {
    rotatedObstacles.forEach((obsPoly) => {
      try {
        const b = turf.buffer(obsPoly, obstacleClearance, { units: 'meters' });
        const g = b && (b.geometry || b);
        if (!g) return;
        safeObstacles.push(b);
        const co = g.type === 'MultiPolygon' ? g.coordinates[0][0] : g.coordinates[0];
        detourRings.push(co.map((c) => [c[1], c[0]]));
      } catch (e) { /* ข้ามก้อนที่คำนวณไม่ได้ */ }
    });
  }

  const bbox = turf.bbox(rowPolygon);
  const [minX, minY, maxX, maxY] = bbox;
  const stepDeg = safeSweep / 111320;
  const routingBoundaryLine = turf.polygonToLine(routingPolygon);

  let points = [];
  let direction = 1;
  /** โหมดหัวแปลง: แถวแต่ละแนวถูกเก็บไว้ที่นี่ก่อน แล้วต่อทีเดียวตอนท้าย */
  const passes = [];
  /** แถวที่ก้อนกินเลยปลายแถวจนอ้อมด้วยส่วนโค้งไม่ได้ */
  let blockedRows = 0;
  /** แถวที่ใช้ทางอ้อมแบบส่วนโค้งได้จริง — ใช้ดูว่าฟีเจอร์ทำงานไหม */
  let arcRows = 0;
  /** ช่วงที่หลุดออกนอกกรอบแล้วดึงกลับเข้ามาได้ / ดึงกลับไม่ได้ */
  let outsideFixed = 0;
  let outsideLeft = 0;
  /** จำนวนครั้งที่วางทางอ้อมส่วนโค้งรอบก้อนได้สำเร็จ */
  let arcDetoursMade = 0;
  /** ในนั้น กี่แถวที่ใช้วิธีแนบตามรูปทรงก้อนได้ (ที่เหลือถอยไปใช้วงกลมล้อมรอบ) */
  let ringRows = 0;

  const snapInside = (rawPt) => {
    if (turf.booleanPointInPolygon(turf.point(rawPt), routingPolygon)) return rawPt;
    try {
      if (routingBoundaryLine.type === 'FeatureCollection') {
        let minD = Infinity;
        let closest = rawPt;
        turf.featureEach(routingBoundaryLine, (f) => {
          const nearest = turf.nearestPointOnLine(f, turf.point(rawPt));
          if (nearest.properties.dist < minD) {
            minD = nearest.properties.dist;
            closest = nearest.geometry.coordinates;
          }
        });
        return closest;
      }
      return turf.nearestPointOnLine(routingBoundaryLine, turf.point(rawPt)).geometry.coordinates;
    } catch (e) {
      return rawPt;
    }
  };

  const addLine = (coordsArray) => {
    if (coordsArray.length < 2) return;
    coordsArray.forEach((rawPt) => {
      if (points.length >= MAX_POINTS) return;
      const pt = snapInside(rawPt);
      const last = points[points.length - 1];
      if (last && Math.abs(last[0] - pt[1]) < 1e-9 && Math.abs(last[1] - pt[0]) < 1e-9) return;
      points.push([pt[1], pt[0]]);
    });
  };

  const pushSegment = (seg, isReverse) => {
    if (points.length >= MAX_POINTS) return;
    const startPt = isReverse ? seg[1] : seg[0];
    const endPt = isReverse ? seg[0] : seg[1];

    if (points.length > 0) {
      const lastPt = points[points.length - 1];
      let crossesVoid = false;
      for (let j = 1; j <= 10; j++) {
        const fraction = j / 11;
        const lat = lastPt[0] + (startPt[1] - lastPt[0]) * fraction;
        const lng = lastPt[1] + (startPt[0] - lastPt[1]) * fraction;
        if (!turf.booleanPointInPolygon(turf.point([lng, lat]), routingPolygon)) {
          crossesVoid = true;
          break;
        }
      }
      if (crossesVoid) {
        addLine(routeAlongBoundary([lastPt[1], lastPt[0]], startPt, routingPolygon));
      } else {
        addLine([[lastPt[1], lastPt[0]], startPt]);
      }
    } else {
      points.push([startPt[1], startPt[0]]);
    }
    addLine([startPt, endPt]);
  };

  /**
   * ต่อ "แนวหลายจุด" เข้ากับเส้นทาง — ของเดิม pushSegment รับได้แค่สองจุด
   *
   * แถวที่มีทางอ้อมส่วนโค้งไม่ใช่เส้นตรงสองจุดอีกต่อไป จึงต้องมีตัวนี้
   * ตรรกะการเชื่อมจากจุดก่อนหน้า (เลาะขอบถ้าลากตรงแล้วออกนอกพื้นที่)
   * ยกมาจาก pushSegment ทั้งดุ้น เพื่อให้พฤติกรรมตรงกัน
   *
   * @param {Array<[number,number]>} pl จุดในรูปแบบ [lat,lng]
   */
  /**
   * ทางอ้อมส่วนโค้งเส้นนี้ใช้ได้ไหม
   *
   * จุดหัวท้ายแถวไม่ต้องตรวจขอบเขต เพราะมันมาจากจุดตัดของแนวกวาดกับขอบเขต
   * อยู่แล้ว จึงอยู่บนเส้นขอบพอดี ซึ่งเลขทศนิยมทำให้หลุดออกไปนิดเดียวได้
   * แล้ว booleanPointInPolygon ตอบว่า "นอกขอบเขต" ทุกแถว
   * (เคยพลาดตรงนี้: วางทางอ้อมได้จริงแค่ 1 จาก 13 แถวที่ควรได้)
   *
   * ส่วนการตรวจว่าชนก้อนไหม ตรวจครบทุกจุดเสมอ
   */
  const checkArcSafe = (r) => {
    if (!r || r.blocked || !r.points || r.points.length < 2) return false;
    return r.points.every((q, qi) => {
      const pt = turf.point([q[1], q[0]]);
      const isEnd = qi === 0 || qi === r.points.length - 1;
      if (!isEnd && !turf.booleanPointInPolygon(pt, finalPolygon)) return false;
      return !safeObstacles.some((o) => turf.booleanPointInPolygon(pt, o));
    });
  };

  /**
   * ทางอ้อมแบบแนบรูปทรงใช้ได้ไหม
   *
   * ต้องผ่านด่านเดิมทุกข้อ (อยู่ในกรอบ · ไม่ชนก้อน) และเพิ่มอีกข้อ:
   * มุมต่อจุดต้องไม่เกินขีดที่บอร์ดจะหยุดหมุน
   *
   * ข้อหลังจำเป็น เพราะการเดินตามขอบรูปทรงแปลก ๆ บางรูปทำให้เกิดจุดหักคม
   * (วัดกับสามเหลี่ยมยาว: เจอมุม 175°) ซึ่งแย่กว่าอ้อมกว้างด้วยวงกลมเสียอีก
   * ถ้าไม่ผ่านก็ถอยไปใช้วงกลมล้อมรอบตามเดิม
   */
  const ringDetourOk = (r) => {
    if (!checkArcSafe(r)) return false;
    const P = r.points;
    for (let i = 1; i < P.length - 1; i += 1) {
      const t = Math.abs(angleDiff(bearingDeg(P[i - 1], P[i]), bearingDeg(P[i], P[i + 1])));
      if (t > pivotAngleDeg) return false;
    }
    return true;
  };

  const pushPolyline = (pl) => {
    if (!pl || pl.length < 2 || points.length >= MAX_POINTS) return;
    const startPt = [pl[0][1], pl[0][0]];
    if (points.length > 0) {
      const lastPt = points[points.length - 1];
      let crossesVoid = false;
      for (let j = 1; j <= 10; j += 1) {
        const fraction = j / 11;
        const lat = lastPt[0] + (startPt[1] - lastPt[0]) * fraction;
        const lng = lastPt[1] + (startPt[0] - lastPt[1]) * fraction;
        if (!turf.booleanPointInPolygon(turf.point([lng, lat]), routingPolygon)) {
          crossesVoid = true;
          break;
        }
      }
      if (crossesVoid) {
        addLine(routeAlongBoundary([lastPt[1], lastPt[0]], startPt, routingPolygon));
      } else {
        addLine([[lastPt[1], lastPt[0]], startPt]);
      }
    } else {
      points.push([startPt[1], startPt[0]]);
    }
    addLine(pl.map((q) => [q[1], q[0]]));
  };

  /** ตัดแนวกวาดหนึ่งเส้นด้วยขอบเขตและสิ่งกีดขวาง แล้วคืนช่วงที่วิ่งได้จริง */
  /**
   * แถวเต็ม ๆ ที่ตัดด้วยขอบเขตอย่างเดียว ยังไม่ตัดด้วยก้อน
   *
   * โหมดหัวแปลงใช้ตัวนี้ แล้วให้ตัวเดินอ้อมแบบส่วนโค้งจัดการก้อนเอง
   * ถ้าตัดด้วยก้อนไปก่อน จุดกลับตัวจะไปอยู่ติดขอบก้อนซึ่งไม่มีที่ตีวง
   */
  const wholeSweepLine = (sweepLine, axis) => {
    let intersects;
    try {
      intersects = turf.lineIntersect(sweepLine, rowPolygon);
    } catch (e) {
      return [];
    }
    if (intersects.features.length < 2) return [];
    const crossings = intersects.features.map((f) => f.geometry.coordinates);
    crossings.sort((a, b) => a[axis] - b[axis]);
    const out = [];
    for (let i = 0; i < crossings.length - 1; i += 2) {
      const seg = [crossings[i], crossings[i + 1]];
      const dist = turf.distance(turf.point(seg[0]), turf.point(seg[1]), { units: 'meters' });
      if (dist < 0.1) continue;
      const mid = turf.midpoint(turf.point(seg[0]), turf.point(seg[1]));
      if (!turf.booleanPointInPolygon(mid, rowPolygon)) continue;
      out.push(seg);
    }
    return out;
  };

  const splitSweepLine = (sweepLine, axis) => {
    const validSegments = [];
    let intersects;
    try {
      intersects = turf.lineIntersect(sweepLine, rowPolygon);
    } catch (e) {
      return validSegments;
    }
    if (intersects.features.length < 2) return validSegments;

    const crossings = intersects.features.map((f) => f.geometry.coordinates);
    crossings.sort((a, b) => a[axis] - b[axis]);

    for (let i = 0; i < crossings.length - 1; i += 2) {
      const seg = [crossings[i], crossings[i + 1]];
      const pts = [seg[0], seg[1]];
      const line = turf.lineString(seg);

      rotatedObstacles.forEach((obsPoly) => {
        try {
          const safeObs = turf.buffer(obsPoly, obstacleClearance, { units: 'meters' });
          turf.lineIntersect(line, safeObs).features.forEach((f) => pts.push(f.geometry.coordinates));
        } catch (e) {
          /* ignore */
        }
      });

      pts.sort((a, b) => a[axis] - b[axis]);

      for (let k = 0; k < pts.length - 1; k++) {
        const subSeg = [pts[k], pts[k + 1]];
        const dist = turf.distance(turf.point(subSeg[0]), turf.point(subSeg[1]), { units: 'meters' });
        if (dist < 0.1) continue;

        const mid = turf.midpoint(turf.point(subSeg[0]), turf.point(subSeg[1]));
        if (!turf.booleanPointInPolygon(mid, rowPolygon)) continue;
        // และต้องอยู่ในก้อนที่วิ่งถึงได้ ไม่ใช่เศษที่วงระยะเผื่อตัดขาดไป
        if (unreachableParts > 0 && !turf.booleanPointInPolygon(mid, routingPolygon)) continue;

        let blocked = false;
        for (const obsPoly of rotatedObstacles) {
          const safeObs = turf.buffer(obsPoly, obstacleClearance, { units: 'meters' });
          if (turf.booleanPointInPolygon(mid, safeObs)) {
            blocked = true;
            break;
          }
        }
        if (!blocked) validSegments.push(subSeg);
      }
    }
    return validSegments;
  };

  const runSweep = (start, end, step, axis, buildLine) => {
    const forward = step > 0;
    let iter = 0;
    for (let v = start; forward ? v <= end : v >= end; v += step) {
      if (iter++ > 10000) break;
      try {
        const validSegments = splitSweepLine(buildLine(v), axis);
        if (validSegments.length === 0) continue;
        if (headlandOn) {
          /**
           * โหมดหัวแปลงใช้ "แถวเต็ม" แล้วอ้อมก้อนด้วยส่วนโค้ง
           *
           * ถ้าอ้อมไม่ได้ (ก้อนกินเลยปลายแถว) ถึงค่อยถอยไปใช้แถวที่ตัดแล้ว
           */
          const whole = detourRings.length ? wholeSweepLine(buildLine(v), axis) : [];
          const segs = [];
          if (whole.length) {
            for (const seg of whole) {
              const pa = [seg[0][1], seg[0][0]];
              const pb = [seg[1][1], seg[1][0]];
              /**
               * อ้อมก้อนด้วยส่วนโค้งสัมผัสแทนการตัดแถวเป็นท่อน
               *
               * ตัดแถวทำให้เกิดจุดกลับตัวติดขอบก้อน ซึ่งเป็นที่ที่ไม่มีที่ตีวง
               * ส่วนโค้งสัมผัสทำให้รัศมีความโค้งไม่ต่ำกว่าที่ขบวนทำได้ตลอดทาง
               */
              /**
               * ด่านตรวจก่อนใช้ทางอ้อม + ลองทั้งสองด้าน
               *
               * ทางอ้อมโป่งออกด้านข้างเพื่อเลี่ยงก้อน ซึ่งอาจไปโผล่นอกขอบเขต
               * หรือไปชนก้อนอื่นที่อยู่ข้าง ๆ ได้ โดยเฉพาะตอนก้อนอยู่ชิดขอบ
               * หรือมีหลายก้อนใกล้กัน (วัดกับแปลง 4 ก้อน: พ่วงพับพุ่งเป็น 292 ม.)
               *
               * ด้านโดยปริยายคือ "ด้านที่ใกล้กว่า" ซึ่งบางทีตัน ทั้งที่อีกด้านว่าง
               * จึงลองให้ครบก่อนยอมถอย  ถ้าไม่ผ่านทั้งคู่ ถอยไปใช้แถวที่ตัดด้วย
               * ก้อนแบบเดิม ซึ่งแม้จะมีมุมกลับตัว แต่ก็ยังอยู่ในขอบเขตและไม่ชนก้อน
               */
              let r = null;
              let picked = false;
              /**
               * ลองแนบตามรูปทรงก้อนก่อน แล้วค่อยถอยไปใช้วงกลมล้อมรอบ
               *
               * วงกลมล้อมรอบดีกับก้อนกลม แต่ก้อนที่ยาวเรียวจะอ้อมกว้างเกินจริงมาก
               * (แถว 100 ม. · ก้อน 60x4 ม.: เบี่ยงออกข้าง 31.9 ม. ทั้งที่ควรแค่ 3 ม.)
               *
               * ตัวแนบรูปทรงเดินตามขอบที่ขยายระยะเผื่อแล้วตรง ๆ วัดผลได้
               *      ก้อนกลม r=8       9.1 -> 9.0 ม.  (เท่าเดิม)
               *      จัตุรัส 16x16    12.4 -> 9.0 ม.
               *      สี่เหลี่ยม 40x6  21.7 -> 4.0 ม.
               *      สี่เหลี่ยม 60x4  31.9 -> 3.0 ม.
               *
               * ถ้าไม่ผ่านด่านตรวจเดิมแม้แต่ข้อเดียว ก็ถอยไปใช้ของเดิมทั้งหมด
               * พฤติกรรมเดิมจึงยังอยู่ครบเป็นตาข่ายรองรับ
               */
              for (const side of [null, 1, -1]) {
                r = rowWithRingDetours(pa, pb, detourRings, {
                  radius: turnRadius, arcSpacing: arcDetourSpacing, side,
                });
                if (ringDetourOk(r)) { picked = true; ringRows += 1; break; }
              }
              if (!picked) {
                for (const opt of [
                  { radius: turnRadius, arcSpacing: arcDetourSpacing },
                  { radius: turnRadius, arcSpacing: arcDetourSpacing, side: 1 },
                  { radius: turnRadius, arcSpacing: arcDetourSpacing, side: -1 },
                ]) {
                  r = rowWithArcDetours(pa, pb, detourRings, opt);
                  if (checkArcSafe(r)) { picked = true; break; }
                }
              }
              if (picked) {
                segs.push(r.points);
                if (r.detours > 0) arcDetoursMade += 1;
                continue;
              }
              /**
               * ก้อนกินเลยปลายแถวจนอ้อมไม่ได้ — ถอยไปใช้แถวที่ตัดด้วยก้อนแทน
               *
               * ห้ามถอยไปเป็นเส้นตรงเต็มแถว ไม่งั้นเส้นทางลากทะลุก้อน
               * (วัดกับแปลง 4 ก้อน: พ่วงพับ 162° และขบวนชนก้อน 8 ม.)
               */
              blockedRows += 1;
              const lo = Math.min(seg[0][axis], seg[1][axis]);
              const hi = Math.max(seg[0][axis], seg[1][axis]);
              for (const sub2 of validSegments) {
                const m = (sub2[0][axis] + sub2[1][axis]) / 2;
                if (m >= lo && m <= hi) segs.push([[sub2[0][1], sub2[0][0]], [sub2[1][1], sub2[1][0]]]);
              }
            }
          } else {
            validSegments.forEach((seg) => segs.push([[seg[0][1], seg[0][0]], [seg[1][1], seg[1][0]]]));
          }
          if (segs.length === 0) { direction *= -1; continue; }
          passes.push(direction === 1
            ? segs
            : segs.slice().reverse().map((pl) => pl.slice().reverse()));
        } else {
          /**
           * โหมดกวาดธรรมดา — ใช้แถวเต็มแล้วอ้อมก้อนด้วยส่วนโค้งเหมือนกัน
           *
           * ต่างจากโหมดหัวแปลงตรงที่ต่อแถวเข้ากับเส้นทางทันที ไม่ได้เก็บไว้
           * ประกอบทีหลัง เพราะโหมดนี้ไม่มีแถบหัวแปลงให้วิ่งวน
           */
          let lines = null;
          if (arcOn && detourRings.length) {
            const whole = wholeSweepLine(buildLine(v), axis);
            if (whole.length) {
              lines = [];
              for (const seg of whole) {
                /**
                 * ลองอ้อมทั้งสองด้านก่อนยอมแพ้
                 *
                 * ตัวเลือกด้านโดยปริยายคือ "ด้านที่ใกล้กว่า" ซึ่งบางทีไปชนก้อน
                 * ข้าง ๆ หรือทะลุขอบเขตพอดี ทั้งที่อีกด้านว่างอยู่
                 * แปลงที่ก้อนเยอะจะเจอกรณีนี้บ่อยมาก
                 */
                const tries = [
                  { radius: arcRadius, arcSpacing: arcDetourSpacing },
                  { radius: arcRadius, arcSpacing: arcDetourSpacing, side: 1 },
                  { radius: arcRadius, arcSpacing: arcDetourSpacing, side: -1 },
                ];
                let r = null;
                let picked = false;
                // แนบตามรูปทรงก้อนก่อน ถ้าไม่ผ่านค่อยถอยไปใช้วงกลมล้อมรอบ
                /**
                 * ลองทั้งสามแบบเหมือนตัวเดินอ้อมแบบวงกลม
                 *
                 * แบบแรกให้มันเลือกด้านที่เบี่ยงน้อยที่สุดเอง แต่มันไม่รู้จัก
                 * ขอบเขตแปลง ก้อนใหญ่ที่อยู่ค่อนไปทางขอบจึงมักเลือกด้านที่
                 * ทะลุออกนอกแปลง แล้วถูกด่านตรวจปฏิเสธทั้งที่อีกด้านว่างอยู่
                 */
                for (const side of [null, 1, -1]) {
                  r = rowWithRingDetours(
                    [seg[0][1], seg[0][0]], [seg[1][1], seg[1][0]], detourRings,
                    { radius: arcRadius, arcSpacing: arcDetourSpacing, side }
                  );
                  if (ringDetourOk(r)) { picked = true; ringRows += 1; break; }
                }
                if (!picked) {
                  for (const opt of tries) {
                    r = rowWithArcDetours(
                      [seg[0][1], seg[0][0]], [seg[1][1], seg[1][0]], detourRings, opt
                    );
                    if (checkArcSafe(r)) { picked = true; break; }
                  }
                }
                if (picked) {
                  lines.push(r.points);
                  if (r.detours > 0) arcDetoursMade += 1;
                  continue;
                }
                /**
                 * แถวที่ไม่เจอก้อนเลยก็ใช้ได้ ไม่ใช่แค่แถวที่มีทางอ้อม
                 *
                 * เดิมเช็ค r.detours > 0 ด้วย ทำให้แถวโล่ง ๆ ที่ไม่ต้องอ้อมอะไร
                 * ถูกตีว่า "อ้อมไม่ได้" แล้วถอยไปใช้ทางเดิมทุกแถว
                 * (วัดกับแปลง 80x80: 39 จาก 40 แถวถอยกลับ ทั้งที่มีก้อนแค่ก้อนเดียว)
                 */
                /**
                 * จุดหัวท้ายแถวไม่ต้องตรวจขอบเขต
                 *
                 * มันมาจากจุดตัดของแนวกวาดกับขอบเขตอยู่แล้ว จึงอยู่บนเส้นขอบพอดี
                 * ซึ่งเลขทศนิยมทำให้หลุดออกไปข้างนอกได้นิดเดียว แล้ว
                 * booleanPointInPolygon ตอบว่า "นอกขอบเขต" ทุกแถว
                 * ผลคือทางอ้อมส่วนโค้งถูกปฏิเสธหมด (วางได้จริงแค่ 1 จาก 13 แถว)
                 *
                 * ส่วนการตรวจว่าชนก้อนไหม ยังตรวจครบทุกจุดเหมือนเดิม
                 */
                // อ้อมไม่ได้ทั้งสองด้าน ถอยไปใช้แถวที่ตัดด้วยก้อน
                blockedRows += 1;
                const lo2 = Math.min(seg[0][axis], seg[1][axis]);
                const hi2 = Math.max(seg[0][axis], seg[1][axis]);
                for (const sub of validSegments) {
                  const m = (sub[0][axis] + sub[1][axis]) / 2;
                  if (m >= lo2 && m <= hi2) lines.push([[sub[0][1], sub[0][0]], [sub[1][1], sub[1][0]]]);
                }
              }
              if (!lines.length) lines = null;
            }
          }
          if (lines) {
            arcRows += 1;
            const ordered = direction === 1
              ? lines
              : lines.slice().reverse().map((pl) => pl.slice().reverse());
            ordered.forEach((pl) => pushPolyline(pl));
          } else if (direction === 1) {
            validSegments.forEach((seg) => pushSegment(seg, false));
          } else {
            validSegments.reverse().forEach((seg) => pushSegment(seg, true));
          }
        }
        direction *= -1;
      } catch (e) {
        // ข้ามแนวที่คำนวณไม่ได้ ไม่ให้ล้มทั้งการคำนวณ (พฤติกรรมเดียวกับเวอร์ชันเดิม)
        console.warn('sweep line skipped:', e.message);
      }
    }
  };

  if (sweepDirection === 'horizontal') {
    const startLat = sweepStartH === 'top' ? maxY : minY;
    const endLat = sweepStartH === 'top' ? minY : maxY;
    const step = sweepStartH === 'top' ? -stepDeg : stepDeg;
    runSweep(startLat, endLat, step, 0, (lat) =>
      turf.lineString([
        [minX - 0.001, lat],
        [maxX + 0.001, lat],
      ])
    );
  } else {
    const startLng = sweepStartV === 'left' ? minX : maxX;
    const endLng = sweepStartV === 'left' ? maxX : minX;
    const step = sweepStartV === 'left' ? stepDeg : -stepDeg;
    runSweep(startLng, endLng, step, 1, (lng) =>
      turf.lineString([
        [lng, minY - 0.001],
        [lng, maxY + 0.001],
      ])
    );
  }

  /**
   * โหมดหัวแปลง: ประกอบเส้นทางจริงตรงนี้
   *
   * ลำดับคือ วิ่งวนเก็บหัวแปลงก่อน แล้วค่อยเข้าไปเก็บแถวข้างใน
   * ทำหัวแปลงก่อนเพราะตอนแถวข้างในกลับตัว รถจะวนอยู่บนหัวแปลงที่ตัดไปแล้ว
   * ถ้าทำทีหลังจะเหยียบหญ้าที่ยังไม่ตัดจนล้มก่อนถึงคิวมัน
   */
  let turnsMade = 0;
  let turnsFailed = 0;
  let droppedRows = 0;
  if (headlandOn) {
    /**
     * แบบข้ามแถว: จัดลำดับใหม่เป็น 0,skip,2skip,... แล้ววนกลับมาเก็บที่เว้นไว้
     *
     * ต้องกลับทิศแถวสลับกันเหมือนเดิม ไม่งั้นจะไม่ใช่การกลับตัวแล้ววงกลับใส่ไม่ได้
     */
    /**
     * ทิ้งแถวที่สั้นเกินกว่าจะคุ้มค่าที่จะเข้าไป
     *
     * แถวสั้น ๆ (ปลายแปลงที่สอบเข้า หรือเศษที่ก้อนตัดขาด) ต้องกลับตัวสองครั้ง
     * เพื่อวิ่งแค่ไม่กี่เมตร ซึ่งเป็นจังหวะที่พ่วงพับที่สุด
     *
     * เกณฑ์ = ความยาววงกลับหนึ่งครั้ง (2R) ถ้าแถวสั้นกว่าที่ใช้กลับตัว
     * ก็ไม่คุ้มจะเข้าไป  เครื่องจักรเกษตรจริงก็ข้ามแถวพวกนี้เหมือนกัน
     */
    const minRowM = 2 * turnRadius;
    const worth = passes.filter((pass) => {
      let L = 0;
      for (const [a, b] of pass) {
        const dy = (b[0] - a[0]) * 111320;
        const dx = (b[1] - a[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180);
        L += Math.hypot(dx, dy);
      }
      return L >= minRowM;
    });
    const kept = worth.length >= 2 ? worth : passes;
    droppedRows = passes.length - kept.length;

    const ordered = rowPattern === 'skip' ? reorderSkip(kept, skipGapM / safeSweep) : kept;

    const joined = joinPassesWithTurns(ordered, {
      radiusM: turnRadius,
      /**
       * ระยะจุดบนส่วนโค้ง — ต้องอยู่ในช่วงแคบ ๆ ระหว่างข้อจำกัดสองข้อ
       *
       *   ต่ำกว่า 1.0 ม.  ตัวลดจุดมองเป็น "ขาสั้นที่แทบไม่เลี้ยว" แล้วตัดทิ้ง
       *                   ส่วนโค้งกลายเป็นมุมหัก (วัดกับตัวแอล: 79° -> 99°)
       *   สูงกว่า 1.4 ม.  มุมต่อจุดเกิน 25° ไปกระตุ้นตัวปัดมุมให้มาปัดซ้ำ
       *                   ทับส่วนโค้งที่วางไว้ดีแล้ว (วัดแล้วพุ่งเป็น 128°)
       *
       * 1.2 ม. อยู่ตรงกลางพอดี — เหนือเกณฑ์ขาสั้น 1.0 ม. และได้มุมต่อจุด
       * 22° ที่รัศมี 3.13 ม. ซึ่งยังต่ำกว่า 25°
       */
      arcSpacing: Math.max(1.2, Math.min(1.4, safeSweep / 2)),
    });
    turnsMade = joined.turns;
    turnsFailed = joined.straight;

    const push = (pt) => {
      if (points.length >= MAX_POINTS) return;
      const last = points[points.length - 1];
      if (last && Math.abs(last[0] - pt[0]) < 1e-9 && Math.abs(last[1] - pt[1]) < 1e-9) return;
      points.push(pt);
    };
    const spiral = spiralFromRings(plan.rings, plan.edge, safeSweep, turnRadius);

    // ใส่ส่วนโค้งให้หัวแปลงพร้อมรอยต่อเข้าแถวแรกในคราวเดียว
    // ส่งสองจุดแรกของส่วนแถวไปด้วย ไม่งั้นมุมที่จุดเข้าแถวจะกลายเป็นปลายเส้น
    // แล้วไม่ถูกตัด (ตัวใส่ส่วนโค้งแก้ได้เฉพาะมุมที่อยู่ระหว่างกลาง)
    const lead = joined.points.slice(0, 2);
    smoothHeadland(spiral, lead, turnRadius).forEach(push);
    joined.points.slice(lead.length).forEach(push);

  }

  const truncated = points.length >= MAX_POINTS;

  // ตาข่ายกันพลาด: ยังอยู่ในระนาบที่หมุนแล้ว จึงเทียบกับ rotatedObstacles ได้ตรง ๆ
  points = repairObstacleCrossings(points, rotatedObstacles, obstacleClearance, routingPolygon);

  /**
   * ตาข่ายชั้นสอง: ห้ามหลุดออกนอกกรอบที่ผู้ใช้วาด
   *
   * ตัวซ่อมด้านบนเดินอ้อมรอบก้อนอย่างเดียว ไม่รู้จักขอบเขต พอก้อนคร่อมขอบแปลง
   * มันจะเลือกด้านที่สั้นกว่าซึ่งอยู่นอกแปลง  ต้องดึงกลับเข้ามาอีกชั้น
   */
  const clipped = clipToBoundary(
    points, finalPolygon, routingPolygon,
    // เดินอ้อมด้วยรูปที่ขยายระยะเผื่อแล้ว แต่ตรวจว่าชนด้วยรูปก้อนจริง
    safeObstacles, rotatedObstacles
  );
  points = clipped.points;
  outsideFixed = clipped.fixed;
  outsideLeft = clipped.leftOut;

  /**
   * ตาข่ายชั้นสาม: ตรวจก้อนอีกรอบหลังดึงกลับเข้ากรอบ
   *
   * ตัวดึงกลับเข้ากรอบต่อช่วงใหม่ได้ (เลาะขอบ หรือต่อตรงข้ามช่วงที่หลุด)
   * ช่วงที่ต่อใหม่นั้นยังไม่เคยผ่านตัวตรวจก้อนเลย  วัดกับแปลงจริงที่มี 33 ก้อน:
   * มันแก้จุดที่หลุดกรอบไป 1 ช่วง แล้วเหลือช่วงที่พาดก้อนไว้ให้ต่อ
   *
   * เรียกซ้ำตรงนี้ไม่เปลืองอะไร ถ้าไม่มีอะไรต้องซ่อมมันจะคืนของเดิมทันที
   */
  points = repairObstacleCrossings(points, rotatedObstacles, obstacleClearance, routingPolygon);

  if (sweepAngle !== 0) {
    points = points.map((pt) => {
      const rp = turf.transformRotate(turf.point([pt[1], pt[0]]), sweepAngle, { pivot: polyCenter });
      return [rp.geometry.coordinates[1], rp.geometry.coordinates[0]];
    });
  }

  let distance = 0;
  if (points.length >= 2) {
    distance = turf.length(turf.lineString(points.map((p) => [p[1], p[0]])), { units: 'meters' });
  }

  // เศษพื้นที่ที่วงระยะเผื่อตัดขาด — ต้องบอก ไม่ใช่ข้ามไปเงียบ ๆ
  // ผู้ใช้จะเห็นว่าเส้นทางไม่เก็บมุมนั้น แล้วไม่รู้ว่าทำไม
  const warnings = [...plan.warnings];
  if (headlandOn && droppedRows > 0) {
    warnings.push(
      `ข้ามแถวสั้น ${droppedRows} แถว — สั้นกว่าระยะที่ใช้กลับตัว (${(2 * turnRadius).toFixed(1)} ม.) `
      + 'เข้าไปแล้วต้องกลับตัวสองครั้งเพื่อวิ่งไม่กี่เมตร ซึ่งเป็นจังหวะที่พ่วงพับที่สุด'
    );
  }
  if (headlandOn && turnsFailed > 0) {
    warnings.push(
      `มีจุดกลับรถ ${turnsFailed} จุดที่วางส่วนโค้งไม่ได้ (ต่อตรงไปตามเดิม) — `
      + 'มักเกิดตรงที่สิ่งกีดขวางตัดแถวจนสั้นผิดปกติ'
    );
  }
  if (unreachableParts > 0) {
    warnings.push(
      `ข้ามพื้นที่ ${unreachableParts} ส่วน รวม ${unreachableM2.toFixed(0)} ตร.ม. — `
      + 'ระยะเผื่อรอบสิ่งกีดขวางพาดถึงขอบพื้นที่ จนตัดส่วนนั้นขาดจากที่เหลือ '
      + 'เข้าไปต้องลุยผ่านเขตระยะเผื่อ จึงไม่วางเส้นทางไปที่นั่น '
      + '(ถ้าต้องการเก็บ ให้ลดระยะเผื่อ หรือขยับขอบพื้นที่)'
    );
  }

  return {
    waypoints: points,
    distance,
    area: turf.area(finalPolygon),
    truncated,
    unreachableM2,
    unreachableParts,
    warnings,
    // ทางอ้อมแบบส่วนโค้งได้ผลกี่แถว — ใช้ตรวจว่าฟีเจอร์ทำงานจริงไหม
    detour: { rings: detourRings.length, arcRows, arcDetoursMade, ringRows, blockedRows },
    // ช่วงที่เคยหลุดออกนอกกรอบ — ดึงกลับได้กี่ช่วง เหลือกี่จุด
    outside: { fixed: outsideFixed, left: outsideLeft },
    headland: headlandOn
      ? {
        depthM: plan.depthM, lapCount: plan.lapCount,
        turns: turnsMade, straight: turnsFailed, droppedRows, blockedRows,
        arcDetours: detourRings.length,
      }
      : null,
  };
}
