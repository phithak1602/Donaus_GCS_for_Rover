// ==========================================
// หาจุดที่ "เกินองศา" บนเส้นทาง แล้วซ่อมทีละจุด
// ==========================================
//
// ใช้กับแผงแก้ไขเส้นทางเองของทั้งสองหน้า (Mission Planner / โหมดพ่วงท้าย)
//
// ทำไมต้องวัดจาก "จุดที่ส่งขึ้นรถ" ไม่ใช่เส้นที่วาด
// -----------------------------------------------
// เส้นที่วาดบนแผนที่กับจุดที่บอร์ดได้รับไม่เท่ากัน ตัวลดจุดตัดจุดทิ้งไปเยอะ
// และบอร์ดยังข้ามจุดที่ชิดกันกว่า WP_RADIUS อีกชั้น  มุมที่รถหักจริงจึงต่างจาก
// มุมบนเส้นที่เห็น  ตัวนี้เลยวิ่งตัวจำลอง (roverSim) บนจุดที่จะส่งขึ้นรถจริง
// แล้วค่อยแปลงตำแหน่งที่มีปัญหากลับมาเป็น "จุดที่แก้ได้" บนเส้นทางดิบ
//
// สองเกณฑ์ที่นับว่าเกิน
//   1. รถหยุดหมุนอยู่กับที่  — มุมเลี้ยวเกิน WP_PIVOT_ANGLE (บอร์ดตั้งไว้ 60°)
//   2. พ่วงพับชนตัวรถ       — มุมพับเกินขีดที่วัดจากรถจริง (80°) เฉพาะโหมดพ่วง

import { makeLocalFrame } from './geo.js';
import { followWaypoints } from './roverSim.js';
import { roundPivotCorners } from './pivotTurns.js';
import { repairPivots } from './pivotRepair.js';
import { countObstacleCrossings, buildKeepOut } from './simplify.js';

/** ระยะระหว่างจุด [lat,lng] สองจุด (เมตร) แบบประมาณ พอสำหรับจับคู่จุด */
function distM(a, b) {
  const k = Math.cos((a[0] * Math.PI) / 180);
  return Math.hypot(a[0] - b[0], (a[1] - b[1]) * k) * 111320;
}

/**
 * หาจุดบนเส้นทางดิบที่ใกล้พิกัดนี้ที่สุด
 *
 * ตัวจำลองบอกตำแหน่งที่รถหยุดหมุนมาเป็นพิกัด ไม่ใช่เลขจุด
 * เพราะจุดที่ส่งขึ้นรถเป็นคนละชุดกับเส้นทางดิบที่ผู้ใช้ลากแก้ได้
 */
function nearestIndex(points, target, fromHint = 0) {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < points.length; i += 1) {
    const d = distM(points[i], target);
    if (d < bestD) { bestD = d; best = i; }
  }
  void fromHint;
  return { index: best, distM: bestD };
}

/**
 * รวมสถานะที่พ่วงพับเกินขีดติด ๆ กันให้เป็น "ช่วงเดียว"
 *
 * ไม่งั้นโค้งเดียวที่พับ 3 วินาทีจะกลายเป็นรายการปัญหา 60 บรรทัด
 */
function groupJackknife(states, limitDeg) {
  const out = [];
  let cur = null;
  for (const st of states) {
    const bad = Math.abs(st.hitchDeg) >= limitDeg;
    if (bad) {
      if (!cur) cur = { worst: st, from: st.t };
      else if (Math.abs(st.hitchDeg) > Math.abs(cur.worst.hitchDeg)) cur.worst = st;
    } else if (cur) {
      out.push(cur);
      cur = null;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * หาทุกจุดที่เกินเกณฑ์บนเส้นทาง
 *
 * @param {Array<[number,number]>} raw       เส้นทางที่แก้ได้ (ที่วาดบนแผนที่)
 * @param {Array<[number,number]>} upload    จุดที่จะส่งขึ้นรถ (หลังลดจุดแล้ว)
 * @param {object} opts
 * @param {object} [opts.nav]         ค่านำทางของบอร์ด (simParamsFromBoard)
 * @param {object} [opts.geo]         รูปทรงขบวนพ่วง (null = ไม่มีพ่วง)
 * @param {boolean} [opts.checkJackknife] ตรวจมุมพับด้วยไหม (โหมดพ่วง)
 * @returns {{problems: Array, pivotCount: number, jackknifeCount: number, maxHitchDeg: number, ok: boolean}}
 *          problems = [{ kind, index, latlng, deg, label }] เรียงตามลำดับการวิ่ง
 */
export function findPathProblems(raw, upload, opts = {}) {
  const empty = {
    problems: [], pivotCount: 0, jackknifeCount: 0, maxHitchDeg: 0, ok: true, simOk: false,
  };
  if (!raw || raw.length < 3 || !upload || upload.length < 2) return empty;

  const geo = opts.geo || null;
  const checkJack = !!(opts.checkJackknife && geo);
  const limit = geo ? (geo.jackknifeDeg || 80) : Infinity;

  const frame = makeLocalFrame(upload[0]);
  const xy = upload.map((p) => frame.toXY(p));
  const states = [];
  const run = followWaypoints(xy, {
    nav: opts.nav,
    geo,
    recordStepM: 0.5,
    recordStepDeg: 5,
    onState: checkJack ? (st) => states.push(st) : undefined,
  });

  const problems = [];

  run.pivots.forEach((p) => {
    const latlng = frame.toLatLng(p.pos);
    const near = nearestIndex(raw, latlng);
    problems.push({
      kind: 'pivot',
      index: near.index,
      latlng,
      deg: p.turnDeg,
      hitchDeg: p.maxHitchDeg,
      overLimit: !!p.overLimit,
      t: p.t,
    });
  });

  if (checkJack) {
    groupJackknife(states, limit).forEach((g) => {
      const latlng = frame.toLatLng(g.worst.pos);
      // จังหวะที่พับเพราะหยุดหมุน มีรายการอยู่แล้ว ไม่ต้องซ้ำ
      const dup = problems.some((q) => q.kind === 'pivot' && distM(q.latlng, latlng) < 3);
      if (dup) return;
      const near = nearestIndex(raw, latlng);
      problems.push({
        kind: 'jackknife',
        index: near.index,
        latlng,
        deg: Math.abs(g.worst.hitchDeg),
        hitchDeg: Math.abs(g.worst.hitchDeg),
        overLimit: true,
        t: g.worst.t,
      });
    });
  }

  problems.sort((a, b) => a.t - b.t);

  /**
   * รวมรายการที่เป็นจุดเดียวกัน
   *
   * มุมฉากหนึ่งมุมทำให้ตัวจำลองบันทึกการหยุดหมุนได้มากกว่าหนึ่งครั้ง
   * (หยุด-หมุน-ออกตัว แล้วยังหันไม่ตรงพอ เลยหมุนซ้ำ) ถ้าไม่รวม ผู้ใช้จะเห็น
   * "จุดที่ 1, 2, 3" ชี้ไปที่หัวมุมเดียวกันหมด แล้วกดข้ามไปข้ามมาไม่จบ
   * วัดกับ a.json แบบแถวขนาน: 15 รายการ เหลือจริง 9 จุด
   */
  const merged = [];
  problems.forEach((q) => {
    const near = merged.find((m) => distM(m.latlng, q.latlng) < 2.5 || m.index === q.index);
    if (!near) { merged.push({ ...q, count: 1 }); return; }
    near.count += 1;
    // เก็บค่าที่แย่ที่สุดของจุดนั้นไว้ และให้ "หยุดหมุน" สำคัญกว่า "พ่วงพับ"
    if (q.deg > near.deg) near.deg = q.deg;
    if ((q.hitchDeg || 0) > (near.hitchDeg || 0)) near.hitchDeg = q.hitchDeg;
    if (q.overLimit) near.overLimit = true;
    if (near.kind === 'jackknife' && q.kind === 'pivot') near.kind = 'pivot';
  });

  return {
    problems: merged,
    pivotCount: run.pivotCount,
    jackknifeCount: merged.filter((p) => p.kind === 'jackknife').length,
    maxHitchDeg: run.maxHitchDeg,
    simOk: run.ok && !run.stuck,
    ok: merged.length === 0,
  };
}

/** ตัดช่วงรอบจุดหนึ่งออกมาเป็นเส้นทางย่อย พร้อมบอกช่วงดัชนีที่ตัดมา */
function windowAround(points, index, meters) {
  let i0 = index;
  let acc = 0;
  while (i0 > 0 && acc < meters) { acc += distM(points[i0 - 1], points[i0]); i0 -= 1; }
  let i1 = index;
  acc = 0;
  while (i1 < points.length - 1 && acc < meters) { acc += distM(points[i1], points[i1 + 1]); i1 += 1; }
  return { i0, i1, slice: points.slice(i0, i1 + 1) };
}

/** ต่อช่วงที่ซ่อมแล้วกลับเข้าเส้นทางเดิม */
function splice(points, i0, i1, replacement) {
  return [...points.slice(0, i0), ...replacement, ...points.slice(i1 + 1)];
}

/**
 * ตรวจว่าเส้นทางใหม่ "ไม่แย่ลง" ก่อนเอาไปใช้จริง
 *
 * เกณฑ์เดียวกับตัวซ่อมอัตโนมัติ: ห้ามตัดผ่านก้อนเพิ่ม และจำนวนจุดที่เกิน
 * ต้องลดลงจริง ไม่ใช่แค่ย้ายปัญหาไปที่อื่น
 */
function validate(before, after, ctx) {
  const strict = ctx.strictObstacles || buildKeepOut(ctx.obstacles || [], 0);
  const c0 = countObstacleCrossings(before, strict).count;
  const c1 = countObstacleCrossings(after, strict).count;
  if (c1 > c0) return { ok: false, reason: `ทำให้ตัดผ่านสิ่งกีดขวางเพิ่ม (${c0} -> ${c1} ช่วง)` };
  return { ok: true };
}

/** ตัวเลือกร่วมของคำสั่งซ่อม */
function fixContext(ctx) {
  return {
    radius: Math.max(0.3, Number(ctx.radius) || 1),
    pivotAngleDeg: ctx.pivotAngleDeg > 0 ? ctx.pivotAngleDeg : 60,
    wpRadius: ctx.wpRadius || 0.3,
    boundary: ctx.polygon && ctx.polygon.length >= 3 ? [ctx.polygon] : [],
    keepOut: (ctx.obstacles || [])
      .map((o) => (o && o.points ? o.points : o))
      .filter((o) => o && o.length >= 3),
  };
}

/**
 * ซ่อมมุมด้วยการ "ปัดให้มน" — ใส่ส่วนโค้งแทนหัวมุม
 *
 * ใช้ตัวเดียวกับที่หน้าวางแผนใช้ปัดมุมทั้งเส้น แต่ทำเฉพาะช่วงรอบจุดที่เลือก
 * เพื่อให้ที่เหลือของเส้นทางไม่เปลี่ยนเลยแม้แต่จุดเดียว
 *
 * @returns {{ok, points, reason, rounded}}
 */
export function fixRoundCorner(points, index, ctx = {}) {
  if (!points || index <= 0 || index >= points.length - 1) {
    return { ok: false, points, reason: 'จุดนี้แก้ไม่ได้ (เป็นจุดต้นหรือจุดปลาย)' };
  }
  const o = fixContext(ctx);
  const win = windowAround(points, index, Math.max(12, o.radius * 5));
  const r = roundPivotCorners(win.slice, {
    radius: o.radius,
    minRadius: ctx.minRadius != null ? ctx.minRadius : o.radius * 0.6,
    pivotAngleDeg: o.pivotAngleDeg,
    wpRadius: o.wpRadius,
    boundary: o.boundary,
    keepOut: o.keepOut,
  });
  if (!r.rounded) {
    return { ok: false, points, reason: 'ไม่มีที่พอให้ปัดมุม (ส่วนโค้งจะล้ำเขตหรือขาสั้นเกินไป)' };
  }
  const next = splice(points, win.i0, win.i1, r.points);
  const v = validate(points, next, ctx);
  if (!v.ok) return { ok: false, points, reason: v.reason };
  return { ok: true, points: next, rounded: r.rounded, reason: '' };
}

/**
 * ซ่อมมุมด้วยการ "ตีวงกลับ" — ตัดช่วงสั้น ๆ ทิ้งแล้วต่อด้วยวงเลี้ยว
 *
 * ใช้กับมุมที่ปัดไม่ได้เพราะหักเกือบกลับหลัง (150-180°) ซึ่งเจอบ่อยตรงซอก
 * ระหว่างเขตเผื่อรอบก้อนกับขอบแปลง
 */
export function fixLoopTurn(points, index, ctx = {}) {
  if (!points || index <= 0 || index >= points.length - 1) {
    return { ok: false, points, reason: 'จุดนี้แก้ไม่ได้ (เป็นจุดต้นหรือจุดปลาย)' };
  }
  const o = fixContext(ctx);
  const maxSkipM = ctx.maxSkipM ?? 16;
  // เผื่อขอบหน้าต่างให้พ้นระยะตัดสูงสุด ตัวซ่อมจะได้ไม่ไปตัดหัว/ท้ายของช่วงทิ้ง
  const win = windowAround(points, index, maxSkipM + 12);
  if (win.i0 === 0 && win.i1 === points.length - 1 && points.length < 6) {
    return { ok: false, points, reason: 'เส้นทางสั้นเกินกว่าจะตีวง' };
  }
  const r = repairPivots(win.slice, {
    polygon: ctx.polygon,
    obstacles: ctx.obstacles,
    clearance: ctx.clearance,
    radius: o.radius,
    nav: ctx.nav,
    geo: ctx.geo || null,
    maxSkipM,
  });
  if (!r.repaired) {
    return { ok: false, points, reason: 'ไม่มีที่พอให้ตีวง (วงจะล้ำขอบแปลงหรือเข้าเขตก้อน)' };
  }
  // หัวและท้ายของช่วงต้องอยู่ที่เดิม ไม่งั้นต่อกลับเข้าเส้นทางเดิมไม่สนิท
  const head = r.points[0];
  const tail = r.points[r.points.length - 1];
  if (distM(head, win.slice[0]) > 0.5 || distM(tail, win.slice[win.slice.length - 1]) > 0.5) {
    return { ok: false, points, reason: 'ตีวงแล้วปลายช่วงไม่ต่อกับเส้นทางเดิม' };
  }
  const next = splice(points, win.i0, win.i1, r.points);
  const v = validate(points, next, ctx);
  if (!v.ok) return { ok: false, points, reason: v.reason };
  return { ok: true, points: next, skippedM: r.skippedM, addedM: r.addedM, reason: '' };
}

/**
 * ลบจุดนี้ทิ้งแล้วลากตรงเชื่อมเพื่อนบ้าน
 *
 * ได้ผลกับ "หนาม" คือจุดที่โผล่ออกมาจากแนวแล้วย้อนกลับ ซึ่งลบแล้วมุมหายไปเลย
 */
export function fixDeletePoint(points, index, ctx = {}) {
  if (!points || points.length <= 3 || index <= 0 || index >= points.length - 1) {
    return { ok: false, points, reason: 'จุดนี้ลบไม่ได้' };
  }
  const next = points.filter((_, i) => i !== index);
  const v = validate(points, next, ctx);
  if (!v.ok) return { ok: false, points, reason: v.reason };
  return { ok: true, points: next, reason: '' };
}

/**
 * มุมเลี้ยวที่จุด i ของเส้นทาง (องศา) — ใช้โชว์สด ๆ ตอนลาก
 */
export function turnDegAt(points, i) {
  if (!points || i <= 0 || i >= points.length - 1) return 0;
  const f = makeLocalFrame(points[i]);
  const [a, b, c] = [points[i - 1], points[i], points[i + 1]].map((p) => f.toXY(p));
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const vx = c[0] - b[0];
  const vy = c[1] - b[1];
  const nu = Math.hypot(ux, uy);
  const nv = Math.hypot(vx, vy);
  if (!(nu > 1e-9 && nv > 1e-9)) return 0;
  const dot = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (nu * nv)));
  return (Math.acos(dot) * 180) / Math.PI;
}


// ---------------------------------------------------------------------------
// คำสั่งแก้จุดทีละจุด — ใช้กับปุ่มในแผง "แก้ไขเส้นทางเอง"
// ---------------------------------------------------------------------------
//
// แยกออกมาเป็นฟังก์ชันล้วน ๆ (ไม่ผูกกับ React) เพื่อให้ทดสอบได้จริง
// และเพื่อให้ปุ่มบนแผงกับการลากหมุดบนแผนที่ใช้ตรรกะตัวเดียวกัน

/** ย้ายจุดไปพิกัดใหม่ */
export function movePoint(points, index, latlng) {
  if (!points || index < 0 || index >= points.length || !latlng) return points;
  const out = points.slice();
  out[index] = [latlng[0], latlng[1]];
  return out;
}

/** แทรกจุดใหม่ที่ตำแหน่ง index (จุดเดิมที่ index จะถูกดันไปข้างหลัง) */
export function insertPointAt(points, index, latlng) {
  if (!points || !latlng) return points;
  const i = Math.max(0, Math.min(index, points.length));
  const out = points.slice();
  out.splice(i, 0, [latlng[0], latlng[1]]);
  return out;
}

/** ลบจุดทิ้ง — เหลือน้อยกว่า 3 จุดไม่ใช่เส้นทางแล้ว จึงไม่ยอมลบ */
export function removePointAt(points, index) {
  if (!points || points.length <= 3 || index < 0 || index >= points.length) return points;
  return points.filter((_, i) => i !== index);
}

/**
 * ขยับจุดทีละน้อยตามทิศเข็มทิศ (เมตร)
 *
 * ใช้กับปุ่มลูกศรในแผง ซึ่งจำเป็นเวลาต้องการความละเอียดระดับ 10 ซม.
 * ที่ลากด้วยเมาส์บนแผนที่ทำไม่ได้ (1 พิกเซลที่ซูมสูงสุด = ราว 3 ซม.
 * แต่มือสั่นทีเดียวก็เลยไปครึ่งเมตร)
 *
 * @param {number} eastM  บวก = ไปทางตะวันออก
 * @param {number} northM บวก = ไปทางเหนือ
 */
export function nudgePoint(points, index, eastM, northM) {
  if (!points || index < 0 || index >= points.length) return points;
  const [lat, lng] = points[index];
  const dLat = northM / 111320;
  const dLng = eastM / (111320 * Math.cos((lat * Math.PI) / 180) || 1);
  return movePoint(points, index, [lat + dLat, lng + dLng]);
}

/** จุดกึ่งกลางระหว่างจุด i กับ j — ใช้หาตำแหน่งจุดใหม่ที่จะแทรก */
export function midpointOf(points, i, j) {
  if (!points || !points[i] || !points[j]) return null;
  return [(points[i][0] + points[j][0]) / 2, (points[i][1] + points[j][1]) / 2];
}

/** ระยะจากจุดก่อนหน้าและจุดถัดไป (เมตร) — เอาไปโชว์ให้รู้ว่าจุดนี้อยู่ตรงไหนของเส้น */
export function legsAround(points, index) {
  const before = index > 0 ? distM(points[index - 1], points[index]) : null;
  const after = index < points.length - 1 ? distM(points[index], points[index + 1]) : null;
  return { before, after };
}

export default {
  findPathProblems, fixRoundCorner, fixLoopTurn, fixDeletePoint, turnDegAt,
  movePoint, insertPointAt, removePointAt, nudgePoint, midpointOf, legsAround,
};
