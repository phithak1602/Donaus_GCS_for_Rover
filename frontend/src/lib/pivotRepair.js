// ==========================================
// ซ่อมจุดที่รถต้องหยุดหมุนอยู่กับที่ ด้วยวงเลี้ยวที่ขบวนตามได้
// ==========================================
//
// ปัญหาที่เหลืออยู่หลังรูปแบบเส้นทางต่าง ๆ
// ---------------------------------------
// วัดด้วยตัวจำลองที่วิ่งตามจุดแบบบอร์ด (roverSim) บนแปลงจริง 5 แปลง
// จุดหยุดหมุนที่เหลือแทบทั้งหมด "ไม่ใช่" หัวแถวธรรมดา แต่เป็นรอยพับกลับ 150-178°
//
//   * ตรงที่วงเผื่อรอบก้อนไปแตะขอบแปลงพอดี เกิดเป็นซอกแคบรูปตัว V
//     เส้นทางเลาะวงก้อนลงไปจนชนขอบ แล้วพับกลับเลาะขอบออกมา
//   * หัว/ท้ายเส้นทางที่เริ่มด้วยการเลาะขอบ แล้วพับกลับเข้าแถวแรก
//   * มุมแหลมของขอบแปลง
//
// ตรงพวกนี้บอร์ดสั่งหยุดแล้วหมุนตัว 150°+ ซึ่งพ่วงพับเกินขีดชนตัวรถทุกครั้ง
//
// วิธีซ่อม
// -------
// ตัดเส้นทางช่วงสั้น ๆ รอบจุดนั้นทิ้ง (ถอยหลัง b เมตร · เดินหน้า f เมตร)
// แล้วต่อสองปลายใหม่ด้วยวงกลับ Ω หรือเส้นทาง Dubins ที่รัศมีวงเลี้ยวของขบวน
// ลองระยะตัดจากสั้นไปยาว และรับเฉพาะทางเลือกที่
//
//   1. อยู่ในกรอบแปลงและไม่เข้าเขตเผื่อรอบก้อนทุกจุด
//   2. ตัวจำลองวิ่งช่วงนั้นแล้ว "หยุดหมุนน้อยลงจริง"
//   3. ถ้ามีพ่วง มุมพับต้องไม่แย่ลง (หรืออยู่ใต้ขีดจำกัด)
//
// ไม่ผ่านก็คงเส้นทางเดิมไว้ — ตัวซ่อมทำให้แย่ลงไม่ได้โดยโครงสร้าง
// และท้ายสุดยังวัดทั้งเส้นอีกรอบ ถ้ารวมแล้วไม่ดีขึ้นก็คืนเส้นเดิมทั้งเส้น
//
// ข้อแลกเปลี่ยน: ช่วงที่ตัดทิ้ง (ไม่เกิน maxSkipM ต่อจุด) จะไม่ถูกเก็บ
// ส่วนใหญ่เป็นเส้นเลาะขอบ/เลาะก้อนที่ซ้อนกับแถวอื่นอยู่แล้ว ตัวเลขรวมคืนให้ดูด้วย

import { makeLocalFrame } from './geo.js';
import { bestJoin, makeAreaGuard, sampleLine } from './loopJoin.js';
import { followWaypoints } from './roverSim.js';

/** ตัดจุดที่ซ้อนกันทิ้ง ให้ดัชนีตรงกับที่ตัวจำลองใช้ */
function dedupeXY(xy) {
  const out = [];
  for (const p of xy) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-3) out.push(p);
  }
  return out;
}

/** ระยะสะสมตามเส้นทาง */
function cumulative(xy) {
  const acc = [0];
  for (let i = 1; i < xy.length; i += 1) {
    acc.push(acc[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
  }
  return acc;
}

/**
 * จุดบนเส้นทางที่ระยะ d พร้อมทิศของช่วงนั้น
 * k = ดัชนีจุดแรกที่อยู่ "หลัง" ตำแหน่งนี้
 */
function pointAt(xy, acc, d) {
  let k = 1;
  while (k < acc.length - 1 && acc[k] < d) k += 1;
  const a = xy[k - 1];
  const b = xy[k];
  const L = Math.max(1e-9, acc[k] - acc[k - 1]);
  const t = Math.max(0, Math.min(1, (d - acc[k - 1]) / L));
  return {
    p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
    u: [(b[0] - a[0]) / L, (b[1] - a[1]) / L],
    k,
  };
}

/** ดัชนีช่วงของเส้นทางที่ครอบระยะ [d0, d1] */
function sliceByDist(xy, acc, d0, d1) {
  let i0 = 0;
  while (i0 < acc.length - 1 && acc[i0 + 1] <= d0) i0 += 1;
  let i1 = acc.length - 1;
  while (i1 > 0 && acc[i1 - 1] >= d1) i1 -= 1;
  return xy.slice(i0, i1 + 1);
}

/**
 * มีวงเสียเปล่าไหม — วนกลับมาที่เดิม (ห่างไม่ถึง 1.5 ม.) โดยหันทิศเดิม (ต่างไม่ถึง 40°)
 * หลังวิ่งไป 4R-12R เมตร  เกณฑ์เดียวกับชุดทดสอบของแบบตีวงกว้าง
 *
 * Dubins ต่อสองท่าที่ใกล้กันแต่หันทิศเดียวกันได้ด้วยการวนครบรอบเท่านั้น
 * ซึ่งไม่หยุดหมุนก็จริง แต่รถวนเป็นวงกลม 20 ม. โดยไม่ได้ทำอะไร
 */
/** นับจำนวนวงที่วิ่งเปล่า — ใช้เทียบก่อน/หลังซ่อมทั้งเส้น */
function countWasteLoops(xy, R) {
  const acc = cumulative(xy);
  const dirAt = (i) => {
    const a = xy[Math.max(0, i - 1)];
    const b = xy[Math.min(xy.length - 1, i + 1)];
    return Math.atan2(b[1] - a[1], b[0] - a[0]);
  };
  let n = 0;
  for (let i = 0; i < xy.length; i += 1) {
    for (let j = i + 3; j < xy.length; j += 1) {
      if (acc[j] - acc[i] > R * 12) break;
      if (acc[j] - acc[i] < R * 4) continue;
      if (Math.hypot(xy[j][0] - xy[i][0], xy[j][1] - xy[i][1]) > 1.5) continue;
      let d = Math.abs(dirAt(j) - dirAt(i)) % (Math.PI * 2);
      if (d > Math.PI) d = Math.PI * 2 - d;
      if (d > (40 * Math.PI) / 180) continue;
      n += 1;
      i = j;
      break;
    }
  }
  return n;
}

function hasWasteLoop(xy, R) {
  const acc = cumulative(xy);
  const dirAt = (i) => {
    const a = xy[Math.max(0, i - 1)];
    const b = xy[Math.min(xy.length - 1, i + 1)];
    return Math.atan2(b[1] - a[1], b[0] - a[0]);
  };
  for (let i = 0; i < xy.length; i += 1) {
    for (let j = i + 3; j < xy.length; j += 1) {
      if (acc[j] - acc[i] > R * 12) break;
      if (acc[j] - acc[i] < R * 4) continue;
      if (Math.hypot(xy[j][0] - xy[i][0], xy[j][1] - xy[i][1]) > 1.5) continue;
      let d = Math.abs(dirAt(j) - dirAt(i)) % (Math.PI * 2);
      if (d > Math.PI) d = Math.PI * 2 - d;
      if (d <= (40 * Math.PI) / 180) return true;
    }
  }
  return false;
}

/**
 * ซ่อมจุดหยุดหมุนบนเส้นทาง
 *
 * @param {Array<[number,number]>} points เส้นทาง [lat,lng] (ผลจากรูปแบบเส้นทาง)
 * @param {object} opts
 * @param {Array} opts.polygon   ขอบแปลง [lat,lng]
 * @param {Array} opts.obstacles สิ่งกีดขวาง
 * @param {number} opts.clearance ระยะเผื่อรอบก้อน
 * @param {number} opts.radius   รัศมีวงเลี้ยวของขบวน
 * @param {object} [opts.nav]    ค่านำทางของบอร์ด (simParamsFromBoard)
 * @param {object} [opts.geo]    รูปทรงขบวนพ่วง (null = รถเปล่า)
 * @param {number} [opts.maxSkipM] ตัดทิ้งได้มากสุดต่อจุด (เมตร)
 * @returns {{points, repaired, tried, before, after, skippedM, addedM}}
 */
export function repairPivots(points, opts = {}) {
  const none = (extra = {}) => ({
    points, repaired: 0, tried: 0, before: 0, after: 0, skippedM: 0, addedM: 0, ...extra,
  });
  if (!points || points.length < 3) return none();

  const nav = opts.nav || {};
  const geo = opts.geo || null;
  const R = Math.max(0.3, Number(opts.radius) || 3);
  const maxSkipM = opts.maxSkipM ?? 16;
  const limit = geo ? (geo.jackknifeDeg || 80) : Infinity;
  const frame = makeLocalFrame(points[0]);
  const guard = makeAreaGuard(frame, opts.polygon || [], opts.obstacles || [], opts.clearance || 0);

  const sim = (xy) => followWaypoints(xy, { nav, geo, recordStepM: 50, recordStepDeg: 90 });

  /**
   * ตรวจทั้งเส้นแบบถี่ (ทุก 0.25 ม.) ไม่ใช่แค่จุดยอด
   *
   * จุดตัดต่อ E/S อยู่กลางช่วงของเส้นเดิม  เส้นเดิมบางช่วงเฉือนมุมเว้าของขอบแปลง
   * จุดยอดอยู่ในแปลงแต่กลางช่วงอยู่นอก  ถ้าไม่ตรวจ E/S ด้วย จุดใหม่จะหลุดออกนอกแปลงได้
   * (เจอจริงบนพื้นที่เต็มลานดอยสะเก็ด: 0.85 ม.)
   */
  const pathOK = (pts) => {
    for (let i = 1; i < pts.length; i += 1) {
      if (!guard.okXY(sampleLine(pts[i - 1], pts[i], 0.25))) return false;
    }
    return pts.length > 1 || guard.okXY(pts);
  };

  let xy = dedupeXY(points.map((p) => frame.toXY(p)));
  const first = sim(xy);
  const before = first.pivotCount;
  // จำนวนวงวิ่งเปล่าของเส้นเดิม — ใช้เทียบตอนตัดสินว่าซ่อมแล้วดีขึ้นจริงไหม
  const wasteBefore = countWasteLoops(xy, R);
  // ค่าปัจจุบันระหว่างซ่อม — ใช้กันไม่ให้การซ่อมแต่ละครั้งสร้างวงใหม่
  let wasteNow = wasteBefore;
  if (before === 0 || first.stuck) return none({ before, after: before });

  // ระยะตัดที่จะลอง เรียงจากตัดน้อยไปมาก (ตัดน้อย = เสียพื้นที่น้อย)
  const steps = opts.steps || [1, 2, 3, 4.5, 6, 8, 11];
  const combos = [];
  steps.forEach((b) => steps.forEach((f) => { if (b + f <= maxSkipM) combos.push([b, f]); }));
  combos.sort((p, q) => (p[0] + p[1]) - (q[0] + q[1]));
  const radii = [R, R * 0.8];

  let repaired = 0;
  let tried = 0;
  let skippedM = 0;
  let addedM = 0;

  /**
   * วัดผลเฉพาะช่วงรอบ ๆ ด้วยตัวจำลอง — เร็วกว่าวิ่งทั้งเส้นหลายสิบเท่า
   * เผื่อหัวท้ายไว้ PAD เมตรให้รถเข้าช่วงด้วยท่าทางจริง ไม่ใช่เริ่มนิ่ง ๆ ตรงจุดพับ
   */
  const PAD = 10;
  const localScore = (path, d0, d1) => {
    const acc = cumulative(path);
    const seg = sliceByDist(path, acc, Math.max(0, d0 - PAD), Math.min(acc[acc.length - 1], d1 + PAD));
    if (seg.length < 2) return { pivots: 0, hitch: 0, stuck: false };
    const s = sim(seg);
    return { pivots: s.pivotCount, hitch: s.maxHitchDeg, stuck: s.stuck };
  };

  // ซ่อมจากท้ายมาหัว ดัชนีของจุดที่ยังไม่ได้ซ่อมจะได้ไม่เลื่อน
  const pivots = first.pivots.map((p) => p.wp).filter((w) => w > 0 && w < xy.length - 1);
  const uniq = [...new Set(pivots)].sort((a, b) => b - a);

  for (const i of uniq) {
    if (i <= 0 || i >= xy.length - 1) continue;
    tried += 1;
    const acc = cumulative(xy);
    const total = acc[acc.length - 1];
    const di = acc[i];
    const base = localScore(xy, di - maxSkipM, di + maxSkipM);
    if (base.pivots === 0) continue;   // ซ่อมจุดข้าง ๆ ไปแล้ว จุดนี้หายไปด้วย

    let best = null;
    for (const [b, f] of combos) {
      const dE = di - b;
      const dS = di + f;

      /**
       * จุดพับอยู่ชิดหัว/ท้ายเส้นทาง — ไม่มีที่ให้ตีวง
       * ตัดท่อนหัว/ท้ายที่สั้นกว่า maxSkipM ทิ้งไปเลย รถเริ่ม/จบที่แถวจริงแทน
       */
      if (dE <= 0 || dS >= total) {
        let cand = null;
        let sc = null;
        let ref = null;
        if (dE <= 0 && di <= maxSkipM && dS < total) {
          // ตัดหัว: เส้นใหม่เริ่มที่ S  เทียบบนพื้นที่เดียวกัน (ถึง di + maxSkipM ของเส้นเดิม)
          const S = pointAt(xy, acc, dS);
          if (!pathOK([S.p])) continue;
          cand = dedupeXY([S.p, ...xy.slice(S.k)]);
          ref = localScore(xy, 0, di + maxSkipM);
          sc = localScore(cand, 0, Math.max(0, di + maxSkipM - dS));
          if (sc.pivots < ref.pivots && !sc.stuck && (sc.hitch < limit || sc.hitch <= ref.hitch)) {
            best = { path: cand, skip: dS, add: 0 };
          }
        } else if (dS >= total && total - di <= maxSkipM && dE > 0) {
          // ตัดท้าย: เส้นใหม่จบที่ E
          const E = pointAt(xy, acc, dE);
          if (!pathOK([E.p])) continue;
          cand = dedupeXY([...xy.slice(0, E.k), E.p]);
          ref = localScore(xy, di - maxSkipM, total);
          sc = localScore(cand, di - maxSkipM, dE);
          if (sc.pivots < ref.pivots && !sc.stuck && (sc.hitch < limit || sc.hitch <= ref.hitch)) {
            best = { path: cand, skip: total - dE, add: 0 };
          }
        }
        if (best) break;
        continue;
      }

      const E = pointAt(xy, acc, dE);
      const S = pointAt(xy, acc, dS);
      for (const r of radii) {
        const j = bestJoin(E.p, E.u, S.p, S.u, {
          radius: r,
          okXY: guard.okXY,
          maxTurnDeg: 20,
          arcSpacing: Math.max(0.5, r / 4),
          maxLengthM: Math.max(30, (b + f) * 4 + r * 8),
        });
        if (!j) continue;
        // ทั้งช่วงใหม่ตั้งแต่ E จนถึง S ต้องอยู่ในที่ที่วิ่งได้ ตรวจถี่ทุก 0.25 ม.
        if (!pathOK([E.p, ...j.points, S.p])) continue;
        const cand = [...xy.slice(0, E.k), E.p, ...j.points];
        const tailStart = S.k;
        // จุดสุดท้ายของวงคือ S พอดี ตัดจุดซ้ำถ้ามี
        const rest = xy.slice(tailStart);
        const path = dedupeXY([...cand, ...rest]);
        const addLen = j.lengthM;
        // ช่วงเดียวกับที่วัดเส้นเดิม: ก่อนจุดตัด maxSkipM ถึงหลังวงใหม่ maxSkipM
        // ห้ามวงเสียเปล่า — ตรวจบนช่วงที่รวมเส้นเดิมรอบ ๆ ด้วย (วงอาจปิดกับเส้นเดิม)
        const pAcc = cumulative(path);
        const win = sliceByDist(path, pAcc, Math.max(0, dE - r * 12), dE + addLen + r * 12);
        if (hasWasteLoop(win, R)) continue;
        const sc = localScore(path, dE - maxSkipM, dE + addLen + maxSkipM);
        if (sc.stuck || sc.pivots >= base.pivots) continue;
        if (!(sc.hitch < limit || sc.hitch <= base.hitch)) continue;
        /**
         * วงวิ่งเปล่าที่ปิดกับเส้นเดิม "นอกหน้าต่าง"
         *
         * การตรวจข้างบนดูเฉพาะช่วง ±12R รอบจุดที่ซ่อม  แต่ทางใหม่อาจไปบรรจบ
         * กับเส้นเดิมที่อยู่ไกลออกไป หรือไปปิดวงกับทางที่ซ่อมไว้ก่อนหน้า
         * ซึ่งหน้าต่างนั้นมองไม่เห็น  (วัดกับแปลงจริงแบบแบ่งเซลล์: ได้วงยาว 35 ม.
         *  ที่รถวิ่งวนกลับมาที่เดิมโดยไม่ได้เก็บอะไรเพิ่ม)
         *
         * นับทั้งเส้นตรงนี้ถึงจะจับได้ และเสียเวลาไม่มาก เพราะมาถึงตรงนี้
         * เฉพาะทางที่ผ่านด่านอื่นครบแล้วเท่านั้น
         */
        if (countWasteLoops(path, R) > wasteNow) continue;
        best = { path, skip: b + f, add: addLen };
        break;
      }
      if (best) break;
    }

    if (best) {
      xy = best.path;
      wasteNow = countWasteLoops(xy, R);
      repaired += 1;
      skippedM += best.skip;
      addedM += best.add;
    }
  }

  if (!repaired) return none({ tried, before, after: before });

  /**
   * ด่านสุดท้าย: วิ่งทั้งเส้นอีกรอบ
   * การซ่อมทีละจุดวัดแค่ช่วงรอบ ๆ  ถ้ารวมกันแล้วไม่ดีขึ้นจริง คืนเส้นเดิมทั้งเส้น
   */
  const last = sim(xy);
  /**
   * วงวิ่งเปล่าต้องไม่เพิ่มขึ้นเมื่อดูทั้งเส้น
   *
   * ตอนซ่อมทีละจุดมีการตรวจวงเสียเปล่าอยู่แล้ว แต่ตรวจเฉพาะหน้าต่างรอบจุดนั้น
   * วงที่เกิดจาก "ทางใหม่ไปบรรจบกับเส้นเดิมที่อยู่ไกลออกไป" จึงหลุดการตรวจ
   * (วัดกับแปลงจริง แบบแบ่งเซลล์: ก่อนซ่อม 0 วง หลังซ่อม 1 วง ยาว 35 ม.
   *  ซึ่งคือรถวิ่งวนกลับมาที่เดิมโดยไม่ได้เก็บอะไรเพิ่ม)
   *
   * ถือเป็น "แย่กว่าเดิม" เหมือนกรณีหยุดหมุนเพิ่ม จึงคืนเส้นเดิมทั้งเส้น
   */
  const wasteAfter = countWasteLoops(xy, R);
  const better = !last.stuck && last.pivotCount < before
    && (!geo || last.pivotsOverLimit <= first.pivotsOverLimit)
    && wasteAfter <= wasteBefore;
  if (!better) return none({ tried, before, after: before, rejected: true });

  return {
    points: xy.map((p) => frame.toLatLng(p)),
    repaired,
    tried,
    before,
    after: last.pivotCount,
    skippedM,
    addedM,
  };
}

export default { repairPivots };
