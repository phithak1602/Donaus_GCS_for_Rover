// ==========================================
// จำลองรถวิ่งตาม "จุดที่ส่งขึ้นบอร์ดจริง" แบบที่ ArduPilot Rover ทำ
// ==========================================
//
// ทำไมต้องมีตัวนี้ ทั้งที่มี runTrain อยู่แล้ว
// -----------------------------------------
// runTrain เดินตามเส้นเป๊ะ ๆ แล้ว "หมุนอยู่กับที่ทุก waypoint" เพื่อหาขอบบนแบบ
// เข้มงวด  ซึ่งไม่ใช่สิ่งที่รถทำจริง  รถจริงทำแบบนี้ (AR_WPNav + AR_PivotTurn)
//
//   1. ถึงจุดเมื่อเข้าใกล้กว่า WP_RADIUS หรือวิ่งเลยแนวตั้งฉากของจุดไปแล้ว
//   2. ถ้ามุมไปขาถัดไปไม่เกิน WP_PIVOT_ANGLE จะวิ่งผ่านจุดโดยไม่หยุด
//      (ตัดโค้งนิดหน่อย เพราะมองไปข้างหน้าเข้าขาถัดไปแล้ว)
//   3. ถ้าเกิน จะเบรกให้หยุดที่จุด แล้ว "หมุนตัวอยู่กับที่" ด้วย WP_PIVOT_RATE
//      จนหันผิดไม่ถึง 10° แล้วค่อยออกตัว
//   4. ระหว่างวิ่ง อัตราเลี้ยวถูกจำกัดด้วย ATC_STR_RAT_MAX, ATC_TURN_MAX_G
//      และ TURN_RADIUS  ความเร็วเร่ง/เบรกด้วย ATC_ACCEL_MAX
//   5. ถ้าเมื่อไรหันผิดทางเกิน WP_PIVOT_ANGLE (เช่นหลุดไลน์) ก็หมุนอยู่กับที่เหมือนกัน
//
// ส่วนพ่วงใช้จลนศาสตร์เดียวกับ runTrain (ล้อพ่วงไม่ไถลข้าง, อินทิเกรตแบบ Heun)
// แต่ป้อนด้วย "ท่าทางของรถที่เกิดจริง" แทนเส้นทางที่วาด
//
// ตอนรถหมุนอยู่กับที่ รถ skid steer หมุนรอบกลางตัวรถ ไม่ใช่รอบบอร์ด RTK
// จุดต่อพ่วงที่อยู่ท้ายรถจึงถูกเหวี่ยงไปด้านข้าง แต่พ่วงแทบไม่ขยับ
// มุมพับจึงโตเกือบเท่ามุมที่หมุน — นี่คือจังหวะที่พ่วงชนตัวรถ

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
const G = 9.81;

/** ค่าที่ใช้เมื่ออ่านจากบอร์ดไม่ได้ — ตรงกับ v1_full_SD-Card.param ของรถคันนี้ */
export const ROVER_SIM_DEFAULTS = {
  wpRadius: 0.3,          // WP_RADIUS
  pivotAngleDeg: 60,      // WP_PIVOT_ANGLE (0 = ไม่หมุนอยู่กับที่เลย)
  pivotRateDeg: 60,       // WP_PIVOT_RATE (องศา/วินาที)
  pivotDelayS: 0,         // WP_PIVOT_DELAY
  speed: 0.6,             // WP_SPEED
  accel: 1.0,             // ATC_ACCEL_MAX (ม./วินาที²)
  turnRateMaxDeg: 120,    // ATC_STR_RAT_MAX
  turnMaxG: 0.6,          // ATC_TURN_MAX_G
  turnRadius: 0.1,        // TURN_RADIUS
  // หมุนเสร็จเมื่อหันผิดไม่ถึงเท่านี้ (ค่าตายตัวใน AR_PivotTurn)
  pivotDoneDeg: 10,
  // ระยะมองไปข้างหน้าบนเส้นทาง — ต่ำสุด และตามความเร็ว (วินาที)
  lookaheadMin: 0.6,
  lookaheadTime: 1.0,
  dt: 0.05,
};

const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));

/**
 * แปลงพารามิเตอร์ที่อ่านจากบอร์ด เป็นค่าตั้งของตัวจำลอง
 *
 * ค่าไหนอ่านไม่ได้ใช้ค่าในไฟล์ param ของรถคันนี้แทน
 * WP_SPEED = 0 แปลว่าใช้ CRUISE_SPEED (พฤติกรรมของ ArduPilot)
 */
export function simParamsFromBoard(params = {}) {
  const p = params || {};
  const out = { ...ROVER_SIM_DEFAULTS };
  const set = (key, v, ok = (x) => x > 0) => { if (Number.isFinite(v) && ok(v)) out[key] = v; };
  set('wpRadius', num(p.WP_RADIUS));
  // 0 มีความหมาย (ปิดการหมุน) จึงต้องรับศูนย์ได้
  set('pivotAngleDeg', num(p.WP_PIVOT_ANGLE), (x) => x >= 0);
  set('pivotRateDeg', num(p.WP_PIVOT_RATE));
  set('pivotDelayS', num(p.WP_PIVOT_DELAY), (x) => x >= 0);
  const wpSpeed = num(p.WP_SPEED);
  const cruise = num(p.CRUISE_SPEED);
  if (Number.isFinite(wpSpeed) && wpSpeed > 0) out.speed = wpSpeed;
  else if (Number.isFinite(cruise) && cruise > 0) out.speed = cruise;
  const wpAccel = num(p.WP_ACCEL);
  const atcAccel = num(p.ATC_ACCEL_MAX);
  if (Number.isFinite(wpAccel) && wpAccel > 0) out.accel = wpAccel;
  else if (Number.isFinite(atcAccel) && atcAccel > 0) out.accel = atcAccel;
  set('turnRateMaxDeg', num(p.ATC_STR_RAT_MAX));
  set('turnMaxG', num(p.ATC_TURN_MAX_G));
  set('turnRadius', num(p.TURN_RADIUS), (x) => x >= 0);
  return out;
}

/** มุม (เรเดียน) ให้อยู่ในช่วง −π..π */
const wrap = (a) => {
  let x = a % (2 * Math.PI);
  if (x > Math.PI) x -= 2 * Math.PI;
  if (x < -Math.PI) x += 2 * Math.PI;
  return x;
};

/** มุมหักที่จุด i ของเส้นทาง (องศา, ไม่มีเครื่องหมาย) */
function turnAtDeg(xy, i) {
  if (i <= 0 || i >= xy.length - 1) return 0;
  const a = Math.atan2(xy[i][1] - xy[i - 1][1], xy[i][0] - xy[i - 1][0]);
  const b = Math.atan2(xy[i + 1][1] - xy[i][1], xy[i + 1][0] - xy[i][0]);
  return Math.abs(wrap(b - a)) * R2D;
}

/** ตัดจุดที่ซ้อนกันทิ้ง (ขายาวศูนย์ทำให้หาทิศไม่ได้) */
function dedupe(xy) {
  const out = [];
  for (const p of xy) {
    if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > 1e-3) out.push(p);
  }
  return out;
}

/**
 * จำลองรถ (และพ่วงถ้ามี) วิ่งตามจุดที่ส่งขึ้นบอร์ด
 *
 * @param {Array<[number,number]>} xyIn  จุดภารกิจบนระนาบเมตร (x = ตะวันออก, y = เหนือ)
 * @param {object} opts
 * @param {object} [opts.nav]    ค่าจาก simParamsFromBoard()
 * @param {object} [opts.geo]    ผลจาก trainGeometry() — ไม่ส่ง = ไม่มีพ่วง
 * @param {number} [opts.recordStepM]   บันทึกสถานะทุกกี่เมตร
 * @param {number} [opts.recordStepDeg] หรือทุกกี่องศาที่รถหัน
 * @param {function} [opts.onState]     เรียกทุกสถานะที่บันทึก
 * @returns {object} สรุปผล
 */
export function followWaypoints(xyIn, opts = {}) {
  const nav = { ...ROVER_SIM_DEFAULTS, ...(opts.nav || {}) };
  const geo = opts.geo || null;
  const recordStepM = opts.recordStepM ?? 0.25;
  const recordStepDeg = opts.recordStepDeg ?? 3;
  const onState = opts.onState || null;

  const summary = {
    ok: false, states: 0, timeS: 0, distanceM: 0,
    pivots: [], pivotCount: 0, pivotsOverLimit: 0,
    maxHitchDeg: 0, maxCrossTrackM: 0, reached: 0, total: 0, stuck: false,
  };
  const xy = dedupe(xyIn || []);
  summary.total = xy.length;
  if (xy.length < 2) return summary;

  const dt = nav.dt;
  const pivotOn = nav.pivotAngleDeg > 0;
  const pivotRad = nav.pivotAngleDeg * D2R;
  const doneRad = nav.pivotDoneDeg * D2R;
  const rateMax = nav.turnRateMaxDeg * D2R;
  const pivotRate = nav.pivotRateDeg * D2R;

  // จุดไหนบอร์ดจะหยุด (มุมไปขาถัดไปเกิน WP_PIVOT_ANGLE หรือเป็นจุดสุดท้าย)
  const stopAt = xy.map((_, i) => i === xy.length - 1 || (pivotOn && turnAtDeg(xy, i) > nav.pivotAngleDeg));

  // ---- สถานะรถ ----
  let pos = [xy[0][0], xy[0][1]];
  let yaw = Math.atan2(xy[1][1] - xy[0][1], xy[1][0] - xy[0][0]);
  let v = 0;
  let t = 0;
  let odo = 0;
  let k = 1;                  // จุดที่กำลังมุ่งหน้าไป
  let mode = 'drive';         // 'drive' | 'pivot' | 'delay' | 'done'
  let delayLeft = 0;
  let pivot = null;           // เหตุการณ์หมุนที่กำลังเกิด
  let pivotYaw = 0;           // ทิศที่ล็อกไว้ตอนเริ่มหมุน

  // ---- สถานะพ่วง ----
  const c = geo ? geo.cfg : null;
  const L = c ? c.drawbar : 0;
  // รถ skid steer หมุนรอบกลางตัวรถ — บวก = อยู่หน้าบอร์ด RTK
  const centerAhead = c ? c.roverL / 2 - (c.roverL - c.rtkFromFront) : 0;
  let psi = yaw;
  const hitchOf = (p, a) => (c ? [p[0] - c.hitchBack * Math.cos(a), p[1] - c.hitchBack * Math.sin(a)] : p);
  let hitch = hitchOf(pos, yaw);

  const hitchDegNow = () => (c ? wrap(psi - yaw) * R2D : 0);

  /** ขยับรถไปท่าใหม่ แล้วให้พ่วงตาม */
  const moveTo = (newPos, newYaw) => {
    odo += Math.hypot(newPos[0] - pos[0], newPos[1] - pos[1]);
    pos = newPos;
    yaw = newYaw;
    if (!c) return;
    const h1 = hitchOf(pos, yaw);
    const dx = h1[0] - hitch[0];
    const dy = h1[1] - hitch[1];
    const kf = (p) => (-dx * Math.sin(p) + dy * Math.cos(p)) / L;
    const k1 = kf(psi);
    const k2 = kf(psi + k1);
    psi += (k1 + k2) / 2;
    hitch = h1;
  };

  // ---- บันทึกสถานะ ----
  let lastRec = null;
  const record = (force = false) => {
    const hd = hitchDegNow();
    if (Math.abs(hd) > summary.maxHitchDeg) summary.maxHitchDeg = Math.abs(hd);
    if (pivot && Math.abs(hd) > pivot.maxHitchDeg) pivot.maxHitchDeg = Math.abs(hd);
    if (!force && lastRec
      && Math.hypot(pos[0] - lastRec.pos[0], pos[1] - lastRec.pos[1]) < recordStepM
      && Math.abs(wrap(yaw - lastRec.yaw)) * R2D < recordStepDeg
      && lastRec.mode === mode) return;
    const u = [Math.cos(yaw), Math.sin(yaw)];
    const st = {
      t, pos, u, yaw, psi, v, mode, wp: k, odo,
      hitch: c ? hitch : pos,
      axle: c ? [hitch[0] - L * Math.cos(psi), hitch[1] - L * Math.sin(psi)] : pos,
      hitchDeg: hd,
    };
    lastRec = st;
    summary.states += 1;
    if (onState) onState(st);
  };

  /** ระยะเบี่ยงจากขาปัจจุบัน */
  const crossTrack = () => {
    const a = xy[k - 1];
    const b = xy[k];
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const len = Math.hypot(ux, uy) || 1;
    return Math.abs(((pos[0] - a[0]) * uy - (pos[1] - a[1]) * ux) / len);
  };

  /**
   * จุดเป้าหมายแบบมองไปข้างหน้าบนเส้นทาง
   *
   * ฉายตำแหน่งรถลงบนขาปัจจุบันแล้วเดินต่อไปอีก Ld  ถ้าจุดปลายขาเป็นจุดที่
   * บอร์ดวิ่งผ่าน (ไม่หยุด) ก็มองต่อเข้าขาถัดไป — นี่คือที่มาของการตัดโค้ง
   * ถ้าเป็นจุดที่ต้องหยุด จะมองไม่เลยจุดนั้น
   */
  const lookaheadPoint = (Ld) => {
    let a = xy[k - 1];
    let b = xy[k];
    let j = k;
    let ux = b[0] - a[0];
    let uy = b[1] - a[1];
    let len = Math.hypot(ux, uy) || 1e-9;
    const along = Math.max(0, ((pos[0] - a[0]) * ux + (pos[1] - a[1]) * uy) / len);
    let remain = Ld + along;
    for (;;) {
      if (remain <= len || stopAt[j] || j >= xy.length - 1) {
        const s = Math.min(remain, len) / len;
        return [a[0] + ux * s, a[1] + uy * s];
      }
      remain -= len;
      a = xy[j];
      b = xy[j + 1];
      j += 1;
      ux = b[0] - a[0];
      uy = b[1] - a[1];
      len = Math.hypot(ux, uy) || 1e-9;
    }
  };

  const startPivot = (targetYaw) => {
    mode = 'pivot';
    v = 0;
    /**
     * ล็อกทิศที่จะหมุนไปไว้ตั้งแต่ตอนเริ่ม ไม่คิดใหม่ทุกก้าว
     *
     * รถ skid steer หมุนรอบกลางตัว ตำแหน่งบอร์ด RTK จึงกวาดเป็นวงรัศมี 0.1 ม.
     * ถ้าจุดหมายอยู่ใกล้กว่านั้นไม่กี่เท่า (เจอจริง: 0.37 ม. ตอนคืบข้ามแถว)
     * ทิศจากรถถึงจุดหมายจะแกว่งตามการหมุนเอง รถเลยไล่ตามหางตัวเองไม่จบ
     * (วัดได้: หมุนวน 681,636 ครั้งจนตัวจำลองไม่ยอมจบ)
     *
     * บอร์ดจริงก็ล็อกทิศเป้าแล้วหมุนเข้าหาค่านั้นเหมือนกัน
     */
    pivotYaw = targetYaw;
    pivot = {
      wp: k - 1, pos: [pos[0], pos[1]], t,
      turnDeg: Math.abs(wrap(targetYaw - yaw)) * R2D,
      hitchStartDeg: Math.abs(hitchDegNow()),
      maxHitchDeg: Math.abs(hitchDegNow()),
    };
  };

  const endPivot = () => {
    if (pivot) {
      pivot.durationS = t - pivot.t;
      pivot.overLimit = geo ? pivot.maxHitchDeg >= (geo.jackknifeDeg || 80) : false;
      summary.pivots.push(pivot);
      if (pivot.overLimit) summary.pivotsOverLimit += 1;
      pivot = null;
    }
    if (nav.pivotDelayS > 0) { mode = 'delay'; delayLeft = nav.pivotDelayS; } else mode = 'drive';
  };

  /**
   * ถึงจุดปัจจุบันแล้วหรือยัง — ใกล้กว่า WP_RADIUS หรือเลยแนวตั้งฉากของจุดไปแล้ว
   *
   * ถึงแล้วก็เลื่อนไปจุดถัดไปทันที ถ้าจุดที่ถึงเป็นจุดหยุด ให้หยุดแล้วหมุน
   * (ถ้าหันผิดเกิน WP_PIVOT_ANGLE)  วนเช็คต่อได้ เผื่อจุดถัดไปก็อยู่ในรัศมีแล้ว
   * @returns {'none'|'fast'|'stop'|'pivot'|'done'}
   */
  const checkArrival = () => {
    let result = 'none';
    for (let guard = 0; guard < xy.length; guard += 1) {
      const dest = xy[k];
      const a = xy[k - 1];
      const ux = dest[0] - a[0];
      const uy = dest[1] - a[1];
      const passed = ((pos[0] - dest[0]) * ux + (pos[1] - dest[1]) * uy) > 0;
      const near = Math.hypot(dest[0] - pos[0], dest[1] - pos[1]) <= nav.wpRadius;
      if (!near && !passed) return result;
      summary.reached += 1;
      if (k >= xy.length - 1) { mode = 'done'; v = 0; record(true); return 'done'; }
      const wasStop = stopAt[k];
      k += 1;
      if (wasStop) {
        v = 0;
        const next = xy[k];
        const w2 = Math.atan2(next[1] - pos[1], next[0] - pos[0]);
        if (pivotOn && Math.abs(wrap(w2 - yaw)) > pivotRad
          && Math.hypot(next[0] - pos[0], next[1] - pos[1]) > nav.wpRadius) {
          startPivot(w2);
          return 'pivot';
        }
        result = 'stop';
      } else if (result === 'none') result = 'fast';
    }
    return result;
  };

  record(true);

  // เพดานเวลา กันวนไม่รู้จบ (รถติดวนรอบจุดที่ไปไม่ถึง)
  let pathLen = 0;
  for (let i = 1; i < xy.length; i += 1) pathLen += Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);
  const maxT = (pathLen / Math.max(0.05, nav.speed)) * 3 + xy.length * (360 / nav.pivotRateDeg + nav.pivotDelayS + 2) + 60;

  /**
   * ยามเฝ้าความคืบหน้า — กันรถวนอยู่กับที่จนจบเวลาจำลอง
   *
   * เจอจริงบนแปลง "พื้นที่เต็มลานดอยสะเก็ด": รถไปติดที่จุดที่ 826 แล้วหมุนวน
   * 681,636 ครั้ง จนตัวจำลองใช้เวลาเดินจนครบเพดาน 1,374 นาทีของเวลาจำลอง
   * ผลคือหน้าเว็บค้างเป็นนาที และได้รายการ "จุดหยุดหมุน" เป็นแสนรายการ
   *
   * ความคืบหน้าวัดจาก "ถึงจุดถัดไป" หรือ "วิ่งได้ระยะทางเพิ่ม" เท่านั้น
   * ไม่นับการหมุน เพราะการวนหมุนอยู่กับที่คืออาการของปัญหานี้พอดี
   */
  const STALL_S = 60;          // ไม่คืบหน้านานเท่านี้ (เวลาจำลอง) = ติด
  const MAX_PIVOTS = 2000;     // มากกว่านี้ไม่ใช่เส้นทางที่ใช้งานได้อยู่แล้ว
  let lastProgressT = 0;
  let lastProgressK = k;
  let lastProgressOdo = 0;

  // ถ้าตอนเริ่มหันผิดทางมาก บอร์ดก็หมุนก่อนออกตัวเหมือนกัน (ที่นี่เริ่มหันตรงขาแรกเสมอ)
  while (mode !== 'done' && t < maxT) {
    t += dt;

    if (k !== lastProgressK || odo - lastProgressOdo > 0.5) {
      lastProgressK = k;
      lastProgressOdo = odo;
      lastProgressT = t;
    } else if (t - lastProgressT > STALL_S || summary.pivots.length > MAX_PIVOTS) {
      summary.stuck = true;
      break;
    }

    const dest = xy[k];

    if (mode === 'delay') {
      delayLeft -= dt;
      if (delayLeft <= 0) mode = 'drive';
      record();
      continue;
    }

    if (mode === 'pivot') {
      // เป้าอยู่ในรัศมีแล้วก็ไม่ต้องหมุนต่อ — บอร์ดนับว่าถึงแล้ว
      if (Math.hypot(dest[0] - pos[0], dest[1] - pos[1]) <= nav.wpRadius) { endPivot(); record(true); continue; }
      const err = wrap(pivotYaw - yaw);
      if (Math.abs(err) <= doneRad) { endPivot(); record(true); continue; }
      const dYaw = Math.sign(err) * Math.min(Math.abs(err), pivotRate * dt);
      const ny = yaw + dYaw;
      // หมุนรอบกลางตัวรถ ตำแหน่งบอร์ด RTK จึงขยับเป็นวงเล็ก ๆ
      const cx = pos[0] + centerAhead * Math.cos(yaw);
      const cy = pos[1] + centerAhead * Math.sin(yaw);
      moveTo([cx - centerAhead * Math.cos(ny), cy - centerAhead * Math.sin(ny)], ny);
      record();
      continue;
    }

    // ---- วิ่ง ----
    //
    // ตรวจ "ถึงจุดแล้วหรือยัง" ก่อนทุกอย่าง เหมือนบอร์ดที่เช็คทุกรอบการทำงาน
    // ไม่งั้นจุดที่ชิดกันกว่า WP_RADIUS (มีจริงในภารกิจ: 0.27 ม.) จะทำให้รถ
    // หมุนหาจุดที่ตัวเองยืนทับอยู่แล้วไปเรื่อย ๆ ไม่จบ
    const arrived = checkArrival();
    if (arrived === 'done') break;
    if (arrived === 'pivot' || arrived === 'stop') { record(true); continue; }

    const Ld = Math.max(nav.lookaheadMin, v * nav.lookaheadTime);
    const target = lookaheadPoint(Ld);
    const want = Math.atan2(target[1] - pos[1], target[0] - pos[0]);
    const err = wrap(want - yaw);

    if (pivotOn && Math.abs(err) > pivotRad && Math.hypot(target[0] - pos[0], target[1] - pos[1]) > 1e-3) {
      startPivot(want);
      record(true);
      continue;
    }

    const cur = xy[k];
    // ความเร็ว: เบรกให้หยุดทันที่จุดที่ต้องหยุด
    let distToStop = Math.hypot(cur[0] - pos[0], cur[1] - pos[1]);
    for (let j = k; !stopAt[j] && j < xy.length - 1; j += 1) {
      distToStop += Math.hypot(xy[j + 1][0] - xy[j][0], xy[j + 1][1] - xy[j][1]);
      if (distToStop > 20) break;
    }
    const vStop = Math.sqrt(2 * nav.accel * Math.max(0, distToStop - nav.wpRadius * 0.5));
    const vTarget = Math.max(0.05, Math.min(nav.speed, vStop + 0.05));
    if (v < vTarget) v = Math.min(vTarget, v + nav.accel * dt);
    else v = Math.max(vTarget, v - nav.accel * dt);

    // pure pursuit: ความโค้ง = 2·sin(err)/Ld
    // อัตราเลี้ยวถูกจำกัดด้วย ATC_STR_RAT_MAX · ATC_TURN_MAX_G · TURN_RADIUS
    const Lt = Math.max(1e-3, Math.hypot(target[0] - pos[0], target[1] - pos[1]));
    let rate = (2 * v * Math.sin(err)) / Lt;
    let rateLim = rateMax;
    if (v > 1e-3) {
      rateLim = Math.min(rateLim, (nav.turnMaxG * G) / v);
      if (nav.turnRadius > 0) rateLim = Math.min(rateLim, v / nav.turnRadius);
    }
    rate = Math.max(-rateLim, Math.min(rateLim, rate));
    const ny = yaw + rate * dt;
    const mid = yaw + (rate * dt) / 2;
    moveTo([pos[0] + v * dt * Math.cos(mid), pos[1] + v * dt * Math.sin(mid)], ny);

    const ct = crossTrack();
    if (ct > summary.maxCrossTrackM) summary.maxCrossTrackM = ct;
    record();
  }

  if (mode !== 'done') summary.stuck = true;
  if (pivot) endPivot();
  summary.ok = mode === 'done';
  summary.timeS = t;
  summary.distanceM = odo;
  summary.pivotCount = summary.pivots.length;
  return summary;
}

export default { ROVER_SIM_DEFAULTS, simParamsFromBoard, followWaypoints };
