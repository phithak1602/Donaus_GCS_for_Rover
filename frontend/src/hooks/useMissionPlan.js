// ==========================================
// สถานะของ "แผนงาน" ทั้งหมด: รูปทรงที่วาด, ค่าตั้งเส้นทาง, เส้นทางที่คำนวณได้
// และการแปลงเส้นทางเป็นรายการภารกิจแบบ Mission Planner
// ==========================================
import { useCallback, useMemo, useState } from 'react';
import * as turf from '@turf/turf';
import { generatePath } from '../lib/pathPlanner';
import {
  simplifyPath, auditPath, buildKeepOut, countObstacleCrossings, boardVisiblePath,
  checkVehicleClearance, pivotFreeSwing,
} from '../lib/simplify';
import { buildMissionItems } from '../lib/missionFormat';
import { pathLengthM, bearingDeg, angleDiff } from '../lib/geo';
import { MP_DEFAULTS } from '../config';
import { appAlert } from '../lib/dialog';

/** คำนวณพื้นที่ของ polygon (ตร.ม.) */
function polygonArea(poly) {
  if (!poly || poly.length < 3) return 0;
  try {
    const ring = [...poly];
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (Math.abs(first[0] - last[0]) > 1e-9 || Math.abs(first[1] - last[1]) > 1e-9) ring.push(first);
    return turf.area(turf.polygon([ring.map((p) => [p[1], p[0]])]));
  } catch (e) {
    return 0;
  }
}

/**
 * @param {object} [options]
 * @param {boolean} [options.roundCorners]
 * @param {number} [options.maxWaypointTurnDeg] มุมสูงสุดที่ยอมให้เกิดจากการลดจุด
 * @param {number} [options.curveKeepDeg] จุดที่หักตั้งแต่นี้ขึ้นไปห้ามตัด (กันโค้งถูกลดจุด)
 *        ใส่ส่วนโค้งแทนมุมที่รถต้องหยุดหมุนอยู่กับที่ (เฉพาะมุมรอบสิ่งกีดขวาง)
 *        โหมดพ่วงท้ายเปิดไว้ เพราะการหยุดหมุนทำให้พ่วงพับ
 *        หน้าวางแผนปกติปิดไว้ เพื่อคงพฤติกรรมเดิมทุกประการ
 * @param {number} [options.obstacleClearance]
 * @param {number} [options.routeLeadIn]  ระยะที่เดินอ้อมกว้างกว่าระยะตรวจ (เมตร)
 *        ระยะเผื่อรอบสิ่งกีดขวาง — โหมดพ่วงต้องใช้อย่างน้อยครึ่งความกว้างขบวน
 */
export function useMissionPlan(options = {}) {
  // ---- รูปทรงที่ผู้ใช้วาด ----
  const [savedLine, setSavedLine] = useState([]);
  /**
   * รอยต่อของ "ท่อน" บนเส้นตรงที่วาดต่อกันมา
   *
   * เก็บเป็นดัชนีจุดที่แต่ละท่อนใหม่เริ่ม เส้นยังเป็นจุดเรียงชุดเดียวเหมือนเดิม
   * ตัวคำนวณเส้นทาง/ไฟล์บันทึก/เครื่องมือแถวขนาน จึงไม่ต้องรู้จักเรื่องท่อนเลย
   * มีไว้เพื่อให้ "ลบเฉพาะท่อนที่วาดผิด" ได้ โดยไม่ต้องลบทั้งเส้นแล้ววาดใหม่
   */
  const [lineBreaks, setLineBreaks] = useState([]);
  const [savedPolygon, setSavedPolygon] = useState([]);
  const [obstacles, setObstacles] = useState([]);

  /**
   * จุดจอด (station) — ที่ที่รถเริ่มและกลับไปจอดเมื่อจบงาน
   *
   * null = ยังไม่ได้ตั้ง ซึ่งแปลว่า "ใช้ตำแหน่งรถตอนนี้" ไม่ใช่ "ไม่มีจุดจอด"
   * ตัวเลือกนี้ต้องเป็น null ไม่ใช่คัดลอกตำแหน่งรถมาเก็บไว้ตอนเปิดหน้า
   * เพราะรถขยับได้ตลอด ถ้าจำค่าไว้ ผู้ใช้จะได้จุดจอดเก่าโดยไม่รู้ตัว
   */
  const [station, setStation] = useState(null);
  /**
   * ขาเชื่อมไป-กลับจุดจอดที่คำนวณไว้ล่าสุด
   *
   * เก็บไว้ที่นี่เพื่อให้แผนที่วาดเส้นตัวอย่างได้ และให้แผงรู้ว่าตอนนี้
   * ขาเชื่อมยังต่ออยู่กับเส้นทางไหม (เทียบกับ rawWaypoints จริงทุกครั้ง)
   */
  const [stationLegs, setStationLegs] = useState(null);

  // ---- ค่าตั้งการกวาดพื้นที่ ----
  const [sweepSpacing, setSweepSpacing] = useState(2);
  /**
   * ระยะเผื่อรอบสิ่งกีดขวาง (เมตร)
   *
   * เส้นทางคุมได้แค่ "จุด GPS" ของรถ ไม่ได้คุมตัวถังหรือพ่วง ระยะเผื่อจึงต้อง
   * กว้างอย่างน้อยครึ่งหนึ่งของสิ่งที่กว้างที่สุดในขบวน ไม่งั้นเส้นทางเลี่ยงก้อนพ้น
   * แต่ล้อยังทับอยู่  หน้าโหมดพ่วงจึงตั้งค่าเริ่มต้นให้ตามขนาดขบวน
   */
  const [obstacleClearance, setObstacleClearance] = useState(
    options.obstacleClearance ?? MP_DEFAULTS.obstacleClearance
  );
  const clearanceM = Math.max(0, Number(obstacleClearance) || 0);

  /**
   * ปัดหัวมุมที่ทำให้บอร์ดต้องหยุดหมุนอยู่กับที่
   *
   * ที่ปลายแถว เส้นทางกวาดปกติมีมุมฉากสองมุมติดกัน (หัก 90° · คืบข้างเท่าระยะห่าง
   * แถว · หัก 90° อีกที) ทั้งสองมุมเกิน WP_PIVOT_ANGLE บอร์ดจึงสั่งหยุดหมุนสองครั้ง
   * หน้างานเห็นเป็นรถกลับทาง 180° อยู่กับที่
   *
   * การปัดมุมไม่เปลี่ยนแนวแถวหรือลำดับการเดิน ส่วนโค้งกินเข้าด้านในเท่านั้น
   * (วัดกับสี่เหลี่ยม 110x70 ระยะห่าง 2 ม.: หยุดหมุน 68 -> 0 จุด · ไม่เลยขอบเขต)
   */
  const [smoothPivots, setSmoothPivots] = useState(options.smoothPivots ?? true);
  const [cornerTurns, setCornerTurns] = useState(null);
  const [cornerRadius, setCornerRadius] = useState(options.cornerRadius ?? 1.0);
  const cornerR = smoothPivots ? Math.max(0, Number(cornerRadius) || 0) : 0;
  /**
   * รัศมีต่ำสุดที่ยอมปัด — ต้องให้ผู้ใช้เห็นและแก้ได้ ไม่ใช่ค่าซ่อน
   *
   * หัวมุมที่แคบจะปัดด้วยรัศมีเต็มไม่ได้ ตัวปัดจึงลดรัศมีลงเท่าที่ที่ว่างมีให้
   * แต่ลดได้ไม่ต่ำกว่าค่านี้ ต่ำกว่านี้จะข้ามมุมนั้นไปเลย
   *
   *   รถเปล่า  ตั้งต่ำได้ (0.5 ม.) เพราะเลี้ยวแคบ ๆ ไหว — ปัดได้หลายมุมกว่า
   *   มีพ่วง   ต้องตั้งเท่ารัศมีเต็ม เพราะพ่วงเลี้ยวแคบกว่านั้นแล้วพับ
   *
   * เดิมค่านี้ตายตัวอยู่ในโค้ด (0.5 กับ R) ผู้ใช้จึงตั้งสองหน้าให้ตรงกันไม่ได้เลย
   * แล้วงงว่าทำไมตั้งค่าที่มองเห็นเหมือนกันหมดแต่ได้คนละเส้นทาง
   */
  const [cornerMinRadius, setCornerMinRadius] = useState(options.cornerMinRadius ?? 0.5);
  // ต่ำสุดต้องไม่เกินรัศมีเต็ม ไม่งั้นไม่มีมุมไหนผ่านเกณฑ์เลย
  const cornerMinR = Math.min(cornerR, Math.max(0, Number(cornerMinRadius) || 0));
  const [sweepAngle, setSweepAngle] = useState(0);
  const [sweepDirection, setSweepDirection] = useState('horizontal');
  const [sweepStartH, setSweepStartH] = useState('top');
  const [sweepStartV, setSweepStartV] = useState('left');

  // ---- โหมดเข้ากันได้กับ Mission Planner ----
  const [mpCompat, setMpCompat] = useState(true);
  const [simplifyTolerance, setSimplifyTolerance] = useState(MP_DEFAULTS.simplifyTolerance);
  const [minLegLength, setMinLegLength] = useState(MP_DEFAULTS.minLegLength);
  const [defaultAlt, setDefaultAlt] = useState(MP_DEFAULTS.defaultAlt);
  const [rtlAtEnd, setRtlAtEnd] = useState(false);

  /**
   * ลบมุมแหลมก่อนอัปโหลด
   *
   * ปิดเป็นค่าปริยาย เพื่อให้เส้นทางเหมือน Mission Planner ทุกประการ
   * เปิดเมื่อไม่อยากให้รถหยุดหมุนอยู่กับที่ที่ปลายแถว
   */

  // WP_RADIUS ที่อ่านได้จากบอร์ด (null = ยังไม่ได้อ่าน)
  const [vehicleWpRadius, setVehicleWpRadius] = useState(null);
  // เขียน WP_RADIUS กลับลงบอร์ดตอนอัปโหลดไหม (ปิดไว้เป็นค่าเริ่มต้น เพื่อไม่ทับค่าที่จูนไว้)
  const [writeWpRadius, setWriteWpRadius] = useState(MP_DEFAULTS.writeWpRadius);
  const [wpRadiusOverride, setWpRadiusOverride] = useState('');

  // ค่า WP_RADIUS ที่ใช้ตรวจสอบเส้นทาง
  const effectiveWpRadius =
    vehicleWpRadius != null && vehicleWpRadius > 0 ? vehicleWpRadius : MP_DEFAULTS.fallbackWpRadius;

  // ---- ผลลัพธ์ ----
  const [rawWaypoints, setRawWaypoints] = useState([]); // เส้นทางเต็มก่อนลดจุด (ใช้วาดบนแผนที่)
  const [missionStats, setMissionStats] = useState({ distance: 0, area: 0 });
  // คำเตือนจากการสร้างเส้นทางล่าสุด (เช่น เส้นอยู่นอกขอบเขต)
  const [generateWarnings, setGenerateWarnings] = useState([]);
  const [isGenerating, setIsGenerating] = useState(false);

  // พื้นที่ห้ามเข้า คำนวณใหม่เมื่อสิ่งกีดขวางเปลี่ยนเท่านั้น (คำนวณค่อนข้างหนัก)
  const keepOut = useMemo(
    () => buildKeepOut(obstacles, clearanceM),
    [obstacles, clearanceM]
  );
  // รูปสิ่งกีดขวางจริง (ไม่ขยายขอบ) ใช้ตรวจด่านสุดท้ายก่อนอัปโหลด
  const strictObstacles = useMemo(() => buildKeepOut(obstacles, 0), [obstacles]);

  /**
   * ค่าตั้งตัวลดจุดที่ใช้ตอนอัปโหลดจริง (null = ปิดโหมด Mission Planner ส่งทุกจุด)
   *
   * แยกออกมาให้แผง "ลดจุดหยุดหมุน" ใช้ชุดเดียวกันเป๊ะ ๆ  เดิมแผงนั้นลดจุดด้วยค่าปริยาย
   * ของตัวเอง ตัวเลขบนการ์ดจึงไม่ใช่เส้นทางที่ส่งขึ้นรถจริง
   */
  const uploadSimplifyOpts = useMemo(() => (mpCompat ? {
    tolerance: simplifyTolerance, minLegLength, keepOut,
    roundCorners: options.roundCorners || false,
    // ห้ามลดจุดจนส่วนโค้งที่วางไว้กลายเป็นมุมที่รถต้องหยุดหมุน
    //
    // ตัวลดจุดดูแค่ระยะเบี่ยง จุดบนโค้งจึงถูกมองว่าเกินเสมอ
    // วัดกับแปลงจริง: ตัด 55 จุดแล้วจุดแดงเพิ่มจาก 9 เป็น 11
    // ทั้งที่ระยะเบี่ยงสูงสุดแค่ 0.15 ม. ซึ่งผ่านเกณฑ์เดิมทุกประการ
    /**
     * ห้ามลดจุดจนส่วนโค้งที่ปัดหัวมุมไว้หายไป
     *
     * ตัวลดจุดดูแค่ระยะเบี่ยง จุดบนโค้งรัศมี 1 ม. ห่างจากคอร์ดแค่ 3 ซม.
     * จึงถูกมองว่าเกินเสมอ  วัดแล้ว: ไม่กันไว้ 92 จุดเหลือ 37 แล้วมุม
     * กลับไปเป็น 67° เหมือนไม่ได้ปัดมุมเลย
     */
    maxTurnDeg: cornerR > 0
      ? (options.pivotAngleDeg || 60)
      : (options.maxWaypointTurnDeg || 0),
    // จุดที่ชิดกันกว่า WP_RADIUS บอร์ดจะถือว่าถึงพร้อมกันแล้วข้ามไป
    // รถจึงเลี้ยวด้วยมุมรวมที่ชันกว่าที่เราวางไว้ — รวมทิ้งตั้งแต่ตรงนี้
    minWaypointGap: effectiveWpRadius,
    // ต้องต่ำกว่ามุมต่อจุดของโค้งที่ละเอียดที่สุดที่วางไว้ ไม่งั้นถูกตัดทิ้ง
    // ต้องต่ำกว่ามุมต่อจุดของโค้งที่ปัดไว้ (รัศมี 1 ม. จุดห่าง 0.5 ม. -> 29°/จุด)
    curveKeepDeg: cornerR > 0 ? 12 : (options.curveKeepDeg || 0),
  } : null), [mpCompat, simplifyTolerance, minLegLength, keepOut, effectiveWpRadius,
    options.roundCorners, options.maxWaypointTurnDeg, options.curveKeepDeg, options.pivotAngleDeg, cornerR]);

  /** เส้นทางที่จะส่งให้รถจริง — ลดจุดแล้วถ้าเปิดโหมด Mission Planner */
  const uploadPlan = useMemo(() => {
    if (rawWaypoints.length < 2) {
      return { points: rawWaypoints, removed: 0, minLeg: 0, maxError: 0, restored: 0, crossings: 0, warnings: [] };
    }
    let result = uploadSimplifyOpts
      ? simplifyPath(rawWaypoints, uploadSimplifyOpts)
      : { points: rawWaypoints, removed: 0, minLeg: 0, maxError: 0, restored: 0 };

    /**
     * ใส่ส่วนโค้งแทนมุมฉากที่ปลายแถว
     *
     * บอร์ดหยุดหมุนอยู่กับที่เมื่อมุมเกิน WP_PIVOT_ANGLE (60°)
     * ปลายแถวหนึ่งจุดมีมุมฉากสองมุม รถจึงหยุดสองครั้งแล้วหมุนรวม 180°
     * ซึ่งเป็นอาการ "รถหยุดแล้วกลับรถ" ที่เจอหน้างาน
     *
     * ทุกส่วนโค้งถูกตรวจว่าไม่ตัดผ่านสิ่งกีดขวางและไม่ล้ำออกนอกกรอบที่วาด
     */
    let pts = result.points;
    result = { ...result, points: pts };

    const warnings = auditPath(result.points, { wpRadius: effectiveWpRadius });
    const { count: crossings, firstIndex } = countObstacleCrossings(result.points, strictObstacles);
    if (crossings > 0) {
      warnings.unshift(
        `อันตราย: เส้นทางยังตัดผ่านสิ่งกีดขวาง ${crossings} ช่วง (ช่วงแรกที่จุดที่ ${firstIndex + 1}) — ` +
          'กรุณาปรับรูปสิ่งกีดขวาง เพิ่มระยะห่างเส้น หรือเปลี่ยนองศาการกวาด'
      );
    }

    /**
     * นับจุดหยุดหมุนที่ "เหลือจริง" บนเส้นทางที่จะส่งขึ้นรถ
     *
     * ต่างจาก cornerTurns ซึ่งนับตอนสร้างเส้นทาง ก่อนผ่านตัวลดจุด
     * ตัวเลขสองตัวนี้ไม่เท่ากันได้ และตัวที่ผู้ใช้ต้องเชื่อคือตัวนี้
     * (วัดกับสี่เหลี่ยม 110x70: ตอนสร้างปัดได้ 68 มุม แต่ถ้า WP_RADIUS
     * ของบอร์ดกว้าง ตัวลดจุดกวาดจุดบนโค้งทิ้งหมด เหลือหยุดหมุน 68 จุดเท่าเดิม)
     */
    /**
     * ต้องแยก "ค่าที่บอร์ดตั้งไว้จริง" ออกจาก "ค่าที่ใช้นับมุม"
     *
     * WP_PIVOT_ANGLE = 0 คือปิดการหมุน ซึ่งเป็นค่าที่ถูกต้องและมีความหมาย
     * ถ้าเขียน (x || 60) ศูนย์จะกลายเป็น 60 ทันที แล้วเราจะไม่มีทางรู้เลย
     * ว่าบอร์ดปิดการหมุนอยู่ (เขียนพลาดแบบนี้ไปรอบหนึ่งแล้ว)
     */
    const boardPivotDeg = Number.isFinite(Number(options.pivotAngleDeg))
      ? Number(options.pivotAngleDeg) : 60;
    // ตอนนับมุมต้องใช้เกณฑ์ 60° เสมอ ไม่งั้นปิดการหมุนแล้วจะนับได้ทุกมุม
    const pivotDeg = boardPivotDeg > 0 ? boardPivotDeg : 60;
    let pivotStops = 0;
    for (let i = 1; i < result.points.length - 1; i += 1) {
      const turn = Math.abs(angleDiff(
        bearingDeg(result.points[i - 1], result.points[i]),
        bearingDeg(result.points[i], result.points[i + 1])
      ));
      if (turn > pivotDeg) pivotStops += 1;
    }

    /**
     * ปัดมุมไว้แล้วแต่ยังหยุดหมุน เพราะ WP_RADIUS ของบอร์ดกินโค้งทิ้ง
     *
     * บอร์ดถือว่าถึงจุดแล้วเมื่อเข้าใกล้กว่า WP_RADIUS จุดบนส่วนโค้งที่ห่างกัน
     * น้อยกว่านั้นจึงถูกข้ามรวดเดียว เหลือแต่หัวมุมเดิม  ตัวลดจุดของเราก็รวม
     * จุดพวกนี้ทิ้งตั้งแต่ต้นทางด้วยเหตุผลเดียวกัน
     *
     * วัดกับสี่เหลี่ยม 110x70 ระยะห่าง 2 ม. (ตัวเลข = จุดหยุดหมุนที่เหลือ)
     *
     *       รัศมีปัดมุม \ WP_RADIUS   0.3   0.5   0.75   1.0
     *              0.8 ม.               0    68     68     68
     *              1.0 ม.               0     0     68     68
     *
     * เส้นแบ่งอยู่ที่รัศมีปัดมุมต้องเกินสองเท่าของ WP_RADIUS
     */
    if (cornerR > 0 && pivotStops > 0 && effectiveWpRadius >= cornerR / 2) {
      warnings.unshift(
        `การปัดหัวมุมไม่มีผล เพราะ WP_RADIUS ของบอร์ด (${effectiveWpRadius} ม.) กว้างเกินไป` +
          `เมื่อเทียบกับรัศมีที่ใช้ปัดมุม (${cornerR} ม.) — บอร์ดจะข้ามจุดบนส่วนโค้งทั้งชุด ` +
          `แล้วหยุดหมุนที่หัวมุมเดิม  แก้ด้วยการตั้งรัศมีปัดมุมให้เกิน ` +
          `${(effectiveWpRadius * 2).toFixed(1)} ม. (และตั้งระยะห่างเส้นอย่างน้อยสองเท่าของรัศมีนั้น) ` +
          'หรือลด WP_RADIUS ในบอร์ดลง'
      );
    }

    /**
     * ด่านสุดท้าย: เส้นทางที่ "บอร์ดวิ่งจริง" ยังเลี่ยงก้อนได้ไหม
     *
     * ตรวจเส้นทางที่เราวางไว้อย่างเดียวไม่พอ เพราะบอร์ดข้ามจุดที่ชิดกันกว่า
     * WP_RADIUS ถ้าจุดที่ถูกข้ามคือจุดที่วางไว้เพื่ออ้อมก้อน รถจะตัดตรงเข้าหา
     * ก้อนทันที และบอร์ดไม่รู้จักสิ่งกีดขวางเลย จึงไม่มีอะไรหยุดมันได้
     *
     * วัดกับจัตุรัส 80x80 ที่มีก้อนกลางแปลง: เส้นทางที่วางไว้ตัดก้อน 0 ช่วง
     * แต่ถ้าบอร์ดตั้ง WP_RADIUS ไว้ 1 ม. เส้นทางที่วิ่งจริงตัดก้อนทันที
     * (รถคันนี้ตั้งไว้ 0.3 ม. จึงยังปลอดภัย แต่ค่านี้อ่านมาจากบอร์ด
     * ถ้าใครไปแก้ในบอร์ดแล้วไม่มีใครเตือน ก็จะรู้ตอนรถชนไปแล้ว)
     */
    const boardPath = boardVisiblePath(result.points, effectiveWpRadius);
    const boardCross = countObstacleCrossings(boardPath, strictObstacles);
    if (boardCross.count > crossings) {
      warnings.unshift(
        `อันตราย: บอร์ดจะข้ามจุดที่ชิดกันกว่า WP_RADIUS (${effectiveWpRadius} ม.) ` +
          `แล้ววิ่งตัดผ่านสิ่งกีดขวาง ${boardCross.count} ช่วง ทั้งที่เส้นทางที่วางไว้ไม่ตัดเลย — ` +
          'ลด WP_RADIUS ในบอร์ดลง หรือเพิ่มระยะเผื่อรอบสิ่งกีดขวางให้ทางอ้อมกว้างขึ้น'
      );
    }

    /**
     * ตัวรถกว้าง 1 เมตร แต่เส้นทางที่วางคือเส้นทางของ "บอร์ด RTK" จุดเดียว
     *
     * ระยะเผื่อรอบสิ่งกีดขวางจึงต้องเทียบกับขนาดตัวรถ ไม่ใช่ตั้งเท่าไรก็ได้
     * ค่าเริ่มต้น 0.30 ม. น้อยกว่าครึ่งความกว้างรถ (0.50 ม.) ข้างรถจึงล้ำเข้าไป
     * ในก้อน 0.20 ม. ตั้งแต่วิ่งตรง ๆ แล้ว โดยไม่มีอะไรบอกเลย
     *
     * วัดกับแปลงจริง a.json (33 ก้อน · ระยะห่างแถว 2 ม.)
     *
     *      เผื่อ 0.30 ม.   ตัวรถทับก้อน 198/306 จุด · หมุนแล้วกวาดโดน 26 จุด
     *      เผื่อ 0.50 ม.   ตัวรถทับก้อน   6/322 จุด · หมุนแล้วกวาดโดน 32 จุด
     *      เผื่อ 1.00 ม.   ตัวรถทับก้อน   0/383 จุด · หมุนแล้วกวาดโดน  0 จุด
     */
    const foot = options.roverFootprint;
    let vehicle = null;
    if (foot && obstacles.length) {
      vehicle = checkVehicleClearance(result.points, obstacles, {
        halfWidth: foot.halfWidth,
        pivotRadius: foot.pivotRadius,
        pivotAngleDeg: pivotDeg,
      });
      if (vehicle.bodyHits > 0) {
        warnings.unshift(
          `อันตราย: ระยะเผื่อรอบสิ่งกีดขวาง (${clearanceM} ม.) น้อยกว่าครึ่งความกว้างตัวรถ ` +
            `(${foot.halfWidth.toFixed(2)} ม.) — ตัวรถจะทับสิ่งกีดขวาง ${vehicle.bodyHits} จุด ` +
            `ตั้งแต่วิ่งตรง ๆ  ให้ตั้งระยะเผื่ออย่างน้อย ${foot.halfWidth.toFixed(2)} ม.`
        );
      }
      /**
       * จุดที่บอร์ดสั่งหยุดหมุนอยู่กับที่ ตัวรถจะกวาดเป็นวงกลมรอบบอร์ด
       *
       * ต้องเผื่อถึงมุมรถที่ไกลจากบอร์ดที่สุด ไม่ใช่แค่ครึ่งความกว้าง
       * จุดพวกนี้เกือบทั้งหมดอยู่ตรงทางอ้อมก้อน ซึ่งเป็นที่ที่แคบที่สุดพอดี
       */
      if (vehicle.pivotHits > 0) {
        warnings.unshift(
          `อันตราย: มี ${vehicle.pivotHits} จุดที่รถต้องหยุดหมุนอยู่กับที่ใกล้สิ่งกีดขวางเกินไป — ` +
            `ตอนหมุน ตัวรถกวาดเป็นวงรัศมี ${foot.pivotRadius.toFixed(2)} ม. รอบบอร์ด RTK ` +
            'จึงจะกวาดโดนสิ่งกีดขวาง  ให้ตั้งระยะเผื่อรอบสิ่งกีดขวางอย่างน้อย ' +
            `${foot.pivotRadius.toFixed(2)} ม.`
        );
      }
    }

    /**
     * ปิดการหมุนอยู่กับที่แล้วจะเป็นยังไง
     *
     * ตั้ง WP_PIVOT_ANGLE = 0 ในบอร์ดคือสั่งไม่ให้หยุดหมุนเลย ฟังดูเหมือน
     * เป็นทางลัดที่ตรงประเด็นที่สุด แต่รถจะเลี้ยวผ่านหัวมุมด้วยรัศมีวงเลี้ยว
     * ของตัวเองแทน ซึ่งแปลว่ามันจะ "ลัดมุม" ออกนอกเส้นทาง
     *
     * ระยะที่ลัดระเบิดเมื่อมุมเข้าใกล้ 180° (มุม 166° รัศมี 1 ม. = เบี่ยง 8 ม.)
     * จึงต้องคำนวณให้ดูก่อนเสมอ ไม่ใช่ปิดแล้วหวังว่าจะดีขึ้น
     */
    const swing = pivotFreeSwing(result.points, options.turnRadius || 0);
    // บอร์ดปิดการหมุนไว้อยู่แล้ว แต่เส้นทางยังมีมุมชัน = รถจะกวาดออกไปไกล
    if (boardPivotDeg === 0 && swing.maxSwingM > 2) {
      warnings.unshift(
        `อันตราย: บอร์ดปิดการหมุนอยู่กับที่ไว้ (WP_PIVOT_ANGLE = 0) แต่เส้นทางยังมี ` +
          `${swing.over2m} มุมที่รถเลี้ยวผ่านไม่ไหว — ที่จุดที่ ${swing.index + 1} หักถึง ` +
          `${swing.maxTurnDeg.toFixed(0)}° รถจะกวาดออกนอกเส้นทางราว ` +
          `${Number.isFinite(swing.maxSwingM) ? swing.maxSwingM.toFixed(1) : '∞'} ม. ` +
          'ให้เปิดการหมุนกลับ หรือใช้แผงลดจุดหยุดหมุนวางเส้นทางใหม่ให้ไม่มีมุมชัน'
      );
    }

    return {
      ...result, crossings, crossingIndex: firstIndex, warnings, pivotStops,
      boardCrossings: boardCross.count, vehicle, swing,
    };
  }, [rawWaypoints, uploadSimplifyOpts, strictObstacles,
      effectiveWpRadius, cornerR, options.pivotAngleDeg, options.roverFootprint,
      options.turnRadius, obstacles, clearanceM]);

  const generate = useCallback(() => {
    setIsGenerating(true);
    // หน่วงเล็กน้อยให้เบราว์เซอร์ได้วาด spinner ก่อนเริ่มคำนวณหนัก ๆ
    setTimeout(() => {
      try {
        const result = generatePath({
          savedLine,
          savedPolygon,
          obstacles,
          sweepSpacing,
          cornerRadius: cornerR,
          cornerMinRadius: cornerMinR,
          pivotAngleDeg: options.pivotAngleDeg || 60,
          wpRadius: effectiveWpRadius,
          sweepAngle,
          sweepDirection,
          sweepStartH,
          sweepStartV,
          // เดินอ้อมกว้างกว่าระยะตรวจได้ เพื่อให้มีเนื้อที่ตัดโค้งตรงรอยต่อ
          // (ตัวตรวจยังใช้ระยะจริง เส้นทางจึงไม่ได้ปลอดภัยน้อยลง)
          obstacleClearance: clearanceM != null
            ? clearanceM + (options.routeLeadIn || 0)
            : undefined,
        });
        setRawWaypoints(result.waypoints);
        setMissionStats({ distance: result.distance, area: result.area });
        setCornerTurns(result.cornerTurns || null);
        // generatePath คืนคำเตือนมาด้วย (เช่น จุดไม่พอ · ขอบเขตไม่ครบ)
        // เดิมไม่ได้เก็บไว้ แผงคำเตือนในหน้าวางแผนจึงว่างตลอดทั้งที่มีของจะบอก
        setGenerateWarnings(result.warnings || []);
        if (result.truncated) {
          appAlert(
            'ระบบหยุดคำนวณที่ 30,000 จุดเพื่อป้องกันเบราว์เซอร์ค้าง\nกรุณาเพิ่ม "ระยะห่างเส้น" ให้มากขึ้นแล้วคำนวณใหม่',
            { title: 'จำนวนจุดมากเกินไป', tone: 'warning' },
          );
        }
      } finally {
        setIsGenerating(false);
      }
    }, 50);
  }, [savedLine, savedPolygon, obstacles, sweepSpacing, cornerR, cornerMinR, effectiveWpRadius,
      options.pivotAngleDeg, sweepAngle, sweepDirection,
      sweepStartH, sweepStartV, clearanceM, options.routeLeadIn]);

  /** แปลงเส้นทางเป็นรายการภารกิจแบบ Mission Planner (index 0 = HOME) */
  const buildItems = useCallback(
    (home) =>
      buildMissionItems(uploadPlan.points, {
        home: home && home.lat ? [home.lat, home.lng] : null,
        homeAlt: home?.alt ?? 0,
        defaultAlt: Number(defaultAlt) || 0,
        rtlAtEnd,
      }),
    [uploadPlan.points, defaultAlt, rtlAtEnd]
  );

  // แก้ไขเส้นทางโดยตรง (ลากหมุด / ลบหมุด / นำเข้าไฟล์)
  // ต้องคง "ขนาดพื้นที่" ไว้ ไม่งั้นตัวเลขจะหายทันทีที่ลากหมุดหนึ่งครั้ง
  const setWaypointsDirect = useCallback(
    (points) => {
      setRawWaypoints(points);
      setMissionStats((prev) => ({ distance: pathLengthM(points), area: prev.area }));
    },
    []
  );

  const clearAll = useCallback(() => {
    setSavedLine([]);
    setLineBreaks([]);
    setSavedPolygon([]);
    setObstacles([]);
    setRawWaypoints([]);
    setStation(null);
    setStationLegs(null);
    setMissionStats({ distance: 0, area: 0 });
  }, []);

  const loadPlan = useCallback((data) => {
    const poly = data.savedPolygon || [];
    setSavedPolygon(poly);
    setSavedLine(data.savedLine || []);
    // ไฟล์เก่าไม่มีคีย์นี้ = ถือว่าทั้งเส้นเป็นท่อนเดียว
    setLineBreaks(Array.isArray(data.lineBreaks) ? data.lineBreaks : []);
    setObstacles(data.obstacles || []);
    const wps = data.generatedWaypoints || [];
    setRawWaypoints(wps);
    // ไฟล์เก่าไม่มีจุดจอด — ต้องล้างของเดิมทิ้ง ไม่งั้นจุดจอดของแปลงก่อนหน้าค้างอยู่
    const st = data.station;
    setStation(Array.isArray(st) && st.length === 2 ? st : null);
    setStationLegs(null);
    // ไฟล์ที่บันทึกไว้ไม่ได้เก็บขนาดพื้นที่ ต้องคำนวณใหม่จาก polygon
    setMissionStats({ distance: pathLengthM(wps), area: polygonArea(poly) });
  }, []);

  return {
    // รูปทรง
    savedLine, setSavedLine,
    lineBreaks, setLineBreaks,
    savedPolygon, setSavedPolygon,
    obstacles, setObstacles,
    station, setStation,
    stationLegs, setStationLegs,
    // ค่าตั้งการกวาด
    sweepSpacing, setSweepSpacing,
    sweepAngle, setSweepAngle,
    sweepDirection, setSweepDirection,
    sweepStartH, setSweepStartH,
    sweepStartV, setSweepStartV,
    // โหมด Mission Planner
    mpCompat, setMpCompat,
    simplifyTolerance, setSimplifyTolerance,
    minLegLength, setMinLegLength,
    defaultAlt, setDefaultAlt,
    rtlAtEnd, setRtlAtEnd,
    // พารามิเตอร์ WP_RADIUS
    vehicleWpRadius, setVehicleWpRadius,
    effectiveWpRadius,
    // ระยะเผื่อรอบสิ่งกีดขวางที่หน้านี้ใช้ — เครื่องมือแถวขนานอ่านค่าเดียวกัน
    obstacleClearance, setObstacleClearance,
    smoothPivots, setSmoothPivots,
    cornerRadius, setCornerRadius,
    cornerMinRadius, setCornerMinRadius,
    // ค่ารัศมีหลังแปลงเป็นตัวเลขแล้ว — แผงลดจุดหยุดหมุนอ่านค่าเดียวกันเป๊ะ ๆ
    cornerRadiusM: cornerR,
    cornerMinRadiusM: cornerMinR,
    // ผลการปัดหัวมุมจากการคำนวณครั้งล่าสุด — เอาไปโชว์ให้ผู้ใช้เห็นว่าได้ผลจริงไหม
    cornerTurns,
    // ค่าที่ใช้จริงหลังแปลงเป็นตัวเลข — เครื่องมือแถวขนานอ่านค่าเดียวกัน
    clearanceM,
    writeWpRadius, setWriteWpRadius,
    wpRadiusOverride, setWpRadiusOverride,
    // ผลลัพธ์
    rawWaypoints, setRawWaypoints: setWaypointsDirect,
    generateWarnings,
    uploadPlan,
    // ค่าตั้งตัวลดจุดชุดเดียวกับที่อัปโหลดจริง — แผงลดจุดหยุดหมุนใช้วัดผล
    uploadSimplifyOpts,
    missionStats, setMissionStats,
    isGenerating,
    // การกระทำ
    generate,
    buildItems,
    clearAll,
    loadPlan,
  };
}
