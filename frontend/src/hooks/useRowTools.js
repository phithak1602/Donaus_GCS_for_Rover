// ==========================================
// เครื่องมือสร้างเส้นทางแบบแถวขนาน สำหรับโหมดพ่วงท้าย
// ==========================================
//
// ทั้งสองเครื่องมือรับข้อมูลจาก "เส้นตรง" ที่วาดด้วยเครื่องมือเดิมของหน้าวางแผน
// จึงไม่ต้องเพิ่มโหมดวาดใหม่ และไกด์ระหว่างวาด (ระยะ · องศา) ก็ใช้ได้ทันที
//
//   1. แถวขนานจากเส้นเดียว   วาดแถวแรกแถวเดียว -> ทำซ้ำออกข้าง N แถว
//   2. จับคู่จุดเป็นแถว        คลิก 2 จุดต่อแถว -> ต่อให้เป็นเส้นทางเดียว
//
// ทั้งคู่เขียนผลลงเส้นทางผ่าน plan.setRawWaypoints ตัวเดิม
// จึงย้อนกลับได้ แก้ไขต่อได้ ส่งออกได้ เหมือนเส้นทางที่สร้างด้วยวิธีอื่น
//
// การแก้มุมที่หักเกินขีด ไม่ได้ทำอัตโนมัติแล้ว — ใช้เครื่องมือ "ดัดมุมเอง"
// ที่ตัวสร้างเส้นทางแทน (ดู lib/headland.js) โดยกันแถบหัวแปลงไว้ตีวงตั้งแต่แรก

import { useCallback, useMemo, useState } from 'react';
import * as turf from '@turf/turf';

import { buildParallelRows, connectRows, connectRowsAvoiding } from '../lib/rowPath';
import { checkTrainCollisions } from '../lib/trailer';
import { makeLocalFrame, pathLengthM } from '../lib/geo';

/** สรุปคุณภาพเส้นทางสำหรับโชว์ก่อน-หลัง */
function audit(points, geo, obstacles) {
  if (!points || points.length < 2) return null;
  const c = checkTrainCollisions(points, geo, { obstacles: obstacles || [], step: 0.5 });
  return {
    lenM: pathLengthM(points),
    jackM: c.jackknifeSteps * 0.5,
    hitM: c.obstacleHits * 0.5,
    maxHitchDeg: c.maxHitchDeg,
    points: points.length,
  };
}

/**
 * จับจุดที่คลิกมาเป็นคู่ ๆ แล้วแปลงเป็นแถว
 *
 * คลิกสองครั้งได้หนึ่งแถว — หัวแถวกับท้ายแถว
 * snapParallel = บังคับให้ทุกแถวขนานกับแถวแรก และยาวเท่ากัน
 * (คนคลิกด้วยมือย่อมเบี้ยวเล็กน้อยเสมอ ถ้าไม่บังคับ แถวจะไม่ขนานกัน)
 */
export function pairsToRows(line, { snapParallel = true } = {}) {
  const pairs = [];
  for (let i = 0; i + 1 < line.length; i += 2) pairs.push([line[i], line[i + 1]]);
  if (pairs.length < 2 || !snapParallel) {
    return pairs.map(([a, b]) => ({ a, b }));
  }

  const frame = makeLocalFrame(pairs[0][0]);
  const A = frame.toXY(pairs[0][0]);
  const B = frame.toXY(pairs[0][1]);
  const dx = B[0] - A[0];
  const dy = B[1] - A[1];
  const len = Math.hypot(dx, dy) || 1;
  const u = [dx / len, dy / len];

  return pairs.map(([p0, q0], i) => {
    if (i === 0) return { a: p0, b: q0 };
    const p = frame.toXY(p0);
    const q = frame.toXY(q0);
    // ให้แถวนี้ขนานกับแถวแรก โดยยึดจุดกึ่งกลางที่ผู้ใช้คลิกไว้
    const flip = (q[0] - p[0]) * u[0] + (q[1] - p[1]) * u[1] < 0 ? -1 : 1;
    const half = len / 2;
    const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    return {
      a: frame.toLatLng([mid[0] - u[0] * half * flip, mid[1] - u[1] * half * flip]),
      b: frame.toLatLng([mid[0] + u[0] * half * flip, mid[1] + u[1] * half * flip]),
    };
  });
}

export function useRowTools(plan, trailer) {
  const [spacing, setSpacing] = useState(2);
  const [count, setCount] = useState(8);
  const [side, setSide] = useState(1);
  const [snapParallel, setSnapParallel] = useState(true);
  const [avoidObstacles, setAvoidObstacles] = useState(true);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState(null);
  const [undoStack, setUndoStack] = useState(null);

  const geo = trailer.geo;
  const obstacles = plan.obstacles;
  // กรอบพื้นที่ที่วาดไว้ ใช้เลือกด้านที่จะอ้อมสิ่งกีดขวาง ไม่ให้ทางอ้อมล้ำออกนอกแปลง
  const boundary = plan.savedPolygon;
  // ต้อง useMemo ไม่งั้น `|| []` สร้างอาร์เรย์ใหม่ทุก render
  const line = useMemo(() => plan.savedLine || [], [plan.savedLine]);

  /**
   * ระยะเผื่อรอบสิ่งกีดขวางที่เครื่องมือนี้ใช้
   *
   * ใช้ค่าเดียวกับที่หน้าวางแผนตั้งไว้ ไม่ได้คิดจากขนาดพ่วงอีกแล้ว
   * (ขนาดพ่วงใช้เฉพาะการจำลองการวิ่ง ไม่เข้ามายุ่งกับการวางเส้นทาง)
   */
  const clearance = plan.clearanceM ?? 0.3;

  // ขยายสิ่งกีดขวางไว้ใช้หาทางอ้อม — turf.buffer หนัก จึงทำครั้งเดียวต่อการเปลี่ยน
  const bufferRings = useCallback((pad) => {
    const out = [];
    for (const ring of obstacles || []) {
      if (!ring || ring.length < 3) continue;
      try {
        const closed = [...ring, ring[0]].map((p) => [p[1], p[0]]);
        const b = turf.buffer(turf.polygon([closed]), pad, { units: 'meters' });
        if (b) out.push(b);
      } catch (e) { /* ข้ามรูปที่คำนวณไม่ได้ */ }
    }
    return out;
  }, [obstacles]);

  const buffered = useMemo(
    () => bufferRings(clearance + geo.recommendedRadius),
    [bufferRings, clearance, geo]
  );
  const safeRings = useMemo(() => bufferRings(clearance), [bufferRings, clearance]);

  const opts = useMemo(() => ({
    radius: geo.recommendedRadius,
    overrun: geo.overrun,
    clearance,
    obstacles,
    buffered,
    safeRings,
    boundary,
    avoidObstacles,
    turf,
    // เช็คด้วยรูปขบวนจริง ไม่ใช่แค่เส้นกึ่งกลาง
    isClear: (pts) => pts.length < 2
      || checkTrainCollisions(pts, geo, { obstacles: obstacles || [], step: 0.5, maxReports: 1 })
        .obstacleLegs === 0,
    /** ระยะที่พ่วงพับเกินขีด ใช้เตือนในรายงานของเครื่องมือ */
    measureJackknifeM: (pts) => {
      if (!pts || pts.length < 2) return 0;
      return checkTrainCollisions(pts, geo, { obstacles: obstacles || [], step: 0.5 })
        .jackknifeSteps * 0.5;
    },
  }), [geo, obstacles, buffered, safeRings, boundary, avoidObstacles, clearance]);

  /** เขียนผลลงเส้นทาง พร้อมเก็บของเดิมไว้ให้ย้อนกลับ */
  const commit = useCallback((res, label) => {
    const before = audit(plan.rawWaypoints, geo, obstacles);
    setReport((prev) => {
      setUndoStack({ points: plan.rawWaypoints, report: prev });
      return {
        label,
        rows: res.rows?.length ?? 0,
        skip: res.skip ?? 1,
        skipUsed: res.skip ?? 1,
        detoured: res.detours ?? 0,
        outwardM: res.outwardM ?? 0,
        trimmed: res.trimmed ?? 0,
        droppedRows: res.dropped ?? 0,
        warnings: res.warnings || [],
        before,
        after: audit(res.points, geo, obstacles),
      };
    });
    plan.setRawWaypoints(res.points);
  }, [plan, geo, obstacles]);

  /** ตัวห่อร่วม — จับ error, ตั้ง busy, แปลงข้อความผิดพลาดเป็นรายงาน */
  const run = useCallback((build, label) => {
    setBusy(true);
    try {
      const res = build();
      if (typeof res === 'string') {
        setReport({ label, rows: 0, skip: 1, warnings: [res], before: null, after: null });
        return;
      }
      if (!res || !res.points || res.points.length < 2) {
        setReport({
          label, rows: 0, skip: 1, before: null, after: null,
          warnings: ['สร้างเส้นทางไม่สำเร็จ — ลองปรับระยะห่างแถวหรือจำนวนแถว'],
        });
        return;
      }
      commit(res, label);
    } catch (e) {
      setReport({
        label, rows: 0, skip: 1, before: null, after: null,
        warnings: [`เกิดข้อผิดพลาด: ${e.message}`],
      });
    } finally {
      setBusy(false);
    }
  }, [commit]);

  /** 1. ทำซ้ำแถวต้นแบบออกข้าง */
  const parallel = useCallback(() => {
    run(() => {
      const a = line[0];
      const b = line[line.length - 1];
      if (!a || !b) return 'ยังไม่ได้วาดแถวต้นแบบ';
      if (!(pathLengthM([a, b]) > 1)) return 'แถวต้นแบบสั้นเกินไป — ลากให้ยาวอย่างน้อย 1 ม.';
      const rows = buildParallelRows(a, b, { spacing: Number(spacing), count: Number(count), side });
      if (rows.length < 2) return 'ต้องมีอย่างน้อย 2 แถว';
      const res = avoidObstacles ? connectRowsAvoiding(rows, opts) : connectRows(rows, opts);
      return { rows, ...res };
    }, 'แถวขนานจากเส้นเดียว');
  }, [run, line, opts, spacing, count, side, avoidObstacles]);

  /** 2. จับคู่จุดที่คลิกเป็นแถว */
  const fromPairs = useCallback(() => {
    run(() => {
      const rows = pairsToRows(line, { snapParallel });
      if (rows.length < 2) return 'ต้องคลิกอย่างน้อย 4 จุด (2 จุดต่อแถว × 2 แถว)';
      const tooShort = rows.findIndex((r) => pathLengthM([r.a, r.b]) < 1);
      if (tooShort >= 0) return `แถวที่ ${tooShort + 1} สั้นเกินไป — สองจุดของแถวเดียวกันอยู่ชิดกันเกิน`;
      // ผู้ใช้เลือกลำดับแถวเองด้วยการคลิก จึงเดินตามลำดับนั้น
      const o = { ...opts, preserveOrder: true };
      const res = avoidObstacles ? connectRowsAvoiding(rows, o) : connectRows(rows, o);
      return { rows, ...res };
    }, 'จับคู่จุดเป็นแถว');
  }, [run, line, opts, snapParallel, avoidObstacles]);

  const undo = useCallback(() => {
    if (!undoStack) return;
    plan.setRawWaypoints(undoStack.points || []);
    setReport(undoStack.report || null);
    setUndoStack(null);
  }, [undoStack, plan]);

  // ---- ตัวเลขช่วยตัดสินใจ ----
  const minSpacing = 2 * geo.recommendedRadius;
  const skipPreview = Number(spacing) > 0
    ? Math.max(1, Math.ceil(minSpacing / Number(spacing)))
    : 1;
  const templateLen = line.length >= 2 ? pathLengthM([line[0], line[line.length - 1]]) : 0;

  return {
    spacing, setSpacing,
    count, setCount,
    side, setSide,
    snapParallel, setSnapParallel,
    avoidObstacles, setAvoidObstacles,
    busy, report, canUndo: !!undoStack,
    lineCount: line.length,
    templateLen,
    minSpacing,
    skipPreview,
    parallel, fromPairs, undo,
  };
}

export default useRowTools;
