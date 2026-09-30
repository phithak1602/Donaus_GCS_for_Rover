// ==========================================
// สร้างเส้นทางหลายรูปแบบ แล้วเทียบให้ดูว่าแบบไหนดีกว่า
// ==========================================
//
// ใช้ได้ทั้งหน้าวางแผนภารกิจปกติและหน้าโหมดพ่วง
// ถ้าส่ง geo ของขบวนพ่วงมาด้วยจะวัด "พ่วงพับ" กับ "ขบวนชนก้อน" เพิ่มให้
//
// ทำไมต้อง "ลองทุกแบบ" ไม่ใช่เลือกให้เลย
// ------------------------------------
// ไม่มีรูปแบบไหนชนะทุกแปลง วัดกับสี่เหลี่ยม 110x70 · จัตุรัส 80x80 · ตัวแอล
// และแปลงที่มีก้อนแล้วพบว่าอันดับสลับกันไปมาตลอด
//
//      แถวขนาน   นิ่งที่สุด (มุมเกิน 0-2 มุม) แต่ยาวที่สุด
//      ก้นหอย    สั้นกว่าถึง 16-44% แต่มุมเยอะกว่าเมื่อมีก้อนกลางแปลง
//      กระจายจุด อยู่ตรงกลาง และเลี่ยงก้อนได้ดีที่สุด
//
// เดาแทนผู้ใช้ไม่ได้ว่าจะเอา "นิ่ง" หรือ "เร็ว" จึงสร้างให้ครบแล้วโชว์ตัวเลข
// ให้ตัดสินใจเอง พร้อมชี้ว่าแบบไหนเด่นด้านไหน

import { useCallback, useMemo, useState } from 'react';

import { makeLocalFrame } from '../lib/geo';
import { simplifyPath, buildKeepOut, countObstacleCrossings, boundaryEscape } from '../lib/simplify';
import { followWaypoints } from '../lib/roverSim';
import { checkTrainCollisions } from '../lib/trailer';
import { ROUTE_PATTERNS, buildRoute } from '../lib/routePatterns';

/**
 * วัดคุณภาพเส้นทางด้วยเกณฑ์ที่คนขับรถพ่วงสนใจจริง ๆ
 *
 * วัดจาก "จุดที่ส่งขึ้นรถจริง" ด้วยค่าตั้งตัวลดจุดชุดเดียวกับปุ่มอัปโหลด
 * แล้วให้ตัวจำลองวิ่งตามจุดแบบบอร์ด (WP_RADIUS · WP_PIVOT_ANGLE · อัตราเลี้ยว)
 *
 * ทำไมไม่นับมุมบนเส้นทางดิบเหมือนเดิม
 * ----------------------------------
 * เดิมลดจุดด้วยค่าปริยายของแผงเอง ซึ่งไม่ใช่ค่าที่หน้าโหมดพ่วงอัปโหลดจริง
 * และวัดมุมพับจากเส้นทางดิบ  ตัวเลขบนการ์ดจึงบอกว่า "ไม่หยุดหมุน"
 * ได้ทั้งที่จุดที่ส่งขึ้นรถจริงหยุดหมุนหลายสิบครั้ง
 * (วัดกับพื้นที่เต็มลานดอยสะเก็ด แบบปัดหัวมุม: ดิบ 6 มุม · ส่งจริง 43 มุม)
 */
function score(waypoints, { obstacles, clearance, geo, uploadOpts, nav, polygon = null }) {
  const pts = uploadOpts ? simplifyPath(waypoints, uploadOpts).points : waypoints;

  const frame = makeLocalFrame(pts[0]);
  const xy = pts.map((p) => frame.toXY(p));
  /**
   * จุดที่บอร์ด "หยุดหมุนอยู่กับที่" จริง ๆ
   *
   * นับจากตัวจำลอง ไม่ใช่นับมุมบนเส้น  เพราะจุดที่ชิดกันกว่า WP_RADIUS
   * บอร์ดข้ามไปทั้งกลุ่มแล้วเลี้ยวด้วยมุมรวม ซึ่งนับมุมทีละจุดมองไม่เห็น
   */
  const run = followWaypoints(xy, { nav, geo, recordStepM: 5, recordStepDeg: 45 });

  // ชนก้อน/ออกนอกขอบ ยังใช้ตัวตรวจรูปร่างทั้งขบวนตัวเดิม (บนจุดที่ส่งจริง)
  const c = geo ? checkTrainCollisions(pts, geo, { obstacles, step: 0.5 }) : null;

  let lenM = 0;
  for (let i = 1; i < xy.length; i += 1) lenM += Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);

  /**
   * ความปลอดภัยต้องวัดได้ทุกหน้า ไม่ใช่เฉพาะโหมดพ่วง
   *
   * เดิมตัวเลข "ชนก้อน" มาจาก checkTrainCollisions ซึ่งต้องมีรูปทรงขบวน
   * หน้าวางแผนปกติไม่มีพ่วง (geo = null) การ์ดจึงไม่แสดงอะไรเลยเรื่องก้อน
   * ทั้งที่วัดกับแปลงจริงแล้ว "แบบรถไถ" ตัดผ่านก้อน 878 ช่วง และ
   * "ไถวนซ้าย" 427 ช่วง — สองแบบนี้จงใจออกแบบมาเพื่อพื้นที่โล่ง
   * แต่ผู้ใช้ไม่มีทางรู้จากการ์ดเลยว่าแปลงของตัวเองไม่เข้าเงื่อนไข
   *
   * เส้นกึ่งกลางตัดก้อนกี่ช่วง กับหลุดนอกแปลงไปไกลแค่ไหน วัดได้โดยไม่ต้องมีพ่วง
   */
  let crossCount = 0;
  try {
    const strict = buildKeepOut(obstacles || [], 0);
    crossCount = countObstacleCrossings(pts, strict).count;
  } catch (e) { crossCount = 0; }
  const esc = boundaryEscape(pts, polygon);

  const limit = geo ? (geo.jackknifeDeg || 80) : 80;
  return {
    points: pts.length,
    sharp: run.pivotCount,
    // หยุดหมุนแล้วพ่วงพับเกินขีด = พ่วงชนตัวรถ
    sharpOver: run.pivotsOverLimit,
    hasTrain: !!geo,
    jackOver: geo ? run.maxHitchDeg > limit : false,
    jackM: c ? c.jackknifeSteps * 0.5 : 0,
    hitM: c ? c.obstacleHits * 0.5 : 0,
    outM: c ? (c.boundaryHits || 0) * 0.5 : 0,
    // เส้นกึ่งกลางตัดผ่านก้อนกี่ช่วง (วัดได้ทุกหน้า ไม่ต้องมีพ่วง)
    crossCount,
    // หลุดออกนอกแปลงกี่จุด และไกลสุดกี่เมตร
    outCount: esc.count,
    outMaxM: esc.maxM,
    lenM,
    maxHitchDeg: geo ? run.maxHitchDeg : 0,
    timeS: run.timeS,
    stuck: run.stuck,
    clearance,
  };
}

/**
 * @param {object} plan ผลจาก useMissionPlan (อ่านขอบเขต/ก้อน/ระยะห่าง และเขียนเส้นทางกลับ)
 * @param {object|null} geo รูปทรงขบวนพ่วง (null = ไม่มีพ่วง วัดเรื่องพ่วงไม่ได้)
 * @param {number} pivotAngleDeg WP_PIVOT_ANGLE ที่อ่านจากบอร์ด — มุมที่รถจะหยุดหมุน
 * @param {number} defaultRadius รัศมีวงเลี้ยวเริ่มต้นเมื่อไม่มีพ่วง
 * @param {object} nav ค่านำทางของบอร์ด (simParamsFromBoard) — ใช้จำลองการวิ่งตามจุด
 */
export function useRoutePatterns(plan, geo, { pivotAngleDeg = 60, defaultRadius = 2.5, nav = null } = {}) {
  const [radius, setRadius] = useState(
    () => Number((geo ? geo.recommendedRadius : defaultRadius).toFixed(2))
  );
  /**
   * รัศมีของการ์ด "ใช้เส้นทางเดิม ปัดแค่หัวมุม" — แยกจากรัศมีวงเลี้ยวของแผง
   *
   * แบบนั้นไม่ได้วางเส้นทางใหม่ แต่เรียกตัวคำนวณเดียวกับหน้าวางแผนปกติ
   * จึงต้องตั้งค่าได้เองให้ตรงกับหน้านั้นเป๊ะ ๆ ไม่ใช่ไปใช้รัศมีวงเลี้ยวของขบวน
   * ซึ่งเป็นคนละเรื่องกัน (ค่าเริ่มต้นเท่ากับค่าเริ่มต้นของหน้าวางแผนปกติ)
   */
  const [cornerRadius, setCornerRadius] = useState(1.0);
  const [cornerMinRadius, setCornerMinRadius] = useState(0.5);
  /**
   * ซ่อมจุดหยุดหมุนอัตโนมัติ (pivotRepair.js) — เปิดเป็นค่าเริ่มต้น
   *
   * ปิดได้เพื่อเทียบกับเส้นทางแบบเดิม ถ้าหน้างานเจอว่าผลซ่อมไม่เหมาะ
   */
  const [repairOn, setRepairOn] = useState(true);
  const [results, setResults] = useState(null);
  const [busy, setBusy] = useState(false);
  /** ความคืบหน้าตอนกด "ลองทุกแบบ" — ใช้บอกว่าเหลืออีกกี่ใบ */
  const [progress, setProgress] = useState(null);
  const [applied, setApplied] = useState(null);
  const [undoStack, setUndoStack] = useState(null);

  const ready = plan.savedPolygon && plan.savedPolygon.length >= 3;

  const ctx = useMemo(() => ({
    savedPolygon: plan.savedPolygon,
    obstacles: plan.obstacles,
    spacing: Math.max(0.1, Number(plan.sweepSpacing) || 2),
    angle: Number(plan.sweepAngle) || 0,
    direction: plan.sweepDirection,
    startH: plan.sweepStartH,
    startV: plan.sweepStartV,
    clearance: plan.clearanceM,
    radius: Math.max(0.1, Number(radius) || 0.1),
    /**
     * ค่าจากบอร์ดจริง ไม่ใช่ค่าสมมติ
     *
     * เดิมไม่ได้ส่งมา ตัวสร้างจึงถอยไปใช้ 0.3 / 60 ตายตัวเสมอ ทั้งที่ปุ่มคำนวณ
     * ของหน้าเดียวกันใช้ค่าที่อ่านจากบอร์ด  พอบอร์ดตั้ง WP_RADIUS ไว้ 1 ม.
     * ปุ่มคำนวณปัดได้ 0 มุม แต่แผงนี้ปัดได้ 23 มุม (วัดกับ a.json) — คนละเส้นทาง
     * ทั้งที่ตั้งค่าที่มองเห็นเหมือนกันหมด
     */
    wpRadius: plan.effectiveWpRadius,
    pivotAngleDeg,
    // แบบ "ใช้เส้นทางเดิม ปัดแค่หัวมุม" ต้องอิงค่าของหน้านี้เป๊ะ ๆ ถึงจะได้
    // เส้นทางเดียวกับปุ่มคำนวณ ไม่ใช่รัศมีของแผงนี้ซึ่งมีไว้ให้แบบอื่นตีวงกลับ
    /**
     * ค่าของการ์ด "ปัดแค่หัวมุม" มาจากช่องของการ์ดเอง
     *
     * เดิมดึงจากแผงตั้งค่าเส้นทางของหน้านี้ แต่หน้าโหมดพ่วงไม่มีช่องพวกนั้นแล้ว
     * (ปุ่มคำนวณของหน้านั้นไม่ปัดมุม) จึงต้องมีช่องของตัวเอง
     */
    pageRadius: Math.max(0, Number(cornerRadius) || 0),
    pageMinRadius: Math.max(0, Number(cornerMinRadius) || 0),
    // ส่งรูปทรงขบวนไปด้วย ตัวสร้างจะได้เลือกทางอ้อมที่พ่วงพับน้อยที่สุดเองได้
    geo,
    // ตัวซ่อมจุดหยุดหมุนต้องจำลองด้วยค่าบอร์ดจริง
    nav,
    repairPivots: repairOn,
  }), [plan.savedPolygon, plan.obstacles, plan.sweepSpacing, plan.sweepAngle,
    plan.sweepDirection, plan.sweepStartH, plan.sweepStartV, plan.clearanceM,
    plan.effectiveWpRadius, cornerRadius, cornerMinRadius,
    radius, pivotAngleDeg, geo, nav, repairOn]);

  /**
   * สร้างทีละแบบ ไม่ใช่ทีเดียวหมด
   *
   * ปัญหาเดิม
   * --------
   * ปุ่ม "ลองทุกแบบให้ดู" สร้างครบหกแบบรวดเดียวในลูปเดียว โดยไม่คืนคิวให้
   * เบราว์เซอร์เลย  รวมกันนานพอที่ Chrome จะขึ้นกล่อง "หน้าเว็บไม่ตอบสนอง"
   *
   * เวลาที่วัดได้ต่อแบบ (แปลงจริง 33 ก้อน)
   *      ก้นหอย 0.4 วิ · ปัดหัวมุม 0.7 วิ · แบ่งเซลล์ 0.9 วิ
   *      ข้ามแถว 1.0 วิ · แถวขนาน 1.3 วิ · เลือกองศา 14-28 วิ
   *
   * "เลือกองศา" ตัวเดียวกินเวลามากกว่าที่เหลือรวมกันหลายเท่า เพราะมันลอง
   * กวาดทุกองศาทีละ 15° แล้วเทียบผล  คนที่แค่อยากดูแบบก้นหอยจึงต้องรอมันด้วย
   * โดยไม่ได้อะไรเลย
   *
   * ตอนนี้กดที่การ์ดไหนก็คำนวณเฉพาะแบบนั้น และปุ่มลองทุกแบบยังมีอยู่
   * แต่ทำทีละแบบพร้อมคืนคิวให้เบราว์เซอร์ระหว่างแบบ หน้าจอจึงไม่ค้าง
   * และเห็นผลทยอยขึ้นทีละใบ
   */
  const [busyId, setBusyId] = useState(null);

  const computeOne = useCallback(async (id) => {
    if (!ready) return null;
    setBusyId(id);
    // ปล่อยให้เบราว์เซอร์ได้วาดสถานะ "กำลังคำนวณ" ของการ์ดใบนี้ก่อน
    await new Promise((r) => setTimeout(r, 30));
    let entry;
    try {
      const t0 = performance.now();
      const r = buildRoute(id, ctx);
      const ms = performance.now() - t0;
      entry = (!r.waypoints || r.waypoints.length < 4)
        ? { id, ok: false, warnings: r.warnings || ['สร้างเส้นทางไม่ได้'], ms }
        : {
          id,
          ok: true,
          waypoints: r.waypoints,
          warnings: r.warnings || [],
          // ผลของตัวซ่อมจุดหยุดหมุน (null = ปิดอยู่)
          repair: r.repair || null,
          ms,
          ...score(r.waypoints, {
            obstacles: ctx.obstacles, clearance: ctx.clearance, geo,
            uploadOpts: plan.uploadSimplifyOpts, nav, polygon: ctx.savedPolygon,
          }),
        };
    } catch (e) {
      entry = { id, ok: false, warnings: [`สร้างไม่สำเร็จ: ${e.message}`], ms: 0 };
    } finally {
      setBusyId(null);
    }
    // เก็บผลของแบบอื่นไว้ ไม่ล้างทิ้งเวลาคำนวณทีละใบ
    setResults((prev) => {
      const rest = (prev || []).filter((x) => x.id !== id);
      return [...rest, entry].sort(
        (a, b) => ROUTE_PATTERNS.findIndex((p) => p.id === a.id)
          - ROUTE_PATTERNS.findIndex((p) => p.id === b.id)
      );
    });
    return entry;
  }, [ready, ctx, geo, plan.uploadSimplifyOpts, nav]);

  /** ลองทุกแบบ — ทีละแบบ คืนคิวให้เบราว์เซอร์ระหว่างทาง */
  const compute = useCallback(async () => {
    if (!ready) return;
    setBusy(true);
    setApplied(null);
    setResults([]);
    setProgress({ done: 0, total: ROUTE_PATTERNS.length });
    try {
      for (let i = 0; i < ROUTE_PATTERNS.length; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await computeOne(ROUTE_PATTERNS[i].id);
        setProgress({ done: i + 1, total: ROUTE_PATTERNS.length });
        // คืนคิวให้เบราว์เซอร์ได้วาดผลใบที่เพิ่งเสร็จ ก่อนเริ่มใบถัดไป
        // eslint-disable-next-line no-await-in-loop
        await new Promise((r) => setTimeout(r, 0));
      }
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }, [ready, computeOne]);

  /** เอาแบบที่เลือกไปใช้จริง */
  const apply = useCallback((id) => {
    const r = results && results.find((x) => x.id === id);
    if (!r || !r.ok) return;
    setUndoStack(plan.rawWaypoints);
    plan.setRawWaypoints(r.waypoints);
    setApplied(id);
  }, [results, plan]);

  const undo = useCallback(() => {
    if (!undoStack) return;
    plan.setRawWaypoints(undoStack);
    setUndoStack(null);
    setApplied(null);
  }, [undoStack, plan]);

  /**
   * แบบที่ดีที่สุดในแต่ละด้าน — ใช้ติดป้ายให้ผู้ใช้เห็นเร็ว ๆ
   *
   * "นิ่งที่สุด" ดูมุมหักก่อน แล้วค่อยดูพ่วงพับ เพราะมุมหักคือตัวที่ทำให้
   * บอร์ดหยุดหมุนอยู่กับที่ ซึ่งเสียเวลาและทำให้พ่วงพับตามมา
   */
  const best = useMemo(() => {
    const all = (results || []).filter((r) => r.ok);
    if (!all.length) return {};
    /**
     * แบบที่ลากทะลุก้อนไม่ควรได้ป้ายชมเชย
     *
     * วัดกับแปลงจริง: "แบบรถไถ" ได้ทั้งป้าย "หยุดหมุนน้อยสุด" และ "สั้นที่สุด"
     * ทั้งที่เส้นกึ่งกลางตัดผ่านก้อน 14 ช่วง  ผู้ใช้ที่เลือกจากป้ายจะได้
     * เส้นทางที่วิ่งชนของจริง เพราะป้ายดูแต่ความนุ่มกับความสั้น
     *
     * ถ้าไม่มีแบบไหนเลยที่เลี่ยงก้อนได้ ก็ยังติดป้ายให้เหมือนเดิม
     * (ไม่งั้นหน้าจอจะว่างเปล่าโดยไม่มีคำแนะนำอะไร) แต่การ์ดจะมีป้ายแดงกำกับอยู่แล้ว
     */
    const clean = all.filter((r) => !(r.crossCount > 0));
    const pool = clean.length ? clean : all;
    const pick = (cmp) => pool.slice().sort(cmp)[0].id;
    return {
      smooth: pick((a, b) => (a.sharp - b.sharp) || (a.jackM - b.jackM)),
      short: pick((a, b) => a.lenM - b.lenM),
      // "เลี่ยงก้อนดีสุด" ต้องนับการตัดผ่านตัวก้อนก่อน แล้วค่อยดูว่าเฉียดเขตเผื่อแค่ไหน
      safe: all.slice().sort((a, b) => ((a.crossCount || 0) - (b.crossCount || 0))
        || (a.hitM - b.hitM) || (a.jackM - b.jackM))[0].id,
    };
  }, [results]);

  return {
    patterns: ROUTE_PATTERNS,
    radius, setRadius,
    cornerRadius, setCornerRadius,
    cornerMinRadius, setCornerMinRadius,
    repairOn,
    // เปลี่ยนแล้วล้างผลเดิม — การ์ดจะได้ไม่โชว์ตัวเลขของอีกโหมดค้างไว้
    setRepairOn: (v) => { setRepairOn(!!v); setResults(null); setApplied(null); },
    pivotAngleDeg,
    hasTrain: !!geo,
    ready,
    busy,
    // ใบไหนกำลังคำนวณอยู่ (null = ไม่มี) — ใช้ปิดปุ่มเฉพาะใบนั้น
    busyId,
    // ความคืบหน้าตอนกด "ลองทุกแบบ" — ใช้บอกว่าทำไปกี่ใบแล้ว
    progress,
    results,
    best,
    applied,
    compute,
    computeOne,
    apply,
    undo,
    canUndo: !!undoStack,
  };
}

export default useRoutePatterns;
